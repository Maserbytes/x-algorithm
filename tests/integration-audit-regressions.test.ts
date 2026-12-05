// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeL1Tuples, L0BlockedAccounts, L1CountryCache, toL1GeoEntry } from '../src/geo/country-cache';
import { buildGeoMetadata, countryRuleSignature } from '../src/geo/countries';
import { transformTimelinePayload } from '../src/injected/timeline-transformer';
import { evaluateContentFilters, needsRagebaitContentCheck } from '../src/filters/filter-engine';
import { aiInputKey, AI_MODELS_META, resolveCachedAiOutcomes } from '../src/ml/ai-content';
import { createDefaultPreferences } from '../src/presets/defaults';

import { isNativeAd } from '../src/content/native-ads';

it('recognizes an impression pixel in a later placement wrapper', () => {
  const article = document.createElement('article');
  article.innerHTML = '<div data-testid="placementTracking"></div><div data-testid="placementTracking"><i data-testid="ad-impression-pixel"></i></div>';
  expect(isNativeAd(article)).toBe(true);
  article.lastElementChild?.remove();
  expect(isNativeAd(article)).toBe(false);
});

const cleanups: Array<() => void> = [];

function trackListeners(target: EventTarget) {
  const origAdd = target.addEventListener.bind(target);
  const spy = vi.spyOn(target, 'addEventListener').mockImplementation((type, listener, options) => {
    origAdd(type, listener, options);
    cleanups.push(() => target.removeEventListener(type, listener, options));
  });
  cleanups.push(() => spy.mockRestore());
}

