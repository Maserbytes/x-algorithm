export type PerformanceMode = 'lightweight' | 'balanced' | 'maximum';

export type ModelChoice =
  | 'local-semantic-v1'
  | 'potion-base-8m-v1'
  | 'SmartComponents/bge-micro-v2'
  | 'Xenova/all-MiniLM-L6-v2'
  | 'Xenova/paraphrase-multilingual-MiniLM-L12-v2'
  | 'Xenova/multilingual-e5-small';

export type FeedSource =
  | 'for_you'
  | 'following'
  | 'mutuals'
  | 'selected_account'
  | 'recommended'
  | 'interest_search'
  | 'topic_search'
  | 'archive';

export type PostFormat = 'text' | 'image' | 'video' | 'gif' | 'poll' | 'long_form' | 'article';

export type PostKind = 'post' | 'reply' | 'quote' | 'repost';

export type GeoProvenance = 'platform_inferred' | 'profile_self_reported' | 'unknown';

export type CountryFilteringMode = 'smooth' | 'strict';

export type GeoResolutionStatus =
  | 'allowed'
  | 'excluded'
  | 'unknown'
  | 'pending'
  | 'unavailable'
  | 'temp_failure'
  | 'stale';

export type UnknownLocationPolicy = 'neutral' | 'slight_boost' | 'slight_demote' | 'hide';

export type RagebaitCategory =
  | 'potential_ragebait'
  | 'engagement_farming'
  | 'manufactured_outrage'
  | 'inflammatory_language'
  | 'personal_attacks'
  | 'hostile_discussions'
  | 'fanbase_wars'
  | 'repetitive_controversy'
  | 'political_ragebait'
  | 'spam_engagement_prompts'
  | 'promotional_spam';

export type RagebaitAction = 'none' | 'demote' | 'collapse' | 'hide';

export type FilterLogicMode = 'all' | 'any';

export interface MediaVariant {
  bitrate?: number;
  contentType: string;
  url: string;
}

export interface PostMedia {
  id: string;
  type: 'photo' | 'video' | 'animated_gif';
  url: string;
  previewUrl?: string;
  width?: number;
  height?: number;
  altText?: string;
  durationMs?: number;
  variants?: MediaVariant[];
}

export interface PollChoice {
  label: string;
  votes: number;
}

export interface PostPoll {
  id: string;
  choices: PollChoice[];
  endDatetime?: number;
  totalVotes: number;
}

export interface LinkCard {
  url: string;
  title: string;
  description?: string;
  domain?: string;
  imageUrl?: string;
}

export interface QuotedPost {
  id: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorAvatar?: string;
  isVerified: boolean;
  createdAt: number;
  text: string;
  media: PostMedia[];
}

export interface PostMetrics {
  views: number | null;
  likes: number;
  reposts: number;
  replies: number;
  bookmarks: number;
  quotes: number;
}

export interface PostViewerState {
  liked: boolean;
  reposted: boolean;
  bookmarked: boolean;
}

export interface GeoMetadata {
  accountId: string;
  handle: string;
  /** ISO-3166 alpha-2 country code when known, or macro-region code like 'REG:EU' */
  code: string | null;
  /** Human-readable country or region name returned by X or resolved unambiguously */
  label: string | null;
  /** Macro-region bucket (e.g., 'north_america', 'east_asia') */
  macroRegion: string | null;
  provenance: GeoProvenance;
  /** Platform accuracy hint from AboutAccountQuery */
  locationAccurate: boolean | null;
  /** Raw self-reported profile location string if present */
  rawProfileLocation: string | null;
  /** Raw platform-provided account_based_in string if present */
  rawPlatformLocation: string | null;
  updatedAt: number;
  nextRefreshAt: number;
  attempts: number;
  /** Timestamp until which an unavailable/empty lookup should not be retried */
  negativeUntil?: number | null;
  /** Timestamp of most recent transient lookup failure */
  lastFailureAt?: number | null;
  /** Number of consecutive transient lookup failures */
  consecutiveFailures?: number;
}

