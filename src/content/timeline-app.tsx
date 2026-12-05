import { createMediaGridController, isSearchMediaGrid } from './search-media-grid';
/**
 * X Algorithm v1.3.0 — Lightweight DOM companion layer.
 *
 * Country filtering happens pre-render in x-bridge.ts using the hydrated L1 cache.
 * This content script hydrates L1 at document_start, scopes a minimal observer to the
 * timeline column, handles Smooth-mode late exclusions & unsupported fallbacks via O(1)
 * handle-to-article indexes, manages AI/content checks asynchronously, and renders the
 * single On/Off toggle + honest status controls.
 */
import { simpleTextHash } from '../collector/graphql-parser';
import { PerfDiagnostics } from '../diagnostics/perf-diagnostics';
import { evaluateDeterministicContentRules, needsSemanticContentCheck, needsSpecialContentCheck } from '../filters/filter-engine';
import { organicPromotionReason } from '../filters/promotion';
import { countryRuleSignature, hasLocationExclusions, relatedLocationAuthors } from '../geo/countries';
import {
  L0BlockedAccounts,
  L1CountryCache,
  decodeL1Tuples,
  evaluatePostPreRender,
  extractPreRenderConfig,
  type CompactL1Tuple,
  type PreRenderFilterConfig,
} from '../geo/country-cache';
import { liveFilterSettings } from '../geo/feed-country-plan';
import { hasStandaloneAiMediaCredit, neuralAiEnabled, textForAiDetection, photosForAiDetection, selectedAiImageModel, type AiDetectionResult, type AiDetectorKind } from '../ml/ai-content';
import { L1_GEO_STORAGE_KEY, PREFS_KEY } from '../storage/db';
import type { FeedSource, PostCandidate, PostFormat, PostMedia, UserPreferences } from '../types/domain';
import { isNativeAd } from './native-ads';
import {
  attachNativeInteractionObserver,
  callPageBridge,
  collectExtraSources,
  registerBridgeCallbacks,
  sendBg,
  sendConfigUpdateToPage,
  sendL0SyncToPage,
  sendL1DeltaToPage,
  sendL1Hydrate,
  setupPageBridgeListeners,
  type L0SyncMeta,
  type StrictBufferStatus,
  type TimelineCapturedPayload,
} from './page-bridge';
import './timeline.css';

const TOGGLE_ID = 'x-algorithm-filter-toggle';
const STATUS_PILL_ID = 'x-algorithm-status-pill';
const ARTICLE = '[data-testid="tweet"]';
const COLUMN = ':is([data-testid="primaryColumn"], main, [role="main"])';
const AD_WIDGET = '[data-testid="trend"], [data-testid="eventHero"], [data-testid="UserCell"]';
const HIDDEN_ATTR = 'data-xa-hidden';
const neuralHides = new WeakMap<HTMLElement, { id: string; detector: AiDetectorKind; inputs: string }>();
const LOCATION_HIDDEN = 'data-xa-location-blocked';
const FROZEN_ATTR = 'data-xa-frozen';
const MAX_CONTENT_BATCH = 20;
const MAX_CARDS_PER_FRAME = 20;

const l0Cache = new L0BlockedAccounts(50_000);
const l1Cache = new L1CountryCache(10_000);
const PAGE_SESSION_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const diagnostics = new PerfDiagnostics();
const paidPostIds = new Set<string>();
const domHiddenPostIds = new Set<string>();
const loggedCountryBlocks = new Set<string>();
const dirtyAdCards = new Set<HTMLElement>();
const dirtyCards = new Set<HTMLElement>();
const domMutatedCards = new WeakSet<HTMLElement>();
const articlesByHandle = new Map<string, Set<HTMLElement>>();
const articlesByPostId = new Map<string, HTMLElement>();
const seenBatchPostKeys = new Map<string, string>();

const NUMERIC_ID_RE = /^\d+$/;
const VALID_HANDLE_RE = /^[a-z0-9_]{1,15}$/;
const MAX_POST_IDENTITIES = 400;
const MAX_HANDLE_IDS = 1500;
const recentStaleQueued = new Map<string, number>();

interface CapturedPostAuthorMeta {
  authorId: string;
  authorHandle: string;
  quotedId?: string;
  quotedAuthorId?: string;
  quotedHandle?: string;
  reposterId?: string;
  reposterHandle?: string;
}

const capturedPostAuthors = new Map<string, CapturedPostAuthorMeta>();
const trustedHandleToId = new Map<string, { id: string; observedAt: number }>();
const trustedIdToHandle = new Map<string, { handle: string; observedAt: number }>();

function registerTrustedIdentity(accountId?: string | null, handle?: string | null, observedAt = Date.now()): boolean {
  const id = accountId ? String(accountId) : '';
  const normHandle = String(handle || '').toLowerCase();
  if (!NUMERIC_ID_RE.test(id) || !VALID_HANDLE_RE.test(normHandle)) return false;

  const existingForId = trustedIdToHandle.get(id);
  if (existingForId && existingForId.observedAt > observedAt) {
    return false;
  }

  const existingForHandle = trustedHandleToId.get(normHandle);
  if (existingForHandle && existingForHandle.id !== id && existingForHandle.observedAt > observedAt) {
    // Newer owner already holds this reassigned handle; update ID -> handle map only if free
    return false;
  }

  // Handle rename: clean up old handle alias belonging to this account ID
  if (existingForId && existingForId.handle !== normHandle) {
    const oldAlias = trustedHandleToId.get(existingForId.handle);
    if (oldAlias?.id === id) {
      trustedHandleToId.delete(existingForId.handle);
    }
  }

  // Handle reassignment: unlink previous owner's handle pointer when newer owner claims @handle
  if (existingForHandle && existingForHandle.id !== id) {
    const prevOwner = trustedIdToHandle.get(existingForHandle.id);
    if (prevOwner?.handle === normHandle) {
      trustedIdToHandle.delete(existingForHandle.id);
    }
  }

  const changed = existingForHandle?.id !== id;
  trustedIdToHandle.delete(id);
  trustedIdToHandle.set(id, { handle: normHandle, observedAt });
  trustedHandleToId.delete(normHandle);
  trustedHandleToId.set(normHandle, { id, observedAt });

  while (trustedIdToHandle.size > MAX_HANDLE_IDS) {
    trustedIdToHandle.delete(trustedIdToHandle.keys().next().value!);
  }
  while (trustedHandleToId.size > MAX_HANDLE_IDS) {
    trustedHandleToId.delete(trustedHandleToId.keys().next().value!);
  }
  return changed;
}

function resolveDomNumericAuthorId(
  handle: string,
  tweetId?: string | null,
  role: 'primary' | 'quote' | 'repost' = 'primary',
): string {
  const normHandle = handle.toLowerCase();
  if (tweetId) {
    const postMeta = capturedPostAuthors.get(tweetId);
    if (postMeta) {
      if (role === 'primary' && postMeta.authorHandle === normHandle && NUMERIC_ID_RE.test(postMeta.authorId)) {
        return postMeta.authorId;
      }
      if (role === 'quote' && postMeta.quotedHandle === normHandle && postMeta.quotedAuthorId && NUMERIC_ID_RE.test(postMeta.quotedAuthorId)) {
        return postMeta.quotedAuthorId;
      }
      if (role === 'repost' && postMeta.reposterHandle === normHandle && postMeta.reposterId && NUMERIC_ID_RE.test(postMeta.reposterId)) {
        return postMeta.reposterId;
      }
    }
  }
  const l1Match = l1Cache.peek(null, normHandle);
  if (l1Match && NUMERIC_ID_RE.test(l1Match.accountId) && l1Match.handle === normHandle) {
    return l1Match.accountId;
  }
  const mapped = trustedHandleToId.get(normHandle);
  if (mapped && NUMERIC_ID_RE.test(mapped.id)) {
    return mapped.id;
  }
  return `handle:${normHandle}`;
}

interface SchedulerStatusInfo {
  rateLimited?: boolean;
  budgetPaused?: boolean;
  nativePaused?: boolean;
  pausedUntil?: number;
  backoffUntil?: number;
  queued?: number;
}

let prefs: UserPreferences | null = null;
let filterConfig: PreRenderFilterConfig | null = null;
let enabled = false;
let prefsRevision = 1;
let geoRevision = 1;
let lookupGeneration = 1;
let filterRuleKey = '';
let l1SentToPage = false;
let activeSwEpoch = '';
let lastSwL0Rev = -1;
let lastSwL1Rev = 0;
let lastSwPrefsRev = -1;
let lastScrollAt = 0;

let networkBlockedCount = 0;
let domHiddenCount = 0;
let strictStatus: StrictBufferStatus = { readyCount: 0, pendingCount: 0, pausedCursor: false };
let showedReloadHintForNetworkFilter = false;
let fallbackActive = false;
let rateLimitedUntil = 0;
let schedulerStats: SchedulerStatusInfo | null = null;
let adaptiveDegradedUntil = 0;
let slowFrameStreak = 0;
let fastFrameStreak = 0;

function isAdaptiveOverloaded(now = Date.now()): boolean {
  return adaptiveDegradedUntil > now;
}

