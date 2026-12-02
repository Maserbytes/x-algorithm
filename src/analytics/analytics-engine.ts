import type {
  AnalyticsSummary,
  FilteredPostRecord,
  GeoMetadata,
  GeoProvenance,
  LearnedInterestItem,
  PostCandidate,
  PostFormat,
  RagebaitCategory,
  RankedPost,
  SemanticAnalysis,
} from '../types/domain';
import { RAGEBAIT_CATEGORIES } from '../presets/defaults';

export function buildAnalyticsSummary(params: {
  posts: PostCandidate[];
  analyses: Map<string, SemanticAnalysis>;
  geoMap: Map<string, GeoMetadata>;
  ranked: RankedPost[];
  filtered: FilteredPostRecord[];
  learnedInterests: LearnedInterestItem[];
}): AnalyticsSummary {
  const { posts, analyses, geoMap, ranked, filtered, learnedInterests } = params;

  const reasonCounts = new Map<string, { count: number; category: string }>();
  for (const f of filtered) {
    for (const r of f.reasons) {
      const cur = reasonCounts.get(r) || { count: 0, category: f.category };
      cur.count++;
      reasonCounts.set(r, cur);
    }
  }

  const topicCounts = new Map<string, { label: string; count: number }>();
  for (const item of ranked) {
    const t = item.analysis.topics[0];
    if (!t) continue;
    const cur = topicCounts.get(t.topicId) || { label: t.label, count: 0 };
    cur.count++;
    topicCounts.set(t.topicId, cur);
  }

  const geoCounts = new Map<
    string,
    { label: string; count: number; provenanceCounts: Record<GeoProvenance, number> }
  >();
  let unknownGeoCount = 0;

  for (const item of ranked) {
    const g = item.geo;
    if (!g || !g.code || g.provenance === 'unknown') {
      unknownGeoCount++;
      continue;
    }
    const existing = geoCounts.get(g.code) || {
      label: g.label || g.code,
      count: 0,
      provenanceCounts: { platform_inferred: 0, profile_self_reported: 0, unknown: 0 },
    };
    existing.count++;
    existing.provenanceCounts[g.provenance]++;
    geoCounts.set(g.code, existing);
  }

  const mutualDistribution = { mutuals: 0, followingOnly: 0, unfamiliar: 0, unknown: 0 };
  const accountAgg = new Map<string, { name: string; count: number; scoreSum: number; isMutual: boolean }>();
  const formatCounts = new Map<PostFormat, number>();
  let discoveryCount = 0;

  for (const item of ranked) {
    const p = item.post;
    if (p.isMutual === true) mutualDistribution.mutuals++;
    else if (p.isFollowing === true) mutualDistribution.followingOnly++;
    else if (p.isFollowing === false) mutualDistribution.unfamiliar++;
    else mutualDistribution.unknown++;

    if (item.isDiscoveryPick || (p.isFollowing !== true && p.isMutual !== true)) {
      if (item.isDiscoveryPick) discoveryCount++;
    }

    const acc = accountAgg.get(p.authorHandle) || {
      name: p.authorName,
      count: 0,
      scoreSum: 0,
      isMutual: p.isMutual === true,
    };
    acc.count++;
    acc.scoreSum += item.score;
    accountAgg.set(p.authorHandle, acc);

    for (const fmt of p.formats) {
      formatCounts.set(fmt, (formatCounts.get(fmt) || 0) + 1);
    }
  }

  // Ragebait totals across entire analyzed candidate pool
  let detectedCount = 0;
  let collapsedCount = 0;
  let hiddenCount = 0;
  let demotedCount = 0;
  const rbCategoryCounts = new Map<RagebaitCategory, number>();
  for (const cat of RAGEBAIT_CATEGORIES) rbCategoryCounts.set(cat.id, 0);

  for (const p of posts) {
    const a = analyses.get(p.id);
    if (!a) continue;
    if (a.ragebait.triggeredCategories.length > 0) {
      detectedCount++;
      if (a.ragebait.recommendedAction === 'collapse') collapsedCount++;
      else if (a.ragebait.recommendedAction === 'hide') hiddenCount++;
      else if (a.ragebait.recommendedAction === 'demote') demotedCount++;
      for (const tc of a.ragebait.triggeredCategories) {
        rbCategoryCounts.set(tc, (rbCategoryCounts.get(tc) || 0) + 1);
      }
    }
  }

  // Before (Raw Collected Pool) vs After (Personalized Ranked Feed)
  const rawTotal = Math.max(1, posts.length);
  const rawMutuals = posts.filter((p) => p.isMutual === true).length;
  const rawRagebait = posts.filter((p) => (analyses.get(p.id)?.ragebait.triggeredCategories.length || 0) > 0).length;
  const rawKnownGeo = posts.filter((p) => {
    const g = geoMap.get(p.authorId) || geoMap.get(`@${p.authorHandle.toLowerCase()}`);
    return Boolean(g && g.code && g.provenance !== 'unknown');
  }).length;
  const rawOriginal = posts.filter((p) => p.kind === 'post' || p.isThread).length;

  const rawTopicMap = new Map<string, number>();
  for (const p of posts) {
    const label = analyses.get(p.id)?.primaryTopicLabel;
    if (label) rawTopicMap.set(label, (rawTopicMap.get(label) || 0) + 1);
  }

  const persTotal = Math.max(1, ranked.length);
  const persMutuals = ranked.filter((r) => r.post.isMutual === true).length;
  const persRagebait = ranked.filter((r) => r.analysis.ragebait.triggeredCategories.length > 0).length;
  const persKnownGeo = ranked.filter((r) => Boolean(r.geo?.code && r.geo.provenance !== 'unknown')).length;
  const persOriginal = ranked.filter((r) => r.post.kind === 'post' || r.post.isThread).length;

  const knownGeoTotal = Math.max(1, ranked.length - unknownGeoCount);

  return {
    generatedAt: Date.now(),
    totalAnalyzed: posts.filter((p) => analyses.has(p.id)).length,
    totalRecommended: ranked.length,
    totalFiltered: filtered.length,
    filteringReasons: Array.from(reasonCounts.entries())
      .map(([reason, v]) => ({ reason, count: v.count, category: v.category }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    topicDistribution: Array.from(topicCounts.entries())
      .map(([topicId, v]) => ({
        topicId,
        label: v.label,
        count: v.count,
        share: Number(((v.count / persTotal) * 100).toFixed(1)),
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 12),
    geographicDistribution: Array.from(geoCounts.entries())
      .map(([code, v]) => ({
        code,
        label: v.label,
        count: v.count,
        share: Number(((v.count / knownGeoTotal) * 100).toFixed(1)),
        provenanceCounts: v.provenanceCounts,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20),
    unknownGeoCount,
    mutualDistribution,
    ragebaitSummary: {
      detectedCount,
      collapsedCount,
      hiddenCount,
      demotedCount,
      byCategory: Array.from(rbCategoryCounts.entries())
        .map(([category, count]) => ({ category, count }))
        .filter((x) => x.count > 0)
        .sort((a, b) => b.count - a.count),
    },
    topRecommendedAccounts: Array.from(accountAgg.entries())
      .map(([handle, v]) => ({
        handle,
        name: v.name,
        count: v.count,
        avgScore: Number((v.scoreSum / v.count).toFixed(1)),
        isMutual: v.isMutual,
      }))
      .sort((a, b) => b.count - a.count || b.avgScore - a.avgScore)
      .slice(0, 12),
    formatDistribution: Array.from(formatCounts.entries())
      .map(([format, count]) => ({
        format,
        count,
        share: Number(((count / persTotal) * 100).toFixed(1)),
      }))
      .sort((a, b) => b.count - a.count),
    discoveryRate: ranked.length ? Number(((discoveryCount / ranked.length) * 100).toFixed(1)) : 0,
    learnedInterests: learnedInterests.slice(0, 20),
    beforeAfterComparison: {
      rawPool: {
        total: posts.length,
        mutualShare: Number(((rawMutuals / rawTotal) * 100).toFixed(1)),
        ragebaitShare: Number(((rawRagebait / rawTotal) * 100).toFixed(1)),
        knownGeoShare: Number(((rawKnownGeo / rawTotal) * 100).toFixed(1)),
        originalShare: Number(((rawOriginal / rawTotal) * 100).toFixed(1)),
        topTopics: Array.from(rawTopicMap.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([label, c]) => ({ label, share: Number(((c / rawTotal) * 100).toFixed(1)) })),
      },
      personalizedFeed: {
        total: ranked.length,
        mutualShare: Number(((persMutuals / persTotal) * 100).toFixed(1)),
        ragebaitShare: Number(((persRagebait / persTotal) * 100).toFixed(1)),
        knownGeoShare: Number(((persKnownGeo / persTotal) * 100).toFixed(1)),
        originalShare: Number(((persOriginal / persTotal) * 100).toFixed(1)),
        topTopics: Array.from(topicCounts.values())
          .sort((a, b) => b.count - a.count)
          .slice(0, 5)
          .map((v) => ({ label: v.label, share: Number(((v.count / persTotal) * 100).toFixed(1)) })),
      },
    },
  };
}
