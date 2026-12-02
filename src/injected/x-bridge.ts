import {
  parseAboutAccountPayload,
  parseTimelinePayload,
  parseUserProfilePayload,
} from '../collector/graphql-parser';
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

  // Fallback baseline hashes (auto-overridden dynamically by live webpack & network discovery)
  const FALLBACK_OPS: Record<string, string> = {
    HomeTimeline: 'c-CzHF1LboFilMpsx4ZCrQ',
    HomeLatestTimeline: 'BKB7oi212Fi7kQtCBGE4zA',
    SearchTimeline: 'VhUd6vHVmLBcw0uX-6jMLA',
    UserTweets: 'q6xj5bs0hapm9309hexA_g',
    UserByScreenName: '1VOOyvKkiI3FMmkeDNxM9A',
    AboutAccountQuery: 'XRqGa7EeokUU5kppkh13EA',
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

  function needsGraphQLBody(urlStr: string): boolean {
    const path = urlStr.split('?')[0] ?? '';
    const name = path.slice(path.lastIndexOf('/') + 1);
    return name === 'AboutAccountQuery' || name === 'UserByScreenName' ||
      name === 'UserByRestId' || name === 'CreateTweet' || mapOpToSource(name, path) !== null;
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

  function handleGraphQLResponse(
    urlStr: string,
    method: string,
    reqHeaders: Record<string, string>,
    status: number,
    resHeadersGet: (name: string) => string | null,
    payload: any
  ): void {
    try {
      const url = new URL(urlStr, ORIGIN);
      const match = url.pathname.match(/^\/(?:i\/api\/)?graphql\/([^/]+)\/([^/]+)$/);
      if (!match) return;
      const [, queryId, opName] = match;
      if (!queryId || !opName) return;

      // Record live template & features from X's own requests
      let parsedFeatures: Record<string, boolean> | undefined;
      try {
        const fParam = url.searchParams.get('features');
        if (fParam) {
          parsedFeatures = JSON.parse(fParam);
          latestClientFeatures = { ...latestClientFeatures, ...parsedFeatures };
        }
      } catch {
        // ignore
      }

      if (status >= 200 && status < 300) {
        opRegistry.set(opName, {
          queryId,
          operationName: opName,
          featureSwitches: parsedFeatures ? Object.keys(parsedFeatures) : [],
        });
      }
      if (method.toUpperCase() === 'GET') {
        capturedTemplates.set(opName, {
          url: url.href,
          headers: reqHeaders,
          features: parsedFeatures,
        });
      }

      if (status === 429) {
        const resetSec = Number(resHeadersGet('x-rate-limit-reset')) || 0;
        const retryAfter = Number(resHeadersGet('retry-after')) || 0;
        const retryAt = Math.max(
          resetSec > 0 ? resetSec * 1000 : 0,
          retryAfter > 0 ? Date.now() + retryAfter * 1000 : 0,
          Date.now() + 10 * 60_000
        );
        emit('rate_limit', { opName, retryAt });
        return;
      }

      if (status < 200 || status >= 300 || !payload) return;

      if (opName === 'CreateTweet') {
        const replyTo = payload?.data?.create_tweet?.tweet_results?.result?.legacy?.in_reply_to_status_id_str;
        if (typeof replyTo === 'string' && /^\d+$/.test(replyTo)) emit('reply_created', replyTo);
        return;
      }

      if (opName === 'AboutAccountQuery') {
        let fallbackHandle = '';
        try {
          const vars = JSON.parse(url.searchParams.get('variables') || '{}');
          fallbackHandle = String(vars.screenName || '');
        } catch {
          // ignore
        }
        const about = parseAboutAccountPayload(payload, fallbackHandle);
        if (about) emit('about_account', about);
        return;
      }

      if (opName === 'UserByScreenName' || opName === 'UserByRestId') {
        const acc = parseUserProfilePayload(payload);
        if (acc) emit('account_profile', acc);
        return;
      }

      const source = mapOpToSource(opName, url.pathname);
      if (source) {
        const parsed = parseTimelinePayload(payload, source);
        if (parsed.posts.length || parsed.accounts.length || parsed.bottomCursor) {
          emit('timeline_captured', {
            source,
            opName,
            posts: parsed.posts,
            accounts: parsed.accounts,
            bottomCursor: parsed.bottomCursor,
            topCursor: parsed.topCursor,
          });
        }
      }
    } catch {
      // never disrupt host X network handling
    }
  }

  // Intercept window.fetch
  window.fetch = function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!urlStr.includes('/graphql/')) return nativeFetch(input, init);
    const method = init?.method || (input instanceof Request ? input.method : 'GET');
    const reqHeaders = extractHeaders(init?.headers || (input instanceof Request ? input.headers : undefined));
    const promise = nativeFetch(input, init);
    void promise.then(async (res) => {
      const payload = res.ok && needsGraphQLBody(urlStr) ? await res.clone().json() : null;
      handleGraphQLResponse(urlStr, method, reqHeaders, res.status, (name) => res.headers.get(name), payload);
    }).catch(() => {});
    return promise;
  };

  // Intercept XMLHttpRequest
  const xhrProto = XMLHttpRequest.prototype;
  const origOpen = xhrProto.open;
  const origSend = xhrProto.send;
  const origSetHeader = xhrProto.setRequestHeader;
  const xhrMeta = new WeakMap<XMLHttpRequest, { method: string; url: string; headers: Record<string, string> }>();

  xhrProto.open = function (method: string, url: string | URL, ...rest: any[]) {
    xhrMeta.set(this, { method: method || 'GET', url: String(url), headers: {} });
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
    if (meta && meta.url.includes('/graphql/')) {
      this.addEventListener(
        'load',
        () => {
          try {
            const data = this.status >= 200 && this.status < 300 && needsGraphQLBody(meta.url)
              ? this.responseType === 'json' ? this.response : this.responseText ? JSON.parse(this.responseText) : null
              : null;
            handleGraphQLResponse(
              meta.url,
              meta.method,
              meta.headers,
              this.status,
              (n) => this.getResponseHeader(n),
              data
            );
          } catch {
            // ignore
          }
        },
        { once: true }
      );
    }
    return origSend.call(this, body as any);
  };

  // Compute compact features object matching operation metadata when available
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
    fieldToggles?: Record<string, boolean>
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

    const res = await nativeFetch(url.href, {
      method: 'GET',
      headers,
      credentials: 'include',
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 429) {
      const resetSec = Number(res.headers.get('x-rate-limit-reset')) || 0;
      const retryAt = resetSec > 0 ? resetSec * 1000 : Date.now() + 12 * 60_000;
      emit('rate_limit', { opName, retryAt });
      return { ok: false, status: 429, retryAt };
    }

    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json();
    return { ok: true, status: res.status, data };
  }

  // Command listener from ISOLATED content script
  window.addEventListener('message', async (event) => {
    if (event.source !== window || event.origin !== ORIGIN) return;
    const msg = event.data;
    if (!msg || msg.channel !== CHANNEL || msg.from !== 'extension') return;

    const reply = (payload: unknown) => {
      window.postMessage(
        { channel: CHANNEL, from: 'page', replyTo: msg.requestId, type: 'rpc_reply', payload },
        ORIGIN
      );
    };

    try {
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
          { withAuxiliaryUserLabels: false }
        );
        const acc = res.ok && res.data ? parseUserProfilePayload(res.data) : null;
        reply({ ok: Boolean(acc), status: res.status, account: acc });
        return;
      }

      if (msg.type === 'fetch_about_account') {
        const { screenName } = msg.payload as { screenName: string };
        if (!/^[a-zA-Z0-9_]{1,15}$/.test(screenName)) return reply({ ok: false, status: 400 });
        await discoverAboutOperation();
        const res = await executeGraphQLGet('AboutAccountQuery', { screenName });
        const about = res.ok && res.data ? parseAboutAccountPayload(res.data, screenName) : null;
        reply({ ok: Boolean(about), status: res.status, retryAt: res.retryAt, about });
        return;
      }

    } catch (err: any) {
      reply({ ok: false, error: err?.message || String(err) });
    }
  });

})();
