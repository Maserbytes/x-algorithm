import {
  UMBRELLA_PLATFORM_REGIONS,
  getAuthoritativeRegionForCode,
  getCountryCodesInRegion,
  getEffectiveCountrySets,
  normalizeCountryCode,
  preferredGeo,
  reconcileGeoMetadata,
} from '../geo/countries';
import { preserveRecordedCountryAudit } from '../geo/blocked-log-utils';
import type { CompactL1Tuple } from '../geo/country-cache';
import type {
  AccountProfile,
  AlgorithmPreset,
  CountrySettings,
  EmergingTopicCluster,
  FilteredPostRecord,
  GeoMetadata,
  LearnedInterestItem,
  PostCandidate,
  SemanticAnalysis,
  UserPreferences,
} from '../types/domain';
import { BUILTIN_PRESETS, createDefaultPreferences, withoutRetiredFreeze } from '../presets/defaults';

const DB_NAME = 'XAlgorithmDB';
const DB_VERSION = 3;

interface AiScoreRecord {
  key: string;
  score: number;
  createdAt: number;
}

export interface ContentFeedback {
  key: string;
  detector: 'ragebait' | 'ai';
  postId: string;
  fingerprint: string;
  action: 'allow' | 'confirm' | 'less';
  vector?: number[];
  createdAt: number;
}

export interface EmbeddingRecord {
  key: string; // `${postId}:${modelId}`
  postId: string;
  modelId: string;
  dim: number;
  vector: number[];
  createdAt: number;
}

export interface FeedbackEvent {
  id: string;
  type:
    | 'more_like_this'
    | 'less_like_this'
    | 'prioritize_account'
    | 'demote_account'
    | 'never_topic'
    | 'more_country'
    | 'less_country'
    | 'mark_ragebait'
    | 'correct_classification';
  postId: string;
  authorHandle: string;
  topicId?: string;
  countryCode?: string;
  correctedLabel?: string;
  isNotRagebait?: boolean;
  textSnippet: string;
  vector?: number[];
  createdAt: number;
}

export interface InteractionEvent {
  id: string;
  kind: 'like' | 'reply' | 'repost' | 'bookmark' | 'profile_visit' | 'dwell';
  postId?: string;
  authorHandle: string;
  topicIds: string[];
  terms: string[];
  dwellMs?: number;
  createdAt: number;
}

