import { evaluateFilters, evaluateHardFilters } from '../src/filters/filter-engine';
import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PRESETS,
  createDefaultPreferences,
  decodeAlgorithmCode,
  encodeAlgorithmCode,
} from '../src/presets/defaults';
import { analyzePostLocally, buildCustomInterestVectors } from '../src/ml/semantic-engine';
import { rankCandidatePool } from '../src/ranking/ranker';
import { buildAnalyticsSummary } from '../src/analytics/analytics-engine';
import { buildGeoMetadata } from '../src/geo/countries';
import type { GeoMetadata, PostCandidate, SemanticAnalysis } from '../src/types/domain';

function makePost(id: string, text: string, extra: Partial<PostCandidate> = {}): PostCandidate {
  return {
    id,
    canonicalId: id,
    authorId: `u_${id}`,
    authorHandle: `author_${id}`,
    authorName: `Author ${id}`,
    authorAvatar: '',
    authorVerified: false,
    authorBlueVerified: false,
    isFollowing: false,
    isFollowedBy: false,
    isMutual: false,
    createdAt: Date.now() - 3600_000,
    collectedAt: Date.now(),
    lastSeenAt: Date.now(),
    sources: ['for_you'],
    kind: 'post',
    isThread: false,
    inReplyToId: null,
    inReplyToHandle: null,
    repostedByHandle: null,
    repostedByName: null,
    text,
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
    metrics: { views: 8000, likes: 150, reposts: 20, replies: 8, bookmarks: 25, quotes: 3 },
    viewerState: { liked: false, reposted: false, bookmarked: false },
    textHash: `hash_${id}`,
    ...extra,
  };
}

