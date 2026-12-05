import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  launchExtensionHarness,
  type AboutMockSpec,
  type FixtureTweetSpec,
  type TimelinePageBatch,
} from './x-harness.ts';

const DIST_DIR = path.resolve(import.meta.dirname, '../../dist');

function percentile(values: number[], p: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return Math.round((sorted[idx] ?? 0) * 100) / 100;
}

async function runStressTest(name: string, fn: () => Promise<void>) {
  if (process.env.STRESS_FILTER && !name.includes(process.env.STRESS_FILTER)) return;
  const t0 = performance.now();
  try {
    await fn();
    console.log(`PASS [${Math.round(performance.now() - t0)}ms] ${name}`);
  } catch (err) {
    console.error(`FAIL [${Math.round(performance.now() - t0)}ms] ${name}`);
    throw err;
  }
}

async function seedIndexedDbGeoRows(
  context: Awaited<ReturnType<typeof launchExtensionHarness>>['context'],
  extensionId: string,
  rows: Array<{
    accountId: string;
    handle: string;
    code: string | null;
    label: string | null;
    macroRegion: string | null;
    provenance: 'platform_inferred' | 'profile_self_reported' | 'unknown';
    updatedAt: number;
    nextRefreshAt: number;
  }>,
  clearL1Snapshot = false,
): Promise<void> {
  const extPage = await context.newPage();
  await extPage.goto(`chrome-extension://${extensionId}/popup.html`);
  await extPage.evaluate(
    async ({ items, clearL1 }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const openReq = indexedDB.open('XAlgorithmDB');
        openReq.onupgradeneeded = () => {
          const d = openReq.result;
          let store: IDBObjectStore;
          if (!d.objectStoreNames.contains('geo')) {
            store = d.createObjectStore('geo', { keyPath: 'accountId' });
            store.createIndex('handle', 'handle', { unique: false });
            store.createIndex('code', 'code', { unique: false });
            store.createIndex('nextRefreshAt', 'nextRefreshAt', { unique: false });
          } else {
            store = openReq.transaction!.objectStore('geo');
          }
          if (!store.indexNames.contains('updatedAt')) {
            store.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
        };
        openReq.onsuccess = () => resolve(openReq.result);
        openReq.onerror = () => reject(openReq.error);
      });

      const CHUNK = 5000;
      for (let i = 0; i < items.length; i += CHUNK) {
        const slice = items.slice(i, i + CHUNK);
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction('geo', 'readwrite');
          const store = tx.objectStore('geo');
          for (const row of slice) {
            store.put({
              ...row,
              locationAccurate: row.provenance === 'platform_inferred' ? true : null,
              rawProfileLocation: null,
              rawPlatformLocation: row.label,
              attempts: 1,
              negativeUntil: null,
              lastFailureAt: null,
              consecutiveFailures: 0,
            });
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
      }
      db.close();
      if (clearL1) {
        await chrome.storage.local.remove('x_algorithm_l1_geo_v1');
      }
    },
    { items: rows, clearL1: clearL1Snapshot },
  );
  await extPage.close();
}

const stressMetricsSummary: Record<string, unknown> = {};