export interface TelemetryEvent {
  id: string;
  level: 'info' | 'warn' | 'error';
  source: string;
  message: string;
  createdAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains('posts')) {
        const store = db.createObjectStore('posts', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
        store.createIndex('lastSeenAt', 'lastSeenAt', { unique: false });
        store.createIndex('authorHandle', 'authorHandle', { unique: false });
        store.createIndex('authorId', 'authorId', { unique: false });
      }
      if (!db.objectStoreNames.contains('analyses')) {
        const store = db.createObjectStore('analyses', { keyPath: 'postId' });
        store.createIndex('analyzedAt', 'analyzedAt', { unique: false });
        store.createIndex('primaryTopicId', 'primaryTopicId', { unique: false });
      }
      if (!db.objectStoreNames.contains('embeddings')) {
        const store = db.createObjectStore('embeddings', { keyPath: 'key' });
        store.createIndex('postId', 'postId', { unique: false });
        store.createIndex('modelId', 'modelId', { unique: false });
      }
      if (!db.objectStoreNames.contains('accounts')) {
        const store = db.createObjectStore('accounts', { keyPath: 'id' });
        store.createIndex('handle', 'handle', { unique: false });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      let geoStore: IDBObjectStore;
      if (!db.objectStoreNames.contains('geo')) {
        geoStore = db.createObjectStore('geo', { keyPath: 'accountId' });
        geoStore.createIndex('handle', 'handle', { unique: false });
        geoStore.createIndex('code', 'code', { unique: false });
        geoStore.createIndex('nextRefreshAt', 'nextRefreshAt', { unique: false });
      } else {
        geoStore = req.transaction!.objectStore('geo');
      }
      if (!geoStore.indexNames.contains('updatedAt')) {
        geoStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('clusters')) {
        db.createObjectStore('clusters', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('feedback')) {
        const store = db.createObjectStore('feedback', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('interactions')) {
        const store = db.createObjectStore('interactions', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('learned_interests')) {
        db.createObjectStore('learned_interests', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('filtered_log')) {
        const store = db.createObjectStore('filtered_log', { keyPath: 'postId' });
        store.createIndex('timestamp', 'timestamp', { unique: false });
      }
      if (!db.objectStoreNames.contains('telemetry')) {
        const store = db.createObjectStore('telemetry', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains('ai_scores')) {
        const store = db.createObjectStore('ai_scores', { keyPath: 'key' });
        store.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('content_feedback')) {
        const store = db.createObjectStore('content_feedback', { keyPath: 'key' });
        store.createIndex('createdAt', 'createdAt');
      }
    };
    req.onblocked = () => {
      console.warn('[X-Algo] IndexedDB upgrade blocked by another connection');
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function readAiScores(keys: string[]): Promise<Map<string, number>> {
  const db = await openDatabase();
  const store = db.transaction('ai_scores').objectStore('ai_scores');
  const entries = await Promise.all(keys.map((key) => reqPromise<AiScoreRecord | undefined>(store.get(key))));
  return new Map(entries.flatMap((entry) => entry ? [[entry.key, entry.score]] : []));
}

export async function writeAiScores(scores: Map<string, number>): Promise<void> {
  if (!scores.size) return;
  const db = await openDatabase();
  const tx = db.transaction('ai_scores', 'readwrite');
  const completed = txDone(tx);
  const store = tx.objectStore('ai_scores');
  for (const [key, score] of scores) store.put({ key, score, createdAt: Date.now() } satisfies AiScoreRecord);
  boundContentStore(store, 2000);
  await completed;
}

function boundContentStore(store: IDBObjectStore, limit: number): void {
  const count = store.count();
  count.onsuccess = () => {
    const excess = count.result - limit;
    if (excess <= 0) return;
    const oldest = store.index('createdAt').getAllKeys(undefined, excess);
    oldest.onsuccess = () => {
      for (const key of oldest.result) store.delete(key);
    };
  };
}

export async function setContentFeedback(key: string, feedback?: ContentFeedback): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('content_feedback', 'readwrite');
  const done = txDone(tx);
  const store = tx.objectStore('content_feedback');
  if (feedback) {
    store.put(feedback);
    boundContentStore(store, 1000);
  } else {
    store.delete(key);
  }
  await done;
}

export async function getContentFeedback(keys: string[]): Promise<Map<string, ContentFeedback>> {
  const db = await openDatabase();
  const store = db.transaction('content_feedback').objectStore('content_feedback');
  const rows = await Promise.all(keys.map((key) => reqPromise<ContentFeedback | undefined>(store.get(key))));
  return new Map(rows.flatMap((row) => row ? [[row.key, row]] : []));
}

export async function getRecentContentFeedback(limit: number): Promise<ContentFeedback[]> {
  const db = await openDatabase();
  const store = db.transaction('content_feedback').objectStore('content_feedback');
  return new Promise((resolve, reject) => {
    const rows: ContentFeedback[] = [];
    const request = store.index('createdAt').openCursor(undefined, 'prev');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor || rows.length >= limit) {
        resolve(rows);
        return;
      }
      rows.push(cursor.value as ContentFeedback);
      cursor.continue();
    };
  });
}

export async function clearContentFeedback(): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('content_feedback', 'readwrite');
  const done = txDone(tx);
  tx.objectStore('content_feedback').clear();
  await done;
}

let idbTxCount = 0;

export function getIdbTransactionCount(): number {
  return idbTxCount;
}

function txDone(tx: IDBTransaction): Promise<void> {
  idbTxCount++;
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function upsertPosts(posts: PostCandidate[]): Promise<{
  previous: PostCandidate | undefined;
  post: PostCandidate;
}[]> {
  if (!posts.length) return [];
  const db = await openDatabase();
  const tx = db.transaction('posts', 'readwrite');
  const store = tx.objectStore('posts');
  const ids = [...new Set(posts.map((post) => post.id))];
  const previousRows = await Promise.all(ids.map((id) => reqPromise<PostCandidate | undefined>(store.get(id))));
  const rows = new Map(ids.map((id, i) => [id, previousRows[i]]));
  const results = posts.map((incoming) => {
    const previous = rows.get(incoming.id);
    const post = previous ? mergePostCandidate(previous, incoming) : incoming;
    rows.set(post.id, post);
    return { previous, post };
  });
  for (const id of ids) store.put(rows.get(id)!);
  await txDone(tx);
  return results;
}

export function mergePostCandidate(existing: PostCandidate, incoming: PostCandidate): PostCandidate {
  const incomingIsDom = incoming.authorId.startsWith('handle:');
  const existingIsDom = existing.authorId.startsWith('handle:');
  const identity = incomingIsDom && !existingIsDom ? existing : incoming;
  const text = incoming.text.length >= existing.text.length ? incoming : existing;
  return {
    ...existing,
    ...incoming,
    authorId: identity.authorId,
    authorHandle: identity.authorHandle,
    authorName: identity.authorName,
    authorAvatar: identity.authorAvatar,
    authorVerified: identity.authorVerified,
    authorBlueVerified: identity.authorBlueVerified,
    collectedAt: existing.collectedAt,
    lastSeenAt: Math.max(existing.lastSeenAt, incoming.lastSeenAt),
    sources: Array.from(new Set([...existing.sources, ...incoming.sources])),
    text: text.text,
    textHash: text.textHash,
    language: incoming.language !== 'und' ? incoming.language : existing.language,
    kind: identity.kind,
    isThread: existing.isThread || incoming.isThread,
    inReplyToId: incoming.inReplyToId ?? existing.inReplyToId,
    inReplyToHandle: incoming.inReplyToHandle ?? existing.inReplyToHandle,
    repostedByHandle: incoming.repostedByHandle ?? existing.repostedByHandle,
    repostedByName: incoming.repostedByName ?? existing.repostedByName,
    isLongForm: existing.isLongForm || incoming.isLongForm,
    isPromoted: existing.isPromoted || incoming.isPromoted,
    aiMediaDisclosed: existing.aiMediaDisclosed || incoming.aiMediaDisclosed,
    formats: identity.formats,
    isFollowing: incoming.isFollowing ?? existing.isFollowing,
    isFollowedBy: incoming.isFollowedBy ?? existing.isFollowedBy,
    isMutual: incoming.isMutual ?? existing.isMutual,
    metrics: {
      views: incoming.metrics.views || existing.metrics.views,
      likes: Math.max(existing.metrics.likes, incoming.metrics.likes),
      reposts: Math.max(existing.metrics.reposts, incoming.metrics.reposts),
      replies: Math.max(existing.metrics.replies, incoming.metrics.replies),
      bookmarks: Math.max(existing.metrics.bookmarks, incoming.metrics.bookmarks),
      quotes: Math.max(existing.metrics.quotes, incoming.metrics.quotes),
    },
    media: identity.media.length ? identity.media : incoming.media.length ? incoming.media : existing.media,
    poll: incoming.poll ?? existing.poll,
    card: incoming.card ?? existing.card,
    quotedPost: incomingIsDom && !existingIsDom && existing.quotedPost?.id === incoming.quotedPost?.id
      ? existing.quotedPost : incoming.quotedPost ?? existing.quotedPost,
  };
}

export async function getPostsById(ids: string[]): Promise<Array<PostCandidate | undefined>> {
  const db = await openDatabase();
  const store = db.transaction('posts', 'readonly').objectStore('posts');
  return Promise.all(ids.map((id) => reqPromise<PostCandidate | undefined>(store.get(id))));
}

export async function countPosts(): Promise<number> {
  const db = await openDatabase();
  return reqPromise(db.transaction('posts', 'readonly').objectStore('posts').count());
}

export async function getAllPosts(limit = 3000): Promise<PostCandidate[]> {
  const db = await openDatabase();
  const tx = db.transaction('posts', 'readonly');
  const idx = tx.objectStore('posts').index('createdAt');
  const results: PostCandidate[] = [];
  await new Promise<void>((resolve, reject) => {
    const cursorReq = idx.openCursor(null, 'prev');
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor || results.length >= limit) {
        resolve();
        return;
      }
      results.push(cursor.value as PostCandidate);
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });
  return results;
}

export async function upsertAccounts(accounts: AccountProfile[]): Promise<void> {
  if (!accounts.length) return;
  const db = await openDatabase();
  const tx = db.transaction('accounts', 'readwrite');
  const store = tx.objectStore('accounts');
  const ids = [...new Set(accounts.map((account) => account.id).filter(Boolean))];
  const saved = await Promise.all(ids.map((id) => reqPromise<AccountProfile | undefined>(store.get(id))));
  const rows = new Map(ids.map((id, index) => [id, saved[index]]));
  for (const acc of accounts) {
    if (!acc.id) continue;
    const prev = rows.get(acc.id);
    rows.set(acc.id, {
      ...prev,
      ...acc,
      isFollowing: acc.isFollowing ?? prev?.isFollowing ?? null,
      isFollowedBy: acc.isFollowedBy ?? prev?.isFollowedBy ?? null,
      isMutual: acc.isMutual ?? prev?.isMutual ?? null,
      selfReportedLocation: acc.selfReportedLocation ?? prev?.selfReportedLocation ?? null,
      updatedAt: Math.max(prev?.updatedAt || 0, acc.updatedAt),
    });
  }
  for (const id of ids) store.put(rows.get(id)!);
  await txDone(tx);
}

export async function getAccountByHandle(handle: string): Promise<AccountProfile | null> {
  const db = await openDatabase();
  const tx = db.transaction('accounts', 'readonly');
  const idx = tx.objectStore('accounts').index('handle');
  const res = await reqPromise<AccountProfile | undefined>(idx.get(handle.toLowerCase()));
  return res || null;
}

export async function getGeoMetadataMap(): Promise<Map<string, GeoMetadata>> {
  const db = await openDatabase();
  const tx = db.transaction('geo', 'readonly');
  const all = await reqPromise<GeoMetadata[]>(tx.objectStore('geo').getAll());
  const map = new Map<string, GeoMetadata>();
  for (const item of all) {
    map.set(item.accountId, item);
  }
  for (const item of all) {
    if (!item.handle) continue;
    const key = '@' + item.handle.toLowerCase();
    map.set(key, preferredGeo(map.get(key), item) ?? item);
  }
  return map;
}

/**
 * Bounded startup hydration from IndexedDB L2 into L1 without unbounded getAll().
 * Uses bounded index getAll(query, count) transfers so cold L1 hydration stays fast (~20-60ms)
 * even when L2 holds 50,000+ accounts.
 */
export async function getTopGeoMetadataForL1(limit = 10_000, priorityCodes: string[] = []): Promise<GeoMetadata[]> {
  if (limit <= 0) return [];
  const db = await openDatabase();
  const tx = db.transaction('geo', 'readonly');
  const store = tx.objectStore('geo');

  const collected = new Map<string, GeoMetadata>();
  const recordRow = (row: GeoMetadata | undefined): void => {
    if (!row?.accountId) return;
    const existing = collected.get(row.accountId);
    collected.set(row.accountId, preferredGeo(existing, row) ?? row);
  };

  // Pass 1: Immediately pull confirmed accounts matching excluded/priority country codes in bulk IPC reads
  if (store.indexNames.contains('code')) {
    const codeIdx = store.index('code');
    const uniquePriority = Array.from(
      new Set(priorityCodes.map((c) => normalizeCountryCode(c)).filter((c): c is string => Boolean(c))),
    ).slice(0, 256);
    if (uniquePriority.length) {
      const perCodeRows = await Promise.all(
        uniquePriority.map((c) => reqPromise<GeoMetadata[]>(codeIdx.getAll(c, limit)).catch(() => [])),
      );
      for (const rows of perCodeRows) {
        for (const r of rows) recordRow(r);
      }
    }

    // Pass 2: Pull remaining confirmed accounts in one bulk index transfer (null codes are excluded from IDB `code` index)
    if (collected.size < limit) {
      const generalConfirmed = await reqPromise<GeoMetadata[]>(codeIdx.getAll(undefined, limit)).catch(() => []);
      for (const r of generalConfirmed) {
        recordRow(r);
        if (collected.size >= limit) break;
      }
    }
  }

  // Pass 3: Short bounded recent window (max 250 steps) only when confirmed pool is still small
  if (collected.size < Math.min(limit, 4000)) {
    const cursorTarget = store.indexNames.contains('updatedAt')
      ? store.index('updatedAt').openCursor(null, 'prev')
      : store.openCursor();
    await new Promise<void>((resolve, reject) => {
      let steps = 0;
      const maxSteps = Math.min(250, limit - collected.size);
      cursorTarget.onsuccess = () => {
        const cursor = cursorTarget.result;
        if (!cursor || steps >= maxSteps || collected.size >= limit) {
          resolve();
          return;
        }
        steps++;
        recordRow(cursor.value as GeoMetadata);
        cursor.continue();
      };
      cursorTarget.onerror = () => reject(cursorTarget.error);
    });
  }

  if (collected.size <= limit) {
    return Array.from(collected.values());
  }

  const prioritySet = new Set(
    priorityCodes.map((c) => normalizeCountryCode(c)).filter((c): c is string => Boolean(c)),
  );
  return Array.from(collected.values())
    .sort((a, b) => {
      const aCode = normalizeCountryCode(a.code);
      const bCode = normalizeCountryCode(b.code);
      const aPrio = aCode && prioritySet.has(aCode) ? 2 : a.provenance === 'platform_inferred' || aCode ? 1 : 0;
      const bPrio = bCode && prioritySet.has(bCode) ? 2 : b.provenance === 'platform_inferred' || bCode ? 1 : 0;
      if (aPrio !== bPrio) return bPrio - aPrio;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    })
    .slice(0, limit);
}

/**
 * Queries ONLY the IndexedDB `code` index for verified excluded accounts to populate the
 * L0 blocked-identity memory layer without scanning non-excluded L2 entries.
 */
export async function getExcludedIdsFromL2(
  country: CountrySettings,
  limit = 50_000,
): Promise<Array<[string, string]>> {
  if (limit <= 0 || typeof indexedDB === 'undefined') return [];
  const sets = getEffectiveCountrySets(country);
  if (!sets.blockedRegions.size && !sets.effectiveExcludedCodes.size) return [];

  const targetKeys = new Set<string>(sets.effectiveExcludedCodes);
  const overlappingRegions = new Set<string>(sets.blockedRegions);
  for (const reg of sets.blockedRegions) {
    targetKeys.add(`REG:${reg}`);
  }
  for (const code of sets.effectiveExcludedCodes) {
    const reg = getAuthoritativeRegionForCode(code);
    if (reg) {
      overlappingRegions.add(reg);
      targetKeys.add(`REG:${reg}`);
    }
  }
  for (const [rawKey, def] of Object.entries(UMBRELLA_PLATFORM_REGIONS)) {
    const overlaps = def.countryCodes?.length
      ? def.countryCodes.some((c) => {
          const norm = normalizeCountryCode(c);
          if (!norm) return false;
          if (sets.effectiveExcludedCodes.has(norm)) return true;
          const r = getAuthoritativeRegionForCode(norm);
          return Boolean(r && sets.blockedRegions.has(r));
        })
      : def.regions.some((r) => sets.blockedRegions.has(r) || overlappingRegions.has(r));
    if (overlaps) targetKeys.add(`RAW:${rawKey}`);
  }

  const db = await openDatabase();
  const tx = db.transaction('geo', 'readonly');
  const store = tx.objectStore('geo');
  if (!store.indexNames.contains('code')) return [];
  const codeIdx = store.index('code');
  const keys = Array.from(targetKeys);
  const chunks = await Promise.all(
    keys.map((key) => reqPromise<GeoMetadata[]>(codeIdx.getAll(key, limit)).catch(() => [])),
  );

  const pairs = new Map<string, string>();
  for (const rows of chunks) {
    for (const row of rows) {
      if (!row?.accountId || !/^\d+$/.test(row.accountId)) continue;
      // Lookup cooldown fields (negativeUntil/lastFailureAt) never invalidate confirmed platform_inferred locations
      if (row.provenance !== 'platform_inferred' || !row.code) continue;
      const norm = normalizeCountryCode(row.code);
      if (!norm) continue;
      if (!pairs.has(row.accountId)) {
        pairs.set(row.accountId, norm);
        if (pairs.size >= limit) return Array.from(pairs.entries());
      }
    }
  }
  return Array.from(pairs.entries());
}

const recentGeoRows = new Map<string, { record: GeoMetadata | null; expiresAt: number }>();
let geoWriteRevision = 0;

export async function getGeoMetadataForAccounts(
  accounts: { id: string; handle: string }[],
): Promise<Map<string, GeoMetadata>> {
  const result = new Map<string, GeoMetadata>();
  const keys = new Set<string>();
  for (const { id, handle } of accounts) {
    if (id) keys.add(id);
    if (handle) keys.add('@' + handle.toLowerCase());
  }
  const now = Date.now();
  const missing: string[] = [];
  for (const key of keys) {
    const cached = recentGeoRows.get(key);
    if (!cached || cached.expiresAt <= now) missing.push(key);
    else if (cached.record) result.set(key, cached.record);
  }
  if (!missing.length) return result;

  const revision = geoWriteRevision;
  const db = await openDatabase();
  const store = db.transaction('geo', 'readonly').objectStore('geo');
  const index = store.index('handle');
  await Promise.all(missing.map(async (key) => {
    const record = key.startsWith('@')
      ? (await reqPromise<GeoMetadata[]>(index.getAll(key.slice(1))))
        .reduce<GeoMetadata | null>((best, row) => preferredGeo(best, row), null)
      : (await reqPromise<GeoMetadata | undefined>(store.get(key))) ?? null;
    if (record) result.set(key, record);
    if (geoWriteRevision === revision) recentGeoRows.set(key, { record, expiresAt: now + 60_000 });
  }));
  while (recentGeoRows.size > 4000) recentGeoRows.delete(recentGeoRows.keys().next().value!);
  return result;
}

export async function upsertGeoMetadata(items: GeoMetadata[]): Promise<void> {
  if (!items.length) return;
  const db = await openDatabase();
  const tx = db.transaction('geo', 'readwrite');
  const store = tx.objectStore('geo');
  const invalidatedHandles = new Set<string>();
  for (const item of items) {
    const existing = await reqPromise<GeoMetadata | undefined>(store.get(item.accountId));
    if (existing?.handle) invalidatedHandles.add(existing.handle.toLowerCase());
    if (item.handle) invalidatedHandles.add(item.handle.toLowerCase());
    // When storing a real numeric accountId, merge/remove any superseded synthetic handle:... record
    let merged: GeoMetadata | null | undefined = existing;
    if (!/^handle:/i.test(item.accountId) && item.handle) {
      const syntheticKey = `handle:${item.handle.toLowerCase()}`;
      const synthetic = await reqPromise<GeoMetadata | undefined>(store.get(syntheticKey));
      if (synthetic) {
        merged = preferredGeo(merged, synthetic);
        await reqPromise(store.delete(syntheticKey));
      }
    }
    const next = reconcileGeoMetadata(item, merged);
    if (
      !existing ||
      next.code !== existing.code ||
      next.handle !== existing.handle ||
      next.provenance !== existing.provenance ||
      next.updatedAt !== existing.updatedAt ||
      next.nextRefreshAt !== existing.nextRefreshAt ||
      next.locationAccurate !== existing.locationAccurate ||
      (next.negativeUntil ?? null) !== (existing.negativeUntil ?? null) ||
      (next.lastFailureAt ?? null) !== (existing.lastFailureAt ?? null) ||
      (next.consecutiveFailures ?? 0) !== (existing.consecutiveFailures ?? 0)
    ) {
      await reqPromise(store.put(next));
    }
  }
  await txDone(tx);
  geoWriteRevision += 1;
  for (const item of items) {
    recentGeoRows.delete(item.accountId);
  }
  for (const handle of invalidatedHandles) {
    recentGeoRows.delete('@' + handle);
  }
}

export async function pruneGeoMetadata(maxRows = 50_000, maxAgeMs = 120 * 86_400_000): Promise<number> {
  const db = await openDatabase();
  const countTx = db.transaction('geo', 'readonly');
  const total = await reqPromise<number>(countTx.objectStore('geo').count());
  if (total <= maxRows) return 0;

  const targetDeletes = total - maxRows;
  const now = Date.now();
  const keysToDelete: string[] = [];
  const fallbackConfirmed: string[] = [];

  const readTx = db.transaction('geo', 'readonly');
  const store = readTx.objectStore('geo');
  const cursorReq = store.indexNames.contains('updatedAt')
    ? store.index('updatedAt').openCursor(null, 'next')
    : store.openCursor();

  await new Promise<void>((resolve, reject) => {
    cursorReq.onsuccess = () => {
      const cursor = cursorReq.result;
      if (!cursor) {
        resolve();
        return;
      }
      const row = cursor.value as GeoMetadata;
      const isConfirmed = row.provenance === 'platform_inferred' || Boolean(row.code);
      const isExpired = now - (row.updatedAt || 0) > maxAgeMs;
      if (!isConfirmed || isExpired) {
        keysToDelete.push(row.accountId);
      } else if (fallbackConfirmed.length < targetDeletes) {
        fallbackConfirmed.push(row.accountId);
      }
      if (keysToDelete.length >= targetDeletes) {
        resolve();
        return;
      }
      cursor.continue();
    };
    cursorReq.onerror = () => reject(cursorReq.error);
  });

  while (keysToDelete.length < targetDeletes && fallbackConfirmed.length > 0) {
    const next = fallbackConfirmed.shift();
    if (next) keysToDelete.push(next);
  }
  if (!keysToDelete.length) return 0;

  const delTx = db.transaction('geo', 'readwrite');
  const delStore = delTx.objectStore('geo');
  for (const key of keysToDelete) {
    delStore.delete(key);
  }
  await txDone(delTx);
  geoWriteRevision += 1;
  recentGeoRows.clear();
  return keysToDelete.length;
}

export async function upsertAnalyses(items: SemanticAnalysis[]): Promise<void> {
  if (!items.length) return;
  const db = await openDatabase();
  const tx = db.transaction('analyses', 'readwrite');
  const store = tx.objectStore('analyses');
  for (const item of items) {
    await reqPromise(store.put(item));
  }
  await txDone(tx);
}

export async function getAnalysesMap(): Promise<Map<string, SemanticAnalysis>> {
  const db = await openDatabase();
  const tx = db.transaction('analyses', 'readonly');
  const all = await reqPromise<SemanticAnalysis[]>(tx.objectStore('analyses').getAll());
  return new Map(all.map((a) => [a.postId, a]));
}

export async function upsertEmbeddings(records: EmbeddingRecord[]): Promise<void> {
  if (!records.length) return;
  const db = await openDatabase();
  const tx = db.transaction('embeddings', 'readwrite');
  const store = tx.objectStore('embeddings');
  for (const rec of records) {
    await reqPromise(store.put(rec));
  }
  await txDone(tx);
}

export async function getEmbeddingsForModel(modelId: string): Promise<Map<string, number[]>> {
  const db = await openDatabase();
  const tx = db.transaction('embeddings', 'readonly');
  const idx = tx.objectStore('embeddings').index('modelId');
  const list = await reqPromise<EmbeddingRecord[]>(idx.getAll(modelId));
  return new Map(list.map((r) => [r.postId, r.vector]));
}

export async function saveClusters(clusters: EmergingTopicCluster[]): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('clusters', 'readwrite');
  const store = tx.objectStore('clusters');
  await reqPromise(store.clear());
  for (const cluster of clusters) {
    await reqPromise(store.put(cluster));
  }
  await txDone(tx);
}

export async function getClusters(): Promise<EmergingTopicCluster[]> {
  const db = await openDatabase();
  const tx = db.transaction('clusters', 'readonly');
  return reqPromise<EmergingTopicCluster[]>(tx.objectStore('clusters').getAll());
}

export async function addFeedbackEvent(event: FeedbackEvent): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('feedback', 'readwrite');
  await reqPromise(tx.objectStore('feedback').put(event));
  await txDone(tx);
}

export async function getFeedbackEvents(limit = 500): Promise<FeedbackEvent[]> {
  const db = await openDatabase();
  const tx = db.transaction('feedback', 'readonly');
  const all = await reqPromise<FeedbackEvent[]>(tx.objectStore('feedback').getAll());
  return all.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}

export async function addInteractionEvent(event: InteractionEvent): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('interactions', 'readwrite');
  await reqPromise(tx.objectStore('interactions').put(event));
  await txDone(tx);
}

