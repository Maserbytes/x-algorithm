import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type BrowserContext, type Page } from 'playwright';

function resolveChromiumExecutable(): string {
  if (process.env.PW_CHROMIUM_PATH && fs.existsSync(process.env.PW_CHROMIUM_PATH)) {
    return process.env.PW_CHROMIUM_PATH;
  }
  const pwDefault = chromium.executablePath();
  if (pwDefault && fs.existsSync(pwDefault)) {
    return pwDefault;
  }
  const msPwDir = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  if (fs.existsSync(msPwDir)) {
    const candidates = fs
      .readdirSync(msPwDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith('chromium-'))
      .map((d) => path.join(msPwDir, d.name, 'chrome-win64', 'chrome.exe'))
      .filter((p) => fs.existsSync(p))
      .sort()
      .reverse();
    if (candidates[0]) return candidates[0];
  }
  return pwDefault;
}

export const CHROMIUM_EXEC = resolveChromiumExecutable();

export interface FixtureTweetSpec {
  id: string;
  authorId: string;
  handle: string;
  name?: string;
  text: string;
  country?: string | null;
  locationAccurate?: boolean;
  isPromoted?: boolean;
  isFollowing?: boolean;
  isMutual?: boolean;
  repostedBy?: { id: string; handle: string; country?: string | null };
  quoted?: { id: string; authorId: string; handle: string; text: string; country?: string | null };
  hasMedia?: 'photo' | 'video';
  moduleGroupId?: string;
}

export interface TimelinePageBatch {
  cursor: string | null;
  nextCursor: string | null;
  terminated?: boolean;
  tweets: FixtureTweetSpec[];
  unsupported?: boolean;
  malformed?: boolean;
}

export function buildGraphqlEntry(spec: FixtureTweetSpec): any {
  const tweetNode: any = {
    rest_id: spec.id,
    core: {
      user_results: {
        result: {
          rest_id: spec.authorId,
          is_blue_verified: true,
          core: { screen_name: spec.handle, name: spec.name || spec.handle },
          relationship_perspectives: {
            following: spec.isFollowing ?? false,
            followed_by: spec.isMutual ?? false,
          },
          legacy: {
            screen_name: spec.handle,
            name: spec.name || spec.handle,
            followers_count: 1500,
            friends_count: 200,
          },
        },
      },
    },
    views: { count: '4200' },
    legacy: {
      id_str: spec.id,
      created_at: 'Wed Dec 02 10:00:00 +0000 2026',
      full_text: spec.text,
      lang: 'en',
      favorite_count: 120,
      retweet_count: 15,
      reply_count: 4,
      bookmark_count: 9,
      quote_count: 2,
      ...(spec.hasMedia === 'photo'
        ? {
            extended_entities: {
              media: [
                {
                  id_str: `m_${spec.id}`,
                  type: 'photo',
                  media_url_https: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
                },
              ],
            },
          }
        : {}),
      ...(spec.hasMedia === 'video'
        ? {
            extended_entities: {
              media: [
                {
                  id_str: `v_${spec.id}`,
                  type: 'video',
                  media_url_https: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
                  video_info: {
                    duration_millis: 8000,
                    variants: [{ bitrate: 832000, content_type: 'video/mp4', url: 'https://video.twimg.com/mock.mp4' }],
                  },
                },
              ],
            },
          }
        : {}),
    },
  };

  if (spec.quoted) {
    tweetNode.legacy.is_quote_status = true;
    tweetNode.quoted_status_result = {
      result: {
        rest_id: spec.quoted.id,
        core: {
          user_results: {
            result: {
              rest_id: spec.quoted.authorId,
              core: { screen_name: spec.quoted.handle, name: spec.quoted.handle },
              legacy: { screen_name: spec.quoted.handle },
            },
          },
        },
        legacy: {
          id_str: spec.quoted.id,
          created_at: 'Wed Dec 02 09:00:00 +0000 2026',
          full_text: spec.quoted.text,
          lang: 'en',
        },
      },
    };
  }

  let wrappedTweet = tweetNode;
  if (spec.repostedBy) {
    wrappedTweet = {
      rest_id: `${spec.id}99`,
      core: {
        user_results: {
          result: {
            rest_id: spec.repostedBy.id,
            core: { screen_name: spec.repostedBy.handle, name: spec.repostedBy.handle },
            legacy: { screen_name: spec.repostedBy.handle },
          },
        },
      },
      legacy: {
        id_str: `${spec.id}99`,
        created_at: 'Wed Dec 02 10:05:00 +0000 2026',
        full_text: `RT @${spec.handle}: ${spec.text}`,
        lang: 'en',
        retweeted_status_result: { result: tweetNode },
      },
    };
  }

  return {
    entryId: `tweet-${wrappedTweet.rest_id}`,
    sortIndex: wrappedTweet.rest_id,
    content: {
      entryType: 'TimelineTimelineItem',
      itemContent: {
        itemType: 'TimelineTweet',
        ...(spec.isPromoted ? { promotedMetadata: { impressionId: `ad_${spec.id}` } } : {}),
        tweet_results: { result: wrappedTweet },
      },
    },
  };
}

