import { feedCountryIdentity, feedContentSignature, liveFilterSettings, type FeedCountryPlan } from '../geo/feed-country-plan';
/**
 * X Algorithm — lightweight in-place feed filter.
 *
 * This content script deliberately does NOT render a second timeline. It filters
 * the posts X already shows in For You / Following, and exposes one control:
 * an On/Off switch. All classification and ranking stays in the background
 * service worker; the page only parses visible cards and applies hide/show.
 */
import type { FeedSource, PostCandidate, PostFormat, PostMedia, UserPreferences } from '../types/domain';
import {
  attachNativeInteractionObserver,
  clearGeoLookupQueue,
  collectExtraSources,
  enqueueGeoLookups,
  needsGeoLookup,
  registerBridgeCallbacks,
  sendBg,
  setupPageBridgeListeners,
} from './page-bridge';
import { isNativeAd } from './native-ads';
import { hasLocationExclusions, relatedLocationAuthors } from '../geo/countries';
import './timeline.css';

const TOGGLE_ID = 'x-algorithm-filter-toggle';
const ARTICLE = '[data-testid="tweet"]';
const COLUMN = ':is([data-testid="primaryColumn"], main, [role="main"])';
const AD_WIDGET = '[data-testid="trend"], [data-testid="eventHero"], [data-testid="UserCell"]';
const paidPostIds = new Set<string>();
const dirtyAdCards = new Set<HTMLElement>();
const dirtyCards = new Set<HTMLElement>();
const preparedBlocks = new Map<string, FeedCountryPlan['blocked'][number]>();
const preparedReady = new Map<string, FeedCountryPlan['ready'][number]>();
let filterRules = '';
let preparedRules = '';
const initialCountryPlans: FeedCountryPlan[] = [];
const GEO_GATE = 'data-xa-country-gate';
const GEO_CLEAR = 'data-xa-country-cleared';
const HIDDEN_ATTR = 'data-xa-hidden';
const LOCATION_PENDING = 'data-xa-location-pending';
const PENDING_COLLAPSE = 'data-xa-pending-collapse';
const LOCATION_HIDDEN = 'data-xa-location-blocked';
const FROZEN_ATTR = 'data-xa-frozen';
const MAX_BATCH = 20;

let prefs: UserPreferences | null = null;
let enabled = false;
let revision = 0;
type TimelineCard = { post: PostCandidate; key: string; settled?: boolean; awaitingAuthors?: string[] };
let cards = new WeakMap<HTMLElement, TimelineCard>();
const pending = new Map<HTMLElement, TimelineCard>();
let flushTimer: number | null = null;
let evaluating = false;
let scanScheduled = false;
let frozenIds: string[] | null = null;
let frozenScrollY = 0;
let onFeed = false;
let feedRoute = "";
const dwellIds = new WeakMap<HTMLElement, string>();
const dwellTimers = new Map<HTMLElement, number>();
const dwellSeen = new Set<string>();
let dwellObserver: IntersectionObserver | null = null;

