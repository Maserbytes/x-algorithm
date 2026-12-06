import { describe, expect, it, vi } from 'vitest';
import { PerfDiagnostics } from '../src/diagnostics/perf-diagnostics';
import {
  L0BlockedAccounts,
  L1CountryCache,
  checkLocationRule,
  decodeL1Tuples,
  encodeL1Tuples,
  evaluatePostPreRender,
  extractPreRenderConfig,
  isL0CodeExcluded,
  toL1GeoEntry,
  type CompactL1Tuple,
} from '../src/geo/country-cache';
import {
  buildAboutAccountUrl,
  buildPostUrl,
  formatBlockedLocationSummary,
  formatBlockedStageLabel,
} from '../src/geo/blocked-log-utils';
import {
  MACRO_REGIONS,
  buildGeoMetadata,
  getCountryCodesInRegion,
  getEffectiveExcludedCodes,
  isCountryExcluded,
  normalizeCountryCode,
  reconcileGeoMetadata,
} from '../src/geo/countries';
import { evaluateHardFilters } from '../src/filters/filter-engine';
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
  it('removes wrapper-marked paid placements from replacement modules and insertions', () => {
    const cache = new L1CountryCache(100);
    const config = extractPreRenderConfig(createDefaultPreferences(), 1);
    const payload = buildTimelinePayload({ cursor: null, nextCursor: 'next', tweets: [], terminated: false });
    const makeItem = (id: string) => buildGraphqlEntry({ id, authorId: '10', handle: 'test_author', text: 'Fixture' }).content.itemContent;
    const promotedMetadata = { impressionId: 'fixture' };
    const authorless = { tweet_results: { result: { rest_id: '10031', legacy: { full_text: 'Paid without a known author' } } } };
    payload.data.home.home_timeline_urt.instructions.push(
      { type: 'TimelinePinEntry', entry: { entryId: 'paid_pin', promotedMetadata, content: { itemContent: authorless } } },
      {
        type: 'TimelineReplaceEntry',
        entry: { entryId: 'replacement', content: { items: [
          { entryId: 'paid_replacement', promotedMetadata, item: { itemContent: makeItem('10032') } },
          { entryId: 'organic_replacement', item: { itemContent: makeItem('10033') } },
        ] } },
      },
      {
        type: 'TimelineAddToModule',
        moduleItems: [
          { entryId: 'paid_insertion', item: { promotedMetadata, itemContent: makeItem('10034') } },
          { entryId: 'organic_insertion', item: { itemContent: makeItem('10035') } },
        ],
      },
    );
    const result = transformTimelinePayload({ payload, source: 'for_you', opName: 'HomeTimeline', config, cache, now: Date.now() });
    const instructions = result.payload.data.home.home_timeline_urt.instructions;
    expect(instructions.some((row: any) => row.type === 'TimelinePinEntry')).toBe(false);
    expect(instructions.find((row: any) => row.type === 'TimelineReplaceEntry').entry.content.items.map((item: any) => item.entryId))
      .toEqual(['organic_replacement']);
    expect(instructions.find((row: any) => row.type === 'TimelineAddToModule').moduleItems.map((item: any) => item.entryId))
      .toEqual(['organic_insertion']);
  });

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

  it('inherits all constituent countries for every blocked region even with null/stale macroRegion and preserves independent exclusions', () => {
    const now = 1_750_000_000_000;
    const southAsiaCodes = ['IN', 'PK', 'BD', 'LK', 'NP', 'BT', 'MV', 'AF'];
    for (const filteringMode of ['smooth', 'strict'] as const) {
      const prefs = createDefaultPreferences();
      prefs.filterEnabled = true;
      prefs.country.excludedCodes = [];
      prefs.country.blockedRegions = ['south_asia'];
      prefs.country.filteringMode = filteringMode;
      prefs.country.requireConfirmedLocation = true;

      for (const code of southAsiaCodes) {
        expect(isCountryExcluded(prefs.country, code)).toBe(true);
        expect(isCountryExcluded(prefs.country, ` ${code.toLowerCase()} `)).toBe(true);

        // Null macroRegion and even corrupted/stale macroRegion must still be excluded via catalog lookup
        const nullMacro = {
          code: code.toLowerCase(),
          label: null,
          macroRegion: null,
          provenance: 'platform_inferred' as const,
          locationAccurate: true,
        };
        const wrongMacro = { ...nullMacro, macroRegion: 'east_asia' as const };
        expect(checkLocationRule(nullMacro, prefs.country)).toContain('Blocked region');
        expect(checkLocationRule(wrongMacro, prefs.country)).toContain('Blocked region');

        const cache = new L1CountryCache(50);
        cache.set({
          accountId: `sa_${code}`,
          handle: `user_${code.toLowerCase()}`,
          code: code.toLowerCase(),
          label: null,
          macroRegion: null,
          provenance: 'platform_inferred',
          locationAccurate: true,
          updatedAt: now,
          nextRefreshAt: now + 86_400_000,
          negativeUntil: null,
          lastFailureAt: null,
          consecutiveFailures: 0,
        });
        expect(cache.classify(`sa_${code}`, `user_${code.toLowerCase()}`, prefs.country, now)).toMatchObject({
          status: 'excluded',
          needsLookup: false,
        });

        const evalRes = evaluatePostPreRender(
          { id: `p_${code}`, authors: [{ id: `sa_${code}`, handle: `user_${code.toLowerCase()}` }] },
          extractPreRenderConfig(prefs, 1),
          cache,
          now,
        );
        expect(evalRes.verdict).toBe('block_country');

        const hard = evaluateHardFilters(
          {
            id: `p_${code}`,
            canonicalId: `p_${code}`,
            authorId: `sa_${code}`,
            authorHandle: `user_${code.toLowerCase()}`,
            authorName: code,
            authorAvatar: '',
            authorVerified: false,
            authorBlueVerified: false,
            isFollowing: false,
            isFollowedBy: false,
            isMutual: false,
            createdAt: now,
            collectedAt: now,
            lastSeenAt: now,
            sources: ['for_you'],
            kind: 'post',
            isThread: false,
            inReplyToId: null,
            inReplyToHandle: null,
            repostedByHandle: null,
            repostedByName: null,
            text: 'Test post',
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
            metrics: { views: 100, likes: 1, reposts: 0, replies: 0, bookmarks: 0, quotes: 0 },
            viewerState: { liked: false, reposted: false, bookmarked: false },
            textHash: 'h',
          },
          { ...cache.get(`sa_${code}`, null)!, rawProfileLocation: null, rawPlatformLocation: null, attempts: 1 },
          prefs,
        );
        expect(hard).not.toBeNull();
        expect(hard?.primaryCategory).toBe('country');
        expect(hard?.reasons[0]).toContain('Blocked region');
      }
    }

    // Verify legacy compact tuple decode with null macroRegion and Sri Lanka (LK)
    const legacyTuples: CompactL1Tuple[] = [['9901', 'lk_legacy', 'lk', 'Sri Lanka', null, 'p', 1, now, now + 86_400_000, 0, 0, 0]];
    const decodedCache = new L1CountryCache(50);
    decodedCache.hydrate(decodeL1Tuples(legacyTuples));
    const saPrefs = createDefaultPreferences();
    saPrefs.filterEnabled = true;
    saPrefs.country.excludedCodes = [];
    saPrefs.country.blockedRegions = ['south_asia'];
    expect(decodedCache.classify('9901', 'lk_legacy', saPrefs.country, now).status).toBe('excluded');

    // Loop over every supported macro-region and confirm all constituent countries inherit exclusion
    for (const region of MACRO_REGIONS) {
      const codes = getCountryCodesInRegion(region.id);
      expect(codes.length).toBeGreaterThan(0);
      const regionPrefs = createDefaultPreferences();
      regionPrefs.filterEnabled = true;
      regionPrefs.country.excludedCodes = [];
      regionPrefs.country.blockedRegions = [region.id];
      for (const code of codes) {
        expect(isCountryExcluded(regionPrefs.country, code)).toBe(true);
        expect(
          checkLocationRule(
            { code, label: null, macroRegion: null, provenance: 'platform_inferred', locationAccurate: true },
            regionPrefs.country,
          ),
        ).toContain('Blocked region');
      }
    }

    // Preserve explicit individual excludedCodes independently when toggling blockedRegions, with zero new lookups
    const basePrefs = createDefaultPreferences();
    basePrefs.filterEnabled = true;
    basePrefs.country.excludedCodes = ['IN'];
    basePrefs.country.blockedRegions = ['south_asia'];
    expect(Array.from(getEffectiveExcludedCodes(basePrefs.country))).toEqual(expect.arrayContaining(southAsiaCodes));

    const toggleCache = new L1CountryCache(100);
    toggleCache.set(toL1GeoEntry(buildGeoMetadata({ accountId: '101', handle: 'in_acc', platformLocation: 'India', locationAccurate: true })));
    toggleCache.set(toL1GeoEntry(buildGeoMetadata({ accountId: '102', handle: 'lk_acc', platformLocation: 'Sri Lanka', locationAccurate: true })));
    toggleCache.set(toL1GeoEntry(buildGeoMetadata({ accountId: '103', handle: 'af_broad', platformLocation: 'Africa', locationAccurate: true })));
    for (const e of toggleCache.values()) {
      toggleCache.set({ ...e, updatedAt: now, nextRefreshAt: now + 86_400_000 });
    }

    // Africa stays allowed when only South Asia + India are blocked (broad-region ambiguity preserved)
    expect(toggleCache.classify('103', 'af_broad', basePrefs.country, now)).toMatchObject({ status: 'allowed', needsLookup: false });

    const toggledOff = { ...basePrefs, country: { ...basePrefs.country, blockedRegions: [] as string[] } };
    expect(toggledOff.country.excludedCodes).toEqual(['IN']);
    const lkEntry = buildGraphqlEntry({ id: '6102', authorId: '102', handle: 'lk_acc', text: 'Colombo news' });
    const inEntry = buildGraphqlEntry({ id: '6101', authorId: '101', handle: 'in_acc', text: 'Delhi news' });
    const payload = {
      data: {
        home: {
          home_timeline_urt: {
            instructions: [{ type: 'TimelineAddEntries', entries: [lkEntry, inEntry] }],
          },
        },
      },
    };
    const resAfterUnblock = transformTimelinePayload({
      payload,
      source: 'for_you',
      opName: 'HomeTimeline',
      config: extractPreRenderConfig(toggledOff, 1),
      cache: toggleCache,
    });
    expect(resAfterUnblock.unknownAuthors).toHaveLength(0);
    expect(resAfterUnblock.blocked.map((b) => b.authorHandle)).toEqual(['in_acc']);
    expect(resAfterUnblock.emittedTweetCount).toBe(1);
  });

  it('reconciles conflicting/corrected metadata within TTL, prevents blocked accounts downgrading on refresh, and reproduces @MuzanKizuki fixture without hardcoding', () => {
    const now = 1_760_000_000_000;
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];
    prefs.country.blockedRegions = [];
    prefs.country.requireConfirmedLocation = true;

    // 1. Metadata reconciliation precedence: platform > bio, newer platform > older platform within TTL
    const initialPlatform = buildGeoMetadata({
      accountId: '1926702454118223872',
      handle: 'MuzanKizuki',
      platformLocation: 'Africa',
      locationAccurate: true,
      profileLocation: 'Tokyo, Japan',
    });
    initialPlatform.updatedAt = now;
    const staleBioLater = buildGeoMetadata({
      accountId: '1926702454118223872',
      handle: 'MuzanKizuki',
      profileLocation: 'Tokyo, Japan',
    });
    staleBioLater.updatedAt = now + 5_000;
    expect(reconcileGeoMetadata(staleBioLater, initialPlatform).code).toBe('RAW:africa');

    const olderWrongPlatform = buildGeoMetadata({
      accountId: '1926702454118223872',
      handle: 'MuzanKizuki',
      platformLocation: 'India',
      locationAccurate: true,
    });
    olderWrongPlatform.updatedAt = now - 10_000;
    expect(reconcileGeoMetadata(olderWrongPlatform, initialPlatform).code).toBe('RAW:africa');

    // 2. Sanitized @MuzanKizuki modern GraphQL fixture (core.screen_name without user.legacy)
    const muzanEntry = {
      entryId: 'tweet-2128383484435574941',
      sortIndex: '2128383484435574941',
      content: {
        entryType: 'TimelineTimelineItem',
        itemContent: {
          itemType: 'TimelineTweet',
          tweet_results: {
            result: {
              __typename: 'Tweet',
              rest_id: '2128383484435574941',
              core: {
                user_results: {
                  result: {
                    __typename: 'User',
                    rest_id: '1926702454118223872',
                    core: { screen_name: 'MuzanKizuki', name: 'K.Muzan' },
                    location: { location: 'Tokyo, Japan' },
                    about_profile: { account_based_in: 'Africa', location_accurate: true },
                  },
                },
              },
              legacy: {
                id_str: '2128383484435574941',
                full_text: 'Sample post fixture',
              },
            },
          },
        },
      },
    };
    const cache = new L1CountryCache(100);
    const l0 = new L0BlockedAccounts(1000);
    const makePayload = (entry: any) => ({
      data: { home: { home_timeline_urt: { instructions: [{ type: 'TimelineAddEntries', entries: [entry] }] } } },
    });

    const firstPass = transformTimelinePayload({
      payload: makePayload(structuredClone(muzanEntry)),
      source: 'for_you',
      opName: 'HomeTimeline',
      config: extractPreRenderConfig(prefs, 1),
      cache,
      l0,
    });
    expect(firstPass.emittedTweetCount).toBe(1);
    expect(cache.get('1926702454118223872', 'muzankizuki')?.code).toBe('RAW:africa');
    expect(l0.has('1926702454118223872')).toBe(false);

    // Blocking overlapping region (sub_saharan_africa) blocks RAW:africa cleanly
    const regionOverlapPrefs = {
      ...prefs,
      country: { ...prefs.country, excludedCodes: [], blockedRegions: ['sub_saharan_africa'] },
    };
    expect(
      cache.classify('1926702454118223872', 'muzankizuki', regionOverlapPrefs.country, Date.now()).status,
    ).toBe('excluded');

    // Within-TTL correction: if platform reports India later, L1 and L0 update immediately
    const correctedEntry = structuredClone(muzanEntry);
    correctedEntry.content.itemContent.tweet_results.result.core.user_results.result.about_profile = {
      account_based_in: 'India',
      location_accurate: true,
    };
    const correctedPass = transformTimelinePayload({
      payload: makePayload(correctedEntry),
      source: 'for_you',
      opName: 'HomeTimeline',
      config: extractPreRenderConfig(prefs, 1),
      cache,
      l0,
    });
    expect(correctedPass.blocked).toHaveLength(1);
    expect(cache.get('1926702454118223872', 'muzankizuki')?.code).toBe('IN');
    expect(l0.get('1926702454118223872')).toBe('IN');

    // 3. Stale/pending/temp_failure confirmed-excluded account never downgrades to allowed during refresh
    const staleExcludedCache = new L1CountryCache(100);
    staleExcludedCache.set({
      accountId: '55501',
      handle: 'stale_in',
      code: 'IN',
      label: 'India',
      macroRegion: 'south_asia',
      provenance: 'platform_inferred',
      locationAccurate: true,
      updatedAt: now - 10 * 86_400_000,
      nextRefreshAt: now - 1000,
      negativeUntil: null,
      lastFailureAt: now - 500,
      consecutiveFailures: 2,
    });
    staleExcludedCache.markPending('stale_in', now);
    expect(staleExcludedCache.classify('55501', 'stale_in', prefs.country, now)).toMatchObject({
      status: 'excluded',
      needsLookup: false,
    });
  });

  it('closes author-extraction bypasses (wrapped users, numeric user_id_str fallback, quotes/reposts, Strict unresolved withholding)', () => {
    const now = 1_760_000_000_000;
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = [];
    prefs.country.blockedRegions = ['south_asia'];
    prefs.country.filteringMode = 'strict';
    prefs.country.requireConfirmedLocation = true;

    const cache = new L1CountryCache(100);
    const l0 = new L0BlockedAccounts(1000);
    const seedIn = toL1GeoEntry(buildGeoMetadata({ accountId: '7701', handle: 'wrapped_in', platformLocation: 'India', locationAccurate: true }));
    const seedLk = toL1GeoEntry(buildGeoMetadata({ accountId: '7702', handle: 'quote_lk', platformLocation: 'Sri Lanka', locationAccurate: true }));
    const seedNumOnly = toL1GeoEntry(buildGeoMetadata({ accountId: '7703', handle: 'num_only_in', platformLocation: 'India', locationAccurate: true }));
    const seedReposter = toL1GeoEntry(buildGeoMetadata({ accountId: '7704', handle: 'reposter_lk', platformLocation: 'Sri Lanka', locationAccurate: true }));
    for (const e of [seedIn, seedLk, seedNumOnly, seedReposter]) {
      const fresh = { ...e, updatedAt: now, nextRefreshAt: now + 86_400_000 };
      cache.set(fresh);
      l0.updateFromEntry(fresh, prefs.country);
    }

    // 1. UserWithVisibilityResults + TweetWithVisibilityResults
    const wrappedEntry = {
      entryId: 'tweet-8101',
      sortIndex: '8101',
      content: {
        entryType: 'TimelineTimelineItem',
        itemContent: {
          itemType: 'TimelineTweet',
          tweet_results: {
            result: {
              __typename: 'TweetWithVisibilityResults',
              tweet: {
                rest_id: '8101',
                core: {
                  user_results: {
                    result: {
                      __typename: 'UserWithVisibilityResults',
                      user: {
                        rest_id: '7701',
                        core: { screen_name: 'wrapped_in' },
                      },
                    },
                  },
                },
                legacy: { id_str: '8101', full_text: 'Wrapped tweet and user' },
              },
            },
          },
        },
      },
    };

    // 2. Missing screen_name but numeric legacy.user_id_str present -> recovered and blocked by L0/L1
    const numericOnlyEntry = {
      entryId: 'tweet-8102',
      sortIndex: '8102',
      content: {
        entryType: 'TimelineTimelineItem',
        itemContent: {
          itemType: 'TimelineTweet',
          tweet_results: {
            result: {
              __typename: 'Tweet',
              rest_id: '8102',
              core: { user_results: { result: { rest_id: 'opaque-user-key' } } },
              legacy: { id_str: '8102', user_id_str: '7703', full_text: 'Numeric author ID only on the tweet' },
            },
          },
        },
      },
    };

    const inlineIndiaEntry = structuredClone(numericOnlyEntry);
    inlineIndiaEntry.entryId = 'tweet-8106';
    inlineIndiaEntry.sortIndex = '8106';
    const inlineTweet = inlineIndiaEntry.content.itemContent.tweet_results.result;
    inlineTweet.rest_id = '8106';
    inlineTweet.legacy.id_str = '8106';
    inlineTweet.legacy.user_id_str = '7706';
    Object.assign(inlineTweet.core.user_results.result, { about_profile: { account_based_in: 'India' } });

    // 3. Repost where target tweet author is missing but reposter (reposter_lk) is in South Asia -> blocked!
    const repostBlockedEntry = {
      entryId: 'tweet-8103',
      sortIndex: '8103',
      content: {
        entryType: 'TimelineTimelineItem',
        itemContent: {
          itemType: 'TimelineTweet',
          tweet_results: {
            result: {
              __typename: 'Tweet',
              rest_id: '8103',
              core: {
                user_results: {
                  result: {
                    rest_id: '7704',
                    core: { screen_name: 'reposter_lk' },
                  },
                },
              },
              legacy: {
                id_str: '8103',
                full_text: 'RT @unknown_orig: hello',
                retweeted_status_result: {
                  result: {
                    __typename: 'Tweet',
                    rest_id: '81030',
                    core: { user_results: { result: {} } },
                    legacy: { id_str: '81030', full_text: 'hello' },
                  },
                },
              },
            },
          },
        },
      },
    };

    // 4. Quoted tweet wrapped in TweetWithVisibilityResults belonging to Sri Lanka (LK) -> blocked!
    const quotedLkEntry = buildGraphqlEntry({ id: '8104', authorId: '7799', handle: 'jp_safe_quoter', text: 'Look at this quote' });
    cache.set({
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '7799', handle: 'jp_safe_quoter', platformLocation: 'Japan', locationAccurate: true })),
      updatedAt: now,
      nextRefreshAt: now + 86_400_000,
    });
    (quotedLkEntry.content.itemContent.tweet_results.result as any).quoted_status_result = {
      result: {
        __typename: 'TweetWithVisibilityResults',
        tweet: {
          rest_id: '81040',
          core: { user_results: { result: { rest_id: '7702', core: { screen_name: 'quote_lk' } } } },
          legacy: { id_str: '81040', full_text: 'Colombo update' },
        },
      },
    };

    // 5. Identifiable tweet content with completely stripped author identity -> withheld in Strict mode (never leaked!)
    const unresolvableEntry = {
      entryId: 'tweet-8105',
      sortIndex: '8105',
      content: {
        entryType: 'TimelineTimelineItem',
        itemContent: {
          itemType: 'TimelineTweet',
          tweet_results: {
            result: {
              __typename: 'Tweet',
              rest_id: '8105',
              core: { user_results: { result: {} } },
              legacy: { id_str: '8105', full_text: 'Stripped author object leak attempt' },
            },
          },
        },
      },
    };

    // 6. Pure non-tweet cursor entry must remain preserved
    const cursorEntry = {
      entryId: 'cursor-bottom-8105',
      content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: 'cur_bottom_1' },
    };

    const res = transformTimelinePayload({
      payload: {
        data: {
          home: {
            home_timeline_urt: {
              instructions: [
                {
                  type: 'TimelineAddEntries',
                  entries: [wrappedEntry, numericOnlyEntry, inlineIndiaEntry, repostBlockedEntry, quotedLkEntry, unresolvableEntry, cursorEntry],
                },
              ],
            },
          },
        },
      },
      source: 'for_you',
      opName: 'HomeTimeline',
      config: extractPreRenderConfig(prefs, 1),
      cache,
      l0,
    });

    expect(res.emittedTweetCount).toBe(0);
    expect(res.blocked).toHaveLength(5);
    expect(res.blocked.find((row) => row.postId === '8106')).toMatchObject({ matchedLocationCode: 'IN' });
    expect(res.withheld.some((w) => w.id === '8105')).toBe(true);
    expect(res.bottomCursor).toBe('cur_bottom_1');
  });

  it('validates L0BlockedAccounts parity, L1-eviction + handle-rename reliability gain, and lookup benchmark', () => {
    const now = 1_760_000_000_000;
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = [];
    prefs.country.blockedRegions = ['south_asia'];
    prefs.country.filteringMode = 'smooth';
    prefs.country.requireConfirmedLocation = true;
    const cfg = extractPreRenderConfig(prefs, 1);

    // 1. Reliability gain: fill 10,000-entry L1 cache with 2,000 excluded IDs first, then 10,000 allowed JP entries -> L1 evicts the 2,000 excluded entries,
    //    whereas L0 hydrated from persistent L2 pairs preserves 50,000 IDs and catches evicted + renamed accounts!
    const l1 = new L1CountryCache(10_000);
    const l2Pairs: Array<[string, string]> = [];
    const l0 = new L0BlockedAccounts(50_000);

    for (let i = 0; i < 2_000; i++) {
      const id = String(100_000 + i);
      l2Pairs.push([id, 'LK']);
      l1.set({
        accountId: id,
        handle: `evicted_lk_${i}`,
        code: 'LK',
        label: 'Sri Lanka',
        macroRegion: 'south_asia',
        provenance: 'platform_inferred',
        locationAccurate: true,
        updatedAt: now,
        nextRefreshAt: now + 86_400_000,
        negativeUntil: null,
        lastFailureAt: null,
        consecutiveFailures: 0,
      });
    }
    for (let i = 0; i < 10_000; i++) {
      const id = String(200_000 + i);
      l1.set({
        accountId: id,
        handle: `jp_keep_${i}`,
        code: 'JP',
        label: 'Japan',
        macroRegion: 'east_asia',
        provenance: 'platform_inferred',
        locationAccurate: true,
        updatedAt: now,
        nextRefreshAt: now + 86_400_000,
        negativeUntil: null,
        lastFailureAt: null,
        consecutiveFailures: 0,
      });
    }
    l0.recompute(prefs.country, l1, l2Pairs);
    expect(l1.size).toBeLessThanOrEqual(10_000);
    expect(l0.size).toBe(2_000);

    let l1OnlyCaught = 0;
    let l0Caught = 0;
    for (let i = 0; i < 200; i++) {
      const id = String(100_000 + i);
      const post = { id: `p_${i}`, authors: [{ id, handle: `renamed_lk_${i}` }] };
      if (evaluatePostPreRender(post, cfg, l1, now, null).verdict === 'block_country') l1OnlyCaught++;
      if (evaluatePostPreRender(post, cfg, l1, now, l0).verdict === 'block_country') l0Caught++;
    }
    expect(l1OnlyCaught).toBe(0);
    expect(l0Caught).toBe(200);

    // 2. Parity across allowed, excluded, region-blocked, broad-umbrella, and rule-removal recompute
    const paritySamples = [
      { id: '301', handle: 'p_in', loc: 'India' },
      { id: '302', handle: 'p_lk', loc: 'Sri Lanka' },
      { id: '303', handle: 'p_jp', loc: 'Japan' },
      { id: '304', handle: 'p_af', loc: 'Africa' },
      { id: '305', handle: 'p_sa', loc: 'South Asia' },
    ];
    const parityL1 = new L1CountryCache(100);
    const parityL0 = new L0BlockedAccounts(100);
    for (const s of paritySamples) {
      const e = { ...toL1GeoEntry(buildGeoMetadata({ accountId: s.id, handle: s.handle, platformLocation: s.loc, locationAccurate: true })), updatedAt: now, nextRefreshAt: now + 86_400_000 };
      parityL1.set(e);
      parityL0.updateFromEntry(e, prefs.country);
    }
    for (const s of paritySamples) {
      const withoutL0 = evaluatePostPreRender({ id: s.id, authors: [{ id: s.id, handle: s.handle }] }, cfg, parityL1, now, null);
      const withL0 = evaluatePostPreRender({ id: s.id, authors: [{ id: s.id, handle: s.handle }] }, cfg, parityL1, now, parityL0);
      expect(withL0.verdict).toBe(withoutL0.verdict);
      expect(withL0.matchedAuthor?.code ?? null).toBe(withoutL0.matchedAuthor?.code ?? null);
    }

    // Recompute immediately drops unblocked country/region IDs from L0
    const clearedCfg = extractPreRenderConfig({ ...prefs, country: { ...prefs.country, excludedCodes: [], blockedRegions: [] } }, 2);
    parityL0.recompute(clearedCfg.country, parityL1);
    expect(parityL0.size).toBe(0);
    expect(evaluatePostPreRender({ id: '302', authors: [{ id: '302', handle: 'p_lk' }] }, clearedCfg, parityL1, now, parityL0).verdict).toBe('allow');

    // 3. Throughput benchmark: 20,000 L0-assisted evaluations vs L1-hit & L1-miss across 50,000 excluded IDs
    const largeL0 = new L0BlockedAccounts(50_000);
    const largePairs: Array<[string, string]> = Array.from({ length: 50_000 }, (_, i) => [String(500_000 + i), normalizeCountryCode('LK')!]);
    largeL0.hydratePairs(largePairs, prefs.country, true);
    const testBatch = Array.from({ length: 20_000 }, (_, i) => ({
      id: `b_${i}`,
      authors: [{ id: String(500_000 + (i % 2_000)), handle: `evicted_lk_${i % 2_000}` }],
    }));

    const hitBatch = Array.from({ length: 20_000 }, (_, i) => ({
      id: `h_${i}`,
      authors: [{ id: String(200_000 + (i % 2_000)), handle: `jp_keep_${i % 2_000}` }],
    }));
    const variants = [
      { posts: testBatch, blocked: null, times: [] as number[], hits: [] as number[] },
      { posts: hitBatch, blocked: null, times: [] as number[], hits: [] as number[] },
      { posts: testBatch, blocked: largeL0, times: [] as number[], hits: [] as number[] },
    ];
    // Warm each code path and rotate the measurement order across trials.
    for (let trial = -1; trial < 7; trial++) {
      for (let offset = 0; offset < variants.length; offset++) {
        const sample = variants[(trial + 1 + offset) % variants.length]!;
        const start = performance.now();
        let hits = 0;
        for (const post of sample.posts) {
          if (evaluatePostPreRender(post, cfg, l1, now, sample.blocked).verdict === 'block_country') hits++;
        }
        if (trial < 0) continue;
        sample.times.push(performance.now() - start);
        sample.hits.push(hits);
      }
    }
    const medians = variants.map(({ times }) => times.sort((a, b) => a - b)[3]!);
    const tL1Ms = medians[0]!;
    const tL1HitMs = medians[1]!;
    const tL0Ms = medians[2]!;
    const l0BlockedHits = Math.min(...variants[2]!.hits);

    console.info(
      `[L0 BENCHMARK] 20k posts (50k L0 / 10k L1): withL0=${tL0Ms.toFixed(2)}ms (caught=${l0BlockedHits}), L1Hit=${tL1HitMs.toFixed(2)}ms, L1Miss=${tL1Ms.toFixed(2)}ms`,
    );
    expect(isL0CodeExcluded('LK', prefs.country)).toBe(true);
    expect(l0BlockedHits).toBe(20_000);
    expect(tL0Ms).toBeLessThan(tL1HitMs);
    expect(tL0Ms).toBeLessThan(tL1Ms);
    expect(tL0Ms).toBeLessThan(600);
  }, 20_000);
});