await runStressTest('S1. 220 consecutive batches (~3,520 posts, 2,500+ accounts, L1 eviction->L2 recovery, SW restart, heap & latency)', async () => {
  const TOTAL_BATCHES = 220;
  const POSTS_PER_BATCH = 16;
  const now = Date.now();
  const blockedHandles = new Set<string>();
  const seedRows: Array<any> = [];

  // Seed 2,000 India/Pakistan blocked accounts + 10,000 allowed Japan/US accounts (> 10,000 L1 cap!)
  for (let i = 0; i < 2000; i++) {
    const handle = `in_cached_${i}`;
    blockedHandles.add(handle);
    const isPk = i % 5 === 0;
    seedRows.push({
      accountId: String(10_000_000 + i),
      handle,
      code: isPk ? 'PK' : 'IN',
      label: isPk ? 'Pakistan' : 'India',
      macroRegion: 'south_asia',
      provenance: 'platform_inferred' as const,
      updatedAt: now - (i * 1000),
      nextRefreshAt: now + 7 * 86_400_000,
    });
  }
  for (let i = 0; i < 10_000; i++) {
    const handle = `jp_cached_${i}`;
    seedRows.push({
      accountId: String(20_000_000 + i),
      handle,
      code: i % 3 === 0 ? 'US' : 'JP',
      label: i % 3 === 0 ? 'United States' : 'Japan',
      macroRegion: i % 3 === 0 ? 'north_america' : 'east_asia',
      provenance: 'platform_inferred' as const,
      updatedAt: now - (i * 500),
      nextRefreshAt: now + 7 * 86_400_000,
    });
  }

  const aboutResponses: Record<string, AboutMockSpec> = {};
  for (let i = 0; i < 400; i++) {
    aboutResponses[`cold_rep_${i}`] = {
      status: 200,
      accountId: String(30_000_000 + i),
      accountBasedIn: i % 10 === 0 ? 'India' : 'Germany',
      delayMs: 12,
    };
  }

  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: {},
    batchGenerator: (opName, cur, reqIdx) => {
      const page = cur ? Number(cur.replace('cur_', '')) : 0;
      if (page >= TOTAL_BATCHES) return null;
      const tweets: FixtureTweetSpec[] = [];
      for (let i = 0; i < POSTS_PER_BATCH; i++) {
        const idx = page * POSTS_PER_BATCH + i;
        const postId = String(5_000_000 + idx);
        // Mix of L2-recovered blocked accounts, inline about_profile blocked/allowed, broad regions, cold accounts, and 2,500+ allowed accounts
        if (i === 0) {
          const bIdx = page % 2000;
          tweets.push({
            id: postId,
            authorId: String(10_000_000 + bIdx),
            handle: `in_cached_${bIdx}`,
            text: `Blocked cached post ${idx}`,
          });
        } else if (i === 1 && page % 4 === 0) {
          tweets.push({
            id: postId,
            authorId: String(40_000_000 + idx),
            handle: `inline_in_${page}`,
            text: `Inline about_profile India ${idx}`,
            aboutProfile: { accountBasedIn: 'India', locationAccurate: true },
          });
          blockedHandles.add(`inline_in_${page}`);
        } else if (i === 2 && page % 5 === 0) {
          // Broad region that does NOT overlap excluded South Asia
          tweets.push({
            id: postId,
            authorId: String(41_000_000 + page),
            handle: `broad_eap_${page}`,
            text: `Broad East Asia & Pacific ${idx}`,
            aboutProfile: { accountBasedIn: 'East Asia & Pacific', locationAccurate: true },
          });
        } else if (i === 3 && page < 20) {
          const coldIdx = page;
          tweets.push({
            id: postId,
            authorId: String(30_000_000 + coldIdx),
            handle: `cold_rep_${coldIdx}`,
            text: `Cold post ${idx}`,
          });
        } else if (i === 4) {
          // Repost / Quote carrying blocked India author even from allowed primary author
          const bIdx = (page * 7 + 3) % 2000;
          tweets.push({
            id: postId,
            authorId: String(20_000_000 + (idx % 10000)),
            handle: `jp_cached_${idx % 10000}`,
            text: `Quoted blocked post ${idx}`,
            quoted: {
              id: String(9_000_000 + idx),
              authorId: String(10_000_000 + bIdx),
              handle: `in_cached_${bIdx}`,
              text: 'Inner blocked quote',
            },
          });
        } else {
          // Unique/semi-unique allowed authors (>2,500 distinct across 220 batches)
          const aIdx = idx % 2600;
          tweets.push({
            id: postId,
            authorId: String(20_000_000 + aIdx),
            handle: `jp_cached_${aIdx}`,
            text: `Allowed stream item ${idx} (${opName} #${reqIdx})`,
            hasMedia: i % 4 === 0 ? 'photo' : undefined,
          });
        }
      }
      return {
        cursor: cur,
        nextCursor: page + 1 < TOTAL_BATCHES ? `cur_${page + 1}` : null,
        terminated: page + 1 >= TOTAL_BATCHES,
        tweets,
      };
    },
    aboutResponses,
    htmlOptions: { transport: 'fetch', recycleDom: true, pageDelayMs: 4 },
  });

  try {
    assert.ok(h.extensionId);
    await h.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: {
        excludedCodes: ['IN', 'PK'],
        blockedRegions: ['south_asia'],
        filteringMode: 'smooth',
        requireConfirmedLocation: true,
        lookupPlatformMetadata: true,
      },
      filters: { hideAdsPromotions: true },
    });

    await seedIndexedDbGeoRows(h.context, h.extensionId!, seedRows, true);
    await h.stopServiceWorkers();

    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 15_000 });

    const heapBefore: number = await h.page.evaluate(() => (performance as any).memory?.usedJSHeapSize ?? 0);

    let terminated = false;
    let swStoppedMidRun = false;
    let lastReqs = 0;
    let staleTicks = 0;
    for (let step = 0; step < 500; step++) {
      const progress = await h.page.evaluate(() => {
        const y = document.body.scrollHeight;
        window.scrollTo(0, Math.max(0, y - window.innerHeight - 240));
        window.scrollTo(0, y);
        return {
          reqs: (window as any).__xMockStats?.timelineRequests ?? 0,
          terminated: Boolean((window as any).__xMockStats?.terminated),
          lastCursor: (window as any).__xMockStats?.lastCursor ?? null,
        };
      });
      if (!swStoppedMidRun && progress.reqs >= 90) {
        swStoppedMidRun = true;
        await h.stopServiceWorkers();
      }
      if (progress.terminated) {
        terminated = true;
        break;
      }
      if (progress.reqs === lastReqs) staleTicks++;
      else {
        lastReqs = progress.reqs;
        staleTicks = 0;
      }
      if (staleTicks > 40) {
        throw new Error(`Pagination stalled at step=${step}, reqs=${progress.reqs}, cursor=${progress.lastCursor}`);
      }
      await h.page.waitForTimeout(25);
    }

    assert.equal(terminated, true, `All 220 pagination batches must complete without hanging (reqs=${lastReqs})`);
    await h.page.waitForTimeout(250);

    const summary = await h.page.evaluate(() => {
      const s = (window as any).__xMockStats;
      const d = (window as any).__xAlgorithmDiagnostics?.snapshot?.();
      const heapAfter = (performance as any).memory?.usedJSHeapSize ?? 0;
      return {
        timelineRequests: s.timelineRequests,
        loadingLoops: s.loadingLoops,
        recycledReuses: s.recycledReuses,
        exposedItems: s.exposedItems as Array<{ id: string; handle: string; quotedHandle: string | null }>,
        latencies: s.timelineLatencies as number[],
        diag: d,
        heapAfter,
      };
    });
    const swDiag = await h.sendExtMessage('xalg:get_sw_diagnostics');

    assert.equal(summary.timelineRequests, TOTAL_BATCHES, `Expected ${TOTAL_BATCHES} batches, got ${summary.timelineRequests}`);
    assert.equal(summary.loadingLoops, 0);
    assert.ok(summary.recycledReuses > 200, 'Virtualized DOM recycling should have exercised across 3,520 posts');

    // Zero leaked confirmed blocked primary OR quoted authors in X's renderer!
    const leaked = summary.exposedItems.filter(
      (item) => blockedHandles.has(item.handle) || (item.quotedHandle && blockedHandles.has(item.quotedHandle)),
    );
    assert.equal(
      leaked.length,
      0,
      `Detected ${leaked.length} leaked blocked accounts across 220 batches: ${JSON.stringify(leaked.slice(0, 20))} | diag=${JSON.stringify({ l1Hydrated: summary.diag?.l1Hydrated, cache: summary.diag?.cache, filtering: summary.diag?.filtering, sw: swDiag })}`,
    );

    // Assert zero AboutAccountQuery wasted on inline about_profile, broad_eap, or cached blocked accounts
    const wastedAbout = h.aboutCallLog.filter(
      (c) => c.handle.startsWith('in_cached_') || c.handle.startsWith('inline_in_') || c.handle.startsWith('broad_eap_'),
    );
    assert.equal(
      wastedAbout.length,
      0,
      `Wasted ${wastedAbout.length} AboutAccountQuery calls on cached/inline/broad accounts: ${JSON.stringify(wastedAbout.slice(0, 10))}`,
    );
    assert.ok(h.aboutCallLog.length <= 45, `Rolling budget exceeded: ${h.aboutCallLog.length} > 45`);

    const p50 = percentile(summary.latencies, 0.5);
    const p95 = percentile(summary.latencies, 0.95);
    const maxLat = percentile(summary.latencies, 1);

    stressMetricsSummary.stress220 = {
      batches: TOTAL_BATCHES,
      postsProcessed: TOTAL_BATCHES * POSTS_PER_BATCH,
      seededL2Rows: seedRows.length,
      swL1Size: swDiag.l1Size,
      swL2Hits: swDiag.l2CacheHits,
      leakedBlockedPosts: leaked.length,
      aboutCallsTotal: h.aboutCallLog.length,
      timelineLatencyMs: { median: p50, p95, max: maxLat },
      networkTransformDiag: summary.diag?.networkTransform,
      domProcessingDiag: summary.diag?.domProcessing,
      longTasks: summary.diag?.longTasks,
      heapDeltaMb: heapBefore && summary.heapAfter ? Math.round(((summary.heapAfter - heapBefore) / 1048576) * 100) / 100 : null,
      cacheHitRate: summary.diag?.cache?.hitRate,
    };
  } finally {
    await h.cleanup();
  }
});