function hashText(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

function identityOf(article: HTMLElement) {
  const header = Array.from(article.querySelectorAll('[data-testid="User-Name"]')).find((candidate) => {
    const wrapper = candidate.closest('[role="link"]');
    return !wrapper || !article.contains(wrapper);
  });
  const profile = header?.querySelector<HTMLAnchorElement>('a[href^="/"]');
  const profileHandle = profile?.pathname.match(/^\/([a-z0-9_]{1,15})$/i)?.[1];
  const timestamp = article.querySelector('time');
  const quote = timestamp?.closest('[role="link"]');
  const link = header?.querySelector<HTMLAnchorElement>('a[href*="/status/"]') ??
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

function hasAiLabel(article: HTMLElement): boolean {
  return Array.from(article.querySelectorAll<HTMLElement>('[aria-label], span')).some((element) =>
    !element.closest('[data-testid="tweetText"]') &&
    /^made with ai$/i.test((element.getAttribute('aria-label') ||
      (element.childElementCount === 0 ? element.textContent : '') || '').trim())
  );
}

function quoteAuthorOf(article: HTMLElement) {
  const quote = article.querySelector('[data-testid="quote"], [role="link"]:has(a[href*="/status/"] time)');
  const link = quote?.querySelector('a[href*="/status/"] time')?.closest<HTMLAnchorElement>('a');
  const match = link?.pathname.match(/^\/([a-z0-9_]{1,15})\/status\/(\d+)/i);
  return match ? { handle: match[1]!.toLowerCase(), id: match[2]! } : null;
}

function repostAuthorOf(article: HTMLElement) {
  return article.querySelector<HTMLAnchorElement>('[data-testid="socialContext"] a[href^="/"]')
    ?.pathname.match(/^\/([a-z0-9_]{1,15})$/i)?.[1]?.toLowerCase() ?? null;
}

function parseArticle(article: HTMLElement, source: FeedSource, id: string, handle: string, promoted: boolean, aiLabel: boolean, quote: ReturnType<typeof quoteAuthorOf>): PostCandidate {
  const text = article.querySelector<HTMLElement>('[data-testid="tweetText"]')?.textContent?.trim() || '';
  const nameEl = article.querySelector<HTMLElement>('[data-testid="User-Name"]');
  const headerText = nameEl?.textContent || '';
  const avatar = article.querySelector<HTMLImageElement>('img[alt]')?.getAttribute('src') || '';
  const name = (article.querySelector<HTMLImageElement>('img[alt]')?.getAttribute('alt') || handle).slice(0, 120);
  const timeEl = article.querySelector<HTMLTimeElement>('time[datetime]');
  const createdAt = timeEl ? Date.parse(timeEl.getAttribute('datetime') || '') || Date.now() : Date.now();

  const media: PostMedia[] = Array.from(article.querySelectorAll<HTMLImageElement>('img[src*="pbs.twimg.com/media/"]'))
    .map((image) => ({ id: image.src, type: 'photo' as const, url: image.currentSrc || image.src }));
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

  const post: PostCandidate = {
    id,
    canonicalId: id,
    authorId: `handle:${handle}`,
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
    repostedByHandle: kind === 'repost' ? repostAuthorOf(article) : null,
    repostedByName: null,
    text,
    isLongForm: text.length > 600,
    language: article.querySelector('[data-testid="tweetText"][lang]')?.getAttribute('lang')?.toLowerCase() || 'und',
    formats,
    media,
    poll: null,
    card: null,
    quotedPost: quote ? {
      id: quote.id, authorId: 'handle:' + quote.handle, authorHandle: quote.handle, authorName: quote.handle,
      isVerified: false, createdAt: 0, text: '', media: [],
    } : null,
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
    textHash: hashText(text),
    isPromoted: promoted,
  };
  return post;
}

function restoreArticle(article: HTMLElement) {
  article.removeAttribute(HIDDEN_ATTR);
  article.removeAttribute(LOCATION_HIDDEN);
  article.removeAttribute(LOCATION_PENDING);
  article.removeAttribute(PENDING_COLLAPSE);
  article.removeAttribute('data-xa-reason');
  article.removeAttribute('data-xa-user-revealed');
  const reveal = article.previousElementSibling;
  if (reveal?.matches('.xa-reveal')) reveal.remove();
}

function applyDecision(article: HTMLElement, verdict: Decision) {
  article.removeAttribute(LOCATION_PENDING);
  const reason = verdict.collapseReason || verdict.reasons.join(' · ');
  if (verdict.keep && !verdict.collapseReason) {
    restoreArticle(article);
    return;
  }
  const previous = article.previousElementSibling;
  if (!verdict.collapseReason && previous?.matches('.xa-reveal')) previous.remove();
  if (!verdict.collapseReason) article.removeAttribute('data-xa-user-revealed');
  if (verdict.collapseReason && article.hasAttribute('data-xa-user-revealed')) return;
  article.setAttribute(HIDDEN_ATTR, '1');
  article.toggleAttribute(LOCATION_HIDDEN, verdict.category === 'country');
  article.setAttribute('data-xa-reason', reason || 'Hidden by X Algorithm');
  if (verdict.collapseReason && !previous?.matches('.xa-reveal')) {
    const reveal = document.createElement('button');
    reveal.type = 'button';
    reveal.className = 'xa-filter-toggle xa-reveal';
    reveal.textContent = 'Show post · ' + reason;
    reveal.addEventListener('click', () => {
      restoreArticle(article);
      article.setAttribute('data-xa-user-revealed', '1');
      applyHiddenCount();
    });
    article.before(reveal);
  }
}

function stopDwellTimer(article: HTMLElement) {
  window.clearTimeout(dwellTimers.get(article));
  dwellTimers.delete(article);
}

function observeDwell(article: HTMLElement, id: string) {
  if (!prefs?.learning.enabled || !prefs.learning.observeDwellTime ||
      dwellSeen.has(id) || typeof IntersectionObserver === 'undefined' || dwellIds.get(article) === id) return;
  stopDwellTimer(article);
  dwellObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const card = entry.target as HTMLElement;
      stopDwellTimer(card);
      const post = cards.get(card)?.post;
      if (!post || dwellSeen.has(post.id) || !entry.isIntersecting || entry.intersectionRatio < 0.4) continue;
      const timer = window.setTimeout(() => {
        dwellTimers.delete(card);
        if (document.hidden || !card.isConnected || cards.get(card)?.post.id !== post.id ||
            !card.hasAttribute(GEO_CLEAR) || card.hasAttribute(HIDDEN_ATTR) ||
            card.hasAttribute(FROZEN_ATTR) || (prefs?.filters.hideAdsPromotions && card.hasAttribute('data-xa-native-ad')) ||
            !prefs?.learning.enabled || !prefs.learning.observeDwellTime) return;
        dwellSeen.add(post.id);
        if (dwellSeen.size > 1000) dwellSeen.delete(dwellSeen.values().next().value!);
        void sendBg('xalg:observe_interaction', { kind: 'dwell', post: { id: post.id }, dwellMs: 4000 });
      }, 4000);
      dwellTimers.set(card, timer);
    }
  }, { threshold: 0.4 });
  dwellIds.set(article, id);
  dwellObserver.unobserve(article);
  dwellObserver.observe(article);
}

