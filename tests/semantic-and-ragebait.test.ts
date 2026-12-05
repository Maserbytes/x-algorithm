import { describe, expect, it } from 'vitest';
import { evaluateContentFilters, needsRagebaitContentCheck } from '../src/filters/filter-engine';
import { assessRagebait } from '../src/ml/ragebait-detector';
import { createDefaultPreferences } from '../src/presets/defaults';
import { analyzePostLocally, buildCustomInterestVectors } from '../src/ml/semantic-engine';
import { discoverEmergingClusters } from '../src/ml/clustering';
import { encodeLocalSemanticVector } from '../src/ml/local-encoder';
import type { PostCandidate } from '../src/types/domain';

function makePost(id: string, text: string, overrides: Partial<PostCandidate> = {}): PostCandidate {
  return {
    id,
    canonicalId: id,
    authorId: `u_${id}`,
    authorHandle: `user_${id}`,
    authorName: `User ${id}`,
    authorAvatar: '',
    authorVerified: false,
    authorBlueVerified: false,
    isFollowing: true,
    isFollowedBy: false,
    isMutual: false,
    createdAt: Date.now() - 1800_000,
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
    isLongForm: text.length > 280,
    language: 'en',
    formats: ['text'],
    media: [],
    poll: null,
    card: null,
    quotedPost: null,
    urls: [],
    hashtags: [],
    mentions: [],
    metrics: { views: 5000, likes: 120, reposts: 12, replies: 5, bookmarks: 18, quotes: 2 },
    viewerState: { liked: false, reposted: false, bookmarked: false },
    textHash: `h_${id}`,
    ...overrides,
  };
}

it('separates ragebait evidence from the chosen presentation and keeps the toggle independent', () => {
  const prefs = createDefaultPreferences();
  for (const rule of Object.values(prefs.ragebait.categories)) {
    rule.action = 'demote';
    rule.sensitivity = 75;
  }
  const post = makePost('modes', 'Anyone who disagrees with me is brainwashed. Stay mad.');
  const assess = () => assessRagebait({ post, settings: prefs.ragebait,
    postLocalVector: encodeLocalSemanticVector(post.text), recentHashCount: 1, authorRecentRagebaitCount: 0 });
  const legacy = assess();
  expect(legacy.triggeredCategories.length).toBeGreaterThan(0);
  expect(legacy.recommendedAction).toBe('demote');
  expect(needsRagebaitContentCheck(prefs)).toBe(false);
  prefs.ragebait.restrictionMode = 'mild';
  const mild = assess();
  expect(needsRagebaitContentCheck(prefs)).toBe(true);
  expect(mild.recommendedAction).toBe('collapse');
  expect(evaluateContentFilters({ post, prefs, analysis: { topics: [], ragebait: mild } })).toMatchObject({
    passed: true, collapseReason: mild.explanation,
  });
  prefs.ragebait.restrictionMode = 'full';
  const full = assess();
  expect(full).toEqual({ ...mild, recommendedAction: 'hide' });
  expect(evaluateContentFilters({ post, prefs, analysis: { topics: [], ragebait: full } })).toMatchObject({
    passed: false, collapseReason: null, primaryCategory: 'ragebait',
  });
  for (const rule of Object.values(prefs.ragebait.categories)) rule.sensitivity = 0;
  expect(assess().triggeredCategories).toEqual([]);
  expect(needsRagebaitContentCheck(prefs)).toBe(false);
  prefs.ragebait.enabled = false;
  expect(assess().recommendedAction).toBe('none');
});