await runStressTest('S2. 50,500-row L2 IndexedDB bounded cursor hydration & non-destructive capacity pruning', async () => {
  const now = Date.now();
  const rows: Array<any> = [];
  for (let i = 0; i < 50_000; i++) {
    rows.push({
      accountId: String(60_000_000 + i),
      handle: `cold_pool_${i}`,
      code: null,
      label: null,
      macroRegion: null,
      provenance: 'unknown' as const,
      updatedAt: now - 30 * 86_400_000 - i * 100,
      nextRefreshAt: now - 86_400_000,
    });
  }
  for (let i = 0; i < 500; i++) {
    rows.push({
      accountId: String(70_000_000 + i),
      handle: `vip_blocked_${i}`,
      code: 'IN',
      label: 'India',
      macroRegion: 'south_asia',
      provenance: 'platform_inferred' as const,
      updatedAt: now - 20 * 86_400_000 - i * 1000,
      nextRefreshAt: now + 7 * 86_400_000,
    });
  }

  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: {
      HomeTimeline: [
        {
          cursor: null,
          nextCursor: null,
          terminated: true,
          tweets: [
            { id: '50001', authorId: '70000042', handle: 'vip_blocked_42', text: 'Confirmed blocked amidst 50k pool' },
            { id: '50002', authorId: '80000001', handle: 'jp_allowed_50k', text: 'Allowed control tweet', country: 'Japan' },
          ],
        },
      ],
    },
    aboutResponses: {
      jp_allowed_50k: { status: 200, accountId: '80000001', accountBasedIn: 'Japan' },
    },
    htmlOptions: { transport: 'fetch', pageDelayMs: 5 },
  });

  try {
    await h.setPreferences({
      filterEnabled: true,
      country: { excludedCodes: ['IN'], filteringMode: 'smooth' },
    });
    await h.seedGeoCache([{ accountId: '80000001', handle: 'jp_allowed_50k', accountBasedIn: 'Japan' }]);
    await seedIndexedDbGeoRows(h.context, h.extensionId!, rows, true);
    await h.stopServiceWorkers();

    const tHydrate0 = performance.now();
    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 15_000 });
    await h.page.waitForTimeout(200);
    const hydrateElapsedMs = Math.round((performance.now() - tHydrate0) * 100) / 100;

    const exposed: string[] = await h.page.evaluate(() => (window as any).__xMockStats.renderedIds);
    assert.ok(!exposed.includes('50001'), 'Confirmed blocked vip_blocked_42 must still hydrate from 50k L2 and strip pre-render');
    assert.ok(exposed.includes('50002'));

    const swDiag = await h.sendExtMessage('xalg:get_sw_diagnostics');
    assert.ok(swDiag.l1Size <= 10_000, `L1 size exceeded 10k bound: ${swDiag.l1Size}`);

    const pruneRes = await h.sendExtMessage('xalg:prune_now');
    assert.ok(pruneRes?.ok && pruneRes.removed >= 500, `Expected pruneGeoMetadata to trim >=500 excess rows, got ${JSON.stringify(pruneRes)}`);
    assert.equal(h.aboutCallLog.filter((c) => c.handle === 'vip_blocked_42').length, 0);

    stressMetricsSummary.db50kScale = {
      seededRows: rows.length,
      coldHydrationPageLoadMs: hydrateElapsedMs,
      swL1SizeCapped: swDiag.l1Size,
      prunedExcessRows: pruneRes.removed,
    };
  } finally {
    await h.cleanup();
  }
});

