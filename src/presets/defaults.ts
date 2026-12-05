import type {
  AlgorithmPreset,
  RagebaitCategory,
  RagebaitSettings,
  UserPreferences,
} from '../types/domain';

export const RAGEBAIT_CATEGORIES: Array<{
  id: RagebaitCategory;
  label: string;
  description: string;
}> = [
  { id: 'potential_ragebait', label: 'Potential Ragebait', description: 'Provocative framing crafted primarily to trigger anger or outrage clicks.' },
  { id: 'engagement_farming', label: 'Engagement Farming', description: 'Artificial prompts, false dilemmas, or bait questions chasing replies.' },
  { id: 'manufactured_outrage', label: 'Manufactured Outrage', description: 'Exaggerated crisis framing or bad-faith distortions designed to spark moral panic.' },
  { id: 'inflammatory_language', label: 'Inflammatory Language', description: 'Dehumanizing rhetoric, extreme slurs, or escalating hostility.' },
  { id: 'personal_attacks', label: 'Personal Attacks', description: 'Direct targeted insults, harassment, or ad-hominem pile-ons.' },
  { id: 'hostile_discussions', label: 'Hostile Discussions', description: 'Threads dominated by toxic escalation rather than substantive exchange.' },
  { id: 'fanbase_wars', label: 'Fanbase & Tribal Wars', description: 'Obsessive stan/console/platform/club flamebait targeting rival groups.' },
  { id: 'repetitive_controversy', label: 'Repetitive Controversy', description: 'Recycled polarizing hot takes posted repeatedly for attention.' },
  { id: 'political_ragebait', label: 'Political Ragebait', description: 'Hyper-partisan bait designed purely to divide rather than inform.' },
  { id: 'spam_engagement_prompts', label: 'Spam Engagement Prompts', description: 'Copy-paste "Drop your...", "Like if you agree", or reply-guy farming.' },
  { id: 'promotional_spam', label: 'Promotional Spam', description: 'Aggressive affiliate shills, crypto pumps, or disguised ad threads.' },
];

export function createDefaultRagebaitSettings(
  sensitivity = 55,
  defaultAction: 'none' | 'demote' | 'collapse' | 'hide' = 'demote'
): RagebaitSettings {
  const categories = {} as RagebaitSettings['categories'];
  for (const cat of RAGEBAIT_CATEGORIES) {
    categories[cat.id] = {
      sensitivity,
      action:
        cat.id === 'spam_engagement_prompts' || cat.id === 'promotional_spam'
          ? defaultAction === 'none'
            ? 'none'
            : 'collapse'
          : defaultAction,
    };
  }
  return {
    enabled: true,
    globalSensitivity: sensitivity,
    preserveSatireAndCriticism: true,
    categories,
  };
}

/** Strip the retired setting from older stored preferences and portable presets. */
export function withoutRetiredFreeze<T extends object>(value: T): T {
  if (!Object.prototype.hasOwnProperty.call(value, 'freezeTimeline')) return value;
  const copy = { ...value } as T & { freezeTimeline?: unknown };
  delete copy.freezeTimeline;
  return copy;
}

