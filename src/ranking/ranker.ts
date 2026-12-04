import { geoForPost, isCountryExcluded, normalizeCountryCode, relatedLocationAuthors } from '../geo/countries';
import type {
  FilteredPostRecord,
  GeoMetadata,
  LearnedInterestItem,
  PostCandidate,
  RankedPost,
  SemanticAnalysis,
  SignalContribution,
  UserPreferences,
} from '../types/domain';
import { evaluateFilters } from '../filters/filter-engine';
import { potionDefinition, potionEnabled, potionInterests } from '../ml/potion-relevance';
import { cosineSimilarity, encodeLocalSemanticVector } from '../ml/local-encoder';
import type { FeedbackEvent } from '../storage/db';

export interface RankingOutput {
  ranked: RankedPost[];
  filtered: FilteredPostRecord[];
  analyzedCount: number;
}

const HOUR = 3600_000;

/** Maps a 0..100 preference slider centered at 50 into [-1, +1] signed multiplier */
function sliderToSigned(val: number): number {
  return (Math.max(0, Math.min(100, val)) - 50) / 50;
}

/** Maps a 0..100 weight slider into [0, 2] positive importance factor */
function weightToScale(val: number): number {
  return Math.max(0, Math.min(100, val)) / 50;
}

function computeCountrySignal(
  geo: GeoMetadata | null,
  prefs: UserPreferences
): { normalized: number; detail: string } {
  if (!geo || !geo.code) {
    if (prefs.country.unknownPolicy === 'slight_boost') {
      return { normalized: 0.65, detail: 'Unknown location (slight boost policy)' };
    }
    if (prefs.country.unknownPolicy === 'slight_demote') {
      return { normalized: 0.3, detail: 'Unknown location (slight demote policy)' };
    }
    return { normalized: 0.5, detail: 'Unknown location (neutral)' };
  }

  const code = normalizeCountryCode(geo.code) || geo.code;
  let pref = prefs.country.preferences[code];
  if (typeof pref !== 'number') {
    const grp = prefs.country.groups.find((g) => g.codes.some((c) => normalizeCountryCode(c) === code));
    if (grp) pref = grp.preference;
    else if (isCountryExcluded(prefs.country, code)) pref = 0;
    else if (prefs.country.prioritizedCodes.some((c) => normalizeCountryCode(c) === code)) pref = 85;
    else if (prefs.country.reducedCodes.some((c) => normalizeCountryCode(c) === code)) pref = 20;
    else pref = 50;
  }

  const provTag = geo.provenance === 'platform_inferred' ? 'Account Based In' : 'Profile self-reported';
  const weightMultiplier = geo.provenance === 'platform_inferred' ? 1.0 : 0.78;
  const normalized = 0.5 + ((pref - 50) / 100) * weightMultiplier;
  return {
    normalized: Math.max(0, Math.min(1, normalized)),
    detail: `${geo.label || code} (${provTag}, pref ${pref}/100)`,
  };
}