export function buildTimelinePayload(batch: TimelinePageBatch, opName = 'HomeTimeline'): any {
  if (batch.malformed) return '{invalid-json';
  if (batch.unsupported) {
    return {
      data: {
        custom_feed_v99: {
          items: batch.tweets.map((t) => ({ id: t.id, handle: t.handle, body: t.text })),
        },
      },
    };
  }

  const entries: any[] = [];
  const moduleGroups = new Map<string, FixtureTweetSpec[]>();

  for (const t of batch.tweets) {
    if (t.moduleGroupId) {
      const grp = moduleGroups.get(t.moduleGroupId) ?? [];
      grp.push(t);
      moduleGroups.set(t.moduleGroupId, grp);
      if (grp.length === 1) {
        entries.push({ __modulePlaceholder: t.moduleGroupId });
      }
    } else {
      entries.push(buildGraphqlEntry(t));
    }
  }

  const resolvedEntries = entries.map((entry) => {
    if (!entry.__modulePlaceholder) return entry;
    const modId = entry.__modulePlaceholder as string;
    const group = moduleGroups.get(modId) ?? [];
    return {
      entryId: `home-conversation-${modId}`,
      content: {
        entryType: 'TimelineTimelineModule',
        displayType: 'VerticalConversation',
        items: group.map((t) => {
          const single = buildGraphqlEntry(t);
          return {
            entryId: single.entryId,
            item: { itemContent: single.content.itemContent },
          };
        }),
      },
    };
  });

  if (batch.cursor) {
    resolvedEntries.unshift({
      entryId: `cursor-top-${batch.cursor}`,
      content: { entryType: 'TimelineTimelineCursor', cursorType: 'Top', value: `top_${batch.cursor}` },
    });
  }
  if (batch.nextCursor) {
    resolvedEntries.push({
      entryId: `cursor-bottom-${batch.nextCursor}`,
      content: { entryType: 'TimelineTimelineCursor', cursorType: 'Bottom', value: batch.nextCursor },
    });
  }

  const instructions: any[] = [{ type: 'TimelineAddEntries', entries: resolvedEntries }];
  if (batch.terminated) {
    instructions.push({ type: 'TimelineTerminateTimeline', direction: 'Bottom' });
  }

  const rootKey = opName === 'HomeLatestTimeline' ? 'home_latest_urt' : 'home_timeline_urt';
  return {
    data: {
      home: {
        [rootKey]: {
          instructions,
        },
      },
    },
  };
}

/**
 * Generates an X-like virtualized timeline HTML page.
 * Simulates X's DOM structure ([data-testid="primaryColumn"], cellInnerDiv, article[data-testid="tweet"],
 * DOM element recycling, infinite scroll sentinel triggering pagination, and optional XHR/fetch transport).
 */