describe('v1.3.0 integration audit regressions', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    history.replaceState(null, '', '/home');
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    trackListeners(window);
    trackListeners(document);
  });

  afterEach(() => {
    while (cleanups.length) {
      cleanups.pop()?.();
    }
  });

  it('catches live-X <div role="link"> quote cards without status links, skips content IPC for Country+Ads, ignores storage L1 echoes, and re-evaluates L0 on late bootstrap', async () => {
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.filters.hideAdsPromotions = true;
    prefs.filters.hideAiGeneratedContent = false;
    prefs.ragebait.enabled = false;
    prefs.country.blockedRegions = ['south_asia'];
    prefs.country.filteringMode = 'smooth';

    const stylesheet = document.createElement('style');
    stylesheet.textContent = readFileSync('src/content/timeline.css', 'utf8');
    document.head.append(stylesheet);

    const messages: Array<(message: unknown) => void> = [];
    const storageListeners: Array<(changes: Record<string, { newValue?: unknown }>, area: string) => void> = [];
    const contentBatchCalls: string[][] = [];
    let releaseBootstrap!: (res: unknown) => void;
    const bootstrapPromise = new Promise((resolve) => {
      releaseBootstrap = resolve;
    });

    const partialTuple = encodeL1Tuples([
      toL1GeoEntry(buildGeoMetadata({ accountId: '100', handle: 'us_host', platformLocation: 'United States', locationAccurate: true })),
    ]);
    const fullBootstrapTuples = encodeL1Tuples([
      toL1GeoEntry(buildGeoMetadata({ accountId: '100', handle: 'us_host', platformLocation: 'United States', locationAccurate: true })),
      toL1GeoEntry(buildGeoMetadata({ accountId: '200', handle: 'quoted_in', platformLocation: 'India', locationAccurate: true })),
      toL1GeoEntry(buildGeoMetadata({ accountId: '300', handle: 'renamed_target', platformLocation: 'United States', locationAccurate: true })),
    ]);

    const postedBridgeDeltas: unknown[] = [];
    window.addEventListener('message', (ev: any) => {
      if (ev.data?.channel === 'x-algorithm-bridge' && ev.data?.from === 'extension' && ev.data?.type === 'l1_delta') {
        postedBridgeDeltas.push(ev.data.payload);
      }
    });

    vi.stubGlobal('chrome', {
      runtime: {
        id: 'fixture',
        getManifest: () => ({ version: '1.3.0' }),
        onMessage: { addListener: (fn: (m: unknown) => void) => messages.push(fn) },
        sendMessage: ({ type, payload }: any, callback: (res: unknown) => void) => {
          if (type === 'xalg:get_bootstrap') {
            void bootstrapPromise.then(callback);
          } else if (type === 'xalg:evaluate_content_batch') {
            contentBatchCalls.push(payload.posts.map((p: { id: string }) => p.id));
            callback({ ok: true, decisions: [] });
          } else {
            callback({ ok: true });
          }
        },
      },
      storage: {
        local: {
          get: (_keys: string[], cb: (res: Record<string, unknown>) => void) => {
            cb({
              x_algorithm_preferences_v1: prefs,
              x_algorithm_l1_geo_v1: { revision: 4, tuples: partialTuple },
            });
          },
        },
        onChanged: {
          addListener: (fn: (changes: Record<string, { newValue?: unknown }>, area: string) => void) =>
            storageListeners.push(fn),
        },
      },
    });

    // Live X quote shape: <div role="link"> with [data-testid="User-Name"] and plain <time> (no <a href*="/status/"> wrapping <time>),
    // plus an L0-only author card, plus an organic #ad card, plus a clean post.
    document.body.innerHTML =
      '<div data-testid="primaryColumn">' +
      '<div role="tablist"><a role="tab" aria-selected="true">For You</a><a role="tab">Following</a></div>' +
      // 1. Live X quote tweet without <a href*="/status/"> inside quote container
      '<article data-testid="tweet" id="quote-live">' +
      '<div data-testid="User-Name"><a href="/us_host">US Host</a><a href="/us_host/status/5001"><time datetime="2026-12-01"></time></a></div>' +
      '<div data-testid="tweetText" lang="en">Looking at this thread</div>' +
      '<div role="link" tabindex="0">' +
      '<div data-testid="User-Name"><span>Quoted User</span><span>@quoted_in</span></div>' +
      '<time datetime="2026-12-01">2h</time>' +
      '<div data-testid="tweetText" lang="en">Buy now guaranteed returns #ad</div>' +
      '</div>' +
      '</article>' +
      // 2. Card whose author is ONLY in SW's L0 (not in initial partial storage snapshot)
      '<article data-testid="tweet" id="l0-late">' +
      '<div data-testid="User-Name"><a href="/lk_l0_only">LK Author</a><a href="/lk_l0_only/status/5002"><time datetime="2026-12-01"></time></a></div>' +
      '<div data-testid="tweetText" lang="en">Colombo weather update</div>' +
      '</article>' +
      // 3. Organic ad post handled synchronously without background content IPC
      '<article data-testid="tweet" id="organic-ad">' +
      '<div data-testid="User-Name"><a href="/us_host">US Host</a><a href="/us_host/status/5003"><time datetime="2026-12-01"></time></a></div>' +
      '<div data-testid="tweetText" lang="en">Paid partnership with BrandX #ad</div>' +
      '</article>' +
      // 4. Renamed account matched only by accountId when handle changes
      '<article data-testid="tweet" id="id-renamed">' +
      '<div data-testid="User-Name"><a href="/old_alias_tmp">Old Alias</a><a href="/old_alias_tmp/status/5004"><time datetime="2026-12-01"></time></a></div>' +
      '<div data-testid="tweetText" lang="en">Clean update</div>' +
      '</article>' +
      '</div>';

    await import('../src/content/timeline-app');

    // Map numeric accountId for l0-late and id-renamed via trusted capture once bridge listener is mounted
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: window.location.origin,
        data: {
          channel: 'x-algorithm-bridge',
          from: 'page',
          type: 'timeline_captured',
          payload: {
            source: 'for_you',
            opName: 'HomeTimeline',
            posts: [],
            accounts: [
              { id: '9911', handle: 'lk_l0_only', updatedAt: Date.now() },
              { id: '300', handle: 'old_alias_tmp', updatedAt: Date.now() - 1000 },
            ],
            bottomCursor: null,
            topCursor: null,
            preBlocked: [],
            unknownAuthors: [],
            fallbackNeeded: false,
            pausedForStrictBuffer: false,
            withheldCount: 0,
          },
        },
      }),
    );

    // Before bootstrap resolves: organic ad is already hidden synchronously, clean posts do NOT trigger evaluate_content_batch
    await vi.waitFor(() => {
      expect(document.querySelector('#organic-ad')?.getAttribute('data-xa-hidden')).toBe('1');
    }, { timeout: 3000 });
    expect(contentBatchCalls).toEqual([]);
    expect(document.querySelector('#l0-late')?.hasAttribute('data-xa-hidden')).toBe(false);

    // Resolve SW bootstrap with full L1 + L0 pairs (same prefs -> refilter is false, yet must re-scan L0 + live quote!)
    releaseBootstrap({
      ok: true,
      prefs,
      tuples: fullBootstrapTuples,
      l0Pairs: [['9911', 'LK'], ['200', 'IN']],
      swEpoch: 'sw-1',
      l0Revision: 3,
      l1Revision: 5,
      prefsRevision: 1,
      ruleSig: countryRuleSignature(prefs.country),
      rateLimitedUntil: 0,
    });

    await vi.waitFor(() => {
      expect(document.querySelector('#quote-live')?.getAttribute('data-xa-hidden')).toBe('1');
      expect(document.querySelector('#quote-live')?.hasAttribute('data-xa-location-blocked')).toBe(true);
      expect(document.querySelector('#l0-late')?.getAttribute('data-xa-hidden')).toBe('1');
      expect(document.querySelector('#l0-late')?.hasAttribute('data-xa-location-blocked')).toBe(true);
    }, { timeout: 4000 });

    // Stale storage.onChanged echo (revision <= lastSwL1Rev=5) must NOT flood page bridge with sendL1DeltaToPage
    const deltasBeforeEcho = postedBridgeDeltas.length;
    storageListeners.forEach((fn) =>
      fn({ x_algorithm_l1_geo_v1: { newValue: { revision: 5, tuples: fullBootstrapTuples } } }, 'local'),
    );
    expect(postedBridgeDeltas.length).toBe(deltasBeforeEcho);

    // handleL1Updates with BOTH a handle-matched update (@us_host -> ignored/kept) AND an accountId-matched renamed account (id=300 -> BD)
    const mixedDelta = encodeL1Tuples([
      toL1GeoEntry(buildGeoMetadata({ accountId: '100', handle: 'us_host', platformLocation: 'United States', locationAccurate: true })),
      toL1GeoEntry(buildGeoMetadata({ accountId: '300', handle: 'new_alias_bd', platformLocation: 'Bangladesh', locationAccurate: true })),
    ]);
    messages.forEach((fn) => fn({ type: 'xalg:l1_delta', payload: { tuples: mixedDelta, revision: 6 } }));

    await vi.waitFor(() => {
      expect(document.querySelector('#id-renamed')?.getAttribute('data-xa-hidden')).toBe('1');
    }, { timeout: 3000 });
  });

  it('never sends country-blocked posts to AI inference and never lets late feedback/AI restore hard-blocked cards', async () => {
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.filters.hideAiGeneratedContent = true;
    prefs.country.blockedRegions = ['south_asia'];
    prefs.country.filteringMode = 'smooth';

    const messages: Array<(m: unknown) => void> = [];
    const aiPostIdsSeen: string[] = [];
    let releaseContentBatch!: (res: unknown) => void;
    const contentDeferred = new Promise((resolve) => {
      releaseContentBatch = resolve;
    });

    const tuples = encodeL1Tuples([
      toL1GeoEntry(buildGeoMetadata({ accountId: '51', handle: 'us_clean', platformLocation: 'United States', locationAccurate: true })),
    ]);

    vi.stubGlobal('chrome', {
      runtime: {
        id: 'fixture',
        getManifest: () => ({ version: '1.3.0' }),
        onMessage: { addListener: (fn: (m: unknown) => void) => messages.push(fn) },
        sendMessage: ({ type, payload }: any, callback: (res: unknown) => void) => {
          if (type === 'xalg:get_bootstrap') {
            callback({
              ok: true,
              prefs,
              tuples,
              l0Pairs: [],
              swEpoch: 'sw-2',
              l0Revision: 1,
              l1Revision: 2,
              prefsRevision: 1,
              ruleSig: countryRuleSignature(prefs.country),
            });
          } else if (type === 'xalg:evaluate_content_batch') {
            void contentDeferred.then(callback);
          } else if (type === 'xalg:evaluate_ai_content') {
            aiPostIdsSeen.push(...payload.posts.map((p: { id: string }) => p.id));
            callback({ ok: true, matches: [] });
          } else {
            callback({ ok: true });
          }
        },
      },
    });

    document.body.innerHTML =
      '<div data-testid="primaryColumn">' +
      '<div role="tablist"><a role="tab" aria-selected="true">For You</a></div>' +
      '<article data-testid="tweet" id="in-post">' +
      '<div data-testid="User-Name"><a href="/late_in">Late IN</a><a href="/late_in/status/8801"><time datetime="2026-12-01"></time></a></div>' +
      '<div data-testid="tweetText" lang="en">' + 'word '.repeat(45) + '</div>' +
      '</article>' +
      '</div>';

    await import('../src/content/timeline-app');

    // Wait until content batch request is in flight, then resolve late_in as India via L1 delta BEFORE content batch returns
    await new Promise((r) => setTimeout(r, 150));
    const inDelta = encodeL1Tuples([
      toL1GeoEntry(buildGeoMetadata({ accountId: '52', handle: 'late_in', platformLocation: 'India', locationAccurate: true })),
    ]);
    messages.forEach((fn) => fn({ type: 'xalg:l1_delta', payload: { tuples: inDelta, revision: 3 } }));

    await vi.waitFor(() => {
      const card = document.querySelector('#in-post');
      expect(card?.getAttribute('data-xa-hidden')).toBe('1');
      expect(card?.hasAttribute('data-xa-location-blocked')).toBe(true);
    }, { timeout: 3000 });

    // Now stale content batch & feedback update resolve with keep:true -> card MUST remain country-blocked & NEVER call AI
    releaseContentBatch({ ok: true, decisions: [{ id: '8801', keep: true, reasons: [] }] });
    messages.forEach((fn) => fn({ type: 'xalg:content_feedback_updated', payload: { postId: '8801' } }));
    await new Promise((r) => setTimeout(r, 120));

    const card = document.querySelector('#in-post');
    expect(card?.getAttribute('data-xa-hidden')).toBe('1');
    expect(card?.hasAttribute('data-xa-location-blocked')).toBe(true);
    expect(aiPostIdsSeen).not.toContain('8801');
  });

  it('filters nested conversation modules and TimelineAddToModule via L0 + L1 in timeline-transformer', () => {
    const now = Date.now();
    const l1 = new L1CountryCache(100);
    const l0 = new L0BlockedAccounts(100);
    l0.setPair('777', 'LK');

    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.blockedRegions = ['south_asia'];

    const payload = {
      data: {
        home: {
          home_timeline_urt: {
            instructions: [
              {
                type: 'TimelineAddEntries',
                entries: [
                  {
                    entryId: 'conv-mod-1',
                    content: {
                      entryType: 'TimelineTimelineModule',
                      items: [
                        {
                          entryId: 'nested-mod',
                          item: {
                            items: [
                              {
                                entryId: 'nested-blocked-lk',
                                item: {
                                  itemContent: {
                                    tweet_results: {
                                      result: {
                                        __typename: 'Tweet',
                                        rest_id: '9001',
                                        core: {
                                          user_results: {
                                            result: {
                                              __typename: 'User',
                                              rest_id: '777',
                                              core: { screen_name: 'renamed_lk' },
                                            },
                                          },
                                        },
                                        legacy: { full_text: 'Nested Sri Lanka tweet' },
                                      },
                                    },
                                  },
                                },
                              },
                              {
                                entryId: 'nested-allowed-us',
                                item: {
                                  itemContent: {
                                    tweet_results: {
                                      result: {
                                        __typename: 'Tweet',
                                        rest_id: '9002',
                                        core: {
                                          user_results: {
                                            result: {
                                              __typename: 'User',
                                              rest_id: '888',
                                              core: { screen_name: 'us_nested' },
                                            },
                                          },
                                        },
                                        about_profile: { account_based_in: 'United States' },
                                        legacy: { full_text: 'Nested US tweet' },
                                      },
                                    },
                                  },
                                },
                              },
                            ],
                          },
                        },
                      ],
                    },
                  },
                ],
              },
              {
                type: 'TimelineAddToModule',
                moduleEntryId: 'conv-mod-1',
                moduleItems: [
                  {
                    entryId: 'add-mod-lk',
                    item: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '9003',
                            core: {
                              user_results: {
                                result: {
                                  __typename: 'User',
                                  rest_id: '777',
                                  core: { screen_name: 'renamed_lk' },
                                },
                              },
                            },
                            legacy: { full_text: 'Added module Sri Lanka tweet' },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    };

    const res = transformTimelinePayload({
      payload,
      source: 'for_you',
      opName: 'HomeTimeline',
      config: { revision: 1, filterEnabled: true, hideAdsPromotions: true, blockedHandles: [], blockedOverrideHandles: [], country: prefs.country },
      cache: l1,
      l0,
      now,
    });

    expect(res.modified).toBe(true);
    expect(res.blocked.map((b) => b.postId)).toEqual(['9001', '9003']);
    const instructions = res.payload.data.home.home_timeline_urt.instructions;
    expect(instructions[0].entries[0].content.items[0].item.items).toHaveLength(1);
    expect(instructions[0].entries[0].content.items[0].item.items[0].entryId).toBe('nested-allowed-us');
    // Entire empty TimelineAddToModule should be omitted once its only blocked item is stripped
    expect(instructions).toHaveLength(1);
  });

  it('resolves cached AI detection outcomes identically to offscreen worker without uncached items', async () => {
    const tLikely = 'AI generated essay text ' + 'example '.repeat(40);
    const tHuman = 'Human diary entry text ' + 'example '.repeat(40);
    const tMiss = 'Uncached sample text ' + 'example '.repeat(40);
    const k1 = await aiInputKey('text', tLikely);
    const k2 = await aiInputKey('text', tHuman);
    const k3 = await aiInputKey('text', tMiss);
    const cached = new Map<string, number>([
      [k1, AI_MODELS_META.text.threshold],
      [k2, 0.12],
    ]);
    const keys = new Map<string, string>([
      [tLikely, k1],
      [tHuman, k2],
      [tMiss, k3],
    ]);

    const res = resolveCachedAiOutcomes(
      'text',
      [
        { id: '1', values: [tLikely] },
        { id: '2', values: [tHuman] },
        { id: '3', values: [tMiss] },
      ],
      keys,
      cached,
    );

    expect(res.cacheHits).toBe(2);
    expect(res.resolvedOutcomes.get('1')).toBe('likely');
    expect(res.resolvedOutcomes.get('2')).toBe('no_evidence');
    expect(res.evidence['1']).toMatchObject({ detector: 'TMR Q8', revision: AI_MODELS_META.text.revision,
      score: AI_MODELS_META.text.threshold, threshold: AI_MODELS_META.text.threshold, source: 'service-cache', inputKey: k1 });
    expect(res.evidence['2']).toBeUndefined();
    expect(res.uncachedItems.map((i) => i.id)).toEqual(['3']);
  });

  it('handles partial/migrated ragebait preferences without categories safely', () => {
    const prefs = createDefaultPreferences() as any;
    prefs.ragebait = { enabled: true, globalSensitivity: 80 };
    prefs.accountOverrides = undefined;
    expect(needsRagebaitContentCheck(prefs)).toBe(true);
    const out = evaluateContentFilters({
      post: {
        id: '1',
        canonicalId: '1',
        authorId: '10',
        authorHandle: 'someone',
        authorName: 'Someone',
        authorAvatar: '',
        authorVerified: false,
        authorBlueVerified: false,
        isFollowing: null,
        isFollowedBy: null,
        isMutual: null,
        createdAt: 1,
        collectedAt: 1,
        lastSeenAt: 1,
        sources: ['for_you'],
        kind: 'post',
        isThread: false,
        inReplyToId: null,
        inReplyToHandle: null,
        repostedByHandle: null,
        repostedById: null,
        repostedByName: null,
        text: 'Clean note',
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
        textHash: 'x',
      },
      prefs,
    });
    expect(out.passed).toBe(true);
  });
});
