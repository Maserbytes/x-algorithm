import { expect, it, vi } from 'vitest';
import { parseTimelinePayload } from '../src/collector/graphql-parser';
import { createDefaultPreferences } from '../src/presets/defaults';
import { buildGeoMetadata } from '../src/geo/countries';
import { feedContentSignature } from '../src/geo/feed-country-plan';

vi.mock('../src/storage/db', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/storage/db')>(),
  loadPreferences: vi.fn(), getGeoMetadataForAccounts: vi.fn(), getClusters: async () => [],
  upsertPosts: async () => [], upsertAccounts: async () => {},
}));

it('prepares a cached allowed post while queuing a cold author and excluding blocked locations and content', async () => {
  const db = await import('../src/storage/db');
  const prefs = createDefaultPreferences();
  prefs.filterEnabled = true;
  prefs.country.excludedCodes = ['IN'];
  prefs.filters.blockedLanguages = ['de'];
  vi.mocked(db.loadPreferences).mockResolvedValue(prefs);
  const authors = ['allowed', 'blocked', 'unknowngeo', 'language'];
  const entries = authors.map((handle, i) => ({ content: { itemContent: { tweet_results: { result: {
    rest_id: String(10000 + i),
    core: { user_results: { result: { rest_id: String(100 + i), core: { screen_name: handle } } } },
    legacy: { full_text: 'A quiet walk by the lake.', lang: i === 3 ? 'de' : 'en', created_at: '2026-01-01' },
  } } } } }));
  const { posts } = parseTimelinePayload({ data: { home: { home_timeline_urt: {
    instructions: [{ type: 'TimelineAddEntries', entries }],
  } } } }, 'for_you');
  expect(posts).toHaveLength(4);
  const geo = new Map(posts.filter((post) => post.authorHandle !== 'unknowngeo').map((post) =>
    [post.authorId, buildGeoMetadata({ accountId: post.authorId, handle: post.authorHandle,
      platformLocation: post.authorHandle === 'blocked' ? 'India' : 'Japan' })]));
  vi.mocked(db.getGeoMetadataForAccounts).mockResolvedValue(geo);
  const onMessage = vi.fn();
  vi.stubGlobal('chrome', {
    runtime: { onInstalled: { addListener() {} }, onMessage: { addListener: onMessage } },
    alarms: { get: async () => ({}), onAlarm: { addListener() {} } },
  });
  try {
    await import('../src/background/service-worker');
    const response = await new Promise<any>((resolve) => onMessage.mock.calls[0]![0]({
      type: 'xalg:ingest_timeline', payload: { posts, planCountries: true },
    }, {}, resolve));
    expect(response.ok).toBe(true);
    expect(response.countryPlan.ready).toMatchObject([{ id: '10000', signature: feedContentSignature(posts[0]!) }]);
    expect(response.countryPlan.blocked).toMatchObject([{ id: '10001' }]);
    expect(response.countryPlan.lookupHandles).toEqual(['unknowngeo']);
  } finally {
    vi.unstubAllGlobals();
  }
});

it('blocks overlapping macro-region South Asia when India is excluded in strict mode regardless of follow/mutual/whitelist', async () => {
  const { evaluateFilters } = await import('../src/filters/filter-engine');
  const { analyzePostLocally } = await import('../src/ml/semantic-engine');
  const prefs = createDefaultPreferences();
  prefs.filterEnabled = true;
  prefs.country.excludedCodes = ['IN'];
  prefs.country.requireConfirmedLocation = true;
  prefs.accountOverrides['kaizen_sama__'] = {
    handle: 'kaizen_sama__',
    accountId: '999',
    mode: 'whitelist_bypass',
    weightOffset: 100,
    updatedAt: Date.now(),
  };

  const { posts } = parseTimelinePayload({
    data: {
      home: {
        home_timeline_urt: {
          instructions: [{
            type: 'TimelineAddEntries',
            entries: [{
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: '55501',
                      core: {
                        user_results: {
                          result: {
                            rest_id: '999',
                            core: { screen_name: 'kaizen_sama__' },
                            legacy: { following: true, followed_by: true },
                          },
                        },
                      },
                      legacy: { full_text: 'Hello from South Asia', lang: 'en', created_at: '2026-12-01' },
                    },
                  },
                },
              },
            }],
          }],
        },
      },
    },
  }, 'for_you');

  const post = posts[0]!;
  expect(post.isFollowing).toBe(true);
  expect(post.isMutual).toBe(true);
  const geo = buildGeoMetadata({
    accountId: post.authorId,
    handle: post.authorHandle,
    platformLocation: 'South Asia',
    locationAccurate: true,
  });
  expect(geo.code).toBe('REG:south_asia');

  const analysis = analyzePostLocally({
    post,
    prefs,
    customInterestVecs: [],
    clusters: [],
    recentHashCounts: new Map(),
    authorRecentRagebaitCount: 0,
  });
  const verdict = evaluateFilters({ post, analysis, geo, prefs });
  expect(verdict.passed).toBe(false);
  expect(verdict.primaryCategory).toBe('country');
});

it('matches feedContentSignature between GraphQL and DOM-parsed variants of the same post', () => {
  const { posts } = parseTimelinePayload({
    data: {
      home: {
        home_timeline_urt: {
          instructions: [{
            type: 'TimelineAddEntries',
            entries: [{
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      rest_id: '88801',
                      core: { user_results: { result: { rest_id: '88', core: { screen_name: 'author_one' } } } },
                      legacy: { full_text: 'Check this out https://t.co/abc 🔥', lang: 'en', created_at: '2026-12-01' },
                    },
                  },
                },
              },
            }],
          }],
        },
      },
    },
  }, 'for_you');
  const graphqlPost = posts[0]!;
  const domParsedPost = {
    ...graphqlPost,
    text: 'Check this out',
    language: 'und',
    formats: ['text' as const],
  };
  expect(feedContentSignature(domParsedPost)).toBe(feedContentSignature(graphqlPost));
});
