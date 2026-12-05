import type { CompactL1Tuple, PreRenderFilterConfig } from '../geo/country-cache';
import type {
  AccountProfile,
  FeedSource,
  FilteredPostRecord,
  GeoProvenance,
  PostCandidate,
  UserPreferences,
} from '../types/domain';

const CHANNEL = 'x-algorithm-bridge';
const ORIGIN = window.location.origin;

const pendingRpc = new Map<string, (payload: any) => void>();

export function sendBg<T = any>(type: string, payload?: unknown): Promise<T> {
  return new Promise((resolve) => {
    try {
      if (!chrome.runtime?.id) {
        resolve({ ok: false, error: 'Extension context invalidated' } as T);
        return;
      }
      chrome.runtime.sendMessage({ type, payload }, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message } as T);
        } else {
          resolve((response ?? { ok: false }) as T);
        }
      });
    } catch (err: any) {
      resolve({ ok: false, error: err?.message || 'Send failed' } as T);
    }
  });
}

export function callPageBridge<T = any>(type: string, payload?: unknown, timeoutMs = 18_000): Promise<T> {
  return new Promise((resolve) => {
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timer = setTimeout(() => {
      if (pendingRpc.has(requestId)) {
        pendingRpc.delete(requestId);
        resolve({ ok: false, status: 0, error: 'Page bridge timeout' } as T);
      }
    }, timeoutMs);
    pendingRpc.set(requestId, (res) => {
      clearTimeout(timer);
      resolve(res as T);
    });
    window.postMessage({ channel: CHANNEL, from: 'extension', requestId, type, payload }, ORIGIN);
  });
}

export interface L0SyncMeta {
  swEpoch?: string;
  l0Revision?: number;
  prefsRevision?: number;
  ruleSig?: string;
}

export function sendL1Hydrate(
  tuples: CompactL1Tuple[],
  config: PreRenderFilterConfig,
  diagnosticsEnabled: boolean,
  l0Pairs?: Array<[string, string]>,
  meta?: L0SyncMeta,
): void {
  window.postMessage(
    {
      channel: CHANNEL,
      from: 'extension',
      type: 'l1_hydrate',
      payload: { tuples, config, diagnosticsEnabled, l0Pairs, ...meta },
    },
    ORIGIN,
  );
}

export function sendL0SyncToPage(l0Pairs: Array<[string, string]>, meta?: L0SyncMeta): void {
  window.postMessage(
    { channel: CHANNEL, from: 'extension', type: 'l0_sync', payload: { l0Pairs, ...meta } },
    ORIGIN,
  );
}

export function sendL1DeltaToPage(tuples: CompactL1Tuple[]): void {
  if (!tuples.length) return;
  window.postMessage(
    { channel: CHANNEL, from: 'extension', type: 'l1_delta', payload: { tuples } },
    ORIGIN,
  );
}

export function sendConfigUpdateToPage(config: PreRenderFilterConfig, diagnosticsEnabled?: boolean, freezeHome?: boolean): void {
  window.postMessage(
    { channel: CHANNEL, from: 'extension', type: 'update_config', payload: { config, diagnosticsEnabled, freezeHome } },
    ORIGIN,
  );
}

export interface TimelineCapturedPayload {
  source: FeedSource;
  opName: string;
  posts: PostCandidate[];
  accounts: AccountProfile[];
  bottomCursor: string | null;
  topCursor: string | null;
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
    matchedProvenance?: GeoProvenance;
  }>;
  unknownAuthors: Array<{ id: string; handle: string }>;
  staleAuthors?: Array<{ id: string; handle: string }>;
  observedAt?: number;
  fallbackNeeded: boolean;
  pausedForStrictBuffer: boolean;
  withheldCount: number;
  withheldIds?: string[];
}

export interface StrictBufferStatus {
  readyCount: number;
  pendingCount: number;
  pausedCursor: boolean;
}

let onPromotedPosts: ((ids: string[]) => void) | null = null;
let onTimelineCaptured: ((payload: TimelineCapturedPayload) => void) | null = null;
let onTimelineFallback: ((info: { source: FeedSource; opName: string }) => void) | null = null;
type HomeRefreshEvent = { phase: 'manual' | 'prevented' | 'pagination' | 'unclassified'; source: FeedSource };
let onHomeRefresh: ((status: HomeRefreshEvent) => void) | null = null;
let onStrictBufferStatus: ((status: StrictBufferStatus) => void) | null = null;
let onL1Delta: ((tuples: CompactL1Tuple[], revision: number) => void) | null = null;
let onL0Sync: ((l0Pairs: Array<[string, string]>, meta?: L0SyncMeta) => void) | null = null;
let onPrefsUpdated: ((prefs: UserPreferences) => void) | null = null;
let onRateLimitUpdated: ((until: number, stats?: any) => void) | null = null;