export function createDefaultPreferences(): UserPreferences {
  return {
    version: 1,
    filterEnabled: true,
    activePresetId: 'balanced',
    topicPreferences: {},
    strictExcludedTopics: [],
    customInterests: [],
    rankingWeights: {
      topicRelevance: 72,
      mutualPriority: 68,
      followedAccounts: 62,
      unfamiliarAccounts: 48,
      accountDiscovery: 52,
      freshness: 65,
      engagementQuality: 64,
      topicDiversity: 60,
      accountDiversity: 65,
      trendingDiscussions: 54,
      originalContent: 70,
      contentFormats: 55,
      repetitionPenalty: 72,
      explorationRate: 25,
      geoImportance: 50,
      learnedInfluence: 50,
    },
    formatPreferences: {
      text: 55,
      image: 58,
      video: 55,
      gif: 48,
      poll: 50,
      long_form: 62,
    },
    filters: {
      logic: 'all',
      allowedLanguages: [],
      blockedLanguages: [],
      includeReposts: true,
      includeQuotes: true,
      includeReplies: true,
      includeImages: true,
      includeVideos: true,
      includeGifs: true,
      includePolls: true,
      includeTextOnly: true,
      includeLongForm: true,
      verifiedFilter: 'all',
      relationshipFilter: 'all',
      blockedHandles: [],
      hideSpoilers: false,
      hideGiveaways: true,
      hideAdsPromotions: true,
      hideRepetitiveMemes: false,
      hideSuspectedAiSpam: true,
      hideAiGeneratedContent: false,
      blockedCustomCategoryIds: [],
    },
    ragebait: createDefaultRagebaitSettings(55, 'demote'),
    country: {
      preferences: {},
      prioritizedCodes: [],
      reducedCodes: [],
      excludedCodes: [],
      blockedRegions: [],
      groups: [],
      unknownPolicy: 'neutral',
      filteringMode: 'smooth',
      requireConfirmedLocation: true,
      refreshDays: 7,
      lookupPlatformMetadata: true,
    },
    accountOverrides: {},
    learning: {
      enabled: true,
      strength: 50,
      observeLikes: true,
      observeReplies: true,
      observeReposts: true,
      observeBookmarks: true,
      observeProfileVisits: true,
      observeDwellTime: true,
    },
    engine: {
      performanceMode: 'lightweight',
      modelChoice: 'local-semantic-v1',
      preferWebGPU: true,
      batchSize: 12,
      collectionIntervalMinutes: 5,
      maxPoolAgeDays: 14,
      maxStoredPosts: 6000,
      enableActiveInterestSearch: true,
      enableSelectedAccountFetch: true,
      selectedAccounts: [],
      diagnosticsEnabled: false,
    },
    showInlineExplainability: true,
    themeOverride: 'auto',
  };
}

function makePresetConfig(
  overrideFn: (base: UserPreferences) => void
): AlgorithmPreset['config'] {
  const base = createDefaultPreferences();
  overrideFn(base);
  const {
    version: _v,
    filterEnabled: _f,
    activePresetId: _p,
    accountOverrides: _a,
    themeOverride: _t,
    ...config
  } = base;
  return config;
}