describe('Ranking, Filtering, Presets & Analytics', () => {
  it('uses Potion only for current positive interests after deterministic exclusions', () => {
    const prefs = createDefaultPreferences();
    prefs.engine.modelChoice = 'potion-base-8m-v1';
    prefs.engine.performanceMode = 'balanced';
    prefs.rankingWeights.topicRelevance = 100;
    prefs.country.excludedCodes = ['IN'];
    prefs.country.requireConfirmedLocation = false;
    const interest = { id: 'pg', name: 'PostgreSQL', description: 'replication', preference: 100, strictExclude: false, createdAt: 0 };
    prefs.customInterests = [interest];
    const visible = makePost('visible', 'Streaming standby databases');
    const excluded = makePost('excluded', 'Streaming standby databases');
    const analyses = new Map([visible, excluded].map((post) => [
      post.id,
      {
        ...analyzePostLocally({ post, prefs, customInterestVecs: [], clusters: [], recentHashCounts: new Map(), authorRecentRagebaitCount: 0 }),
        potionInterestScores: [{ id: interest.id, definition: 'PostgreSQL replication', relevance: 0.9 }],
      },
    ]));
    const geoMap = new Map([[excluded.authorId, buildGeoMetadata({
      accountId: excluded.authorId, handle: excluded.authorHandle, platformLocation: 'India',
    })]]);
    const evaluate = () => rankCandidatePool({ posts: [visible, excluded], analyses, geoMap, prefs, learnedInterests: [], feedbackEvents: [] });
    const boosted = evaluate();
    expect(boosted.filtered.map((post) => [post.postId, post.category])).toContainEqual([excluded.id, 'country']);
    expect(boosted.ranked[0]?.post.id, JSON.stringify(boosted.filtered)).toBe(visible.id);
    const score = boosted.ranked[0]!.score;
    prefs.engine.modelChoice = 'local-semantic-v1';
    const baseline = evaluate().ranked[0]!.score;
    expect(score).toBeGreaterThan(baseline);
    prefs.engine.modelChoice = 'potion-base-8m-v1';
    interest.description = 'query planning';
    expect(evaluate().ranked[0]!.score).toBe(baseline);
    interest.description = 'replication';
    interest.strictExclude = true;
    expect(evaluate().ranked[0]!.score).toBe(baseline);
  });

  it('ranks posts meaningfully according to user sliders, country prefs, mutuals, and account overrides', () => {
    const prefs = createDefaultPreferences();
    prefs.topicPreferences = { open_source_ai: 98, sports: 5 };
    prefs.rankingWeights.topicRelevance = 95;
    prefs.rankingWeights.mutualPriority = 90;
    prefs.country.excludedCodes = ['ZZ'];
    prefs.country.requireConfirmedLocation = false;
    prefs.country.prioritizedCodes = ['JP'];
    prefs.accountOverrides['whitelisted_vip'] = {
      handle: 'whitelisted_vip',
      mode: 'whitelist_bypass',
      weightOffset: 40,
      updatedAt: Date.now(),
    };

    const posts = [
      makePost('1', 'Quantized Llama 3 GGUF weights running locally via Ollama', {
        authorId: 'u1',
        authorHandle: 'ai_mutual',
        isMutual: true,
        isFollowing: true,
      }),
      makePost('2', 'Premier League football goal score highlights match today', {
        authorId: 'u2',
        authorHandle: 'sports_random',
      }),
      makePost('3', 'Giveaway!! RT and follow to win an iPhone $1000 prize!', {
        authorId: 'u3',
        authorHandle: 'spammer',
      }),
      makePost('4', 'Short update with image', {
        authorId: 'u4',
        authorHandle: 'whitelisted_vip',
        formats: ['image'],
      }),
    ];

    const customVecs = buildCustomInterestVectors(prefs.customInterests);
    const analyses = new Map<string, SemanticAnalysis>();
    for (const p of posts) {
      analyses.set(
        p.id,
        analyzePostLocally({
          post: p,
          prefs,
          customInterestVecs: customVecs,
          clusters: [],
          recentHashCounts: new Map(),
          authorRecentRagebaitCount: 0,
        })
      );
    }

    const geoMap = new Map<string, GeoMetadata>();
    geoMap.set('u1', buildGeoMetadata({ accountId: 'u1', handle: 'ai_mutual', platformLocation: 'Japan' }));

    const result = rankCandidatePool({
      posts,
      analyses,
      geoMap,
      prefs,
      learnedInterests: [],
      feedbackEvents: [],
    });

    // Giveaway post #3 should be filtered out by default hideGiveaways
    expect(result.filtered.some((f) => f.postId === '3')).toBe(true);
    // AI mutual from prioritized JP should outrank sports post
    const idxAi = result.ranked.findIndex((r) => r.post.id === '1');
    const idxSports = result.ranked.findIndex((r) => r.post.id === '2');
    expect(idxAi).toBeGreaterThanOrEqual(0);
    expect(idxAi).toBeLessThan(idxSports);
    expect(result.ranked[idxAi]!.contributions.length).toBeGreaterThan(3);

    const analytics = buildAnalyticsSummary({
      posts,
      analyses,
      geoMap,
      ranked: result.ranked,
      filtered: result.filtered,
      learnedInterests: [],
    });
    expect(analytics.totalAnalyzed).toBe(4);
    expect(analytics.totalFiltered).toBe(1);
    expect(analytics.beforeAfterComparison.rawPool.total).toBe(4);
  });

  it('exports and imports shareable algorithm codes without leaking personal handles', async () => {
    expect(BUILTIN_PRESETS.length).toBe(10);
    const prefs = createDefaultPreferences();
    prefs.filters.blockedHandles = ['private_blocked_person'];
    prefs.engine.selectedAccounts = ['private_account_list'];
    prefs.rankingWeights.mutualPriority = 92;

    const code = await encodeAlgorithmCode('Clean AI', 'Focus on open weights', prefs);
    expect(code.startsWith('XALG1')).toBe(true);

    const decoded = await decodeAlgorithmCode(code);
    expect(decoded.name).toBe('Clean AI');
    expect(decoded.config.rankingWeights.mutualPriority).toBe(92);
    expect(decoded.config.filters.blockedHandles).toEqual([]);
    expect(decoded.config.engine.selectedAccounts).toEqual([]);
  });

  it('blocks a whole macro region such as South Asia, even when only the country is known', () => {
    const prefs = createDefaultPreferences();
    prefs.country.blockedRegions = ['south_asia'];
    // Even an explicit whitelist-bypass account must not escape a country block.
    prefs.accountOverrides['from_india'] = {
      handle: 'from_india',
      mode: 'whitelist_bypass',
      weightOffset: 0,
      updatedAt: Date.now(),
    };
    const geo = buildGeoMetadata({
      accountId: 'u_india',
      handle: 'from_india',
      platformLocation: 'India',
    });
    expect(geo.macroRegion).toBe('south_asia');

    const post = makePost('in', 'A normal post from an account located in India', {
      authorId: 'u_india',
      authorHandle: 'from_india',
    });
    const analysis = analyzePostLocally({
      post,
      prefs,
      customInterestVecs: buildCustomInterestVectors([]),
      clusters: [],
      recentHashCounts: new Map(),
      authorRecentRagebaitCount: 0,
    });
    const result = rankCandidatePool({
      posts: [post],
      analyses: new Map<string, SemanticAnalysis>([[post.id, analysis]]),
      geoMap: new Map<string, GeoMetadata>([[geo.accountId, geo]]),
      prefs,
      learnedInterests: [],
      feedbackEvents: [],
    });

    expect(result.filtered).toHaveLength(1);
    expect(result.filtered[0]?.reasons.join(' ')).toContain('South Asia');
  });
});


