import type {
  AccountOverride,
  FilteredPostRecord,
  GeoMetadata,
  PostCandidate,
  SemanticAnalysis,
  SpecialContentFlags,
  UserPreferences,
} from '../types/domain';
import { RAGEBAIT_CATEGORIES } from '../presets/defaults';
import { checkLocationBlock } from '../geo/country-cache';
import { organicPromotionReason } from './promotion';

export interface FilterEvaluation {
  passed: boolean;
  collapseReason: string | null;
  reasons: string[];
  primaryCategory: FilteredPostRecord['category'] | null;
  detector?: 'ragebait' | 'ai';
}

export function needsSemanticContentCheck(prefs: UserPreferences): boolean {
  return needsTopicContentCheck(prefs) || needsRagebaitContentCheck(prefs);
}

export function needsTopicContentCheck(prefs: UserPreferences): boolean {
  const f = prefs.filters;
  return Boolean(
    prefs.strictExcludedTopics?.length ||
      f.blockedCustomCategoryIds?.length ||
      Object.values(prefs.topicPreferences ?? {}).some((v) => v === 0) ||
      prefs.customInterests?.some((c) => c.strictExclude && c.preference === 0),
  );
}

export function needsRagebaitContentCheck(prefs: UserPreferences): boolean {
  if (!prefs.ragebait?.enabled) return false;
  const categories = prefs.ragebait.categories;
  if (!categories) return true;
  const mode = prefs.ragebait.restrictionMode;
  return Object.values(categories).some((c) => c.sensitivity > 0 &&
    (c.action === 'hide' || c.action === 'collapse' ||
      ((mode === 'mild' || mode === 'full') && c.action === 'demote')));
}

export function needsSpecialContentCheck(filters: UserPreferences['filters']): boolean {
  return filters.hideSpoilers || filters.hideGiveaways || filters.hideRepetitiveMemes || filters.hideSuspectedAiSpam;
}

function blocked(category: FilteredPostRecord['category'], reason: string): FilterEvaluation {
  return { passed: false, collapseReason: null, reasons: [reason], primaryCategory: category };
}

export function locationBlock(geo: GeoMetadata | null, prefs: UserPreferences): string | null {
  return checkLocationBlock(geo, prefs.country);
}

type RelatedLocation = { handle: string; geo: GeoMetadata | null };

export function evaluateHardFilters(
  post: PostCandidate, geo: GeoMetadata | null, prefs: UserPreferences, related: RelatedLocation[] = [],
): FilterEvaluation | null {
  const handle = post.authorHandle.toLowerCase();
  if (prefs.filters.hideAdsPromotions && post.isPromoted) return blocked('spam_safety', 'Paid ad on X');
  if (prefs.accountOverrides?.[handle]?.mode === 'block' || prefs.filters.blockedHandles?.includes(handle)) {
    return blocked('account', 'Blocked account @' + handle);
  }
  const reason = locationBlock(geo, prefs);
  if (reason) return blocked('country', reason);
  for (const author of related) {
    const relatedReason = locationBlock(author.geo, prefs);
    if (relatedReason) return blocked('country', relatedReason + ' (@' + author.handle + ')');
  }
  return null;
}

export function evaluateFilters(params: {
  post: PostCandidate;
  analysis: SemanticAnalysis;
  geo: GeoMetadata | null;
  related?: RelatedLocation[];
  prefs: UserPreferences;
}): FilterEvaluation {
  return evaluateHardFilters(params.post, params.geo, params.prefs, params.related) ?? evaluateContentFilters(params);
}

export function evaluateDeterministicContentRules(
  post: PostCandidate,
  prefs: UserPreferences,
): Array<{ category: FilteredPostRecord['category']; reason: string }> {
  const override: AccountOverride | undefined = prefs.accountOverrides?.[post.authorHandle.toLowerCase()];
  if (override?.mode === 'whitelist_bypass') return [];

  const matches: Array<{ category: FilteredPostRecord['category']; reason: string }> = [];
  const lang = post.language;
  if (prefs.filters.blockedLanguages?.includes(lang)) {
    matches.push({ category: 'language', reason: `Blocked language (${lang})` });
  }
  if (
    (prefs.filters.allowedLanguages?.length ?? 0) > 0 &&
    lang !== 'und' &&
    !prefs.filters.allowedLanguages.includes(lang)
  ) {
    matches.push({ category: 'language', reason: `Language (${lang}) outside allowed list` });
  }

  const f = prefs.filters;
  const checks: Array<[enabled: boolean, fails: boolean, reason: string]> = [
    [!f.includeReposts, post.kind === 'repost', 'Reposts excluded'],
    [!f.includeQuotes, post.kind === 'quote', 'Quote posts excluded'],
    [!f.includeReplies, post.kind === 'reply' && !post.isThread, 'Replies excluded'],
    [!f.includeImages, post.formats.includes('image'), 'Image posts excluded'],
    [!f.includeVideos, post.formats.includes('video'), 'Video posts excluded'],
    [!f.includeGifs, post.formats.includes('gif'), 'GIF posts excluded'],
    [!f.includePolls, post.formats.includes('poll'), 'Polls excluded'],
    [!f.includeTextOnly, post.formats.length === 1 && post.formats[0] === 'text', 'Text-only posts excluded'],
    [!f.includeLongForm, post.isLongForm, 'Long-form posts excluded'],
    [f.verifiedFilter === 'verified_only', !post.authorVerified, 'Unverified account excluded'],
    [f.verifiedFilter === 'unverified_only', post.authorVerified, 'Verified account excluded'],
    [f.relationshipFilter === 'mutuals_only', post.isMutual !== true, 'Non-mutual account excluded'],
    [f.relationshipFilter === 'following_only', post.isFollowing !== true, 'Non-followed account excluded'],
    [f.relationshipFilter === 'unfamiliar_only', post.isFollowing === true || post.isMutual === true, 'Followed/mutual account excluded'],
  ];
  const activeChecks = checks.filter(([enabled]) => enabled);
  const failures = activeChecks.filter(([, fails]) => fails);
  if (f.logic === 'all' || (activeChecks.length > 0 && failures.length === activeChecks.length)) {
    for (const [, , reason] of failures) matches.push({ category: 'format', reason });
  }
  return matches;
}