export function buildMockXHtml(options: {
  transport?: 'fetch' | 'xhr';
  recycleDom?: boolean;
  pageDelayMs?: number;
  engagementTicks?: boolean;
} = {}): string {
  const transport = options.transport ?? 'fetch';
  const recycleDom = options.recycleDom ?? true;
  const pageDelayMs = options.pageDelayMs ?? 15;
  const engagementTicks = options.engagementTicks ?? false;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Home / X</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #000; color: #e7e9ea; }
  main { display: flex; justify-content: center; }
  [data-testid="primaryColumn"] { width: 600px; border-inline: 1px solid #2f3336; min-height: 100vh; }
  [role="tablist"] { display: flex; border-bottom: 1px solid #2f3336; position: sticky; top: 0; background: #000; z-index: 10; padding: 8px; gap: 16px; }
  [role="tab"] { cursor: pointer; padding: 8px 12px; color: #71767b; }
  [role="tab"][aria-selected="true"] { color: #e7e9ea; font-weight: 700; border-bottom: 2px solid #1d9bf0; }
  [data-testid="cellInnerDiv"] { border-bottom: 1px solid #2f3336; }
  article[data-testid="tweet"] { padding: 14px 16px; min-height: 180px; box-sizing: border-box; }
  .tweet-media { margin-top: 8px; height: 140px; background: #16181c; border-radius: 12px; }
  #sentinel { height: 40px; display: flex; align-items: center; justify-content: center; color: #71767b; }
  #stats-bar { position: fixed; bottom: 8px; right: 8px; background: #16181c; padding: 6px 10px; font-size: 11px; border-radius: 6px; opacity: 0.85; }
</style>
</head>
<body>
<main>
  <div data-testid="primaryColumn">
    <div>
      <div role="tablist">
        <a role="tab" id="tab-foryou" aria-selected="true">For you</a>
        <a role="tab" id="tab-following" aria-selected="false">Following</a>
      </div>
    </div>
    <div id="timeline-list" aria-label="Timeline: Your Home Timeline"></div>
    <div id="sentinel" role="progressbar">Loading...</div>
  </div>
</main>
<div id="stats-bar">ready</div>
<script>
(function() {
  const TRANSPORT = ${JSON.stringify(transport)};
  const RECYCLE = ${JSON.stringify(recycleDom)};
  const PAGE_DELAY = ${pageDelayMs};
  const ENGAGEMENT_TICKS = ${engagementTicks};

  window.__xMockStats = {
    timelineRequests: 0,
    timelineLatencies: [],
    renderedIds: [],
    visibleIdsAtFirstPaint: null,
    firstPaintMs: null,
    loadingLoops: 0,
    lastCursor: null,
    terminated: false,
    recycledReuses: 0,
  };

  let activeTab = 'for_you';
  let cursor = null;
  let loading = false;
  let terminated = false;
  let renderedNodes = [];
  const recycledPool = [];
  const startTime = performance.now();

  function requestTimeline(opName, cur) {
    window.__xMockStats.timelineRequests++;
    const vars = encodeURIComponent(JSON.stringify({ count: 20, cursor: cur }));
    const url = '/i/api/graphql/mockQueryId/' + opName + '?variables=' + vars;
    const t0 = performance.now();
    if (TRANSPORT === 'xhr') {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', url, true);
        xhr.setRequestHeader('authorization', 'Bearer mock');
        xhr.onreadystatechange = function() {
          if (xhr.readyState === 4) {
            window.__xMockStats.timelineLatencies.push(performance.now() - t0);
            if (xhr.status >= 200 && xhr.status < 300) {
              try { resolve(JSON.parse(xhr.responseText)); } catch (e) { reject(e); }
            } else reject(new Error('HTTP ' + xhr.status));
          }
        };
        xhr.send();
      });
    }
    return fetch(url, { headers: { authorization: 'Bearer mock' } }).then(async (res) => {
      window.__xMockStats.timelineLatencies.push(performance.now() - t0);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  }

  function extractFromInstructions(payload) {
    const home = payload?.data?.home;
    const urt = home?.home_timeline_urt || home?.home_latest_urt;
    if (!urt || !Array.isArray(urt.instructions)) {
      // Fallback for unsupported shape
      const custom = payload?.data?.custom_feed_v99?.items;
      if (Array.isArray(custom)) {
        return {
          items: custom.map((c) => ({
            id: c.id, handle: c.handle, name: c.handle, text: c.body, isPromoted: false, hasMedia: false, quoted: null, repostBy: null,
          })),
          bottomCursor: null,
          terminated: true,
        };
      }
      return { items: [], bottomCursor: null, terminated: true };
    }
    const items = [];
    let bottomCursor = null;
    let isTerminated = false;

    function pushTweetItem(itemContent) {
      const raw = itemContent?.tweet_results?.result;
      if (!raw) return;
      const node = raw.tweet || raw;
      const primaryUser = node.core?.user_results?.result;
      const primaryHandle = primaryUser?.core?.screen_name || primaryUser?.legacy?.screen_name || 'unknown';
      const repost = node.legacy?.retweeted_status_result?.result;
      const target = repost ? (repost.tweet || repost) : node;
      const targetUser = repost ? target.core?.user_results?.result : primaryUser;
      const handle = targetUser?.core?.screen_name || targetUser?.legacy?.screen_name || primaryHandle;
      const quotedRaw = target.quoted_status_result?.result;
      const quotedUser = quotedRaw?.core?.user_results?.result;
      const quotedHandle = quotedUser?.core?.screen_name || quotedUser?.legacy?.screen_name || null;
      items.push({
        id: String(node.rest_id || target.rest_id),
        handle: String(handle),
        name: String(targetUser?.core?.name || handle),
        text: String(target.legacy?.full_text || ''),
        isPromoted: Boolean(itemContent.promotedMetadata),
        hasMedia: Boolean(target.legacy?.extended_entities?.media?.length),
        repostBy: repost ? String(primaryHandle) : null,
        quoted: quotedRaw && quotedHandle ? {
          id: String(quotedRaw.rest_id),
          handle: String(quotedHandle),
          text: String(quotedRaw.legacy?.full_text || ''),
        } : null,
      });
    }

    for (const instr of urt.instructions) {
      if (instr.type === 'TimelineTerminateTimeline' && instr.direction === 'Bottom') isTerminated = true;
      if (instr.type === 'TimelineAddEntries' && Array.isArray(instr.entries)) {
        for (const entry of instr.entries) {
          const c = entry.content;
          if (!c) continue;
          if (c.cursorType === 'Bottom') { bottomCursor = c.value; continue; }
          if (c.cursorType === 'Top') continue;
          if (c.itemContent) pushTweetItem(c.itemContent);
          if (Array.isArray(c.items)) {
            for (const sub of c.items) {
              if (sub?.item?.itemContent) pushTweetItem(sub.item.itemContent);
            }
          }
        }
      }
    }
    return { items, bottomCursor, terminated: isTerminated };
  }

  function renderArticleNode(item) {
    let cell = RECYCLE && recycledPool.length ? recycledPool.pop() : null;
    if (cell) {
      window.__xMockStats.recycledReuses++;
    } else {
      cell = document.createElement('div');
      cell.dataset.testid = 'cellInnerDiv';
      cell.innerHTML = '<article data-testid="tweet"></article>';
    }
    const article = cell.firstElementChild;
    article.setAttribute('data-fixture-id', item.id);
    article.setAttribute('data-fixture-handle', item.handle.toLowerCase());
    const socialHtml = item.repostBy
      ? '<div data-testid="socialContext"><a href="/' + item.repostBy + '">' + item.repostBy + ' reposted</a></div>'
      : '';
    const quoteHtml = item.quoted
      ? '<div role="link"><a href="/' + item.quoted.handle + '">@' + item.quoted.handle + '</a><a href="/' + item.quoted.handle + '/status/' + item.quoted.id + '"><time datetime="2026-12-02"></time></a><div>' + item.quoted.text + '</div></div>'
      : '';
    const mediaHtml = item.hasMedia ? '<div class="tweet-media"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="></div>' : '';
    const promoHtml = item.isPromoted ? '<span data-testid="promotedIndicator">Promoted</span>' : '';
    article.innerHTML =
      socialHtml +
      '<div data-testid="User-Name">' +
        '<a href="/' + item.handle + '"><span>' + item.name + '</span></a>' +
        '<a href="/' + item.handle + '/status/' + item.id + '"><time datetime="2026-12-02T10:00:00Z">2h</time></a>' +
      '</div>' +
      '<div data-testid="tweetText" lang="en">' + item.text + '</div>' +
      mediaHtml +
      quoteHtml +
      promoHtml +
      '<div class="actions"><button data-testid="like" aria-label="120 Likes">120</button></div>';
    return cell;
  }

  const list = document.getElementById('timeline-list');
  const sentinel = document.getElementById('sentinel');

  async function loadNextPage() {
    if (loading || terminated) return;
    loading = true;
    sentinel.textContent = 'Loading...';
    const opName = activeTab === 'following' ? 'HomeLatestTimeline' : 'HomeTimeline';
    try {
      if (PAGE_DELAY > 0) await new Promise((r) => setTimeout(r, PAGE_DELAY));
      const payload = await requestTimeline(opName, cursor);
      const parsed = extractFromInstructions(payload);
      const frag = document.createDocumentFragment();
      for (const item of parsed.items) {
        window.__xMockStats.renderedIds.push(item.id);
        const cell = renderArticleNode(item);
        renderedNodes.push(cell);
        frag.appendChild(cell);
      }
      list.appendChild(frag);
      // Simulate X virtualizer recycling top offscreen nodes when list grows very large
      if (RECYCLE && renderedNodes.length > 36) {
        const dropCount = renderedNodes.length - 36;
        for (let i = 0; i < dropCount; i++) {
          const old = renderedNodes.shift();
          if (old && old.parentNode) {
            old.remove();
            recycledPool.push(old);
          }
        }
      }
      cursor = parsed.bottomCursor;
      terminated = parsed.terminated || !cursor;
      window.__xMockStats.lastCursor = cursor;
      window.__xMockStats.terminated = terminated;
      sentinel.textContent = terminated ? 'End of feed' : 'Scroll for more';
      if (window.__xMockStats.firstPaintMs === null) {
        requestAnimationFrame(() => {
          window.__xMockStats.firstPaintMs = performance.now() - startTime;
          window.__xMockStats.visibleIdsAtFirstPaint = Array.from(document.querySelectorAll('article[data-testid="tweet"]'))
            .filter((el) => getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden')
            .map((el) => el.getAttribute('data-fixture-id'));
        });
      }
    } finally {
      loading = false;
      document.getElementById('stats-bar').textContent =
        'req=' + window.__xMockStats.timelineRequests + ' cards=' + list.children.length;
      if (!terminated) {
        const rect = sentinel.getBoundingClientRect();
        if (rect.top < window.innerHeight + 120) {
          window.__xMockStats.loadingLoops++;
          setTimeout(() => void loadNextPage(), 25);
        }
      }
    }
  }

  // Trigger pagination when scrolling near sentinel
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) {
      void loadNextPage();
    }
  }, { rootMargin: '120px' });
  io.observe(sentinel);

  // Also check on scroll
  window.addEventListener('scroll', () => {
    const rect = sentinel.getBoundingClientRect();
    if (rect.top < window.innerHeight + 120) void loadNextPage();
  }, { passive: true });

  // Tab switch handler
  function switchTab(nextTab) {
    if (activeTab === nextTab) return;
    activeTab = nextTab;
    document.getElementById('tab-foryou').setAttribute('aria-selected', nextTab === 'for_you' ? 'true' : 'false');
    document.getElementById('tab-following').setAttribute('aria-selected', nextTab === 'following' ? 'true' : 'false');
    cursor = null;
    terminated = false;
    while (renderedNodes.length) {
      const n = renderedNodes.pop();
      n.remove();
      if (RECYCLE) recycledPool.push(n);
    }
    list.innerHTML = '';
    void loadNextPage();
  }
  document.getElementById('tab-foryou').addEventListener('click', () => switchTab('for_you'));
  document.getElementById('tab-following').addEventListener('click', () => switchTab('following'));

  if (ENGAGEMENT_TICKS) {
    setInterval(() => {
      const btns = document.querySelectorAll('button[data-testid="like"]');
      for (let i = 0; i < Math.min(5, btns.length); i++) {
        const cur = Number(btns[i].textContent) || 120;
        btns[i].textContent = String(cur + 1);
        btns[i].setAttribute('aria-label', (cur + 1) + ' Likes');
      }
    }, 150);
  }

  window.__xMockReload = () => {
    cursor = null;
    terminated = false;
    renderedNodes = [];
    list.innerHTML = '';
    return loadNextPage();
  };

  window.__xTriggerNativeAbout = async (screenName) => {
    const url = '/i/api/graphql/TzOG2twZEfhr9KmClvVVqA/AboutAccountQuery?variables=' +
      encodeURIComponent(JSON.stringify({ screenName }));
    const res = await fetch(url, { credentials: 'include' });
    const data = await res.json().catch(() => null);
    return {
      ok: res.ok,
      status: res.status,
      accountBasedIn: data?.data?.user_result_by_screen_name?.result?.about_profile?.account_based_in ?? null,
      locationAccurate: data?.data?.user_result_by_screen_name?.result?.about_profile?.location_accurate ?? null,
    };
  };

  window.__xTriggerNonGeo429 = async (opName = 'ViewerBadgeCounts') => {
    const url = '/i/api/graphql/MockNonGeo123/' + opName + '?variables=%7B%7D';
    const res = await fetch(url, { credentials: 'include' });
    return res.status;
  };

  void loadNextPage();
})();
</script>
</body>
</html>`;
}

export interface HarnessServerConfig {
  batchesByOp: Record<string, TimelinePageBatch[]>;
  aboutResponses: Record<string, { status: number; accountId?: string; accountBasedIn?: string | null; locationAccurate?: boolean; delayMs?: number; retryAfterSec?: number; unavailable?: boolean }>;
  extraOpStatuses?: Record<string, { status: number; retryAfterSec?: number; body?: any }>;
  htmlOptions?: Parameters<typeof buildMockXHtml>[0];
}

export async function launchExtensionHarness(
  extensionDir: string | null,
  config: HarnessServerConfig,
  viewport = { width: 1280, height: 800 },
): Promise<{
  context: BrowserContext;
  page: Page;
  extensionId: string | null;
  aboutCallLog: Array<{ handle: string; ts: number }>;
  timelineCallLog: Array<{ opName: string; cursor: string | null; ts: number }>;
  setPreferences: (prefsPatch: Record<string, unknown>) => Promise<void>;
  seedGeoCache: (records: any[]) => Promise<void>;
  sendExtMessage: (type: string, payload?: unknown) => Promise<any>;
  cleanup: () => Promise<void>;
}> {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xalg-pw-'));
  const args = [
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
  ];
  if (extensionDir) {
    args.push(`--disable-extensions-except=${extensionDir}`, `--load-extension=${extensionDir}`);
  }
  const context = await chromium.launchPersistentContext(userDataDir, {
    executablePath: CHROMIUM_EXEC,
    headless: true,
    viewport,
    args,
  });

  await context.addCookies([
    { name: 'ct0', value: 'mock-csrf-token', domain: '.x.com', path: '/' },
    { name: 'auth_token', value: 'mock-auth-token', domain: '.x.com', path: '/' },
  ]);

  let extensionId: string | null = null;
  if (extensionDir) {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 10000 });
    extensionId = new URL(sw.url()).host;
  }

  const aboutCallLog: Array<{ handle: string; ts: number }> = [];
  const timelineCallLog: Array<{ opName: string; cursor: string | null; ts: number }> = [];
  const batchIdxByOp = new Map<string, number>();

  await context.route('https://x.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/home' || url.pathname === '/') {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: buildMockXHtml(config.htmlOptions),
      });
      return;
    }

    const gqlMatch = url.pathname.match(/^\/(?:i\/api\/)?graphql\/[^/]+\/([^/]+)$/);
    if (gqlMatch) {
      const opName = gqlMatch[1]!;
      const vars = (() => {
        try { return JSON.parse(url.searchParams.get('variables') || '{}'); } catch { return {}; }
      })();

      if (opName === 'AboutAccountQuery') {
        const handle = String(vars.screenName || '').toLowerCase();
        aboutCallLog.push({ handle, ts: Date.now() });
        const spec = config.aboutResponses[handle];
        if (spec?.delayMs) await new Promise((r) => setTimeout(r, spec.delayMs));
        if (!spec || spec.status === 404) {
          await route.fulfill({ status: spec?.status ?? 404, contentType: 'application/json', body: '{}' });
          return;
        }
        if (spec.status === 429) {
          await route.fulfill({
            status: 429,
            headers: spec.retryAfterSec ? { 'retry-after': String(spec.retryAfterSec) } : {},
            contentType: 'application/json',
            body: JSON.stringify({ errors: [{ message: 'Rate limit exceeded' }] }),
          });
          return;
        }
        if (spec.status >= 500) {
          await route.fulfill({ status: spec.status, contentType: 'application/json', body: '{}' });
          return;
        }
        if (spec.unavailable) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { user_result_by_screen_name: { result: { __typename: 'UserUnavailable' } } } }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              user_result_by_screen_name: {
                result: {
                  rest_id: spec.accountId || `acc_${handle}`,
                  core: { screen_name: handle },
                  about_profile: {
                    account_based_in: spec.accountBasedIn ?? null,
                    location_accurate: spec.locationAccurate ?? true,
                  },
                },
              },
            },
          }),
        });
        return;
      }

      const extraSpec = config.extraOpStatuses?.[opName];
      if (extraSpec) {
        await route.fulfill({
          status: extraSpec.status,
          headers: extraSpec.retryAfterSec ? { 'retry-after': String(extraSpec.retryAfterSec) } : {},
          contentType: 'application/json',
          body: JSON.stringify(extraSpec.body ?? {}),
        });
        return;
      }

      if (opName === 'HomeTimeline' || opName === 'HomeLatestTimeline') {
        const cur = typeof vars.cursor === 'string' ? vars.cursor : null;
        timelineCallLog.push({ opName, cursor: cur, ts: Date.now() });
        const batches = config.batchesByOp[opName] ?? config.batchesByOp['HomeTimeline'] ?? [];
        const batch = cur
          ? batches.find((b) => b.cursor === cur)
          : batches[0];
        if (!batch) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(buildTimelinePayload({ cursor: cur, nextCursor: null, terminated: true, tweets: [] }, opName)),
          });
          return;
        }
        const payload = buildTimelinePayload(batch, opName);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: typeof payload === 'string' ? payload : JSON.stringify(payload),
        });
        return;
      }
    }

    await route.fulfill({ status: 404, body: '' });
  });

  const page = context.pages()[0] ?? await context.newPage();

  const sendExtMessage = async (type: string, payload: unknown) => {
    if (!extensionId) return;
    const extPage = await context.newPage();
    await extPage.goto(`chrome-extension://${extensionId}/popup.html`);
    const res = await extPage.evaluate(async ({ t, p }) => {
      return await new Promise((resolve) => {
        chrome.runtime.sendMessage({ type: t, payload: p }, resolve);
      });
    }, { t: type, p: payload });
    await extPage.close();
    return res;
  };

  const setPreferences = async (prefsPatch: Record<string, unknown>) => {
    if (!extensionId) return;
    const extPage = await context.newPage();
    await extPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await extPage.evaluate(async (patch) => {
      const state: any = await new Promise((r) => chrome.runtime.sendMessage({ type: 'xalg:get_prefs' }, r));
      const base = state.prefs;
      const merged = {
        ...base,
        ...patch,
        country: { ...base.country, ...(patch.country || {}) },
        filters: { ...base.filters, ...(patch.filters || {}) },
        engine: { ...base.engine, ...(patch.engine || {}) },
      };
      await new Promise((r) => chrome.runtime.sendMessage({ type: 'xalg:update_preferences', payload: merged }, r));
    }, prefsPatch);
    await extPage.close();
  };

  const seedGeoCache = async (records: Array<{ accountId?: string; handle: string; accountBasedIn: string; locationAccurate?: boolean }>) => {
    if (!extensionId || !records.length) return;
    const extPage = await context.newPage();
    await extPage.goto(`chrome-extension://${extensionId}/popup.html`);
    await extPage.evaluate(async (items) => {
      for (const rec of items) {
        await new Promise((resolve) => {
          chrome.runtime.sendMessage(
            {
              type: 'xalg:ingest_about_account',
              payload: {
                accountId: rec.accountId,
                handle: rec.handle,
                accountBasedIn: rec.accountBasedIn,
                locationAccurate: rec.locationAccurate ?? true,
              },
            },
            resolve,
          );
        });
      }
    }, records);
    await extPage.close();
  };

  const cleanup = async () => {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  };

  return {
    context,
    page,
    extensionId,
    aboutCallLog,
    timelineCallLog,
    setPreferences,
    seedGeoCache,
    sendExtMessage,
    cleanup,
  };
}
