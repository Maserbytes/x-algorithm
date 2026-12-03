import { describe, expect, it, vi } from 'vitest';
import { PerfDiagnostics } from '../src/diagnostics/perf-diagnostics';
import {
  L1CountryCache,
  decodeL1Tuples,
  encodeL1Tuples,
  evaluatePostPreRender,
  extractPreRenderConfig,
  toL1GeoEntry,
} from '../src/geo/country-cache';
import {
  buildAboutAccountUrl,
  buildPostUrl,
  formatBlockedLocationSummary,
  formatBlockedStageLabel,
} from '../src/geo/blocked-log-utils';
import { buildGeoMetadata } from '../src/geo/countries';
import { GeoLookupScheduler } from '../src/geo/lookup-scheduler';
import { transformTimelinePayload } from '../src/injected/timeline-transformer';
import { createDefaultPreferences } from '../src/presets/defaults';
import { buildGraphqlEntry, buildTimelinePayload } from './browser/x-harness';

describe('v1.3.0 L1 Country Cache', () => {
  it('distinguishes all 7 metadata states, handles handle-rebinds, and recomputes on pref change without network', () => {
    const now = 1_700_000_000_000;
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];
    prefs.country.requireConfirmedLocation = true;

    const cache = new L1CountryCache(100);
    cache.set(toL1GeoEntry(buildGeoMetadata({ accountId: '1', handle: 'jp_user', platformLocation: 'Japan', locationAccurate: true })));
    cache.set(toL1GeoEntry(buildGeoMetadata({ accountId: '2', handle: 'in_user', platformLocation: 'India', locationAccurate: true })));
    cache.set(toL1GeoEntry(buildGeoMetadata({ accountId: '3', handle: 'kaizen_sama__', platformLocation: 'South Asia', locationAccurate: true })));
    cache.set({
      accountId: '4',
      handle: 'unavail_user',
      code: null,
      label: null,
      macroRegion: null,
      provenance: 'unknown',
      locationAccurate: null,
      updatedAt: now,
      nextRefreshAt: now + 3600_000,
      negativeUntil: now + 3600_000,
      lastFailureAt: null,
      consecutiveFailures: 0,
    });
    cache.set({
      accountId: '5',
      handle: 'temp_fail',
      code: null,
      label: null,
      macroRegion: null,
      provenance: 'unknown',
      locationAccurate: null,
      updatedAt: now,
      nextRefreshAt: 0,
      negativeUntil: null,
      lastFailureAt: now,
      consecutiveFailures: 1,
    });
    cache.set({
      accountId: '6',
      handle: 'stale_jp',
      code: 'JP',
      label: 'Japan',
      macroRegion: 'east_asia',
      provenance: 'platform_inferred',
      locationAccurate: true,
      updatedAt: now - 10 * 86400_000,
      nextRefreshAt: now - 1000,
      negativeUntil: null,
      lastFailureAt: null,
      consecutiveFailures: 0,
    });
    cache.markPending('pending_user', now);

    // Ensure future refresh window
    cache.set({ ...cache.get('1', 'jp_user')!, updatedAt: now, nextRefreshAt: now + 86400_000 });
    cache.set({ ...cache.get('2', 'in_user')!, updatedAt: now, nextRefreshAt: now + 86400_000 });
    cache.set({ ...cache.get('3', 'kaizen_sama__')!, updatedAt: now, nextRefreshAt: now + 86400_000 });

    expect(cache.classify('1', 'jp_user', prefs.country, now).status).toBe('allowed');
    expect(cache.classify('2', 'in_user', prefs.country, now).status).toBe('excluded');
    expect(cache.classify('3', 'kaizen_sama__', prefs.country, now).status).toBe('excluded');
    expect(cache.classify('4', 'unavail_user', prefs.country, now).status).toBe('unavailable');
    expect(cache.classify('5', 'temp_fail', prefs.country, now).status).toBe('temp_failure');
    expect(cache.classify('6', 'stale_jp', prefs.country, now).status).toBe('stale');
    expect(cache.classify('7', 'pending_user', prefs.country, now).status).toBe('pending');
    expect(cache.classify('8', 'brand_new', prefs.country, now).status).toBe('unknown');

    // Handle rebind removes old handle alias and preserves numeric accountId metadata
    cache.set({ ...cache.get('2', 'in_user')!, handle: 'in_renamed' });
    expect(cache.get('2', 'in_renamed')?.code).toBe('IN');
    expect(cache.get(null, 'in_user')).toBeNull();

    // Tuple round-trip preserves everything compactly
    const tuples = encodeL1Tuples(cache.values());
    const rehydrated = new L1CountryCache(100);
    rehydrated.hydrate(decodeL1Tuples(tuples));
    expect(rehydrated.classify('3', 'kaizen_sama__', prefs.country, now).status).toBe('excluded');

    // Changing country preference recomputes immediately from cached metadata
    const jpBlocked = { ...prefs.country, excludedCodes: ['JP'] };
    expect(rehydrated.classify('1', 'jp_user', jpBlocked, now).status).toBe('excluded');
    expect(rehydrated.classify('2', 'in_renamed', jpBlocked, now).status).toBe('allowed');
  });

  it('enforces bounded LRU limit without throwing', () => {
    const cache = new L1CountryCache(10);
    for (let i = 0; i < 25; i++) {
      cache.set(toL1GeoEntry(buildGeoMetadata({ accountId: String(i), handle: `u_${i}`, platformLocation: 'Japan' })));
    }
    expect(cache.size).toBeLessThanOrEqual(10);
  });
});