await runStressTest('S3. Concurrent native AboutAccountQuery during active background lookups + adaptive 429 + disable guard', async () => {
  const coldTweets: FixtureTweetSpec[] = Array.from({ length: 8 }, (_, i) => ({
    id: `300${i}`,
    authorId: `910${i}`,
    handle: `conc_cold_${i}`,
    text: `Concurrent lookup ${i}`,
  }));
  let hitCount = 0;
  const h = await launchExtensionHarness(DIST_DIR, {
    batchesByOp: {
      HomeTimeline: [{ cursor: null, nextCursor: null, terminated: true, tweets: coldTweets }],
    },
    aboutResponses: {},
    aboutHandler: (handle) => {
      hitCount++;
      if (handle === 'nat_conc_check') {
        return { status: 200, accountId: '999888', accountBasedIn: 'Germany', delayMs: 350 };
      }
      if (handle === 'rl_trigger_user') {
        return { status: 429, retryAfterSec: 120, delayMs: 20 };
      }
      return { status: 200, accountId: `id_${hitCount}`, accountBasedIn: 'Japan', delayMs: 110 };
    },
    extraOpStatuses: {
      ViewerBadgeCounts: { status: 429, retryAfterSec: 600 },
    },
    htmlOptions: { transport: 'fetch', pageDelayMs: 5 },
  });

  try {
    await h.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: { excludedCodes: ['IN'], filteringMode: 'smooth', lookupPlatformMetadata: true },
    });

    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10_000 });

    // Wait until background extension scheduler has dispatched at least 1 request while queue is still active
    const deadline = Date.now() + 8000;
    while (h.aboutCallLog.length < 1 && Date.now() < deadline) {
      await h.page.waitForTimeout(40);
    }
    assert.ok(h.aboutCallLog.length >= 1, 'Extension background scheduler should start processing queue');

    // Trigger native About This Account lookup CONCURRENTLY while background queue is active
    const nativeRes = await h.page.evaluate(() => (window as any).__xTriggerNativeAbout('nat_conc_check'));
    assert.deepEqual(nativeRes, { ok: true, status: 200, accountBasedIn: 'Germany', locationAccurate: true });

    const nativeEntry = h.aboutCallLog.find((c) => c.handle === 'nat_conc_check');
    assert.ok(nativeEntry, 'Native request must be logged');
    // Assert zero extension calls started while native request was in flight or during immediate post-cooldown
    const overlapping = h.aboutCallLog.filter(
      (c) => c.handle !== 'nat_conc_check' && c.ts > nativeEntry!.ts && c.ts < nativeEntry!.finishedTs + 1500,
    );
    assert.equal(overlapping.length, 0, `Detected ${overlapping.length} overlapping extension calls during native preemption`);

    // Unrelated 429 must NOT increment aboutRateLimitEvents
    const badgeStatus = await h.page.evaluate(() => (window as any).__xTriggerNonGeo429('ViewerBadgeCounts'));
    assert.equal(badgeStatus, 429);
    const swMid = await h.sendExtMessage('xalg:get_sw_diagnostics');
    assert.equal(swMid.aboutRateLimitEvents, 0);
    assert.ok(swMid.otherRateLimitEvents >= 1);

    // Disable extension via toggle -> remaining queued lookups halt completely across full pacing interval
    await h.sendExtMessage('xalg:set_filter_enabled', { enabled: false });
    await h.page.waitForTimeout(200);
    const callsAfterDisable = h.aboutCallLog.length;
    await h.page.waitForTimeout(2800);
    assert.equal(h.aboutCallLog.length, callsAfterDisable, 'Disabling extension must stop queued AboutAccountQuery calls');
  } finally {
    await h.cleanup();
  }
});

