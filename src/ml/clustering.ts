import type { EmergingTopicCluster, PostCandidate } from '../types/domain';
import { cosineSimilarity, l2Normalize, normalizeTextForSemantics } from './local-encoder';
import { BUILTIN_TOPICS } from './topics-taxonomy';

const BUILTIN_WORD_SET = new Set(
  BUILTIN_TOPICS.flatMap((t) => [...t.keywords, t.label.toLowerCase()])
);

/**
 * Online streaming spherical clustering + c-TF-IDF cluster naming.
 * Automatically discovers emerging topics, events, and internet slang clusters from collected posts.
 */
export function discoverEmergingClusters(params: {
  posts: PostCandidate[];
  vectorsByPostId: Map<string, number[]>;
  existingClusters?: EmergingTopicCluster[];
  similarityThreshold?: number;
  minClusterSize?: number;
}): EmergingTopicCluster[] {
  const {
    posts,
    vectorsByPostId,
    similarityThreshold = 0.44,
    minClusterSize = 3,
  } = params;

  interface TempCluster {
    id: string;
    sumVec: number[];
    centroid: number[];
    postIds: string[];
    timestamps: number[];
    termCounts: Map<string, number>;
  }

  const clusters: TempCluster[] = [];
  const docFreq = new Map<string, number>();
  const postTerms = new Map<string, string[]>();

  // 1. Tokenize posts and compute global document frequencies for c-TF-IDF
  for (const post of posts) {
    if (!vectorsByPostId.has(post.id)) continue;
    const { tokens } = normalizeTextForSemantics(post.text);
    const unique = Array.from(new Set([...tokens, ...post.hashtags]));
    postTerms.set(post.id, unique);
    for (const tok of unique) {
      if (tok.length < 3 || /^\d+$/.test(tok)) continue;
      docFreq.set(tok, (docFreq.get(tok) || 0) + 1);
    }
  }

  // 2. Single-pass online leader-follower spherical clustering (O(N * K))
  const orderedPosts = [...posts].sort((a, b) => b.createdAt - a.createdAt).slice(0, 800);
  for (const post of orderedPosts) {
    const vec = vectorsByPostId.get(post.id);
    if (!vec || !vec.length) continue;

    let bestIdx = -1;
    let bestSim = similarityThreshold;

    for (let i = 0; i < clusters.length; i++) {
      const sim = cosineSimilarity(vec, clusters[i]!.centroid);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }

    const terms = postTerms.get(post.id) || [];
    if (bestIdx >= 0) {
      const target = clusters[bestIdx]!;
      target.postIds.push(post.id);
      target.timestamps.push(post.createdAt);
      for (let d = 0; d < target.sumVec.length; d++) {
        target.sumVec[d]! += vec[d]!;
      }
      target.centroid = l2Normalize(target.sumVec);
      for (const tok of terms) {
        target.termCounts.set(tok, (target.termCounts.get(tok) || 0) + 1);
      }
    } else if (clusters.length < 48) {
      const tc = new Map<string, number>();
      for (const tok of terms) tc.set(tok, 1);
      clusters.push({
        id: `cluster_${post.id.slice(-8)}`,
        sumVec: [...vec],
        centroid: [...vec],
        postIds: [post.id],
        timestamps: [post.createdAt],
        termCounts: tc,
      });
    }
  }

  const totalDocs = Math.max(1, orderedPosts.length);
  const now = Date.now();
  const emerging: EmergingTopicCluster[] = [];

  for (const c of clusters) {
    if (c.postIds.length < minClusterSize) continue;

    // Score terms via c-TF-IDF to extract meaningful emerging labels
    const scoredTerms: Array<{ term: string; score: number }> = [];
    for (const [term, count] of c.termCounts.entries()) {
      if (count < 2 || term.length < 3 || /^\d+$/.test(term)) continue;
      const df = docFreq.get(term) || 1;
      const idf = Math.log(1 + totalDocs / df);
      const noveltyBoost = BUILTIN_WORD_SET.has(term) ? 0.85 : 1.25;
      scoredTerms.push({ term, score: count * idf * noveltyBoost });
    }
    scoredTerms.sort((a, b) => b.score - a.score);
    const keywords = scoredTerms.slice(0, 5).map((s) => s.term);
    if (!keywords.length) continue;

    const labelWords = keywords.slice(0, 2).map((w) => w.charAt(0).toUpperCase() + w.slice(1));
    const recentCount = c.timestamps.filter((t) => now - t < 6 * 3600_000).length;
    const recentMomentum = Number((recentCount / c.postIds.length).toFixed(2));

    const slug = keywords.slice(0, 2).join('_').replace(/[^a-z0-9_]/g, '');
    emerging.push({
      id: `emerging_${slug || c.id}`,
      label: labelWords.join(' · '),
      keywords,
      centroid: c.centroid,
      postCount: c.postIds.length,
      recentMomentum,
      samplePostIds: c.postIds.slice(0, 8),
      updatedAt: now,
    });
  }

  return emerging
    .sort((a, b) => b.postCount * (1 + b.recentMomentum) - a.postCount * (1 + a.recentMomentum))
    .slice(0, 14);
}
