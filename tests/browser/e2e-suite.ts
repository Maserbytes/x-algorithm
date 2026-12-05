import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchExtensionHarness, type FixtureTweetSpec, type TimelinePageBatch } from './x-harness.ts';
import { runContentScenarios } from './content-suite.ts';
import { formatCountryCheckStatus } from '../../src/popup/feed-status.ts';

const DIST_DIR = path.resolve(import.meta.dirname, '../../dist');

function makeMixedDataset(pages = 4): {
  batches: TimelinePageBatch[];
  aboutResponses: Record<string, any>;
} {
  const batches: TimelinePageBatch[] = [];
  const aboutResponses: Record<string, any> = {};
  for (let p = 0; p < pages; p++) {
    const tweets: FixtureTweetSpec[] = [];
    for (let i = 0; i < 16; i++) {
      const idx = p * 16 + i;
      const id = String(500000 + idx);
      const isIndia = i % 4 === 0;
      const isSouthAsia = i === 1;
      const isAd = i === 2;
      const handle = isSouthAsia ? `kaizen_sama__` : isIndia ? `in_user_${idx}` : `jp_user_${idx}`;
      const country = isSouthAsia ? 'South Asia' : isIndia ? 'India' : 'Japan';
      aboutResponses[handle] = {
        status: 200,
        accountId: isSouthAsia ? '777001' : String(600000 + idx),
        accountBasedIn: country,
        locationAccurate: true,
        delayMs: 15,
      };
      tweets.push({
        id,
        authorId: isSouthAsia ? '777001' : String(600000 + idx),
        handle,
        text: `Feed item ${idx} by ${handle}`,
        country,
        isPromoted: isAd,
        isFollowing: isSouthAsia,
        isMutual: isSouthAsia,
        hasMedia: i % 3 === 0 ? 'photo' : i % 5 === 0 ? 'video' : undefined,
      });
    }
    batches.push({
      cursor: p === 0 ? null : `cur_${p}`,
      nextCursor: p < pages - 1 ? `cur_${p + 1}` : null,
      terminated: p === pages - 1,
      tweets,
    });
  }
  return { batches, aboutResponses };
}

async function runTest(name: string, fn: () => Promise<void>) {
  if (process.env.E2E_FILTER && !name.includes(process.env.E2E_FILTER)) return;
  const t0 = performance.now();
  try {
    await fn();
    console.log(`PASS [${Math.round(performance.now() - t0)}ms] ${name}`);
  } catch (err) {
    console.error(`FAIL [${Math.round(performance.now() - t0)}ms] ${name}`);
    throw err;
  }
}

await runTest('1. Warm startup & pre-render filtering + sustained infinite scroll + recycled DOM + diagnostics', async () => {
  const { batches, aboutResponses } = makeMixedDataset(4);
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: { HomeTimeline: batches },
    aboutResponses,
    htmlOptions: { transport: 'fetch', recycleDom: true, pageDelayMs: 10, engagementTicks: true },
  });
  try {
    await h.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: { excludedCodes: ['IN'], filteringMode: 'smooth', requireConfirmedLocation: true },
      filters: { hideAdsPromotions: true },
    });
    const seed = batches.flatMap((b) =>
      b.tweets.map((t) => ({ accountId: t.authorId, handle: t.handle, accountBasedIn: t.country! })),
    );
    await h.seedGeoCache(seed);

    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });
    await h.page.waitForTimeout(350);

    // Zero blocked/ads/SouthAsia rendered into DOM at all (removed pre-render!)
    const initial = await h.page.evaluate(() => {
      const s = (window as any).__xMockStats;
      return {
        renderedIds: s.renderedIds,
        visibleAtFirstPaint: s.visibleIdsAtFirstPaint,
        loadingLoops: s.loadingLoops,
        timelineRequests: s.timelineRequests,
      };
    });
    assert.equal(initial.loadingLoops, 0);
    assert.equal(initial.timelineRequests, 1);
    assert.ok(!initial.renderedIds.some((id: string) => {
      const t = batches[0]!.tweets.find((x) => x.id === id);
      return t && (t.country === 'India' || t.country === 'South Asia' || t.isPromoted);
    }), 'Blocked/ad posts must not enter X renderer on warm cache');

    // Scroll through all 4 consecutive batches
    for (let s = 0; s < 12; s++) {
      const done = await h.page.evaluate(() => {
        window.scrollBy(0, 1600);
        return Boolean((window as any).__xMockStats?.terminated);
      });
      await h.page.waitForTimeout(200);
      if (done) break;
    }

    const after = await h.page.evaluate(() => ({
      stats: (window as any).__xMockStats,
      diag: (window as any).__xAlgorithmDiagnostics?.snapshot?.(),
    }));
    assert.equal(after.stats.loadingLoops, 0);
    assert.equal(after.stats.terminated, true);
    assert.ok(after.diag, 'Diagnostics snapshot should be exposed when enabled');
    assert.ok(after.diag.networkTransform.avgMs < 10, `Expected <10ms transform avg, got ${after.diag.networkTransform.avgMs}ms`);
    assert.equal(h.aboutCallLog.length, 0, 'Warm cache must trigger 0 AboutAccountQuery calls');
  } finally {
    await h.cleanup();
  }
});

await runTest('2. Cold startup Smooth mode + slow/503/429 backoff + live DOM hiding on late exclusion', async () => {
  const tweets: FixtureTweetSpec[] = Array.from({ length: 10 }, (_, i) => ({
    id: String(7000 + i),
    authorId: String(8000 + i),
    handle: `cold_s_${i}`,
    text: `Cold post ${i}`,
  }));
  const batches: TimelinePageBatch[] = [
    { cursor: null, nextCursor: 'p2', tweets: tweets.slice(0, 5) },
    { cursor: 'p2', nextCursor: null, terminated: true, tweets: tweets.slice(5) },
  ];
  const aboutResponses: Record<string, any> = {
    cold_s_0: { status: 200, accountId: '8000', accountBasedIn: 'India', delayMs: 25 },
    cold_s_1: { status: 200, accountId: '8001', accountBasedIn: 'Japan', delayMs: 40 },
    cold_s_2: { status: 503 },
    cold_s_3: { status: 200, accountId: '8003', accountBasedIn: null }, // unavailable
    cold_s_4: { status: 429, retryAfterSec: 120 },
  };
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: { HomeTimeline: batches },
    aboutResponses,
    htmlOptions: { transport: 'fetch', pageDelayMs: 10 },
  });
  try {
    await h.setPreferences({
      filterEnabled: true,
      country: { excludedCodes: ['IN'], filteringMode: 'smooth', lookupPlatformMetadata: true },
    });
    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });
    // Smooth mode renders immediately without blank stalls, then async L3 hides cold_s_0 (India)
    await h.page.waitForFunction(() => {
      const el = document.querySelector('[data-fixture-handle="cold_s_0"]');
      return el && el.getAttribute('data-xa-hidden') === '1';
    }, null, { timeout: 8000 });
    const jpVisible = await h.page.evaluate(() => {
      const el = document.querySelector('[data-fixture-handle="cold_s_1"]');
      return el && getComputedStyle(el).display !== 'none';
    });
    assert.equal(jpVisible, true);
    const loops = await h.page.evaluate(() => (window as any).__xMockStats.loadingLoops);
    assert.equal(loops, 0, 'Cold/429 lookups must never freeze or loop pagination');
  } finally {
    await h.cleanup();
  }
});