await runStressTest('S4. Browser restart persistence + deterministic filter skip (0 wasted lookups) + Adaptive workload metrics', async () => {
  const sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xalg-persist-'));
  try {
    // Phase A: First browser session populates L2 + rolling budget
    const h1 = await launchExtensionHarness(DIST_DIR, {
      userDataDir: sharedDir,
      preserveUserDataDir: true,
      batchesByOp: {
        HomeTimeline: [
          {
            cursor: null,
            nextCursor: null,
            terminated: true,
            tweets: [
              { id: '4001', authorId: '4101', handle: 'persisted_in', text: 'Session 1 cold India' },
              { id: '4002', authorId: '4102', handle: 'excl_unverif', text: 'Should skip lookup!', verified: false },
              { id: '4003', authorId: '4103', handle: 'excluded_lang', text: 'Spanish post!', lang: 'es', verified: true },
            ],
          },
        ],
      },
      aboutResponses: {
        persisted_in: { status: 200, accountId: '4101', accountBasedIn: 'India', delayMs: 20 },
        excl_unverif: { status: 200, accountId: '4102', accountBasedIn: 'Japan', delayMs: 20 },
        excluded_lang: { status: 200, accountId: '4103', accountBasedIn: 'Spain', delayMs: 20 },
      },
      htmlOptions: { transport: 'fetch', pageDelayMs: 5 },
    });

    let callsInSession1: number;
    try {
      await h1.setPreferences({
        filterEnabled: true,
        country: { excludedCodes: ['IN'], filteringMode: 'smooth', lookupPlatformMetadata: true },
        filters: { verifiedFilter: 'verified_only', blockedLanguages: ['es'] },
      });
      await h1.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
      await h1.page.waitForFunction(
        () => document.querySelector('[data-fixture-handle="persisted_in"]')?.getAttribute('data-xa-hidden') === '1',
        null,
        { timeout: 10_000 },
      );
      await h1.page.waitForTimeout(300);
      assert.equal(h1.aboutCallLog.filter((c) => c.handle === 'excl_unverif').length, 0, 'Unverified post must skip AboutAccountQuery');
      assert.equal(h1.aboutCallLog.filter((c) => c.handle === 'excluded_lang').length, 0, 'Blocked language post must skip AboutAccountQuery');
      callsInSession1 = h1.aboutCallLog.length;
      assert.equal(callsInSession1, 1);
      // Force quick L1 storage flush before closing
      await h1.sendExtMessage('xalg:get_sw_diagnostics');
      await h1.page.waitForTimeout(100);
    } finally {
      await h1.cleanup();
    }

    // Phase B: Completely new browser process opening the SAME userDataDir
    const h2 = await launchExtensionHarness(DIST_DIR, {
      userDataDir: sharedDir,
      preserveUserDataDir: true,
      batchesByOp: {
        HomeTimeline: [
          {
            cursor: null,
            nextCursor: null,
            terminated: true,
            tweets: [
              { id: '4010', authorId: '4101', handle: 'persisted_in', text: 'Must strip pre-render after browser restart' },
              { id: '4011', authorId: '4109', handle: 'post_restart_jp', text: 'Allowed control', country: 'Japan' },
            ],
          },
        ],
      },
      aboutResponses: {
        persisted_in: { status: 200, accountId: '4101', accountBasedIn: 'India' },
        post_restart_jp: { status: 200, accountId: '4109', accountBasedIn: 'Japan' },
      },
      htmlOptions: { transport: 'fetch', pageDelayMs: 5 },
    });
    try {
      await h2.seedGeoCache([{ accountId: '4109', handle: 'post_restart_jp', accountBasedIn: 'Japan' }]);
      await h2.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
      await h2.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10_000 });
      await h2.page.waitForTimeout(250);

      const rendered: string[] = await h2.page.evaluate(() => (window as any).__xMockStats.renderedIds);
      const swDiag = await h2.sendExtMessage('xalg:get_sw_diagnostics');
      assert.ok(!rendered.includes('4010'), 'Persisted India account must strip pre-render immediately after browser restart');
      assert.ok(rendered.includes('4011'));
      assert.equal(h2.aboutCallLog.length, 0, 'Persisted India account must require 0 network lookups after restart');
      assert.ok(swDiag.scheduler.longWindowUsed >= 1, `Rolling budget history must survive browser restart (got ${swDiag.scheduler.longWindowUsed})`);
    } finally {
      await h2.cleanup();
    }
  } finally {
    fs.rmSync(sharedDir, { recursive: true, force: true });
  }
});

