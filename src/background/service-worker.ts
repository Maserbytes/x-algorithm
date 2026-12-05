import { hasBundledSieve } from '../ml/bundled-sieve';
import { hasBundledModernBert } from '../ml/bundled-modernbert';
import { modelCommand, modelInstalled, type ModelCommand } from '../ml/model-manager';
import { matchMediaTile, type MediaTileIdentity } from '../ml/search-media';
import { currentCountryAuditLocation, enrichCountryAuditRecord } from '../geo/blocked-log-utils';
import { feedCountryIdentity, feedContentSignature, liveFilterSettings, type FeedCountryPlan } from '../geo/feed-country-plan';
import {
  aiInputKey, aiModelMeta, selectedAiImageModel, selectedAiTextModel, type AiImageTrace, type SieveBackendStatus, type AiModelChoice,
  disclosedAiReason,
  neuralAiEnabled,
  photosForAiDetection,
  resolveCachedAiOutcomes,
  retainLastAiTiming,
  type AiBatchTiming,
  textForAiDetection,
  type AiDetectionResult,
  type AiDetectorKind,
} from '../ml/ai-content';
import {
  PREFS_KEY,
  clearFilteredLogByCategory,
  clearContentFeedback,
  clearLearnedInterests,
  getAllPosts,
  getPostsById,
  countPosts,
  getAnalysesMap,
  getClusters,
  getEmbeddingsForModel,
  getExcludedIdsFromL2,
  getFeedbackEvents,
  getContentFeedback,
  getRecentContentFeedback,
  getFilteredLog,
  getFilteredPost,
  getGeoMetadataMap,
  getGeoMetadataForAccounts,
  getTopGeoMetadataForL1,
  getIdbTransactionCount,
  getLearnedInterests,
  loadAllPresets,
  loadL1GeoTuplesFromStorage,
  loadLookupBudgetStateFromStorage,
  loadPreferences,
  loadRateLimitUntilFromStorage,
  mergePostCandidate,
  pruneGeoMetadata,
  pruneStorage,
  readAiScores,
  saveClusters,
  saveCustomPresets,
  saveFilteredLog,
  saveL1GeoTuplesToStorage,
  saveLookupBudgetStateToStorage,
  savePreferences,
  saveRateLimitUntilToStorage,
  setContentFeedback,
  updatePostViewerState,
  upsertAccounts,
  upsertAnalyses,
  upsertEmbeddings,
  upsertGeoMetadata,
  upsertLearnedInterests,
  upsertPosts,
  addTelemetry,
} from '../storage/db';
import {
  evaluateContentFilters,
  evaluateDeterministicContentRules,
  evaluateHardFilters,
  locationBlock,
  needsRagebaitContentCheck,
  needsSpecialContentCheck,
  needsTopicContentCheck,
  type FilterEvaluation,
} from '../filters/filter-engine';
import {
  buildGeoMetadata,
  countryRuleSignature,
  geoForPost,
  getEffectiveExcludedCodes,
  hasLocationExclusions,
  reconcileGeoMetadata,
  relatedLocationAuthors,
  resolvePlatformLocation,
} from '../geo/countries';
import {
  L0BlockedAccounts,
  L1CountryCache,
  decodeL1Tuples,
  encodeL1Tuples,
  evaluatePostPreRender,
  extractPreRenderConfig,
  toL1GeoEntry,
  type CompactL1Tuple,
  type L1GeoEntry,
} from '../geo/country-cache';
import { GeoLookupScheduler, type LookupPriority } from '../geo/lookup-scheduler';
import { analyzePostLocally, buildCustomInterestVectors } from '../ml/semantic-engine';
import { assessRagebait, detectSpecialFlags, mightContainRagebait } from '../ml/ragebait-detector';
import { discoverEmergingClusters } from '../ml/clustering';
import { encodeLocalSemanticVector } from '../ml/local-encoder';
import { POTION_DIM, POTION_MODEL, potionDefinition, potionEnabled, potionInterests, scorePotionInterest } from '../ml/potion-relevance';
import { rankCandidatePool } from '../ranking/ranker';
import { buildAnalyticsSummary } from '../analytics/analytics-engine';
import { applyExplicitFeedback, recordObservedInteraction, type ExplicitFeedbackAction } from '../learning/adaptive-learner';
import { decodeAlgorithmCode, encodeAlgorithmCode } from '../presets/defaults';
import type {
  AccountProfile,
  AlgorithmPreset,
  FeedSource,
  FilteredPostRecord,
  GeoMetadata,
  PostCandidate,
  SemanticAnalysis,
  UserPreferences,
} from '../types/domain';

let prefsCache: UserPreferences | null = null;
let offscreenCreating: Promise<void> | null = null;
const cancelledAiOwners = new Set<string>();
const aiStatus: Partial<Record<AiDetectorKind, { state: string; cacheHits?: number; inferences?: number; modelLoadMs?: number; inferenceMs?: number; imageLoadMs?: number; queueWaitMs?: number; lastTiming?: AiBatchTiming; sieveBackend?: SieveBackendStatus; model?: AiModelChoice }>> = {};
const observedCopies = new Map<string, Set<string>>();
let recentContentFeedback: ReturnType<typeof getRecentContentFeedback> | undefined;
let rateLimitedUntil = 0;
let timelineRateLimitUntil = 0;
const swL0Blocked = new L0BlockedAccounts(50_000);
const swL1Cache = new L1CountryCache(10_000);
let l1HydratePromise: Promise<void> | null = null;
let l1Revision = 1;
let l1PersistTimer: ReturnType<typeof setTimeout> | null = null;
let l1HydrateMs = 0;
let l2CacheHits = 0;
let aboutRateLimitEvents = 0;
let otherRateLimitEvents = 0;
let nativeAboutEvents = 0;
const SW_INSTANCE_EPOCH = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
let swPrefsRevision = 1;
let swL0Revision = 0;
let l0RecomputeToken = 0;
const STALE_REVALIDATE_COOLDOWN_MS = 60 * 60_000;
const staleRevalidateCooldown = new Map<string, number>();

interface IngestedPostSig {
  sig: string;
  fromGraphql: boolean;
  textLen: number;
  isPromoted: boolean;
}

const ingestedPostSignatures = new Map<string, IngestedPostSig>();
const pendingGeoDbWrites = new Map<string, GeoMetadata>();
let geoDbFlushTimer: ReturnType<typeof setTimeout> | null = null;

function canAttemptStaleRevalidate(key: string, now: number): boolean {
  const prev = staleRevalidateCooldown.get(key);
  if (prev && now - prev < STALE_REVALIDATE_COOLDOWN_MS) return false;
  return true;
}

function noteStaleRevalidate(key: string, now: number): void {
  staleRevalidateCooldown.delete(key);
  staleRevalidateCooldown.set(key, now);
  while (staleRevalidateCooldown.size > 2000) {
    staleRevalidateCooldown.delete(staleRevalidateCooldown.keys().next().value!);
  }
}

async function flushGeoDbWrites(): Promise<void> {
  if (geoDbFlushTimer) {
    clearTimeout(geoDbFlushTimer);
    geoDbFlushTimer = null;
  }
  if (!pendingGeoDbWrites.size) return;
  const batch = Array.from(pendingGeoDbWrites.values());
  pendingGeoDbWrites.clear();
  await upsertGeoMetadata(batch).catch(() => {});
}

function enqueueGeoDbWrite(geo: GeoMetadata): void {
  pendingGeoDbWrites.set(geo.accountId, geo);
  if (pendingGeoDbWrites.size >= 12) {
    void flushGeoDbWrites();
    return;
  }
  if (!geoDbFlushTimer) {
    geoDbFlushTimer = setTimeout(() => {
      void flushGeoDbWrites();
    }, 250);
  }
}

async function readGeoMetadataMap(): Promise<Map<string, GeoMetadata>> {
  await flushGeoDbWrites();
  return getGeoMetadataMap();
}

async function recomputeSwL0FromL2(
  country: UserPreferences['country'],
  broadcast = true,
): Promise<void> {
  const token = ++l0RecomputeToken;
  const targetPrefsRev = swPrefsRevision;
  const snapshotCountry = structuredClone(country);
  const ruleSig = countryRuleSignature(snapshotCountry);

  swL0Blocked.recompute(snapshotCountry, swL1Cache);
  if (hasLocationExclusions(snapshotCountry)) {
    await flushGeoDbWrites().catch(() => {});
    const l2Pairs = await getExcludedIdsFromL2(snapshotCountry, 50_000).catch(() => [] as Array<[string, string]>);
    // Abort stale L2 recomputations superseded by newer preference changes or recompute requests
    if (token !== l0RecomputeToken || targetPrefsRev !== swPrefsRevision) return;
    swL0Blocked.recompute(snapshotCountry, swL1Cache, l2Pairs);
  }
  if (token !== l0RecomputeToken || targetPrefsRev !== swPrefsRevision) return;
  if (broadcast) {
    void broadcastToXTabs('xalg:l0_sync', {
      pairs: swL0Blocked.exportPairs(),
      swEpoch: SW_INSTANCE_EPOCH,
      l0Revision: ++swL0Revision,
      prefsRevision: targetPrefsRev,
      ruleSig,
    });
  }
}

async function ensureL1Hydrated(): Promise<void> {
  if (l1HydratePromise) return l1HydratePromise;
  l1HydratePromise = (async () => {
    const t0 = Date.now();
    try {
      const [storedL1, persistedRl, persistedBudget, prefs] = await Promise.all([
        loadL1GeoTuplesFromStorage().catch(() => ({ revision: 0, tuples: [] })),
        loadRateLimitUntilFromStorage().catch(() => 0),
        loadLookupBudgetStateFromStorage().catch(() => ({ history: [] as number[], degradeLevel: 0 })),
        getPrefs().catch(() => null),
      ]);
      if (prefs) swL1Cache.setProtectedCountry(prefs.country);
      if (storedL1.tuples.length) {
        swL1Cache.hydrate(decodeL1Tuples(storedL1.tuples));
        l1Revision = Math.max(l1Revision, storedL1.revision || 1);
      }
      if (persistedBudget.history.length || persistedBudget.degradeLevel > 0) {
        scheduler.hydrateBudgetState(persistedBudget);
      }
      if (persistedRl > rateLimitedUntil) {
        rateLimitedUntil = persistedRl;
        scheduler.setExternalBackoff(rateLimitedUntil);
      }
      // Only hydrate from bounded L2 cursor when compact storage snapshot is cold/empty (avoids full getAll scan on large L2 stores)
      if (typeof indexedDB !== 'undefined' && storedL1.tuples.length === 0) {
        const priorityCodes = prefs?.country
          ? Array.from(
              new Set([
                ...getEffectiveExcludedCodes(prefs.country),
                ...prefs.country.blockedRegions.map((reg) => `REG:${reg}`),
              ]),
            )
          : [];
        const topRows = await getTopGeoMetadataForL1(8_000, priorityCodes).catch(() => [] as GeoMetadata[]);
        for (const geo of topRows) {
          swL1Cache.setFromGeoMetadata(geo);
        }
        if (topRows.length > 0) {
          scheduleL1Persist();
        }
        if (prefs) {
          swL0Blocked.recompute(prefs.country, swL1Cache);
          if (topRows.length >= 7_500 && hasLocationExclusions(prefs.country)) {
            void recomputeSwL0FromL2(prefs.country, true);
          }
        }
      } else if (prefs) {
        await recomputeSwL0FromL2(prefs.country, false);
      }
    } catch {
      // ignore hydration failures in unit-test environments without IDB
    } finally {
      l1HydrateMs = Date.now() - t0;
    }
  })();
  return l1HydratePromise;
}

async function flushL1Persist(): Promise<void> {
  if (l1PersistTimer) {
    clearTimeout(l1PersistTimer);
    l1PersistTimer = null;
  }
  await ensureL1Hydrated();
  const prefs = await getPrefs().catch(() => null);
  await saveL1GeoTuplesToStorage(
    l1Revision,
    encodeL1Tuples(swL1Cache.values(), 8000, prefs?.country),
  ).catch(() => {});
}

function scheduleL1Persist(): void {
  if (l1PersistTimer) return;
  l1PersistTimer = setTimeout(() => {
    void flushL1Persist();
  }, 600);
}