function applyHiddenCount() {
  const gateActive = enabled && document.documentElement.hasAttribute(GEO_GATE);
  const articles = visibleTimelineArticles();
  let seenClearedBelow = false;
  for (let i = articles.length - 1; i >= 0; i--) {
    const article = articles[i]!;
    const isClearedVisible = article.hasAttribute(GEO_CLEAR) &&
      !article.hasAttribute(HIDDEN_ATTR) &&
      !article.hasAttribute(FROZEN_ATTR) &&
      !article.hasAttribute('data-xa-native-ad');
    const isPending = gateActive &&
      article.hasAttribute(LOCATION_PENDING) &&
      !article.hasAttribute(GEO_CLEAR) &&
      !article.hasAttribute(HIDDEN_ATTR);
    article.toggleAttribute(PENDING_COLLAPSE, isPending && seenClearedBelow);
    if (isClearedVisible) seenClearedBelow = true;
  }
  document.documentElement.toggleAttribute('data-xa-feed-ready', gateActive && seenClearedBelow);
  const toggle = document.getElementById(TOGGLE_ID);
  if (!toggle) return;
  const hiddenCount = document.querySelectorAll(ARTICLE + '[' + HIDDEN_ATTR + ']').length;
  const accessibleLabel = enabled
    ? 'X Algorithm is on. ' + hiddenCount + ' posts hidden from your feed. Click to turn off.'
    : 'X Algorithm is off. Click to turn on feed filtering.';
  if (toggle.getAttribute('aria-label') !== accessibleLabel) toggle.setAttribute('aria-label', accessibleLabel);
  const label = toggle.querySelector<HTMLElement>('.xa-filter-label');
  const text = enabled ? (hiddenCount ? 'On · ' + hiddenCount + ' hidden' : 'On') : 'Off';
  if (label && label.textContent !== text) label.textContent = text;
}

interface Decision {
  id: string;
  keep: boolean;
  reasons: string[];
  collapseReason?: string | null;
  geoLookups?: string[];
  category?: string | null;
}