export async function getInteractionEvents(limit = 1000): Promise<InteractionEvent[]> {
  const db = await openDatabase();
  const tx = db.transaction('interactions', 'readonly');
  const all = await reqPromise<InteractionEvent[]>(tx.objectStore('interactions').getAll());
  return all.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}

export async function getLearnedInterests(): Promise<LearnedInterestItem[]> {
  const db = await openDatabase();
  const tx = db.transaction('learned_interests', 'readonly');
  const all = await reqPromise<LearnedInterestItem[]>(tx.objectStore('learned_interests').getAll());
  return all.sort((a, b) => Math.abs(b.score) - Math.abs(a.score));
}

export async function upsertLearnedInterests(items: LearnedInterestItem[]): Promise<void> {
  if (!items.length) return;
  const db = await openDatabase();
  const tx = db.transaction('learned_interests', 'readwrite');
  const store = tx.objectStore('learned_interests');
  for (const item of items) {
    await reqPromise(store.put(item));
  }
  await txDone(tx);
}

export async function clearLearnedInterests(): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction(['learned_interests', 'interactions'], 'readwrite');
  await reqPromise(tx.objectStore('learned_interests').clear());
  await reqPromise(tx.objectStore('interactions').clear());
  await txDone(tx);
}

const LOG_CATEGORY_PRIORITY: Record<FilteredPostRecord['category'], number> = {
  account: 3,
  country: 3,
  topic: 2,
  ragebait: 2,
  language: 1,
  format: 1,
  spam_safety: 1,
};