export function registerBridgeCallbacks(callbacks: {
  onPromotedPosts?: (ids: string[]) => void;
  onTimelineCaptured?: (payload: TimelineCapturedPayload) => void;
  onTimelineFallback?: (info: { source: FeedSource; opName: string }) => void;
  onHomeRefresh?: (status: HomeRefreshEvent) => void;
  onStrictBufferStatus?: (status: StrictBufferStatus) => void;
  onL1Delta?: (tuples: CompactL1Tuple[], revision: number) => void;
  onL0Sync?: (l0Pairs: Array<[string, string]>, meta?: L0SyncMeta) => void;
  onPrefsUpdated?: (prefs: UserPreferences) => void;
  onRateLimitUpdated?: (until: number, stats?: any) => void;
}): void {
  onPromotedPosts = callbacks.onPromotedPosts || null;
  onTimelineCaptured = callbacks.onTimelineCaptured || null;
  onTimelineFallback = callbacks.onTimelineFallback || null;
  onHomeRefresh = callbacks.onHomeRefresh || null;
  onStrictBufferStatus = callbacks.onStrictBufferStatus || null;
  onL1Delta = callbacks.onL1Delta || null;
  onL0Sync = callbacks.onL0Sync || null;
  onPrefsUpdated = callbacks.onPrefsUpdated || null;
  onRateLimitUpdated = callbacks.onRateLimitUpdated || null;
}

export function setupPageBridgeListeners(): void {
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== ORIGIN) return;
    const msg = event.data;
    if (!msg || msg.channel !== CHANNEL || msg.from !== 'page') return;

    if (msg.type === 'rpc_reply' && msg.replyTo) {
      const resolver = pendingRpc.get(msg.replyTo);
      if (resolver) {
        pendingRpc.delete(msg.replyTo);
        resolver(msg.payload);
      }
      return;
    }

    if (msg.type === 'timeline_captured') {
      const payload = msg.payload as TimelineCapturedPayload;
      if (!Array.isArray(payload?.posts) || !Array.isArray(payload?.accounts)) return;
      const promoted = payload.posts.filter((p) => p.isPromoted).map((p) => p.id);
      if (promoted.length) onPromotedPosts?.(promoted);
      onTimelineCaptured?.(payload);
      return;
    }

    if (msg.type === 'l1_inline_delta' && Array.isArray(msg.payload?.tuples)) {
      onL1Delta?.(msg.payload.tuples as CompactL1Tuple[], 0);
      return;
    }

    if (msg.type === 'timeline_fallback') {
      onTimelineFallback?.(msg.payload);
      return;
    }

    if (msg.type === 'home_refresh' && ['manual', 'prevented', 'pagination', 'unclassified'].includes(msg.payload?.phase)) {
      onHomeRefresh?.(msg.payload);
      return;
    }

    if (msg.type === 'strict_buffer_status') {
      onStrictBufferStatus?.(msg.payload as StrictBufferStatus);
      return;
    }

    if (msg.type === 'about_account') {
      void sendBg('xalg:ingest_about_account', msg.payload);
      return;
    }

    if (msg.type === 'account_profile') {
      void sendBg('xalg:ingest_account_profile', msg.payload);
      return;
    }

    if (msg.type === 'reply_created' && typeof msg.payload === 'string' && /^\d+$/.test(msg.payload)) {
      void sendBg('xalg:observe_interaction', { kind: 'reply', post: { id: msg.payload } });
      return;
    }

    if (msg.type === 'rate_limit') {
      void sendBg('xalg:rate_limit', msg.payload);
      return;
    }

    if (msg.type === 'native_about_started') {
      void sendBg('xalg:native_about_started', msg.payload);
      return;
    }

    if (msg.type === 'native_about_finished') {
      void sendBg('xalg:native_about_finished', msg.payload);
      return;
    }
  });

  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type === 'xalg:prefs_updated' && message.payload) {
      onPrefsUpdated?.(message.payload as UserPreferences);
      return;
    }
    if (message?.type === 'xalg:l1_delta' && Array.isArray(message.payload?.tuples)) {
      const tuples = message.payload.tuples as CompactL1Tuple[];
      sendL1DeltaToPage(tuples);
      onL1Delta?.(tuples, Number(message.payload.revision) || 0);
      return;
    }
    if (message?.type === 'xalg:l0_sync' && Array.isArray(message.payload?.pairs)) {
      const l0Pairs = message.payload.pairs as Array<[string, string]>;
      const meta: L0SyncMeta = {
        swEpoch: typeof message.payload.swEpoch === 'string' ? message.payload.swEpoch : undefined,
        l0Revision: typeof message.payload.l0Revision === 'number' ? message.payload.l0Revision : undefined,
        prefsRevision: typeof message.payload.prefsRevision === 'number' ? message.payload.prefsRevision : undefined,
        ruleSig: typeof message.payload.ruleSig === 'string' ? message.payload.ruleSig : undefined,
      };
      sendL0SyncToPage(l0Pairs, meta);
      onL0Sync?.(l0Pairs, meta);
      return;
    }
    if (message?.type === 'xalg:rate_limit_updated') {
      onRateLimitUpdated?.(Number(message.payload?.rateLimitedUntil) || 0, message.payload?.schedulerStats);
      return;
    }
    if (message?.type === 'xalg:run_geo_lookup' && typeof message.handle === 'string') {
      void callPageBridge('fetch_about_account', { screenName: message.handle }, 10_000).then(reply);
      return true;
    }
  });
}