function formatPauseRemaining(until: number): string {
  const sec = Math.max(1, Math.ceil((until - Date.now()) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.ceil(sec / 60);
  return `${min}m`;
}

function isLookupPaused(now = Date.now()): boolean {
  if (rateLimitedUntil > now) return true;
  if (schedulerStats?.rateLimited && (schedulerStats.backoffUntil || 0) > now) return true;
  if (schedulerStats?.budgetPaused && (schedulerStats.pausedUntil || 0) > now) return true;
  return false;
}

interface CardState {
  post: PostCandidate;
  sig: string;
  prefsRev: number;
  geoRev: number;
  settledContent: boolean;
  authors: string[];
  promoted: boolean;
  unresolvedLocation: boolean;
  extractedWithAi: boolean;
  mediaUrls: string[];
}

interface Decision {
  id: string;
  keep: boolean;
  reasons: string[];
  collapseReason?: string | null;
  category?: string | null;
  hard?: boolean;
  neural?: boolean;
  detector?: 'ragebait' | 'ai';
}

type AiCard = { state: CardState; applies: (article: HTMLElement, state: CardState) => boolean; enqueuedAt: number };
const aiPending = { text: new Map<HTMLElement, AiCard>(), image: new Map<HTMLElement, AiCard>() };
const aiInFlight = new Set<keyof typeof aiPending>();
let aiScheduledTimer: number | null = null;
let lastAiDetector: keyof typeof aiPending = 'text';
let aiScope = 0;

let cardStates = new WeakMap<HTMLElement, CardState>();
const contentPending = new Map<HTMLElement, CardState>();
let contentFlushTimer: number | null = null;
let evaluatingContent = false;
let scanScheduled = false;
let frozenIds: string[] | null = null;
let frozenScrollY = 0;
let onFeed = false;
let feedRoute = '';

const dwellIds = new WeakMap<HTMLElement, string>();
const dwellTimers = new Map<HTMLElement, number>();
const dwellSeen = new Set<string>();
let dwellObserver: IntersectionObserver | null = null;
const viewportVisible = new WeakSet<HTMLElement>();
const viewportPendingAuthors = new WeakMap<HTMLElement, Array<{ handle: string; accountId?: string }>>();
let viewportObserver: IntersectionObserver | null = null;
let activeObserver: MutationObserver | null = null;
let observedRoot: Node | null = null;

function hashText(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

function identityOf(article: HTMLElement): { id: string; handle: string } | null {
  const header = Array.from(article.querySelectorAll('[data-testid="User-Name"]')).find((candidate) => {
    const wrapper = candidate.closest('[role="link"]');
    return !wrapper || !article.contains(wrapper);
  });
  const profile = header?.querySelector<HTMLAnchorElement>('a[href^="/"]');
  const profileHandle = profile?.pathname.match(/^\/([a-z0-9_]{1,15})$/i)?.[1];
  const timestamp = article.querySelector('time');
  const quote = timestamp?.closest('[role="link"]');
  const link =
    header?.querySelector<HTMLAnchorElement>('a[href*="/status/"]') ??
    (!quote || !article.contains(quote) ? timestamp?.closest<HTMLAnchorElement>('a[href*="/status/"]') : null);
  const id = link?.pathname.match(/\/status\/(\d+)(?:\/|$)/)?.[1];
  const pathHandle = link?.pathname.match(/^\/([a-z0-9_]{1,15})\/status\//i)?.[1];
  if (!id || (profileHandle && pathHandle && profileHandle.toLowerCase() !== pathHandle.toLowerCase())) return null;
  const handle = (profileHandle || pathHandle)?.toLowerCase();
  return handle ? { id, handle } : null;
}

function articleIdOf(article: HTMLElement): string | null {
  return identityOf(article)?.id ?? null;
}

function readCount(root: HTMLElement, testId: string): number {
  const el = root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  const label = el?.getAttribute('aria-label') || el?.textContent || '';
  const m = label.match(/([\d.,]+)\s*([KMB])?/i);
  if (!m) return 0;
  const value = Number((m[1] || '0').replace(/,/g, ''));
  const suffix = m[2]?.toUpperCase();
  const mult = suffix === 'K' ? 1000 : suffix === 'M' ? 1_000_000 : suffix === 'B' ? 1_000_000_000 : 1;
  return Math.round(value * mult);
}

function isPressed(root: HTMLElement, testId: string): boolean {
  const el = root.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  return el?.getAttribute('aria-pressed') === 'true';
}

function activeSource(): FeedSource {
  if (/^\/search(?:\/|$)/i.test(location.pathname)) return 'topic_search';
  if (!/^\/home(?:\/|$)/i.test(location.pathname)) return 'recommended';
  const selected = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"][aria-selected="true"]'))
    .map((t) => (t.textContent || '').toLowerCase())
    .join(' ');
  if (selected.includes('following')) return 'following';
  return 'for_you';
}

function quotedPostContainer(article: HTMLElement): HTMLElement | null {
  const explicit = article.querySelector<HTMLElement>('[data-testid="quote"]');
  if (explicit) return explicit;
  const links = article.querySelectorAll<HTMLElement>('[role="link"]');
  for (let i = 0; i < links.length; i++) {
    const candidate = links[i]!;
    if (candidate.closest('[data-testid="card.wrapper"], [data-testid="tweetText"]')) continue;
    if (candidate.querySelector('[data-testid="User-Name"], a[href*="/status/"] time')) {
      return candidate;
    }
  }
  return null;
}

function primaryTweetText(article: HTMLElement, quote: HTMLElement | null): HTMLElement | undefined {
  if (!quote) return article.querySelector<HTMLElement>('[data-testid="tweetText"]') ?? undefined;
  return Array.from(article.querySelectorAll<HTMLElement>('[data-testid="tweetText"]'))
    .find((node) => !quote?.contains(node));
}

function readAuthorText(node?: HTMLElement): string {
  const plain = node?.textContent || '';
  // textContent concatenates spans around actual <br> elements. Recover author
  // caption lines without reading innerText or forcing layout on the scroll path.
  if (!node || !/(?:generated|created|made) (?:with|by|using) |#AI(?:art|generatedart|イラスト)/i.test(plain) || !node.querySelector('br')) return plain;
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let text = '';
  for (let child = walker.nextNode(); child; child = walker.nextNode()) {
    if (child.nodeType === Node.TEXT_NODE) text += child.nodeValue || '';
    else if ((child as Element).tagName === 'BR') text += '\n';
  }
  return text;
}

function articlePhotos(article: HTMLElement, quote: HTMLElement | null): HTMLImageElement[] {
  return Array.from(article.querySelectorAll<HTMLImageElement>('img[src*="pbs.twimg.com/media/"]'))
    .filter((image) => !quote?.contains(image) && !image.closest('[data-testid="videoPlayer"], [data-testid="card.wrapper"]')).slice(0, 4);
}

function hasAiLabel(article: HTMLElement, quote: HTMLElement | null): boolean {
  const candidates = article.querySelectorAll<HTMLElement>('[aria-label], span');
  for (let i = 0; i < candidates.length; i++) {
    const element = candidates[i]!;
    const label = element.getAttribute('aria-label');
    const raw = label ? label.trim() : element.childElementCount === 0 ? element.textContent?.trim() || '' : '';
    if (!raw || raw.length > 24 || !/^made with ai$/i.test(raw)) continue;
    if (
      !quote?.contains(element) &&
      !element.closest('[data-testid="tweetText"], [data-testid="User-Name"], [data-testid="card.wrapper"]')
    ) {
      return true;
    }
  }
  return false;
}

const RESERVED_X_PATHS = new Set([
  'i',
  'home',
  'explore',
  'notifications',
  'messages',
  'settings',
  'search',
  'compose',
  'hashtag',
  'tos',
  'privacy',
]);

function quoteAuthorOf(quote: HTMLElement | null) {
  if (!quote) return null;
  const directLink =
    quote.querySelector('a[href*="/status/"] time')?.closest<HTMLAnchorElement>('a') ??
    Array.from(quote.querySelectorAll<HTMLAnchorElement>('a[href*="/status/"]')).find((a) => {
      const m = a.pathname.match(/^\/([a-z0-9_]{1,15})\/status\/(\d+)/i);
      return Boolean(m && !RESERVED_X_PATHS.has(m[1]!.toLowerCase()));
    });
  const statusMatch = directLink?.pathname.match(/^\/([a-z0-9_]{1,15})\/status\/(\d+)/i);
  if (statusMatch && !RESERVED_X_PATHS.has(statusMatch[1]!.toLowerCase())) {
    return { handle: statusMatch[1]!.toLowerCase(), id: statusMatch[2]! };
  }

  // Live X quote cards frequently wrap <time> inside a clickable <div role="link"> without <a href*="/status/">
  const userName = quote.querySelector<HTMLElement>('[data-testid="User-Name"]');
  if (userName) {
    const profileAnchor = Array.from(userName.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')).find((a) => {
      const m = a.pathname.match(/^\/([a-z0-9_]{1,15})(?:\/|$)/i);
      return Boolean(m && !RESERVED_X_PATHS.has(m[1]!.toLowerCase()));
    });
    const linkHandle = profileAnchor?.pathname.match(/^\/([a-z0-9_]{1,15})(?:\/|$)/i)?.[1];
    if (linkHandle) return { handle: linkHandle.toLowerCase(), id: '' };

    const handleMatch = userName.textContent?.match(/@([a-z0-9_]{1,15})\b/i);
    if (handleMatch) return { handle: handleMatch[1]!.toLowerCase(), id: '' };
  }

  const fallbackProfile = Array.from(quote.querySelectorAll<HTMLAnchorElement>('a[href^="/"]')).find((a) => {
    if (a.closest('[data-testid="tweetText"]')) return false;
    const m = a.pathname.match(/^\/([a-z0-9_]{1,15})$/i);
    return Boolean(m && !RESERVED_X_PATHS.has(m[1]!.toLowerCase()));
  });
  const fallbackHandle = fallbackProfile?.pathname.match(/^\/([a-z0-9_]{1,15})$/i)?.[1];
  return fallbackHandle ? { handle: fallbackHandle.toLowerCase(), id: '' } : null;
}

function repostAuthorOf(article: HTMLElement): string | null {
  return (
    article
      .querySelector<HTMLAnchorElement>('[data-testid="socialContext"] a[href^="/"]')
      ?.pathname.match(/^\/([a-z0-9_]{1,15})$/i)?.[1]
      ?.toLowerCase() ?? null
  );
}

function parseArticle(
  article: HTMLElement,
  source: FeedSource,
  id: string,
  handle: string,
  promoted: boolean,
  aiLabel: boolean,
  quote: ReturnType<typeof quoteAuthorOf>,
  repostHandle: string | null,
  authorText: HTMLElement | undefined,
  textSample: string,
  quoteText: string,
  photos: HTMLImageElement[],
): PostCandidate {
  const text = textSample.trim();
  const nameEl = article.querySelector<HTMLElement>('[data-testid="User-Name"]');
  const headerText = nameEl?.textContent || '';
  const avatar = article.querySelector<HTMLImageElement>('img[alt]')?.getAttribute('src') || '';
  const name = (article.querySelector<HTMLImageElement>('img[alt]')?.getAttribute('alt') || handle).slice(0, 120);
  const timeEl = article.querySelector<HTMLTimeElement>('time[datetime]');
  const createdAt = timeEl ? Date.parse(timeEl.getAttribute('datetime') || '') || Date.now() : Date.now();

  const quoteContainer = quote ? quotedPostContainer(article) : null;
  const mediaFrom = (images: HTMLImageElement[]): PostMedia[] => images.map(
    (image) => ({ id: image.src, type: 'photo', url: image.currentSrc || image.src }),
  );
  const media = mediaFrom(photos);
  const formats: PostFormat[] = [];
  if (article.querySelector('video, [data-testid="videoPlayer"]')) formats.push('video');
  else if (article.querySelector('[data-testid="gif"]')) formats.push('gif');
  else if (media.length) formats.push('image');
  else formats.push('text');
  if (article.querySelector('[data-testid="poll"]')) formats.push('poll');
  if (text.length > 600) formats.push('long_form');

  const socialContext = article.querySelector('[data-testid="socialContext"]')?.textContent || '';
  const kind: PostCandidate['kind'] = /reposted/i.test(socialContext || headerText)
    ? 'repost'
    : /replying to/i.test(headerText)
    ? 'reply'
    : quote || article.querySelector('[data-testid="quote"]')
    ? 'quote'
    : 'post';
  const now = Date.now();

  const resolvedPrimaryId = resolveDomNumericAuthorId(handle, id, 'primary');
  const resolvedQuoteId = quote ? resolveDomNumericAuthorId(quote.handle, id, 'quote') : null;
  const resolvedRepostId = kind === 'repost' && repostHandle ? resolveDomNumericAuthorId(repostHandle, id, 'repost') : null;

  return {
    id,
    canonicalId: id,
    authorId: resolvedPrimaryId,
    authorHandle: handle,
    authorName: name,
    authorAvatar: avatar,
    authorVerified: Boolean(article.querySelector('[data-testid="icon-verified"], [aria-label="Verified account"]')),
    authorBlueVerified: Boolean(article.querySelector('[aria-label="Verified account"]')),
    isFollowing: null,
    isFollowedBy: null,
    isMutual: null,
    createdAt,
    collectedAt: now,
    lastSeenAt: now,
    sources: [source],
    aiMediaDisclosed: aiLabel,
    kind,
    isThread: false,
    inReplyToId: null,
    inReplyToHandle: null,
    repostedByHandle: kind === 'repost' ? repostHandle : null,
    repostedById: resolvedRepostId,
    repostedByName: null,
    text,
    isLongForm: text.length > 600,
    language: authorText?.getAttribute('lang')?.toLowerCase() || 'und',
    formats,
    media,
    poll: null,
    card: null,
    quotedPost: quote
      ? {
          id: quote.id,
          authorId: resolvedQuoteId || ('handle:' + quote.handle),
          authorHandle: quote.handle,
          authorName: quote.handle,
          isVerified: false,
          createdAt: 0,
          text: quoteText,
          media: quoteContainer ? mediaFrom(articlePhotos(quoteContainer, null)) : [],
        }
      : null,
    urls: [],
    hashtags: Array.from(text.matchAll(/#([\p{L}\p{N}_]+)/gu)).map((m) => m[1]!),
    mentions: Array.from(text.matchAll(/@([a-zA-Z0-9_]{1,15})/g)).map((m) => m[1]!),
    metrics: {
      views: readCount(article, 'views'),
      likes: readCount(article, 'like'),
      reposts: readCount(article, 'retweet'),
      replies: readCount(article, 'reply'),
      bookmarks: readCount(article, 'bookmark'),
      quotes: 0,
    },
    viewerState: {
      liked: isPressed(article, 'like'),
      reposted: isPressed(article, 'retweet'),
      bookmarked: isPressed(article, 'bookmark'),
    },
    textHash: simpleTextHash(text),
    isPromoted: promoted,
  };
}

function indexArticleAuthors(article: HTMLElement, newAuthors: string[], oldAuthors?: string[]): void {
  if (oldAuthors) {
    for (const h of oldAuthors) {
      const set = articlesByHandle.get(h);
      if (set) {
        set.delete(article);
        if (set.size === 0) articlesByHandle.delete(h);
      }
    }
  }
  for (const h of newAuthors) {
    if (!h) continue;
    let set = articlesByHandle.get(h);
    if (!set) {
      set = new Set();
      articlesByHandle.set(h, set);
    }
    set.add(article);
  }
}

function neuralInputs(post: PostCandidate, detector: AiDetectorKind): string {
  return detector === 'text'
    ? textForAiDetection(post) ?? ''
    : JSON.stringify(photosForAiDetection(post, selectedAiImageModel(prefs!.filters)).sort());
}

function restoreArticle(article: HTMLElement): void {
  neuralHides.delete(article);
  article.removeAttribute(HIDDEN_ATTR);
  article.removeAttribute(LOCATION_HIDDEN);
  article.removeAttribute('data-xa-reason');
  article.removeAttribute('data-xa-hard-decision');
  article.removeAttribute('data-xa-neural-decision');
  article.removeAttribute('data-xa-ai-trace');
  article.removeAttribute('data-xa-user-revealed');
  const reveal = article.previousElementSibling;
  if (reveal?.matches('.xa-reveal')) reveal.remove();
}

function applyDecision(article: HTMLElement, verdict: Decision): void {
  const reason = verdict.collapseReason || verdict.reasons.join(' · ');
  const isHardCategory = Boolean(verdict.hard) || verdict.category === 'country' || verdict.category === 'account';
  // Secondary content / AI decisions must never clear or override an active hard location/account block.
  if (!isHardCategory && (article.hasAttribute('data-xa-hard-decision') || article.hasAttribute(LOCATION_HIDDEN))) {
    return;
  }
  if (verdict.keep && !verdict.collapseReason) {
    restoreArticle(article);
    return;
  }
  const previous = article.previousElementSibling;
  if (!verdict.collapseReason && previous?.matches('.xa-reveal')) previous.remove();
  if (!verdict.collapseReason) article.removeAttribute('data-xa-user-revealed');
  if (verdict.collapseReason && article.hasAttribute('data-xa-user-revealed')) return;

  if (!article.hasAttribute(HIDDEN_ATTR)) article.setAttribute(HIDDEN_ATTR, '1');
  article.toggleAttribute('data-xa-hard-decision', Boolean(verdict.hard) ||
    verdict.category === 'country' || verdict.category === 'account');
  article.toggleAttribute('data-xa-neural-decision', Boolean(verdict.neural));
  if (!verdict.neural) neuralHides.delete(article);
  domHiddenPostIds.add(verdict.id);
  if (domHiddenPostIds.size > 5000) domHiddenPostIds.delete(domHiddenPostIds.values().next().value!);
  article.toggleAttribute(LOCATION_HIDDEN, verdict.category === 'country');
  const label = reason || 'Hidden by X Algorithm';
  if (article.getAttribute('data-xa-reason') !== label) article.setAttribute('data-xa-reason', label);
  if (verdict.collapseReason && !previous?.matches('.xa-reveal')) {
    const reveal = document.createElement('button');
    reveal.type = 'button';
    reveal.className = 'xa-filter-toggle xa-reveal';
    reveal.textContent = 'Show post · ' + reason;
    reveal.addEventListener('click', () => {
      if (identityOf(article)?.id !== verdict.id || reveal.nextElementSibling !== article) return;
      restoreArticle(article);
      article.setAttribute('data-xa-user-revealed', '1');
      updateStatusControls();
    });
    article.before(reveal);
  }
}

function stopDwellTimer(article: HTMLElement): void {
  window.clearTimeout(dwellTimers.get(article));
  dwellTimers.delete(article);
}

function observeDwell(article: HTMLElement, id: string): void {
  if (
    !prefs?.learning.enabled ||
    !prefs.learning.observeDwellTime ||
    dwellSeen.has(id) ||
    typeof IntersectionObserver === 'undefined' ||
    dwellIds.get(article) === id
  ) {
    return;
  }
  stopDwellTimer(article);
  dwellObserver ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const card = entry.target as HTMLElement;
        stopDwellTimer(card);
        const post = cardStates.get(card)?.post;
        if (!post || dwellSeen.has(post.id) || !entry.isIntersecting || entry.intersectionRatio < 0.4) continue;
        const timer = window.setTimeout(() => {
          dwellTimers.delete(card);
          if (
            document.hidden ||
            !card.isConnected ||
            cardStates.get(card)?.post.id !== post.id ||
            card.hasAttribute(HIDDEN_ATTR) ||
            card.hasAttribute(FROZEN_ATTR) ||
            (prefs?.filters.hideAdsPromotions && card.hasAttribute('data-xa-native-ad')) ||
            !prefs?.learning.enabled ||
            !prefs.learning.observeDwellTime
          ) {
            return;
          }
          dwellSeen.add(post.id);
          if (dwellSeen.size > 1000) dwellSeen.delete(dwellSeen.values().next().value!);
          void sendBg('xalg:observe_interaction', { kind: 'dwell', post: { id: post.id }, dwellMs: 4000 });
        }, 4000);
        dwellTimers.set(card, timer);
      }
    },
    { threshold: 0.4 },
  );
  dwellIds.set(article, id);
  dwellObserver.unobserve(article);
  dwellObserver.observe(article);
}

function observeViewportPriority(article: HTMLElement, authors: Array<{ handle: string; id?: string }>): void {
  viewportPendingAuthors.set(
    article,
    authors.map((a) => ({ handle: a.handle, accountId: a.id })),
  );
  if (typeof IntersectionObserver !== 'function') {
    viewportVisible.add(article);
    return;
  }
  viewportObserver ??= new IntersectionObserver(
    (entries) => {
      const promote: Array<{ handle: string; accountId?: string; priority: 'viewport' }> = [];
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const card = entry.target as HTMLElement;
        viewportVisible.add(card);
        viewportObserver?.unobserve(card);
        const pending = viewportPendingAuthors.get(card);
        if (pending && filterConfig && enabled) {
          const now = Date.now();
          for (const author of pending) {
            if (l1Cache.classify(author.accountId, author.handle, filterConfig.country, now).needsLookup) {
              promote.push({ handle: author.handle, accountId: author.accountId, priority: 'viewport' });
            }
          }
          viewportPendingAuthors.delete(card);
        }
      }
      if (promote.length) enqueueUnknownAuthors(promote);
    },
    { rootMargin: '500px 0px' },
  );
  viewportObserver.unobserve(article);
  viewportObserver.observe(article);
}

function updateStatusControls(): void {
  domHiddenCount = document.querySelectorAll(ARTICLE + '[' + HIDDEN_ATTR + ']').length;
  if (diagnostics.enabled) {
    diagnostics.domHidden = domHiddenPostIds.size;
    diagnostics.cacheSize = l1Cache.size;
  }
  const totalHidden = networkBlockedCount + domHiddenCount;
  const toggle = document.getElementById(TOGGLE_ID);
  if (toggle) {
    const accessibleLabel = enabled
      ? 'X Algorithm is on. ' + totalHidden + ' posts hidden from your feed. Click to turn off.'
      : 'X Algorithm is off. Click to turn on feed filtering.';
    if (toggle.getAttribute('aria-label') !== accessibleLabel) toggle.setAttribute('aria-label', accessibleLabel);
    const label = toggle.querySelector<HTMLElement>('.xa-filter-label');
    const text = enabled ? (totalHidden ? 'On · ' + totalHidden + ' hidden' : 'On') : 'Off';
    if (label && label.textContent !== text) label.textContent = text;
    toggle.classList.toggle('is-on', enabled);
  }

  let pill = document.getElementById(STATUS_PILL_ID) as HTMLButtonElement | null;
  let pillText = '';
  let onPillClick: (() => void) | null = null;
  const now = Date.now();
  const rlActive = rateLimitedUntil > now || Boolean(schedulerStats?.rateLimited && (schedulerStats.backoffUntil || 0) > now);
  const effectiveRlUntil = Math.max(rateLimitedUntil, schedulerStats?.backoffUntil || 0);
  const budgetActive = !rlActive && Boolean(schedulerStats?.budgetPaused && (schedulerStats.pausedUntil || 0) > now);
  const nativeActive = !rlActive && !budgetActive && Boolean(schedulerStats?.nativePaused);

  if (!enabled && showedReloadHintForNetworkFilter && networkBlockedCount > 0) {
    pillText = `Reload feed to restore ${networkBlockedCount} pre-filtered`;
    onPillClick = () => {
      showedReloadHintForNetworkFilter = false;
      networkBlockedCount = 0;
      window.location.reload();
    };
  } else if (enabled && prefs?.country.filteringMode === 'strict') {
    if (strictStatus.readyCount > 0) {
      pillText = `${strictStatus.readyCount} verified ready · Refresh`;
      onPillClick = () => window.location.reload();
    } else if (rlActive) {
      pillText = `Strict: paused (rate limit · ${formatPauseRemaining(effectiveRlUntil)})`;
      onPillClick = () => {
        if (prefs) {
          void sendBg('xalg:update_preferences', {
            ...prefs,
            country: { ...prefs.country, filteringMode: 'smooth' },
          });
        }
      };
    } else if (budgetActive && schedulerStats?.pausedUntil) {
      pillText = `Strict: paced (budget · ${formatPauseRemaining(schedulerStats.pausedUntil)})`;
      onPillClick = () => {
        if (prefs) {
          void sendBg('xalg:update_preferences', {
            ...prefs,
            country: { ...prefs.country, filteringMode: 'smooth' },
          });
        }
      };
    } else if (strictStatus.pausedCursor || strictStatus.pendingCount > 0) {
      pillText = nativeActive
        ? 'Strict: paused for native About check'
        : `Strict: verifying ${strictStatus.pendingCount || 'authors'}…`;
      onPillClick = () => {
        if (prefs) {
          void sendBg('xalg:update_preferences', {
            ...prefs,
            country: { ...prefs.country, filteringMode: 'smooth' },
          });
        }
      };
    }
  } else if (enabled && prefs?.country.lookupPlatformMetadata && hasLocationExclusions(prefs.country)) {
    if (rlActive) {
      pillText = `Country check paused · rate limit (${formatPauseRemaining(effectiveRlUntil)})`;
    } else if (budgetActive && schedulerStats?.pausedUntil) {
      pillText = `Country check paced · budget (${formatPauseRemaining(schedulerStats.pausedUntil)})`;
    } else if (nativeActive) {
      pillText = 'Country check yielded to About check';
    }
  }

  if (!pillText) {
    if (pill) pill.remove();
    return;
  }

  if (!pill && toggle) {
    pill = document.createElement('button');
    pill.id = STATUS_PILL_ID;
    pill.type = 'button';
    pill.className = 'xa-status-pill';
    toggle.insertAdjacentElement('afterend', pill);
  }
  if (pill) {
    if (pill.textContent !== pillText) pill.textContent = pillText;
    pill.onclick = onPillClick;
  }
}

function hasLocationRules(c?: UserPreferences['country']): boolean {
  return Boolean(c && (hasLocationExclusions(c) || c.unknownPolicy === 'hide'));
}

function needsBackgroundContentCheck(p: UserPreferences | null, hasUnknownLocation = false): boolean {
  if (!p || !p.filterEnabled) return false;
  const f = p.filters;
  return Boolean(
    f.relationshipFilter !== 'all' ||
      f.hideAiGeneratedContent ||
      needsSpecialContentCheck(f) ||
      needsSemanticContentCheck(p) ||
      (fallbackActive && hasUnknownLocation && hasLocationRules(p.country)),
  );
}

function scheduleContentFlush(delay = 80): void {
  if (!evaluatingContent && contentPending.size && contentFlushTimer == null) {
    contentFlushTimer = window.setTimeout(() => void flushContentPending(), delay);
  }
}

function scheduleAiDrain(delay = 0): void {
  if (aiScheduledTimer != null) window.clearTimeout(aiScheduledTimer);
  aiScheduledTimer = window.setTimeout(() => {
    aiScheduledTimer = null;
    drainAiContent();
  }, delay);
}

async function flushContentPending(): Promise<void> {
  contentFlushTimer = null;
  if (!enabled || !onFeed || evaluatingContent || !contentPending.size) return;
  const currentPrefsRev = prefsRevision;
  for (const article of contentPending.keys()) {
    if (!article.isConnected) contentPending.delete(article);
  }
  if (!contentPending.size) return;
  const batch = Array.from(contentPending).slice(0, MAX_CONTENT_BATCH);
  for (const [article] of batch) contentPending.delete(article);
  const posts = Array.from(new Map(batch.map(([, state]) => [state.post.id, state.post])).values());

  const locationStillAllows = (state: CardState) => {
    if (state.geoRev === geoRevision || !filterConfig) return true;
    const post = state.post;
    return evaluatePostPreRender({
      id: post.id, isPromoted: post.isPromoted,
      authors: [{ id: post.authorId, handle: post.authorHandle }, ...relatedLocationAuthors(post)],
    }, filterConfig, l1Cache, Date.now(), l0Cache).verdict === 'allow';
  };

  const applies = (article: HTMLElement, state: CardState) =>
    currentPrefsRev === prefsRevision &&
    locationStillAllows(state) &&
    enabled &&
    onFeed &&
    article.isConnected &&
    !article.hasAttribute('data-xa-hard-decision') &&
    !article.hasAttribute(LOCATION_HIDDEN) &&
    cardStates.get(article) === state &&
    identityOf(article)?.id === state.post.id;

  evaluatingContent = true;
  try {
    const res = await sendBg<{ ok: boolean; decisions?: Decision[] }>('xalg:evaluate_content_batch', {
      posts,
      includeCountryFallback: fallbackActive,
    });
    if (currentPrefsRev !== prefsRevision || !res.ok) return;

    const decisions = new Map(res.decisions?.map((d) => [d.id, d]));
    const aiCandidates: PostCandidate[] = [];
    for (const [article, state] of batch) {
      const verdict = decisions.get(state.post.id);
      if (!verdict || !applies(article, state)) continue;
      state.settledContent = true;
      if (!verdict.keep || verdict.collapseReason) {
        applyDecision(article, verdict);
      } else {
        if (article.hasAttribute(HIDDEN_ATTR) && !article.hasAttribute('data-xa-hard-decision') &&
            !article.hasAttribute('data-xa-neural-decision')) {
          restoreArticle(article);
        }
        aiCandidates.push(state.post);
      }
    }
    updateStatusControls();
    if (prefs?.filters.hideAiGeneratedContent && aiCandidates.length) {
      checkAiContent(batch, aiCandidates, applies);
    }
  } finally {
    evaluatingContent = false;
    scheduleContentFlush(isAdaptiveOverloaded() ? 180 : 0);
  }
}

function checkAiContent(
  batch: [HTMLElement, CardState][],
  candidates: PostCandidate[],
  applies: (article: HTMLElement, state: CardState) => boolean,
): void {
  if (!prefs || !neuralAiEnabled(prefs.filters) || !candidates.length) return;
  const eligible = new Set(candidates.map((post) => post.id));
  const waitCountry = filterConfig?.country.filteringMode === 'strict' && hasLocationRules(prefs.country) && prefs.country.lookupPlatformMetadata && !isLookupPaused();
  for (const detector of ['text', 'image'] as const) {
    const pending = aiPending[detector];
    for (const [article, state] of batch) {
      if (!eligible.has(state.post.id) || !applies(article, state)) continue;
      if (waitCountry && state.unresolvedLocation) continue;
      if (detector === 'text' && !textForAiDetection(state.post)) continue;
      if (detector === 'image') {
        const photos = photosForAiDetection(state.post, prefs.filters.aiImageModel);
        if (!photos.length) continue;
        if (diagnostics.enabled) article.setAttribute('data-xa-ai-trace', JSON.stringify({ id: state.post.id, stage: 'queued', photos }));
      }
      pending.delete(article);
      pending.set(article, { state, applies, enqueuedAt: performance.now() });
    }
    while (pending.size > 24) pending.delete(pending.keys().next().value!);
  }
  drainAiContent();
}

function pickAiDetector(preferred?: keyof typeof aiPending): keyof typeof aiPending | null {
  if (preferred && aiPending[preferred].size > 0) return preferred;
  if (aiPending[lastAiDetector].size > 0) return lastAiDetector;
  if (aiPending.text.size > 0) return 'text';
  if (aiPending.image.size > 0) return 'image';
  return null;
}

function drainAiContent(preferred?: keyof typeof aiPending): void {
  if (!prefs || !neuralAiEnabled(prefs.filters) || !enabled || !onFeed || aiInFlight.size > 0) return;
  const detector = pickAiDetector(preferred);
  if (!detector) return;
  if (lastScrollAt > 0) {
    const sinceScroll = Date.now() - lastScrollAt;
    if (sinceScroll < 350) {
      scheduleAiDrain(360 - sinceScroll);
      return;
    }
  }
  const pending = aiPending[detector];
  const ranked = [...pending].flatMap(([article, work]) => {
    if (!work.applies(article, work.state)) {
      pending.delete(article);
      return [];
    }
    const bounds = article.getBoundingClientRect();
    const distance = Math.max(0, bounds.top - window.innerHeight, -bounds.bottom);
    return [{ article, work, distance }];
  }).sort((a, b) => a.distance - b.distance);
  if (!ranked.length) {
    const next = pickAiDetector();
    if (next) scheduleAiDrain(0);
    return;
  }
  const lowMem = typeof (navigator as any).deviceMemory === 'number' && (navigator as any).deviceMemory <= 4;
  const constrained = lowMem || navigator.hardwareConcurrency <= 4 || isAdaptiveOverloaded();
  const batch = ranked.slice(0, constrained ? 2 : 4);
  const scope = aiScope;
  const dispatchedAt = performance.now();
  lastAiDetector = detector;
  for (const { article } of batch) pending.delete(article);
  aiInFlight.add(detector);
  void sendBg<{
    matches?: Array<{ id: string; reason: string }>;
    outcomes?: AiDetectionResult['outcomes'];
    imageTrace?: AiDetectionResult['imageTrace'];
    status?: string;
    model?: string;
    threshold?: number;
    error?: string;
    logged?: string[];
  }>('xalg:evaluate_ai_content', {
    detector, scope: `${PAGE_SESSION_ID}:${scope}`,
    posts: [...new Map(batch.map(({ work }) => [work.state.post.id, work.state.post])).values()],
  }).then((result) => {
    const matches = new Map(result.matches?.map((match) => [match.id, match.reason]));
    for (const { article, work } of batch) {
      const id = work.state.post.id;
      const reason = matches.get(id);
      const current = scope === aiScope && work.applies(article, work.state);
      if (reason && current &&
          !article.hasAttribute(LOCATION_HIDDEN) &&
          !article.hasAttribute('data-xa-hard-decision') &&
          !(prefs?.filters.hideAdsPromotions && article.hasAttribute('data-xa-native-ad'))) {
        applyDecision(article, { id, keep: false, reasons: [reason], category: 'spam_safety', detector: 'ai', neural: true });
        neuralHides.set(article, { id, detector, inputs: neuralInputs(work.state.post, detector) });
      }
      if (detector === 'image' && diagnostics.enabled && identityOf(article)?.id === id) {
        article.setAttribute('data-xa-ai-trace', JSON.stringify({
          id, stage: current ? 'result' : 'stale', model: result.model, threshold: result.threshold,
          visibleQueueMs: Math.max(0, dispatchedAt - work.enqueuedAt),
          outcome: result.outcomes?.find((row) => row.id === id)?.outcome ?? result.status,
          hidden: article.hasAttribute(HIDDEN_ATTR), logged: result.logged?.includes(id), error: result.error,
          images: result.imageTrace?.filter((row) => row.id === id),
        }));
      }
    }
    updateStatusControls();
  }).finally(() => {
    aiInFlight.delete(detector);
    const recentlyScrolling = lastScrollAt > 0 && Date.now() - lastScrollAt < 2000;
    const delay = isAdaptiveOverloaded() && recentlyScrolling ? 250 : isAdaptiveOverloaded() ? 40 : 0;
    if (aiPending.text.size || aiPending.image.size) {
      scheduleAiDrain(delay);
    }
  });
}

function cancelAiContent(): void {
  if (aiScheduledTimer != null) {
    window.clearTimeout(aiScheduledTimer);
    aiScheduledTimer = null;
  }
  aiPending.text.clear();
  aiPending.image.clear();
  const scope = `${PAGE_SESSION_ID}:${aiScope++}`;
  if (aiInFlight.size) void sendBg('xalg:cancel_ai_content', { scope });
}

function enqueueUnknownAuthors(
  authorsByPriority: Array<{ handle: string; accountId?: string; priority: 'viewport' | 'batch' | 'stale' }>,
): void {
  if (!authorsByPriority.length || !enabled || !prefs?.country.lookupPlatformMetadata) return;
  const now = Date.now();
  const deduped = new Map<string, { handle: string; accountId?: string; priority: 'viewport' | 'batch' | 'stale' }>();
  const rank = (p: 'viewport' | 'batch' | 'stale') => (p === 'viewport' ? 2 : p === 'batch' ? 1 : 0);
  for (const item of authorsByPriority) {
    const h = item.handle.toLowerCase();
    if (!h || h === 'unknown') continue;
    if (item.priority === 'stale') {
      const cdKey = item.accountId && NUMERIC_ID_RE.test(item.accountId) ? item.accountId : h;
      const last = recentStaleQueued.get(cdKey);
      if (last && now - last < 5 * 60_000) continue;
    }
    const prev = deduped.get(h);
    if (!prev || rank(item.priority) > rank(prev.priority)) {
      deduped.set(h, { handle: h, accountId: item.accountId, priority: item.priority });
    }
    if (item.priority !== 'stale' && !isLookupPaused(now)) {
      l1Cache.markPending(h, now);
    }
  }
  if (!deduped.size) return;
  const queuedItems = Array.from(deduped.values());
  for (const item of queuedItems) {
    if (item.priority === 'stale') {
      const cdKey = item.accountId && NUMERIC_ID_RE.test(item.accountId) ? item.accountId : item.handle;
      recentStaleQueued.set(cdKey, now);
      while (recentStaleQueued.size > 500) {
        recentStaleQueued.delete(recentStaleQueued.keys().next().value!);
      }
    }
  }
  void sendBg<{ ok?: boolean; queued?: number; stats?: SchedulerStatusInfo }>('xalg:enqueue_geo_lookups', {
    items: queuedItems,
    generation: lookupGeneration,
    sessionEpoch: PAGE_SESSION_ID,
  }).then((res) => {
    if (res?.stats) {
      schedulerStats = res.stats;
      rateLimitedUntil = Math.max(rateLimitedUntil, res.stats.backoffUntil || 0);
      if (isLookupPaused()) {
        for (const item of queuedItems) {
          if (item.priority !== 'stale') l1Cache.clearPending(item.handle);
        }
      }
      updateStatusControls();
    }
  });
}

function evaluateSingleArticle(
  article: HTMLElement,
  source: FeedSource,
  now: number,
  pendingWrites?: Array<() => void>,
  precomputedAd?: boolean,
): Array<{ handle: string; accountId?: string; priority: 'viewport' | 'batch' | 'stale' }> {
  const queueWrite = (fn: () => void) => {
    if (pendingWrites) pendingWrites.push(fn);
    else fn();
  };
  if (!article.isConnected || !article.closest(COLUMN)) return [];
  const identity = identityOf(article);
  if (!identity) return [];

  const { id, handle } = identity;
  const promoted = precomputedAd ?? article.hasAttribute('data-xa-native-ad');
  const prev = cardStates.get(article);
  const aiExtractNeeded = Boolean(prefs?.filters.hideAiGeneratedContent);
  const domDirty =
    !prev ||
    domMutatedCards.delete(article) ||
    prev.post.id !== id ||
    prev.post.authorHandle !== handle ||
    (aiExtractNeeded && !prev.extractedWithAi);

  if (
    !domDirty &&
    prev.promoted === promoted &&
    prev.prefsRev === prefsRevision &&
    prev.geoRev === geoRevision &&
    prev.settledContent
  ) {
    if (diagnostics.enabled) diagnostics.duplicateEvaluationsAvoided++;
    return [];
  }

  let post: PostCandidate;
  let sig: string;
  let aiLabel: boolean;
  let mediaUrls: string[];

  if (!domDirty) {
    aiLabel = Boolean(prev.post.aiMediaDisclosed);
    sig = prev.sig;
    mediaUrls = prev.mediaUrls;
    const primaryId = resolveDomNumericAuthorId(handle, id, 'primary');
    const existingQuote = prev.post.quotedPost;
    const quoteAuthorId = existingQuote ? resolveDomNumericAuthorId(existingQuote.authorHandle, id, 'quote') : '';
    const existingRepost = prev.post.repostedByHandle;
    const repostId = existingRepost ? resolveDomNumericAuthorId(existingRepost, id, 'repost') : null;
    if (
      prev.post.authorId === primaryId &&
      (existingQuote?.authorId ?? '') === quoteAuthorId &&
      prev.post.repostedById === repostId &&
      prev.post.isPromoted === promoted &&
      prev.post.sources[0] === source
    ) {
      post = prev.post;
    } else {
      post = {
        ...prev.post,
        authorId: primaryId,
        repostedById: repostId,
        isPromoted: promoted,
        sources: [source],
        quotedPost: existingQuote ? { ...existingQuote, authorId: quoteAuthorId } : null,
      };
    }
    articlesByPostId.set(id, article);
  } else {
    const capturedMeta = capturedPostAuthors.get(id);
    const quoteCard = quotedPostContainer(article);
    aiLabel = Boolean(aiExtractNeeded && hasAiLabel(article, quoteCard));
    let quote = quoteAuthorOf(quoteCard);
    if (quote && !quote.id && capturedMeta?.quotedHandle === quote.handle && capturedMeta.quotedId) {
      quote = { handle: quote.handle, id: capturedMeta.quotedId };
    } else if (!quote && capturedMeta?.quotedHandle) {
      quote = { handle: capturedMeta.quotedHandle, id: capturedMeta.quotedId ?? '' };
    }

    let repostHandle = repostAuthorOf(article);
    if (!repostHandle && capturedMeta?.reposterHandle) {
      const scText = article.querySelector('[data-testid="socialContext"]')?.textContent || '';
      if (/reposted/i.test(scText)) repostHandle = capturedMeta.reposterHandle;
    }

    const primaryId = resolveDomNumericAuthorId(handle, id, 'primary');
    const quoteId = quote ? resolveDomNumericAuthorId(quote.handle, id, 'quote') : '';
    const repostId = repostHandle ? resolveDomNumericAuthorId(repostHandle, id, 'repost') : '';
    const authorText = primaryTweetText(article, quoteCard);
    const textSample = readAuthorText(authorText);
    const quoteText = readAuthorText(quoteCard?.querySelector<HTMLElement>('[data-testid="tweetText"]') ?? undefined).trim();
    const photos = prefs && (neuralAiEnabled(prefs.filters) || (aiExtractNeeded &&
      hasStandaloneAiMediaCredit(textSample))) ? articlePhotos(article, quoteCard) : undefined;
    const quotePhotos = quoteCard && prefs && (neuralAiEnabled(prefs.filters) ||
      (aiExtractNeeded && hasStandaloneAiMediaCredit(quoteText))) ? articlePhotos(quoteCard, null) : [];
    mediaUrls = [...(photos ?? []), ...quotePhotos].map((image) => image.currentSrc || image.src);
    const mediaSignature = mediaUrls.join('|');
    sig = `${id}|${primaryId}|${handle}|${quote?.id ?? ''}|${quoteId}|${quote?.handle ?? ''}|${repostId}|${repostHandle ?? ''}|${source}|${hashText(textSample)}|${hashText(quoteText)}|${authorText?.lang ?? ''}|${mediaSignature}|${aiLabel ? 1 : 0}|${promoted ? 1 : 0}`;

    // Recycled DOM element detection
    if (
      prev &&
      (prev.post.id !== id ||
        prev.post.authorHandle !== handle ||
        (prev.post.quotedPost?.id && quote?.id && prev.post.quotedPost.id !== quote.id) ||
        prev.post.quotedPost?.authorHandle !== quote?.handle ||
        prev.post.repostedByHandle !== repostHandle)
    ) {
      queueWrite(() => restoreArticle(article));
      indexArticleAuthors(article, [], prev.authors);
      if (articlesByPostId.get(prev.post.id) === article) articlesByPostId.delete(prev.post.id);
      contentPending.delete(article);
      aiPending.text.delete(article);
      aiPending.image.delete(article);
    }

    post =
      prev?.sig === sig
        ? prev.post
        : parseArticle(article, source, id, handle, promoted, aiLabel, quote, repostHandle, authorText, textSample, quoteText, photos ?? articlePhotos(article, quoteCard));
    articlesByPostId.set(id, article);
  }

  const related = relatedLocationAuthors(post);
  const authors = [
    { id: post.authorId, handle: post.authorHandle },
    ...related,
  ];
  const authorHandles = authors.map((a) => a.handle);
  indexArticleAuthors(article, authorHandles, prev?.authors);

  const bypassed = Boolean(prefs && prefs.accountOverrides?.[post.authorHandle]?.mode === 'whitelist_bypass');
  const detHits =
    prefs && !bypassed && prefs.filters.relationshipFilter === 'all'
      ? evaluateDeterministicContentRules(post, prefs)
      : [];
  const promoReason = prefs && !bypassed ? organicPromotionReason(post, prefs.filters) : null;
  const localContentReasons = [...detHits.map((h) => h.reason), ...(promoReason ? [promoReason] : [])];
  const deterministicExcluded = Boolean(prefs && !bypassed && (aiLabel || detHits.length > 0 || Boolean(promoReason)));

  // Critical path: synchronous L1 + hard-filter evaluation (reads precede deferred DOM writes)
  const unknownToQueue: Array<{ handle: string; accountId?: string; priority: 'viewport' | 'batch' | 'stale' }> = [];
  let unresolvedLocation = false;
  let hardHandled = false;
  if (filterConfig && enabled) {
    const hardRes = evaluatePostPreRender(
      { id: post.id, isPromoted: post.isPromoted, authors },
      filterConfig,
      l1Cache,
      now,
      l0Cache,
    );

    if (hardRes.unknownAuthors.length && !deterministicExcluded) {
      unresolvedLocation = true;
      const inView = viewportVisible.has(article);
      for (const u of hardRes.unknownAuthors) {
        unknownToQueue.push({ handle: u.handle, accountId: u.id, priority: inView ? 'viewport' : 'batch' });
      }
      if (!inView) {
        const missing = hardRes.unknownAuthors;
        queueWrite(() => observeViewportPriority(article, missing));
      }
    }
    if (hardRes.staleAuthors.length && !deterministicExcluded) {
      for (const s of hardRes.staleAuthors) {
        unknownToQueue.push({ handle: s.handle, accountId: s.id, priority: 'stale' });
      }
    }

    if (hardRes.verdict === 'block_ad' || hardRes.verdict === 'block_account' || hardRes.verdict === 'block_country') {
      hardHandled = true;
      contentPending.delete(article);
      aiPending.text.delete(article);
      aiPending.image.delete(article);
      const decision: Decision = {
        id: post.id,
        keep: false,
        reasons: [hardRes.reason || 'Blocked'],
        category: hardRes.verdict === 'block_country' ? 'country' : hardRes.verdict === 'block_account' ? 'account' : 'spam_safety',
        hard: true,
      };
      if (hardRes.verdict === 'block_country') {
        const logKey = `${post.id}|${hardRes.reason || ''}`;
        if (!loggedCountryBlocks.has(logKey)) {
          loggedCountryBlocks.add(logKey);
          while (loggedCountryBlocks.size > 1500) {
            loggedCountryBlocks.delete(loggedCountryBlocks.values().next().value!);
          }
          const cleanSnippet = post.text.replace(/\s+/g, ' ').trim();
          void sendBg('xalg:log_country_block', {
            postId: post.id,
            authorHandle: post.authorHandle,
            authorName: post.authorName,
            textSnippet: cleanSnippet.length > 220 ? `${cleanSnippet.slice(0, 217)}...` : cleanSnippet,
            reasons: decision.reasons,
            source,
            matchedHandle: hardRes.matchedAuthor?.handle,
            matchedLocationCode: hardRes.matchedAuthor?.code ?? null,
            matchedLocationLabel: hardRes.matchedAuthor?.label ?? null,
            matchedProvenance: hardRes.matchedAuthor?.provenance,
            blockedStage: fallbackActive ? 'fallback' : 'dom_live',
          });
        }
      }
      queueWrite(() => applyDecision(article, decision));
    } else if (hardRes.verdict === 'withhold_strict') {
      hardHandled = true;
      contentPending.delete(article);
      aiPending.text.delete(article);
      aiPending.image.delete(article);
      const decision: Decision = {
        id: post.id,
        keep: false,
        reasons: [hardRes.reason || 'Awaiting country verification'],
        category: 'country',
      };
      queueWrite(() => applyDecision(article, decision));
    }
  }

  const shouldRunContent = needsBackgroundContentCheck(prefs, unresolvedLocation);
  const state: CardState = {
    post,
    sig,
    prefsRev: prefsRevision,
    geoRev: geoRevision,
    settledContent: hardHandled || localContentReasons.length > 0 || !shouldRunContent,
    authors: authorHandles,
    promoted,
    unresolvedLocation,
    extractedWithAi: aiExtractNeeded,
    mediaUrls,
  };
  cardStates.set(article, state);

  if (hardHandled) return unknownToQueue;

  if (localContentReasons.length > 0) {
    contentPending.delete(article);
    aiPending.text.delete(article);
    aiPending.image.delete(article);
    const localCat = detHits[0]?.category ?? 'spam_safety';
    queueWrite(() =>
      applyDecision(article, {
        id: post.id,
        keep: false,
        reasons: localContentReasons,
        category: localCat,
      }),
    );
    return unknownToQueue;
  }

  const neuralHide = neuralHides.get(article);
  const neuralInputChanged = neuralHide && (neuralHide.id !== id ||
    (prev?.sig !== sig && neuralHide.inputs !== neuralInputs(post, neuralHide.detector)));
  if (
    article.hasAttribute('data-xa-hard-decision') ||
    (!shouldRunContent && article.hasAttribute(HIDDEN_ATTR)) ||
    neuralInputChanged
  ) {
    queueWrite(() => restoreArticle(article));
  }

  queueWrite(() => observeDwell(article, id));
  if (shouldRunContent && !state.settledContent) {
    contentPending.set(article, state);
  }
  return unknownToQueue;
}

function visibleTimelineArticles(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(COLUMN + ' ' + ARTICLE));
}

function unhideAll(): void {
  document
    .querySelectorAll<HTMLElement>(ARTICLE + '[' + HIDDEN_ATTR + '], ' + ARTICLE + '[data-xa-user-revealed]')
    .forEach(restoreArticle);
  updateStatusControls();
}

const mediaGrid = createMediaGridController(PAGE_SESSION_ID, () => enabled && isSearchMediaGrid(location), () => diagnostics.enabled);

function refreshCards(): void {
  cancelAiContent();
  mediaGrid.reset();
  prefsRevision++;
  cardStates = new WeakMap();
  contentPending.clear();
  articlesByHandle.clear();
  articlesByPostId.clear();
  unhideAll();
  dirtyCards.clear();
  for (const card of visibleTimelineArticles()) {
    domMutatedCards.add(card);
    dirtyCards.add(card);
  }
  scheduleScan();
}

function applyFreeze(articles: Iterable<HTMLElement> = visibleTimelineArticles()): void {
  if (!enabled || !prefs?.freezeTimeline) return;
  if (!frozenIds) {
    const snapshot = visibleTimelineArticles().map(articleIdOf).filter((id): id is string => Boolean(id));
    if (!snapshot.length) return;
    frozenIds = snapshot;
    frozenScrollY = window.scrollY;
  }
  const allowed = new Set(frozenIds);
  for (const article of articles) {
    const id = articleIdOf(article);
    if (!id || allowed.has(id)) article.removeAttribute(FROZEN_ATTR);
    else if (!article.hasAttribute(FROZEN_ATTR)) article.setAttribute(FROZEN_ATTR, '1');
  }
}

function clearFrozenArticles(): void {
  document.querySelectorAll<HTMLElement>(ARTICLE + '[' + FROZEN_ATTR + ']').forEach((article) => {
    article.removeAttribute(FROZEN_ATTR);
  });
  frozenIds = null;
}

function restoreFrozenTimeline(): boolean {
  if (!enabled || !frozenIds) return false;
  const allowed = new Set(frozenIds);
  const articles = visibleTimelineArticles();
  if (
    !articles.some((article) => {
      const id = articleIdOf(article);
      return id && allowed.has(id);
    })
  ) {
    return false;
  }
  for (const article of articles) {
    const id = articleIdOf(article);
    if (!id) continue;
    if (allowed.has(id)) article.removeAttribute(FROZEN_ATTR);
    else if (!article.hasAttribute(FROZEN_ATTR)) article.setAttribute(FROZEN_ATTR, '1');
  }
  window.scrollTo({ top: frozenScrollY, behavior: 'instant' });
  return true;
}

function syncTheme(): void {
  const theme = prefs?.themeOverride && prefs.themeOverride !== 'auto' ? prefs.themeOverride : 'dark';
  document.documentElement.setAttribute('data-xa-theme', theme);
}

function ensureToggle(): void {
  if (document.getElementById(TOGGLE_ID)) return;
  const tabList = Array.from(document.querySelectorAll<HTMLElement>('[role="tablist"]')).find(
    (list) => list.querySelectorAll('[role="tab"]').length >= 2,
  );
  if (!tabList || !/^\/home\/?$/i.test(window.location.pathname)) return;

  const toggle = document.createElement('button');
  toggle.id = TOGGLE_ID;
  const version = chrome.runtime.getManifest?.().version;
  if (version) {
    toggle.dataset.xaVersion = version;
    toggle.title = 'X Algorithm ' + version;
  }
  toggle.type = 'button';
  toggle.className = 'xa-filter-toggle';
  toggle.innerHTML = `<span class="xa-filter-dot"></span><span class="xa-filter-label"></span>`;
  toggle.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    void setEnabled(!enabled);
  });
  tabList.insertAdjacentElement('afterend', toggle);
  updateStatusControls();
}