await runTest('3. Strict mode withholds unknown batch without pagination loop + shows honest status', async () => {
  const coldTweets: FixtureTweetSpec[] = Array.from({ length: 6 }, (_, i) => ({
    id: String(7500 + i),
    authorId: String(8500 + i),
    handle: `strict_u_${i}`,
    text: `Strict unknown ${i}`,
  }));
  const aboutResponses: Record<string, any> = {};
  for (const t of coldTweets) {
    aboutResponses[t.handle] = { status: 200, accountId: t.authorId, accountBasedIn: 'Japan', delayMs: 25 };
  }
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: {
      HomeTimeline: [
        { cursor: null, nextCursor: 'page2', tweets: coldTweets },
        { cursor: 'page2', nextCursor: null, terminated: true, tweets: [] },
      ],
    },
    aboutResponses,
    htmlOptions: { transport: 'fetch', pageDelayMs: 10 },
  });
  try {
    await h.setPreferences({
      filterEnabled: true,
      country: { excludedCodes: ['IN'], filteringMode: 'strict', requireConfirmedLocation: true },
    });
    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForTimeout(700);
    const state = await h.page.evaluate(() => ({
      rendered: (window as any).__xMockStats.renderedIds.length,
      requests: (window as any).__xMockStats.timelineRequests,
      loops: (window as any).__xMockStats.loadingLoops,
      controls: document.querySelectorAll('#x-algorithm-filter-toggle, #x-algorithm-status-pill').length,
    }));
    assert.equal(state.rendered, 0, 'Unverified posts must not visibly render in Strict mode');
    assert.equal(state.requests, 1, 'Strict mode must pause Bottom cursor on empty batch instead of looping');
    assert.equal(state.loops, 0);
    assert.equal(state.controls, 0);
    const status = await h.getTimelineStatus();
    assert.ok(status?.strict.pausedCursor || status?.strict.pendingCount || status?.strict.readyCount);
  } finally {
    await h.cleanup();
  }
});

await runTest('4. XHR transport + modules + reposts + quotes + unsupported fallback + For You/Following switch', async () => {
  const forYou: TimelinePageBatch[] = [
    {
      cursor: null,
      nextCursor: 'p2',
      tweets: [
        { id: '9101', authorId: '1', handle: 'jp_a', text: 'Allowed XHR 1', country: 'Japan' },
        { id: '9102', authorId: '2', handle: 'in_b', text: 'Blocked XHR', country: 'India' },
        { id: '9103', authorId: '1', handle: 'jp_a', text: 'Quote blocked', quoted: { id: '99', authorId: '2', handle: 'in_b', text: 'Q' } },
        { id: '9104', authorId: '1', handle: 'jp_a', text: 'Mod ok', moduleGroupId: 'm1' },
        { id: '9105', authorId: '2', handle: 'in_b', text: 'Mod bad', moduleGroupId: 'm1' },
        { id: '9107', authorId: '1', handle: 'jp_a', text: 'Allowed XHR 2', country: 'Japan' },
        { id: '9108', authorId: '1', handle: 'jp_a', text: 'Allowed XHR 3', country: 'Japan' },
        { id: '9109', authorId: '1', handle: 'jp_a', text: 'Allowed XHR 4', country: 'Japan' },
        { id: '9110', authorId: '1', handle: 'jp_a', text: 'Allowed XHR 5', country: 'Japan' },
      ],
    },
    { cursor: 'p2', nextCursor: null, unsupported: true, tweets: [{ id: '9106', authorId: '2', handle: 'in_b', text: 'Fallback blocked' }] },
  ];
  const following: TimelinePageBatch[] = [
    {
      cursor: null,
      nextCursor: null,
      terminated: true,
      tweets: [
        { id: '9201', authorId: '1', handle: 'jp_a', text: 'Following allowed', country: 'Japan' },
        { id: '9202', authorId: '2', handle: 'in_b', text: 'Following blocked', country: 'India' },
      ],
    },
  ];
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: { HomeTimeline: forYou, HomeLatestTimeline: following },
    aboutResponses: {
      jp_a: { status: 200, accountId: '1', accountBasedIn: 'Japan' },
      in_b: { status: 200, accountId: '2', accountBasedIn: 'India' },
    },
    htmlOptions: { transport: 'xhr', pageDelayMs: 10 },
  });
  try {
    await h.setPreferences({ filterEnabled: true, country: { excludedCodes: ['IN'], filteringMode: 'smooth' } });
    await h.seedGeoCache([
      { accountId: '1', handle: 'jp_a', accountBasedIn: 'Japan' },
      { accountId: '2', handle: 'in_b', accountBasedIn: 'India' },
    ]);
    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });
    await h.page.waitForTimeout(300);

    const renderedForYou = await h.page.evaluate(() => (window as any).__xMockStats.renderedIds);
    assert.deepEqual(
      renderedForYou,
      ['9101', '9104', '9107', '9108', '9109', '9110'],
      'XHR must strip 9102, 9103 (quote), and 9105 (module) pre-render',
    );

    // Scroll to page 2 (unsupported schema) -> DOM fallback hides 9106
    await h.page.evaluate(() => window.scrollBy(0, 2000));
    await h.page.waitForFunction(() => document.querySelector('[data-fixture-id="9106"]')?.getAttribute('data-xa-hidden') === '1', null, { timeout: 5000 });

    // Switch to Following tab -> HomeLatestTimeline pre-render strips 9202
    await h.page.click('#tab-following');
    await h.page.waitForTimeout(300);
    const renderedFollowing = await h.page.evaluate(() =>
      Array.from(document.querySelectorAll('article[data-testid="tweet"]')).map((a) => a.getAttribute('data-fixture-id')),
    );
    assert.deepEqual(renderedFollowing, ['9201']);
  } finally {
    await h.cleanup();
  }
});

await runTest('5. Multi-tab shared lookups + pref switch without refetch + On/Off toggle restore + SW storage hydration', async () => {
  const sharedBatch: TimelinePageBatch[] = [
    {
      cursor: null,
      nextCursor: null,
      terminated: true,
      tweets: [
        { id: '9301', authorId: '301', handle: 'shared_cold', text: 'Shared unknown' },
        { id: '9302', authorId: '302', handle: 'warm_in', text: 'Warm India' },
      ],
    },
  ];
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: { HomeTimeline: sharedBatch },
    aboutResponses: {
      shared_cold: { status: 200, accountId: '301', accountBasedIn: 'Japan', delayMs: 40 },
      warm_in: { status: 200, accountId: '302', accountBasedIn: 'India' },
    },
    htmlOptions: { transport: 'fetch', pageDelayMs: 15 },
  });
  try {
    await h.setPreferences({ filterEnabled: true, country: { excludedCodes: ['IN'], filteringMode: 'smooth' } });
    await h.seedGeoCache([{ accountId: '302', handle: 'warm_in', accountBasedIn: 'India' }]);

    const tab2 = await h.context.newPage();
    await Promise.all([
      h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' }),
      tab2.goto('https://x.com/home', { waitUntil: 'domcontentloaded' }),
    ]);
    await h.page.waitForTimeout(600);

    const sharedCalls = h.aboutCallLog.filter((c) => c.handle === 'shared_cold').length;
    assert.equal(sharedCalls, 1, `Multi-tab coordination must issue only 1 lookup for shared_cold, got ${sharedCalls}`);

    // Change country exclusion from India -> Japan; shared_cold (Japan) must hide without new network lookup!
    const callsBeforePrefChange = h.aboutCallLog.length;
    await h.setPreferences({ filterEnabled: true, country: { excludedCodes: ['JP'], filteringMode: 'smooth' } });
    await h.page.waitForFunction(
      () => document.querySelector('[data-fixture-id="9301"]')?.getAttribute('data-xa-hidden') === '1',
      null,
      { timeout: 5000 },
    );
    assert.equal(h.aboutCallLog.length, callsBeforePrefChange, 'Pref change must recompute from cached metadata without refetching');

    // Turning filtering off restores DOM-hidden posts and keeps the reload count for the popup.
    await h.sendExtMessage('xalg:set_filter_enabled', { enabled: false });
    await h.page.waitForTimeout(150);
    const afterOff = await h.page.evaluate(() => ({
      hiddenCount: document.querySelectorAll('article[data-xa-hidden]').length,
      controls: document.querySelectorAll('#x-algorithm-filter-toggle, #x-algorithm-status-pill').length,
    }));
    assert.equal(afterOff.hiddenCount, 0);
    assert.equal(afterOff.controls, 0);
    assert.ok((await h.getTimelineStatus())?.preFiltered > 0, 'Popup should still offer reload to restore pre-filtered posts');
    await tab2.close();
  } finally {
    await h.cleanup();
  }
});