function scheduleFlush(delay = 120) {
  if (!evaluating && pending.size && flushTimer == null) {
    flushTimer = window.setTimeout(() => void flushPending(), delay);
  }
}

async function flushPending() {
  flushTimer = null;
  if (!enabled || !onFeed || evaluating || !pending.size) return;
  const currentRevision = revision;
  for (const article of pending.keys()) {
    if (!article.isConnected) pending.delete(article);
  }
  if (!pending.size) return;
  const batch = Array.from(pending).slice(0, MAX_BATCH);
  for (const [article] of batch) pending.delete(article);
  const posts = Array.from(new Map(batch.map(([, { post }]) => [post.id, post])).values());
  const applies = (article: HTMLElement, entry: TimelineCard) => {
    if (currentRevision !== revision || !enabled || !onFeed || !article.isConnected || cards.get(article) !== entry) return false;
    const identity = identityOf(article);
    return identity?.id === entry.post.id && identity.handle === entry.post.authorHandle;
  };
  evaluating = true;
  let failed = false;
  try {
    const res = await sendBg<{ ok: boolean; decisions?: Decision[]; geoRetryAt?: number }>(
      'xalg:evaluate_posts', {
        posts, checkedHandles: [...new Set(batch.flatMap(([, { post, awaitingAuthors }]) =>
          [post.authorHandle, ...relatedLocationAuthors(post).map(({ handle }) => handle), ...(awaitingAuthors ?? [])]
        ))].filter((handle) => !needsGeoLookup(handle)),
      }
    );
    if (currentRevision !== revision) return;
    if (!res.ok) {
      failed = true;
      for (const [article, entry] of batch) {
        if (applies(article, entry)) pending.set(article, entry);
      }
      return;
    }
    const decisions = new Map(res.decisions?.map((decision) => [decision.id, decision]));
    const visibleLookups = new Set<string>();
    const offscreenLookups = new Set<string>();
    const awaitingGeo = new Set<string>();
    const viewBottom = (window.innerHeight || 900) + 600;
    for (const [article, entry] of batch) {
      const verdict = decisions.get(entry.post.id);
      if (!verdict || !applies(article, entry)) continue;
      if (verdict.geoLookups?.length) {
        entry.awaitingAuthors = verdict.geoLookups;
        const rect = article.getBoundingClientRect();
        const inOrNearViewport = (rect.width === 0 && rect.height === 0) ||
          (rect.bottom >= -400 && rect.top <= viewBottom);
        const target = inOrNearViewport ? visibleLookups : offscreenLookups;
        for (const handle of verdict.geoLookups) {
          if (needsGeoLookup(handle)) target.add(handle);
        }
        awaitingGeo.add(entry.post.id);
        article.setAttribute(LOCATION_PENDING, "");
        article.removeAttribute(GEO_CLEAR);
        if (verdict.geoLookups.every((handle) => !needsGeoLookup(handle))) {
          pending.set(article, entry);
        }
        continue;
      }
      entry.awaitingAuthors = undefined;
      entry.settled = true;
      applyDecision(article, verdict);
      article.setAttribute(GEO_CLEAR, '');
      if (verdict.keep && !verdict.collapseReason) observeDwell(article, entry.post.id);
    }
    applyHiddenCount();
    if (visibleLookups.size) enqueueGeoLookups(visibleLookups, res.geoRetryAt, true);
    if (offscreenLookups.size) enqueueGeoLookups(offscreenLookups, res.geoRetryAt, false);
    checkAiContent(batch, posts.filter((post) => {
      const decision = decisions.get(post.id);
      return decision?.keep && !decision.collapseReason && !awaitingGeo.has(post.id);
    }), applies);
  } finally {
    evaluating = false;
    scheduleFlush(failed ? 1500 : 0);
  }
}

function checkAiContent(batch: [HTMLElement, TimelineCard][], candidates: PostCandidate[], applies: (article: HTMLElement, entry: TimelineCard) => boolean) {
  if (!prefs?.filters.hideAiGeneratedContent || !candidates.length) return;
  for (const detector of ['text', 'image']) {
    void sendBg<{ matches?: Array<{ id: string; reason: string }> }>(
      'xalg:evaluate_ai_content', { posts: candidates, detector }
    ).then((result) => {
      const matches = new Map(result.matches?.map((match) => [match.id, match.reason]));
      for (const [article, entry] of batch) {
        const reason = matches.get(entry.post.id);
        if (reason && applies(article, entry)) {
          applyDecision(article, { id: entry.post.id, keep: false, reasons: [reason] });
        }
      }
      applyHiddenCount();
    });
  }
}