async function setEnabled(next: boolean): Promise<void> {
  if (!prefs || enabled === next) return;
  const result = await sendBg<{ ok: boolean }>('xalg:set_filter_enabled', { enabled: next });
  if (result.ok && prefs.filterEnabled !== next) {
    applyPreferences({ ...prefs, filterEnabled: next });
  }
}

function isFeedRoute(): boolean {
  const path = window.location.pathname.toLowerCase();
  if (/^\/(?:home|search|explore|i\/lists\/\d+)(?:\/|$)/.test(path)) return true;
  const handle = /^\/([a-z0-9_]{1,15})(?:\/(?:with_replies|media)(?:\/.*)?)?\/?$/.exec(path)?.[1];
  return Boolean(handle && !RESERVED_X_PATHS.has(handle) && prefs?.filters.hideAiGeneratedContent);

}

function markNativeAd(card: HTMLElement, postId?: string): void {
  card.toggleAttribute('data-xa-native-ad', Boolean(postId && paidPostIds.has(postId)) || isNativeAd(card));
}

function applyPreferences(next: UserPreferences): void {
  const nextFilterRuleKey = liveFilterSettings(next);
  const refilter = !prefs || nextFilterRuleKey !== filterRuleKey;
  const adSettingChanged =
    !prefs || prefs.filterEnabled !== next.filterEnabled || prefs.filters.hideAdsPromotions !== next.filters.hideAdsPromotions;
  const wasEnabled = enabled;
  const wasFrozen = Boolean(prefs?.freezeTimeline);

  filterRuleKey = nextFilterRuleKey;
  prefs = next;
  enabled = next.filterEnabled;
  l1Cache.setProtectedCountry(next.country);
  l0Cache.recompute(next.country, l1Cache);
  prefsRevision++;
  filterConfig = extractPreRenderConfig(next, prefsRevision);
  diagnostics.setEnabled(Boolean(next.engine?.diagnosticsEnabled));

  if (wasEnabled && !enabled) {
    lookupGeneration++;
    void sendBg('xalg:cancel_tab_lookups', { generation: lookupGeneration, sessionEpoch: PAGE_SESSION_ID });
    showedReloadHintForNetworkFilter = networkBlockedCount > 0;
    strictStatus = { readyCount: 0, pendingCount: 0, pausedCursor: false };
  } else if (!wasEnabled && enabled) {
    showedReloadHintForNetworkFilter = false;
  }

  sendConfigUpdateToPage(filterConfig, Boolean(next.engine?.diagnosticsEnabled));

  document.documentElement?.toggleAttribute('data-xa-ads-off', !enabled || !next.filters.hideAdsPromotions);
  if (adSettingChanged && enabled && next.filters.hideAdsPromotions) {
    document
      .querySelectorAll<HTMLElement>(ARTICLE + ', ' + AD_WIDGET)
      .forEach((card) => markNativeAd(card, articleIdOf(card) ?? undefined));
  }
  if (wasFrozen && (!enabled || !next.freezeTimeline)) clearFrozenArticles();
  if (onFeed && next.freezeTimeline) applyFreeze();
  syncTheme();
  if (refilter) {
    if (!enabled) {
      cancelAiContent();
      mediaGrid.reset();
      contentPending.clear();
      unhideAll();
    } else {
      refreshCards();
    }
  }
  updateStatusControls();
}