await runStressTest('B5. Baseline Benchmark: Disabled vs v1.3.0 Smooth vs v1.3.0 Strict (60 batches = 960 posts)', async () => {
  const BATCHES = 60;
  const seed: Array<{ accountId: string; handle: string; accountBasedIn: string }> = [];
  const batches: TimelinePageBatch[] = [];
  const aboutResponses: Record<string, AboutMockSpec> = {};

  for (let p = 0; p < BATCHES; p++) {
    const tweets: FixtureTweetSpec[] = [];
    for (let i = 0; i < 16; i++) {
      const idx = p * 16 + i;
      const isIn = i % 4 === 0;
      const isAd = i === 1;
      const handle = isIn ? `bench_in_${idx % 200}` : `bench_jp_${idx % 400}`;
      const accountId = String((isIn ? 810000 : 820000) + (idx % 400));
      const country = isIn ? 'India' : 'Japan';
      seed.push({ accountId, handle, accountBasedIn: country });
      aboutResponses[handle] = { status: 200, accountId, accountBasedIn: country, delayMs: 8 };
      tweets.push({
        id: String(900_000 + idx),
        authorId: accountId,
        handle,
        text: `Benchmark post ${idx}`,
        isPromoted: isAd,
        hasMedia: i % 3 === 0 ? 'photo' : undefined,
      });
    }
    batches.push({
      cursor: p === 0 ? null : `bcur_${p}`,
      nextCursor: p + 1 < BATCHES ? `bcur_${p + 1}` : null,
      terminated: p + 1 >= BATCHES,
      tweets,
    });
  }

  async function runVariant(extDir: string | null, mode: 'disabled' | 'smooth' | 'strict') {
    const h = await launchExtensionHarness(extDir, {
      batchesByOp: { HomeTimeline: batches },
      aboutResponses,
      htmlOptions: { transport: 'fetch', recycleDom: true, pageDelayMs: 4, engagementTicks: true },
    });
    try {
      if (extDir) {
        await h.setPreferences({
          filterEnabled: true,
          engine: { diagnosticsEnabled: true },
          country: { excludedCodes: ['IN'], filteringMode: mode === 'strict' ? 'strict' : 'smooth', requireConfirmedLocation: true },
          filters: { hideAdsPromotions: true },
        });
        await h.seedGeoCache(seed);
      }
      const wall0 = performance.now();
      await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
      await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 15_000 });
      for (let s = 0; s < 160; s++) {
        const done = await h.page.evaluate(() => {
          const y = document.body.scrollHeight;
          window.scrollTo(0, Math.max(0, y - window.innerHeight - 240));
          window.scrollTo(0, y);
          return Boolean((window as any).__xMockStats?.terminated);
        });
        if (done) break;
        await h.page.waitForTimeout(25);
      }
      await h.page.waitForTimeout(200);
      const wallMs = Math.round((performance.now() - wall0) * 100) / 100;
      const evalRes = await h.page.evaluate(() => {
        const s = (window as any).__xMockStats;
        const exposed = (s.exposedItems || []) as Array<{ handle: string; isPromoted: boolean }>;
        return {
          firstPaintMs: Math.round((s.firstPaintMs ?? 0) * 100) / 100,
          timelineRequests: s.timelineRequests,
          latencies: s.timelineLatencies as number[],
          blockedExposedCount: exposed.filter((e) => e.handle.startsWith('bench_in_') || e.isPromoted).length,
          totalExposedCount: exposed.length,
          diag: (window as any).__xAlgorithmDiagnostics?.snapshot?.() ?? null,
        };
      });
      return {
        mode,
        wallMs,
        firstPaintMs: evalRes.firstPaintMs,
        requests: evalRes.timelineRequests,
        timelineLatencyMedianMs: percentile(evalRes.latencies, 0.5),
        timelineLatencyP95Ms: percentile(evalRes.latencies, 0.95),
        timelineLatencyMaxMs: percentile(evalRes.latencies, 1),
        blockedExposedCount: evalRes.blockedExposedCount,
        totalExposedCount: evalRes.totalExposedCount,
        aboutCalls: h.aboutCallLog.length,
        diag: evalRes.diag,
      };
    } finally {
      await h.cleanup();
    }
  }

  const disabledRes = await runVariant(null, 'disabled');
  const smoothRes = await runVariant(DIST_DIR, 'smooth');
  const strictRes = await runVariant(DIST_DIR, 'strict');

  assert.equal(smoothRes.blockedExposedCount, 0, 'Smooth warm must have 0 blocked exposures');
  assert.equal(strictRes.blockedExposedCount, 0, 'Strict warm must have 0 blocked exposures');
  assert.equal(smoothRes.aboutCalls, 0);
  assert.equal(strictRes.aboutCalls, 0);

  stressMetricsSummary.benchmarkComparison = {
    disabled: disabledRes,
    smooth: smoothRes,
    strict: strictRes,
  };
});