function queueVisiblePosts(articles: Iterable<HTMLElement>) {
  if (!enabled || !onFeed) return;
  const source = activeSource();
  const readyBatch: [HTMLElement, TimelineCard][] = [];
  for (const article of articles) {
    if (!article.isConnected || !article.closest(COLUMN)) continue;
    const identity = identityOf(article);
    if (!identity) continue;
    const { id, handle } = identity;
    const promoted = article.hasAttribute('data-xa-native-ad');
    const aiLabel = Boolean(prefs?.filters.hideAiGeneratedContent && hasAiLabel(article));
    const quote = quoteAuthorOf(article);
    const key = JSON.stringify([id, handle, quote?.id, quote?.handle, repostAuthorOf(article), source, article.querySelector('[data-testid="tweetText"]')?.textContent,
      Array.from(article.querySelectorAll('img[src*="pbs.twimg.com/media/"]'), (image) => image.getAttribute('src')),
      Boolean(article.querySelector('video, [data-testid="videoPlayer"]')), aiLabel, promoted]);
    const previous = cards.get(article);
    const blocked = preparedBlocks.get(id);
    const candidate = previous?.key === key ? previous : {
      post: parseArticle(article, source, id, handle, promoted, aiLabel, quote), key,
      awaitingAuthors: previous?.post.id === id ? previous.awaitingAuthors : undefined,
    };
    if (blocked && blocked.validUntil > Date.now() && feedCountryIdentity(candidate.post) === blocked.identity) {
      if (candidate !== previous || pending.has(article) || article.getAttribute('data-xa-reason') !== blocked.reason) {
        const entry = { ...candidate, awaitingAuthors: undefined };
        cards.set(article, entry);
        pending.delete(article);
        applyDecision(article, { id, keep: false, reasons: [blocked.reason], category: 'country' });
        article.setAttribute(GEO_CLEAR, '');
      }
      continue;
    }
    const ready = preparedReady.get(id);
    if ((candidate !== previous || !candidate.settled) && ready && ready.validUntil > Date.now() &&
        ready.signature === feedContentSignature(candidate.post)) {
      const entry = { ...candidate, settled: true, awaitingAuthors: undefined };
      cards.set(article, entry);
      pending.delete(article);
      restoreArticle(article);
      article.setAttribute(GEO_CLEAR, '');
      observeDwell(article, id);
      readyBatch.push([article, entry]);
      continue;
    }
    if (previous?.key === key) continue;
    if (previous?.post.id !== id || previous.post.authorHandle !== handle) {
      article.removeAttribute(GEO_CLEAR);
      restoreArticle(article);
    }
    cards.set(article, candidate);
    pending.set(article, candidate);
  }
  for (let offset = 0; offset < readyBatch.length; offset += MAX_BATCH) {
    const batch = readyBatch.slice(offset, offset + MAX_BATCH);
    checkAiContent(batch, batch.map(([, entry]) => entry.post),
      (article, entry) => enabled && article.isConnected && cards.get(article) === entry && identityOf(article)?.id === entry.post.id);
  }
  scheduleFlush(0);
}

function unhideAll() {
  document.querySelectorAll<HTMLElement>(ARTICLE + '[' + HIDDEN_ATTR + '], ' + ARTICLE + '[data-xa-user-revealed]').forEach(restoreArticle);
  document.querySelectorAll(ARTICLE + '[' + GEO_CLEAR + '], ' + ARTICLE + '[' + LOCATION_PENDING + '], ' + ARTICLE + '[' + PENDING_COLLAPSE + ']')
    .forEach((article) => {
      article.removeAttribute(GEO_CLEAR);
      article.removeAttribute(LOCATION_PENDING);
      article.removeAttribute(PENDING_COLLAPSE);
    });
  applyHiddenCount();
}