function scheduleScan(): void {
  if (scanScheduled) return;
  scanScheduled = true;
  window.requestAnimationFrame(() => {
    scanScheduled = false;
    attachTimelineObserver();
    const frameStart = performance.now();
    const now = Date.now();
    const overloaded = isAdaptiveOverloaded(now) || dirtyCards.size > 60;
    const frameCardLimit = overloaded ? 12 : MAX_CARDS_PER_FRAME;
    const pendingWrites: Array<() => void> = [];
    const adCardMap = new Map<HTMLElement, boolean>();

    // Phase 1: Pure Read / Evaluation pass (collect all viewport rects before ANY DOM writes)
    if (!prefs || (enabled && prefs.filters.hideAdsPromotions)) {
      for (const card of dirtyAdCards) {
        if (!card.isConnected) continue;
        const id = card.matches(ARTICLE) ? articleIdOf(card) ?? undefined : undefined;
        const isAd = Boolean(id && paidPostIds.has(id)) || isNativeAd(card);
        adCardMap.set(card, isAd);
        pendingWrites.push(() => card.toggleAttribute('data-xa-native-ad', isAd));
      }
    }
    dirtyAdCards.clear();

    const feed = isFeedRoute();
    const path = feed ? location.pathname + location.search : '';
    const routeChanged = feed !== onFeed || path !== feedRoute;
    if (routeChanged) {
      onFeed = feed;
      feedRoute = path;
      lookupGeneration++;
      void sendBg('xalg:cancel_tab_lookups', { generation: lookupGeneration - 1, sessionEpoch: PAGE_SESSION_ID });
      clearFrozenArticles();
      if (enabled) refreshCards();
    }
    if (!onFeed) {
      for (const write of pendingWrites) write();
      return;
    }

    const toLookup: Array<{ handle: string; accountId?: string; priority: 'viewport' | 'batch' | 'stale' }> = [];
    let evaluatedCards: HTMLElement[] = [];
    let processed = 0;
    if (enabled && dirtyCards.size > 0) {
      const source = activeSource();

      for (const card of dirtyCards) {
        if (processed >= frameCardLimit) break;
        dirtyCards.delete(card);
        if (!card.isConnected) continue;
        const unknown = evaluateSingleArticle(card, source, now, pendingWrites, adCardMap.get(card));
        if (unknown.length) toLookup.push(...unknown);
        evaluatedCards.push(card);
        processed++;
      }
    } else if (!enabled) {
      dirtyCards.clear();
    }

    mediaGrid.schedule();
    // Phase 2: Batched DOM Write pass (zero layout reads after mutations)
    for (const write of pendingWrites) write();
    ensureToggle();
    if (enabled && prefs?.freezeTimeline && evaluatedCards.length) {
      applyFreeze(evaluatedCards);
    }
    if (toLookup.length) enqueueUnknownAuthors(toLookup);

    const frameElapsedMs = performance.now() - frameStart;
    if (processed > 0 || pendingWrites.length > 0) {
      if (frameElapsedMs > 18 || dirtyCards.size > 60) {
        slowFrameStreak++;
        fastFrameStreak = 0;
        if (slowFrameStreak >= 2 || dirtyCards.size > 60) {
          if (!isAdaptiveOverloaded(now) && diagnostics.enabled) {
            diagnostics.adaptiveDegradedEvents++;
          }
          adaptiveDegradedUntil = Math.max(adaptiveDegradedUntil, now + 8_000);
        }
      } else if (frameElapsedMs < 9) {
        fastFrameStreak++;
        slowFrameStreak = 0;
        if (fastFrameStreak >= 4) {
          adaptiveDegradedUntil = 0;
        }
      } else {
        slowFrameStreak = 0;
      }
    }

    const activeOverload = isAdaptiveOverloaded(now);
    if (contentPending.size) scheduleContentFlush(activeOverload ? 220 : 40);
    if (enabled && dirtyCards.size > 0) scheduleScan();

    updateStatusControls();
    if (diagnostics.enabled) diagnostics.recordDomBatch(frameElapsedMs);
  });
}