await runTest('6. Mobile viewport + 4x CPU throttling + slow network', async () => {
  const { batches, aboutResponses } = makeMixedDataset(2);
  const h = await launchExtensionHarness(
    DIST_DIR,
    {
      batchesByOp: { HomeTimeline: batches },
      aboutResponses,
      htmlOptions: { transport: 'fetch', recycleDom: true, pageDelayMs: 40 },
    },
    { width: 390, height: 844 },
  );
  try {
    await h.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: { excludedCodes: ['IN'], filteringMode: 'smooth' },
    });
    await h.seedGeoCache(
      batches.flatMap((b) => b.tweets.map((t) => ({ accountId: t.authorId, handle: t.handle, accountBasedIn: t.country! }))),
    );
    const cdp = await h.context.newCDPSession(h.page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 80,
      downloadThroughput: 400 * 1024,
      uploadThroughput: 200 * 1024,
    });

    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 15000 });
    await h.page.waitForTimeout(400);
    await h.page.evaluate(() => window.scrollBy(0, 1200));
    await h.page.waitForTimeout(500);

    const res = await h.page.evaluate(() => ({
      loops: (window as any).__xMockStats.loadingLoops,
      diag: (window as any).__xAlgorithmDiagnostics?.snapshot?.(),
    }));
    assert.equal(res.loops, 0);
    assert.ok(res.diag.networkTransform.avgMs < 40, `Even under 4x CPU throttle, transform avg was ${res.diag.networkTransform.avgMs}ms`);
  } finally {
    await h.cleanup();
  }
});

await runTest('7. Sustained deep scroll after reload, L2 IDB fallback after L1 clear, and broad umbrella regions', async () => {
  const batches: TimelinePageBatch[] = [];
  const aboutResponses: Record<string, any> = {
    broad_eu: { status: 200, accountId: '8801', accountBasedIn: 'Europe' },
    broad_af: { status: 200, accountId: '8802', accountBasedIn: 'Africa' },
    broad_wa: { status: 200, accountId: '8803', accountBasedIn: 'West Asia' },
    deep_in_l2: { status: 200, accountId: '8804', accountBasedIn: 'India' },
    deep_cold_in: { status: 200, accountId: '8805', accountBasedIn: 'India', delayMs: 20 },
    deep_cold_jp: { status: 200, accountId: '8806', accountBasedIn: 'Japan', delayMs: 20 },
  };
  for (let p = 0; p < 12; p++) {
    const tweets: FixtureTweetSpec[] = [];
    for (let i = 0; i < 16; i++) {
      const idx = p * 16 + i;
      const postId = String(700000 + idx);
      if (p === 0 && i === 0) {
        tweets.push({ id: postId, authorId: '8801', handle: 'broad_eu', text: 'Europe post', country: 'Europe' });
      } else if (p === 0 && i === 1) {
        tweets.push({ id: postId, authorId: '8802', handle: 'broad_af', text: 'Africa post', country: 'Africa' });
      } else if (p === 0 && i === 2) {
        tweets.push({ id: postId, authorId: '8803', handle: 'broad_wa', text: 'West Asia post', country: 'West Asia' });
      } else if (p === 8 && i === 0) {
        tweets.push({ id: postId, authorId: '8804', handle: 'deep_in_l2', text: 'Deep L2 India post', country: 'India' });
      } else if (p === 10 && i === 0) {
        tweets.push({ id: postId, authorId: '8805', handle: 'deep_cold_in', text: 'Deep cold India after reload' });
      } else {
        const handle = `jp_deep_${idx}`;
        const accountId = String(900000 + idx);
        aboutResponses[handle] = { status: 200, accountId, accountBasedIn: 'Japan' };
        tweets.push({ id: postId, authorId: accountId, handle, text: `Allowed deep ${idx}`, country: 'Japan' });
      }
    }
    batches.push({
      cursor: p === 0 ? null : `dcur_${p}`,
      nextCursor: p < 11 ? `dcur_${p + 1}` : null,
      terminated: p === 11,
      tweets,
    });
  }

  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: { HomeTimeline: batches },
    aboutResponses,
    htmlOptions: { transport: 'fetch', recycleDom: true, pageDelayMs: 8 },
  });
  try {
    await h.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: { excludedCodes: ['IN', 'PK'], blockedRegions: ['south_asia'], filteringMode: 'smooth', requireConfirmedLocation: true },
    });
    const warmSeed = batches
      .flatMap((b) => b.tweets)
      .filter((t) => t.country)
      .map((t) => ({ accountId: t.authorId, handle: t.handle, accountBasedIn: t.country! }));
    await h.seedGeoCache(warmSeed);

    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });
    await h.page.waitForTimeout(250);

    // Reload tab cleanly to exercise sessionEpoch/tabGenerations reset + scroll through all 12 batches
    await h.page.reload({ waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });

    // Remove L1 snapshot key from chrome.storage.local only (IDB remains intact!) to verify L2 fallback
    const extPage = await h.context.newPage();
    await extPage.goto(`chrome-extension://${h.extensionId}/popup.html`);
    await extPage.evaluate(async () => {
      await chrome.storage.local.remove('x_algorithm_l1_geo_v1');
    });
    await extPage.close();

    // Scroll deterministically through all 12 pages until pagination reaches bottom
    for (let s = 0; s < 30; s++) {
      const done = await h.page.evaluate(() => {
        window.scrollTo(0, document.body.scrollHeight);
        return Boolean((window as any).__xMockStats?.terminated);
      });
      await h.page.waitForTimeout(160);
      if (done) break;
    }

    // Confirm pagination reached page 12 and post-reload cold India lookup (deep_cold_in) hid via DOM
    try {
      await h.page.waitForFunction(() => {
        const el = document.querySelector('[data-fixture-handle="deep_cold_in"]');
        return el && el.getAttribute('data-xa-hidden') === '1';
      }, null, { timeout: 12000 });
    } catch (err) {
      const debugState = await h.page.evaluate(() => {
        const el = document.querySelector('[data-fixture-handle="deep_cold_in"]');
        return {
          stats: (window as any).__xMockStats,
          deepColdPresent: Boolean(el),
          deepColdAttr: el?.getAttribute('data-xa-hidden') ?? null,
          diag: (window as any).__xAlgorithmDiagnostics?.snapshot?.() ?? null,
        };
      });
      const swDiag = await h.sendExtMessage('xalg:get_sw_diagnostics');
      console.error('TEST 7 DEBUG:', JSON.stringify({ debugState, aboutCallLog: h.aboutCallLog, swDiag }, null, 2));
      throw err;
    }

    const renderedIds: string[] = await h.page.evaluate(() => (window as any).__xMockStats.renderedIds);
    // Warm IDB blocked deep_in_l2 must have been blocked pre-render without needing network AboutAccountQuery
    assert.ok(!renderedIds.includes(String(700000 + 8 * 16)), 'IDB-cached India post deep in batch 8 must not render');
    assert.equal(h.aboutCallLog.filter((c) => c.handle === 'deep_in_l2').length, 0, 'deep_in_l2 must not re-query network');
    // Broad regions must NOT trigger AboutAccountQuery lookups
    for (const umbrellaHandle of ['broad_eu', 'broad_af', 'broad_wa']) {
      assert.equal(h.aboutCallLog.filter((c) => c.handle === umbrellaHandle).length, 0, `${umbrellaHandle} must not re-loop AboutAccountQuery`);
    }
  } finally {
    await h.cleanup();
  }
});