function refreshCards() {
  revision += 1;
  cards = new WeakMap();
  pending.clear();
  unhideAll();
  dirtyCards.clear();
  queueVisiblePosts(visibleTimelineArticles());
}

function visibleTimelineArticles(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(COLUMN + ' ' + ARTICLE)
  );
}

function applyFreeze(articles: Iterable<HTMLElement> = visibleTimelineArticles()) {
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

function clearFrozenArticles() {
  document.querySelectorAll<HTMLElement>(ARTICLE + '[' + FROZEN_ATTR + ']').forEach((article) => {
    article.removeAttribute(FROZEN_ATTR);
  });
  frozenIds = null;
}

function restoreFrozenTimeline() {
  if (!enabled || !frozenIds) return false;
  const allowed = new Set(frozenIds);
  const articles = visibleTimelineArticles();
  if (!articles.some((article) => {
    const id = articleIdOf(article);
    return id && allowed.has(id);
  })) return false;
  for (const article of articles) {
    const id = articleIdOf(article);
    if (!id) continue;
    if (allowed.has(id)) {
      article.removeAttribute(FROZEN_ATTR);
    } else if (!article.hasAttribute(FROZEN_ATTR)) {
      article.setAttribute(FROZEN_ATTR, '1');
    }
  }
  window.scrollTo({ top: frozenScrollY, behavior: 'instant' });
  return true;
}

function syncTheme() {
  const theme = prefs?.themeOverride && prefs.themeOverride !== 'auto' ? prefs.themeOverride : 'dark';
  document.documentElement.setAttribute('data-xa-theme', theme);
}

function ensureToggle() {
  if (document.getElementById(TOGGLE_ID)) return;
  const tabList = Array.from(document.querySelectorAll<HTMLElement>('[role="tablist"]')).find(
    (list) => list.querySelectorAll('[role="tab"]').length >= 2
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
  applyHiddenCount();

  toggle.classList.toggle('is-on', enabled);
}

async function setEnabled(next: boolean) {
  if (!prefs || enabled === next) return;
  const result = await sendBg<{ ok: boolean }>('xalg:set_filter_enabled', { enabled: next });
  if (result.ok && prefs.filterEnabled !== next) applyPreferences({ ...prefs, filterEnabled: next });
}

function isFeedRoute(): boolean {
  const path = window.location.pathname.toLowerCase();
  return /^\/(?:home|search|explore|i\/lists\/\d+)(?:\/|$)/.test(path);
}

function markNativeAd(card: HTMLElement, postId?: string) {
  card.toggleAttribute('data-xa-native-ad', Boolean(postId && paidPostIds.has(postId)) || isNativeAd(card));
}

function syncCountryGate() {
  const country = prefs?.country;
  const restrictions = country && (hasLocationExclusions(country) || country.unknownPolicy === 'hide');
  const gate = isFeedRoute() && (!prefs || Boolean(enabled && restrictions));
  document.documentElement?.toggleAttribute(GEO_GATE, gate);
  if (!gate || (country && !country.lookupPlatformMetadata)) clearGeoLookupQueue();
}

function applyPreferences(next: UserPreferences) {
  const refilter = !prefs || liveFilterSettings(prefs) !== liveFilterSettings(next);
  const adSettingChanged = !prefs || prefs.filterEnabled !== next.filterEnabled ||
    prefs.filters.hideAdsPromotions !== next.filters.hideAdsPromotions;
  const wasFrozen = Boolean(prefs?.freezeTimeline);
  const rules = JSON.stringify(next.country);
  if (preparedRules !== rules) {
    preparedBlocks.clear();
    preparedRules = rules;
  }
  filterRules = liveFilterSettings(next);
  if (refilter) preparedReady.clear();
  prefs = next;
  enabled = next.filterEnabled;
  syncCountryGate();
  document.documentElement?.toggleAttribute('data-xa-ads-off', !enabled || !next.filters.hideAdsPromotions);
  if (adSettingChanged && enabled && next.filters.hideAdsPromotions) {
    document.querySelectorAll<HTMLElement>(ARTICLE + ', ' + AD_WIDGET).forEach((card) => markNativeAd(card, articleIdOf(card) ?? undefined));
  }
  document.getElementById(TOGGLE_ID)?.classList.toggle('is-on', enabled);
  if (wasFrozen && (!enabled || !next.freezeTimeline)) clearFrozenArticles();
  if (onFeed && next.freezeTimeline) applyFreeze();
  syncTheme();
  if (refilter) refreshCards();
  for (const plan of initialCountryPlans.splice(0)) acceptCountryPlan(plan);
}

function scheduleScan() {
  syncCountryGate();
  if (scanScheduled) return;
  scanScheduled = true;
  window.requestAnimationFrame(() => {
    scanScheduled = false;
    if (!prefs || (enabled && prefs.filters.hideAdsPromotions)) {
      for (const card of dirtyAdCards) {
        if (card.isConnected) markNativeAd(card, card.matches(ARTICLE) ? articleIdOf(card) ?? undefined : undefined);
      }
    }
    dirtyAdCards.clear();
    const feed = isFeedRoute();
    const path = feed ? location.pathname + location.search : '';
    if (feed !== onFeed || path !== feedRoute) {
      onFeed = feed;
      feedRoute = path;
      clearFrozenArticles();
      refreshCards();
    }
    if (!onFeed) return;
    ensureToggle();
    queueVisiblePosts(dirtyCards);
    if (prefs?.freezeTimeline) applyFreeze(dirtyCards);
    dirtyCards.clear();
    applyHiddenCount();
  });
}

function acceptCountryPlan(plan: FeedCountryPlan) {
  if (!prefs) {
    initialCountryPlans.push(plan);
    if (initialCountryPlans.length > 4) initialCountryPlans.shift();
    return;
  }
  if (!enabled || !isFeedRoute() || plan.rules !== preparedRules) return;
  enqueueGeoLookups(plan.lookupHandles, plan.retryAt, false);
  const ready = plan.filterRules === filterRules ? plan.ready : [];
  if (!plan.blocked.length && !ready.length) return;
  for (const item of ready) {
    preparedBlocks.delete(item.id);
    preparedReady.set(item.id, item);
  }
  while (preparedReady.size > 1500) preparedReady.delete(preparedReady.keys().next().value!);
  for (const block of plan.blocked) {
    preparedReady.delete(block.id);
    preparedBlocks.set(block.id, block);
  }
  while (preparedBlocks.size > 2000) preparedBlocks.delete(preparedBlocks.keys().next().value!);
  const planned = new Set([...plan.blocked, ...ready].map(({ id }) => id));
  for (const card of visibleTimelineArticles()) {
    const id = articleIdOf(card);
    if (id && planned.has(id)) dirtyCards.add(card);
  }
  scheduleScan();
}

setupPageBridgeListeners();
registerBridgeCallbacks({
  onPrefsUpdated: applyPreferences,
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
  onFeedCountryPlan: acceptCountryPlan,
  onMetadataUpdated: (handles, postIds = [], locationPostIds = []) => {
    const changed = new Set(handles);
    const updatedPosts = new Set(postIds);
    const locationUpdates = new Set(locationPostIds);
    for (const [id, item] of preparedReady) {
      if (updatedPosts.has(id) || item.identity.split('|').some((handle) => changed.has(handle))) preparedReady.delete(id);
    }
    for (const [id, block] of preparedBlocks) {
      if (updatedPosts.has(id) || block.identity.split('|').some((handle) => changed.has(handle))) preparedBlocks.delete(id);
    }
    for (const article of visibleTimelineArticles()) {
      const entry = cards.get(article);
      if (!entry) continue;
      const { post, awaitingAuthors } = entry;
      const locationChanged = locationUpdates.has(post.id) || changed.has(post.authorHandle) ||
        (awaitingAuthors ?? []).some((handle) => changed.has(handle)) ||
        relatedLocationAuthors(post).some(({ handle }) => changed.has(handle));
      if (locationChanged) article.removeAttribute(GEO_CLEAR);
      if (locationChanged || updatedPosts.has(post.id)) {
        // A running evaluation may have read old location data. Its result must not clear this card.
        const updated = { ...entry, settled: false };
        cards.set(article, updated);
        pending.set(article, updated);
      }
    }
    scheduleFlush(20);
    scheduleScan();
  },
});

function bootstrapPreferences() {
  void sendBg<{ ok: boolean; prefs?: UserPreferences }>('xalg:get_prefs').then((res) => {
    if (res.ok && res.prefs && !prefs) applyPreferences(res.prefs);
    if (!prefs && !res.ok) {
      if (chrome.runtime?.id) window.setTimeout(bootstrapPreferences, 1500);
      return;
    }
    scheduleScan();
  });
}

function bootstrap() {
  attachNativeInteractionObserver(() => prefs, identityOf);
  window.addEventListener('popstate', scheduleScan);
  window.addEventListener('pageshow', scheduleScan);
  let collecting: ReturnType<typeof collectExtraSources> | null = null;
  chrome.runtime.onMessage.addListener((message, _sender, reply) => {
    if (message?.type === 'xalg:restore_timeline') {
      const ok = restoreFrozenTimeline();
      reply({ ok, error: ok ? undefined : 'Open a frozen X timeline to restore it' });
      return;
    }
    if (message?.type !== 'xalg:collect_sources' || !prefs) return;
    collecting ??= collectExtraSources(prefs).finally(() => { collecting = null; });
    void collecting.then((result) => reply({ ok: true, ...result }), () => reply({ ok: false, error: 'X sources could not be refreshed' }));
    return true;
  });
  scheduleScan();
}

syncCountryGate();
bootstrapPreferences();
new MutationObserver((records) => {
  const changed = new Set<HTMLElement>();
  const targets = ARTICLE + ', ' + AD_WIDGET;
  const collect = (node: Node, includeChildren: boolean) => {
    const element = node instanceof Element ? node : node.parentElement;
    if (!element) return;
    const owner = element.closest<HTMLElement>(targets);
    if (owner) changed.add(owner);
    if (includeChildren) element.querySelectorAll<HTMLElement>(targets).forEach((card) => changed.add(card));
  };
  let removed = false;
  for (const record of records) {
    collect(record.target, false);
    removed ||= record.removedNodes.length > 0;
    if (dwellObserver) {
      for (const node of record.removedNodes) {
        if (!(node instanceof Element) || node.isConnected) continue;
        const detached = node.matches(ARTICLE) ? [node as HTMLElement] : node.querySelectorAll<HTMLElement>(ARTICLE);
        for (const card of detached) {
          dwellObserver.unobserve(card);
          dwellIds.delete(card);
          stopDwellTimer(card);
        }
      }
    }
    if (record.attributeName === 'aria-selected' && record.target instanceof Element &&
        record.target.matches('[role="tab"]')) {
      visibleTimelineArticles().forEach((card) => changed.add(card));
    }
    for (const node of record.addedNodes) {
      if (node instanceof Element) collect(node, true);
    }
  }
  const checkAds = !prefs || (enabled && prefs.filters.hideAdsPromotions);
  for (const card of changed) {
    if (checkAds) dirtyAdCards.add(card);
    if (!card.matches(ARTICLE)) continue;
    if (!card.closest(COLUMN)) continue;
    dirtyCards.add(card);
    // X can recycle an approved DOM element for a different post.
    if (!card.hasAttribute(GEO_CLEAR)) continue;
    const identity = identityOf(card);
    const previous = cards.get(card)?.post;
    if (!previous || identity?.id !== previous.id ||
        identity.handle !== previous.authorHandle || quoteAuthorOf(card)?.id !== previous.quotedPost?.id ||
        (previous.kind === 'repost' && repostAuthorOf(card) !== previous.repostedByHandle) ||
        (previous.kind !== 'repost' && repostAuthorOf(card) !== null && /reposted/i.test(card.querySelector('[data-testid="socialContext"]')?.textContent ?? ''))) {
      card.removeAttribute(GEO_CLEAR);
    }
  }
  if (!changed.size && !removed && document.getElementById(TOGGLE_ID) && isFeedRoute() === onFeed) return;
  scheduleScan();
}).observe(document, {
  childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href', 'src', 'data-testid', 'aria-selected', 'aria-label'],
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
