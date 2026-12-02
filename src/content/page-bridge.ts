import type { FeedCountryPlan } from '../geo/feed-country-plan';
import { relatedLocationAuthors } from '../geo/countries';
import type {
  AccountProfile,
  FeedSource,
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
        resolve({ ok: false, error: 'Page bridge timeout' } as T);
      }
    }, timeoutMs);
    pendingRpc.set(requestId, (res) => {
      clearTimeout(timer);
      resolve(res as T);
    });
    window.postMessage({ channel: CHANNEL, from: 'extension', requestId, type, payload }, ORIGIN);
  });
}

let onPromotedPosts: ((ids: string[]) => void) | null = null;
let onFeedPoolUpdated: (() => void) | null = null;
let onMetadataUpdated: ((handles: string[], postIds?: string[], locationPostIds?: string[]) => void) | null = null;
let onFeedCountryPlan: ((plan: FeedCountryPlan) => void) | null = null;
let onPrefsUpdated: ((prefs: UserPreferences) => void) | null = null;

export function registerBridgeCallbacks(callbacks: {
  onPoolUpdated?: () => void;
  onPromotedPosts?: (ids: string[]) => void;
  onMetadataUpdated?: (handles: string[], postIds?: string[], locationPostIds?: string[]) => void;
  onFeedCountryPlan?: (plan: FeedCountryPlan) => void;
  onPrefsUpdated?: (prefs: UserPreferences) => void;
}): void {
  onFeedPoolUpdated = callbacks.onPoolUpdated || null;
  onPromotedPosts = callbacks.onPromotedPosts || null;
  onMetadataUpdated = callbacks.onMetadataUpdated || null;
  onFeedCountryPlan = callbacks.onFeedCountryPlan || null;
  onPrefsUpdated = callbacks.onPrefsUpdated || null;
}

let metadataGeneration = 0;

export function setupPageBridgeListeners(): void {
  const notifyMetadata = (handles: string[], postIds?: string[], locationPostIds?: string[]) => {
    metadataGeneration++;
    onMetadataUpdated?.(handles, postIds, locationPostIds);
  };
  window.addEventListener('message', async (event) => {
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
      const { posts, accounts, source } = msg.payload as {
        source: FeedSource;
        opName: string;
        posts: PostCandidate[];
        accounts: AccountProfile[];
        bottomCursor: string | null;
      };
      if (!Array.isArray(posts) || !Array.isArray(accounts)) return;
      const promoted = posts.filter((post) => post.isPromoted).map((post) => post.id);
      if (promoted.length) onPromotedPosts?.(promoted);
      const planCountries = source !== 'selected_account';
      const checkedHandles = planCountries
        ? [...new Set(posts.flatMap((post) => [post.authorHandle, ...relatedLocationAuthors(post).map(({ handle }) => handle)]))]
          .filter((handle) => !needsGeoLookup(handle))
        : [];
      const started = metadataGeneration;
      const result = await sendBg('xalg:ingest_timeline', { posts, accounts, planCountries, checkedHandles });
      const currentPlan = started === metadataGeneration;
      if (result.changedHandles?.length || result.changedPostIds?.length) {
        notifyMetadata(result.changedHandles ?? [], result.changedPostIds ?? [], result.changedLocationPostIds ?? []);
      }
      if (result.countryPlan && currentPlan) onFeedCountryPlan?.(result.countryPlan);
      onFeedPoolUpdated?.();
      return;
    }

    if (msg.type === 'about_account') {
      const result = await sendBg('xalg:ingest_about_account', msg.payload);
      if (result.changedHandles?.length) notifyMetadata(result.changedHandles);
      onFeedPoolUpdated?.();
      return;
    }

    if (msg.type === 'account_profile') {
      const result = await sendBg('xalg:ingest_account_profile', msg.payload);
      if (result.changedHandles?.length) notifyMetadata(result.changedHandles);
      return;
    }

    if (msg.type === 'reply_created' && typeof msg.payload === 'string' && /^\d+$/.test(msg.payload)) {
      await sendBg('xalg:observe_interaction', { kind: 'reply', post: { id: msg.payload } });
      return;
    }

    if (msg.type === 'rate_limit') {
      await sendBg('xalg:rate_limit', msg.payload);
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'xalg:prefs_updated' && message.payload) {
      onPrefsUpdated?.(message.payload as UserPreferences);
    }
  });
}

const geoQueue = new Set<string>();
const visibleGeoQueue = new Set<string>();
const geoRetryAfter = new Map<string, number>();
const geoCheckedUntil = new Map<string, number>();
let nextGeoRequestAt = 0;
let geoBackoffUntil = 0;
const activeLookups = new Set<string>();
let geoTimer: number | undefined;
let geoGeneration = 0;

export function needsGeoLookup(handle: string): boolean {
  return (geoCheckedUntil.get(handle) ?? 0) <= Date.now();
}