await runTest('8. Native AboutAccountQuery passthrough, ViewerBadgeCounts 429 isolation, and native metadata reuse', async () => {
  const tweets: FixtureTweetSpec[] = [
    { id: '801', authorId: '501', handle: 'cold_badge_in', text: 'Needs lookup despite ViewerBadgeCounts 429' },
    { id: '802', authorId: '502', handle: 'native_target', text: 'Post from natively checked account' },
  ];
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: {
      HomeTimeline: [
        { cursor: null, nextCursor: null, terminated: true, tweets: [tweets[0]!] },
      ],
      HomeLatestTimeline: [
        { cursor: null, nextCursor: null, terminated: true, tweets: [tweets[1]!] },
      ],
    },
    aboutResponses: {
      cold_badge_in: { status: 200, accountId: '501', accountBasedIn: 'India', delayMs: 25 },
      native_target: { status: 200, accountId: '502', accountBasedIn: 'Germany', delayMs: 25 },
    },
    extraOpStatuses: {
      ViewerBadgeCounts: { status: 429, retryAfterSec: 600 },
    },
    htmlOptions: { transport: 'fetch', pageDelayMs: 10 },
  });
  try {
    await h.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: { excludedCodes: ['IN'], filteringMode: 'smooth' },
    });
    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });

    // Trigger ViewerBadgeCounts 429 FIRST? Wait: also verify ViewerBadgeCounts 429 BEFORE second lookup does NOT lock scheduler!
    const badgeStatus = await h.page.evaluate(() => (window as any).__xTriggerNonGeo429('ViewerBadgeCounts'));
    assert.equal(badgeStatus, 429);

    await h.page.waitForFunction(() => {
      const el = document.querySelector('[data-fixture-handle="cold_badge_in"]');
      return el && el.getAttribute('data-xa-hidden') === '1';
    }, null, { timeout: 8000 });

    const swBeforeNative = await h.sendExtMessage('xalg:get_sw_diagnostics');
    assert.ok(swBeforeNative.otherRateLimitEvents >= 1, 'ViewerBadgeCounts 429 must be recorded under otherRateLimitEvents');
    assert.equal(swBeforeNative.aboutRateLimitEvents, 0, 'ViewerBadgeCounts 429 must NOT poison AboutAccountQuery circuit breaker');

    // Trigger native About This Account check and confirm untouched passthrough + reuse
    const nativeRes = await h.page.evaluate(() => (window as any).__xTriggerNativeAbout('native_target'));
    assert.deepEqual(nativeRes, { ok: true, status: 200, accountBasedIn: 'Germany', locationAccurate: true });
    await h.page.waitForTimeout(250);
    const swAfterNative = await h.sendExtMessage('xalg:get_sw_diagnostics');
    assert.ok(swAfterNative.nativeAboutEvents >= 1, 'Native About request must notify SW priority pause');

    // Switch to Following containing native_target: must reuse cached Germany result with 0 extra About calls
    const callsBeforeReuse = h.aboutCallLog.filter((c) => c.handle === 'native_target').length;
    await h.page.click('#tab-following');
    await h.page.waitForFunction(() => document.querySelector('[data-fixture-handle="native_target"]'), null, { timeout: 5000 });
    await h.page.waitForTimeout(300);
    const callsAfterReuse = h.aboutCallLog.filter((c) => c.handle === 'native_target').length;
    assert.equal(callsAfterReuse, callsBeforeReuse, 'Reused native AboutAccountQuery metadata must avoid duplicate extension call');
  } finally {
    await h.cleanup();
  }
});

await runTest('9. Strict mode withheld feed shows honest rate-limit notice on 429 without leaking posts', async () => {
  const coldTweets: FixtureTweetSpec[] = Array.from({ length: 4 }, (_, i) => ({
    id: `950${i}`,
    authorId: `960${i}`,
    handle: `strict_rl_${i}`,
    text: `Strict rate limited ${i}`,
  }));
  const aboutResponses: Record<string, any> = {};
  for (const t of coldTweets) {
    aboutResponses[t.handle] = { status: 429, retryAfterSec: 300 };
  }
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: {
      HomeTimeline: [{ cursor: null, nextCursor: null, terminated: true, tweets: coldTweets }],
    },
    aboutResponses,
    htmlOptions: { transport: 'fetch', pageDelayMs: 10 },
  });
  try {
    await h.setPreferences({
      filterEnabled: true,
      country: { excludedCodes: ['IN'], filteringMode: 'strict', requireConfirmedLocation: true },
    });
    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    const deadline = Date.now() + 8000;
    let status = await h.getTimelineStatus();
    while ((status?.rateLimitedUntil ?? 0) <= Date.now() && Date.now() < deadline) {
      await h.page.waitForTimeout(200);
      status = await h.getTimelineStatus();
    }
    assert.ok(status?.rateLimitedUntil > Date.now(), 'Popup receives the country rate-limit cooldown');
    const { prefs } = await h.sendExtMessage('xalg:get_popup_state');
    assert.match(formatCountryCheckStatus(prefs, status, status.strict), /Strict: Paused by rate limit/);
    const rendered = await h.page.evaluate(() => (window as any).__xMockStats.renderedIds.length);
    assert.equal(rendered, 0, 'Strict mode must never render unverified posts on 429');
    assert.equal(h.aboutCallLog.length, 1, 'Circuit breaker must halt after first 429 with zero retry storm');
  } finally {
    await h.cleanup();
  }
});

await runTest('10. Region inheritance (South Asia -> Sri Lanka), L0+L2 persistence across SW restart, zero lookups on region toggle, and live native correction', async () => {
  const tweets: FixtureTweetSpec[] = [
    { id: '9701', authorId: '9801', handle: 'lk_region_user', text: 'Colombo update from Sri Lanka' },
    { id: '9702', authorId: '9802', handle: 'in_direct_user', text: 'Delhi update from India' },
    { id: '9703', authorId: '9803', handle: 'correct_target', text: 'Initially Africa then corrected to India' },
    { id: '9704', authorId: '9804', handle: 'jp_keep_user', text: 'Tokyo weather update' },
  ];
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: {
      HomeTimeline: [{ cursor: null, nextCursor: null, terminated: true, tweets }],
    },
    aboutResponses: {
      lk_region_user: { status: 200, accountId: '9801', accountBasedIn: 'Sri Lanka', delayMs: 25 },
      in_direct_user: { status: 200, accountId: '9802', accountBasedIn: 'India', delayMs: 25 },
      correct_target: { status: 200, accountId: '9803', accountBasedIn: 'India', delayMs: 25 },
      jp_keep_user: { status: 200, accountId: '9804', accountBasedIn: 'Japan', delayMs: 25 },
    },
    htmlOptions: { transport: 'fetch', pageDelayMs: 10 },
  });
  try {
    await h.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: {
        excludedCodes: ['IN'],
        blockedRegions: ['south_asia'],
        filteringMode: 'smooth',
        requireConfirmedLocation: true,
      },
    });
    await h.seedGeoCache([
      { accountId: '9801', handle: 'lk_region_user', accountBasedIn: 'Sri Lanka', locationAccurate: true },
      { accountId: '9802', handle: 'in_direct_user', accountBasedIn: 'India', locationAccurate: true },
      { accountId: '9803', handle: 'correct_target', accountBasedIn: 'Africa', locationAccurate: true },
      { accountId: '9804', handle: 'jp_keep_user', accountBasedIn: 'Japan', locationAccurate: true },
    ]);

    // Clear storage L1 snapshot and stop SW so restart rehydrates L0 + L1 from persistent L2
    const extPage = await h.context.newPage();
    await extPage.goto(`chrome-extension://${h.extensionId}/popup.html`);
    await extPage.evaluate(async () => {
      await chrome.storage.local.remove('x_algorithm_l1_geo_v1');
    });
    await extPage.close();
    await h.stopServiceWorkers();

    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });
    await h.page.waitForTimeout(300);

    // Sri Lanka (LK) inherited from South Asia and India (IN) must both be blocked pre-render without AboutAccountQuery calls
    const renderedInitial: string[] = await h.page.evaluate(() => (window as any).__xMockStats.renderedIds);
    assert.ok(!renderedInitial.includes('9701'), 'Sri Lanka post must be blocked pre-render via blockedRegions: south_asia even after cold SW/L2 restore');
    assert.ok(!renderedInitial.includes('9702'), 'India post must be blocked pre-render');
    assert.ok(renderedInitial.includes('9703'), 'Africa post must pass initially when only South Asia + India are blocked');
    assert.ok(renderedInitial.includes('9704'), 'Japan post must render');
    assert.equal(h.aboutCallLog.length, 0, 'Warm L0+L2 restore must not trigger extra AboutAccountQuery lookups');

    // Toggle blockedRegions off while keeping excludedCodes: ['IN'] -> triggers zero AboutAccountQuery calls
    const callsBeforeToggle = h.aboutCallLog.length;
    await h.setPreferences({
      filterEnabled: true,
      country: { excludedCodes: ['IN'], blockedRegions: [] },
    });
    await h.page.waitForTimeout(250);
    assert.equal(h.aboutCallLog.length, callsBeforeToggle, 'Toggling blockedRegions off must not trigger new network lookups');

    // Native AboutAccountQuery correction within TTL (Africa -> India) must immediately hide mounted DOM tweet
    const nativeCorrected = await h.page.evaluate(() => (window as any).__xTriggerNativeAbout('correct_target'));
    assert.deepEqual(nativeCorrected, { ok: true, status: 200, accountBasedIn: 'India', locationAccurate: true });
    await h.page.waitForFunction(() => {
      const el = document.querySelector('[data-fixture-handle="correct_target"]');
      return el && el.getAttribute('data-xa-hidden') === '1';
    }, null, { timeout: 8000 });
  } finally {
    await h.cleanup();
  }
});