function handleL1Updates(tuples: CompactL1Tuple[], incomingRev?: number): void {
  if (typeof incomingRev === 'number' && incomingRev > lastSwL1Rev) {
    lastSwL1Rev = incomingRev;
  }
  if (!tuples.length) return;
  const decoded = decodeL1Tuples(tuples);
  const impactedHandles = new Set<string>();
  const updatedIds = new Set<string>();
  for (const entry of decoded) {
    const accepted = l1Cache.set(entry);
    if (accepted.handle && trustedHandleToId.has(accepted.handle)) {
      registerTrustedIdentity(accepted.accountId, accepted.handle, accepted.updatedAt);
    }
    if (accepted.handle) impactedHandles.add(accepted.handle);
    if (entry.handle) impactedHandles.add(entry.handle);
    if (accepted.accountId) updatedIds.add(accepted.accountId);
    if (entry.accountId) updatedIds.add(entry.accountId);
    if (filterConfig?.country) {
      l0Cache.updateFromEntry(accepted, filterConfig.country);
    }
  }
  geoRevision++;
  mediaGrid.refreshLocations();

  if (!enabled || !onFeed || !filterConfig) return;
  const source = activeSource();
  const now = Date.now();
  const impacted = new Set<HTMLElement>();
  for (const h of impactedHandles) {
    const set = articlesByHandle.get(h);
    if (set) {
      for (const article of set) {
        if (article.isConnected) impacted.add(article);
      }
    }
  }
  // Always check ID-matched mounted cards (e.g., renamed accounts or quoted/reposted IDs) even when handle matches exist
  if (updatedIds.size > 0) {
    for (const article of visibleTimelineArticles()) {
      if (impacted.has(article)) continue;
      const state = cardStates.get(article);
      if (!state) continue;
      const matchesId =
        updatedIds.has(state.post.authorId) ||
        (state.post.repostedById && updatedIds.has(state.post.repostedById)) ||
        (state.post.quotedPost?.authorId && updatedIds.has(state.post.quotedPost.authorId)) ||
        state.authors.some((h) => {
          const entry = l1Cache.peek(null, h);
          return Boolean(entry?.accountId && updatedIds.has(entry.accountId));
        });
      if (matchesId) impacted.add(article);
    }
  }
  if (!impacted.size) return;
  const pendingWrites: Array<() => void> = [];
  const toLookup: Array<{ handle: string; accountId?: string; priority: 'viewport' | 'batch' | 'stale' }> = [];
  for (const article of impacted) {
    const unknown = evaluateSingleArticle(article, source, now, pendingWrites);
    if (unknown.length) toLookup.push(...unknown);
  }
  for (const write of pendingWrites) write();
  if (toLookup.length) enqueueUnknownAuthors(toLookup);
  if (contentPending.size) scheduleContentFlush(40);
  updateStatusControls();
}