export interface AccountProfile {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string;
  bio: string;
  isVerified: boolean;
  isBlueVerified: boolean;
  verifiedType?: string;
  followersCount: number | null;
  followingCount: number | null;
  isFollowing: boolean | null;
  isFollowedBy: boolean | null;
  isMutual: boolean | null;
  platformLocation?: string;
  locationAccurate?: boolean | null;
  selfReportedLocation: string | null;
  protected: boolean;
  updatedAt: number;
}

export interface PostCandidate {
  aiMediaDisclosed?: boolean;
  id: string;
  canonicalId: string;
  authorId: string;
  authorHandle: string;
  authorName: string;
  authorAvatar: string;
  authorVerified: boolean;
  authorBlueVerified: boolean;
  isFollowing: boolean | null;
  isFollowedBy: boolean | null;
  isMutual: boolean | null;
  createdAt: number;
  collectedAt: number;
  lastSeenAt: number;
  sources: FeedSource[];
  kind: PostKind;
  isThread: boolean;
  inReplyToId: string | null;
  inReplyToHandle: string | null;
  repostedByHandle: string | null;
  repostedById?: string | null;
  repostedByName: string | null;
  text: string;
  isLongForm: boolean;
  language: string;
  formats: PostFormat[];
  media: PostMedia[];
  poll: PostPoll | null;
  card: LinkCard | null;
  quotedPost: QuotedPost | null;
  urls: string[];
  hashtags: string[];
  mentions: string[];
  metrics: PostMetrics;
  viewerState: PostViewerState;
  textHash: string;
  /** True if post looks like X native ad/promoted */
  isPromoted?: boolean;
}

export interface TopicScore {
  topicId: string;
  label: string;
  confidence: number;
  isEmerging?: boolean;
  isCustom?: boolean;
}

export interface RagebaitCategoryAssessment {
  category: RagebaitCategory;
  score: number; // 0..1
  triggers: string[];
}

export interface RagebaitAssessment {
  overallScore: number; // 0..1 after benign nuance damping
  rawHostilityScore: number;
  benignContextScore: number; // satire / legitimate criticism / humor / civil disagreement
  benignReason: string | null;
  categories: Record<RagebaitCategory, RagebaitCategoryAssessment>;
  triggeredCategories: RagebaitCategory[];
  recommendedCategory?: RagebaitCategory;
  recommendedAction: RagebaitAction;
  explanation: string;
}

export interface SpecialContentFlags {
  spoiler: boolean;
  giveaway: boolean;
  advertisement: boolean;
  repetitiveMeme: boolean;
  suspectedAiSpam: boolean;
}

export interface SemanticAnalysis {
  postId: string;
  modelId: string;
  analyzedAt: number;
  embeddingDim: number;
  potionInterestScores?: Array<{ id: string; definition: string; relevance: number }>;
  topics: TopicScore[];
  primaryTopicId: string;
  primaryTopicLabel: string;
  clusterId: string | null;
  clusterLabel: string | null;
  extractedTerms: string[];
  ragebait: RagebaitAssessment;
  specialFlags: SpecialContentFlags;
  inferenceMs: number;
}

export interface CustomInterest {
  id: string;
  name: string;
  description: string;
  preference: number; // 0..100 (0 = suppress, 50 = neutral, 100 = max priority)
  strictExclude: boolean;
  createdAt: number;
}

export interface GeoGroup {
  id: string;
  name: string;
  codes: string[];
  preference: number; // 0..100
  action: 'prefer' | 'reduce' | 'exclude' | 'neutral';
}

export interface AccountOverride {
  handle: string;
  accountId?: string;
  mode: 'prioritize' | 'demote' | 'whitelist_bypass' | 'block';
  weightOffset: number; // -100..+100
  updatedAt: number;
}

export interface RankingWeights {
  topicRelevance: number;       // 0..100
  mutualPriority: number;       // 0..100
  followedAccounts: number;     // 0..100
  unfamiliarAccounts: number;   // 0..100
  accountDiscovery: number;     // 0..100
  freshness: number;            // 0..100
  engagementQuality: number;    // 0..100
  topicDiversity: number;       // 0..100
  accountDiversity: number;     // 0..100
  trendingDiscussions: number;  // 0..100
  originalContent: number;      // 0..100
  contentFormats: number;       // 0..100
  repetitionPenalty: number;    // 0..100
  explorationRate: number;      // 0..100 (0 = pure exploit, 100 = high exploration)
  geoImportance: number;        // 0..100
  learnedInfluence: number;     // 0..100
}