export async function saveFilteredLog(records: FilteredPostRecord[]): Promise<void> {
  if (!records.length) return;
  const db = await openDatabase();
  const tx = db.transaction('filtered_log', 'readwrite');
  const store = tx.objectStore('filtered_log');
  for (const rec of records) {
    const existing = await reqPromise<FilteredPostRecord | undefined>(store.get(rec.postId));
    if (
      existing &&
      ((LOG_CATEGORY_PRIORITY[existing.category] ?? 0) > (LOG_CATEGORY_PRIORITY[rec.category] ?? 0) ||
        preserveRecordedCountryAudit(existing, rec))
    ) {
      continue;
    }
    await reqPromise(store.put(rec));
  }
  await txDone(tx);
}

export async function getFilteredLog(): Promise<FilteredPostRecord[]> {
  const db = await openDatabase();
  const tx = db.transaction('filtered_log', 'readonly');
  return reqPromise<FilteredPostRecord[]>(tx.objectStore('filtered_log').getAll());
}

export async function getFilteredPost(id: string): Promise<FilteredPostRecord | undefined> {
  const db = await openDatabase();
  return reqPromise(db.transaction('filtered_log').objectStore('filtered_log').get(id));
}

export async function clearFilteredLogByCategory(category?: FilteredPostRecord['category']): Promise<number> {
  const db = await openDatabase();
  const all = await getFilteredLog();
  const keys = category
    ? all.filter((r) => r.category === category).map((r) => r.postId)
    : all.map((r) => r.postId);
  if (!keys.length) return 0;
  const tx = db.transaction('filtered_log', 'readwrite');
  const store = tx.objectStore('filtered_log');
  for (const key of keys) {
    store.delete(key);
  }
  await txDone(tx);
  return keys.length;
}