async function rehydrateMissingFromL2(
  candidates: Array<{ id?: string; handle: string }>,
  country: UserPreferences['country'],
  now = Date.now(),
  includeEvictedPlatform = false,
): Promise<void> {
  if (typeof indexedDB === 'undefined' || !candidates.length) return;
  const missing: Array<{ id: string; handle: string }> = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    const handle = String(item.handle || '').toLowerCase();
    if (!handle || handle === 'unknown') continue;
    const key = `${item.id || ''}:${handle}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = swL1Cache.peek(item.id, handle);
    if (
      !entry ||
      includeEvictedPlatform ||
      (entry.provenance !== 'platform_inferred' && swL1Cache.classify(item.id, handle, country, now).needsLookup)
    ) {
      missing.push({ id: item.id || `handle:${handle}`, handle });
    }
  }
  if (!missing.length) return;
  const dbMap = await getGeoMetadataForAccounts(missing).catch(() => new Map<string, GeoMetadata>());
  if (!dbMap.size) return;
  const recovered: L1GeoEntry[] = [];
  const seenAccountIds = new Set<string>();
  for (const item of missing) {
    const geo = geoForPost(dbMap, item.id, item.handle);
    if (!geo) continue;
    const k = `${geo.accountId}:${geo.handle}`;
    if (seenAccountIds.has(k)) continue;
    seenAccountIds.add(k);
    const l1 = toL1GeoEntry(geo);
    const current = swL1Cache.get(l1.accountId, l1.handle);
    const reconciled = current
      ? toL1GeoEntry(
          reconcileGeoMetadata(
            { ...l1, rawProfileLocation: null, rawPlatformLocation: null, attempts: 1 },
            { ...current, rawProfileLocation: null, rawPlatformLocation: null, attempts: 1 },
          ),
        )
      : l1;
    if (
      !current ||
      reconciled.code !== current.code ||
      reconciled.provenance !== current.provenance ||
      reconciled.updatedAt > current.updatedAt
    ) {
      swL1Cache.set(reconciled);
      recovered.push(reconciled);
      l2CacheHits++;
    }
  }
  if (recovered.length) {
    await publishGeoUpdates(recovered);
  }
}

async function publishGeoUpdates(entries: L1GeoEntry[]): Promise<void> {
  if (!entries.length) return;
  const prefs = await getPrefs().catch(() => null);
  const acceptedEntries: L1GeoEntry[] = [];
  for (const e of entries) {
    const accepted = swL1Cache.set(e);
    if (prefs) swL0Blocked.updateFromEntry(accepted, prefs.country);
    acceptedEntries.push(accepted);
  }
  l1Revision++;
  scheduleL1Persist();
  const tuples: CompactL1Tuple[] = encodeL1Tuples(acceptedEntries, acceptedEntries.length);
  await broadcastToXTabs('xalg:l1_delta', { tuples, revision: l1Revision });
}

const scheduler = new GeoLookupScheduler({
  maxConcurrency: 1,
  minIntervalMs: 2400,
  rollingShortWindowMs: 60_000,
  rollingShortLimit: 10,
  rollingLongWindowMs: 15 * 60_000,
  rollingLongLimit: 45,
  rateLimitFallbackMs: 10 * 60_000,
  onDispatch: (history, _external, degradeLevel) => {
    void saveLookupBudgetStateToStorage(history, degradeLevel).catch(() => {});
  },
  execute: async (handle, preferredTabIds) => {
    await ensureL1Hydrated();
    const prefs = await getPrefs();
    if (!prefs.filterEnabled || !prefs.country.lookupPlatformMetadata) {
      return { ok: false, status: 0, cancelled: true, error: 'Country lookup disabled' };
    }
    await rehydrateMissingFromL2([{ handle }], prefs.country, Date.now());
    const cached = swL1Cache.get(null, handle);
    if (cached && cached.provenance === 'platform_inferred' && cached.nextRefreshAt > Date.now()) {
      return {
        ok: true,
        status: 200,
        fromCache: true,
        about: {
          accountId: cached.accountId,
          handle: cached.handle,
          accountBasedIn: cached.label || cached.code || '',
          locationAccurate: cached.locationAccurate,
        },
      };
    }
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
      return { ok: false, status: 0, error: 'Tabs API unavailable' };
    }
    const tabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
    if (!tabs.length) return { ok: false, status: 0, error: 'No open X tab' };
    const preferred = new Set(preferredTabIds);
    const ordered = [
      ...tabs.filter((t) => t.id != null && preferred.has(t.id) && t.active),
      ...tabs.filter((t) => t.id != null && preferred.has(t.id) && !t.active),
      ...tabs.filter((t) => t.id != null && !preferred.has(t.id) && t.active),
      ...tabs.filter((t) => t.id != null && !preferred.has(t.id) && !t.active),
    ];
    for (const tab of ordered) {
      if (tab.id == null) continue;
      try {
        const res = await chrome.tabs.sendMessage(tab.id, { type: 'xalg:run_geo_lookup', handle });
        if (res && typeof res.status === 'number') return res;
      } catch {
        // Tab navigated or closed; try next tab
      }
    }
    return { ok: false, status: 0, error: 'Lookup tab unreachable' };
  },
  onOutcome: async (outcome) => {
    await ensureL1Hydrated();
    const prefs = await getPrefs();
    const now = Date.now();
    const obsTs =
      typeof outcome.observedAt === 'number' && outcome.observedAt > 0 ? outcome.observedAt : now;
    const resolvedAccId = outcome.about?.accountId || outcome.accountId || `handle:${outcome.handle}`;
    const existing = swL1Cache.get(resolvedAccId, outcome.handle) || swL1Cache.get(outcome.accountId, outcome.handle);
    const existingPrevs = await getGeoMetadataForAccounts([{ id: resolvedAccId, handle: outcome.handle }]).catch(
      () => new Map<string, GeoMetadata>(),
    );
    const dbPrev = geoForPost(existingPrevs, resolvedAccId, outcome.handle);
    const prevMeta = dbPrev ?? (existing ? { ...existing, rawProfileLocation: null, rawPlatformLocation: null, attempts: 1 } : null);

    if (outcome.outcome === 'resolved' && outcome.about?.accountBasedIn) {
      staleRevalidateCooldown.delete(resolvedAccId);
      staleRevalidateCooldown.delete(outcome.handle.toLowerCase());
      const built = buildGeoMetadata({
        accountId: resolvedAccId,
        handle: outcome.handle,
        platformLocation: outcome.about.accountBasedIn,
        locationAccurate: outcome.about.locationAccurate,
        profileLocation: prevMeta?.rawProfileLocation,
        refreshDays: prefs.country.refreshDays,
        previous: prevMeta,
        observedAt: obsTs,
      });
      const geo = reconcileGeoMetadata(built, prevMeta);
      enqueueGeoDbWrite(geo);
      await flushGeoDbWrites();
      await publishGeoUpdates([toL1GeoEntry(geo)]);
      await flushL1Persist();
      return;
    }

    if (outcome.outcome === 'unavailable') {
      // Never erase confirmed platform_inferred (especially excluded/flagged accounts) on unavailable refresh
      if (prevMeta?.provenance === 'platform_inferred') {
        const preserved: GeoMetadata = {
          ...prevMeta,
          accountId: resolvedAccId || prevMeta.accountId,
          handle: outcome.handle,
          negativeUntil: now + 6 * 3600_000,
          lastFailureAt: now,
          consecutiveFailures: (prevMeta.consecutiveFailures || 0) + 1,
        };
        enqueueGeoDbWrite(preserved);
        await flushGeoDbWrites();
        await publishGeoUpdates([toL1GeoEntry(preserved)]);
        await flushL1Persist();
        return;
      }
      const geo: GeoMetadata = {
        accountId: resolvedAccId,
        handle: outcome.handle,
        code: null,
        label: null,
        macroRegion: null,
        provenance: 'unknown',
        locationAccurate: null,
        rawProfileLocation: prevMeta?.rawProfileLocation ?? null,
        rawPlatformLocation: null,
        updatedAt: obsTs,
        nextRefreshAt: now + 6 * 3600_000,
        attempts: (prevMeta?.attempts || 0) + 1,
        negativeUntil: now + 6 * 3600_000,
        lastFailureAt: null,
        consecutiveFailures: 0,
      };
      enqueueGeoDbWrite(geo);
      await flushGeoDbWrites();
      await publishGeoUpdates([toL1GeoEntry(geo)]);
      await flushL1Persist();
      return;
    }

    if (outcome.outcome === 'temp_failure' || outcome.outcome === 'rate_limited') {
      const failures = ((prevMeta?.consecutiveFailures ?? existing?.consecutiveFailures) || 0) + (outcome.consecutiveFailures || 1);
      if (prevMeta?.provenance === 'platform_inferred') {
        const preserved: GeoMetadata = {
          ...prevMeta,
          accountId: resolvedAccId || prevMeta.accountId,
          handle: outcome.handle,
          lastFailureAt: now,
          consecutiveFailures: failures,
        };
        enqueueGeoDbWrite(preserved);
        await flushGeoDbWrites();
        await publishGeoUpdates([toL1GeoEntry(preserved)]);
        return;
      }
      const entry: L1GeoEntry = existing
        ? { ...existing, lastFailureAt: now, consecutiveFailures: failures }
        : {
            accountId: resolvedAccId,
            handle: outcome.handle,
            code: null,
            label: null,
            macroRegion: null,
            provenance: 'unknown',
            locationAccurate: null,
            updatedAt: obsTs,
            nextRefreshAt: 0,
            negativeUntil: null,
            lastFailureAt: now,
            consecutiveFailures: failures,
          };
      await publishGeoUpdates([entry]);
    }
  },
  onRateLimit: (backoffUntil, status) => {
    aboutRateLimitEvents++;
    rateLimitedUntil = Math.max(rateLimitedUntil, backoffUntil);
    void saveRateLimitUntilToStorage(rateLimitedUntil).catch(() => {});
    void addTelemetry('warn', 'collector', `AboutAccountQuery rate limit (${status}) paused country lookups until ${new Date(rateLimitedUntil).toISOString()}`).catch(() => {});
    void broadcastToXTabs('xalg:rate_limit_updated', {
      rateLimitedUntil,
      schedulerStats: scheduler.stats(),
    });
  },
});

if (typeof chrome !== 'undefined' && chrome.tabs?.onRemoved) {
  chrome.tabs.onRemoved.addListener((tabId) => scheduler.resetTab(tabId));
}

if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[PREFS_KEY]?.newValue) {
      prefsCache = changes[PREFS_KEY].newValue as UserPreferences;
    }
  });
}

async function getPrefs(): Promise<UserPreferences> {
  if (!prefsCache) {
    const [modernBert, sieve] = await Promise.all([hasBundledModernBert(), hasBundledSieve()]);
    const loaded = await loadPreferences(modernBert, sieve);
    prefsCache ??= loaded;
  }
  return prefsCache;
}

async function ensureOffscreen(): Promise<boolean> {
  if (typeof chrome.offscreen?.createDocument !== 'function') return false;
  offscreenCreating ??= (async () => {
    if (await chrome.offscreen.hasDocument()) return;
    await chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: 'Run local ONNX Runtime Web embeddings and content detectors in a Web Worker.',
    });
  })().finally(() => { offscreenCreating = null; });
  try {
    await offscreenCreating;
    return true;
  } catch {
    return false;
  }
}

async function askOffscreenML(payload: Record<string, unknown>, isObsolete?: () => boolean): Promise<any> {
  const ready = await ensureOffscreen();
  if (!ready) return { ok: false, error: 'Offscreen ML worker unavailable in this browser environment' };
  if (isObsolete?.()) return { ok: false, status: 'deferred' };
  try {
    return await chrome.runtime.sendMessage({ target: 'offscreen-ml', payload });
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Offscreen message failed' };
  }
}

async function broadcastToXTabs(type: string, payload?: unknown): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
    await Promise.allSettled(
      tabs.map((tab) => (tab.id ? chrome.tabs.sendMessage(tab.id, { type, payload }) : Promise.resolve()))
    );
  } catch {
    // ignore
  }
}

async function ensureAlarm(): Promise<void> {
  try {
    const existing = await chrome.alarms.get('x-algorithm-maintenance');
    if (!existing) {
      await chrome.alarms.create('x-algorithm-maintenance', { periodInMinutes: 5 });
    }
  } catch {
    // ignore
  }
}

void ensureAlarm();

chrome.runtime.onInstalled.addListener(() => {
  void ensureAlarm();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'x-algorithm-maintenance') return;
  const prefs = await getPrefs();
  await pruneStorage(prefs.engine.maxPoolAgeDays, prefs.engine.maxStoredPosts).catch(() => {});
  await pruneGeoMetadata(50_000, 120 * 86_400_000).catch(() => 0);
});

async function runIncrementalAnalysis(
  postsToAnalyze: PostCandidate[],
  prefs: UserPreferences,
  forceReanalyze = false
): Promise<{ analyzed: number; clustersUpdated: boolean }> {
  if (!postsToAnalyze.length) return { analyzed: 0, clustersUpdated: false };

  const [existingAnalyses, clusters, feedback, allPosts] = await Promise.all([
    getAnalysesMap(),
    getClusters(),
    getFeedbackEvents(150),
    getAllPosts(1000),
  ]);

  const targetModel =
    prefs.engine.performanceMode === 'lightweight'
      ? 'local-semantic-v1'
      : prefs.engine.modelChoice === POTION_MODEL ? 'local-semantic-v1' : prefs.engine.modelChoice;

  const customVecs = buildCustomInterestVectors(prefs.customInterests);
  const hashCounts = new Map<string, number>();

  for (const p of allPosts) {
    hashCounts.set(p.textHash, (hashCounts.get(p.textHash) || 0) + 1);
  }

  const positiveRagebaitVecs = feedback
    .filter((f) => f.type === 'mark_ragebait' && f.vector?.length)
    .map((f) => f.vector!);
  const negativeBenignVecs = feedback
    .filter((f) => f.type === 'correct_classification' && f.isNotRagebait && f.vector?.length)
    .map((f) => f.vector!);

  const pendingPosts = postsToAnalyze.filter(
    (p) => forceReanalyze || !existingAnalyses.has(p.id) || existingAnalyses.get(p.id)?.modelId !== targetModel
  );
  if (!pendingPosts.length) return { analyzed: 0, clustersUpdated: false };

  // Compute local vectors immediately; optionally enrich with ONNX embeddings in Balanced/Max mode
  let neuralMap = new Map<string, number[]>();
  if (targetModel !== 'local-semantic-v1') {
    const existingEmb = await getEmbeddingsForModel(targetModel);
    const missingForNeural = pendingPosts.filter((p) => !existingEmb.has(p.id)).slice(0, prefs.engine.batchSize || 12);
    if (missingForNeural.length) {
      const mlRes = await askOffscreenML({
        type: 'embed_batch',
        modelChoice: targetModel,
        preferWebGPU: prefs.engine.preferWebGPU,
        texts: missingForNeural.map((p) => p.text),
      });
      if (mlRes?.ok && Array.isArray(mlRes.result?.vectors)) {
        const toStore = missingForNeural.map((p, idx) => ({
          key: `${p.id}:${targetModel}`,
          postId: p.id,
          modelId: targetModel,
          dim: mlRes.result.vectors[idx]?.length || 384,
          vector: mlRes.result.vectors[idx] as number[],
          createdAt: Date.now(),
        }));
        await upsertEmbeddings(toStore);
        for (const rec of toStore) existingEmb.set(rec.postId, rec.vector);
      }
    }
    neuralMap = existingEmb;
  }

  const newAnalyses: SemanticAnalysis[] = [];
  const localVecCache = new Map<string, number[]>();

  for (const post of pendingPosts) {
    const neuralVec = neuralMap.get(post.id) || null;
    const analysis = analyzePostLocally({
      post,
      prefs,
      customInterestVecs: customVecs,
      clusters,
      recentHashCounts: hashCounts,
      authorRecentRagebaitCount: 0,
      feedbackPrototypes: { positiveRagebaitVecs, negativeBenignVecs },
      neuralVector: neuralVec,
      modelId: neuralVec ? targetModel : 'local-semantic-v1',
    });
    newAnalyses.push(analysis);
    localVecCache.set(post.id, neuralVec || encodeLocalSemanticVector(post.text));
  }

  await upsertAnalyses(newAnalyses);

  // Refresh emerging topic clusters periodically
  let clustersUpdated = false;
  if (pendingPosts.length >= 6 || !clusters.length) {
    for (const p of allPosts.slice(0, 450)) {
      if (!localVecCache.has(p.id)) {
        localVecCache.set(p.id, neuralMap.get(p.id) || encodeLocalSemanticVector(p.text));
      }
    }
    const nextClusters = discoverEmergingClusters({
      posts: allPosts.slice(0, 450),
      vectorsByPostId: localVecCache,
      existingClusters: clusters,
    });
    if (nextClusters.length) {
      await saveClusters(nextClusters);
      clustersUpdated = true;
    }
  }

  return { analyzed: newAnalyses.length, clustersUpdated };
}

const potionVectors = new Map<string, number[]>();
let potionRetryAfter = 0;
let potionBatch: Promise<void> | undefined;

async function enrichPotionRanking(
  posts: PostCandidate[], analyses: Map<string, SemanticAnalysis>,
  geoMap: Map<string, GeoMetadata>, prefs: UserPreferences,
) {
  if (!potionEnabled(prefs)) return;
  const interests = potionInterests(prefs);
  if (!interests.length) return;

  const definitions = interests.map(potionDefinition);
  const candidates: PostCandidate[] = [];
  for (const post of posts) {
    if (!analyses.has(post.id) || !post.text.trim()) continue;
    const geo = geoForPost(geoMap, post.authorId, post.authorHandle);
    const related = relatedLocationAuthors(post).map(({ id, handle }) => ({ handle, geo: geoForPost(geoMap, id, handle) }));
    if (evaluateHardFilters(post, geo, prefs, related)) continue;
    candidates.push(post);
    if (candidates.length === 40) break;
  }
  const postTexts = candidates.map((post) => post.text.slice(0, 3500));
  if (!potionBatch && Date.now() >= potionRetryAfter) {
    const missing = [...new Set([...definitions, ...postTexts])].filter((text) => !potionVectors.has(text));
    if (missing.length) {
      const texts = missing;
      potionBatch = (async () => {
        const response = await askOffscreenML({ type: 'embed_batch', modelChoice: POTION_MODEL, priority: -1, texts });
        const vectors: unknown = response?.result?.vectors;
        if (!response?.ok || !Array.isArray(vectors) || vectors.length !== texts.length ||
            !vectors.every((vector) => Array.isArray(vector) && vector.length === POTION_DIM && vector.every(Number.isFinite))) {
          potionRetryAfter = Date.now() + 30_000;
          return;
        }
        for (const [index, text] of texts.entries()) potionVectors.set(text, vectors[index]);
        for (const key of potionVectors.keys()) {
          if (potionVectors.size <= 256) break;
          potionVectors.delete(key);
        }
      })().catch(() => { potionRetryAfter = Date.now() + 30_000; }).finally(() => { potionBatch = undefined; });
    }
  }
  await potionBatch;
  for (const [index, post] of candidates.entries()) {
    const vector = potionVectors.get(postTexts[index]!);
    if (!vector) continue;
    const analysis = analyses.get(post.id)!;
    const potionInterestScores = interests.flatMap((interest, i) => {
      const definition = definitions[i]!;
      const anchor = potionVectors.get(definition);
      if (!anchor) return [];
      const relevance = scorePotionInterest(post.text, definition, vector, anchor);
      return relevance > 0 ? [{ id: interest.id, definition, relevance }] : [];
    });
    if (potionInterestScores.length) analyses.set(post.id, { ...analysis, potionInterestScores });
  }
}

async function computeFeedResponse(limit = 80, offset = 0) {
  const [prefs, posts, analyses, geoMap, learnedInterests, feedbackEvents, clusters] =
    await Promise.all([
      getPrefs(),
      getAllPosts(1500),
      getAnalysesMap(),
      readGeoMetadataMap(),
      getLearnedInterests(),
      getFeedbackEvents(200),
      getClusters(),
    ]);

  // Ensure every post in candidate pool has an up-to-date local analysis
  const missing = posts.filter((p) => !analyses.has(p.id));
  if (missing.length) {
    await runIncrementalAnalysis(missing.slice(0, 250), prefs);
    const freshAnalyses = await getAnalysesMap();
    for (const [k, v] of freshAnalyses.entries()) analyses.set(k, v);
  }

  if (limit > 0) await enrichPotionRanking(posts, analyses, geoMap, prefs);
  const { ranked, filtered, analyzedCount } = rankCandidatePool({
    posts,
    analyses,
    geoMap,
    prefs,
    learnedInterests,
    feedbackEvents,
  });

  if (filtered.length) {
    await saveFilteredLog(filtered.slice(0, 300)).catch(() => {});
  }

  const analytics = buildAnalyticsSummary({
    posts,
    analyses,
    geoMap,
    ranked,
    filtered,
    learnedInterests,
  });

  return {
    items: ranked.slice(offset, offset + limit),
    totalRanked: ranked.length,
    totalPool: posts.length,
    analyzedCount,
    filteredCount: filtered.length,
    clusters,
    analytics,
    prefs,
    rateLimitedUntil,
  };
}

function locationRulesActive(prefs: UserPreferences): boolean {
  return hasLocationExclusions(prefs.country) || prefs.country.unknownPolicy === 'hide';
}

async function preparePostLocations(posts: PostCandidate[], prefs: UserPreferences) {
  if (!locationRulesActive(prefs)) return new Map<string, { handle: string; geo: GeoMetadata | null }[]>();
  const subjects = new Map(posts.map((post) => [post.id, [
    { id: post.authorId, handle: post.authorHandle }, ...relatedLocationAuthors(post),
  ]]));
  const geoMap = await getGeoMetadataForAccounts([...subjects.values()].flat());
  return new Map([...subjects].map(([id, authors]) => [id, authors.map((author) => ({
    handle: author.handle, geo: geoForPost(geoMap, author.id, author.handle),
  }))]));
}

function handlesNeedingLocation(
  subjects: { handle: string; geo: GeoMetadata | null }[], prefs: UserPreferences,
  now: number, checkedHandles: Set<string>,
): string[] {
  if (!prefs.country.lookupPlatformMetadata) return [];
  return [...new Set(subjects.filter(({ handle, geo }) =>
    /^[a-z0-9_]{1,15}$/.test(handle) && handle !== 'unknown' && !checkedHandles.has(handle) &&
    (geo?.provenance !== 'platform_inferred' || geo.nextRefreshAt <= now)
  ).map(({ handle }) => handle))];
}

function hasFreshLocationBlock(
  subjects: { handle: string; geo: GeoMetadata | null }[], prefs: UserPreferences, now: number,
): boolean {
  return subjects.some(({ geo }) => geo?.provenance === 'platform_inferred' &&
    geo.nextRefreshAt > now && Boolean(locationBlock(geo, prefs)));
}

function mergeLiveContent(post: PostCandidate, stored?: PostCandidate): PostCandidate {
  if (!stored || stored.authorHandle !== post.authorHandle) return post;
  const textPrefix = post.text.replace(/(?:\.{3}|…)\s*$/, '');
  const matches = post.text === stored.text || (!post.text && !stored.text) ||
    (textPrefix !== post.text && stored.text.startsWith(textPrefix));
  return matches ? { ...mergePostCandidate(stored, post), isPromoted: post.isPromoted } : post;
}

function contentFingerprint(post: PostCandidate, detector: 'ragebait' | 'ai'): string {
  return JSON.stringify([post.textHash, post.authorHandle, post.quotedPost?.id ?? null,
    ...(detector === 'ai' ? [post.language, Boolean(post.aiMediaDisclosed), photosForAiDetection(post)] : [])]);
}

async function postCorrections(posts: PostCandidate[], detector: 'ragebait' | 'ai'): Promise<Set<string>> {
  const feedback = await getContentFeedback(posts.map((post) => `${detector}:${post.id}`)).catch(() => null);
  return new Set(posts.filter((post) => {
    const row = feedback?.get(`${detector}:${post.id}`);
    return row?.action === 'allow' && row.fingerprint === contentFingerprint(post, detector);
  }).map((post) => post.id));
}

function applyAiDisclosure(post: PostCandidate, prefs: UserPreferences, verdict: FilterEvaluation, allowed: Set<string>): void {
  if (!prefs.filters.hideAiGeneratedContent || !verdict.passed || allowed.has(post.id) ||
      prefs.accountOverrides[post.authorHandle]?.mode === 'whitelist_bypass') return;
  const disclosure = disclosedAiReason(post);
  if (!disclosure) return;
  verdict.passed = false;
  verdict.collapseReason = null;
  verdict.reasons = [disclosure];
  verdict.primaryCategory = 'spam_safety';
  verdict.detector = 'ai';
}

function batchContentFilter(posts: PostCandidate[], prefs: UserPreferences, trackRepetition = false) {
  const topicsEnabled = needsTopicContentCheck(prefs);
  const specialEnabled = needsSpecialContentCheck(prefs.filters);
  const ragebaitEnabled = needsRagebaitContentCheck(prefs);
  const recentHashCounts = new Map<string, number>();
  if (topicsEnabled || specialEnabled || ragebaitEnabled) {
    for (const post of posts) {
      if (trackRepetition && post.text.trim().length >= 24) {
        const ids = observedCopies.get(post.textHash) ?? new Set<string>();
        if (ids.size < 8) ids.add(post.canonicalId || post.id);
        observedCopies.delete(post.textHash);
        observedCopies.set(post.textHash, ids);
        recentHashCounts.set(post.textHash, ids.size);
      } else {
        recentHashCounts.set(post.textHash, (recentHashCounts.get(post.textHash) ?? 0) + 1);
      }
    }
    while (observedCopies.size > 1000) observedCopies.delete(observedCopies.keys().next().value!);
  }
  let analysisInputs: ReturnType<typeof loadInputs> | undefined;
  async function loadInputs() {
    const exact = ragebaitEnabled ? postCorrections(posts, 'ragebait') : Promise.resolve(new Set<string>());
    if (ragebaitEnabled && !recentContentFeedback) {
      recentContentFeedback = getRecentContentFeedback(80).catch(() => {
        recentContentFeedback = undefined;
        return [];
      });
    }
    const [clusters, allow, recent] = await Promise.all([
      topicsEnabled ? getClusters().catch(() => []) : [], exact, ragebaitEnabled ? recentContentFeedback : undefined,
    ]);
    const byText = new Map<string, NonNullable<typeof recent>[number]>();
    for (const row of recent ?? []) {
      if (row.detector !== 'ragebait' || !row.vector) continue;
      const key = JSON.parse(row.fingerprint)[0] as string;
      if (!byText.has(key)) byText.set(key, row);
    }
    return {
      clusters, allow, customInterestVecs: topicsEnabled ? buildCustomInterestVectors(prefs.customInterests) : [],
      feedbackPrototypes: {
        positiveRagebaitVecs: [...byText.values()].flatMap((row) => row.action !== 'allow' && row.vector ? [row.vector] : []),
        negativeBenignVecs: [...byText.values()].flatMap((row) => row.action === 'allow' && row.vector ? [row.vector] : []),
      },
    };
  }
  return async (post: PostCandidate) => {
    const specialFlags = specialEnabled ? detectSpecialFlags(post, recentHashCounts) : undefined;
    const direct = evaluateContentFilters({ post, prefs, specialFlags });
    const ragebaitCandidate = ragebaitEnabled && mightContainRagebait(post);
    if (!direct.passed || !topicsEnabled && !ragebaitCandidate) return direct;
    analysisInputs ??= loadInputs();
    const inputs = await analysisInputs;
    if (inputs.allow.has(post.id) && !topicsEnabled) return direct;
    const analysis = topicsEnabled
      ? analyzePostLocally({ post, prefs, ...inputs, recentHashCounts, authorRecentRagebaitCount: 0 })
      : { topics: [], ragebait: assessRagebait({
        post, postLocalVector: encodeLocalSemanticVector(post.text), recentHashCount: recentHashCounts.get(post.textHash) ?? 1,
        authorRecentRagebaitCount: 0, settings: prefs.ragebait, feedbackPrototypes: inputs.feedbackPrototypes,
      }) };
    return evaluateContentFilters({ post, analysis, prefs, direct, allowRagebait: inputs.allow.has(post.id) });
  };
}

async function planFeedCountries(posts: PostCandidate[], prefs: UserPreferences, checkedHandles: Set<string>): Promise<FeedCountryPlan | null> {
  if (!posts.length || !prefs.filterEnabled || !locationRulesActive(prefs)) return null;
  const subjectsByPost = await preparePostLocations(posts, prefs);
  const now = Date.now();
  const result: FeedCountryPlan = { rules: JSON.stringify(prefs.country), filterRules: liveFilterSettings(prefs), ready: [], lookupHandles: [], retryAt: rateLimitedUntil, blocked: [] };
  const evaluateContent = batchContentFilter(posts, prefs);
  const aiAllowed = prefs.filters.hideAiGeneratedContent ? await postCorrections(posts, 'ai') : new Set<string>();
  const missing = new Set<string>();
  for (const post of posts) {
    const subjects = subjectsByPost.get(post.id) ?? [];
    const [primary, ...related] = subjects;
    const verdict = evaluateHardFilters(post, primary?.geo ?? null, prefs, related);
    if (verdict && verdict.primaryCategory !== 'country') continue;
    const lookups = verdict && hasFreshLocationBlock(subjects, prefs, now) ? [] : handlesNeedingLocation(subjects, prefs, now, checkedHandles);
    for (const handle of lookups) missing.add(handle);
    if (!lookups.length) {
      let validUntil = now + 60_000;
      for (const { geo } of subjects) {
        if (geo?.nextRefreshAt && geo.nextRefreshAt > now) validUntil = Math.min(validUntil, geo.nextRefreshAt);
      }
      if (!verdict) {
        const content = await evaluateContent(post);
        applyAiDisclosure(post, prefs, content, aiAllowed);
        if (content.passed && !content.collapseReason) result.ready.push({
          id: post.id, signature: feedContentSignature(post), identity: feedCountryIdentity(post), validUntil,
        });
        continue;
      }
      result.blocked.push({ id: post.id, identity: feedCountryIdentity(post), reason: verdict.reasons[0]!, validUntil });
    }
  }
  result.lookupHandles = [...missing];
  return result;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const type = message?.type;
  if (!type || message?.target) return false;
  if (type === 'xalg:model_manager') {
    // Content scripts and web pages cannot install or remove model files.
    if (!sender.url?.startsWith(chrome.runtime.getURL('popup.html'))) return false;
    const command = message.payload as ModelCommand;
    const handle = async () => {
      if (typeof chrome.offscreen?.createDocument === 'function') {
        if (!await ensureOffscreen()) return { ok: false, error: 'Could not open the model installer' };
        return chrome.runtime.sendMessage({ target: 'offscreen-models', command });
      }
      return modelCommand(command);
    };
    void handle().then(sendResponse, (error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Model storage unavailable' }));
    return true;
  }

  (async () => {
    const prefs = await getPrefs();
    const tabId = sender.tab?.id ?? 0;

    if (type === 'xalg:get_bootstrap') {
      await ensureL1Hydrated();
      swL1Cache.setProtectedCountry(prefs.country);
      swL0Blocked.recompute(prefs.country, swL1Cache);
      if (tabId >= 0) scheduler.resetTab(tabId);
      return {
        ok: true,
        prefs,
        tuples: encodeL1Tuples(swL1Cache.values(), 8000, prefs.country),
        l0Pairs: swL0Blocked.exportPairs(),
        swEpoch: SW_INSTANCE_EPOCH,
        l0Revision: ++swL0Revision,
        prefsRevision: swPrefsRevision,
        ruleSig: countryRuleSignature(prefs.country),
        l1Revision,
        rateLimitedUntil,
        schedulerStats: scheduler.stats(),
      };
    }

    if (type === 'xalg:get_sw_diagnostics') {
      return {
        ok: true,
        l1Size: swL1Cache.size,
        l1Revision,
        l1HydrateMs,
        rateLimitedUntil,
        timelineRateLimitUntil,
        l2CacheHits,
        aboutRateLimitEvents,
        otherRateLimitEvents,
        nativeAboutEvents,
        scheduler: scheduler.stats(),
        idbTransactions: getIdbTransactionCount(),
      };
    }

    if (type === 'xalg:enqueue_geo_lookups') {
      await ensureL1Hydrated();
      if (!prefs.filterEnabled || !prefs.country.lookupPlatformMetadata) {
        return { ok: true, queued: 0, stats: scheduler.stats() };
      }
      const items = (message.payload?.items || []) as Array<{ handle: string; accountId?: string; priority?: LookupPriority; hits?: number }>;
      const generation = Number(message.payload?.generation) || 1;
      const sessionEpoch = typeof message.payload?.sessionEpoch === 'string' ? message.payload.sessionEpoch : undefined;
      const now = Date.now();
      await rehydrateMissingFromL2(
        items.map((i) => ({ id: i.accountId, handle: i.handle })),
        prefs.country,
        now,
        items.some((i) => i.priority === 'stale'),
      );
      const filtered: Array<{ handle: string; accountId?: string; priority: LookupPriority; hits?: number; tabId: number; generation: number; sessionEpoch?: string }> = [];
      for (const item of items) {
        const handle = String(item.handle || '').toLowerCase();
        if (!handle) continue;
        const prio: LookupPriority =
          item.priority === 'viewport' ? 'viewport' : item.priority === 'stale' ? 'stale' : 'batch';
        if (prio === 'stale') {
          const cdKey = item.accountId && /^\d+$/.test(item.accountId) ? item.accountId : handle;
          if (!canAttemptStaleRevalidate(cdKey, now)) continue;
        }
        const cls = swL1Cache.classify(item.accountId, handle, prefs.country, now);
        if (cls.needsLookup) {
          if (prio === 'stale') {
            const cdKey = item.accountId && /^\d+$/.test(item.accountId) ? item.accountId : handle;
            noteStaleRevalidate(cdKey, now);
          }
          filtered.push({
            handle,
            accountId: item.accountId,
            priority: prio,
            hits: item.hits,
            tabId,
            generation,
            sessionEpoch,
          });
        }
      }
      const queued = scheduler.enqueue(filtered);
      return { ok: true, queued, stats: scheduler.stats() };
    }

    if (type === 'xalg:cancel_tab_lookups') {
      const sessionEpoch = typeof message.payload?.sessionEpoch === 'string'
        ? message.payload.sessionEpoch
        : undefined;
      if (message.payload?.reset && !sessionEpoch) {
        scheduler.resetTab(tabId);
      } else {
        const generation = message.payload?.generation !== undefined ? Number(message.payload.generation) : undefined;
        scheduler.cancelTab(tabId, generation, sessionEpoch);
      }
      return { ok: true };
    }

    if (type === 'xalg:native_about_started') {
      nativeAboutEvents++;
      const reqId = typeof message.payload?.requestId === 'string' && message.payload.requestId
        ? message.payload.requestId
        : `nat_${Date.now()}_${nativeAboutEvents}`;
      scheduler.beginNativeRequest(reqId, 12_000, 30_000);
      void broadcastToXTabs('xalg:rate_limit_updated', {
        rateLimitedUntil,
        schedulerStats: scheduler.stats(),
      });
      return { ok: true, schedulerStats: scheduler.stats() };
    }

    if (type === 'xalg:native_about_finished') {
      const reqId = typeof message.payload?.requestId === 'string' ? message.payload.requestId : '';
      const status = Number(message.payload?.status) || 0;
      if (reqId) {
        scheduler.endNativeRequest(reqId, status >= 200 && status < 300 ? 6_000 : 10_000);
      }
      void broadcastToXTabs('xalg:rate_limit_updated', {
        rateLimitedUntil,
        schedulerStats: scheduler.stats(),
      });
      return { ok: true, schedulerStats: scheduler.stats() };
    }

    if (type === 'xalg:ingest_timeline_bg') {
      await ensureL1Hydrated();
      const {
        posts = [],
        accounts = [],
        preBlocked = [],
        unknownAuthors = [],
        staleAuthors = [],
        observedAt,
        source = 'for_you',
        generation = 1,
      } = (message.payload || {}) as {
        posts: PostCandidate[];
        accounts: AccountProfile[];
        preBlocked: Array<{
          postId: string;
          authorHandle: string;
          authorName?: string;
          textSnippet?: string;
          reason: string;
          category: FilteredPostRecord['category'];
          matchedHandle?: string;
          matchedLocationCode?: string | null;
          matchedLocationLabel?: string | null;
          matchedProvenance?: GeoMetadata['provenance'];
        }>;
        unknownAuthors: Array<{ id: string; handle: string }>;
        staleAuthors?: Array<{ id: string; handle: string }>;
        observedAt?: number;
        source?: FeedSource;
        generation?: number;
      };
      const obsTs = typeof observedAt === 'number' && observedAt > 0 ? observedAt : Date.now();

      // Deduplicate post DB writes by postId + content/engagement signature
      const toUpsert: PostCandidate[] = [];
      for (const post of posts) {
        const sig = `${post.textHash}|${post.isFollowing}|${post.isMutual}|${post.isPromoted}|${post.metrics.likes}`;
        const prev = ingestedPostSignatures.get(post.id);
        if (prev?.sig === sig) continue;
        ingestedPostSignatures.delete(post.id);
        ingestedPostSignatures.set(post.id, {
          sig,
          fromGraphql: true,
          textLen: post.text.length,
          isPromoted: Boolean(post.isPromoted),
        });
        while (ingestedPostSignatures.size > 2000) {
          ingestedPostSignatures.delete(ingestedPostSignatures.keys().next().value!);
        }
        toUpsert.push(post);
      }

      const geoUpdates: GeoMetadata[] = [];
      if (accounts.length) {
        await upsertAccounts(accounts).catch(() => {});
        const now = Date.now();
        const missingFromSwL1 = accounts.filter((acc) => !swL1Cache.peek(acc.id, acc.handle) && (acc.platformLocation || acc.selfReportedLocation));
        const dbExisting = missingFromSwL1.length
          ? await getGeoMetadataForAccounts(missingFromSwL1).catch(() => new Map<string, GeoMetadata>())
          : new Map<string, GeoMetadata>();
        for (const acc of accounts) {
          const prevSw = swL1Cache.peek(acc.id, acc.handle);
          const dbPrev = prevSw ? null : geoForPost(dbExisting, acc.id, acc.handle);
          const prevGeo = dbPrev ?? (prevSw ? { ...prevSw, rawProfileLocation: null, rawPlatformLocation: null, attempts: 1 } : null);
          const accObsTs =
            typeof acc.updatedAt === 'number' && acc.updatedAt > 0 && Math.abs(obsTs - acc.updatedAt) < 10_000
              ? acc.updatedAt
              : obsTs;
          let platformChanged = false;
          if (acc.platformLocation) {
            const resolved = resolvePlatformLocation(acc.platformLocation);
            const nextAccurate = typeof acc.locationAccurate === 'boolean' ? acc.locationAccurate : null;
            platformChanged = Boolean(
              !prevGeo ||
                prevGeo.provenance !== 'platform_inferred' ||
                prevGeo.nextRefreshAt <= now ||
                prevGeo.code !== resolved.code ||
                prevGeo.label !== resolved.label ||
                prevGeo.locationAccurate !== nextAccurate ||
                prevGeo.handle !== acc.handle.toLowerCase(),
            );
          }
          const profileChanged = Boolean(
            acc.selfReportedLocation &&
              (!prevGeo || prevGeo.provenance === 'unknown') &&
              !prevGeo?.negativeUntil,
          );
          if (platformChanged || profileChanged) {
            const candidate = buildGeoMetadata({
              accountId: acc.id,
              handle: acc.handle,
              platformLocation: acc.platformLocation,
              locationAccurate: acc.locationAccurate,
              profileLocation: acc.selfReportedLocation,
              refreshDays: prefs.country.refreshDays,
              previous: prevGeo,
              observedAt: accObsTs,
            });
            const reconciled = reconcileGeoMetadata(candidate, prevGeo);
            if (
              !prevGeo ||
              reconciled.code !== prevGeo.code ||
              reconciled.provenance !== prevGeo.provenance ||
              reconciled.locationAccurate !== prevGeo.locationAccurate ||
              reconciled.macroRegion !== prevGeo.macroRegion ||
              reconciled.handle !== prevGeo.handle ||
              reconciled.accountId !== prevGeo.accountId ||
              reconciled.updatedAt > prevGeo.updatedAt
            ) {
              geoUpdates.push(reconciled);
            }
          }
        }
      }

      if (toUpsert.length) await upsertPosts(toUpsert).catch(() => {});
      if (geoUpdates.length) {
        await upsertGeoMetadata(geoUpdates).catch(() => {});
        await publishGeoUpdates(geoUpdates.map(toL1GeoEntry));
      }

      if (preBlocked.length) {
        const now = Date.now();
        void saveFilteredLog(
          preBlocked.map((b) => ({
            postId: b.postId,
            authorHandle: b.authorHandle,
            ...(b.authorName ? { authorName: b.authorName } : {}),
            ...(b.textSnippet ? { textSnippet: b.textSnippet } : {}),
            reasons: [b.reason],
            category: b.category,
            sources: [source],
            timestamp: now,
            ...(b.matchedHandle ? { matchedHandle: b.matchedHandle } : {}),
            ...(b.matchedLocationCode !== undefined ? { matchedLocationCode: b.matchedLocationCode } : {}),
            ...(b.matchedLocationLabel !== undefined ? { matchedLocationLabel: b.matchedLocationLabel } : {}),
            ...(b.matchedProvenance ? { matchedProvenance: b.matchedProvenance } : {}),
            blockedStage: 'pre_render' as const,
          })),
        ).catch(() => {});
      }

      const sessionEpoch = typeof (message.payload as any)?.sessionEpoch === 'string'
        ? String((message.payload as any).sessionEpoch)
        : undefined;

      if (prefs.filterEnabled && prefs.country.lookupPlatformMetadata && (unknownAuthors.length || staleAuthors.length)) {
        const now = Date.now();
        const combined = [...unknownAuthors, ...staleAuthors];
        await rehydrateMissingFromL2(combined, prefs.country, now, staleAuthors.length > 0);

        const queueItems: Array<{ handle: string; accountId?: string; priority: LookupPriority; hits?: number; tabId: number; generation: number; sessionEpoch?: string }> = [];

        if (unknownAuthors.length) {
          // Skip country lookups for posts already excluded by deterministic content filters,
          // and weight repeating authors across eligible posts.
          const allParsedHandles = new Set<string>();
          const eligibleHandles = new Set<string>();
          const eligibleHits = new Map<string, number>();
          for (const post of posts) {
            const postHandles = [post.authorHandle, ...relatedLocationAuthors(post).map((a) => a.handle)]
              .map((h) => String(h || '').toLowerCase())
              .filter(Boolean);
            for (const h of postHandles) allParsedHandles.add(h);
            const bypassed = prefs.accountOverrides[post.authorHandle]?.mode === 'whitelist_bypass';
            const detExcluded = !bypassed && (
              evaluateDeterministicContentRules(post, prefs).length > 0 ||
              Boolean(prefs.filters.hideAiGeneratedContent && disclosedAiReason(post))
            );
            if (!detExcluded) {
              for (const h of postHandles) {
                eligibleHandles.add(h);
                eligibleHits.set(h, (eligibleHits.get(h) || 0) + 1);
              }
            }
          }

          for (const a of unknownAuthors) {
            const h = String(a.handle || '').toLowerCase();
            if (!h) continue;
            if (allParsedHandles.has(h) && !eligibleHandles.has(h)) continue;
            if (swL1Cache.classify(a.id, h, prefs.country, now).needsLookup) {
              queueItems.push({
                handle: h,
                accountId: a.id,
                priority: 'batch',
                hits: eligibleHits.get(h) || 1,
                tabId,
                generation,
                sessionEpoch,
              });
            }
          }
        }

        if (staleAuthors.length) {
          let addedStale = 0;
          for (const s of staleAuthors) {
            if (addedStale >= 4) break;
            const h = String(s.handle || '').toLowerCase();
            if (!h) continue;
            const cdKey = s.id && /^\d+$/.test(s.id) ? s.id : h;
            if (!canAttemptStaleRevalidate(cdKey, now)) continue;
            if (swL1Cache.classify(s.id, h, prefs.country, now).needsLookup) {
              noteStaleRevalidate(cdKey, now);
              queueItems.push({
                handle: h,
                accountId: s.id,
                priority: 'stale',
                hits: 1,
                tabId,
                generation,
                sessionEpoch,
              });
              addedStale++;
            }
          }
        }

        if (queueItems.length) scheduler.enqueue(queueItems);
      }

      return { ok: true, upserted: toUpsert.length };
    }

    if (type === 'xalg:evaluate_content_batch') {
      await ensureL1Hydrated();
      const incoming = ((message.payload?.posts || []) as PostCandidate[]).slice(0, 40);
      const includeCountryFallback = Boolean(message.payload?.includeCountryFallback);
      if (!incoming.length || !prefs.filterEnabled) return { ok: true, decisions: [] };

      // Skip redundant IDB upserts when rich GraphQL ingestion already persisted this post
      const toUpsert: PostCandidate[] = [];
      for (const post of incoming) {
        const sig = `${post.textHash}|${post.isFollowing}|${post.isMutual}|${post.isPromoted}|${post.metrics.likes}`;
        const prev = ingestedPostSignatures.get(post.id);
        if (prev?.fromGraphql && post.text.length <= prev.textLen && Boolean(post.isPromoted) === prev.isPromoted) {
          continue;
        }
        if (prev?.sig !== sig) {
          ingestedPostSignatures.delete(post.id);
          ingestedPostSignatures.set(post.id, {
            sig,
            fromGraphql: prev?.fromGraphql ?? false,
            textLen: post.text.length,
            isPromoted: Boolean(post.isPromoted),
          });
          while (ingestedPostSignatures.size > 2000) {
            ingestedPostSignatures.delete(ingestedPostSignatures.keys().next().value!);
          }
          toUpsert.push(post);
        }
      }
      if (toUpsert.length) {
        void upsertPosts(toUpsert).catch(() => {});
      }

      const aiEnabled = prefs.filters.hideAiGeneratedContent;
      const topicsEnabled = needsTopicContentCheck(prefs);
      const ragebaitEnabled = needsRagebaitContentCheck(prefs);
      const relationshipEnabled = prefs.filters.relationshipFilter !== 'all';
      const ids = incoming
        .filter((post) => aiEnabled || topicsEnabled || relationshipEnabled || (ragebaitEnabled && mightContainRagebait(post)))
        .map((post) => post.id);
      const stored = ids.length ? await getPostsById(ids).catch(() => []) : [];
      const records = new Map(stored.flatMap((post) => post ? [[post.id, post]] : []));
      const posts = incoming.map((post) => mergeLiveContent(post, records.get(post.id)));
      const evaluateContent = batchContentFilter(posts, prefs, true);
      const aiAllowed = prefs.filters.hideAiGeneratedContent ? await postCorrections(posts, 'ai') : new Set<string>();
      const preRenderCfg = extractPreRenderConfig(prefs, swPrefsRevision);
      const decisions = [];
      const filtered: FilteredPostRecord[] = [];
      const now = Date.now();

      for (const post of posts) {
        const handle = post.authorHandle;
        const hardRes = evaluatePostPreRender(
          {
            id: post.id,
            isPromoted: post.isPromoted,
            authors: [{ id: post.authorId, handle }, ...relatedLocationAuthors(post)],
          },
          preRenderCfg,
          swL1Cache,
          now,
          swL0Blocked,
        );
        let verdict: FilterEvaluation | null = null;
        if (hardRes.verdict === 'block_ad' || hardRes.verdict === 'block_account' || hardRes.verdict === 'block_country') {
          verdict = {
            passed: false,
            collapseReason: null,
            reasons: [hardRes.reason || 'Blocked'],
            primaryCategory:
              hardRes.verdict === 'block_country' ? 'country' : hardRes.verdict === 'block_account' ? 'account' : 'spam_safety',
          };
        } else if (hardRes.verdict === 'withhold_strict' && includeCountryFallback) {
          verdict = {
            passed: false,
            collapseReason: null,
            reasons: [hardRes.reason || 'Awaiting country verification'],
            primaryCategory: 'country',
          };
        }

        if (!verdict) {
          verdict = await evaluateContent(post);
        }
        applyAiDisclosure(post, prefs, verdict, aiAllowed);
        decisions.push({
          id: post.id,
          keep: verdict.passed,
          reasons: verdict.reasons,
          collapseReason: verdict.collapseReason,
          category: verdict.primaryCategory,
          detector: verdict.detector,
        });
        const recordCategory = verdict.primaryCategory ?? (verdict.detector === 'ragebait' ? 'ragebait' : null);
        if (recordCategory) {
          filtered.push({
            postId: post.id,
            authorHandle: handle,
            ...(recordCategory === 'country' ? {
              authorName: post.authorName,
              textSnippet: post.text.replace(/\s+/g, ' ').trim().slice(0, 220),
              ...(hardRes.matchedAuthor ? {
                matchedHandle: hardRes.matchedAuthor.handle,
                matchedLocationCode: hardRes.matchedAuthor.code,
                matchedLocationLabel: hardRes.matchedAuthor.label,
                matchedProvenance: hardRes.matchedAuthor.provenance,
              } : {}),
              blockedStage: includeCountryFallback ? 'fallback' as const : 'dom_live' as const,
            } : {}),
            reasons: verdict.collapseReason ? [verdict.collapseReason] : verdict.reasons,
            category: recordCategory,
            ...(verdict.detector && recordCategory !== 'country' && recordCategory !== 'account' ? {
              detector: verdict.detector,
              contentFingerprint: contentFingerprint(post, verdict.detector),
              textSnippet: post.text.slice(0, 220),
            } : {}),
            sources: post.sources,
            timestamp: now,
          });
        }
      }
      if (filtered.length) void saveFilteredLog(filtered).catch(() => {});
      return { ok: true, decisions };
    }

    if (type === 'xalg:ingest_timeline') {
      await ensureL1Hydrated();
      const { posts = [], accounts = [] } = message.payload as {
        posts: PostCandidate[];
        accounts: AccountProfile[];
      };
      const changedHandles = new Set<string>();
      const changedPostIds = new Set<string>();
      const changedLocationPostIds = new Set<string>();
      if (accounts.length) {
        await upsertAccounts(accounts);
        // Update self-reported geo conservatively for accounts without platform_inferred
        const existingGeo = await getGeoMetadataForAccounts(accounts);
        const geoUpdates: GeoMetadata[] = [];
        for (const acc of accounts) {
          const prev = geoForPost(existingGeo, acc.id, acc.handle);
          const platformChanged = Boolean(acc.platformLocation && (
            prev?.rawPlatformLocation !== acc.platformLocation || prev?.locationAccurate !== acc.locationAccurate ||
            prev.nextRefreshAt <= Date.now()
          ));
          const profileChanged = prev?.provenance !== 'platform_inferred' && acc.selfReportedLocation &&
            acc.selfReportedLocation !== prev?.rawProfileLocation;
          if (platformChanged || profileChanged) {
            const candidate = buildGeoMetadata({
              accountId: acc.id,
              handle: acc.handle,
              platformLocation: acc.platformLocation,
              locationAccurate: acc.locationAccurate,
              profileLocation: acc.selfReportedLocation,
              refreshDays: prefs.country.refreshDays,
              previous: prev,
            });
            const reconciled = reconcileGeoMetadata(candidate, prev);
            if (
              !prev ||
              reconciled.code !== prev.code ||
              reconciled.provenance !== prev.provenance ||
              reconciled.locationAccurate !== prev.locationAccurate ||
              reconciled.macroRegion !== prev.macroRegion ||
              reconciled.handle !== prev.handle ||
              reconciled.accountId !== prev.accountId ||
              reconciled.rawPlatformLocation !== prev.rawPlatformLocation ||
              reconciled.rawProfileLocation !== prev.rawProfileLocation
            ) {
              changedHandles.add(acc.handle);
              geoUpdates.push(reconciled);
            }
          }
        }
        if (geoUpdates.length) {
          await upsertGeoMetadata(geoUpdates);
          await publishGeoUpdates(geoUpdates.map(toL1GeoEntry));
        }
      }

      const checked = new Set<string>(Array.isArray(message.payload.checkedHandles)
        ? message.payload.checkedHandles.slice(0, 400) : []);
      const [updated, countryPlan] = await Promise.all([
        upsertPosts(posts), message.payload.planCountries ? planFeedCountries(posts, prefs, checked) : null,
      ]);
      for (const { previous, post } of updated) {
        if (previous && feedCountryIdentity(previous) !== feedCountryIdentity(post)) changedLocationPostIds.add(post.id);
        if (!previous || previous.authorId !== post.authorId || previous.text !== post.text ||
            previous.language !== post.language || previous.isFollowing !== post.isFollowing ||
            previous.isMutual !== post.isMutual || previous.isPromoted !== post.isPromoted ||
            feedCountryIdentity(previous) !== feedCountryIdentity(post)) {
          changedPostIds.add(post.id);
        }
      }
      return { ok: true, ingested: posts.length, changedHandles: [...changedHandles], changedPostIds: [...changedPostIds], changedLocationPostIds: [...changedLocationPostIds], countryPlan };
    }

    if (type === 'xalg:ingest_about_account') {
      await ensureL1Hydrated();
      const { accountId, handle, accountBasedIn, locationAccurate, observedAt } = message.payload || {};
      if (typeof handle !== 'string' || !/^[a-z0-9_]{1,15}$/i.test(handle) ||
          typeof accountBasedIn !== 'string' || !accountBasedIn.trim()) return { ok: false };
      const obsTs = typeof observedAt === 'number' && observedAt > 0 ? observedAt : Date.now();
      const existingGeo = await getGeoMetadataForAccounts([{ id: String(accountId || ''), handle }]);
      const prev = geoForPost(existingGeo, String(accountId || ''), handle);
      const swPrev = swL1Cache.get(accountId ? String(accountId) : null, handle);
      const prevMerged = prev ?? (swPrev ? { ...swPrev, rawProfileLocation: null, rawPlatformLocation: null, attempts: 1 } : null);
      const geo = buildGeoMetadata({
        accountId: accountId || prevMerged?.accountId || 'handle:' + handle.toLowerCase(),
        handle,
        platformLocation: accountBasedIn,
        locationAccurate: typeof locationAccurate === 'boolean' ? locationAccurate : null,
        profileLocation: prevMerged?.rawProfileLocation,
        refreshDays: prefs.country.refreshDays,
        previous: prevMerged,
        observedAt: obsTs,
      });
      const reconciled = reconcileGeoMetadata(geo, prevMerged);
      enqueueGeoDbWrite(reconciled);
      await flushGeoDbWrites();
      await publishGeoUpdates([toL1GeoEntry(reconciled)]);
      await flushL1Persist();
      const changed =
        !prevMerged ||
        prevMerged.code !== reconciled.code ||
        prevMerged.provenance !== reconciled.provenance ||
        prevMerged.locationAccurate !== reconciled.locationAccurate ||
        prevMerged.handle !== reconciled.handle;
      const handles = new Set<string>();
      if (changed) {
        if (reconciled.handle) handles.add(reconciled.handle);
        if (prevMerged?.handle) handles.add(prevMerged.handle);
      }
      return { ok: true, geo: reconciled, changedHandles: Array.from(handles) };
    }

    if (type === 'xalg:ingest_account_profile') {
      await ensureL1Hydrated();
      const acc = message.payload as AccountProfile;
      const obsTs = typeof acc.updatedAt === 'number' && acc.updatedAt > 0 ? acc.updatedAt : Date.now();
      await upsertAccounts([acc]);
      const prev = geoForPost(await getGeoMetadataForAccounts([acc]), acc.id, acc.handle);
      const swPrev = swL1Cache.get(acc.id, acc.handle);
      const prevMerged = prev ?? (swPrev ? { ...swPrev, rawProfileLocation: null, rawPlatformLocation: null, attempts: 1 } : null);
      const resolvedPlatform = acc.platformLocation ? resolvePlatformLocation(acc.platformLocation) : null;
      const platformUpdated = Boolean(
        acc.platformLocation &&
          (!prevMerged ||
            prevMerged.provenance !== 'platform_inferred' ||
            prevMerged.code !== resolvedPlatform?.code ||
            prevMerged.label !== resolvedPlatform?.label ||
            prevMerged.locationAccurate !== (acc.locationAccurate ?? null)),
      );
      const profileUpdated = Boolean(
        acc.selfReportedLocation &&
          acc.selfReportedLocation !== prevMerged?.rawProfileLocation &&
          prevMerged?.provenance !== 'platform_inferred',
      );
      if (!platformUpdated && !profileUpdated) return { ok: true };
      const geo = buildGeoMetadata({
        accountId: acc.id,
        handle: acc.handle,
        platformLocation: platformUpdated ? acc.platformLocation : undefined,
        locationAccurate: platformUpdated ? acc.locationAccurate : undefined,
        profileLocation: acc.selfReportedLocation,
        refreshDays: prefs.country.refreshDays,
        previous: prevMerged,
        observedAt: obsTs,
      });
      const reconciled = reconcileGeoMetadata(geo, prevMerged);
      enqueueGeoDbWrite(reconciled);
      await publishGeoUpdates([toL1GeoEntry(reconciled)]);
      return { ok: true, geo: reconciled, changedHandles: [reconciled.handle] };
    }

    if (type === 'xalg:rate_limit') {
      const opName = String(message.payload?.opName || 'API');
      const retryAt = Number(message.payload?.retryAt) || Date.now() + 600_000;
      if (opName === 'AboutAccountQuery') {
        aboutRateLimitEvents++;
        rateLimitedUntil = Math.max(rateLimitedUntil, retryAt);
        scheduler.setExternalBackoff(rateLimitedUntil, true);
        void saveRateLimitUntilToStorage(rateLimitedUntil).catch(() => {});
        void broadcastToXTabs('xalg:rate_limit_updated', {
          rateLimitedUntil,
          schedulerStats: scheduler.stats(),
        });
        await addTelemetry('warn', 'collector', `X rate limit hit on ${opName}`);
        return { ok: true, rateLimitedUntil };
      }
      otherRateLimitEvents++;
      if (opName.includes('Timeline') || opName === 'SearchTimeline' || opName === 'TweetDetail') {
        timelineRateLimitUntil = Math.max(timelineRateLimitUntil, retryAt);
      }
      await addTelemetry('warn', 'collector', `Non-geo X rate limit (429) on ${opName} ignored for country lookup circuit breaker`);
      return { ok: true, rateLimitedUntil };
    }

    if (type === 'xalg:refresh_sources') {
      if (Date.now() < timelineRateLimitUntil) return { ok: false, error: 'X has paused requests temporarily' };
      const tabs = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
      const tab = tabs.find((candidate) => candidate.active) ?? tabs[0];
      if (tab?.id == null) return { ok: false, error: 'Open an X feed to use this control' };
      return await chrome.tabs.sendMessage(tab.id, {
        type: 'xalg:collect_sources',
      });
    }

    if (type === 'xalg:get_ranked_feed') {
      const { limit = 80, offset = 0 } = message.payload || {};
      const data = await computeFeedResponse(limit, offset);
      return { ok: true, ...data };
    }

    // Lightweight in-place evaluation for posts currently visible on X's own
    // For You / Following timeline. Returns only keep/hide decisions so the
    // content script never needs to render a second timeline.
    if (type === 'xalg:evaluate_posts') {
      const incoming = ((message.payload?.posts || []) as PostCandidate[]).slice(0, 40);
      if (!incoming.length || !prefs.filterEnabled) return { ok: true, decisions: [] };
      const saved = await upsertPosts(incoming);
      const posts = incoming.map((post, index) => {
        const cached = saved[index]?.post;
        return cached?.authorHandle === post.authorHandle ? cached : post;
      });
      const subjectsByPost = await preparePostLocations(posts, prefs);
      const evaluateContent = batchContentFilter(posts, prefs);
      const aiAllowed = prefs.filters.hideAiGeneratedContent ? await postCorrections(posts, 'ai') : new Set<string>();
      const decisions = [];
      const filtered = [];
      const now = Date.now();
      const checkedHandles = new Set<string>(Array.isArray(message.payload?.checkedHandles)
        ? message.payload.checkedHandles.slice(0, 120) : []);
      for (const post of posts) {
        const handle = post.authorHandle;
        const subjects = subjectsByPost.get(post.id) ?? [];
        const [primary, ...related] = subjects;
        const hard = evaluateHardFilters(post, primary?.geo ?? null, prefs, related);
        const geoLookups = (!hard || (hard.primaryCategory === 'country' && !hasFreshLocationBlock(subjects, prefs, now)))
          ? handlesNeedingLocation(subjects, prefs, now, checkedHandles) : [];
        if (geoLookups.length) {
          decisions.push({ id: post.id, keep: false, reasons: [], geoLookups });
          continue;
        }
        let verdict = hard;
        if (!verdict) {
          verdict = await evaluateContent(post);
        }
        applyAiDisclosure(post, prefs, verdict, aiAllowed);
        decisions.push({ id: post.id, keep: verdict.passed, reasons: verdict.reasons, collapseReason: verdict.collapseReason, category: verdict.primaryCategory });
        if (verdict.primaryCategory) filtered.push({
          postId: post.id, authorHandle: handle, reasons: verdict.reasons, category: verdict.primaryCategory,
          sources: post.sources, timestamp: now,
        });
      }
      if (filtered.length) void saveFilteredLog(filtered).catch(() => {});
      return { ok: true, decisions, geoRetryAt: rateLimitedUntil };
    }

    if (type === 'xalg:get_ai_status') {
      return { ok: true, available: typeof chrome.offscreen?.createDocument === 'function', detectors: aiStatus };
    }

    if (type === 'xalg:cancel_ai_content' && sender.tab?.id != null) {
      const owner = `${tabId}:${String(message.payload?.scope ?? '').slice(0, 100)}`;
      cancelledAiOwners.add(owner);
      if (cancelledAiOwners.size > 300) cancelledAiOwners.delete(cancelledAiOwners.values().next().value!);
      void chrome.runtime.sendMessage({ target: 'offscreen-ml', payload: { type: 'cancel', owner } }).catch(() => {});
      return { ok: true };
    }

    if (type === 'xalg:evaluate_ai_content') {
      await ensureL1Hydrated();
      const gridTiles = Array.isArray(message.payload?.mediaTiles)
        ? (message.payload.mediaTiles as MediaTileIdentity[]).slice(0, 8)
          .filter((tile) => tile && typeof tile.id === 'string' && /^\d{1,25}$/.test(tile.id) &&
            typeof tile.handle === 'string' && typeof tile.url === 'string')
        : null;
      if (!prefs.filterEnabled || (!gridTiles && !neuralAiEnabled(prefs.filters))) return { ok: true, matches: [] };
      const kind = message.payload?.detector as AiDetectorKind;
      if (kind !== 'text' && kind !== 'image') return { ok: false };
      const owner = `${tabId}:${String(message.payload?.scope ?? '').slice(0, 100)}`;
      if (cancelledAiOwners.has(owner)) return { ok: true, matches: [] };
      const incoming = ((message.payload?.posts ?? []) as PostCandidate[]).slice(0, 8);
      if (!(gridTiles?.length ?? incoming.length)) return { ok: true, matches: [] };
      const stored = await getPostsById(gridTiles?.map((tile) => tile.id) ?? incoming.map((post) => post.id)).catch(() => []);
      const candidates = gridTiles
        ? [...new Map(gridTiles.flatMap((tile, index) => {
          const post = matchMediaTile(stored[index], tile);
          return post ? [[post.id, post] as const] : [];
        })).values()]
        : incoming.map((post, index) => mergeLiveContent(post, stored[index]));
      const allowed = await postCorrections(candidates, 'ai');
      const preRenderCfg = extractPreRenderConfig(prefs, swPrefsRevision);
      const now = Date.now();
      const imageModel = selectedAiImageModel(prefs.filters);
      const textModel = selectedAiTextModel(prefs.filters);
      const modelChoice = kind === 'image' ? imageModel : textModel;
      const diagnostics = kind === 'image' && Boolean(prefs.engine.diagnosticsEnabled);
      const imageTrace: AiImageTrace[] | undefined = diagnostics ? [] : undefined;
      const reason = kind === 'text' ? 'Likely AI-generated text' : 'Likely AI-generated image';
      const gridMatches: Array<{ id: string; reason: string }> = [];
      const gridLogs: FilteredPostRecord[] = [];
      const items = candidates.flatMap((candidate) => {
        const hard = evaluatePostPreRender(
          {
            id: candidate.id,
            isPromoted: candidate.isPromoted,
            authors: [{ id: candidate.authorId, handle: candidate.authorHandle }, ...relatedLocationAuthors(candidate)],
          },
          preRenderCfg,
          swL1Cache,
          now,
          swL0Blocked,
        );
        if (hard.verdict !== 'allow') {
          if (gridTiles) {
            const gridReason = hard.reason || 'Awaiting location verification';
            gridMatches.push({ id: candidate.id, reason: gridReason });
            if (hard.verdict === 'block_country') gridLogs.push({
              postId: candidate.id, authorHandle: candidate.authorHandle, authorName: candidate.authorName,
              textSnippet: candidate.text.slice(0, 220), category: 'country', reasons: [gridReason],
              sources: candidate.sources, timestamp: now, blockedStage: 'dom_live',
              matchedHandle: hard.matchedAuthor?.handle, matchedLocationCode: hard.matchedAuthor?.code,
              matchedLocationLabel: hard.matchedAuthor?.label, matchedProvenance: hard.matchedAuthor?.provenance,
            });
          }
          if (imageTrace) for (const url of photosForAiDetection(candidate, imageModel)) {
            imageTrace.push({ id: candidate.id, url, stage: 'skipped', detail: hard.verdict });
          }
          return [];
        }
        if (allowed.has(candidate.id) || prefs.accountOverrides[candidate.authorHandle]?.mode === 'whitelist_bypass') return [];
        const disclosure = prefs.filters.hideAiGeneratedContent && disclosedAiReason(candidate);
        if (gridTiles && disclosure) {
          gridMatches.push({ id: candidate.id, reason: disclosure });
          gridLogs.push({
            postId: candidate.id, authorHandle: candidate.authorHandle, reasons: [disclosure], category: 'spam_safety',
            detector: 'ai', contentFingerprint: contentFingerprint(candidate, 'ai'), textSnippet: candidate.text.slice(0, 220),
            sources: candidate.sources, timestamp: now,
          });
        }
        if (disclosure || !neuralAiEnabled(prefs.filters) || evaluateDeterministicContentRules(candidate, prefs).length) return [];
        const text = kind === 'text' ? textForAiDetection(candidate) : null;
        const values = kind === 'image' ? photosForAiDetection(candidate, imageModel) : text ? [text] : [];
        return values.length ? [{ id: candidate.id, values }] : [];
      });
      const gridChecked = gridTiles ? candidates.map((candidate) => candidate.id) : undefined;
      if (cancelledAiOwners.has(owner)) return { ok: true, matches: [] };
      if (gridLogs.length) await saveFilteredLog(gridLogs).catch(() => {});
      if (!items.length || (gridTiles && message.payload?.gridHardOnly === true)) {
        return { ok: true, matches: gridMatches, gridChecked, gridNeural: gridTiles ? items.map(({ id }) => id) : undefined,
          imageTrace, unsupported: incoming.length - items.length };
      }

      const installId = kind === 'text' ? (textModel === 'modernbert-q8' ? 'modernbert' : 'tmr')
        : imageModel === 'legacy' ? 'tamarillo' : 'sieve';
      if (!await modelInstalled(installId).catch(() => false)) {
        aiStatus[kind] = { ...aiStatus[kind], state: 'unavailable' };
        // Keep the selected model and all non-neural decisions. Never use
        // another model's thresholds or fetch a model implicitly.
        return { ok: false, matches: gridMatches, gridChecked, status: 'failed', error: 'Install the selected detector in More → AI models.', imageTrace };
      }
      // Fast-path IDB ai_scores cache check in SW so 100% cached batches avoid waking offscreen/WASM
      // Adaptive Sieve resolves its precision in the worker before accepting cached scores.
      const distinctValues = modelChoice === 'sieve-auto' ? [] : [...new Set(items.flatMap(({ values }) => values))];
      const keys = new Map(await Promise.all(distinctValues.map(async (value) => [value, await aiInputKey(kind, value, modelChoice)] as const)));
      const cachedScores = keys.size ? await readAiScores([...keys.values()]).catch(() => new Map<string, number>()) : new Map<string, number>();
      const { resolvedOutcomes, uncachedItems, cacheHits: swCacheHits, evidence } = resolveCachedAiOutcomes(kind, items, keys, cachedScores, modelChoice);
      if (imageTrace) for (const item of items) for (const url of item.values) {
        const score = cachedScores.get(keys.get(url)!);
        if (resolvedOutcomes.has(item.id)) imageTrace.push({ id: item.id, url, stage: score === undefined ? 'skipped' : 'service-cache', score });
      }
      if (cancelledAiOwners.has(owner)) return { ok: true, matches: [] };

      let raw: AiDetectionResult;
      let queueWaitMs = 0;
      if (uncachedItems.length === 0) {
        raw = {
          outcomes: items.map((item) => ({ id: item.id, outcome: resolvedOutcomes.get(item.id)! })),
          cacheHits: swCacheHits,
          inferences: 0,
          modelLoadMs: 0,
          inferenceMs: 0,
          imageLoadMs: 0,
        };
      } else {
        aiStatus[kind] = { ...aiStatus[kind], state: 'checking' };
        const result = await askOffscreenML({
          type: 'detect_ai',
          detector: kind,
          imageModel,
          textModel,
          diagnostics,
          items: uncachedItems,
          owner,
          priority: sender.tab?.active ? 1 : 0,
        }, () => cancelledAiOwners.has(owner));
        if (!result?.ok) {
          const state = result?.status === 'deferred' ? 'deferred' : 'failed';
          aiStatus[kind] = { ...aiStatus[kind], state };
          return { ok: false, matches: gridMatches, gridChecked, status: state, error: result?.error, imageTrace };
        }
        const workerRes = result.result as AiDetectionResult;
        Object.assign(evidence, workerRes.evidence);
        queueWaitMs = typeof result.queueWaitMs === 'number' && Number.isFinite(result.queueWaitMs) ? result.queueWaitMs : 0;
        if (workerRes.imageTrace) imageTrace?.push(...workerRes.imageTrace.map((row) => ({ ...row, queueMs: queueWaitMs })));
        const workerOutcomes = new Map(workerRes.outcomes.map((row) => [row.id, row.outcome]));
        raw = {
          outcomes: items.map((item) => ({
            id: item.id,
            outcome: resolvedOutcomes.get(item.id) ?? workerOutcomes.get(item.id) ?? 'failed',
          })),
          cacheHits: swCacheHits + workerRes.cacheHits,
          inferences: workerRes.inferences,
          executedImageModel: workerRes.executedImageModel,
          sieveBackend: workerRes.sieveBackend,
          executedTextModel: workerRes.executedTextModel,
          modelLoadMs: workerRes.modelLoadMs,
          modelLoadReason: workerRes.modelLoadReason,
          inferenceMs: workerRes.inferenceMs,
          imageLoadMs: workerRes.imageLoadMs ?? 0,
        };
      }

      const state = raw.outcomes.some((row) => row.outcome === 'failed') ? 'failed' :
        raw.outcomes.some((row) => row.outcome === 'deferred') ? 'deferred' : 'ready';
      aiStatus[kind] = {
        state,
        cacheHits: (aiStatus[kind]?.cacheHits ?? 0) + raw.cacheHits,
        inferences: (aiStatus[kind]?.inferences ?? 0) + raw.inferences,
        modelLoadMs: raw.modelLoadMs,
        inferenceMs: raw.inferenceMs,
        imageLoadMs: raw.imageLoadMs,
        queueWaitMs,
        model: modelChoice,
        sieveBackend: raw.sieveBackend ?? (aiStatus[kind]?.model === modelChoice ? aiStatus[kind]?.sieveBackend : undefined),
        lastTiming: retainLastAiTiming(aiStatus[kind]?.lastTiming, raw, queueWaitMs),
      };
      const latestPrefs = await getPrefs();
      if (cancelledAiOwners.has(owner) || !latestPrefs.filterEnabled || !neuralAiEnabled(latestPrefs.filters) ||
          (kind === 'image' ? selectedAiImageModel(latestPrefs.filters) : selectedAiTextModel(latestPrefs.filters)) !== modelChoice) {
        return { ok: true, matches: [] };
      }
      const corrected = await postCorrections(candidates, 'ai');
      const latestConfig = extractPreRenderConfig(latestPrefs, swPrefsRevision);
      const outcomes = new Map(raw.outcomes.map((row) => [row.id, row.outcome]));
      if (cancelledAiOwners.has(owner)) return { ok: true, matches: [] };
      const matchedPosts = candidates.filter((post) =>
        outcomes.get(post.id) === 'likely' && !corrected.has(post.id) &&
        evaluatePostPreRender({
          id: post.id, isPromoted: post.isPromoted,
          authors: [{ id: post.authorId, handle: post.authorHandle }, ...relatedLocationAuthors(post)],
        }, latestConfig, swL1Cache, Date.now(), swL0Blocked).verdict === 'allow',
      );
      const matches = matchedPosts.map(({ id }) => ({ id, reason }));
      let logged: string[] | undefined;
      if (matchedPosts.length) {
        logged = await saveFilteredLog(matchedPosts.map((post) => ({
          postId: post.id, authorHandle: post.authorHandle, reasons: [reason], category: 'spam_safety',
          detector: 'ai', aiEvidence: evidence[post.id],
          contentFingerprint: contentFingerprint(post, 'ai'), textSnippet: post.text.slice(0, 220),
          sources: post.sources, timestamp: Date.now(),
        }))).then(() => diagnostics ? matchedPosts.map(({ id }) => id) : undefined, () => undefined);
      }
      return { ok: true, matches: [...gridMatches, ...matches], gridChecked, outcomes: raw.outcomes, imageTrace, logged,
        ...(diagnostics ? { model: modelChoice, threshold: aiModelMeta(kind, modelChoice).threshold } : {}), unsupported: incoming.length - items.length };
    }

    if (type === 'xalg:log_country_block') {
      const p = message.payload as {
        postId?: string;
        authorHandle?: string;
        authorName?: string;
        textSnippet?: string;
        reasons?: string[];
        source?: FeedSource;
        matchedHandle?: string;
        matchedLocationCode?: string | null;
        matchedLocationLabel?: string | null;
        matchedProvenance?: GeoMetadata['provenance'];
        blockedStage?: 'pre_render' | 'dom_live' | 'fallback';
      };
      if (!p?.postId || !p?.authorHandle) return { ok: false };
      await saveFilteredLog([
        {
          postId: String(p.postId),
          authorHandle: String(p.authorHandle).toLowerCase(),
          ...(p.authorName ? { authorName: p.authorName } : {}),
          ...(p.textSnippet ? { textSnippet: p.textSnippet } : {}),
          reasons: Array.isArray(p.reasons) && p.reasons.length ? p.reasons : ['Blocked by country/region filter'],
          category: 'country',
          sources: [p.source ?? 'for_you'],
          timestamp: Date.now(),
          ...(p.matchedHandle ? { matchedHandle: p.matchedHandle.toLowerCase() } : {}),
          ...(p.matchedLocationCode !== undefined ? { matchedLocationCode: p.matchedLocationCode } : {}),
          ...(p.matchedLocationLabel !== undefined ? { matchedLocationLabel: p.matchedLocationLabel } : {}),
          ...(p.matchedProvenance ? { matchedProvenance: p.matchedProvenance } : {}),
          blockedStage: p.blockedStage ?? 'dom_live',
        },
      ]).catch(() => {});
      return { ok: true };
    }

    if (type === 'xalg:get_country_blocked_posts' || type === 'xalg:get_blocked_posts') {
      const includeAi = type === 'xalg:get_blocked_posts';
      await ensureL1Hydrated();
      const limit = Math.max(1, Math.min(500, Number(message.payload?.limit) || 200));
      const query = includeAi && typeof message.payload?.query === 'string'
        ? message.payload.query.trim().replace(/^@/, '').toLowerCase().slice(0, 100) : '';
      const allLog = await getFilteredLog().catch(() => [] as FilteredPostRecord[]);
      const matches = allLog
        .filter((row) => (row.category === 'country' || (includeAi && row.detector === 'ai')) &&
          (!query || [row.postId, row.authorHandle, row.matchedHandle, row.textSnippet]
            .some((value) => value?.toLowerCase().includes(query))))
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
      const sliced = matches.slice(0, limit);
      const auditConfig = includeAi ? extractPreRenderConfig(await getPrefs()) : null;
      const lookupIds = sliced.filter((rec) => !rec.textSnippet ||
        rec.category === 'country').map((rec) => rec.postId);
      const postLookup = new Map<string, PostCandidate>();
      if (lookupIds.length) {
        const foundPosts = await getPostsById(lookupIds).catch(() => []);
        for (const post of foundPosts) {
          if (post) postLookup.set(post.id, post);
        }
      }
      const enriched = sliced.map((rec) => {
        const post = postLookup.get(rec.postId);
        if (rec.category !== 'country') return { ...rec, textSnippet: rec.textSnippet || post?.text.slice(0, 220) };
        const historical = enrichCountryAuditRecord(rec, post, (id, handle) => swL1Cache.peek(id, handle));
        if (!auditConfig) return historical;
        const currentLocation = currentCountryAuditLocation(historical, post, auditConfig, swL1Cache, swL0Blocked);
        return currentLocation ? { ...historical, currentLocation } : historical;
      });
      return { ok: true, totalCount: matches.length, items: enriched };
    }

    if (type === 'xalg:clear_country_blocked_posts') {
      const removed = await clearFilteredLogByCategory('country').catch(() => 0);
      return { ok: true, removed };
    }

    if (type === 'xalg:get_content_review') {
      const [log, feedback] = await Promise.all([getFilteredLog(), getRecentContentFeedback(1000)]);
      const items = log.filter((row) => row.detector && row.contentFingerprint)
        .sort((a, b) => b.timestamp - a.timestamp).slice(0, 30);
      const byKey = new Map(feedback.map((row) => [row.key, row]));
      return { ok: true, items: items.map((row) => {
        const saved = byKey.get(`${row.detector}:${row.postId}`);
        return { ...row, feedback: saved?.fingerprint === row.contentFingerprint ? saved?.action : undefined };
      }) };
    }

    if (type === 'xalg:set_content_feedback') {
      const { id, action, detector } = message.payload ?? {};
      if (typeof id !== 'string' || !/^\d{1,25}$/.test(id) ||
          (detector !== 'ragebait' && detector !== 'ai') ||
          !['allow', 'confirm', 'less', 'undo'].includes(action) ||
          (detector === 'ai' && action === 'less')) return { ok: false };
      const key = `${detector}:${id}`;
      if (action === 'undo') {
        await setContentFeedback(key);
      } else {
        const record = await getFilteredPost(id);
        if (!record?.contentFingerprint || record.detector !== detector) return { ok: false, error: 'This decision has changed' };
        const [post] = await getPostsById([id]);
        const vector = detector === 'ragebait' && post &&
          contentFingerprint(post, detector) === record.contentFingerprint ? encodeLocalSemanticVector(post.text) : undefined;
        await setContentFeedback(key, { key, detector, postId: id, fingerprint: record.contentFingerprint, action, vector, createdAt: Date.now() });
      }
      recentContentFeedback = undefined;
      await broadcastToXTabs('xalg:content_feedback_updated', { postId: id });
      return { ok: true };
    }

    if (type === 'xalg:reset_content_feedback') {
      await clearContentFeedback();
      recentContentFeedback = undefined;
      await broadcastToXTabs('xalg:content_feedback_updated');
      return { ok: true };
    }

    if (type === 'xalg:get_popup_state') {
      const [presets, poolCount] = await Promise.all([loadAllPresets(), countPosts()]);
      return { ok: true, prefs, presets, poolCount };
    }

    if (type === 'xalg:get_prefs') {
      return { ok: true, prefs };
    }

    if (type === 'xalg:get_state') {
      const [presets, clusters, learnedInterests, posts, geoMap] = await Promise.all([
        loadAllPresets(),
        getClusters(),
        getLearnedInterests(),
        getAllPosts(500),
        readGeoMetadataMap(),
      ]);
      const data = await computeFeedResponse(40, 0);
      return {
        ok: true,
        prefs,
        presets,
        clusters,
        learnedInterests,
        poolCount: posts.length,
        knownGeoCount: Array.from(geoMap.values()).filter((g) => g.provenance !== 'unknown').length,
        analytics: data.analytics,
        previewItems: data.items.slice(0, 8),
        rateLimitedUntil,
      };
    }

    if (type === 'xalg:set_filter_enabled') {
      const next = { ...prefs, filterEnabled: message.payload?.enabled === true };
      swPrefsRevision++;
      prefsCache = next;
      if (!next.filterEnabled) scheduler.clear();
      await savePreferences(next);
      await broadcastToXTabs('xalg:prefs_updated', next);
      return { ok: true };
    }

    if (type === 'xalg:update_preferences') {
      await ensureL1Hydrated();
      const next = message.payload as UserPreferences;
      swPrefsRevision++;
      prefsCache = next;
      swL1Cache.setProtectedCountry(next.country);
      swL0Blocked.recompute(next.country, swL1Cache);
      if (!next.filterEnabled || !next.country.lookupPlatformMetadata) scheduler.clear();
      scheduleL1Persist();
      await savePreferences(next);
      await broadcastToXTabs('xalg:prefs_updated', next);
      void recomputeSwL0FromL2(next.country, true);
      return { ok: true };
    }

    if (type === 'xalg:apply_preset') {
      await ensureL1Hydrated();
      const { presetId } = message.payload as { presetId: string };
      const allPresets = await loadAllPresets();
      const target = allPresets.find((p) => p.id === presetId);
      if (!target) return { ok: false, error: 'Preset not found' };
      const next: UserPreferences = {
        ...prefs,
        ...structuredClone(target.config),
        filters: { ...prefs.filters, ...target.config.filters },
        country: { ...prefs.country, ...target.config.country },
        activePresetId: target.id,
        accountOverrides: prefs.accountOverrides,
        themeOverride: prefs.themeOverride,
      };
      swPrefsRevision++;
      prefsCache = next;
      swL1Cache.setProtectedCountry(next.country);
      swL0Blocked.recompute(next.country, swL1Cache);
      await savePreferences(next);
      await broadcastToXTabs('xalg:prefs_updated', next);
      void recomputeSwL0FromL2(next.country, true);
      const posts = await getAllPosts(300);
      await runIncrementalAnalysis(posts, next, true);
      const data = await computeFeedResponse(60, 0);
      return { ok: true, ...data };
    }

    if (type === 'xalg:save_custom_preset') {
      const preset = message.payload as AlgorithmPreset;
      const all = await loadAllPresets();
      const custom = all.filter((p) => !p.builtin);
      const idx = custom.findIndex((p) => p.id === preset.id);
      if (idx >= 0) custom[idx] = preset;
      else custom.push(preset);
      await saveCustomPresets(custom);
      return { ok: true, presets: await loadAllPresets() };
    }

    if (type === 'xalg:delete_custom_preset') {
      const { presetId } = message.payload as { presetId: string };
      const all = await loadAllPresets();
      const custom = all.filter((p) => !p.builtin && p.id !== presetId);
      await saveCustomPresets(custom);
      return { ok: true, presets: await loadAllPresets() };
    }

    if (type === 'xalg:export_code') {
      const { name, description } = message.payload || {};
      const code = await encodeAlgorithmCode(name || 'My FeedSculpt', description || '', prefs);
      return { ok: true, code };
    }

    if (type === 'xalg:import_code') {
      const { code } = message.payload as { code: string };
      const decoded = await decodeAlgorithmCode(code);
      const id = `custom_${Date.now().toString(36)}`;
      const preset: AlgorithmPreset = {
        id,
        name: decoded.name,
        description: decoded.description,
        builtin: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        config: decoded.config,
      };
      const all = await loadAllPresets();
      await saveCustomPresets([...all.filter((p) => !p.builtin), preset]);
      const next: UserPreferences = {
        ...prefs,
        ...structuredClone(decoded.config),
        activePresetId: id,
        accountOverrides: prefs.accountOverrides,
        themeOverride: prefs.themeOverride,
      };
      await ensureL1Hydrated();
      swPrefsRevision++;
      prefsCache = next;
      swL1Cache.setProtectedCountry(next.country);
      swL0Blocked.recompute(next.country, swL1Cache);
      await savePreferences(next);
      const posts = await getAllPosts(300);
      await runIncrementalAnalysis(posts, next, true);
      await broadcastToXTabs('xalg:prefs_updated', next);
      void recomputeSwL0FromL2(next.country, true);
      return { ok: true, preset, prefs: next, presets: await loadAllPresets() };
    }

    if (type === 'xalg:explicit_feedback') {
      await ensureL1Hydrated();
      const action = message.payload as ExplicitFeedbackAction;
      const next = await applyExplicitFeedback(action, prefs);
      swPrefsRevision++;
      prefsCache = next;
      swL1Cache.setProtectedCountry(next.country);
      swL0Blocked.recompute(next.country, swL1Cache);
      await savePreferences(next);
      const posts = await getAllPosts(300);
      await runIncrementalAnalysis(posts, next, true);
      const data = await computeFeedResponse(80, 0);
      await broadcastToXTabs('xalg:prefs_updated', next);
      void recomputeSwL0FromL2(next.country, true);
      return { ok: true, ...data };
    }

    if (type === 'xalg:observe_interaction') {
      const { kind, post, analysis, authorHandle, dwellMs, viewerPatch } = message.payload;
      if (post?.id && viewerPatch) {
        await updatePostViewerState(post.id, viewerPatch);
      }
      const observe = {
        like: prefs.learning.observeLikes, reply: prefs.learning.observeReplies,
        bookmark: prefs.learning.observeBookmarks, repost: prefs.learning.observeReposts,
        profile_visit: prefs.learning.observeProfileVisits, dwell: prefs.learning.observeDwellTime,
      };
      if (!prefs.learning.enabled || !observe[kind as keyof typeof observe]) return { ok: true };
      const stored = post?.id ? (await getPostsById([post.id]))[0] : undefined;
      const signals = analysis ?? (stored ? analyzePostLocally({
        post: stored, prefs, customInterestVecs: buildCustomInterestVectors(prefs.customInterests),
        clusters: [], recentHashCounts: new Map(), authorRecentRagebaitCount: 0,
      }) : undefined);
      await recordObservedInteraction({
        kind, post: stored ?? post, analysis: signals,
        authorHandle: authorHandle || stored?.authorHandle || post?.authorHandle || '',
        dwellMs, prefs,
      });
      return { ok: true };
    }

    if (type === 'xalg:edit_learned_interest') {
      const { key, pinnedOverride } = message.payload as { key: string; pinnedOverride: number | null };
      const list = await getLearnedInterests();
      const target = list.find((i) => i.key === key);
      if (target) {
        target.pinnedOverride = pinnedOverride;
        await upsertLearnedInterests([target]);
      }
      return { ok: true, learnedInterests: await getLearnedInterests() };
    }

    if (type === 'xalg:reset_learning') {
      await clearLearnedInterests();
      return { ok: true, learnedInterests: [] };
    }

    if (type === 'xalg:prune_now') {
      const removedPosts = await pruneStorage(prefs.engine.maxPoolAgeDays, prefs.engine.maxStoredPosts);
      const removedGeo = await pruneGeoMetadata(50_000, 120 * 86_400_000).catch(() => 0);
      return { ok: true, removed: removedPosts + removedGeo };
    }

    if (type === 'xalg:ml_benchmark' || type === 'xalg:ml_capabilities' || type === 'xalg:ml_init') {
      const workerType =
        type === 'xalg:ml_benchmark'
          ? 'benchmark'
          : type === 'xalg:ml_init'
          ? 'init'
          : 'capabilities';
      const res = await askOffscreenML({
        type: workerType,
        modelChoice: message.payload?.modelChoice || prefs.engine.modelChoice,
        preferWebGPU: message.payload?.preferWebGPU ?? prefs.engine.preferWebGPU,
      });
      return res;
    }

    return { ok: false, error: `Unknown message type: ${type}` };
  })()
    .then(sendResponse)
    .catch((err) => {
      sendResponse({ ok: false, error: err?.message || String(err) });
    });

  return true;
});