function handleL0Sync(pairs: Array<[string, string]>, meta?: L0SyncMeta): void {
  if (!filterConfig?.country) return;
  const expectedSig = countryRuleSignature(filterConfig.country);
  if (meta?.ruleSig && meta.ruleSig !== expectedSig) return;
  const sameEpoch = Boolean(meta?.swEpoch && activeSwEpoch && meta.swEpoch === activeSwEpoch);
  if (sameEpoch && typeof meta?.l0Revision === 'number' && meta.l0Revision <= lastSwL0Rev) return;
  if (sameEpoch && typeof meta?.prefsRevision === 'number' && meta.prefsRevision < lastSwPrefsRev) return;
  if (meta?.swEpoch && meta.swEpoch !== activeSwEpoch) {
    activeSwEpoch = meta.swEpoch;
    lastSwL0Rev = -1;
    lastSwPrefsRev = -1;
  }
  if (typeof meta?.l0Revision === 'number') lastSwL0Rev = meta.l0Revision;
  if (typeof meta?.prefsRevision === 'number') lastSwPrefsRev = Math.max(lastSwPrefsRev, meta.prefsRevision);

  l0Cache.hydratePairs(pairs, filterConfig.country, true);
  l0Cache.recompute(filterConfig.country, l1Cache);
  geoRevision++;
  mediaGrid.refreshLocations();
  if (!enabled || !onFeed) return;
  for (const card of visibleTimelineArticles()) dirtyCards.add(card);
  scheduleScan();
}