export async function addTelemetry(level: TelemetryEvent['level'], source: string, message: string): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('telemetry', 'readwrite');
  await reqPromise(
    tx.objectStore('telemetry').put({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      level,
      source,
      message: message.slice(0, 500),
      createdAt: Date.now(),
    })
  );
  await txDone(tx);
}

export async function pruneStorage(maxAgeDays: number, maxStoredPosts: number): Promise<number> {
  const db = await openDatabase();
  const cutoff = Date.now() - Math.max(1, maxAgeDays) * 86400_000;
  const posts = await getAllPosts(Math.max(maxStoredPosts + 1000, 10000));
  const toDelete: string[] = [];

  for (let i = 0; i < posts.length; i++) {
    const p = posts[i]!;
    if (p.lastSeenAt < cutoff || i >= maxStoredPosts) {
      toDelete.push(p.id);
    }
  }
  if (!toDelete.length) return 0;

  const tx = db.transaction(['posts', 'analyses', 'filtered_log'], 'readwrite');
  for (const id of toDelete) {
    tx.objectStore('posts').delete(id);
    tx.objectStore('analyses').delete(id);
    tx.objectStore('filtered_log').delete(id);
  }
  await txDone(tx);
  return toDelete.length;
}

export async function updatePostViewerState(
  postId: string,
  patch: Partial<PostCandidate['viewerState']>
): Promise<void> {
  const db = await openDatabase();
  const tx = db.transaction('posts', 'readwrite');
  const store = tx.objectStore('posts');
  const existing = await reqPromise<PostCandidate | undefined>(store.get(postId));
  if (existing) {
    existing.viewerState = { ...existing.viewerState, ...patch };
    await reqPromise(store.put(existing));
  }
  await txDone(tx);
}

