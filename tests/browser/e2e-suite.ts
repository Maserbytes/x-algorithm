import assert from 'node:assert/strict';
import path from 'node:path';
import { launchExtensionHarness, type FixtureTweetSpec, type TimelinePageBatch } from './x-harness.ts';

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
      pill: document.getElementById('x-algorithm-status-pill')?.textContent || '',
    }));
    assert.equal(state.rendered, 0, 'Unverified posts must not visibly render in Strict mode');
    assert.equal(state.requests, 1, 'Strict mode must pause Bottom cursor on empty batch instead of looping');
    assert.equal(state.loops, 0);
    assert.ok(state.pill.includes('Strict') || state.pill.includes('verified'), `Expected strict status pill, got "${state.pill}"`);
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

    // Toggle Off via page pill -> restores DOM-hidden 9301 and shows reload hint for network-blocked 9302
    await h.page.click('#x-algorithm-filter-toggle');
    await h.page.waitForTimeout(150);
    const afterOff = await h.page.evaluate(() => ({
      hiddenCount: document.querySelectorAll('article[data-xa-hidden]').length,
      pill: document.getElementById('x-algorithm-status-pill')?.textContent || '',
    }));
    assert.equal(afterOff.hiddenCount, 0);
    assert.ok(afterOff.pill.includes('Reload feed'), `Expected reload restore prompt, got "${afterOff.pill}"`);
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
          pill: document.getElementById('x-algorithm-status-pill')?.textContent ?? null,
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
    await h.page.waitForFunction(
      () => (document.getElementById('x-algorithm-status-pill')?.textContent || '').includes('rate limit'),
      null,
      { timeout: 8000 },
    );
    const state = await h.page.evaluate(() => ({
      rendered: (window as any).__xMockStats.renderedIds.length,
      pill: document.getElementById('x-algorithm-status-pill')?.textContent || '',
    }));
    assert.equal(state.rendered, 0, 'Strict mode must never render unverified posts on 429');
    assert.ok(state.pill.includes('Strict: paused (rate limit'), `Expected strict rate-limit indicator, got "${state.pill}"`);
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

console.log('ALL BROWSER E2E TESTS PASSED');
