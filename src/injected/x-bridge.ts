import { classifyHomeRequest, isManualHomeControl, suppressAutomaticHomeUpdate, type HomeRequestKind } from './home-refresh';
import {
  parseAboutAccountPayload,
  parseTimelinePayload,
  parseUserProfilePayload,
} from '../collector/graphql-parser';
import { PerfDiagnostics } from '../diagnostics/perf-diagnostics';
import { countryRuleSignature, resolvePlatformLocation } from '../geo/countries';
import {
  L0BlockedAccounts,
  L1CountryCache,
  decodeL1Tuples,
  encodeL1Tuples,
  evaluatePostPreRender,
  warmCountryRules,
  type CompactL1Tuple,
  type L1GeoEntry,
  type PreRenderFilterConfig,
} from '../geo/country-cache';
import {
  transformTimelinePayload,
  type BufferedStrictEntry,
} from './timeline-transformer';
import type { FeedSource } from '../types/domain';

(() => {
  if ((window as any).__xAlgorithmBridgeLoaded) return;
  (window as any).__xAlgorithmBridgeLoaded = true;

  const ORIGIN = window.location.origin;
  const CHANNEL = 'x-algorithm-bridge';
  const nativeFetch = window.fetch.bind(window);
  const DEFAULT_BEARER =
    'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

  interface OpMeta {
    queryId: string;
    operationName: string;
    featureSwitches: string[];
    fieldToggles?: string[];
  }

  const FALLBACK_OPS: Record<string, string> = {
    HomeTimeline: 'c-CzHF1LboFilMpsx4ZCrQ',
    HomeLatestTimeline: 'BKB7oi212Fi7kQtCBGE4zA',
    SearchTimeline: 'VhUd6vHVmLBcw0uX-6jMLA',
    UserTweets: 'q6xj5bs0hapm9309hexA_g',
    UserByScreenName: '1VOOyvKkiI3FMmkeDNxM9A',
    AboutAccountQuery: 'TzOG2twZEfhr9KmClvVVqA',
  };

  const DEFAULT_FEATURES: Record<string, boolean> = {
    rweb_tipjar_consumption_enabled: true,
    responsive_web_graphql_exclude_directive_enabled: true,
    verified_phone_label_enabled: false,
    creator_subscriptions_tweet_preview_api_enabled: true,
    responsive_web_graphql_timeline_navigation_enabled: true,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
    communities_enabled: true,
    c9s_tweet_anatomy_moderator_badge_enabled: true,
    articles_preview_enabled: true,
    responsive_web_edit_tweet_api_enabled: true,
    graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    view_counts_everywhere_api_enabled: true,
    longform_notetweets_consumption_enabled: true,
    responsive_web_twitter_article_tweet_consumption_enabled: true,
    tweet_awards_web_tipping_enabled: false,
    freedom_of_speech_not_reach_fetch_enabled: true,
    standardized_nudges_misinfo: true,
    tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
    rweb_video_timestamps_enabled: true,
    longform_notetweets_rich_text_read_enabled: true,
    longform_notetweets_inline_media_enabled: true,
    responsive_web_enhance_cards_enabled: false,
    premium_content_api_read_enabled: false,
    responsive_web_grok_analyze_button_fetch_trends_enabled: false,
    responsive_web_grok_analyze_post_followups_enabled: false,
    responsive_web_grok_share_attachment_enabled: true,
  };

  const opRegistry = new Map<string, OpMeta>();
  const capturedTemplates = new Map<
    string,
    { url: string; headers: Record<string, string>; features?: Record<string, boolean> }
  >();
  let latestAuthBearer = DEFAULT_BEARER;
  let latestClientFeatures: Record<string, boolean> = { ...DEFAULT_FEATURES };
  let lastWebpackChunkCount = -1;

  // v1.3.0 L0 + L1 cache, pre-render config, strict buffer, and diagnostics
  const l0Cache = new L0BlockedAccounts(50_000);
  const l1Cache = new L1CountryCache(10_000);
  let l1Hydrated = false;
  const l1ReadyWaiters: Array<() => void> = [];
  let initialHydrationWaited = false;
  let nativeReqSeq = 0;
  let filterConfig: PreRenderFilterConfig | null = null;
  const strictBuffer = new Map<string, BufferedStrictEntry>();
  const MAX_STRICT_BUFFER = 120;

  function resolveL1Ready(): void {
    while (l1ReadyWaiters.length) {
      l1ReadyWaiters.shift()?.();
    }
  }

  function waitForInitialHydration(timeoutMs = 1500): Promise<boolean> {
    if (l1Hydrated || initialHydrationWaited) return Promise.resolve(l1Hydrated);
    initialHydrationWaited = true;
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(l1Hydrated);
      };
      const timer = setTimeout(done, timeoutMs);
      l1ReadyWaiters.push(done);
    });
  }
  let pausedStrictCursor: { opName: string; cursor: string; source: FeedSource } | null = null;
  const diagnostics = new PerfDiagnostics();
  let networkFilteredTotal = 0;
  let activeSwEpoch = '';
  let lastL0Revision = -1;
  let lastRuleSig = '';

  function updateDiagnosticExposure(): void {
    if (diagnostics.enabled) {
      diagnostics.cacheSize = l1Cache.size;
      (window as any).__xAlgorithmDiagnostics = {
        snapshot: () => ({
          ...diagnostics.snapshot(),
          l1Hydrated,
          strictBufferSize: strictBuffer.size,
          networkFilteredTotal,
        }),
      };
    } else if ((window as any).__xAlgorithmDiagnostics) {
      delete (window as any).__xAlgorithmDiagnostics;
    }
  }

  function emit(type: string, payload: unknown): void {
    window.postMessage({ channel: CHANNEL, from: 'page', type, payload }, ORIGIN);
  }

  function getCookie(name: string): string {
    const prefix = name + '=';
    const entry = document.cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(prefix));
    return entry ? decodeURIComponent(entry.slice(prefix.length)) : '';
  }

  function readClientFeatureSwitches(): void {
    try {
      const state = (window as any).__INITIAL_STATE__;
      const cfg = state?.featureSwitch?.defaultConfig || state?.featureSwitch?.user?.config;
      if (cfg && typeof cfg === 'object') {
        for (const [k, v] of Object.entries<any>(cfg)) {
          if (typeof v?.value === 'boolean') {
            latestClientFeatures[k] = v.value;
          }
        }
      }
    } catch {
      // ignore
    }
  }

  function registerOperations(source: string): void {
    const pattern = /["']?queryId["']?\s*:\s*["']([\w-]+)["']\s*,\s*["']?operationName["']?\s*:\s*["'](\w+)["']/g;
    for (const match of source.matchAll(pattern)) {
      const [, queryId, operationName] = match;
      if (!queryId || !operationName || opRegistry.has(operationName)) continue;
      const tail = source.slice(match.index! + match[0].length, match.index! + match[0].length + 4000);
      const metadata = tail.match(/^\s*[,}]\s*(?:operationType\s*:[^,]+,\s*)?(?:metadata\s*:\s*\{\s*)?featureSwitches\s*:\s*(\[[^\]]*\])/);
      const featureSwitches = [...(metadata?.[1] || '').matchAll(/["'](\w+)["']/g)].map((entry) => entry[1]!);
      opRegistry.set(operationName, { queryId, operationName, featureSwitches });
    }
  }

  function scanWebpackOperations(): void {
    const chunks = (window as any).webpackChunk_twitter_responsive_web;
    if (!Array.isArray(chunks) || chunks.length <= lastWebpackChunkCount) return;
    for (const chunk of chunks.slice(Math.max(0, lastWebpackChunkCount))) {
      const factories = chunk?.[1];
      if (!factories || typeof factories !== 'object') continue;
      for (const factory of Object.values(factories)) {
        if (typeof factory === 'function') registerOperations(Function.prototype.toString.call(factory));
      }
    }
    lastWebpackChunkCount = chunks.length;
    readClientFeatureSwitches();
  }

  let bundleCheck: Promise<void> | null = null;
  function discoverAboutOperation(): Promise<void> {
    if (!opRegistry.has('AboutAccountQuery')) scanWebpackOperations();
    if (opRegistry.has('AboutAccountQuery')) return Promise.resolve();
    if (bundleCheck) return bundleCheck;
    bundleCheck = (async () => {
      const candidates = Array.from(document.scripts, (script) => script.src).flatMap((source) => {
        try {
          const url = new URL(source);
          return url.origin === 'https://abs.twimg.com' &&
            /^\/responsive-web\/client-web[^/]*\/[\w.-]+\.js$/.test(url.pathname) ? [url.href] : [];
        } catch {
          return [];
        }
      });
      const urls = [...new Set(candidates)].sort((a, b) => Number(b.includes('/main.')) - Number(a.includes('/main.')));
      await Promise.allSettled(urls.slice(0, 5).map(async (url) => {
        const response = await nativeFetch(url, { credentials: 'omit', signal: AbortSignal.timeout(3200) });
        if (!response.ok) return;
        const source = await response.text();
        if (source.includes('AboutAccountQuery')) registerOperations(source);
      }));
    })();
    return bundleCheck;
  }

  function mapOpToSource(opName: string, urlStr: string): FeedSource | null {
    if (opName === 'HomeTimeline') return 'for_you';
    if (opName === 'HomeLatestTimeline') return 'following';
    if (opName === 'SearchTimeline') return 'topic_search';
    if (
      opName === 'UserTweets' ||
      opName === 'UserTweetsAndReplies' ||
      opName === 'UserOriginalsTimeline' ||
      opName === 'UserRepliesTimeline'
    ) {
      return 'selected_account';
    }
    if (
      opName === 'TweetDetail' ||
      opName === 'Bookmarks' ||
      opName === 'ListLatestTweetsTimeline' ||
      opName === 'ExplorePage' ||
      opName === 'GenericTimelineById'
    ) {
      return 'recommended';
    }
    if (urlStr.includes('/2/timeline/home')) return 'for_you';
    return null;
  }

  function parseGraphqlOp(urlStr: string): { queryId: string; opName: string; url: URL; source: FeedSource | null } | null {
    try {
      const url = new URL(urlStr, ORIGIN);
      const match = url.pathname.match(/^\/(?:i\/api\/)?graphql\/([^/]+)\/([^/]+)$/);
      if (!match) return null;
      const [, queryId, opName] = match;
      if (!queryId || !opName) return null;
      return { queryId, opName, url, source: mapOpToSource(opName, url.pathname) };
    } catch {
      return null;
    }
  }

  let freezeHome = false;
  let manualRefreshUntil = 0;
  const initializedHome = new Set<string>();

  document.addEventListener('click', (event) => {
    if (!event.isTrusted || !/^\/home\/?$/i.test(location.pathname) || !(event.target instanceof Element)) return;
    if (isManualHomeControl(event.target)) manualRefreshUntil = Date.now() + 3000;
  }, true);

  function homeKind(info: NonNullable<ReturnType<typeof parseGraphqlOp>>): HomeRequestKind {
    if (!/^\/home\/?$/i.test(location.pathname)) return 'unrelated';
    const kind = classifyHomeRequest(info.opName, info.url, initializedHome.has(info.opName), Date.now() <= manualRefreshUntil);
    if (kind === 'manual') manualRefreshUntil = 0;
    if (freezeHome && filterConfig?.filterEnabled && (kind === 'manual' ||
        (diagnostics.enabled && (kind === 'pagination' || kind === 'unclassified')))) {
      emit('home_refresh', { phase: kind, source: info.source });
    }
    return kind;
  }

  function filterAutomaticHome(payload: any, info: NonNullable<ReturnType<typeof parseGraphqlOp>>, kind: HomeRequestKind) {
    if (!freezeHome || !filterConfig?.filterEnabled || kind !== 'automatic') return false;
    const suppressed = suppressAutomaticHomeUpdate(payload, info.opName);
    if (suppressed) emit('home_refresh', { phase: 'prevented', source: info.source });
    return suppressed;
  }

  function needsGraphQLBody(urlStr: string): boolean {
    const info = parseGraphqlOp(urlStr);
    if (!info) return false;
    const name = info.opName;
    return name === 'AboutAccountQuery' || name === 'UserByScreenName' ||
      name === 'UserByRestId' || name === 'CreateTweet' || info.source !== null;
  }

  function extractHeaders(rawHeaders: HeadersInit | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!rawHeaders) return out;
    try {
      const h = new Headers(rawHeaders);
      h.forEach((v, k) => {
        out[k.toLowerCase()] = v;
      });
      if (out.authorization) latestAuthBearer = out.authorization;
    } catch {
      // ignore
    }
    return out;
  }

  function recordOpMetadata(info: { queryId: string; opName: string; url: URL }, method: string, reqHeaders: Record<string, string>, status: number): void {
    let parsedFeatures: Record<string, boolean> | undefined;
    try {
      const fParam = info.url.searchParams.get('features');
      if (fParam) {
        parsedFeatures = JSON.parse(fParam);
        latestClientFeatures = { ...latestClientFeatures, ...parsedFeatures };
      }
    } catch {
      // ignore
    }
    if (status >= 200 && status < 300) {
      opRegistry.set(info.opName, {
        queryId: info.queryId,
        operationName: info.opName,
        featureSwitches: parsedFeatures ? Object.keys(parsedFeatures) : [],
      });
    }
    if (method.toUpperCase() === 'GET') {
      capturedTemplates.set(info.opName, {
        url: info.url.href,
        headers: reqHeaders,
        features: parsedFeatures,
      });
    }
  }

  function getReadyStrictBufferSupply(source: FeedSource): BufferedStrictEntry[] {
    if (!filterConfig || !l1Hydrated) return [];
    const now = Date.now();
    const ready: BufferedStrictEntry[] = [];
    for (const [id, item] of strictBuffer) {
      if (item.source !== source) continue;
      const res = evaluatePostPreRender(item.meta, filterConfig, l1Cache, now, l0Cache);
      if (res.verdict === 'allow') {
        ready.push(item);
      } else if (res.verdict !== 'withhold_strict') {
        strictBuffer.delete(id);
      }
    }
    return ready;
  }

  function emitStrictBufferStatus(): void {
    if (!filterConfig || (filterConfig.country.filteringMode ?? 'smooth') !== 'strict') return;
    const now = Date.now();
    let readyCount = 0;
    let pendingCount = 0;
    for (const [id, item] of strictBuffer) {
      const res = evaluatePostPreRender(item.meta, filterConfig, l1Cache, now, l0Cache);
      if (res.verdict === 'allow') readyCount++;
      else if (res.verdict === 'withhold_strict') pendingCount++;
      else strictBuffer.delete(id);
    }
    emit('strict_buffer_status', {
      readyCount,
      pendingCount,
      pausedCursor: Boolean(pausedStrictCursor),
    });
  }

  function scheduleAsyncTimelineIngest(
    source: FeedSource,
    opName: string,
    payload: any,
    rawText: string | null,
    transformResult: ReturnType<typeof transformTimelinePayload> | null,
    fallbackNeeded: boolean,
    observedAt = Date.now(),
  ): void {
    setTimeout(() => {
      try {
        const obj = payload ?? (rawText !== null ? JSON.parse(rawText) : null);
        if (!obj) return;
        const parsed = parseTimelinePayload(obj, source);
        const preBlocked = transformResult?.blocked ?? [];
        const unknownAuthors = transformResult?.unknownAuthors ?? [];
        const staleAuthors = transformResult?.staleAuthors ?? [];
        if (
          parsed.posts.length ||
          parsed.accounts.length ||
          parsed.bottomCursor ||
          preBlocked.length ||
          unknownAuthors.length ||
          staleAuthors.length ||
          transformResult?.pausedForStrictBuffer
        ) {
          emit('timeline_captured', {
            source,
            opName,
            posts: parsed.posts,
            accounts: parsed.accounts,
            bottomCursor: parsed.bottomCursor || transformResult?.bottomCursor || null,
            topCursor: parsed.topCursor || transformResult?.topCursor || null,
            preBlocked,
            unknownAuthors,
            staleAuthors,
            observedAt,
            fallbackNeeded,
            pausedForStrictBuffer: Boolean(transformResult?.pausedForStrictBuffer),
            withheldCount: transformResult?.withheld.length ?? 0,
            withheldIds: transformResult?.withheld.map((item) => item.id),
          });
        }
      } catch {
        // ignore async background ingestion errors
      }
    }, 0);
  }

  function runPreRenderTransform(
    rawPayload: any,
    rawText: string | null,
    source: FeedSource,
    opName: string,
    nativeMs: number,
  ): {
    text: string | null;
    payload: any;
    modified: boolean;
    fallbackNeeded: boolean;
    result: ReturnType<typeof transformTimelinePayload> | null;
  } {
    // Fast-path bypass when filtering is explicitly disabled: zero synchronous JSON.parse on critical path
    if (l1Hydrated && filterConfig && !filterConfig.filterEnabled) {
      if (diagnostics.enabled) {
        diagnostics.recordTransform(0, 0, 0, nativeMs);
        diagnostics.paginationBatches++;
        updateDiagnosticExposure();
      }
      return {
        text: rawText,
        payload: rawPayload,
        modified: false,
        fallbackNeeded: false,
        result: null,
      };
    }

    const canPreFilter = Boolean(filterConfig && filterConfig.filterEnabled);
    let parsedObj = rawPayload;
    let parseMs = 0;
    if (!parsedObj && rawText !== null) {
      const tp0 = performance.now();
      parsedObj = JSON.parse(rawText);
      parseMs = performance.now() - tp0;
    }

    if (!canPreFilter || !filterConfig) {
      if (diagnostics.enabled) {
        diagnostics.recordTransform(parseMs, 0, 0, nativeMs);
        diagnostics.paginationBatches++;
        updateDiagnosticExposure();
      }
      return {
        text: rawText,
        payload: parsedObj,
        modified: false,
        fallbackNeeded: !l1Hydrated || Boolean(filterConfig?.filterEnabled),
        result: null,
      };
    }

    const tt0 = performance.now();
    const strictSupply =
      (filterConfig.country.filteringMode ?? 'smooth') === 'strict'
        ? getReadyStrictBufferSupply(source)
        : undefined;
    const res = transformTimelinePayload({
      payload: parsedObj,
      source,
      opName,
      config: filterConfig,
      cache: l1Cache,
      l0: l0Cache,
      strictBufferSupply: strictSupply,
    });
    const transformMs = performance.now() - tt0;

    if (!res.supported) {
      if (diagnostics.enabled) {
        diagnostics.fallbackBatches++;
        diagnostics.recordTransform(parseMs, transformMs, 0, nativeMs);
        updateDiagnosticExposure();
      }
      return { text: rawText, payload: parsedObj, modified: false, fallbackNeeded: true, result: res };
    }

    if (res.inlineGeoEntries.length) {
      emit('l1_inline_delta', {
        tuples: encodeL1Tuples(res.inlineGeoEntries, res.inlineGeoEntries.length),
      });
    }

    for (const id of res.consumedStrictIds) strictBuffer.delete(id);
    for (const item of res.withheld) {
      strictBuffer.set(item.id, item);
      while (strictBuffer.size > MAX_STRICT_BUFFER) {
        strictBuffer.delete(strictBuffer.keys().next().value!);
      }
    }
    if (res.pausedForStrictBuffer && res.bottomCursor) {
      pausedStrictCursor = { opName, cursor: res.bottomCursor, source };
    } else if (res.emittedTweetCount > 0 && pausedStrictCursor?.opName === opName) {
      pausedStrictCursor = null;
    }
    if (res.blocked.length) {
      networkFilteredTotal += res.blocked.length;
    }

    let outText = rawText;
    let stringifyMs = 0;
    if (res.modified && rawText !== null) {
      const ts0 = performance.now();
      outText = JSON.stringify(res.payload);
      stringifyMs = performance.now() - ts0;
    }

    if (diagnostics.enabled) {
      diagnostics.cacheHits += res.cacheHits;
      diagnostics.cacheMisses += res.cacheMisses;
      diagnostics.preRenderBlocked += res.blocked.length;
      diagnostics.preRenderAllowed += res.allowedCount;
      diagnostics.strictWithheld += res.withheld.length;
      diagnostics.paginationBatches++;
      diagnostics.recordTransform(parseMs, transformMs, stringifyMs, nativeMs);
      updateDiagnosticExposure();
    }

    return {
      text: outText,
      payload: res.payload,
      modified: res.modified,
      fallbackNeeded: false,
      result: res,
    };
  }

  function parseRetryAt(resHeadersGet: (name: string) => string | null, fallbackMs = 10 * 60_000): number {
    const resetSec = Number(resHeadersGet('x-rate-limit-reset')) || 0;
    const retryHeader = resHeadersGet('retry-after');
    let retryAfterMs = 0;
    if (retryHeader) {
      const numeric = Number(retryHeader);
      if (Number.isFinite(numeric) && numeric > 0) {
        retryAfterMs = numeric * 1000;
      } else {
        const parsedDate = Date.parse(retryHeader);
        if (Number.isFinite(parsedDate)) retryAfterMs = Math.max(0, parsedDate - Date.now());
      }
    }
    return Math.max(
      resetSec > 0 ? resetSec * 1000 : 0,
      retryAfterMs > 0 ? Date.now() + retryAfterMs : 0,
      Date.now() + fallbackMs,
    );
  }

  function applyInlinePlatformUpdate(params: {
    accountId?: string;
    handle?: string;
    platformLocation?: string | null;
    locationAccurate?: boolean | null;
    observedAt?: number;
  }): void {
    const handle = String(params.handle || '').toLowerCase();
    const id = String(params.accountId || '');
    const rawLoc = params.platformLocation ? String(params.platformLocation).trim() : '';
    if (!rawLoc || (!handle && !/^\d+$/.test(id))) return;
    const now = typeof params.observedAt === 'number' && params.observedAt > 0 ? params.observedAt : Date.now();
    const resolved = resolvePlatformLocation(rawLoc);
    const refreshDays = Math.max(1, filterConfig?.country?.refreshDays ?? 7);
    const entry: L1GeoEntry = {
      accountId: id || (handle ? `handle:${handle}` : ''),
      handle,
      code: resolved.code,
      label: resolved.label,
      macroRegion: resolved.macroRegion,
      provenance: 'platform_inferred',
      locationAccurate: typeof params.locationAccurate === 'boolean' ? params.locationAccurate : null,
      updatedAt: now,
      nextRefreshAt: now + refreshDays * 86_400_000,
      negativeUntil: null,
      lastFailureAt: null,
      consecutiveFailures: 0,
    };
    const accepted = l1Cache.set(entry);
    if (filterConfig?.country) {
      l0Cache.updateFromEntry(accepted, filterConfig.country);
    }
    updateDiagnosticExposure();
    emitStrictBufferStatus();
  }

  function handleNonTimelineGraphQL(
    info: { queryId: string; opName: string; url: URL },
    status: number,
    resHeadersGet: (name: string) => string | null,
    payload: any,
  ): void {
    try {
      if (status === 429) {
        const retryAt = parseRetryAt(resHeadersGet, 10 * 60_000);
        if (diagnostics.enabled) {
          diagnostics.rateLimitEvents++;
          if (info.opName === 'AboutAccountQuery') diagnostics.aboutRateLimitEvents++;
          else diagnostics.otherRateLimitEvents++;
          updateDiagnosticExposure();
        }
        emit('rate_limit', { opName: info.opName, retryAt });
        return;
      }
      if (status < 200 || status >= 300 || !payload) return;

      if (info.opName === 'CreateTweet') {
        const replyTo = payload?.data?.create_tweet?.tweet_results?.result?.legacy?.in_reply_to_status_id_str;
        if (typeof replyTo === 'string' && /^\d+$/.test(replyTo)) emit('reply_created', replyTo);
        return;
      }

      if (info.opName === 'AboutAccountQuery') {
        const observedAt = Date.now();
        let fallbackHandle = '';
        try {
          const vars = JSON.parse(info.url.searchParams.get('variables') || '{}');
          fallbackHandle = String(vars.screenName || '');
        } catch {
          // ignore
        }
        const about = parseAboutAccountPayload(payload, fallbackHandle);
        if (about) {
          applyInlinePlatformUpdate({
            accountId: about.accountId,
            handle: about.handle,
            platformLocation: about.accountBasedIn,
            locationAccurate: about.locationAccurate,
            observedAt,
          });
          emit('about_account', { ...about, observedAt, fromNative: true });
        }
        return;
      }

      if (info.opName === 'UserByScreenName' || info.opName === 'UserByRestId') {
        const observedAt = Date.now();
        const acc = parseUserProfilePayload(payload);
        if (acc) {
          if (acc.platformLocation) {
            applyInlinePlatformUpdate({
              accountId: acc.id,
              handle: acc.handle,
              platformLocation: acc.platformLocation,
              locationAccurate: acc.locationAccurate,
              observedAt,
            });
          }
          emit('account_profile', { ...acc, updatedAt: observedAt });
        }
      }
    } catch {
      // never disrupt host X network handling
    }
  }

  // Intercept window.fetch with genuine pre-render response transformation
  window.fetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!urlStr.includes('/graphql/')) return nativeFetch(input, init);
    const info = parseGraphqlOp(urlStr);
    if (!info) return nativeFetch(input, init);

    const method = init?.method || (input instanceof Request ? input.method : 'GET');
    const reqHeaders = extractHeaders(init?.headers || (input instanceof Request ? input.headers : undefined));
    const tNet0 = performance.now();
    const refresh = homeKind(info);
    const fetchPromise = nativeFetch(input, init);

    // Supported timeline response: transform synchronously before X parses/renders it
    if (info.source !== null) {
      return fetchPromise.then(async (res) => {
        const nativeMs = performance.now() - tNet0;
        recordOpMetadata(info, method, reqHeaders, res.status);
        if (res.status === 429) {
          handleNonTimelineGraphQL(info, res.status, (n) => res.headers.get(n), null);
          return res;
        }
        if (!res.ok) return res;
        if (refresh === 'initial') initializedHome.add(info.opName);

        // Wait briefly for initial extension L1 hydration on cold startup so first timeline batch pre-filters cleanly
        // (0ms delay on warm loads or when disabled; waits up to 2.5s only on cold SW + cleared storage mirror)
        if (!l1Hydrated) {
          await waitForInitialHydration(4000);
        }

        // Zero-overhead pass-through when filtering is explicitly disabled
        if (l1Hydrated && filterConfig && !filterConfig.filterEnabled) {
          if (diagnostics.enabled) {
            diagnostics.recordTransform(0, 0, 0, nativeMs);
            diagnostics.paginationBatches++;
            updateDiagnosticExposure();
          }
          try {
            const clone = res.clone();
            void clone
              .text()
              .then((rawText) => {
                scheduleAsyncTimelineIngest(info.source!, info.opName, null, rawText, null, false);
              })
              .catch(() => {});
          } catch {
            // ignore clone failures
          }
          return res;
        }

        try {
          const observedAt = Date.now();
          const rawText = await res.text();
          if (refresh === 'automatic' && freezeHome && filterConfig?.filterEnabled) {
            const payload = JSON.parse(rawText);
            if (filterAutomaticHome(payload, info, refresh)) {
              const headers = new Headers(res.headers);
              headers.delete('content-length');
              headers.delete('content-encoding');
              return new Response(JSON.stringify(payload), { status: res.status, statusText: res.statusText, headers });
            }
          }
          const outcome = runPreRenderTransform(null, rawText, info.source!, info.opName, nativeMs);
          scheduleAsyncTimelineIngest(info.source!, info.opName, outcome.payload, null, outcome.result, outcome.fallbackNeeded, observedAt);

          if (!outcome.modified && outcome.text === rawText) {
            return new Response(rawText, {
              status: res.status,
              statusText: res.statusText,
              headers: res.headers,
            });
          }

          const outHeaders = new Headers(res.headers);
          outHeaders.delete('content-length');
          outHeaders.delete('content-encoding');
          return new Response(outcome.text ?? rawText, {
            status: res.status,
            statusText: res.statusText,
            headers: outHeaders,
          });
        } catch {
          // Malformed JSON or unexpected payload: preserve untouched response and trigger fallback
          emit('timeline_fallback', { source: info.source, opName: info.opName });
          return res;
        }
      });
    }

    // Non-timeline GraphQL (AboutAccountQuery, UserByScreenName, CreateTweet, etc.)
    // Native X AboutAccountQuery passes through untouched and preempts background lookups.
    const isNativeAbout = info.opName === 'AboutAccountQuery';
    const nativeReqId = isNativeAbout ? `nat_${++nativeReqSeq}` : '';
    let nativeStatus = 0;
    let nativeRetryAt = 0;
    if (isNativeAbout) {
      if (diagnostics.enabled) {
        diagnostics.nativeAboutCalls++;
        updateDiagnosticExposure();
      }
      emit('native_about_started', { opName: info.opName, requestId: nativeReqId });
    }
    void fetchPromise
      .then(async (res) => {
        nativeStatus = res.status;
        recordOpMetadata(info, method, reqHeaders, res.status);
        if (isNativeAbout && !res.ok && diagnostics.enabled) {
          diagnostics.nativeAboutErrors++;
          updateDiagnosticExposure();
        }
        if (res.status === 429) {
          nativeRetryAt = parseRetryAt((n) => res.headers.get(n), 10 * 60_000);
          handleNonTimelineGraphQL(info, res.status, (n) => res.headers.get(n), null);
          return;
        }
        const payload = res.ok && needsGraphQLBody(urlStr) ? await res.clone().json() : null;
        handleNonTimelineGraphQL(info, res.status, (n) => res.headers.get(n), payload);
      })
      .catch(() => {
        if (isNativeAbout && diagnostics.enabled) {
          diagnostics.nativeAboutErrors++;
          updateDiagnosticExposure();
        }
      })
      .finally(() => {
        if (isNativeAbout) {
          emit('native_about_finished', {
            opName: info.opName,
            requestId: nativeReqId,
            status: nativeStatus,
            retryAt: nativeRetryAt,
          });
        }
      });

    return fetchPromise;
  };

  // Intercept XMLHttpRequest using lazy getters so X's listeners always read filtered responses
  const xhrProto = XMLHttpRequest.prototype;
  const origOpen = xhrProto.open;
  const origSend = xhrProto.send;
  const origSetHeader = xhrProto.setRequestHeader;
  const descResponseText = Object.getOwnPropertyDescriptor(xhrProto, 'responseText');
  const descResponse = Object.getOwnPropertyDescriptor(xhrProto, 'response');
  const descStatus = Object.getOwnPropertyDescriptor(xhrProto, 'status');
  const descReadyState = Object.getOwnPropertyDescriptor(xhrProto, 'readyState');

  interface XhrMeta {
    method: string;
    url: string;
    headers: Record<string, string>;
    info: ReturnType<typeof parseGraphqlOp>;
    startedAt: number;
    refresh?: HomeRequestKind;
    transformed?: { text: string | null; json: any; finalized: boolean };
  }
  const xhrMeta = new WeakMap<XMLHttpRequest, XhrMeta>();

  function getNativeReadyState(xhr: XMLHttpRequest): number {
    return descReadyState?.get ? descReadyState.get.call(xhr) : xhr.readyState;
  }

  function getNativeStatus(xhr: XMLHttpRequest): number {
    return descStatus?.get ? descStatus.get.call(xhr) : xhr.status;
  }

  function ensureXhrTransformed(xhr: XMLHttpRequest, meta: XhrMeta): NonNullable<XhrMeta['transformed']> {
    if (meta.transformed) return meta.transformed;

    const rType = xhr.responseType;
    const status = getNativeStatus(xhr);
    const nativeMs = performance.now() - meta.startedAt;
    if (meta.info) recordOpMetadata(meta.info, meta.method, meta.headers, status);

    if (status < 200 || status >= 300 || !meta.info?.source) {
      const rawText = rType === '' || rType === 'text' ? descResponseText?.get?.call(xhr) ?? null : null;
      const rawVal = descResponse?.get?.call(xhr);
      meta.transformed = { text: rawText, json: rawVal, finalized: true };
      return meta.transformed;
    }

    if (rType === 'json') {
      const observedAt = Date.now();
      const rawJson = descResponse?.get?.call(xhr);
      try {
        if (meta.refresh === 'initial') initializedHome.add(meta.info.opName);
        if (meta.refresh === 'automatic' && freezeHome && filterConfig?.filterEnabled) {
          const payload = structuredClone(rawJson);
          if (filterAutomaticHome(payload, meta.info, meta.refresh)) {
            meta.transformed = { text: null, json: payload, finalized: true };
            return meta.transformed;
          }
        }
        // Clone top-level structure safely inside transformTimelinePayload when modifying
        const outcome = runPreRenderTransform(rawJson, null, meta.info.source, meta.info.opName, nativeMs);
        scheduleAsyncTimelineIngest(meta.info.source, meta.info.opName, outcome.payload, null, outcome.result, outcome.fallbackNeeded, observedAt);
        meta.transformed = { text: null, json: outcome.payload, finalized: true };
        return meta.transformed;
      } catch {
        meta.transformed = { text: null, json: rawJson, finalized: true };
        return meta.transformed;
      }
    }

    if (rType === '' || rType === 'text') {
      const observedAt = Date.now();
      const rawText = descResponseText?.get?.call(xhr) ?? '';
      try {
        if (meta.refresh === 'initial') initializedHome.add(meta.info.opName);
        if (meta.refresh === 'automatic' && freezeHome && filterConfig?.filterEnabled) {
          const payload = JSON.parse(rawText);
          if (filterAutomaticHome(payload, meta.info, meta.refresh)) {
            const text = JSON.stringify(payload);
            meta.transformed = { text, json: text, finalized: true };
            return meta.transformed;
          }
        }
        const outcome = runPreRenderTransform(null, rawText, meta.info.source, meta.info.opName, nativeMs);
        scheduleAsyncTimelineIngest(
          meta.info.source,
          meta.info.opName,
          outcome.payload,
          outcome.payload ? null : rawText,
          outcome.result,
          outcome.fallbackNeeded,
          observedAt,
        );
        const finalText = outcome.text ?? rawText;
        meta.transformed = { text: finalText, json: finalText, finalized: true };
        return meta.transformed;
      } catch {
        emit('timeline_fallback', { source: meta.info.source, opName: meta.info.opName });
        meta.transformed = { text: rawText, json: rawText, finalized: true };
        return meta.transformed;
      }
    }

    meta.transformed = { text: null, json: descResponse?.get?.call(xhr), finalized: true };
    return meta.transformed;
  }

  xhrProto.open = function (method: string, url: string | URL, ...rest: any[]) {
    const urlStr = String(url);
    const info = urlStr.includes('/graphql/') ? parseGraphqlOp(urlStr) : null;
    const meta: XhrMeta = {
      method: method || 'GET',
      url: urlStr,
      headers: {},
      info,
      startedAt: 0,
    };
    xhrMeta.set(this, meta);

    if (info?.source && descResponseText?.get && descResponse?.get) {
      const self = this;
      Object.defineProperty(this, 'responseText', {
        configurable: true,
        get() {
          if (getNativeReadyState(self) < 4) return descResponseText.get!.call(self);
          const res = ensureXhrTransformed(self, meta);
          return res.text ?? descResponseText.get!.call(self);
        },
      });
      Object.defineProperty(this, 'response', {
        configurable: true,
        get() {
          if (getNativeReadyState(self) < 4) return descResponse.get!.call(self);
          const res = ensureXhrTransformed(self, meta);
          return res.json !== undefined ? res.json : descResponse.get!.call(self);
        },
      });
    }

    return origOpen.apply(this, [method, url, ...rest] as any);
  };

  xhrProto.setRequestHeader = function (name: string, value: string) {
    const meta = xhrMeta.get(this);
    if (meta) {
      meta.headers[name.toLowerCase()] = value;
      if (name.toLowerCase() === 'authorization') latestAuthBearer = value;
    }
    return origSetHeader.call(this, name, value);
  };

  xhrProto.send = function (body?: Document | XMLHttpRequestBodyInit | null) {
    const meta = xhrMeta.get(this);
    if (meta) {
      meta.startedAt = performance.now();
      if (meta.info) {
        const info = meta.info;
        meta.refresh = homeKind(info);
        const isNativeAbout = !info.source && info.opName === 'AboutAccountQuery';
        const nativeReqId = isNativeAbout ? `nat_${++nativeReqSeq}` : '';
        let nativeStatus = 0;
        let nativeRetryAt = 0;
        if (isNativeAbout) {
          if (diagnostics.enabled) {
            diagnostics.nativeAboutCalls++;
            updateDiagnosticExposure();
          }
          emit('native_about_started', { opName: info.opName, requestId: nativeReqId });
        }
        this.addEventListener(
          'load',
          () => {
            try {
              const status = getNativeStatus(this);
              nativeStatus = status;
              recordOpMetadata(info, meta.method, meta.headers, status);
              if (info.source) {
                // Ensure async ingest triggers even if page only listened without reading getter yet
                if (!meta.transformed && status >= 200 && status < 300) {
                  ensureXhrTransformed(this, meta);
                }
                return;
              }
              if (isNativeAbout && status >= 400 && diagnostics.enabled) {
                diagnostics.nativeAboutErrors++;
                updateDiagnosticExposure();
              }
              if (status === 429) {
                nativeRetryAt = parseRetryAt((n) => this.getResponseHeader(n), 10 * 60_000);
                handleNonTimelineGraphQL(info, status, (n) => this.getResponseHeader(n), null);
                return;
              }
              const data =
                status >= 200 && status < 300 && needsGraphQLBody(meta.url)
                  ? this.responseType === 'json'
                    ? descResponse?.get?.call(this)
                    : descResponseText?.get?.call(this)
                    ? JSON.parse(descResponseText.get.call(this))
                    : null
                  : null;
              handleNonTimelineGraphQL(info, status, (n) => this.getResponseHeader(n), data);
            } catch {
              // ignore
            }
          },
          { once: true },
        );
        if (isNativeAbout) {
          this.addEventListener(
            'loadend',
            () => {
              emit('native_about_finished', {
                opName: info.opName,
                requestId: nativeReqId,
                status: nativeStatus,
                retryAt: nativeRetryAt,
              });
            },
            { once: true },
          );
        }
      }
    }
    return origSend.call(this, body as any);
  };

  function buildFeaturesForOp(opName: string): Record<string, boolean> {
    if (!opRegistry.has(opName)) scanWebpackOperations();
    readClientFeatureSwitches();
    const template = capturedTemplates.get(opName);
    if (template?.features) return template.features;
    const meta = opRegistry.get(opName);
    if (meta?.featureSwitches?.length) {
      const subset: Record<string, boolean> = {};
      for (const sw of meta.featureSwitches) {
        subset[sw] = latestClientFeatures[sw] ?? DEFAULT_FEATURES[sw] ?? false;
      }
      return subset;
    }
    return latestClientFeatures;
  }

  function resolveQueryId(opName: string): string {
    if (!opRegistry.has(opName)) scanWebpackOperations();
    return opRegistry.get(opName)?.queryId || FALLBACK_OPS[opName] || '';
  }

  async function executeGraphQLGet(
    opName: string,
    variables: Record<string, unknown>,
    fieldToggles?: Record<string, boolean>,
  ): Promise<{ ok: boolean; status: number; data?: any; retryAt?: number }> {
    const queryId = resolveQueryId(opName);
    if (!queryId) return { ok: false, status: 0 };

    const ct0 = getCookie('ct0');
    if (!ct0) return { ok: false, status: 401 };

    const path = `/i/api/graphql/${queryId}/${opName}`;
    const url = new URL(ORIGIN + path);
    url.searchParams.set('variables', JSON.stringify(variables));
    if (opName !== 'AboutAccountQuery' || opRegistry.get(opName)?.featureSwitches.length || capturedTemplates.get(opName)?.features) {
      url.searchParams.set('features', JSON.stringify(buildFeaturesForOp(opName)));
    }
    if (fieldToggles) url.searchParams.set('fieldToggles', JSON.stringify(fieldToggles));

    const template = capturedTemplates.get(opName);
    const headers: Record<string, string> = {
      authorization: template?.headers.authorization || latestAuthBearer,
      'x-csrf-token': ct0,
      'x-twitter-active-user': 'yes',
      'x-twitter-auth-type': 'OAuth2Session',
      'x-twitter-client-language': document.documentElement.lang || 'en',
      'content-type': 'application/json',
    };

    if (opName === 'AboutAccountQuery' && diagnostics.enabled) {
      diagnostics.extensionAboutCalls++;
      updateDiagnosticExposure();
    }

    const res = await nativeFetch(url.href, {
      method: 'GET',
      headers,
      credentials: 'include',
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 429) {
      const retryAt = parseRetryAt((n) => res.headers.get(n), 10 * 60_000);
      if (diagnostics.enabled) {
        diagnostics.rateLimitEvents++;
        if (opName === 'AboutAccountQuery') diagnostics.aboutRateLimitEvents++;
        else diagnostics.otherRateLimitEvents++;
        updateDiagnosticExposure();
      }
      if (opName !== 'AboutAccountQuery') {
        emit('rate_limit', { opName, retryAt });
      }
      return { ok: false, status: 429, retryAt };
    }

    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json();
    return { ok: true, status: res.status, data };
  }

  // Command & L1 cache listener from ISOLATED content script
  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.origin !== ORIGIN) return;
    const msg = event.data;
    if (!msg || msg.channel !== CHANNEL || msg.from !== 'extension') return;

    if (msg.type === 'l1_hydrate') {
      const { tuples, config, diagnosticsEnabled, l0Pairs, swEpoch, l0Revision, ruleSig } = msg.payload as {
        tuples?: CompactL1Tuple[];
        config?: PreRenderFilterConfig;
        diagnosticsEnabled?: boolean;
        l0Pairs?: Array<[string, string]>;
        swEpoch?: string;
        l0Revision?: number;
        ruleSig?: string;
      };
      if (Array.isArray(tuples)) l1Cache.hydrate(decodeL1Tuples(tuples));
      if (config) {
        const nextSig = countryRuleSignature(config.country);
        filterConfig = config;
        lastRuleSig = nextSig;
        l1Cache.setProtectedCountry(config.country);
        warmCountryRules(config.country);
        const sameEpoch = Boolean(swEpoch && activeSwEpoch && swEpoch === activeSwEpoch);
        const staleRev = sameEpoch && typeof l0Revision === 'number' && l0Revision < lastL0Revision;
        const ruleMismatch = Boolean(ruleSig && ruleSig !== nextSig);
        if (Array.isArray(l0Pairs) && !staleRev && !ruleMismatch) {
          l0Cache.hydratePairs(l0Pairs, config.country, true);
          if (swEpoch) activeSwEpoch = swEpoch;
          if (typeof l0Revision === 'number') lastL0Revision = Math.max(sameEpoch ? lastL0Revision : -1, l0Revision);
        }
        l0Cache.recompute(config.country, l1Cache);
      }
      l1Hydrated = true;
      resolveL1Ready();
      diagnostics.setEnabled(Boolean(diagnosticsEnabled));
      updateDiagnosticExposure();
      emitStrictBufferStatus();
      return;
    }

    if (msg.type === 'l1_delta') {
      const { tuples } = msg.payload as { tuples?: CompactL1Tuple[] };
      if (Array.isArray(tuples) && tuples.length) {
        const decoded = decodeL1Tuples(tuples);
        for (const entry of decoded) {
          const accepted = l1Cache.set(entry);
          if (filterConfig?.country) {
            l0Cache.updateFromEntry(accepted, filterConfig.country);
          }
        }
        updateDiagnosticExposure();
        emitStrictBufferStatus();
      }
      return;
    }

    if (msg.type === 'l0_sync') {
      const { l0Pairs, swEpoch, l0Revision, ruleSig } = (msg.payload || {}) as {
        l0Pairs?: Array<[string, string]>;
        swEpoch?: string;
        l0Revision?: number;
        ruleSig?: string;
      };
      if (Array.isArray(l0Pairs) && filterConfig?.country) {
        const currentSig = lastRuleSig || countryRuleSignature(filterConfig.country);
        if (ruleSig && ruleSig !== currentSig) return;
        const sameEpoch = Boolean(swEpoch && activeSwEpoch && swEpoch === activeSwEpoch);
        if (sameEpoch && typeof l0Revision === 'number' && l0Revision <= lastL0Revision) return;
        if (swEpoch && swEpoch !== activeSwEpoch) {
          activeSwEpoch = swEpoch;
          lastL0Revision = -1;
        }
        if (typeof l0Revision === 'number') lastL0Revision = l0Revision;
        l0Cache.hydratePairs(l0Pairs, filterConfig.country, true);
        l0Cache.recompute(filterConfig.country, l1Cache);
        emitStrictBufferStatus();
      }
      return;
    }

    if (msg.type === 'update_config') {
      const { config, diagnosticsEnabled, freezeHome: nextFreeze } = msg.payload as {
        freezeHome?: boolean;
        config: PreRenderFilterConfig;
        diagnosticsEnabled?: boolean;
      };
      freezeHome = nextFreeze === true;
      filterConfig = config;
      lastRuleSig = countryRuleSignature(config.country);
      l1Cache.setProtectedCountry(config.country);
      warmCountryRules(config.country);
      l0Cache.recompute(config.country, l1Cache);
      if ((config.country.filteringMode ?? 'smooth') !== 'strict') {
        strictBuffer.clear();
        pausedStrictCursor = null;
      } else {
        emitStrictBufferStatus();
      }
      if (typeof diagnosticsEnabled === 'boolean') {
        diagnostics.setEnabled(diagnosticsEnabled);
      }
      updateDiagnosticExposure();
      return;
    }

    const reply = (payload: unknown) => {
      window.postMessage(
        { channel: CHANNEL, from: 'page', replyTo: msg.requestId, type: 'rpc_reply', payload },
        ORIGIN,
      );
    };

    try {
      if (msg.type === 'get_diagnostics') {
        reply({
          ok: true,
          snapshot: diagnostics.snapshot(),
          l1Size: l1Cache.size,
          l1Hydrated,
          strictBufferSize: strictBuffer.size,
          networkFilteredTotal,
        });
        return;
      }

      if (msg.type === 'fetch_timeline_source') {
        const { source, cursor, query, userId } = msg.payload as {
          source: FeedSource;
          cursor?: string;
          query?: string;
          userId?: string;
        };
        let res: { ok: boolean; status: number; data?: any; retryAt?: number } = { ok: false, status: 0 };
        if (source === 'for_you') {
          res = await executeGraphQLGet('HomeTimeline', {
            count: 24,
            cursor,
            includePromotedContent: false,
            latestControlAvailable: true,
            requestContext: cursor ? 'ptr' : 'launch',
          });
        } else if (source === 'following') {
          res = await executeGraphQLGet('HomeLatestTimeline', {
            count: 24,
            cursor,
            includePromotedContent: false,
            latestControlAvailable: true,
          });
        } else if ((source === 'interest_search' || source === 'topic_search') && query) {
          res = await executeGraphQLGet('SearchTimeline', {
            rawQuery: query,
            count: 20,
            cursor,
            querySource: 'typed_query',
            product: 'Top',
          });
        } else if (source === 'selected_account' && userId) {
          res = await executeGraphQLGet('UserTweets', {
            userId,
            count: 20,
            cursor,
            includePromotedContent: false,
            withQuickPromoteEligibilityTweetFields: false,
            withVoice: true,
            withV2Timeline: true,
          });
        }

        if (res.ok && res.data) {
          const parsed = parseTimelinePayload(res.data, source);
          reply({
            ok: true,
            posts: parsed.posts,
            accounts: parsed.accounts,
            bottomCursor: parsed.bottomCursor,
            terminated: parsed.terminated,
          });
        } else {
          reply({ ok: false, status: res.status, retryAt: res.retryAt });
        }
        return;
      }

      if (msg.type === 'fetch_user_by_screen_name') {
        const { screenName } = msg.payload as { screenName: string };
        const res = await executeGraphQLGet(
          'UserByScreenName',
          { screen_name: screenName, withSafetyModeUserFields: true },
          { withAuxiliaryUserLabels: false },
        );
        const observedAt = Date.now();
        const acc = res.ok && res.data ? parseUserProfilePayload(res.data) : null;
        if (acc?.platformLocation) {
          applyInlinePlatformUpdate({
            accountId: acc.id,
            handle: acc.handle,
            platformLocation: acc.platformLocation,
            locationAccurate: acc.locationAccurate,
            observedAt,
          });
        }
        reply({ ok: Boolean(acc), status: res.status, account: acc ? { ...acc, updatedAt: observedAt } : null });
        return;
      }

      if (msg.type === 'fetch_about_account') {
        const { screenName } = msg.payload as { screenName: string };
        if (!/^[a-zA-Z0-9_]{1,15}$/.test(screenName)) return reply({ ok: false, status: 400 });
        const tLookup0 = diagnostics.enabled ? performance.now() : 0;
        await discoverAboutOperation();
        const res = await executeGraphQLGet('AboutAccountQuery', { screenName });
        if (diagnostics.enabled) {
          diagnostics.recordLookup(performance.now() - tLookup0);
          updateDiagnosticExposure();
        }
        const rawUser =
          res.data?.data?.user_result_by_screen_name?.result ||
          res.data?.data?.user_result?.result ||
          res.data?.data?.user?.result;
        const unavailable = Boolean(
          res.ok &&
            (!rawUser || rawUser.__typename === 'UserUnavailable' || rawUser.__typename === 'UserTombstone'),
        );
        const observedAt = Date.now();
        const about = res.ok && res.data ? parseAboutAccountPayload(res.data, screenName) : null;
        if (about?.accountBasedIn) {
          applyInlinePlatformUpdate({
            accountId: about.accountId,
            handle: about.handle,
            platformLocation: about.accountBasedIn,
            locationAccurate: about.locationAccurate,
            observedAt,
          });
        }
        reply({ ok: Boolean(about), status: res.status, retryAt: res.retryAt, about, unavailable, observedAt });
        return;
      }
    } catch (err: any) {
      reply({ ok: false, error: err?.message || String(err) });
    }
  });
})();