await runStressTest('S5. Strict DOM fallback withholding on unsupported schema + all filters enabled + mobile 4x CPU', async () => {
  const tweets: FixtureTweetSpec[] = [
    { id: '9510', authorId: '95101', handle: 'cold_strict_fb', text: 'Unknown author in unsupported payload' },
    { id: '9511', authorId: '95102', handle: 'in_strict_fb', text: 'Known India in unsupported payload' },
    { id: '9512', authorId: '95103', handle: 'jp_strict_fb', text: 'Known Japan in unsupported payload' },
  ];
  const h = await launchExtensionHarness(
    DIST_DIR,
    {
      batchesByOp: {
        HomeTimeline: [{ cursor: null, nextCursor: null, terminated: true, unsupported: true, tweets }],
      },
      aboutResponses: {
        cold_strict_fb: { status: 503 },
      },
      htmlOptions: { transport: 'fetch', pageDelayMs: 15, engagementTicks: true },
    },
    { width: 390, height: 844 },
  );
  try {
    await h.setPreferences({
      filterEnabled: true,
      engine: { diagnosticsEnabled: true },
      country: { excludedCodes: ['IN'], filteringMode: 'strict', requireConfirmedLocation: true },
      filters: {
        hideAdsPromotions: true,
        hideSpoilers: true,
        hideGiveaways: true,
        hideRepetitiveMemes: true,
        verifiedFilter: 'verified_only',
      },
    });
    await h.seedGeoCache([
      { accountId: '95102', handle: 'in_strict_fb', accountBasedIn: 'India' },
      { accountId: '95103', handle: 'jp_strict_fb', accountBasedIn: 'Japan' },
    ]);
    const cdp = await h.context.newCDPSession(h.page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => document.querySelector('[data-fixture-handle="jp_strict_fb"]'), null, { timeout: 10_000 });
    await h.page.waitForTimeout(350);

    const visibility = await h.page.evaluate(() => {
      const check = (handle: string) => {
        const el = document.querySelector(`[data-fixture-handle="${handle}"]`);
        return {
          exists: Boolean(el),
          hiddenAttr: el?.getAttribute('data-xa-hidden') ?? null,
          visible: el ? getComputedStyle(el).display !== 'none' : false,
        };
      };
      return {
        cold: check('cold_strict_fb'),
        india: check('in_strict_fb'),
        japan: check('jp_strict_fb'),
        diag: (window as any).__xAlgorithmDiagnostics?.snapshot?.() ?? null,
      };
    });

    assert.equal(visibility.cold.visible, false, 'Strict fallback must withhold unknown author on 503 rather than failing open');
    assert.equal(visibility.india.visible, false, 'Strict fallback must hide India author');
    assert.equal(visibility.japan.visible, true, 'Verified allowed Japan post must remain visible');
    assert.ok((visibility.diag?.filtering?.fallbackBatches ?? 0) >= 1);
  } finally {
    await h.cleanup();
  }
});

const outPath = process.env.BENCH_OUT || path.join(os.tmpdir(), 'xalg-stress-benchmark.json');
fs.writeFileSync(outPath, JSON.stringify(stressMetricsSummary, null, 2));
console.log('STRESS SUITE BENCHMARK SUMMARY written to', outPath);
console.log(JSON.stringify(stressMetricsSummary, null, 2));