export const BUILTIN_PRESETS: AlgorithmPreset[] = [
  {
    id: 'balanced',
    name: 'Balanced',
    description: 'Thoughtful blend of your topics, mutuals, freshness, diversity, and light ragebait demotion.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig(() => {}),
  },
  {
    id: 'mutuals_first',
    name: 'Mutuals First',
    description: 'Prioritizes mutual connections and followed accounts with high conversational signal.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig((p) => {
      p.rankingWeights.mutualPriority = 98;
      p.rankingWeights.followedAccounts = 86;
      p.rankingWeights.unfamiliarAccounts = 22;
      p.rankingWeights.accountDiscovery = 20;
      p.rankingWeights.explorationRate = 12;
      p.rankingWeights.originalContent = 80;
    }),
  },
  {
    id: 'anti_ragebait',
    name: 'Anti-Ragebait',
    description: 'Strict suppression of manufactured outrage, engagement farming, tribal wars, and hostility while preserving satire and calm criticism.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig((p) => {
      p.ragebait = createDefaultRagebaitSettings(80, 'collapse');
      p.ragebait.categories.potential_ragebait.action = 'collapse';
      p.ragebait.categories.manufactured_outrage.action = 'hide';
      p.ragebait.categories.personal_attacks.action = 'hide';
      p.ragebait.categories.engagement_farming.action = 'hide';
      p.ragebait.categories.spam_engagement_prompts.action = 'hide';
      p.ragebait.categories.promotional_spam.action = 'hide';
      p.rankingWeights.engagementQuality = 88;
      p.rankingWeights.originalContent = 84;
      p.rankingWeights.repetitionPenalty = 90;
      p.filters.hideGiveaways = true;
      p.filters.hideAdsPromotions = true;
      p.filters.hideSuspectedAiSpam = true;
    }),
  },
  {
    id: 'productive_mode',
    name: 'Productive Mode',
    description: 'Deep technical posts, long-form analysis, and builder updates; suppresses memes, giveaways, and outrage.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig((p) => {
      p.topicPreferences = {
        open_source_ai: 90,
        software_eng: 92,
        ai_research: 88,
        science_space: 82,
        startups_business: 78,
        productivity_tools: 84,
        memes_culture: 15,
        fanbase_drama: 0,
      };
      p.rankingWeights.originalContent = 90;
      p.rankingWeights.engagementQuality = 85;
      p.rankingWeights.repetitionPenalty = 86;
      p.formatPreferences.long_form = 88;
      p.formatPreferences.gif = 25;
      p.filters.hideRepetitiveMemes = true;
      p.filters.hideGiveaways = true;
      p.filters.hideAdsPromotions = true;
      p.ragebait = createDefaultRagebaitSettings(72, 'collapse');
    }),
  },
  {
    id: 'entertainment',
    name: 'Entertainment',
    description: 'Boosts video, film, gaming, music, humor, and memes while keeping personal attacks filtered.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig((p) => {
      p.topicPreferences = {
        gaming_esports: 88,
        film_tv: 86,
        music_culture: 84,
        memes_culture: 86,
        sports: 76,
        politics_policy: 20,
      };
      p.formatPreferences.video = 85;
      p.formatPreferences.image = 78;
      p.formatPreferences.gif = 76;
      p.rankingWeights.trendingDiscussions = 78;
      p.ragebait = createDefaultRagebaitSettings(45, 'demote');
      p.ragebait.categories.personal_attacks.action = 'hide';
    }),
  },
  {
    id: 'ai_and_tech',
    name: 'AI and Technology',
    description: 'Focused on open-source AI, models, systems engineering, benchmarks, hardware, and builder demos.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig((p) => {
      p.topicPreferences = {
        open_source_ai: 98,
        ai_research: 95,
        software_eng: 90,
        hardware_gadgets: 78,
        startups_business: 72,
      };
      p.customInterests = [
        {
          id: 'builtin_os_ai',
          name: 'Open-Source AI Models',
          description: 'open weights LLMs, local inference, quantization, GGUF, transformers, benchmarks, fine-tuning, open source AI models',
          preference: 96,
          strictExclude: false,
          createdAt: 0,
        },
      ];
      p.rankingWeights.topicRelevance = 92;
      p.rankingWeights.originalContent = 82;
      p.rankingWeights.freshness = 75;
    }),
  },
  {
    id: 'discovery',
    name: 'Discovery',
    description: 'High exploration rate to surface unfamiliar accounts, emerging clusters, and under-discovered voices.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig((p) => {
      p.rankingWeights.unfamiliarAccounts = 82;
      p.rankingWeights.accountDiscovery = 95;
      p.rankingWeights.explorationRate = 78;
      p.rankingWeights.topicDiversity = 88;
      p.rankingWeights.accountDiversity = 92;
      p.rankingWeights.mutualPriority = 45;
      p.rankingWeights.followedAccounts = 40;
    }),
  },
  {
    id: 'latest_posts',
    name: 'Latest Posts',
    description: 'Chronology-first stream honoring freshness above virality, with lightweight noise suppression.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig((p) => {
      p.rankingWeights.freshness = 98;
      p.rankingWeights.trendingDiscussions = 15;
      p.rankingWeights.engagementQuality = 32;
      p.rankingWeights.topicRelevance = 58;
      p.rankingWeights.followedAccounts = 75;
      p.rankingWeights.mutualPriority = 80;
    }),
  },
  {
    id: 'trending_discussions',
    name: 'Trending Discussions',
    description: 'Highlights fast-moving conversations, active quote chains, and emerging clusters.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig((p) => {
      p.rankingWeights.trendingDiscussions = 96;
      p.rankingWeights.engagementQuality = 84;
      p.rankingWeights.freshness = 82;
      p.rankingWeights.topicDiversity = 70;
      p.filters.includeQuotes = true;
    }),
  },
  {
    id: 'custom',
    name: 'Custom',
    description: 'User-tuned configuration modified directly from sliders and rule controls.',
    builtin: true,
    createdAt: 0,
    updatedAt: 0,
    config: makePresetConfig(() => {}),
  },
];