await runTest('11. Unavailable stale refresh stays blocked across L1 clear + browser restart while IN->JP & JP->IN update L0', async () => {
  const tweets: FixtureTweetSpec[] = [
    { id: '99100', authorId: '9910', handle: 'in_fail_keep', text: 'Expired blocked hits unavailable refresh' },
    { id: '99110', authorId: '9911', handle: 'in_to_jp', text: 'Expired blocked moves from India to Japan' },
    { id: '99120', authorId: '9912', handle: 'jp_to_in', text: 'Japan moves to India via native correction' },
    { id: '99130', authorId: '9913', handle: 'jp_safe_end', text: 'Always allowed Japan post' },
  ];
  const session1 = await launchExtensionHarness(DIST_DIR, {
    preserveUserDataDir: true,
    batchesByOp: {
      HomeTimeline: [{ cursor: null, nextCursor: null, terminated: true, tweets }],
    },
    aboutResponses: {
      in_fail_keep: { status: 200, accountId: '9910', unavailable: true, delayMs: 20 },
      in_to_jp: { status: 200, accountId: '9911', accountBasedIn: 'Japan', locationAccurate: true, delayMs: 20 },
      jp_to_in: { status: 200, accountId: '9912', accountBasedIn: 'India', locationAccurate: true, delayMs: 20 },
    },
    htmlOptions: { transport: 'fetch', pageDelayMs: 10 },
  });

  const sharedDir = session1.userDataDir;
  try {
    await session1.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: {
        excludedCodes: ['IN'],
        blockedRegions: [],
        filteringMode: 'smooth',
        requireConfirmedLocation: true,
        lookupPlatformMetadata: true,
      },
    });

    // Seed expired confirmed platform metadata for 9910 & 9911 directly into IDB, and fresh Japan for 9912 & 9913
    const extPage = await session1.context.newPage();
    await extPage.goto(`chrome-extension://${session1.extensionId}/popup.html`);
    await extPage.evaluate(async () => {
      const now = Date.now();
      const oldTs = now - 10 * 86_400_000;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('XAlgorithmDB');
        req.onupgradeneeded = () => {
          const d = req.result;
          const s = d.objectStoreNames.contains('geo') ? req.transaction!.objectStore('geo') : d.createObjectStore('geo', { keyPath: 'accountId' });
          if (!s.indexNames.contains('handle')) s.createIndex('handle', 'handle', { unique: false });
          if (!s.indexNames.contains('code')) s.createIndex('code', 'code', { unique: false });
          if (!s.indexNames.contains('nextRefreshAt')) s.createIndex('nextRefreshAt', 'nextRefreshAt', { unique: false });
          if (!s.indexNames.contains('updatedAt')) s.createIndex('updatedAt', 'updatedAt', { unique: false });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('geo', 'readwrite');
        const store = tx.objectStore('geo');
        store.put({ accountId: '9910', handle: 'in_fail_keep', code: 'IN', label: 'India', macroRegion: 'south_asia', provenance: 'platform_inferred', locationAccurate: true, rawProfileLocation: null, rawPlatformLocation: 'India', updatedAt: oldTs, nextRefreshAt: now - 5_000, attempts: 1, negativeUntil: null, lastFailureAt: null, consecutiveFailures: 0 });
        store.put({ accountId: '9911', handle: 'in_to_jp', code: 'IN', label: 'India', macroRegion: 'south_asia', provenance: 'platform_inferred', locationAccurate: true, rawProfileLocation: null, rawPlatformLocation: 'India', updatedAt: oldTs, nextRefreshAt: now - 5_000, attempts: 1, negativeUntil: null, lastFailureAt: null, consecutiveFailures: 0 });
        store.put({ accountId: '9912', handle: 'jp_to_in', code: 'JP', label: 'Japan', macroRegion: 'east_asia', provenance: 'platform_inferred', locationAccurate: true, rawProfileLocation: null, rawPlatformLocation: 'Japan', updatedAt: now, nextRefreshAt: now + 7 * 86_400_000, attempts: 1, negativeUntil: null, lastFailureAt: null, consecutiveFailures: 0 });
        store.put({ accountId: '9913', handle: 'jp_safe_end', code: 'JP', label: 'Japan', macroRegion: 'east_asia', provenance: 'platform_inferred', locationAccurate: true, rawProfileLocation: null, rawPlatformLocation: 'Japan', updatedAt: now, nextRefreshAt: now + 7 * 86_400_000, attempts: 1, negativeUntil: null, lastFailureAt: null, consecutiveFailures: 0 });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      await chrome.storage.local.remove('x_algorithm_l1_geo_v1');
    });
    await extPage.close();
    await session1.stopServiceWorkers();

    await session1.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await session1.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });

    const rendered1: string[] = await session1.page.evaluate(() => (window as any).__xMockStats.renderedIds);
    assert.ok(!rendered1.includes('99100'), 'Expired blocked account in_fail_keep must stay blocked pre-render');
    assert.ok(!rendered1.includes('99110'), 'Expired blocked account in_to_jp must start blocked pre-render');
    assert.ok(rendered1.includes('99120'), 'Initially allowed jp_to_in must render');
    assert.ok(rendered1.includes('99130'), 'jp_safe_end must render');

    // Trigger native correction JP -> IN and wait for background stale refreshes (9910 -> unavailable, 9911 -> Japan)
    const nativeJpToIn = await session1.page.evaluate(() => (window as any).__xTriggerNativeAbout('jp_to_in'));
    assert.deepEqual(nativeJpToIn, { ok: true, status: 200, accountBasedIn: 'India', locationAccurate: true });
    await session1.page.waitForFunction(() => {
      const el = document.querySelector('[data-fixture-handle="jp_to_in"]');
      return el && el.getAttribute('data-xa-hidden') === '1';
    }, null, { timeout: 8000 });

    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      const sawFail = session1.aboutCallLog.some((c) => c.handle === 'in_fail_keep');
      const sawJp = session1.aboutCallLog.some((c) => c.handle === 'in_to_jp');
      if (sawFail && sawJp) break;
      await session1.page.waitForTimeout(200);
    }
    assert.ok(session1.aboutCallLog.some((c) => c.handle === 'in_fail_keep'), 'Stale blocked in_fail_keep must attempt low-priority refresh');
    assert.ok(session1.aboutCallLog.some((c) => c.handle === 'in_to_jp'), 'Stale blocked in_to_jp must attempt low-priority refresh');

    // Simulate L1 eviction / storage snapshot wipe before full browser restart
    const wipePage = await session1.context.newPage();
    await wipePage.goto(`chrome-extension://${session1.extensionId}/popup.html`);
    await wipePage.evaluate(async () => {
      await chrome.storage.local.remove('x_algorithm_l1_geo_v1');
    });
    await wipePage.close();
  } finally {
    await session1.cleanup();
  }

  // Real browser restart on the exact same userDataDir with ZERO seed helpers and empty aboutResponses
  const session2 = await launchExtensionHarness(DIST_DIR, {
    userDataDir: sharedDir,
    batchesByOp: {
      HomeTimeline: [{ cursor: null, nextCursor: null, terminated: true, tweets }],
    },
    aboutResponses: {},
    htmlOptions: { transport: 'fetch', pageDelayMs: 10 },
  });
  try {
    await session2.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await session2.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });
    await session2.page.waitForTimeout(300);

    const rendered2: string[] = await session2.page.evaluate(() => (window as any).__xMockStats.renderedIds);
    assert.ok(!rendered2.includes('99100'), 'in_fail_keep (failed/unavailable refresh + L1 cleared + browser restart) MUST stay blocked pre-render');
    assert.ok(!rendered2.includes('99120'), 'jp_to_in (corrected to India) MUST stay blocked pre-render after restart');
    assert.ok(rendered2.includes('99110'), 'in_to_jp (corrected to Japan) MUST invalidate L0 and render after restart');
    assert.ok(rendered2.includes('99130'), 'jp_safe_end must render');
    assert.equal(session2.aboutCallLog.length, 0, 'Warm restart recovery + cooldown must trigger 0 extra AboutAccountQuery calls');
  } finally {
    await session2.cleanup();
    fs.rmSync(sharedDir, { recursive: true, force: true });
  }
});