/**
 * Actively collects fresh posts from multiple X sources in parallel / sequence:
 * For You, Following, Custom Natural-Language Interest Searches, and Selected Accounts.
 */
export async function collectExtraSources(prefs: UserPreferences): Promise<{
  fetchedPosts: number;
  sourcesChecked: string[];
}> {
  let fetchedPosts = 0;
  let limited = false;
  const sourcesChecked: string[] = [];

  const pullSource = async (
    key: string,
    source: FeedSource,
    extra: { query?: string; userId?: string } = {},
  ) => {
    if (limited) return;
    const res = await callPageBridge<{
      ok: boolean;
      posts?: PostCandidate[];
      accounts?: AccountProfile[];
      bottomCursor?: string | null;
      status?: number;
    }>('fetch_timeline_source', { source, ...extra });

    if (res.status === 429) limited = true;
    if (res?.ok && res.posts) {
      sourcesChecked.push(key);
      if (res.posts.length) {
        fetchedPosts += res.posts.length;
        await sendBg('xalg:ingest_timeline_bg', {
          posts: res.posts,
          accounts: res.accounts || [],
          source,
        });
      }
    }
  };

  if (prefs.engine.enableActiveInterestSearch && prefs.customInterests.length > 0) {
    const activeInterests = prefs.customInterests
      .filter((ci) => ci.preference >= 55)
      .slice(0, 2);
    for (const ci of activeInterests) {
      const searchTerms = ci.description
        .replace(/[^\w\s-]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 3)
        .slice(0, 3)
        .join(' OR ');
      const q = searchTerms || ci.name;
      await new Promise((r) => setTimeout(r, 350));
      await pullSource(`interest:${ci.id}`, 'interest_search', { query: q });
    }
  }

  if (prefs.engine.enableSelectedAccountFetch && prefs.engine.selectedAccounts.length > 0) {
    for (const handle of prefs.engine.selectedAccounts.slice(0, 3)) {
      if (limited) break;
      const clean = handle.replace(/^@/, '').trim();
      if (!clean) continue;
      const userRes = await callPageBridge<{ ok: boolean; account?: AccountProfile; status?: number }>(
        'fetch_user_by_screen_name',
        { screenName: clean },
      );
      if (userRes.status === 429) limited = true;
      if (userRes?.ok && userRes.account?.id) {
        await sendBg('xalg:ingest_account_profile', userRes.account);
        await pullSource(`account:${clean}`, 'selected_account', { userId: userRes.account.id });
      }
    }
  }

  return { fetchedPosts, sourcesChecked };
}

/**
 * Passively observes likes, reposts, bookmarks, and profile visits on X's native DOM
 * so adaptive learning works across both native X tabs and Your Algorithm.
 */
export function attachNativeInteractionObserver(
  getPrefs: () => UserPreferences | null,
  getIdentity: (article: HTMLElement) => { id: string; handle: string } | null,
): void {
  document.addEventListener(
    'click',
    (event) => {
      const prefs = getPrefs();
      if (!prefs?.learning.enabled) return;
      const target = event.target as HTMLElement | null;
      if (!target || target.closest('#x-algorithm-timeline-root')) return;

      const article = target.closest<HTMLElement>('article[data-testid="tweet"]');
      if (!article) return;
      const identity = getIdentity(article);
      if (!identity) return;

      const profilePath = target.closest<HTMLAnchorElement>('a[href^="/"]')?.pathname;
      const profileHandle = profilePath?.match(/^\/([a-z0-9_]{1,15})$/i)?.[1]?.toLowerCase();
      if (prefs.learning.observeProfileVisits && profileHandle === identity.handle) {
        void sendBg('xalg:observe_interaction', {
          kind: 'profile_visit',
          authorHandle: identity.handle,
          post: { id: identity.id },
        });
      }
      const btn = target.closest('[data-testid="like"], [data-testid="retweet"], [data-testid="bookmark"]');
      if (!btn || btn.getAttribute('aria-pressed') === 'true') return;
      const testId = btn.getAttribute('data-testid');
      const kind = testId === 'like' ? 'like' : testId === 'retweet' ? 'repost' : 'bookmark';
      const observing =
        kind === 'like'
          ? prefs.learning.observeLikes
          : kind === 'repost'
          ? prefs.learning.observeReposts
          : prefs.learning.observeBookmarks;
      if (!observing) return;
      const text = article.querySelector('[data-testid="tweetText"]')?.textContent || '';
      void sendBg('xalg:observe_interaction', {
        kind,
        authorHandle: identity.handle,
        post: {
          id: identity.id,
          authorHandle: identity.handle,
          text,
        },
      });
    },
    { capture: true, passive: true },
  );
}