export const PREFS_KEY = 'x_algorithm_preferences_v1';
const CUSTOM_PRESETS_KEY = 'x_algorithm_custom_presets_v1';
export const L1_GEO_STORAGE_KEY = 'x_algorithm_l1_geo_v1';
export const RATE_LIMIT_STORAGE_KEY = 'x_algorithm_rate_limit_v1';
export const LOOKUP_BUDGET_STORAGE_KEY = 'x_algorithm_lookup_budget_v1';

export interface PersistedBudgetState {
  history: number[];
  degradeLevel: number;
}

export async function loadLookupBudgetStateFromStorage(): Promise<PersistedBudgetState> {
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(LOOKUP_BUDGET_STORAGE_KEY);
    const raw = res?.[LOOKUP_BUDGET_STORAGE_KEY];
    if (Array.isArray(raw)) {
      return {
        history: raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)),
        degradeLevel: 0,
      };
    }
    if (raw && typeof raw === 'object') {
      const obj = raw as { history?: unknown; degradeLevel?: unknown };
      const history = Array.isArray(obj.history)
        ? obj.history.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        : [];
      const degradeLevel = typeof obj.degradeLevel === 'number' && Number.isFinite(obj.degradeLevel)
        ? Math.max(0, Math.min(2, Math.floor(obj.degradeLevel)))
        : 0;
      return { history, degradeLevel };
    }
  }
  return { history: [], degradeLevel: 0 };
}

