import { describe, expect, it } from 'vitest';
import { createDefaultPreferences } from '../src/presets/defaults';
import { analyzePostLocally, buildCustomInterestVectors } from '../src/ml/semantic-engine';
import { rankCandidatePool } from '../src/ranking/ranker';
import type { PostCandidate, SemanticAnalysis } from '../src/types/domain';

describe('Local Engine Throughput Benchmark', () => {
  it('encodes, classifies, filters, and ranks 500 posts well within local budget', () => {
    const prefs = createDefaultPreferences();
    prefs.customInterests = [
      {
        id: 'bench_ai',
        name: 'Open-Source AI',
        description: 'open weights llama deepseek gguf quantization local inference',
        preference: 90,
        strictExclude: false,
        createdAt: Date.now(),
      },
    ];
    const customVecs = buildCustomInterestVectors(prefs.customInterests);

    const sampleTexts = [
      'Quantized DeepSeek-R1 GGUF running smoothly at 60 tok/s on consumer hardware.',
      'Just shipped a zero-dependency TypeScript parser with 10x lower memory usage.',
      'Unpopular opinion: nobody is ready for this conversation! Wake up!!',
      'Watch this stunning sunset timelapse from Kyoto #photography',
      'New clinical sleep study shows consistent circadian timing improves recovery.',
    ];

    const posts: PostCandidate[] = Array.from({ length: 500 }, (_, i) => ({
      id: String(10000 + i),
      canonicalId: String(10000 + i),
      authorId: `u_${i % 45}`,
      authorHandle: `author_${i % 45}`,
      authorName: `Author ${i % 45}`,
      authorAvatar: '',
      authorVerified: i % 3 === 0,
      authorBlueVerified: i % 3 === 0,
      isFollowing: i % 4 === 0,
      isFollowedBy: i % 5 === 0,
      isMutual: i % 10 === 0,
      createdAt: Date.now() - i * 120_000,
      collectedAt: Date.now(),
      lastSeenAt: Date.now(),
      sources: ['for_you'],
      kind: 'post',
      isThread: false,
      inReplyToId: null,
      inReplyToHandle: null,
      repostedByHandle: null,
      repostedByName: null,
      text: sampleTexts[i % sampleTexts.length]!,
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
      metrics: { views: 2500 + i, likes: 30 + (i % 90), reposts: 4, replies: i % 15, bookmarks: 6, quotes: 1 },
      viewerState: { liked: false, reposted: false, bookmarked: false },
      textHash: `h_${i % 120}`,
    }));

    const t0 = performance.now();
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
    const tAnalyze = performance.now() - t0;

    const t1 = performance.now();
    const ranked = rankCandidatePool({
      posts,
      analyses,
      geoMap: new Map(),
      prefs,
      learnedInterests: [],
      feedbackEvents: [],
    });
    const tRank = performance.now() - t1;

    console.info(
      `[BENCHMARK] 500 posts: analyze=${tAnalyze.toFixed(1)}ms (${(tAnalyze / 500).toFixed(3)}ms/post), rank=${tRank.toFixed(1)}ms`
    );

    expect(ranked.analyzedCount).toBe(500);
    expect(tAnalyze).toBeLessThan(3000);
    expect(tRank).toBeLessThan(1000);
  });
});
