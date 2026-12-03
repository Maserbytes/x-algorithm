import type {
  CustomInterest,
  EmergingTopicCluster,
  PostCandidate,
  SemanticAnalysis,
  TopicScore,
  UserPreferences,
} from '../types/domain';
import {
  cosineSimilarity,
  encodeLocalSemanticVector,
  getBuiltinTopicVector,
  normalizeTextForSemantics,
} from './local-encoder';
import { BUILTIN_TOPICS } from './topics-taxonomy';
import { assessRagebait, detectSpecialFlags, type FeedbackPrototypes } from './ragebait-detector';

export interface CustomInterestVector {
  interest: CustomInterest;
  vector: number[];
}

export function buildCustomInterestVectors(
  customInterests: CustomInterest[],
  customEmbeddingMap?: Map<string, number[]>
): CustomInterestVector[] {
  return customInterests.map((interest) => ({
    interest,
    vector:
      customEmbeddingMap?.get(interest.id) ||
      encodeLocalSemanticVector(`${interest.name} ${interest.description}`),
  }));
}

export function analyzePostLocally(params: {
  post: PostCandidate;
  prefs: UserPreferences;
  customInterestVecs: CustomInterestVector[];
  clusters: EmergingTopicCluster[];
  recentHashCounts: Map<string, number>;
  authorRecentRagebaitCount: number;
  feedbackPrototypes?: FeedbackPrototypes;
  neuralVector?: number[] | null;
  modelId?: string;
}): SemanticAnalysis {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const {
    post,
    prefs,
    customInterestVecs,
    clusters,
    recentHashCounts,
    authorRecentRagebaitCount,
    feedbackPrototypes,
    neuralVector,
    modelId = 'local-semantic-v1',
  } = params;

  const fullText = [post.text, post.quotedPost?.text || '', post.card?.title || '']
    .filter(Boolean)
    .join(' ');
  const localVec = encodeLocalSemanticVector(fullText);
  const { tokens, expandedTokens } = normalizeTextForSemantics(fullText);
  const tokenSet = new Set(expandedTokens);

  const topicScores: TopicScore[] = [];

  // 1. Score built-in semantic topics (vector cosine + keyword bonus)
  for (const def of BUILTIN_TOPICS) {
    const anchorVec = getBuiltinTopicVector(def.id);
    if (!anchorVec) continue;
    const sim = cosineSimilarity(localVec, anchorVec);
    let kwHits = 0;
    for (const kw of def.keywords) {
      if (kw.includes(' ')) {
        if (fullText.toLowerCase().includes(kw)) kwHits++;
      } else if (tokenSet.has(kw)) {
        kwHits++;
      }
    }
    const kwBoost = Math.min(0.28, kwHits * 0.085);
    const confidence = Math.max(0, Math.min(1, sim * 1.15 + kwBoost));
    if (confidence >= 0.22) {
      topicScores.push({
        topicId: def.id,
        label: def.label,
        confidence: Number(confidence.toFixed(3)),
      });
    }
  }

  // 2. Score user-defined natural-language custom interests
  for (const ci of customInterestVecs) {
    const sim = cosineSimilarity(localVec, ci.vector);
    const descWords = normalizeTextForSemantics(`${ci.interest.name} ${ci.interest.description}`).expandedTokens;
    const uniqueDesc = Array.from(new Set(descWords));
    let overlap = 0;
    for (const w of uniqueDesc) {
      if (tokenSet.has(w)) overlap++;
    }
    const overlapBoost = uniqueDesc.length ? Math.min(0.25, (overlap / Math.min(6, uniqueDesc.length)) * 0.28) : 0;
    const confidence = Math.max(0, Math.min(1, sim * 1.2 + overlapBoost));
    if (confidence >= 0.23) {
      topicScores.push({
        topicId: ci.interest.id,
        label: ci.interest.name,
        confidence: Number(confidence.toFixed(3)),
        isCustom: true,
      });
    }
  }

  // 3. Match discovered emerging topic clusters
  let bestClusterId: string | null = null;
  let bestClusterLabel: string | null = null;
  let bestClusterSim = 0.42;
  const activeVec = neuralVector && neuralVector.length ? neuralVector : localVec;
  for (const cluster of clusters) {
    if (cluster.centroid.length !== activeVec.length) continue;
    const sim = cosineSimilarity(activeVec, cluster.centroid);
    if (sim > bestClusterSim) {
      bestClusterSim = sim;
      bestClusterId = cluster.id;
      bestClusterLabel = cluster.label;
    }
    if (sim >= 0.36) {
      topicScores.push({
        topicId: cluster.id,
        label: cluster.label,
        confidence: Number(Math.min(1, sim * 1.1).toFixed(3)),
        isEmerging: true,
      });
    }
  }

  topicScores.sort((a, b) => b.confidence - a.confidence);
  const customOrEmerging = topicScores.filter((t) => t.isCustom || t.isEmerging);
  const seenIds = new Set<string>();
  const topTopics: TopicScore[] = [];
  for (const t of [...topicScores.slice(0, 5), ...customOrEmerging]) {
    if (seenIds.has(t.topicId)) continue;
    seenIds.add(t.topicId);
    topTopics.push(t);
  }
  topTopics.sort((a, b) => b.confidence - a.confidence);
  const primary = topTopics[0] || {
    topicId: 'general_discourse',
    label: 'General Discussion',
    confidence: 0.2,
  };

  // 4. Special content & ragebait classification
  const recentCount = recentHashCounts.get(post.textHash) || 1;
  const specialFlags = detectSpecialFlags(post, recentHashCounts);
  const ragebait = assessRagebait({
    post,
    postLocalVector: fullText === post.text ? localVec : encodeLocalSemanticVector(post.text),
    recentHashCount: recentCount,
    authorRecentRagebaitCount,
    settings: prefs.ragebait,
    feedbackPrototypes,
  });

  // 5. Representative terms for adaptive learner
  const termCounts = new Map<string, number>();
  for (const t of [...tokens, ...post.hashtags]) {
    if (t.length < 3 || /^\d+$/.test(t)) continue;
    termCounts.set(t, (termCounts.get(t) || 0) + 1);
  }
  const extractedTerms = Array.from(termCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([t]) => t);

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    postId: post.id,
    modelId: neuralVector ? modelId : 'local-semantic-v1',
    analyzedAt: Date.now(),
    embeddingDim: activeVec.length,
    topics: topTopics.length ? topTopics : [primary],
    primaryTopicId: primary.topicId,
    primaryTopicLabel: primary.label,
    clusterId: bestClusterId,
    clusterLabel: bestClusterLabel,
    extractedTerms,
    ragebait,
    specialFlags,
    inferenceMs: Number(Math.max(0.05, t1 - t0).toFixed(2)),
  };
}