function handleTimelineCaptured(payload: TimelineCapturedPayload): void {
  if (payload.preBlocked?.length) {
    networkBlockedCount += payload.preBlocked.length;
    updateStatusControls();
  }
  if (payload.fallbackNeeded) {
    fallbackActive = true;
    for (const card of visibleTimelineArticles()) dirtyCards.add(card);
    scheduleScan();
  }

  const obsTs = typeof payload.observedAt === 'number' && payload.observedAt > 0 ? payload.observedAt : Date.now();
  const newlyResolvedHandles = new Set<string>();
  const enrichedPostIds = new Set<string>();
  const recordCapturedIdentity = (id: string | undefined | null, rawHandle: string | undefined | null, ts: number) => {
    if (!id || !rawHandle || !NUMERIC_ID_RE.test(id)) return;
    const h = rawHandle.toLowerCase();
    const l1Match = l1Cache.peek(id, h);
    const changed = registerTrustedIdentity(id, h, ts);
    if (changed || !l1Match || l1Match.accountId !== id || l1Match.handle !== h) {
      newlyResolvedHandles.add(h);
    }
  };

  for (const acc of payload.accounts) {
    recordCapturedIdentity(acc.id, acc.handle, acc.updatedAt || obsTs);
  }
  for (const post of payload.posts) {
    recordCapturedIdentity(post.authorId, post.authorHandle, obsTs);
    if (post.quotedPost) {
      recordCapturedIdentity(post.quotedPost.authorId, post.quotedPost.authorHandle, obsTs);
    }
    if (post.repostedByHandle) {
      recordCapturedIdentity(post.repostedById, post.repostedByHandle, obsTs);
    }
    const prevMeta = capturedPostAuthors.get(post.id);
    const meta: CapturedPostAuthorMeta = {
      authorId: post.authorId,
      authorHandle: post.authorHandle.toLowerCase(),
      ...(post.quotedPost
        ? {
            quotedId: post.quotedPost.id,
            quotedAuthorId: post.quotedPost.authorId,
            quotedHandle: post.quotedPost.authorHandle.toLowerCase(),
          }
        : {}),
      ...(post.repostedByHandle
        ? {
            reposterHandle: post.repostedByHandle.toLowerCase(),
            ...(post.repostedById ? { reposterId: post.repostedById } : {}),
          }
        : {}),
    };
    if (
      prevMeta?.quotedHandle !== meta.quotedHandle ||
      prevMeta?.quotedAuthorId !== meta.quotedAuthorId ||
      prevMeta?.reposterHandle !== meta.reposterHandle ||
      prevMeta?.reposterId !== meta.reposterId ||
      prevMeta?.authorId !== meta.authorId
    ) {
      enrichedPostIds.add(post.id);
    }
    capturedPostAuthors.delete(post.id);
    capturedPostAuthors.set(post.id, meta);
    if (post.quotedPost?.id && post.quotedPost.authorHandle) {
      capturedPostAuthors.delete(post.quotedPost.id);
      capturedPostAuthors.set(post.quotedPost.id, {
        authorId: post.quotedPost.authorId,
        authorHandle: post.quotedPost.authorHandle.toLowerCase(),
      });
    }
  }
  while (capturedPostAuthors.size > MAX_POST_IDENTITIES) {
    capturedPostAuthors.delete(capturedPostAuthors.keys().next().value!);
  }

  if ((newlyResolvedHandles.size || enrichedPostIds.size) && enabled && onFeed) {
    let anyDirty = false;
    for (const h of newlyResolvedHandles) {
      const set = articlesByHandle.get(h);
      if (set) {
        for (const card of set) {
          if (card.isConnected) {
            dirtyCards.add(card);
            anyDirty = true;
          }
        }
      }
    }
    for (const pid of enrichedPostIds) {
      const card = articlesByPostId.get(pid);
      if (card?.isConnected) {
        domMutatedCards.add(card);
        dirtyCards.add(card);
        anyDirty = true;
      }
    }
    if (anyDirty) scheduleScan();
  }

  // Deduplicate background DB ingestion of identical post payloads across route/tab scans
  const unsentPosts: PostCandidate[] = [];
  for (const post of payload.posts) {
    const key = `${post.textHash}|${post.isFollowing}|${post.isMutual}|${post.isPromoted}|${post.metrics.likes}`;
    if (seenBatchPostKeys.get(post.id) === key) continue;
    seenBatchPostKeys.set(post.id, key);
    while (seenBatchPostKeys.size > 1500) seenBatchPostKeys.delete(seenBatchPostKeys.keys().next().value!);
    unsentPosts.push(post);
  }

  const unknownToSend =
    enabled && prefs?.country.lookupPlatformMetadata
      ? payload.unknownAuthors.filter((a) => l1Cache.classify(a.id, a.handle, prefs!.country).needsLookup)
      : [];
  const staleToSend =
    enabled && prefs?.country.lookupPlatformMetadata && Array.isArray(payload.staleAuthors)
      ? payload.staleAuthors
      : [];

  if (unsentPosts.length || payload.accounts.length || payload.preBlocked.length || unknownToSend.length || staleToSend.length) {
    if (!isLookupPaused()) {
      for (const u of unknownToSend) l1Cache.markPending(u.handle);
    }
    void sendBg('xalg:ingest_timeline_bg', {
      posts: unsentPosts,
      accounts: payload.accounts,
      preBlocked: payload.preBlocked,
      unknownAuthors: unknownToSend,
      staleAuthors: staleToSend,
      observedAt: obsTs,
      source: payload.source,
      generation: lookupGeneration,
      sessionEpoch: PAGE_SESSION_ID,
    });
  }
}

setupPageBridgeListeners();
registerBridgeCallbacks({
  onPrefsUpdated: applyPreferences,
  onL1Delta: (tuples, revision) => handleL1Updates(tuples, revision),
  onL0Sync: (pairs, meta) => handleL0Sync(pairs, meta),
  onRateLimitUpdated: (until, stats) => {
    const wasPaused = isLookupPaused();
    rateLimitedUntil = Math.max(0, until);
    if (stats) schedulerStats = stats;
    updateStatusControls();
    if (!wasPaused && isLookupPaused() && enabled && onFeed && prefs && neuralAiEnabled(prefs.filters)) {
      let anyWoken = false;
      for (const card of visibleTimelineArticles()) {
        if (cardStates.get(card)?.unresolvedLocation) {
          dirtyCards.add(card);
          anyWoken = true;
        }
      }
      if (anyWoken) scheduleScan();
    }
  },
  onStrictBufferStatus: (status) => {
    strictStatus = status;
    updateStatusControls();
  },
  onTimelineFallback: () => {
    fallbackActive = true;
    for (const card of visibleTimelineArticles()) dirtyCards.add(card);
    scheduleScan();
  },
  onTimelineCaptured: handleTimelineCaptured,
  onPromotedPosts: (ids) => {
    for (const id of ids) paidPostIds.add(id);
    while (paidPostIds.size > 4000) paidPostIds.delete(paidPostIds.values().next().value!);
    if (!enabled || !prefs?.filters.hideAdsPromotions) return;
    const promoted = new Set(ids);
    for (const card of document.querySelectorAll<HTMLElement>(ARTICLE)) {
      const id = articleIdOf(card);
      if (id && promoted.has(id)) {
        markNativeAd(card, id);
        dirtyCards.add(card);
      }
    }
    scheduleScan();
  },
});

function hydrateFastFromLocalStorage(): void {
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get([PREFS_KEY, L1_GEO_STORAGE_KEY], (res) => {
        const storedL1 = res?.[L1_GEO_STORAGE_KEY] as { revision?: number; tuples?: CompactL1Tuple[] } | undefined;
        const storedPrefs = res?.[PREFS_KEY] as UserPreferences | undefined;
        if (typeof storedL1?.revision === 'number' && storedL1.revision > lastSwL1Rev) {
          lastSwL1Rev = storedL1.revision;
        }
        const hasStoredTuples = Array.isArray(storedL1?.tuples) && storedL1.tuples.length > 0;
        if (hasStoredTuples) {
          l1Cache.hydrate(decodeL1Tuples(storedL1!.tuples!));
        }
        if (storedPrefs && !prefs) {
          l0Cache.recompute(storedPrefs.country, l1Cache);
          const cfg = extractPreRenderConfig(storedPrefs, prefsRevision);
          const ruleSig = countryRuleSignature(storedPrefs.country);
          if (hasStoredTuples || !storedPrefs.filterEnabled) {
            l1SentToPage = true;
            sendL1Hydrate(
              hasStoredTuples ? storedL1!.tuples! : [],
              cfg,
              Boolean(storedPrefs.engine?.diagnosticsEnabled),
              l0Cache.exportPairs(),
              { ruleSig },
            );
          } else {
            sendConfigUpdateToPage(cfg, Boolean(storedPrefs.engine?.diagnosticsEnabled));
          }
          applyPreferences(storedPrefs);
        }
      });
    }
  } catch {
    // ignore storage access errors in test stubs
  }
}

let bootstrapRetryCount = 0;