it('honors Smooth leave-alone and Strict confirmation in ranked and fallback location checks', () => {
  const prefs = createDefaultPreferences();
  prefs.country.excludedCodes = ['IN'];
  const post = makePost('9', 'A regular update');
  const geo = (platformLocation: string, locationAccurate?: boolean) =>
    buildGeoMetadata({ accountId: post.authorId, handle: post.authorHandle, platformLocation, locationAccurate });
  post.isMutual = true;
  post.isFollowing = true;
  prefs.accountOverrides[post.authorHandle] = { handle: post.authorHandle, mode: 'whitelist_bypass', weightOffset: 100, updatedAt: 1 };
  expect(evaluateHardFilters(post, geo('India'), prefs)?.reasons).toContain('Excluded country/region (India)');
  expect(evaluateHardFilters(post, geo('Japan'), prefs)).toBeNull();
  expect(evaluateHardFilters(post, geo('Japan', false), prefs)).toBeNull();
  expect(evaluateHardFilters(post, null, prefs)).toBeNull();
  prefs.country.filteringMode = 'strict';
  expect(evaluateHardFilters(post, geo('Japan', false), prefs)?.passed).toBe(false);
  expect(evaluateHardFilters(post, geo('South Asia'), prefs)?.passed).toBe(false);
  expect(evaluateHardFilters(post, geo('East Asia'), prefs)).toBeNull();
  expect(evaluateHardFilters(post, null, prefs)?.passed).toBe(false);
  expect(evaluateHardFilters(post, geo('Japan'), prefs, [{ handle: 'quoted', geo: geo('India') }])?.passed).toBe(false);
  prefs.country.requireConfirmedLocation = false;
  expect(evaluateHardFilters(post, null, prefs)).toBeNull();
});

it('enforces the ad toggle independently of account bypass and counts active structural rules', () => {
  const prefs = createDefaultPreferences();
  const post = makePost('9', 'An image', { formats: ['image'], isPromoted: true });
  prefs.accountOverrides[post.authorHandle] = { handle: post.authorHandle, mode: 'whitelist_bypass', weightOffset: 0, updatedAt: 1 };
  expect(evaluateHardFilters(post, null, prefs)?.reasons).toContain('Paid ad on X');
  prefs.filters.hideAdsPromotions = false;
  expect(evaluateHardFilters(post, null, prefs)).toBeNull();
  delete prefs.accountOverrides[post.authorHandle];
  prefs.filters.logic = 'any';
  prefs.filters.includeImages = false;
  const analysis = analyzePostLocally({ post, prefs, customInterestVecs: [], clusters: [], recentHashCounts: new Map(), authorRecentRagebaitCount: 0 });
  expect(evaluateFilters({ post, prefs, geo: null, analysis }).passed).toBe(false);
  prefs.filters.includeReposts = false;
  expect(evaluateFilters({ post, prefs, geo: null, analysis }).passed).toBe(true);
});