export function enqueueGeoLookups(handles: Iterable<string>, retryAt = 0, visible = true): void {
  geoBackoffUntil = Math.max(geoBackoffUntil, retryAt);
  for (const handle of handles) {
    if (!needsGeoLookup(handle)) continue;
    if (visible) visibleGeoQueue.add(handle);
    if (visible || geoQueue.size < 100) geoQueue.add(handle);
  }
  scheduleGeoLookup();
}

export function clearGeoLookupQueue(): void {
  geoQueue.clear();
  visibleGeoQueue.clear();
  geoRetryAfter.clear();
  window.clearTimeout(geoTimer);
  geoTimer = undefined;
  geoGeneration++;
}

const MAX_CONCURRENT_GEO_LOOKUPS = 2;
const GEO_REQUEST_STAGGER_MS = 1000;

function scheduleGeoLookup(): void {
  window.clearTimeout(geoTimer);
  geoTimer = undefined;
  if (activeLookups.size >= MAX_CONCURRENT_GEO_LOOKUPS || !geoQueue.size) return;
  const now = Date.now();
  let earliest = Infinity;
  let handle: string | undefined;
  for (const queue of [visibleGeoQueue, geoQueue]) {
    for (const candidate of queue) {
      if (activeLookups.has(candidate)) continue;
      const retry = geoRetryAfter.get(candidate) ?? 0;
      earliest = Math.min(earliest, retry);
      if (retry <= now) { handle = candidate; break; }
    }
    if (handle) break;
  }
  if (!Number.isFinite(earliest)) return;
  const delay = Math.max(nextGeoRequestAt, geoBackoffUntil, earliest) - now;
  if (delay > 0) {
    geoTimer = window.setTimeout(scheduleGeoLookup, Math.min(delay, 2_147_483_647));
    return;
  }
  if (!handle) return;
  activeLookups.add(handle);
  nextGeoRequestAt = now + GEO_REQUEST_STAGGER_MS;
  void resolveGeoLookup(handle, geoGeneration).finally(() => {
    activeLookups.delete(handle);
    scheduleGeoLookup();
  });
  scheduleGeoLookup();
}

async function resolveGeoLookup(handle: string, generation: number): Promise<void> {
  const result = await callPageBridge('fetch_about_account', { screenName: handle }, 13_000);
  if (generation !== geoGeneration) return;
  const hasCountry = result.ok && typeof result.about?.accountBasedIn === 'string' &&
    result.about.accountBasedIn.trim();
  const saved = hasCountry ? await sendBg('xalg:ingest_about_account', result.about) : null;
  if (generation !== geoGeneration) return;
  const definitiveEmpty = (result.ok && result.about && !hasCountry) ||
    (!result.ok && (result.status === 200 || result.status === 404));
  if (saved?.ok || definitiveEmpty) {
    visibleGeoQueue.delete(handle);
    geoQueue.delete(handle);
    geoRetryAfter.delete(handle);
    geoCheckedUntil.set(handle, Date.now() + 30 * 60_000);
    if (geoCheckedUntil.size > 2000) geoCheckedUntil.delete(geoCheckedUntil.keys().next().value!);
    metadataGeneration++;
    onMetadataUpdated?.([handle]);
  } else if ([401, 403, 429].includes(result.status)) {
    geoBackoffUntil = Math.max(geoBackoffUntil, Date.now() + 5 * 60_000, Number(result.retryAt) || 0);
  } else {
    geoRetryAfter.set(handle, Date.now() + 30_000);
  }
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
    extra: { query?: string; userId?: string } = {}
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
        await sendBg('xalg:ingest_timeline', {
          posts: res.posts,
          accounts: res.accounts || [],
        });
      }
    }
  };

  // 2. User-defined custom interests (natural-language search queries)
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

  // 3. Selected accounts
  if (prefs.engine.enableSelectedAccountFetch && prefs.engine.selectedAccounts.length > 0) {
    for (const handle of prefs.engine.selectedAccounts.slice(0, 3)) {
      if (limited) break;
      const clean = handle.replace(/^@/, '').trim();
      if (!clean) continue;
      const userRes = await callPageBridge<{ ok: boolean; account?: AccountProfile; status?: number }>(
        'fetch_user_by_screen_name',
        { screenName: clean }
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
          kind: 'profile_visit', authorHandle: identity.handle, post: { id: identity.id },
        });
      }
      const btn = target.closest('[data-testid="like"], [data-testid="retweet"], [data-testid="bookmark"]');
      if (!btn || btn.getAttribute('aria-pressed') === 'true') return;
      const testId = btn.getAttribute('data-testid');
      const kind = testId === 'like' ? 'like' : testId === 'retweet' ? 'repost' : 'bookmark';
      const observing = kind === 'like' ? prefs.learning.observeLikes :
        kind === 'repost' ? prefs.learning.observeReposts : prefs.learning.observeBookmarks;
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
    { capture: true, passive: true }
  );
}