describe('v1.3.0 Pre-Render Network Transformer', () => {
  it('filters TimelineAddEntries, modules, reposts, quotes, pins, replacements, and preserves cursors', () => {
    const now = Date.now();
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];
    prefs.country.filteringMode = 'smooth';
    const config = extractPreRenderConfig(prefs, 1);

    const cache = new L1CountryCache(100);
    const seed = (id: string, handle: string, loc: string) => {
      const e = toL1GeoEntry(buildGeoMetadata({ accountId: id, handle, platformLocation: loc, locationAccurate: true }));
      e.updatedAt = now;
      e.nextRefreshAt = now + 86400_000;
      cache.set(e);
    };
    seed('10', 'jp_ok', 'Japan');
    seed('11', 'in_bad', 'India');
    seed('12', 'us_ok', 'United States');
    seed('13', 'kaizen_sama__', 'South Asia');

    const basePayload = buildTimelinePayload({
      cursor: 'c1',
      nextCursor: 'c2',
      terminated: true,
      tweets: [
        { id: '1001', authorId: '10', handle: 'jp_ok', text: 'Allowed post' },
        { id: '1002', authorId: '11', handle: 'in_bad', text: 'Blocked post' },
        { id: '1003', authorId: '12', handle: 'us_ok', text: 'Promo', isPromoted: true },
        {
          id: '1004',
          authorId: '12',
          handle: 'us_ok',
          text: 'Repost of allowed',
          repostedBy: { id: '11', handle: 'in_bad' }, // Blocked reposter
        },
        {
          id: '1005',
          authorId: '10',
          handle: 'jp_ok',
          text: 'Quote of overlapping South Asia',
          quoted: { id: '901', authorId: '13', handle: 'kaizen_sama__', text: 'Quoted' },
        },
        { id: '1006', authorId: '10', handle: 'jp_ok', text: 'Module allowed', moduleGroupId: 'mod1' },
        { id: '1007', authorId: '11', handle: 'in_bad', text: 'Module blocked', moduleGroupId: 'mod1' },
        { id: '1008', authorId: '99', handle: 'cold_author', text: 'Unknown passes smoothly' },
      ],
    });

    // Also add TimelinePinEntry & TimelineReplaceEntry to test those instruction types
    basePayload.data.home.home_timeline_urt.instructions.push(
      {
        type: 'TimelinePinEntry',
        entry: buildGraphqlEntry({ id: '1009', authorId: '11', handle: 'in_bad', text: 'Pinned blocked' }),
      },
      {
        type: 'TimelineReplaceEntry',
        entry_id_to_replace: 'cursor-bottom-c2',
        entry: { entryId: 'cursor-bottom-c3', content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: 'c3' } },
      },
    );

    const res = transformTimelinePayload({
      payload: basePayload,
      source: 'for_you',
      opName: 'HomeTimeline',
      config,
      cache,
      now,
    });

    expect(res.supported).toBe(true);
    expect(res.modified).toBe(true);
    expect(res.blocked.map((b) => b.postId).sort()).toEqual(['1002', '1003', '100499', '1005', '1007', '1009']);
    expect(res.emittedTweetCount).toBe(3); // 1001, 1006, 1008
    expect(res.unknownAuthors.map((u) => u.handle)).toEqual(['cold_author']);

    const instrs = res.payload.data.home.home_timeline_urt.instructions;
    expect(instrs.some((i: any) => i.type === 'TimelinePinEntry')).toBe(false);
    expect(instrs.some((i: any) => i.type === 'TimelineReplaceEntry')).toBe(true);
    expect(instrs.some((i: any) => i.type === 'TimelineTerminateTimeline')).toBe(true);
    const addEntries = instrs.find((i: any) => i.type === 'TimelineAddEntries').entries;
    // Cursors preserved and blocked tweets removed from TimelineAddEntries
    expect(addEntries[0].content.cursorType).toBe('Top');
    expect(addEntries[addEntries.length - 1].content.cursorType).toBe('Bottom');
    // 1001, mod1 (only 1006 kept), 1008, plus Top & Bottom cursors = 5 entries
    expect(addEntries).toHaveLength(5);
    const modEntry = addEntries.find((e: any) => e.entryId === 'home-conversation-mod1');
    expect(modEntry.content.items).toHaveLength(1);
  });

  it('withholds unverified posts in Strict mode and pauses empty cold Bottom cursor without uncontrolled pagination', () => {
    const now = Date.now();
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];
    prefs.country.filteringMode = 'strict';
    const config = extractPreRenderConfig(prefs, 1);
    const cache = new L1CountryCache(100);

    const coldBatch = buildTimelinePayload({
      cursor: null,
      nextCursor: 'next_page',
      tweets: [
        { id: '2001', authorId: '501', handle: 'cold1', text: 'Unverified 1' },
        { id: '2002', authorId: '502', handle: 'cold2', text: 'Unverified 2' },
      ],
    });

    const res = transformTimelinePayload({
      payload: coldBatch,
      source: 'for_you',
      opName: 'HomeTimeline',
      config,
      cache,
      now,
    });

    expect(res.supported).toBe(true);
    expect(res.emittedTweetCount).toBe(0);
    expect(res.withheld).toHaveLength(2);
    expect(res.pausedForStrictBuffer).toBe(true);
    const entries = res.payload.data.home.home_timeline_urt.instructions[0].entries;
    expect(entries).toHaveLength(0); // Bottom cursor withheld so X does not spin pagination loops
  });

  it('preserves unsupported payloads cleanly', () => {
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    const res = transformTimelinePayload({
      payload: { data: { unexpected_schema: [1, 2, 3] } },
      source: 'for_you',
      opName: 'HomeTimeline',
      config: extractPreRenderConfig(prefs, 1),
      cache: new L1CountryCache(10),
    });
    expect(res.supported).toBe(false);
    expect(res.modified).toBe(false);
  });
});

