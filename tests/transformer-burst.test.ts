import { expect, it } from 'vitest';
import { transformTimelinePayload } from '../src/injected/timeline-transformer';
import { buildGeoMetadata } from '../src/geo/countries';
import { decodeL1Tuples, encodeL1Tuples, extractPreRenderConfig, L1CountryCache, toL1GeoEntry } from '../src/geo/country-cache';
import { createDefaultPreferences } from '../src/presets/defaults';
import { buildTimelinePayload, type FixtureTweetSpec } from './browser/x-harness';

type Outcome = 'allow' | 'country' | 'account' | 'spam_safety' | 'withhold';

it.each(['smooth', 'strict'] as const)('keeps known exclusions out of a mixed 5,120-post %s burst with cache restores', (mode) => {
  const prefs = createDefaultPreferences();
  prefs.country.blockedRegions = ['south_asia'];
  prefs.country.filteringMode = mode;
  prefs.filters.hideAdsPromotions = true;
  prefs.filters.blockedHandles = ['manual_block'];
  const config = extractPreRenderConfig(prefs, 1);
  let cache = new L1CountryCache();
  const accounts = [
    ['100', 'allow_jp', 'Japan'],
    ['101', 'block_in', 'India'],
    ['102', 'block_lk', 'Sri Lanka'],
    ['103', 'manual_block', 'Japan'],
  ] as const;
  const now = Date.now();
  const transformMs: number[] = [];
  for (const [accountId, handle, platformLocation] of accounts) {
    cache.set(toL1GeoEntry(buildGeoMetadata({ accountId, handle, platformLocation })));
  }

  for (let batch = 0; batch < 320; batch++) {
    if (batch > 0 && batch % 16 === 0) {
      const fresh = new L1CountryCache();
      for (const entry of decodeL1Tuples(encodeL1Tuples(cache.values(), 50, prefs.country))) fresh.set(entry);
      cache = fresh;
    }
    const expected = new Map<string, Outcome>();
    const tweets = Array.from({ length: 16 }, (_, i): FixtureTweetSpec => {
      const id = String(10_000 + batch * 100 + i);
      const base = { id, authorId: '100', handle: 'allow_jp', text: 'A permitted post' };
      const category = (batch + i) % 8;
      const module = i % 2 ? { moduleGroupId: 'mixed' } : {};
      let spec: FixtureTweetSpec = base;
      let outcome: Outcome = 'allow';
      switch (category) {
        case 0:
          spec = { ...base, authorId: '101', handle: 'block_in', aiDisclosure: 'metadata' };
          outcome = 'country';
          break;
        case 1:
          spec = { ...base, quoted: { id: id + '900', authorId: '102', handle: 'block_lk', text: 'Quote' } };
          outcome = 'country';
          break;
        case 2:
          spec = { ...base, repostedBy: { id: '101', handle: 'block_in' } };
          outcome = 'country';
          break;
        case 3:
          spec = { ...base, authorId: '999', handle: 'unknown_geo' };
          outcome = mode === 'strict' ? 'withhold' : 'allow';
          break;
        case 4:
          spec = { ...base, isPromoted: true };
          outcome = 'spam_safety';
          break;
        case 5:
          spec = { ...base, authorId: '103', handle: 'manual_block' };
          outcome = 'account';
          break;
        default:
          break;
      }
      expected.set(id, outcome);
      return { ...spec, ...module };
    });
    const opName = batch % 2 ? 'HomeTimeline' : 'HomeLatestTimeline';
    const source = batch % 2 ? 'for_you' : 'following';
    const payload = buildTimelinePayload({ tweets, cursor: null, nextCursor: 'after_' + batch }, opName);
    const started = performance.now();
    const result = transformTimelinePayload({ payload, opName, source, config, cache, now });
    transformMs.push(performance.now() - started);
    expect(result.supported).toBe(true);
    expect(result.emittedTweetCount).toBe([...expected.values()].filter((outcome) => outcome === 'allow').length);
    const expectedAudit = tweets.flatMap(({ id, repostedBy }) => {
      const outcome = expected.get(id)!;
      if (outcome === 'allow' || outcome === 'withhold') return [];
      // The harness assigns the nested original a 99 suffix; audit records
      // identify that canonical post, not the wrapper whose bytes are removed.
      return [[repostedBy ? id + '99' : id, outcome] as const];
    });
    expect(new Map(result.blocked.map((item) => [item.postId, item.category]))).toEqual(new Map(expectedAudit));
    expect(new Set(result.withheld.map((item) => item.id)))
      .toEqual(new Set([...expected].filter(([, outcome]) => outcome === 'withhold').map(([id]) => id)));
    const serialized = JSON.stringify(result.payload);
    for (const [id, outcome] of expected) {
      expect(serialized.includes(`"rest_id":"${id}"`)).toBe(outcome === 'allow');
    }
  }
  if (process.env.XALG_BENCH_BURST === '1') {
    const sorted = [...transformMs.slice(8)].sort((a, b) => a - b);
    const percentile = (p: number) => Number(sorted[Math.ceil(sorted.length * p) - 1]!.toFixed(3));
    console.log(JSON.stringify({ mode, warmBatches: sorted.length, postsPerBatch: 16, p50Ms: percentile(0.5), p95Ms: percentile(0.95) }));
  }
});