describe('Semantic Topic Intelligence & Ragebait Classification', () => {
  it('matches natural-language custom interests even when exact phrase is absent', () => {
    const prefs = createDefaultPreferences();
    prefs.customInterests = [
      {
        id: 'ci_osai',
        name: 'Open-Source AI Models',
        description: 'open-source AI models and local neural weights',
        preference: 95,
        strictExclude: false,
        createdAt: Date.now(),
      },
    ];
    const customVecs = buildCustomInterestVectors(prefs.customInterests);

    // Exact phrase "open-source AI models" does NOT appear here!
    const post = makePost(
      '1',
      'Just quantized DeepSeek-R1 and Qwen-32B to GGUF Q4_K_M using llama.cpp and got 52 tok/s on local VRAM.'
    );
    const analysis = analyzePostLocally({
      post,
      prefs,
      customInterestVecs: customVecs,
      clusters: [],
      recentHashCounts: new Map(),
      authorRecentRagebaitCount: 0,
    });

    const matchedCustom = analysis.topics.find((t) => t.topicId === 'ci_osai');
    expect(matchedCustom).toBeDefined();
    expect(matchedCustom!.confidence).toBeGreaterThan(0.28);
  });

  it('discovers emerging topic clusters dynamically with c-TF-IDF labels', () => {
    const createdAt = Date.now() - 1_800_000;
    const posts = [
      makePost('c1', 'Artemis lunar lander telemetry check passed orbit burn #artemis', { createdAt }),
      makePost('c2', 'Artemis lunar lander solar array deployed smoothly after orbit burn', { createdAt: createdAt - 1000 }),
      makePost('c3', 'Live stream from Artemis lunar lander orbit trajectory confirmed', { createdAt: createdAt - 2000 }),
      makePost('c4', 'Fresh sourdough recipe with 78% hydration and rye starter', { createdAt: createdAt - 3000 }),
    ];
    const vecs = new Map(posts.map((p) => [p.id, encodeLocalSemanticVector(p.text)]));
    const clusters = discoverEmergingClusters({ posts, vectorsByPostId: vecs, minClusterSize: 3 });

    expect(clusters.length).toBeGreaterThanOrEqual(1);
    expect(clusters[0]!.postCount).toBe(3);
    expect(clusters[0]!.keywords.some((k) => ['artemis', 'lunar', 'lander', 'orbit'].includes(k))).toBe(true);
  });

  it('detects ragebait & engagement farming while sparing satire and constructive criticism', () => {
    const prefs = createDefaultPreferences();
    prefs.ragebait.globalSensitivity = 75;
    for (const k of Object.keys(prefs.ragebait.categories) as Array<keyof typeof prefs.ragebait.categories>) {
      prefs.ragebait.categories[k].sensitivity = 75;
    }

    const baitPost = makePost(
      'rb1',
      'Unpopular opinion: nobody is ready for this conversation!! Drop your favorite below WRONG ANSWERS ONLY! Retweet if you agree, like if you disagree!!',
      { metrics: { views: 20000, likes: 40, reposts: 3, replies: 190, bookmarks: 1, quotes: 35 } }
    );
    const rbAnalysis = analyzePostLocally({
      post: baitPost,
      prefs,
      customInterestVecs: [],
      clusters: [],
      recentHashCounts: new Map(),
      authorRecentRagebaitCount: 1,
    });
    expect(rbAnalysis.ragebait.triggeredCategories.length).toBeGreaterThan(0);
    expect(rbAnalysis.ragebait.overallScore).toBeGreaterThan(0.42);

    const critiquePost = makePost(
      'crit1',
      'I respectfully disagree with the new benchmark methodology. However, the latency trade-off in practice is worth noting based on the published dataset and source citations.'
    );
    const critAnalysis = analyzePostLocally({
      post: critiquePost,
      prefs,
      customInterestVecs: [],
      clusters: [],
      recentHashCounts: new Map(),
      authorRecentRagebaitCount: 0,
    });
    expect(critAnalysis.ragebait.benignContextScore).toBeGreaterThan(0.15);
    expect(critAnalysis.ragebait.triggeredCategories.length).toBe(0);

    const satirePost = makePost(
      'sat1',
      'POV: my cat watching me deploy to production on Friday afternoon lmao 😂 satire jk'
    );
    const satAnalysis = analyzePostLocally({
      post: satirePost,
      prefs,
      customInterestVecs: [],
      clusters: [],
      recentHashCounts: new Map(),
      authorRecentRagebaitCount: 0,
    });
    expect(satAnalysis.ragebait.triggeredCategories.length).toBe(0);
  });
});

it('does not reclassify explicitly friendly mutual banter as provocation', () => {
  const prefs = createDefaultPreferences();
  prefs.ragebait.globalSensitivity = 100;
  prefs.ragebait.preserveSatireAndCriticism = true;
  for (const rule of Object.values(prefs.ragebait.categories)) {
    rule.sensitivity = 100;
    rule.action = 'collapse';
  }
  const examine = (text: string, isMutual: boolean) => analyzePostLocally({
    post: makePost('banter', text, { kind: 'reply', isMutual }),
    prefs, customInterestVecs: [], clusters: [], recentHashCounts: new Map(),
    authorRecentRagebaitCount: 0,
  }).ragebait;

  const jab = "Love you bestie. You're an idiot, stay mad!";
  expect(examine(jab, true).triggeredCategories).toHaveLength(0);
  expect(examine(jab, false).triggeredCategories).toContain('personal_attacks');
  expect(examine("Love you bestie, but anyone who disagrees is stupid. Stay mad, repost if you agree!", true)
    .triggeredCategories).toContain('potential_ragebait');
  expect(examine("Love you bestie. Comment YES and I'll DM you!", true)
    .triggeredCategories).toContain('spam_engagement_prompts');
  prefs.ragebait.preserveSatireAndCriticism = false;
  expect(examine(jab, true).triggeredCategories).toContain('potential_ragebait');
});