export interface FormatPreferences {
  text: number;       // 0..100
  image: number;      // 0..100
  video: number;      // 0..100
  gif: number;        // 0..100
  poll: number;       // 0..100
  long_form: number;  // 0..100
}

export interface ContentFilterRules {
  logic: FilterLogicMode;
  allowedLanguages: string[]; // empty = all
  blockedLanguages: string[];
  includeReposts: boolean;
  includeQuotes: boolean;
  includeReplies: boolean;
  includeImages: boolean;
  includeVideos: boolean;
  includeGifs: boolean;
  includePolls: boolean;
  includeTextOnly: boolean;
  includeLongForm: boolean;
  verifiedFilter: 'all' | 'verified_only' | 'unverified_only';
  relationshipFilter: 'all' | 'mutuals_only' | 'following_only' | 'unfamiliar_only';
  blockedHandles: string[];
  hideSpoilers: boolean;
  hideGiveaways: boolean;
  hideAdsPromotions: boolean;
  organicPromotions?: Partial<Record<'sponsorship' | 'affiliate' | 'spam', boolean>>;
  hideRepetitiveMemes: boolean;
  hideSuspectedAiSpam: boolean;
  hideAiGeneratedContent: boolean;
  aiImageModel?: 'legacy' | 'sieve-q8' | 'sieve-auto';
  aiTextModel?: 'legacy' | 'modernbert-q8';
  aiGeneratedEvidence?: 'disclosed_only' | 'disclosed_and_likely';
  blockedCustomCategoryIds: string[];
}

export interface RagebaitRule {
  sensitivity: number; // 0..100 (higher = stricter detection)
  action: RagebaitAction;
}

export interface RagebaitSettings {
  enabled: boolean;
  /** When unset, retain the existing per-category actions. */
  restrictionMode?: 'mild' | 'full';
  globalSensitivity: number; // 0..100
  preserveSatireAndCriticism: boolean;
  categories: Record<RagebaitCategory, RagebaitRule>;
}

export interface CountrySettings {
  preferences: Record<string, number>; // ISO code -> 0..100
  prioritizedCodes: string[];
  reducedCodes: string[];
  excludedCodes: string[];
  /** Macro regions to block wholesale, e.g. 'south_asia'. */
  blockedRegions: string[];
  groups: GeoGroup[];
  unknownPolicy: UnknownLocationPolicy;
  filteringMode?: CountryFilteringMode;
  requireConfirmedLocation: boolean;
  refreshDays: number;
  lookupPlatformMetadata: boolean;
}

export interface LearningSettings {
  enabled: boolean;
  strength: number; // 0..100
  observeLikes: boolean;
  observeReplies: boolean;
  observeReposts: boolean;
  observeBookmarks: boolean;
  observeProfileVisits: boolean;
  observeDwellTime: boolean;
}

export interface EngineSettings {
  performanceMode: PerformanceMode;
  modelChoice: ModelChoice;
  preferWebGPU: boolean;
  batchSize: number;
  collectionIntervalMinutes: number;
  maxPoolAgeDays: number;
  maxStoredPosts: number;
  enableActiveInterestSearch: boolean;
  enableSelectedAccountFetch: boolean;
  selectedAccounts: string[]; // handles
  diagnosticsEnabled?: boolean;
}

export interface UserPreferences {
  version: number;
  filterEnabled: boolean;
  freezeTimeline: boolean;
  activePresetId: string;
  topicPreferences: Record<string, number>; // topicId -> 0..100
  strictExcludedTopics: string[];
  customInterests: CustomInterest[];
  rankingWeights: RankingWeights;
  formatPreferences: FormatPreferences;
  filters: ContentFilterRules;
  ragebait: RagebaitSettings;
  country: CountrySettings;
  accountOverrides: Record<string, AccountOverride>;
  learning: LearningSettings;
  engine: EngineSettings;
  showInlineExplainability: boolean;
  themeOverride: 'auto' | 'dark' | 'dim' | 'light';
}

