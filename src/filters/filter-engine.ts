import type {
  AccountOverride,
  FilteredPostRecord,
  GeoMetadata,
  PostCandidate,
  SemanticAnalysis,
  UserPreferences,
} from '../types/domain';
import { RAGEBAIT_CATEGORIES } from '../presets/defaults';
import { MACRO_REGIONS, getCountryByCode, getCountryCodesInRegion, hasLocationExclusions, isCountryExcluded } from '../geo/countries';

export interface FilterEvaluation {
  passed: boolean;
  collapseReason: string | null;
  reasons: string[];
  primaryCategory: FilteredPostRecord['category'] | null;
}

function blocked(category: FilteredPostRecord['category'], reason: string): FilterEvaluation {
  return { passed: false, collapseReason: null, reasons: [reason], primaryCategory: category };
}

export function locationBlock(geo: GeoMetadata | null, prefs: UserPreferences): string | null {
  const { country } = prefs;
  const code = geo?.code && !geo.code.startsWith('RAW:') ? geo.code : null;
  if (geo?.macroRegion && country.blockedRegions.includes(geo.macroRegion)) {
    const region = MACRO_REGIONS.find(({ id }) => id === geo.macroRegion);
    return 'Blocked region: ' + (region?.label || geo.macroRegion);
  }
  if (code && isCountryExcluded(country, code)) {
    return 'Excluded country/region (' + (geo?.label || code) + ')';
  }
  if (!code && country.unknownPolicy === 'hide') return 'Unknown location hidden by preference';

  if (!country.requireConfirmedLocation || !hasLocationExclusions(country)) return null;
  const trusted = geo && geo.locationAccurate !== false &&
    (geo.provenance === 'platform_inferred' ||
      (!country.lookupPlatformMetadata && geo.provenance === 'profile_self_reported'));
  if (trusted && code && getCountryByCode(code)) return null;
  const region = code?.startsWith('REG:') && MACRO_REGIONS.find(({ id }) => id === geo?.macroRegion);
  if (trusted && region &&
      !getCountryCodesInRegion(region.id).some((countryCode) => isCountryExcluded(country, countryCode))) {
    return null;
  }
  return 'Location could not be cleared against your country and region blocks';
}

type RelatedLocation = { handle: string; geo: GeoMetadata | null };

export function evaluateHardFilters(
  post: PostCandidate, geo: GeoMetadata | null, prefs: UserPreferences, related: RelatedLocation[] = [],
): FilterEvaluation | null {
  const handle = post.authorHandle.toLowerCase();
  if (prefs.filters.hideAdsPromotions && post.isPromoted) return blocked('spam_safety', 'Paid ad on X');
  if (prefs.accountOverrides[handle]?.mode === 'block' || prefs.filters.blockedHandles.includes(handle)) {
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

export function evaluateContentFilters(params: {
  post: PostCandidate;
  analysis: SemanticAnalysis;
  prefs: UserPreferences;
}): FilterEvaluation {
  const { post, analysis, prefs } = params;
  const override: AccountOverride | undefined = prefs.accountOverrides[post.authorHandle.toLowerCase()];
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

  // 1. Language filters
  const lang = post.language;
  if (prefs.filters.blockedLanguages.includes(lang)) {
    mark('language', `Blocked language (${lang})`);
  }
  if (
    prefs.filters.allowedLanguages.length > 0 &&
    lang !== 'und' &&
    !prefs.filters.allowedLanguages.includes(lang)
  ) {
    mark('language', `Language (${lang}) outside allowed list`);
  }

  // 2. Topic & custom category strict exclusions (0 preference or explicit strict list)
  for (const t of analysis.topics) {
    const strict =
      prefs.strictExcludedTopics.includes(t.topicId) ||
      prefs.filters.blockedCustomCategoryIds.includes(t.topicId);
    const custom = prefs.customInterests.find((c) => c.id === t.topicId);
    const isZeroStrict = (custom?.strictExclude && custom.preference === 0) || prefs.topicPreferences[t.topicId] === 0;
    if ((strict || (isZeroStrict && t.confidence >= 0.36)) && t.confidence >= 0.32) {
      mark('topic', `Suppressed topic: ${t.label}`);
    }
  }

  // 4. Content type / structural / verification / relationship conditions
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
  if (f.logic === 'all' || failures.length === activeChecks.length) {
    for (const [, , reason] of failures) mark('format', reason);
  }

  // 5. Special safety & spam flags
  if (prefs.filters.hideSpoilers && analysis.specialFlags.spoiler) {
    mark('spam_safety', 'Spoiler detected');
  }
  if (prefs.filters.hideGiveaways && analysis.specialFlags.giveaway) {
    mark('spam_safety', 'Giveaway / contest prompt');
  }
  if (prefs.filters.hideAdsPromotions && analysis.specialFlags.advertisement) {
    mark('spam_safety', 'Promotional or sponsored post');
  }
  if (prefs.filters.hideRepetitiveMemes && analysis.specialFlags.repetitiveMeme) {
    mark('spam_safety', 'Repetitive meme template');
  }
  if (prefs.filters.hideSuspectedAiSpam && analysis.specialFlags.suspectedAiSpam) {
    mark('spam_safety', 'Suspected AI-generated engagement spam');
  }

  // 6. Ragebait hide/collapse enforcement
  if (prefs.ragebait.enabled && analysis.ragebait.triggeredCategories.length > 0) {
    const firstTrigger = analysis.ragebait.triggeredCategories[0]!;
    const catLabel = RAGEBAIT_CATEGORIES.find((c) => c.id === firstTrigger)?.label || firstTrigger;
    if (analysis.ragebait.recommendedAction === 'hide') {
      mark('ragebait', `${catLabel}: ${analysis.ragebait.explanation}`);
    } else if (analysis.ragebait.recommendedAction === 'collapse') {
      collapseReason = `${catLabel} — ${analysis.ragebait.explanation}`;
    }
  }

  return {
    passed: reasons.length === 0,
    collapseReason,
    reasons,
    primaryCategory,
  };
}