export async function saveLookupBudgetStateToStorage(history: number[], degradeLevel = 0): Promise<void> {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({
      [LOOKUP_BUDGET_STORAGE_KEY]: {
        history: history.slice(-100),
        degradeLevel: Math.max(0, Math.min(2, Math.floor(degradeLevel))),
      },
    });
  }
}

export async function loadLookupBudgetHistoryFromStorage(): Promise<number[]> {
  return (await loadLookupBudgetStateFromStorage()).history;
}

export async function saveLookupBudgetHistoryToStorage(history: number[]): Promise<void> {
  await saveLookupBudgetStateToStorage(history, 0);
}

function hasChromeStorage(): boolean {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage?.local);
}

export async function loadPreferences(preferBundledModernBert = false, preferBundledSieve = false): Promise<UserPreferences> {
  const defaults = createDefaultPreferences();
  let stored: Partial<UserPreferences> | null = null;
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(PREFS_KEY);
    stored = (res?.[PREFS_KEY] as Partial<UserPreferences>) || null;
  } else if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) stored = JSON.parse(raw);
    } catch {
      stored = null;
    }
  }
  // This choice applies only to new profiles without stored preferences.
  if (!stored) return {
    ...defaults,
    filters: {
      ...defaults.filters,
      ...(preferBundledModernBert ? { aiTextModel: 'modernbert-q8' } : {}),
      ...(preferBundledSieve ? { aiImageModel: 'sieve-q8' } : {}),
    },
  };
  return {
    ...defaults,
    ...withoutRetiredFreeze(stored),
    rankingWeights: { ...defaults.rankingWeights, ...(stored.rankingWeights || {}) },
    formatPreferences: { ...defaults.formatPreferences, ...(stored.formatPreferences || {}) },
    filters: { ...defaults.filters, ...(stored.filters || {}) },
    ragebait: {
      ...defaults.ragebait,
      ...(stored.ragebait || {}),
      categories: { ...defaults.ragebait.categories, ...(stored.ragebait?.categories || {}) },
    },
    country: { ...defaults.country, ...(stored.country || {}) },
    learning: { ...defaults.learning, ...(stored.learning || {}) },
    engine: { ...defaults.engine, ...(stored.engine || {}) },
  };
}