export function rankCandidatePool(params: {
  posts: PostCandidate[];
  analyses: Map<string, SemanticAnalysis>;
  geoMap: Map<string, GeoMetadata>;
  prefs: UserPreferences;
  learnedInterests: LearnedInterestItem[];
  feedbackEvents: FeedbackEvent[];
  now?: number;
}): RankingOutput {
  const { posts, analyses, geoMap, prefs, learnedInterests, feedbackEvents, now = Date.now() } = params;

  const learnedMap = new Map(learnedInterests.map((l) => [l.key, l]));
  const moreLikeVecs = feedbackEvents
    .filter((f) => f.type === 'more_like_this' && f.vector?.length)
    .slice(0, 30)
    .map((f) => f.vector!);
  const lessLikeVecs = feedbackEvents
    .filter((f) => f.type === 'less_like_this' && f.vector?.length)
    .slice(0, 30)
    .map((f) => f.vector!);

  const filtered: FilteredPostRecord[] = [];
  const scored: RankedPost[] = [];
  const textHashFreq = new Map<string, number>();

  for (const p of posts) {
    textHashFreq.set(p.textHash, (textHashFreq.get(p.textHash) || 0) + 1);
  }

  const positivePotionInterests = potionEnabled(prefs) ? potionInterests(prefs) : [];
  for (const post of posts) {
    const analysis = analyses.get(post.id);
    if (!analysis) continue;

    const geo = geoForPost(geoMap, post.authorId, post.authorHandle);
    const related = relatedLocationAuthors(post).map(({ id, handle }) => ({ handle, geo: geoForPost(geoMap, id, handle) }));
    const filterEval = evaluateFilters({ post, analysis, geo, prefs, related });
    if (!filterEval.passed) {
      filtered.push({
        postId: post.id,
        authorHandle: post.authorHandle,
        reasons: filterEval.reasons,
        category: filterEval.primaryCategory || 'format',
        ...(filterEval.primaryCategory === 'country' ? { blockedStage: 'ranked_preview' as const } : {}),
        sources: post.sources,
        timestamp: now,
      });
      continue;
    }

    const w = prefs.rankingWeights;
    const contributions: SignalContribution[] = [];

    // 1. Topic & Custom Interest Relevance (explicit 0..100 slider)
    let topicSigned = 0;
    let matchedTopicDetail = 'Neutral topic match';
    let bestTopicMag = 0;
    for (const t of analysis.topics) {
      const custom = prefs.customInterests.find((c) => c.id === t.topicId);
      const prefVal = custom ? custom.preference : prefs.topicPreferences[t.topicId] ?? 50;
      const baseSigned = sliderToSigned(prefVal);
      // Amplify explicit user topic suppression (< 35) or strong boost (> 75) proportionally
      const salienceBoost = prefVal < 35 ? 1.45 : prefVal > 75 ? 1.2 : 1.0;
      const signed = baseSigned * Math.min(1, t.confidence * 1.4) * salienceBoost;
      topicSigned += signed;
      if (Math.abs(signed) > bestTopicMag) {
        bestTopicMag = Math.abs(signed);
        matchedTopicDetail = `${t.label} (${Math.round(t.confidence * 100)}% match, pref ${prefVal}/100)`;
      }
    }
    let potionBoost = 0;
    for (const score of analysis.potionInterestScores ?? []) {
      const interest = positivePotionInterests.find((item) => item.id === score.id);
      if (!interest || potionDefinition(interest) !== score.definition) continue;
      const exact = analysis.topics.find((topic) => topic.topicId === interest.id)?.confidence ?? 0;
      const boost = Math.min(1, score.relevance) * (1 - Math.min(1, exact * 1.4)) *
        sliderToSigned(interest.preference) * 0.18;
      if (boost > potionBoost) {
        potionBoost = boost;
        if (boost > bestTopicMag) matchedTopicDetail = `${interest.name} (semantic relevance)`;
      }
    }
    topicSigned += potionBoost;
    const topicNorm = Math.max(0, Math.min(1, 0.5 + topicSigned * 0.55));
    const topicDelta = (topicNorm - 0.5) * 60 * weightToScale(w.topicRelevance);
    contributions.push({
      key: 'topic',
      label: 'Topic Relevance',
      raw: topicNorm,
      weight: w.topicRelevance,
      delta: Number(topicDelta.toFixed(1)),
      detail: matchedTopicDetail,
    });

    // 2. Relationship & Account Overrides
    const handle = post.authorHandle.toLowerCase();
    const override = prefs.accountOverrides[handle];
    let relScore = 0.5;
    let relDetail = 'Unknown relationship';
    let relWeight = w.unfamiliarAccounts;

    if (post.isMutual === true) {
      relScore = 0.92;
      relWeight = w.mutualPriority;
      relDetail = 'Mutual connection';
    } else if (post.isFollowing === true) {
      relScore = 0.74;
      relWeight = w.followedAccounts;
      relDetail = 'Followed account';
    } else {
      const unfavSigned = sliderToSigned(w.unfamiliarAccounts);
      const discSigned = sliderToSigned(w.accountDiscovery);
      relScore = Math.max(0.08, Math.min(0.95, 0.5 + (unfavSigned * 0.25 + discSigned * 0.25)));
      relWeight = Math.round((w.unfamiliarAccounts + w.accountDiscovery) / 2);
      relDetail = 'Unfamiliar / discovery account';
    }
    let relDelta = (relScore - 0.5) * 28 * weightToScale(relWeight);
    if (override) {
      const offsetDelta = (override.weightOffset / 100) * 32;
      relDelta += offsetDelta;
      relDetail += ` · Override (${override.mode})`;
    }
    contributions.push({
      key: 'relationship',
      label: 'Relationship & Account',
      raw: relScore,
      weight: relWeight,
      delta: Number(relDelta.toFixed(1)),
      detail: relDetail,
    });

    // 3. Geographic preference
    const geoSig = computeCountrySignal(geo, prefs);
    const geoDelta = (geoSig.normalized - 0.5) * 26 * weightToScale(w.geoImportance);
    contributions.push({
      key: 'country',
      label: 'Country & Region',
      raw: geoSig.normalized,
      weight: w.geoImportance,
      delta: Number(geoDelta.toFixed(1)),
      detail: geoSig.detail,
    });

    // 4. Freshness (exponential decay)
    const ageHours = Math.max(0, (now - post.createdAt) / HOUR);
    const halfLifeHours = Math.max(3, 48 - (w.freshness / 100) * 40);
    const freshnessNorm = Math.exp((-Math.LN2 * ageHours) / halfLifeHours);
    const freshnessDelta = (freshnessNorm - 0.35) * 24 * weightToScale(w.freshness);
    contributions.push({
      key: 'freshness',
      label: 'Freshness',
      raw: freshnessNorm,
      weight: w.freshness,
      delta: Number(freshnessDelta.toFixed(1)),
      detail: ageHours < 1 ? `${Math.round(ageHours * 60)}m old` : `${ageHours.toFixed(1)}h old`,
    });

    // 5. Engagement Quality & Trending velocity
    const { likes, reposts, bookmarks, replies, quotes, views } = post.metrics;
    const qualityRatio =
      (likes + bookmarks * 2.5 + reposts * 1.4) /
      Math.max(20, views ? Math.max(100, views * 0.04) : 120);
    const ratioPenalty =
      replies > Math.max(10, likes * 0.5) ? Math.min(0.35, (replies / Math.max(1, likes) - 0.5) * 0.25) : 0;
    const engQualityNorm = Math.max(0, Math.min(1, Math.log1p(qualityRatio * 4) / Math.log(12) - ratioPenalty));
    const engDelta = (engQualityNorm - 0.35) * 18 * weightToScale(w.engagementQuality);
    contributions.push({
      key: 'engagement',
      label: 'Engagement Quality',
      raw: engQualityNorm,
      weight: w.engagementQuality,
      delta: Number(engDelta.toFixed(1)),
      detail: `${likes} likes · ${bookmarks} bookmarks · ${replies} replies`,
    });

    const velocity = (likes + reposts * 2 + quotes * 2.5 + replies) / Math.max(1, ageHours + 0.5);
    const trendNorm = Math.min(1, Math.log1p(velocity) / Math.log(350));
    const trendDelta = (trendNorm - 0.25) * 16 * weightToScale(w.trendingDiscussions);
    contributions.push({
      key: 'trending',
      label: 'Trending Momentum',
      raw: trendNorm,
      weight: w.trendingDiscussions,
      delta: Number(trendDelta.toFixed(1)),
      detail: `${Math.round(velocity)} interactions/hr`,
    });

    // 6. Original Content & Format Preferences
    const origNorm = post.kind === 'post' || post.isThread ? 0.92 : post.kind === 'quote' ? 0.65 : 0.28;
    const origDelta = (origNorm - 0.5) * 16 * weightToScale(w.originalContent);
    contributions.push({
      key: 'original',
      label: 'Originality',
      raw: origNorm,
      weight: w.originalContent,
      delta: Number(origDelta.toFixed(1)),
      detail: post.isThread ? 'Original thread' : `Post kind: ${post.kind}`,
    });

    const formatPrefs = post.formats.map((f) => {
      if (f === 'article') return prefs.formatPreferences.long_form;
      return prefs.formatPreferences[f] ?? 50;
    });
    const avgFmtPref = formatPrefs.length
      ? formatPrefs.reduce((a, b) => a + b, 0) / formatPrefs.length
      : 50;
    const fmtNorm = avgFmtPref / 100;
    const fmtDelta = (fmtNorm - 0.5) * 14 * weightToScale(w.contentFormats);
    contributions.push({
      key: 'format',
      label: 'Content Format',
      raw: fmtNorm,
      weight: w.contentFormats,
      delta: Number(fmtDelta.toFixed(1)),
      detail: `Formats: ${post.formats.join(', ')}`,
    });

    // 7. Adaptive Learned Interests (capped strictly below explicit overrides)
    let learnedDelta = 0;
    if (prefs.learning.enabled && w.learnedInfluence > 0) {
      let learnedSum = 0;
      let matches = 0;
      for (const t of analysis.topics) {
        // Explicit preference overrides learned interest
        if (typeof prefs.topicPreferences[t.topicId] === 'number' && prefs.topicPreferences[t.topicId] !== 50) {
          continue;
        }
        const li = learnedMap.get(`topic:${t.topicId}`);
        if (li) {
          learnedSum += ((li.pinnedOverride ?? li.score) / 100) * t.confidence;
          matches++;
        }
      }
      for (const term of analysis.extractedTerms.slice(0, 4)) {
        const li = learnedMap.get(`term:${term}`);
        if (li) {
          learnedSum += ((li.pinnedOverride ?? li.score) / 100) * 0.35;
          matches++;
        }
      }
      if (matches > 0) {
        const strengthFactor = (prefs.learning.strength / 100) * weightToScale(w.learnedInfluence);
        learnedDelta = Math.max(-10, Math.min(12, learnedSum * 10 * strengthFactor));
      }
    }
    if (Math.abs(learnedDelta) >= 0.2) {
      contributions.push({
        key: 'learned',
        label: 'Adaptive Learning',
        raw: 0.5 + learnedDelta / 24,
        weight: w.learnedInfluence,
        delta: Number(learnedDelta.toFixed(1)),
        detail: learnedDelta > 0 ? 'Aligned with your organic interactions' : 'Demoted by past negative signals',
      });
    }

    // 8. Explicit Semantic Feedback ("Show more / less like this")
    let feedbackDelta = 0;
    if (moreLikeVecs.length || lessLikeVecs.length) {
      const postVec = encodeLocalSemanticVector(post.text);
      const posSim = moreLikeVecs.length ? Math.max(...moreLikeVecs.map((v) => cosineSimilarity(postVec, v))) : 0;
      const negSim = lessLikeVecs.length ? Math.max(...lessLikeVecs.map((v) => cosineSimilarity(postVec, v))) : 0;
      if (posSim > 0.38) feedbackDelta += (posSim - 0.35) * 28;
      if (negSim > 0.38) feedbackDelta -= (negSim - 0.35) * 30;
    }
    if (Math.abs(feedbackDelta) >= 0.2) {
      contributions.push({
        key: 'explicit_feedback',
        label: 'Explicit Feedback Similarity',
        raw: 0.5 + feedbackDelta / 30,
        weight: 100,
        delta: Number(feedbackDelta.toFixed(1)),
        detail: feedbackDelta > 0 ? 'Semantically similar to "Show more like this"' : 'Similar to "Show less like this"',
      });
    }

    // 9. Ragebait demotion & text repetition penalty
    let rageDelta = 0;
    if (prefs.ragebait.enabled && analysis.ragebait.recommendedAction === 'demote') {
      rageDelta = -(analysis.ragebait.overallScore * 24);
      contributions.push({
        key: 'ragebait',
        label: 'Ragebait Shield Demotion',
        raw: 1 - analysis.ragebait.overallScore,
        weight: prefs.ragebait.globalSensitivity,
        delta: Number(rageDelta.toFixed(1)),
        detail: analysis.ragebait.explanation,
      });
    }

    const dupCount = textHashFreq.get(post.textHash) || 1;
    const repPenalty =
      dupCount > 1 ? -Math.min(18, (dupCount - 1) * 7 * weightToScale(w.repetitionPenalty)) : 0;
    if (repPenalty < -0.5) {
      contributions.push({
        key: 'repetition',
        label: 'Repetition Penalty',
        raw: Math.max(0, 1 - dupCount * 0.25),
        weight: w.repetitionPenalty,
        delta: Number(repPenalty.toFixed(1)),
        detail: `Repeated or near-duplicate phrasing (${dupCount}x in pool)`,
      });
    }

    const rawTotal =
      50 +
      topicDelta +
      relDelta +
      geoDelta +
      freshnessDelta +
      engDelta +
      trendDelta +
      origDelta +
      fmtDelta +
      learnedDelta +
      feedbackDelta +
      rageDelta +
      repPenalty;

    const baseScore = Math.max(1, Math.min(99.9, rawTotal));
    scored.push({
      post,
      analysis,
      geo,
      score: baseScore,
      baseScore,
      diversityAdjustment: 0,
      isDiscoveryPick: false,
      collapseReason: filterEval.collapseReason,
      contributions: contributions.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)),
      explanationSummary: '',
    });
  }

  // Greedy Diversity-Aware Re-Ranker + Configurable Exploration vs Exploitation
  const remaining = [...scored].sort((a, b) => b.baseScore - a.baseScore);
  const ranked: RankedPost[] = [];
  const topicSeenCount = new Map<string, number>();
  const authorSeenCount = new Map<string, number>();

  const topicDivScale = weightToScale(prefs.rankingWeights.topicDiversity);
  const authorDivScale = weightToScale(prefs.rankingWeights.accountDiversity);
  const repScale = weightToScale(prefs.rankingWeights.repetitionPenalty);
  const exploreProb = Math.max(0, Math.min(0.45, (prefs.rankingWeights.explorationRate / 100) * 0.42));

  // Deterministic pseudo-random exploration cadence per pool snapshot
  let step = 0;
  while (remaining.length > 0) {
    step++;
    const shouldExplore =
      exploreProb > 0 &&
      remaining.length > 4 &&
      ((step * 37) % 100) / 100 < exploreProb;

    let chosenIdx = 0;
    let bestEffective = -Infinity;

    if (shouldExplore) {
      // Pick highest-novelty unfamiliar or under-represented topic candidate within top 40%
      const scanLimit = Math.min(remaining.length, Math.max(8, Math.ceil(remaining.length * 0.45)));
      let bestNovelty = -Infinity;
      for (let i = 0; i < scanLimit; i++) {
        const cand = remaining[i]!;
        const tCount = topicSeenCount.get(cand.analysis.primaryTopicId) || 0;
        const aCount = authorSeenCount.get(cand.post.authorHandle) || 0;
        const unfamiliarBonus = cand.post.isFollowing !== true && cand.post.isMutual !== true ? 12 : 0;
        const noveltyScore = cand.baseScore * 0.55 + unfamiliarBonus - tCount * 10 - aCount * 14;
        if (noveltyScore > bestNovelty) {
          bestNovelty = noveltyScore;
          chosenIdx = i;
        }
      }
      const pick = remaining.splice(chosenIdx, 1)[0]!;
      pick.isDiscoveryPick = true;
      pick.diversityAdjustment = Number((pick.baseScore * 0.1).toFixed(1));
      pick.score = Number(Math.min(99.9, pick.baseScore).toFixed(1));
      finalizeExplanation(pick);
      ranked.push(pick);
      topicSeenCount.set(pick.analysis.primaryTopicId, (topicSeenCount.get(pick.analysis.primaryTopicId) || 0) + 1);
      authorSeenCount.set(pick.post.authorHandle, (authorSeenCount.get(pick.post.authorHandle) || 0) + 1);
      continue;
    }

    const windowSize = Math.min(remaining.length, 32);
    for (let i = 0; i < windowSize; i++) {
      const cand = remaining[i]!;
      const tCount = topicSeenCount.get(cand.analysis.primaryTopicId) || 0;
      const aCount = authorSeenCount.get(cand.post.authorHandle) || 0;
      const divPenalty =
        tCount * 3.8 * topicDivScale +
        aCount * 6.5 * authorDivScale * Math.max(0.5, repScale);
      const eff = cand.baseScore - divPenalty;
      if (eff > bestEffective) {
        bestEffective = eff;
        chosenIdx = i;
      }
    }

    const winner = remaining.splice(chosenIdx, 1)[0]!;
    const adj = bestEffective - winner.baseScore;
    winner.diversityAdjustment = Number(adj.toFixed(1));
    winner.score = Number(Math.max(1, Math.min(99.9, bestEffective)).toFixed(1));
    if (adj < -0.4) {
      winner.contributions.push({
        key: 'diversity',
        label: 'Feed Diversity Balancing',
        raw: Math.max(0, 1 + adj / 20),
        weight: Math.round((prefs.rankingWeights.topicDiversity + prefs.rankingWeights.accountDiversity) / 2),
        delta: winner.diversityAdjustment,
        detail: 'Spaced out repeated author/topic streak',
      });
    }
    finalizeExplanation(winner);
    ranked.push(winner);
    topicSeenCount.set(winner.analysis.primaryTopicId, (topicSeenCount.get(winner.analysis.primaryTopicId) || 0) + 1);
    authorSeenCount.set(winner.post.authorHandle, (authorSeenCount.get(winner.post.authorHandle) || 0) + 1);
  }

  return {
    ranked,
    filtered,
    analyzedCount: scored.length + filtered.length,
  };
}

function finalizeExplanation(item: RankedPost): void {
  const topPos = item.contributions
    .filter((c) => c.delta > 0.5)
    .slice(0, 3)
    .map((c) => `${c.label} (+${c.delta})`);
  const topNeg = item.contributions
    .filter((c) => c.delta < -0.5)
    .slice(0, 2)
    .map((c) => `${c.label} (${c.delta})`);

  const parts: string[] = [];
  if (item.isDiscoveryPick) parts.push('Exploration pick');
  if (topPos.length) parts.push(`Boosted by ${topPos.join(', ')}`);
  if (topNeg.length) parts.push(`Tempered by ${topNeg.join(', ')}`);
  if (!parts.length) parts.push(`Baseline neutral ranking (${item.analysis.primaryTopicLabel})`);
  item.explanationSummary = parts.join(' · ');
}