export interface AlgorithmPreset {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  createdAt: number;
  updatedAt: number;
  config: Omit<
    UserPreferences,
    | 'version'
    | 'filterEnabled'
    | 'freezeTimeline'
    | 'activePresetId'
    | 'accountOverrides'
    | 'themeOverride'
  >;
}

export interface SignalContribution {
  key: string;
  label: string;
  raw: number;
  weight: number;
  delta: number;
  detail: string;
}

export interface RankedPost {
  post: PostCandidate;
  analysis: SemanticAnalysis;
  geo: GeoMetadata | null;
  score: number; // 0..100 normalized final score
  baseScore: number;
  diversityAdjustment: number;
  isDiscoveryPick: boolean;
  collapseReason: string | null;
  contributions: SignalContribution[];
  explanationSummary: string;
}

export interface AiBlockEvidence {
  kind: 'text' | 'image';
  detector: string;
  revision: string;
  score: number;
  threshold: number;
  source: 'service-cache' | 'worker-cache' | 'worker';
  input: string;
  inputKey: string;
  rawLogits?: number[];
}

export interface FilteredPostRecord {
  postId: string;
  authorHandle: string;
  authorName?: string;
  textSnippet?: string;
  reasons: string[];
  category: 'topic' | 'country' | 'ragebait' | 'format' | 'account' | 'language' | 'spam_safety';
  detector?: 'ragebait' | 'ai';
  aiEvidence?: AiBlockEvidence;
  /** Viewer-only status of the account that matched the historical event. */
  currentLocation?: { label: string | null; provenance: GeoProvenance; accurate: boolean | null; status: 'allowed' | 'excluded' | 'withheld'; reason: string | null };
  contentFingerprint?: string;
  sources: FeedSource[];
  timestamp: number;
  matchedHandle?: string;
  /** Viewer-only role inferred from the saved post, when its relationship is still available. */
  matchedAccountRole?: 'quoted' | 'reposter';
  matchedLocationCode?: string | null;
  matchedLocationLabel?: string | null;
  matchedProvenance?: GeoProvenance;
  /** Viewer-only enrichment for legacy rows; never written as audit evidence. */
  locationFromCurrentCache?: boolean;
  blockedStage?: 'pre_render' | 'dom_live' | 'fallback' | 'ranked_preview';
}

export interface EmergingTopicCluster {
  id: string;
  label: string;
  keywords: string[];
  centroid: number[];
  postCount: number;
  recentMomentum: number;
  samplePostIds: string[];
  updatedAt: number;
}

export interface LearnedInterestItem {
  key: string;
  label: string;
  score: number; // -100..+100
  interactions: number;
  lastUpdatedAt: number;
  pinnedOverride: number | null;
}

export interface AnalyticsSummary {
  generatedAt: number;
  totalAnalyzed: number;
  totalRecommended: number;
  totalFiltered: number;
  filteringReasons: Array<{ reason: string; count: number; category: string }>;
  topicDistribution: Array<{ topicId: string; label: string; count: number; share: number }>;
  geographicDistribution: Array<{ code: string; label: string; count: number; share: number; provenanceCounts: Record<GeoProvenance, number> }>;
  unknownGeoCount: number;
  mutualDistribution: { mutuals: number; followingOnly: number; unfamiliar: number; unknown: number };
  ragebaitSummary: {
    detectedCount: number;
    collapsedCount: number;
    hiddenCount: number;
    demotedCount: number;
    byCategory: Array<{ category: RagebaitCategory; count: number }>;
  };
  topRecommendedAccounts: Array<{ handle: string; name: string; count: number; avgScore: number; isMutual: boolean }>;
  formatDistribution: Array<{ format: PostFormat; count: number; share: number }>;
  discoveryRate: number;
  learnedInterests: LearnedInterestItem[];
  beforeAfterComparison: {
    rawPool: {
      total: number;
      mutualShare: number;
      ragebaitShare: number;
      knownGeoShare: number;
      originalShare: number;
      topTopics: Array<{ label: string; share: number }>;
    };
    personalizedFeed: {
      total: number;
      mutualShare: number;
      ragebaitShare: number;
      knownGeoShare: number;
      originalShare: number;
      topTopics: Array<{ label: string; share: number }>;
    };
  };
}