export async function savePreferences(prefs: UserPreferences): Promise<void> {
  const current = withoutRetiredFreeze(prefs);
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [PREFS_KEY]: current });
  } else if (typeof localStorage !== 'undefined') {
    localStorage.setItem(PREFS_KEY, JSON.stringify(current));
  }
}

export async function loadAllPresets(): Promise<AlgorithmPreset[]> {
  let custom: AlgorithmPreset[] = [];
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(CUSTOM_PRESETS_KEY);
    custom = Array.isArray(res?.[CUSTOM_PRESETS_KEY]) ? res[CUSTOM_PRESETS_KEY] : [];
  } else if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(CUSTOM_PRESETS_KEY);
      if (raw) custom = JSON.parse(raw);
    } catch {
      custom = [];
    }
  }
  return [...BUILTIN_PRESETS, ...custom];
}

export async function saveCustomPresets(customPresets: AlgorithmPreset[]): Promise<void> {
  const filtered = customPresets.filter((p) => !p.builtin);
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [CUSTOM_PRESETS_KEY]: filtered });
  } else if (typeof localStorage !== 'undefined') {
    localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(filtered));
  }
}

export async function loadL1GeoTuplesFromStorage(): Promise<{ revision: number; tuples: CompactL1Tuple[] }> {
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(L1_GEO_STORAGE_KEY);
    const data = res?.[L1_GEO_STORAGE_KEY] as { revision?: number; tuples?: CompactL1Tuple[] } | undefined;
    return {
      revision: Number(data?.revision) || 0,
      tuples: Array.isArray(data?.tuples) ? data.tuples : [],
    };
  }
  return { revision: 0, tuples: [] };
}

export async function saveL1GeoTuplesToStorage(revision: number, tuples: CompactL1Tuple[]): Promise<void> {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [L1_GEO_STORAGE_KEY]: { revision, tuples } });
  }
}

export async function loadRateLimitUntilFromStorage(): Promise<number> {
  if (hasChromeStorage()) {
    const res = await chrome.storage.local.get(RATE_LIMIT_STORAGE_KEY);
    return Number(res?.[RATE_LIMIT_STORAGE_KEY]) || 0;
  }
  return 0;
}

export async function saveRateLimitUntilToStorage(until: number): Promise<void> {
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [RATE_LIMIT_STORAGE_KEY]: until });
  }
}