function bootstrapFromBackground(): void {
  void sendBg<{
    ok: boolean;
    prefs?: UserPreferences;
    tuples?: CompactL1Tuple[];
    l0Pairs?: Array<[string, string]>;
    swEpoch?: string;
    l0Revision?: number;
    l1Revision?: number;
    prefsRevision?: number;
    ruleSig?: string;
    rateLimitedUntil?: number;
    schedulerStats?: SchedulerStatusInfo;
  }>('xalg:get_bootstrap').then((res) => {
    if (res.ok) {
      rateLimitedUntil = Number(res.rateLimitedUntil) || 0;
      schedulerStats = res.schedulerStats || null;
      if (typeof res.l1Revision === 'number' && res.l1Revision > lastSwL1Rev) {
        lastSwL1Rev = res.l1Revision;
      }
    }
    if (res.ok && res.prefs) {
      bootstrapRetryCount = 0;
      const cfg = extractPreRenderConfig(res.prefs, prefsRevision);
      const ruleSig = res.ruleSig || countryRuleSignature(res.prefs.country);
      const hadEarlyPrefs = Boolean(prefs);
      const hasNewTuples = Boolean(res.tuples?.length);
      if (hasNewTuples) {
        l1Cache.hydrate(decodeL1Tuples(res.tuples!));
      }
      const sameEpoch = Boolean(res.swEpoch && activeSwEpoch && res.swEpoch === activeSwEpoch);
      const staleBoot = sameEpoch && typeof res.l0Revision === 'number' && res.l0Revision < lastSwL0Rev;
      const hasNewL0 = Boolean(Array.isArray(res.l0Pairs) && res.l0Pairs.length > 0 && !staleBoot);
      if (Array.isArray(res.l0Pairs) && !staleBoot) {
        if (res.swEpoch && res.swEpoch !== activeSwEpoch) {
          activeSwEpoch = res.swEpoch;
          lastSwL0Rev = -1;
          lastSwPrefsRev = -1;
        }
        if (typeof res.l0Revision === 'number') lastSwL0Rev = Math.max(lastSwL0Rev, res.l0Revision);
        if (typeof res.prefsRevision === 'number') lastSwPrefsRev = Math.max(lastSwPrefsRev, res.prefsRevision);
        l0Cache.hydratePairs(res.l0Pairs, res.prefs.country, true);
      }
      l0Cache.recompute(res.prefs.country, l1Cache);
      l1SentToPage = true;
      sendL1Hydrate(
        res.tuples ?? [],
        cfg,
        Boolean(res.prefs.engine?.diagnosticsEnabled),
        l0Cache.exportPairs(),
        {
          swEpoch: activeSwEpoch || res.swEpoch,
          l0Revision: typeof res.l0Revision === 'number' ? res.l0Revision : undefined,
          prefsRevision: typeof res.prefsRevision === 'number' ? res.prefsRevision : undefined,
          ruleSig,
        },
      );
      applyPreferences(res.prefs);
      if (hadEarlyPrefs && (hasNewTuples || hasNewL0)) {
        geoRevision++;
        for (const card of visibleTimelineArticles()) dirtyCards.add(card);
      }
      scheduleScan();
      return;
    }
    // Retry rapidly if SW was cold-starting (even if storage prefs already populated UI)
    if (!l1SentToPage && chrome.runtime?.id && bootstrapRetryCount < 6) {
      const delayMs = Math.min(1500, 100 * 2 ** bootstrapRetryCount);
      bootstrapRetryCount++;
      window.setTimeout(bootstrapFromBackground, delayMs);
    }
    // Fallback for test mocks that only handle xalg:get_prefs
    void sendBg<{ ok: boolean; prefs?: UserPreferences }>('xalg:get_prefs').then((prefRes) => {
      if (prefRes.ok && prefRes.prefs && !prefs) {
        const cfg = extractPreRenderConfig(prefRes.prefs, prefsRevision);
        if (!l1SentToPage) {
          l1SentToPage = true;
          sendL1Hydrate([], cfg, Boolean(prefRes.prefs.engine?.diagnosticsEnabled));
        }
        applyPreferences(prefRes.prefs);
      }
      scheduleScan();
    });
  });
}

function attachTimelineObserver(): void {
  const root = document.body || document.documentElement;
  if (!root || observedRoot === root) return;

  activeObserver?.disconnect();
  observedRoot = root;

  activeObserver = new MutationObserver((records) => {

    const changed = new Set<HTMLElement>();
    const targets = ARTICLE + ', ' + AD_WIDGET;
    const collect = (node: Node, includeChildren: boolean, markDomMutated = false) => {
      const element = node instanceof Element ? node : node.parentElement;
      if (!element) return;
      const owner = element.closest<HTMLElement>(targets);
      if (owner) {
        changed.add(owner);
        if (markDomMutated) domMutatedCards.add(owner);
      }
      if (includeChildren) {
        element.querySelectorAll<HTMLElement>(targets).forEach((card) => {
          changed.add(card);
          if (markDomMutated) domMutatedCards.add(card);
        });
      }
    };

    let tabSwitched = false;
    for (const record of records) {
      if (record.type === 'attributes') {
        if (record.attributeName === 'aria-selected' && record.target instanceof Element && record.target.matches('[role="tab"]')) {
          tabSwitched = true;
        } else if (record.attributeName === 'href') {
          collect(record.target, false, true);
        } else if (record.attributeName === 'src' && enabled && prefs?.filters.hideAiGeneratedContent &&
            record.target instanceof HTMLImageElement) {
          const image = record.target;
          const card = image.closest<HTMLElement>(ARTICLE);
          const previous = card && cardStates.get(card);
          const attachedPhoto = /pbs\.twimg\.com\/media\//i.test(image.src);
          if (previous && (attachedPhoto || previous.mediaUrls.length) &&
              (neuralAiEnabled(prefs.filters) || hasStandaloneAiMediaCredit(previous.post.text) ||
                hasStandaloneAiMediaCredit(previous.post.quotedPost?.text ?? ''))) {
            collect(image, false, true);
          }
        }
        continue;
      }
      const changedNodes = [...record.addedNodes, ...record.removedNodes];
      if (changedNodes.length && changedNodes.every((node) => node instanceof Element && node.matches('.xa-reveal'))) {
        continue;
      }
      collect(record.target, false, true);
      for (const node of record.removedNodes) {
        if (!(node instanceof Element) || node.isConnected) continue;
        const detached = node.matches(ARTICLE) ? [node as HTMLElement] : node.querySelectorAll<HTMLElement>(ARTICLE);
        for (const card of detached) {
          const prev = cardStates.get(card);
          if (prev) {
            indexArticleAuthors(card, [], prev.authors);
            if (articlesByPostId.get(prev.post.id) === card) articlesByPostId.delete(prev.post.id);
          }
          contentPending.delete(card);
          aiPending.text.delete(card);
          aiPending.image.delete(card);
          if (dwellObserver) {
            dwellObserver.unobserve(card);
            dwellIds.delete(card);
            stopDwellTimer(card);
          }
        }
      }
      for (const node of record.addedNodes) {
        if (node instanceof Element) collect(node, true, true);
      }
    }

    if (tabSwitched) {
      visibleTimelineArticles().forEach((card) => changed.add(card));
    }

    const checkAds = !prefs || (enabled && prefs.filters.hideAdsPromotions);
    for (const card of changed) {
      if (checkAds) dirtyAdCards.add(card);
      if (!card.matches(ARTICLE) || !card.closest(COLUMN)) continue;
      dirtyCards.add(card);
    }

    if (changed.size || tabSwitched || (!document.getElementById(TOGGLE_ID) && isFeedRoute())) {
      scheduleScan();
    }
  });

  activeObserver.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['aria-selected', 'href', 'src'],
  });
}

function bootstrap(): void {
  attachNativeInteractionObserver(() => prefs, identityOf);
  window.addEventListener('popstate', scheduleScan);
  window.addEventListener('pageshow', scheduleScan);
  window.addEventListener('scroll', () => {
    lastScrollAt = Date.now();
    mediaGrid.scroll();
  }, { passive: true });
  document.addEventListener('load', (event) => {
    if (!enabled || !onFeed || !prefs || !neuralAiEnabled(prefs.filters)) return;
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || !image.src.startsWith('https://pbs.twimg.com/media/')) return;
    const card = image.closest<HTMLElement>(ARTICLE);
    if (!card || card.hasAttribute('data-xa-hard-decision') || card.hasAttribute(LOCATION_HIDDEN)) return;
    const prev = cardStates.get(card);
    if (prev && prev.extractedWithAi && prev.mediaUrls.includes(image.src)) return;
    domMutatedCards.add(card);
    dirtyCards.add(card);
    scheduleScan();
  }, true);
  window.addEventListener('beforeunload', () => {
    cancelAiContent();
    mediaGrid.reset();
    void sendBg('xalg:cancel_tab_lookups', {
      generation: lookupGeneration,
      reset: true,
      sessionEpoch: PAGE_SESSION_ID,
    });
  });

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (changes[PREFS_KEY]?.newValue) {
        applyPreferences(changes[PREFS_KEY].newValue as UserPreferences);
      }
      const l1Change = changes[L1_GEO_STORAGE_KEY]?.newValue as { revision?: number; tuples?: CompactL1Tuple[] } | undefined;
      if (Array.isArray(l1Change?.tuples)) {
        const incomingRev = Number(l1Change.revision) || 0;
        if (incomingRev > 0 && incomingRev <= lastSwL1Rev) return;
        const decoded = decodeL1Tuples(l1Change.tuples);
        const changedTuples: CompactL1Tuple[] = [];
        for (let i = 0; i < l1Change.tuples.length; i++) {
          const entry = decoded[i]!;
          const existing = l1Cache.peek(entry.accountId, entry.handle);
          if (
            !existing ||
            existing.accountId !== entry.accountId ||
            existing.handle !== entry.handle ||
            existing.code !== entry.code ||
            existing.provenance !== entry.provenance ||
            existing.updatedAt !== entry.updatedAt ||
            existing.negativeUntil !== entry.negativeUntil ||
            existing.locationAccurate !== entry.locationAccurate
          ) {
            changedTuples.push(l1Change.tuples[i]!);
          }
        }
        if (incomingRev > lastSwL1Rev) lastSwL1Rev = incomingRev;
        if (changedTuples.length) {
          sendL1DeltaToPage(changedTuples);
          handleL1Updates(changedTuples, incomingRev);
        }
      }
    });
  }

  let collecting: ReturnType<typeof collectExtraSources> | null = null;
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type === 'xalg:content_feedback_updated') {
      cancelAiContent();
      for (const article of visibleTimelineArticles()) {
        const state = cardStates.get(article);
        if (state && (!message.payload?.postId || state.post.id === message.payload.postId)) {
          if (article.hasAttribute('data-xa-neural-decision')) restoreArticle(article);
          state.settledContent = false;
          dirtyCards.add(article);
        }
      }
      scheduleScan();
      return;
    }
    if (message?.type === 'xalg:restore_timeline') {
      const ok = restoreFrozenTimeline();
      reply({ ok, error: ok ? undefined : 'Open a frozen X timeline to restore it' });
      return;
    }
    if (message?.type === 'xalg:get_diagnostics') {
      void Promise.all([
        callPageBridge('get_diagnostics', {}, 3000),
        sendBg('xalg:get_sw_diagnostics'),
      ]).then(([pageDiag, swDiag]) => {
        reply({ ok: true, page: pageDiag, content: diagnostics.snapshot(), sw: swDiag });
      });
      return true;
    }
    if (message?.type !== 'xalg:collect_sources' || !prefs) return;
    collecting ??= collectExtraSources(prefs).finally(() => {
      collecting = null;
    });
    void collecting.then(
      (result) => reply({ ok: true, ...result }),
      () => reply({ ok: false, error: 'X sources could not be refreshed' }),
    );
    return true;
  });

  attachTimelineObserver();
  scheduleScan();
}

hydrateFastFromLocalStorage();
bootstrapFromBackground();
attachTimelineObserver();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