describe('v1.3.0 Coordinated GeoLookupScheduler & PerfDiagnostics', () => {
  it('deduplicates across tabs, prioritizes viewport, retries with backoff, negative caches, and cancels obsolete tabs', async () => {
    const executed: string[] = [];
    const outcomes: Array<{ handle: string; outcome: string }> = [];

    const scheduler = new GeoLookupScheduler({
      minIntervalMs: 0,
      baseRetryMs: 10,
      maxTransientRetries: 1,
      rateLimitFallbackMs: 5000,
      random: () => 0.5,
      execute: async (handle) => {
        executed.push(handle);
        if (handle === 'empty_user') {
          return { ok: true, status: 200, about: { accountId: '99', handle, accountBasedIn: null, locationAccurate: null } };
        }
        if (handle === 'flaky_user' && executed.filter((h) => h === 'flaky_user').length === 1) {
          return { ok: false, status: 503 };
        }
        return { ok: true, status: 200, about: { accountId: '50', handle, accountBasedIn: 'Japan', locationAccurate: true } };
      },
      onOutcome: (o) => {
        outcomes.push({ handle: o.handle, outcome: o.outcome });
      },
    });

    // Two tabs request the same handle + different priority
    scheduler.enqueue([
      { handle: 'batch_user', priority: 'batch', tabId: 1, generation: 1 },
      { handle: 'batch_user', priority: 'batch', tabId: 2, generation: 1 },
      { handle: 'empty_user', priority: 'viewport', tabId: 1, generation: 1 },
      { handle: 'cancel_me', priority: 'batch', tabId: 3, generation: 1 },
    ]);
    scheduler.cancelTab(3, 1);

    await vi.waitFor(() => expect(outcomes.length).toBe(2), { timeout: 3000 });
    expect(executed).toEqual(['empty_user', 'batch_user']); // Viewport priority ran first, batch_user deduped, cancel_me skipped
    expect(outcomes).toEqual([
      { handle: 'empty_user', outcome: 'unavailable' },
      { handle: 'batch_user', outcome: 'resolved' },
    ]);

    // Flaky transient 503 retries and resolves
    scheduler.enqueue([{ handle: 'flaky_user', priority: 'viewport', tabId: 1, generation: 1 }]);
    await vi.waitFor(() => expect(outcomes.some((o) => o.handle === 'flaky_user' && o.outcome === 'resolved')), {
      timeout: 3000,
    });
    scheduler.dispose();
  });

  it('tracks diagnostics only when enabled', () => {
    const diag = new PerfDiagnostics();
    diag.recordTransform(1.2, 2.4, 0.5, 50);
    expect(diag.snapshot().networkTransform.count).toBe(0);
    diag.setEnabled(true);
    diag.recordTransform(1.2, 2.4, 0.5, 50);
    expect(diag.snapshot().networkTransform.count).toBe(1);
    expect(diag.snapshot().networkTransform.lastMs).toBe(2.4);
    diag.setEnabled(false);
  });

  it('classifies broad umbrella X regions (Europe, Africa, West Asia) without infinite lookup loops', () => {
    const now = 1_700_000_000_000;
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN', 'PK'];
    prefs.country.blockedRegions = ['south_asia'];
    prefs.country.requireConfirmedLocation = true;
    prefs.country.filteringMode = 'strict';

    const cache = new L1CountryCache(100);
    const seed = (id: string, handle: string, loc: string) => {
      const e = toL1GeoEntry(buildGeoMetadata({ accountId: id, handle, platformLocation: loc, locationAccurate: true }));
      e.updatedAt = now;
      e.nextRefreshAt = now + 86_400_000;
      cache.set(e);
    };
    seed('1', 'euro_user', 'Europe');
    seed('2', 'africa_user', 'Africa');
    seed('3', 'west_asia_user', 'West Asia');
    seed('4', 'cs_asia_user', 'Central & South Asia');

    expect(cache.classify('1', 'euro_user', prefs.country, now)).toMatchObject({ status: 'allowed', needsLookup: false });
    expect(cache.classify('2', 'africa_user', prefs.country, now)).toMatchObject({ status: 'allowed', needsLookup: false });
    expect(cache.classify('3', 'west_asia_user', prefs.country, now)).toMatchObject({ status: 'allowed', needsLookup: false });
    expect(cache.classify('4', 'cs_asia_user', prefs.country, now)).toMatchObject({ status: 'excluded', needsLookup: false });

    // If an African country is blocked in strict mode, Africa overlaps and must be withheld/excluded
    const strictNigeria = { ...prefs.country, excludedCodes: ['NG'], blockedRegions: [] };
    expect(cache.classify('2', 'africa_user', strictNigeria, now)).toMatchObject({ status: 'excluded', needsLookup: false });
  });

  it('retains confirmed blocked L1 entries ahead of unknowns during eviction and tuple encoding', () => {
    const now = Date.now();
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];

    const cache = new L1CountryCache(10);
    cache.setProtectedCountry(prefs.country);
    const blocked = toL1GeoEntry(buildGeoMetadata({ accountId: '9001', handle: 'in_pinned', platformLocation: 'India', locationAccurate: true }));
    blocked.updatedAt = now - 100_000;
    blocked.nextRefreshAt = now + 86_400_000;
    cache.set(blocked);

    // Flood cache with 25 cold/unknown entries
    for (let i = 0; i < 25; i++) {
      cache.set(toL1GeoEntry(buildGeoMetadata({ accountId: `u_${i}`, handle: `unknown_${i}`, profileLocation: 'Earth' })));
    }
    expect(cache.size).toBeLessThanOrEqual(10);
    expect(cache.get('9001', 'in_pinned')?.code).toBe('IN');

    // encodeL1Tuples maxCount cap also preserves confirmed blocked entries first
    const tuples = encodeL1Tuples(cache.values(), 2, prefs.country);
    expect(tuples.some((t) => t[1] === 'in_pinned' && t[2] === 'IN')).toBe(true);
  });

  it('unwraps nested TweetWithVisibilityResults wrappers on primary and quoted tweets', () => {
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];
    const cache = new L1CountryCache(50);
    const blocked = toL1GeoEntry(buildGeoMetadata({ accountId: '13', handle: 'kaizen_sama__', platformLocation: 'South Asia', locationAccurate: true }));
    blocked.nextRefreshAt = Date.now() + 86_400_000;
    cache.set(blocked);
    const allowed = toL1GeoEntry(buildGeoMetadata({ accountId: '10', handle: 'jp_ok', platformLocation: 'Japan', locationAccurate: true }));
    allowed.nextRefreshAt = Date.now() + 86_400_000;
    cache.set(allowed);

    const wrapped = buildGraphqlEntry({ id: '771', authorId: '10', handle: 'jp_ok', text: 'Nested quote' });
    wrapped.content.itemContent.tweet_results.result = {
      __typename: 'TweetWithVisibilityResults',
      tweet: {
        ...wrapped.content.itemContent.tweet_results.result,
        quoted_status_result: {
          result: {
            __typename: 'TweetWithVisibilityResults',
            tweet: buildGraphqlEntry({ id: '772', authorId: '13', handle: 'kaizen_sama__', text: 'Inner' }).content.itemContent.tweet_results.result,
          },
        },
      },
    };
    const payload = { data: { home: { home_timeline_urt: { instructions: [{ type: 'TimelineAddEntries', entries: [wrapped] }] } } } };
    const res = transformTimelinePayload({
      payload,
      source: 'for_you',
      opName: 'HomeTimeline',
      config: extractPreRenderConfig(prefs, 1),
      cache,
    });
    expect(res.blocked).toHaveLength(1);
    expect(res.emittedTweetCount).toBe(0);
  });

  it('resets tab generation on reload, enforces rolling budget & native priority, and halts 429 retry loops', async () => {
    let clock = 1_000_000;
    const executed: string[] = [];
    const outcomes: Array<{ handle: string; outcome: string }> = [];

    const scheduler = new GeoLookupScheduler({
      minIntervalMs: 0,
      maxConcurrency: 1,
      rollingShortWindowMs: 5000,
      rollingShortLimit: 2,
      rollingLongWindowMs: 60_000,
      rollingLongLimit: 6,
      rateLimitFallbackMs: 60_000,
      now: () => clock,
      random: () => 0,
      execute: async (handle) => {
        executed.push(handle);
        if (handle === 'rl_user') {
          return { ok: false, status: 429, retryAt: clock + 120_000 };
        }
        return { ok: true, status: 200, about: { accountId: `id_${handle}`, handle, accountBasedIn: 'Japan', locationAccurate: true } };
      },
      onOutcome: (o) => {
        outcomes.push({ handle: o.handle, outcome: o.outcome });
      },
    });

    // Simulate reload: previous page had generation=3, new page session restarts at generation=1
    scheduler.enqueue([{ handle: 'old_user', priority: 'batch', tabId: 5, generation: 3, sessionEpoch: 'sess-1' }]);
    await vi.waitFor(() => expect(executed).toContain('old_user'), { timeout: 2000 });
    scheduler.cancelTab(5, 3);

    // Advance past short window so budget test starts cleanly at 0/2
    clock += 6000;
    scheduler.enqueue([{ handle: 'reloaded_user', priority: 'viewport', tabId: 5, generation: 1, sessionEpoch: 'sess-2' }]);
    await vi.waitFor(() => expect(executed).toContain('reloaded_user'), { timeout: 2000 });

    // Rolling budget: 2nd request executes in window, 3rd waits until window passes
    scheduler.enqueue([{ handle: 'second_ok', priority: 'viewport', tabId: 5, generation: 1, sessionEpoch: 'sess-2' }]);
    await vi.waitFor(() => expect(executed).toContain('second_ok'), { timeout: 2000 });
    expect(scheduler.stats().shortWindowUsed).toBe(2);

    scheduler.enqueue([{ handle: 'third_budgeted', priority: 'viewport', tabId: 5, generation: 1, sessionEpoch: 'sess-2' }]);
    await new Promise((r) => setTimeout(r, 30));
    expect(executed).not.toContain('third_budgeted');
    expect(scheduler.stats().budgetPaused).toBe(true);

    // Advance virtual clock past short window and preempt for native About check
    clock += 6000;
    scheduler.pauseForNative(5000);
    expect(scheduler.stats().nativePaused).toBe(true);
    expect(scheduler.stats().totalNativePreemptions).toBe(1);

    // Advance past native pause so third_budgeted completes, then hit 429 -> zero retry storm
    clock += 6000;
    scheduler.enqueue([{ handle: 'rl_user', priority: 'batch', tabId: 5, generation: 1, sessionEpoch: 'sess-2' }]);
    await vi.waitFor(() => expect(outcomes.some((o) => o.handle === 'rl_user' && o.outcome === 'rate_limited')).toBe(true), { timeout: 2000 });
    expect(scheduler.stats().rateLimited).toBe(true);
    expect(scheduler.stats().queued).toBe(0); // 429 item is NOT re-looped!
    scheduler.dispose();
  });

  it('prioritizes repeating authors and aged entries, honors outstanding native checks, adapts on 429, and guards sessionEpoch unload races', async () => {
    let clock = 2_000_000;
    const executed: string[] = [];

    const scheduler = new GeoLookupScheduler({
      minIntervalMs: 0,
      maxConcurrency: 1,
      rollingShortWindowMs: 60_000,
      rollingShortLimit: 10,
      rollingLongWindowMs: 15 * 60_000,
      rollingLongLimit: 45,
      rateLimitFallbackMs: 60_000,
      now: () => clock,
      random: () => 0,
      execute: async (handle) => {
        executed.push(handle);
        if (handle === 'trigger_429') return { ok: false, status: 429, retryAt: clock + 5_000 };
        if (handle === 'cancelled_user') return { ok: false, status: 0, cancelled: true };
        return { ok: true, status: 200, about: { accountId: `id_${handle}`, handle, accountBasedIn: 'Japan', locationAccurate: true } };
      },
      onOutcome: () => {},
    });

    // Outstanding native request halts scheduling until endNativeRequest + cooldown, not merely a short timeout
    scheduler.beginNativeRequest('nat_1', 2_000, 30_000);
    scheduler.enqueue([
      { handle: 'single_user', priority: 'batch', hits: 1, tabId: 1, generation: 1, sessionEpoch: 's-new' },
      { handle: 'repeat_user', priority: 'batch', hits: 3, tabId: 1, generation: 1, sessionEpoch: 's-new' },
    ]);
    await new Promise((r) => setTimeout(r, 20));
    expect(executed).toHaveLength(0);

    // Delayed unload from older session must NOT remove s-new entries!
    scheduler.cancelTab(1, undefined, 's-old');
    expect(scheduler.stats().queued).toBe(2);

    // Even after 5s, native request nat_1 is still outstanding -> still paused!
    clock += 5_000;
    expect(scheduler.stats().activeNativeCount).toBe(1);
    expect(scheduler.stats().nativePaused).toBe(true);

    // End native request -> cooldown 3s pauses scheduler, then advance past cooldown -> repeat_user (hits=3) executes before single_user (hits=1)
    scheduler.endNativeRequest('nat_1', 3_000);
    expect(scheduler.stats().activeNativeCount).toBe(0);
    expect(scheduler.stats().nativePaused).toBe(true);
    clock += 3_100;
    scheduler.enqueue([{ handle: 'third_user', priority: 'batch', hits: 1, tabId: 1, generation: 1, sessionEpoch: 's-new' }]);
    await vi.waitFor(() => expect(executed).toContain('third_user'), { timeout: 2000 });
    expect(executed.slice(0, 3)).toEqual(['repeat_user', 'single_user', 'third_user']);

    // Verify anti-starvation aging allows older batch entries to beat brand-new single entries after waiting
    clock += 65_000;
    scheduler.enqueue([{ handle: 'aged_batch', priority: 'batch', hits: 1, tabId: 1, generation: 1, sessionEpoch: 's-new' }]);
    await vi.waitFor(() => expect(executed).toContain('aged_batch'), { timeout: 2000 });

    // Cancelled lookup refunds rolling budget slot
    const beforeCancelUsed = scheduler.stats().shortWindowUsed;
    scheduler.enqueue([{ handle: 'cancelled_user', priority: 'viewport', tabId: 1, generation: 1, sessionEpoch: 's-new' }]);
    await vi.waitFor(() => expect(executed).toContain('cancelled_user'), { timeout: 2000 });
    expect(scheduler.stats().shortWindowUsed).toBe(beforeCancelUsed);

    // 429 adaptively halves/tightens rolling limits (10 -> 6, 45 -> 27) and recovers after 12 clean calls
    scheduler.enqueue([{ handle: 'trigger_429', priority: 'viewport', tabId: 1, generation: 1, sessionEpoch: 's-new' }]);
    await vi.waitFor(() => expect(scheduler.stats().degradeLevel).toBe(1), { timeout: 2000 });
    expect(scheduler.stats().shortWindowLimit).toBe(6);
    expect(scheduler.stats().longWindowLimit).toBe(27);

    // Advance past 429 backoff and execute 12 clean lookups (across windows) to verify recovery 1 -> 0
    clock += 65_000;
    for (let i = 0; i < 12; i++) {
      clock += 65_000;
      scheduler.enqueue([{ handle: `ok_${i}`, priority: 'batch', tabId: 1, generation: 1, sessionEpoch: 's-new' }]);
      await vi.waitFor(() => expect(executed).toContain(`ok_${i}`), { timeout: 2000 });
    }
    expect(scheduler.stats().degradeLevel).toBe(0);
    expect(scheduler.stats().shortWindowLimit).toBe(10);
    scheduler.dispose();
  });

  it('extracts and reuses inline about_profile metadata during pre-render transform with zero unknown queuing', () => {
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];
    const cache = new L1CountryCache(100);

    const inlineIndia = buildGraphqlEntry({ id: '9901', authorId: '8801', handle: 'inline_in', text: 'Inline country' });
    inlineIndia.content.itemContent.tweet_results.result.core.user_results.result.about_profile = {
      account_based_in: 'India',
      location_accurate: true,
    };
    const inlineJapan = buildGraphqlEntry({ id: '9902', authorId: '8802', handle: 'inline_jp', text: 'Inline allowed' });
    inlineJapan.content.itemContent.tweet_results.result.core.user_results.result.about_profile = {
      account_based_in: 'Japan',
      location_accurate: true,
    };

    const payload = {
      data: {
        home: {
          home_timeline_urt: {
            instructions: [{ type: 'TimelineAddEntries', entries: [inlineIndia, inlineJapan] }],
          },
        },
      },
    };
    const res = transformTimelinePayload({
      payload,
      source: 'for_you',
      opName: 'HomeTimeline',
      config: extractPreRenderConfig(prefs, 1),
      cache,
    });
    expect(res.blocked).toHaveLength(1);
    expect(res.blocked[0]?.authorHandle).toBe('inline_in');
    expect(res.emittedTweetCount).toBe(1);
    expect(res.unknownAuthors).toHaveLength(0);
    expect(cache.get('8801', 'inline_in')?.code).toBe('IN');
    expect(cache.get('8802', 'inline_jp')?.code).toBe('JP');
  });

  it('records full country audit metadata (snippet, matched handle, location & provenance) for primary and quoted blocks', () => {
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];
    prefs.country.blockedRegions = ['south_asia'];
    const cache = new L1CountryCache(100);
    cache.set(toL1GeoEntry(buildGeoMetadata({ accountId: '701', handle: 'in_primary', platformLocation: 'India', locationAccurate: true })));
    cache.set(toL1GeoEntry(buildGeoMetadata({ accountId: '702', handle: 'us_quoter', platformLocation: 'United States', locationAccurate: true })));
    cache.set(toL1GeoEntry(buildGeoMetadata({ accountId: '703', handle: 'sa_quoted', platformLocation: 'South Asia', locationAccurate: true })));

    const cfg = extractPreRenderConfig(prefs, 1);
    const directEval = evaluatePostPreRender(
      { id: '5001', authors: [{ id: '701', handle: 'in_primary' }] },
      cfg,
      cache,
    );
    expect(directEval.verdict).toBe('block_country');
    expect(directEval.matchedAuthor).toEqual({
      handle: 'in_primary',
      code: 'IN',
      label: 'India',
      provenance: 'platform_inferred',
    });

    const primaryEntry = buildGraphqlEntry({
      id: '5001',
      authorId: '701',
      handle: 'in_primary',
      text: 'Primary author blocked tweet text for audit verification.',
    });
    const quotedEntry = buildGraphqlEntry({
      id: '5002',
      authorId: '702',
      handle: 'us_quoter',
      text: 'US user quoting a South Asia account.',
    });
    (quotedEntry.content.itemContent.tweet_results.result as any).quoted_status_result = {
      result: {
        __typename: 'Tweet',
        rest_id: '5003',
        core: {
          user_results: {
            result: {
              __typename: 'User',
              rest_id: '703',
              legacy: {
                screen_name: 'sa_quoted',
                name: 'South Asia Quoted',
              },
            },
          },
        },
        legacy: {
          id_str: '5003',
          full_text: 'Quoted content from South Asia',
        },
      },
    };

    const payload = {
      data: {
        home: {
          home_timeline_urt: {
            instructions: [{ type: 'TimelineAddEntries', entries: [primaryEntry, quotedEntry] }],
          },
        },
      },
    };

    const res = transformTimelinePayload({
      payload,
      source: 'for_you',
      opName: 'HomeTimeline',
      config: cfg,
      cache,
    });
    expect(res.emittedTweetCount).toBe(0);
    expect(res.blocked).toHaveLength(2);

    const primaryBlocked = res.blocked.find((b) => b.postId === '5001')!;
    expect(primaryBlocked.authorHandle).toBe('in_primary');
    expect(primaryBlocked.textSnippet).toContain('Primary author blocked tweet text');
    expect(primaryBlocked.matchedHandle).toBe('in_primary');
    expect(primaryBlocked.matchedLocationCode).toBe('IN');
    expect(primaryBlocked.matchedLocationLabel).toBe('India');
    expect(primaryBlocked.matchedProvenance).toBe('platform_inferred');

    const quoteBlocked = res.blocked.find((b) => b.postId === '5002')!;
    expect(quoteBlocked.authorHandle).toBe('us_quoter');
    expect(quoteBlocked.matchedHandle).toBe('sa_quoted');
    expect(quoteBlocked.matchedLocationLabel).toBe('South Asia');
    expect(quoteBlocked.matchedProvenance).toBe('platform_inferred');

    const summary = formatBlockedLocationSummary({
      postId: quoteBlocked.postId,
      authorHandle: quoteBlocked.authorHandle,
      reasons: [quoteBlocked.reason],
      category: 'country',
      sources: ['for_you'],
      timestamp: Date.now(),
      matchedHandle: quoteBlocked.matchedHandle,
      matchedLocationCode: quoteBlocked.matchedLocationCode,
      matchedLocationLabel: quoteBlocked.matchedLocationLabel,
      matchedProvenance: quoteBlocked.matchedProvenance,
      blockedStage: 'pre_render',
    });
    expect(summary.isDifferentAccount).toBe(true);
    expect(summary.matchedHandle).toBe('sa_quoted');
    expect(summary.locationText).toBe('South Asia');
    expect(summary.provenanceText).toBe('Account Based In (X metadata)');
    expect(formatBlockedStageLabel('dom_live')).toBe('Live DOM hidden');
    expect(buildPostUrl('us_quoter', '5002')).toBe('https://x.com/us_quoter/status/5002');
    expect(buildAboutAccountUrl('sa_quoted')).toBe('https://x.com/sa_quoted/about');
  });
});