await runTest('12. Rapid regional toggling rejects stale L0 syncs and unknown accounts preempt stale revalidation', async () => {
  const tweets: FixtureTweetSpec[] = [
    { id: '99200', authorId: '9920', handle: 'lk_toggle_u', text: 'Sri Lanka rapid toggle' },
    { id: '99210', authorId: '9921', handle: 'in_toggle_u', text: 'India direct stays excluded' },
    { id: '99220', authorId: '9922', handle: 'stale_one', text: 'Expired India stale 1' },
    { id: '99230', authorId: '9923', handle: 'cold_unknown_u', text: 'Cold unknown author must run before stale' },
  ];
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: {
      HomeTimeline: [{ cursor: null, nextCursor: null, terminated: true, tweets }],
    },
    aboutResponses: {
      cold_unknown_u: { status: 200, accountId: '9923', accountBasedIn: 'Japan', locationAccurate: true, delayMs: 25 },
      stale_one: { status: 200, accountId: '9922', accountBasedIn: 'India', locationAccurate: true, delayMs: 25 },
    },
    htmlOptions: { transport: 'fetch', pageDelayMs: 10 },
  });
  try {
    await h.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: {
        excludedCodes: ['IN'],
        blockedRegions: ['south_asia'],
        filteringMode: 'smooth',
        requireConfirmedLocation: true,
        lookupPlatformMetadata: true,
      },
    });
    const extPage = await h.context.newPage();
    await extPage.goto(`chrome-extension://${h.extensionId}/popup.html`);
    await extPage.evaluate(async () => {
      const now = Date.now();
      const oldTs = now - 10 * 86_400_000;
      const send = (type: string, payload: unknown) => new Promise((r) => chrome.runtime.sendMessage({ type, payload }, r));
      await send('xalg:ingest_about_account', { accountId: '9920', handle: 'lk_toggle_u', accountBasedIn: 'Sri Lanka', locationAccurate: true });
      await send('xalg:ingest_about_account', { accountId: '9921', handle: 'in_toggle_u', accountBasedIn: 'India', locationAccurate: true });
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('XAlgorithmDB');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('geo', 'readwrite');
        tx.objectStore('geo').put({ accountId: '9922', handle: 'stale_one', code: 'IN', label: 'India', macroRegion: 'south_asia', provenance: 'platform_inferred', locationAccurate: true, rawProfileLocation: null, rawPlatformLocation: 'India', updatedAt: oldTs, nextRefreshAt: now - 5_000, attempts: 1, negativeUntil: null, lastFailureAt: null, consecutiveFailures: 0 });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      await chrome.storage.local.remove('x_algorithm_l1_geo_v1');
    });
    await sessionRestartStop(h);
    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });

    // Wait for cold_unknown_u + stale_one ordering check
    await h.page.waitForTimeout(3500);
    const coldIdx = h.aboutCallLog.findIndex((c) => c.handle === 'cold_unknown_u');
    const staleIdx = h.aboutCallLog.findIndex((c) => c.handle === 'stale_one');
    assert.ok(coldIdx >= 0, 'cold_unknown_u must execute lookup');
    if (staleIdx >= 0) {
      assert.ok(coldIdx < staleIdx, 'Unknown author lookup must execute before low-priority stale revalidation');
    }
    assert.equal(h.aboutCallLog.some((c) => c.handle === 'lk_toggle_u' || c.handle === 'in_toggle_u'), false, 'Fresh cached accounts must not trigger extra AboutAccountQuery');

    // Rapid back-to-back region toggles ON -> OFF -> ON -> OFF without waiting
    await extPage.evaluate(async () => {
      const state: any = await new Promise((r) => chrome.runtime.sendMessage({ type: 'xalg:get_prefs' }, r));
      const base = state.prefs;
      const sendPrefs = (regions: string[]) =>
        new Promise((r) => chrome.runtime.sendMessage({
          type: 'xalg:update_preferences',
          payload: { ...base, country: { ...base.country, excludedCodes: ['IN'], blockedRegions: regions } },
        }, r));
      await Promise.all([
        sendPrefs(['south_asia']),
        sendPrefs([]),
        sendPrefs(['south_asia']),
        sendPrefs([]),
      ]);
    });
    await extPage.close();
    await h.page.waitForTimeout(300);

    // Final settled state: blockedRegions: [], excludedCodes: ['IN'] -> lk_toggle_u visible, in_toggle_u hidden!
    await h.page.reload({ waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });
    const renderedFinal: string[] = await h.page.evaluate(() => (window as any).__xMockStats.renderedIds);
    assert.ok(renderedFinal.includes('99200'), 'Rapid region toggle settling on [] must allow Sri Lanka');
    assert.ok(!renderedFinal.includes('99210'), 'Rapid region toggle settling on [] must still exclude direct India');
  } finally {
    await h.cleanup();
  }
});