export function evaluateContentFilters(params: {
  post: PostCandidate;
  analysis?: Pick<SemanticAnalysis, 'topics' | 'ragebait'> & Partial<Pick<SemanticAnalysis, 'specialFlags'>>;
  specialFlags?: SpecialContentFlags;
  prefs: UserPreferences;
  allowRagebait?: boolean;
  direct?: FilterEvaluation;
}): FilterEvaluation {
  const { post, analysis, prefs } = params;
  const override: AccountOverride | undefined = prefs.accountOverrides?.[post.authorHandle.toLowerCase()];
  if (override?.mode === 'whitelist_bypass') {
    return { passed: true, collapseReason: null, reasons: [], primaryCategory: null };
  }

  const reasons: string[] = [];
  let primaryCategory: FilteredPostRecord['category'] | null = null;
  let collapseReason: string | null = null;

  const mark = (cat: FilteredPostRecord['category'], reason: string) => {
    reasons.push(reason);
    if (!primaryCategory) primaryCategory = cat;
  };

  // 1 & 4. Deterministic language & structural / verification / relationship filters
  if (!params.direct) {
    for (const hit of evaluateDeterministicContentRules(post, prefs)) mark(hit.category, hit.reason);
  }

  // 2. Topic & custom category strict exclusions (0 preference or explicit strict list)
  for (const t of analysis?.topics ?? []) {
    const strict =
      prefs.strictExcludedTopics?.includes(t.topicId) ||
      prefs.filters.blockedCustomCategoryIds?.includes(t.topicId);
    const custom = prefs.customInterests?.find((c) => c.id === t.topicId);
    const isZeroStrict = (custom?.strictExclude && custom.preference === 0) || prefs.topicPreferences?.[t.topicId] === 0;
    if ((strict || (isZeroStrict && t.confidence >= 0.36)) && t.confidence >= 0.32) {
      mark('topic', `Suppressed topic: ${t.label}`);
    }
  }

  // 5. Special safety & spam flags
  const specialFlags = params.specialFlags ?? analysis?.specialFlags;
  if (prefs.filters.hideSpoilers && specialFlags?.spoiler) {
    mark('spam_safety', 'Spoiler detected');
  }
  if (prefs.filters.hideGiveaways && specialFlags?.giveaway) {
    mark('spam_safety', 'Giveaway / contest prompt');
  }
  const promotion = params.direct ? null : organicPromotionReason(post, prefs.filters);
  if (promotion) mark('spam_safety', promotion);
  if (prefs.filters.hideRepetitiveMemes && specialFlags?.repetitiveMeme) {
    mark('spam_safety', 'Repetitive meme template');
  }
  if (prefs.filters.hideSuspectedAiSpam && specialFlags?.suspectedAiSpam) {
    mark('spam_safety', 'Suspected AI-generated engagement spam');
  }

  // 6. Ragebait hide/collapse enforcement
  let detector: FilterEvaluation['detector'];
  if (!params.allowRagebait && prefs.ragebait.enabled && analysis?.ragebait.triggeredCategories.length) {
    const firstTrigger = analysis.ragebait.recommendedCategory ?? analysis.ragebait.triggeredCategories[0]!;
    const catLabel = RAGEBAIT_CATEGORIES.find((c) => c.id === firstTrigger)?.label || firstTrigger;
    if (analysis.ragebait.recommendedAction === 'hide') {
      if (!reasons.length) detector = 'ragebait';
      mark('ragebait', analysis.ragebait.explanation || catLabel);
    } else if (analysis.ragebait.recommendedAction === 'collapse' && !reasons.length) {
      detector = 'ragebait';
      collapseReason = analysis.ragebait.explanation || catLabel;
    }
  }

  return {
    passed: reasons.length === 0,
    collapseReason,
    reasons,
    primaryCategory,
    detector,
  };
}