export interface ShareableAlgorithmPayload {
  schema: 'x-algorithm-preset-v1';
  name: string;
  description: string;
  exportedAt: number;
  config: AlgorithmPreset['config'];
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Strips private personal data (account overrides, selected personal handles, browsing history)
 * before generating a shareable code safe to post publicly on X.
 */
export function buildShareablePayload(
  name: string,
  description: string,
  prefs: UserPreferences
): ShareableAlgorithmPayload {
  const {
    version: _v,
    filterEnabled: _f,
    activePresetId: _a,
    accountOverrides: _ao,
    themeOverride: _to,
    ...rest
  } = withoutRetiredFreeze(prefs);
  const sanitized: AlgorithmPreset['config'] = structuredClone(rest);
  sanitized.filters.blockedHandles = [];
  sanitized.engine.selectedAccounts = [];
  return {
    schema: 'x-algorithm-preset-v1',
    name: name.slice(0, 64) || 'Shared Algorithm',
    description: description.slice(0, 200),
    exportedAt: Date.now(),
    config: sanitized,
  };
}

export async function encodeAlgorithmCode(
  name: string,
  description: string,
  prefs: UserPreferences
): Promise<string> {
  const payload = buildShareablePayload(name, description, prefs);
  const json = JSON.stringify(payload);
  const rawBytes = new TextEncoder().encode(json);

  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    await writer.write(rawBytes);
    await writer.close();
    const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    return `XALG1Z:${toBase64Url(compressed)}`;
  }
  return `XALG1:${toBase64Url(rawBytes)}`;
}

export async function decodeAlgorithmCode(input: string): Promise<ShareableAlgorithmPayload> {
  const trimmed = input.trim();
  let jsonStr = '';

  if (trimmed.startsWith('{')) {
    jsonStr = trimmed;
  } else if (trimmed.startsWith('XALG1Z:')) {
    const bytes = fromBase64Url(trimmed.slice('XALG1Z:'.length));
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser does not support DecompressionStream for compressed codes.');
    }
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    await writer.write(new Uint8Array(bytes));
    await writer.close();
    const out = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    jsonStr = new TextDecoder().decode(out);
  } else if (trimmed.startsWith('XALG1:')) {
    const bytes = fromBase64Url(trimmed.slice('XALG1:'.length));
    jsonStr = new TextDecoder().decode(bytes);
  } else {
    throw new Error('Unrecognized X Algorithm preset code or JSON format.');
  }

  const parsed = JSON.parse(jsonStr) as Partial<ShareableAlgorithmPayload>;
  if (parsed?.schema !== 'x-algorithm-preset-v1' || !parsed.config || typeof parsed.config !== 'object') {
    throw new Error('Invalid X Algorithm configuration schema.');
  }
  const base = createDefaultPreferences();
  const {
    version: _v,
    filterEnabled: _f,
    activePresetId: _a,
    accountOverrides: _ao,
    themeOverride: _to,
    ...baseConfig
  } = base;
  const mergedConfig: AlgorithmPreset['config'] = {
    ...baseConfig,
    ...withoutRetiredFreeze(parsed.config),
    rankingWeights: { ...baseConfig.rankingWeights, ...(parsed.config.rankingWeights || {}) },
    formatPreferences: { ...baseConfig.formatPreferences, ...(parsed.config.formatPreferences || {}) },
    filters: {
      ...baseConfig.filters,
      ...(parsed.config.filters || {}),
      blockedHandles: [], // Never import someone else's personal handle blocks silently
    },
    ragebait: {
      ...baseConfig.ragebait,
      ...(parsed.config.ragebait || {}),
      categories: {
        ...baseConfig.ragebait.categories,
        ...(parsed.config.ragebait?.categories || {}),
      },
    },
    country: { ...baseConfig.country, ...(parsed.config.country || {}) },
    learning: { ...baseConfig.learning, ...(parsed.config.learning || {}) },
    engine: {
      ...baseConfig.engine,
      ...(parsed.config.engine || {}),
      selectedAccounts: [],
    },
  };

  return {
    schema: 'x-algorithm-preset-v1',
    name: String(parsed.name || 'Imported Preset').slice(0, 64),
    description: String(parsed.description || '').slice(0, 200),
    exportedAt: Number(parsed.exportedAt) || Date.now(),
    config: mergedConfig,
  };
}