await runTest('12b. Chromium IDB v2->v3 upgrade preserves geo records, filtered_log protects country category, and live quote role=link DOM blocks reliably', async () => {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xalgo-v2-upgrade-'));
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: {
      HomeTimeline: [
        {
          cursor: null,
          nextCursor: null,
          terminated: true,
          tweets: [
            { id: '99301', authorId: '88101', handle: 'us_host_q', text: 'Clean host commentary', country: 'United States' },
          ],
        },
      ],
    },
    aboutResponses: {
      us_host_q: { status: 200, accountId: '88101', accountBasedIn: 'United States', locationAccurate: true, delayMs: 10 },
      quoted_bd: { status: 200, accountId: '88102', accountBasedIn: 'Bangladesh', locationAccurate: true, delayMs: 10 },
    },
    userDataDir: profileDir,
  });
  try {
    // Recreate a v2 XAlgorithmDB on an idle extension origin page while SW is stopped, then wake SW to trigger v2 -> v3 upgrade
    await h.stopServiceWorkers();
    const extPage = await h.context.newPage();
    await extPage.goto(`chrome-extension://${h.extensionId}/manifest.json`);
    await extPage.evaluate(async () => {
      await new Promise<void>((resolve, reject) => {
        const del = indexedDB.deleteDatabase('XAlgorithmDB');
        del.onsuccess = () => resolve();
        del.onerror = () => reject(del.error);
        del.onblocked = () => reject(new Error('deleteDatabase XAlgorithmDB blocked'));
      });
      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('XAlgorithmDB', 2);
        req.onupgradeneeded = () => {
          const db = req.result;
          db.createObjectStore('posts', { keyPath: 'id' });
          db.createObjectStore('analyses', { keyPath: 'postId' });
          db.createObjectStore('embeddings', { keyPath: 'key' });
          db.createObjectStore('accounts', { keyPath: 'id' });
          const geo = db.createObjectStore('geo', { keyPath: 'accountId' });
          geo.createIndex('handle', 'handle', { unique: false });
          geo.createIndex('code', 'code', { unique: false });
          geo.createIndex('nextRefreshAt', 'nextRefreshAt', { unique: false });
          db.createObjectStore('clusters', { keyPath: 'id' });
          db.createObjectStore('feedback', { keyPath: 'id' });
          db.createObjectStore('interactions', { keyPath: 'id' });
          db.createObjectStore('learned_interests', { keyPath: 'key' });
          const fl = db.createObjectStore('filtered_log', { keyPath: 'postId' });
          fl.createIndex('timestamp', 'timestamp', { unique: false });
          db.createObjectStore('telemetry', { keyPath: 'id' });
        };
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['geo', 'filtered_log'], 'readwrite');
          tx.objectStore('geo').put({
            accountId: '88102',
            handle: 'quoted_bd',
            code: 'BD',
            label: 'Bangladesh',
            macroRegion: 'south_asia',
            provenance: 'platform_inferred',
            locationAccurate: true,
            updatedAt: Date.now() - 1000,
            nextRefreshAt: Date.now() + 86_400_000,
            attempts: 1,
            lastFailureAt: null,
            consecutiveFailures: 0,
            negativeUntil: null,
            rawPlatformLocation: 'Bangladesh',
            rawProfileLocation: null,
          });
          tx.objectStore('filtered_log').put({
            postId: '99302',
            authorHandle: 'quoted_bd',
            reasons: ['Excluded region: South Asia'],
            category: 'country',
            sources: ['for_you'],
            timestamp: Date.now(),
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        req.onerror = () => reject(req.error);
      });
    });

    await h.setPreferences({
      filterEnabled: true,
      country: { blockedRegions: ['south_asia'], excludedCodes: [], filteringMode: 'smooth', requireConfirmedLocation: true, lookupPlatformMetadata: true },
      filters: { hideAdsPromotions: true, hideAiGeneratedContent: true, aiGeneratedEvidence: 'disclosed_only' },
    });

    // Wake SW -> triggers v2 -> v3 upgrade while reading state
    const upgraded: any = await extPage.evaluate(async () => {
      const logRes = await new Promise<any>((r) => chrome.runtime.sendMessage({ type: 'xalg:get_country_blocked_posts', payload: { limit: 20 } }, r));
      // Attempt to overwrite country log entry '99302' via AI batch -> saveFilteredLog must keep 'country'
      await new Promise<any>((r) =>
        chrome.runtime.sendMessage(
          {
            type: 'xalg:evaluate_content_batch',
            payload: {
              posts: [
                {
                  id: '99302',
                  canonicalId: '99302',
                  authorId: '88102',
                  authorHandle: 'quoted_bd',
                  authorName: 'Quoted BD',
                  authorAvatar: '',
                  authorVerified: false,
                  authorBlueVerified: false,
                  isFollowing: null,
                  isFollowedBy: null,
                  isMutual: null,
                  createdAt: Date.now(),
                  collectedAt: Date.now(),
                  lastSeenAt: Date.now(),
                  sources: ['for_you'],
                  aiMediaDisclosed: true,
                  kind: 'post',
                  isThread: false,
                  inReplyToId: null,
                  inReplyToHandle: null,
                  repostedByHandle: null,
                  repostedById: null,
                  repostedByName: null,
                  text: 'Wake up everyone outraged!! Made with AI',
                  isLongForm: false,
                  language: 'en',
                  formats: ['text'],
                  media: [],
                  poll: null,
                  card: null,
                  quotedPost: null,
                  urls: [],
                  hashtags: [],
                  mentions: [],
                  metrics: { views: 0, likes: 0, reposts: 0, replies: 0, bookmarks: 0, quotes: 0 },
                  viewerState: { liked: false, reposted: false, bookmarked: false },
                  textHash: '99302:1',
                },
              ],
            },
          },
          r,
        ),
      );
      const afterOverwrite = await new Promise<any>((r) =>
        chrome.runtime.sendMessage({ type: 'xalg:get_country_blocked_posts', payload: { limit: 20 } }, r),
      );
      await new Promise((r) => setTimeout(r, 150));
      const afterSettledOverwrite = await new Promise<any>((r) =>
        chrome.runtime.sendMessage({ type: 'xalg:get_country_blocked_posts', payload: { limit: 20 } }, r),
      );
      const dbMeta = await new Promise<{ version: number; hasUpdatedAtIdx: boolean; hasAiScores: boolean; preservedCode: string | null }>((resolve, reject) => {
        const r = indexedDB.open('XAlgorithmDB');
        r.onsuccess = () => {
          const db = r.result;
          const tx = db.transaction('geo', 'readonly');
          const store = tx.objectStore('geo');
          const hasUpdatedAtIdx = store.indexNames.contains('updatedAt');
          const getReq = store.get('88102');
          getReq.onsuccess = () => {
            const val = getReq.result;
            db.close();
            resolve({
              version: db.version,
              hasUpdatedAtIdx,
              hasAiScores: db.objectStoreNames.contains('ai_scores'),
              preservedCode: val?.code ?? null,
            });
          };
        };
        r.onerror = () => reject(r.error);
      });
      return { logRes, afterOverwrite: afterSettledOverwrite ?? afterOverwrite, dbMeta };
    });
    await extPage.close();

    assert.equal(upgraded.dbMeta.version, 3);
    assert.equal(upgraded.dbMeta.hasUpdatedAtIdx, true);
    assert.equal(upgraded.dbMeta.hasAiScores, true);
    assert.equal(upgraded.dbMeta.preservedCode, 'BD');
    assert.ok(upgraded.afterOverwrite.items.some((i: any) => i.postId === '99302' && i.category === 'country'));

    // Also verify real Chromium DOM hides live-X <div role="link"> quote card quoting @quoted_bd without <a href*="/status/"> <time>
    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });
    await h.page.evaluate(() => {
      const col = document.querySelector('[data-testid="primaryColumn"]')!;
      const card = document.createElement('article');
      card.id = 'live-quote-dom-card';
      card.dataset.testid = 'tweet';
      card.innerHTML =
        '<div data-testid="User-Name"><a href="/us_host_q">US Host</a><a href="/us_host_q/status/99303"><time datetime="2026-12-01"></time></a></div>' +
        '<div data-testid="tweetText" lang="en">Outer neutral note</div>' +
        '<div role="link" tabindex="0"><div data-testid="User-Name"><span>BD Quoter</span><span>@quoted_bd</span></div><time datetime="2026-12-01">1h</time></div>';
      col.append(card);
    });
    await h.page.waitForFunction(
      () => document.querySelector('#live-quote-dom-card')?.getAttribute('data-xa-hidden') === '1',
      null,
      { timeout: 6000 },
    );
  } finally {
    await h.cleanup();
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

async function sessionRestartStop(h: Awaited<ReturnType<typeof launchExtensionHarness>>) {
  await h.stopServiceWorkers();
}

await runContentScenarios(DIST_DIR, runTest);

await runTest('Ragebait popup and six tabs fit desktop and Android package widths', async () => {
  for (const dist of [DIST_DIR, path.resolve(DIST_DIR, '../dist-edge-android')]) {
    const h = await launchExtensionHarness(dist, { batchesByOp: {}, aboutResponses: {} });
    try {
      const before = (await h.sendExtMessage('xalg:get_prefs')).prefs;
      await h.page.goto('chrome-extension://' + h.extensionId + '/popup.html');
      assert.equal(await h.page.title(), 'FeedSculpt');
      assert.equal(await h.page.locator('.xa-popup-title').textContent(), 'FeedSculpt');
      const manifest = await h.page.evaluate(() => chrome.runtime.getManifest());
      assert.equal(manifest.name, 'FeedSculpt');
      assert.equal(manifest.action?.default_title, 'FeedSculpt — Your feed. Your rules.');
      const nav = h.page.locator('.xa-tabs button');
      for (const width of [320, 360, 380]) {
        await h.page.setViewportSize({ width, height: 650 });
        assert.deepEqual(await nav.allTextContents(), ['Feed', 'Countries', 'Filters', 'Blocked', 'Ranking', 'More']);
        for (const tab of await nav.all()) {
          await tab.click();
          const bounds = await h.page.locator('.xa-popup').boundingBox();
          assert.equal(bounds?.width, width, 'Each section should retain the popup width');
        }
        await nav.first().click();
        assert.ok(await nav.evaluateAll((buttons) => {
          const boxes = buttons.map((button) => button.getBoundingClientRect());
          return boxes.every((box) => box.top === boxes[0]!.top && box.height === boxes[0]!.height &&
            box.right <= window.innerWidth && box.left >= 0);
        }), 'All tabs should be the same height on one line');
      }
      assert.equal(await h.page.locator('.xa-popup-logo').evaluate(async (logo: HTMLImageElement) => {
        await logo.decode();
        return logo.naturalWidth;
      }), 128);
      const dashboard = await h.context.newPage();
      try {
        await dashboard.goto('chrome-extension://' + h.extensionId + '/dashboard.html');
        const mark = dashboard.locator('img.xa-brand-mark');
        await mark.waitFor();
        assert.equal(await mark.evaluate(async (logo: HTMLImageElement) => {
          await logo.decode();
          return logo.naturalWidth;
        }), 128);
      } finally {
        await dashboard.close();
      }
      const diagnostics = h.page.locator('summary').filter({ hasText: /^Diagnostics$/ });
      const countryStatus = h.page.getByText('Country checks:', { exact: false });
      const resetNote = h.page.getByText('resets when you reload or switch feeds', { exact: false });
      assert.equal(await countryStatus.isVisible(), false);
      assert.equal(await resetNote.isVisible(), false);
      await diagnostics.click();
      await countryStatus.waitFor();
      await resetNote.waitFor();
      assert.equal(await h.page.getByRole('button', { name: 'Record 40-second trace' }).count(), 0, 'Trace still requires an eligible feed and preference');
      await diagnostics.click();
      assert.equal(await countryStatus.isVisible(), false);
      await h.page.getByRole('switch', { name: 'Filter my feed' }).waitFor();
      await h.page.locator('[aria-label="Current X feed statistics"]').waitFor();
      await h.page.getByRole('button', { name: 'Re-rank now' }).waitFor();
      assert.equal(await h.page.getByText('Freeze timeline', { exact: false }).count(), 0);
      assert.equal(await h.page.getByText('Return to previous feed position', { exact: false }).count(), 0);
      await h.page.getByRole('button', { name: 'Countries', exact: true }).click();
      await h.page.getByText('Block regions', { exact: true }).waitFor();
      await h.page.getByText('Block countries', { exact: true }).waitFor();
      assert.equal(await h.page.getByText('Country checks:', { exact: false }).count(), 0);
      await h.page.getByRole('button', { name: 'Filters', exact: true }).click();
      await h.page.getByRole('switch', { name: 'Block ragebaits' }).waitFor();
      const mode = h.page.locator('label').filter({ hasText: 'Ragebait restriction' }).locator('select');
      assert.deepEqual(await mode.locator('option').allTextContents(), ['Saved category actions', 'Mild restriction', 'Full restriction']);
      await mode.selectOption('full');
      let after: any;
      for (let i = 0; i < 5; i++) {
        after = (await h.sendExtMessage('xalg:get_prefs')).prefs;
        if (after.ragebait.restrictionMode === 'full') break;
        await h.page.waitForTimeout(150);
      }
      assert.deepEqual(after.ragebait, { ...before.ragebait, restrictionMode: 'full' });
      assert.deepEqual(after.country, before.country);
      assert.deepEqual(after.filters, before.filters);
    } finally {
      await h.cleanup();
    }
  }
});

await runTest('Home updates pass with legacy Freeze disabled, while pagination and filtering remain intact', async () => {
  for (const transport of ['fetch', 'xhr'] as const) {
    const ordinary = { id: '801', authorId: '901', handle: 'allow_this', text: 'Allowed fixture post' };
    const blocked = { id: '802', authorId: '902', handle: 'deny_this', text: 'Excluded fixture post' };
    const pageTwo = { id: '803', authorId: '903', handle: 'also_allow', text: 'Allowed pagination post' };
    const fillers = Array.from({ length: 12 }, (_, i) => ({ ...ordinary, id: String(810 + i), text: 'Stable existing card ' + i }));
    const h = await launchExtensionHarness(DIST_DIR, {
      batchesByOp: { HomeTimeline: [
        { cursor: null, nextCursor: 'more', tweets: [ordinary, blocked, ...fillers] },
        { cursor: 'more', nextCursor: null, terminated: true, tweets: [pageTwo] },
      ] },
      aboutResponses: {},
      htmlOptions: { transport },
    });
    try {
      await h.setPreferences({ filterEnabled: true, freezeTimeline: true, engine: { diagnosticsEnabled: true },
        country: { excludedCodes: ['IN'], lookupPlatformMetadata: false, filteringMode: 'smooth' } });
      await h.seedGeoCache([{ accountId: '902', handle: 'deny_this', accountBasedIn: 'India', locationAccurate: true }]);
      // Reproduce a profile upgraded while the removed setting was enabled.
      const legacyPage = await h.context.newPage();
      try {
        await legacyPage.goto('chrome-extension://' + h.extensionId + '/popup.html');
        await legacyPage.evaluate(async () => {
          const key = 'x_algorithm_preferences_v1';
          const state = await chrome.storage.local.get(key);
          await chrome.storage.local.set({ [key]: { ...state[key] as object, freezeTimeline: true } });
        });
      } finally {
        await legacyPage.close();
      }
      await h.stopServiceWorkers();
      assert.equal('freezeTimeline' in (await h.sendExtMessage('xalg:get_prefs')).prefs, false);
      await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
      await h.page.locator('[data-fixture-id="801"]').waitFor();
      const call = (requestContext: string, cursor?: string) => h.page.evaluate(async ({ requestContext, cursor, transport }) => {
        const url = '/i/api/graphql/fixture/HomeTimeline?variables=' + encodeURIComponent(JSON.stringify({ requestContext, cursor }));
        const data = transport === 'fetch' ? await (await fetch(url)).json() : await new Promise<any>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('GET', url);
          xhr.responseType = 'json';
          xhr.onload = () => resolve(xhr.response);
          xhr.onerror = reject;
          xhr.send();
        });
        return data.data.home.home_timeline_urt.instructions;
      }, { requestContext, cursor, transport });
      let traceStarted = false;
      for (let i = 0; i < 6 && !traceStarted; i++) {
        traceStarted = (await h.getTimelineStatus('xalg:start_timeline_trace'))?.ok === true;
        if (!traceStarted) await h.page.waitForTimeout(150);
      }
      assert.ok(traceStarted, 'Diagnostics should start once the feed preferences hydrate');
      assert.ok((await call('background_refresh')).length > 0, 'Legacy setting must not suppress background refreshes');
      await h.page.locator('#sentinel').scrollIntoViewIfNeeded();
      await h.page.locator('[data-fixture-id="803"]').waitFor();
      assert.ok((await call('ptr')).length > 0, 'Manual refresh must pass normally');
      assert.ok((await call('auto', 'more')).length > 0, 'A real cursor is always pagination');
      assert.ok((await call('launch')).length > 0, 'Unknown request intent passes through');
      await h.page.waitForTimeout(200);
      const stats = await h.getTimelineStatus();
      assert.equal('automaticRefreshesHeld' in stats, false);
      assert.equal(stats.analyzed, 15);
      assert.equal(stats.kept, 14);
      assert.equal(stats.hidden, 1);
      assert.equal(stats.trace.reversals, 0);
      assert.equal(await h.page.locator('[data-xa-frozen]').count(), 0);
      assert.equal(await h.page.locator('[data-fixture-id="802"]').count(), 0);
      await h.page.reload({ waitUntil: 'domcontentloaded' });
      await h.page.locator('[data-fixture-id="801"]').waitFor();
      assert.equal(await h.page.locator('[data-fixture-id="802"]').count(), 0);
    } finally {
      await h.cleanup();
    }
  }
});

console.log('ALL BROWSER E2E TESTS PASSED');
