// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { encodeL1Tuples, toL1GeoEntry } from '../src/geo/country-cache';
import { buildGeoMetadata, countryRuleSignature } from '../src/geo/countries';
import { createDefaultPreferences } from '../src/presets/defaults';
import { PREFS_KEY } from '../src/storage/db';

it('hydrates L1 cache, evaluates DOM in bounded frames, reacts to L1 deltas, blocks ads/AI, and restores on disable', async () => {
  history.replaceState(null, '', '/home');
  const prefs = createDefaultPreferences();
  prefs.filterEnabled = true;
  prefs.filters.hideAiGeneratedContent = true;
  prefs.filters.aiImageModel = 'sieve-q8';
  prefs.country.excludedCodes = ['IN'];
  prefs.country.filteringMode = 'smooth';

  const messages: Array<(message: unknown) => void> = [];
  const seenContentIds = new Set<string>();
  const scoredImages = new Set<string>();
  let ragebaitOnImage = true;
  const storageUpdates: Array<(changes: Record<string, { newValue: unknown }>, area: string) => void> = [];
  const enqueuedHandles = new Set<string>();
  const enqueuedStaleItems = new Map<string, string | undefined>();

  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/content/timeline.css', 'utf8');
  document.head.append(stylesheet);

  const initialTuples = encodeL1Tuples([
    toL1GeoEntry(buildGeoMetadata({ accountId: '10', handle: 'account', platformLocation: 'Japan', locationAccurate: true })),
    toL1GeoEntry(buildGeoMetadata({ accountId: '11', handle: 'preblocked', platformLocation: 'India', locationAccurate: true })),
    toL1GeoEntry(buildGeoMetadata({ accountId: '12', handle: 'late_rebind', platformLocation: 'Japan', locationAccurate: true })),
  ]);

  vi.stubGlobal('chrome', {
    storage: { onChanged: { addListener: (fn: typeof storageUpdates[number]) => storageUpdates.push(fn) } },
    runtime: {
      id: 'fixture',
      getManifest: () => ({ version: '1.3.0' }),
      onMessage: { addListener: (listener: (message: unknown) => void) => messages.push(listener) },
      sendMessage: ({ type, payload }: any, callback: (result: unknown) => void) => {
        if (type === 'xalg:get_bootstrap') {
          callback({
            ok: true,
            prefs,
            tuples: initialTuples,
            l0Pairs: [
              ['9101', 'IN'],
              ['9102', 'IN'],
              ['9103', 'IN'],
              ['9104', 'IN'],
              ['9105', 'IN'],
            ],
            swEpoch: 'epoch-1',
            l0Revision: 5,
            prefsRevision: 1,
            ruleSig: countryRuleSignature(prefs.country),
            l1Revision: 1,
            rateLimitedUntil: 0,
          });
        } else if (type === 'xalg:enqueue_geo_lookups') {
          for (const item of payload.items || []) {
            if (item.priority === 'stale') enqueuedStaleItems.set(item.handle, item.accountId);
            else enqueuedHandles.add(item.handle);
          }
          callback({ ok: true, queued: payload.items?.length ?? 0 });
        } else if (type === 'xalg:evaluate_content_batch') {
          for (const post of payload.posts) seenContentIds.add(post.id);
          callback({
            ok: true,
            decisions: payload.posts.map((post: { id: string }) => ({
              id: post.id,
              keep: true,
              reasons: [],
              ...(ragebaitOnImage && post.id === '142' ? { collapseReason: 'Ragebait fixture', detector: 'ragebait' } : {}),
            })),
          });
        } else if (type === 'xalg:evaluate_ai_content') {
          const image = payload.posts.find((post: { id: string }) => post.id === '142');
          if (payload.detector === 'image' && image?.media[0]) {
            scoredImages.add(image.media[0].url);
            const fixture = image.media[0].url.includes('/media/fixture?');
            callback({ ok: true, matches: fixture ? [{ id: '142', reason: 'Likely AI-generated image' }] : [] });
          } else {
            callback({ ok: true, matches: [] });
          }
        } else {
          callback({ ok: true });
        }
      },
    },
  });

  const articles = Array.from({ length: 45 }, (_, index) => {
    const id = index + 100;
    const photo = id === 142 ? '<img src="https://pbs.twimg.com/media/fixture?format=jpg">' : '';
    return (
      '<article data-testid="tweet" id="post-' + id + '">' +
      '<a href="/quoted/status/8999">quoted link shown first</a>' +
      '<div data-testid="User-Name"><a href="/account">Account</a><a href="/account/status/' + id + '"><time datetime="2026-11-01"></time></a></div>' +
      '<div data-testid="tweetText" lang="en">Fixture ' + id + '</div>' + photo + '</article>'
    );
  });
  document.body.innerHTML =
    '<div data-testid="primaryColumn"><div><div role="tablist">' +
    '<a role="tab" aria-selected="true">For You</a><a role="tab">Following</a></div></div>' +
    articles.join('') +
    '</div>';

  // A page reinjected after upgrade must not retain either old control slot.
  const tabList = document.querySelector('[role="tablist"]')!;
  tabList.insertAdjacentHTML('afterend', '<button id="x-algorithm-filter-toggle"></button><button id="x-algorithm-status-pill"></button>');
  await import('../src/content/timeline-app');
  expect(tabList.nextElementSibling).toBeNull();
  expect(document.querySelector('#x-algorithm-filter-toggle, #x-algorithm-status-pill')).toBeNull();

  // All 45 allowed cards drain across frames without waiting on geo lookups
  await vi.waitFor(() => expect(seenContentIds.size).toBe(45), { timeout: 7000 });
  expect(seenContentIds.has('8999')).toBe(false);
  await vi.waitFor(() =>
    expect(document.querySelector('#post-142')?.getAttribute('data-xa-reason')).toBe('Likely AI-generated image'),
  );
  expect(scoredImages.size).toBe(1);

  // X may rewrite text independently of the evaluated image. Keep the same hide
  // while the rescan evaluates the card, without a visible intermediate frame.
  const imagePost = document.querySelector<HTMLElement>('#post-142')!;
  const hiddenChanges: MutationRecord[] = [];
  const visibilityObserver = new MutationObserver((records) => hiddenChanges.push(...records));
  visibilityObserver.observe(imagePost, { attributes: true, attributeFilter: ['data-xa-hidden'] });
  // The original AI check must run through a revealable ragebait collapse,
  // and reevaluating only ragebait must not restore the now-confirmed AI hide.
  expect(imagePost.previousElementSibling?.classList.contains('xa-reveal')).not.toBe(true);
  for (const restrictionMode of ['mild', 'full'] as const) {
    const next = { ...prefs, ragebait: { ...prefs.ragebait, restrictionMode } };
    storageUpdates.forEach((listener) => listener({ [PREFS_KEY]: { newValue: next } }, 'local'));
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(imagePost.getAttribute('data-xa-reason')).toBe('Likely AI-generated image');
  }
  ragebaitOnImage = false;
  for (const text of ['Updated display text', 'Updated display text again', 'Yet another rendering']) {
    imagePost.querySelector('[data-testid="tweetText"]')!.textContent = text;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(imagePost.getAttribute('data-xa-reason')).toBe('Likely AI-generated image');
  }
  // A responsive variant or temporarily detached image is the same post,
  // not proof that the AI image was replaced.
  const picture = imagePost.querySelector('img')!;
  for (const src of ['https://pbs.twimg.com/media/fixture?format=jpg&name=large',
    'https://pbs.twimg.com/media/fixture.png?name=small']) {
    picture.src = src;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    expect(imagePost.hasAttribute('data-xa-hidden')).toBe(true);
  }
  picture.remove();
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  expect(imagePost.hasAttribute('data-xa-hidden')).toBe(true);
  imagePost.append(picture);
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  visibilityObserver.disconnect();
  expect(imagePost.getAttribute('data-xa-reason')).toBe('Likely AI-generated image');
  expect(hiddenChanges).toHaveLength(0);
  expect(scoredImages.size).toBe(1);
  picture.src = 'https://pbs.twimg.com/media/replaced?format=jpg';
  await vi.waitFor(() => expect(imagePost.hasAttribute('data-xa-hidden')).toBe(false));
  picture.src = 'https://pbs.twimg.com/media/fixture?format=jpg';
  await vi.waitFor(() => expect(imagePost.getAttribute('data-xa-reason')).toBe('Likely AI-generated image'));
  imagePost.querySelector<HTMLAnchorElement>('a[href="/account/status/142"]')!.href = '/account/status/242';
  await vi.waitFor(() => {
    expect(seenContentIds.has('242')).toBe(true);
    expect(imagePost.hasAttribute('data-xa-hidden')).toBe(false);
  });

  // Known blocked author from L1 cache is hidden immediately in DOM fallback
  const preblocked = document.createElement('article');
  preblocked.dataset.testid = 'tweet';
  preblocked.innerHTML =
    '<div data-testid="User-Name"><a href="/preblocked">Blocked</a><a href="/preblocked/status/777"><time datetime="2026-11-01"></time></a></div>';
  document.querySelector('[data-testid="primaryColumn"]')!.append(preblocked);
  await vi.waitFor(() => expect(preblocked.getAttribute('data-xa-hidden')).toBe('1'), { timeout: 5000 });
  expect(getComputedStyle(preblocked).display).toBe('none');

  // Unknown author in Smooth mode stays visible while background lookup is enqueued, then hides on L1 delta
  const newPost = document.querySelector<HTMLElement>('#post-143')!;
  newPost.innerHTML =
    '<div data-testid="User-Name"><a href="/newaccount">New account</a>' +
    '<a href="/newaccount/status/201"><time datetime="2026-11-01"></time></a></div>';
  await vi.waitFor(() => expect(enqueuedHandles.has('newaccount')).toBe(true), { timeout: 5000 });
  expect(getComputedStyle(newPost).visibility).toBe('visible');

  // Simulate background L3 resolution broadcast arriving as xalg:l1_delta
  const deltaTuples = encodeL1Tuples([
    toL1GeoEntry(buildGeoMetadata({ accountId: '201', handle: 'newaccount', platformLocation: 'South Asia', locationAccurate: true })),
  ]);
  messages.forEach((listener) => listener({ type: 'xalg:l1_delta', payload: { tuples: deltaTuples, revision: 2 } }));
  await vi.waitFor(() => expect(newPost.getAttribute('data-xa-hidden')).toBe('1'), { timeout: 5000 });
  expect(getComputedStyle(newPost).display).toBe('none');

  // Recycled DOM node clears previous hidden state cleanly
  newPost.innerHTML =
    '<div data-testid="User-Name"><a href="/account">Account</a>' +
    '<a href="/account/status/202"><time datetime="2026-11-01"></time></a></div>';
  await vi.waitFor(() => expect(newPost.hasAttribute('data-xa-hidden')).toBe(false), { timeout: 5000 });

  // DOM fallback matches L1-evicted blocked accounts (primary, quoted, and reposted) via L0 numeric IDs with 0 network lookups
  const nowTs = Date.now();
  const capturedPayload = (accounts: any[], posts: any[], observedAt = nowTs) => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: window,
        origin: location.origin,
        data: {
          channel: 'x-algorithm-bridge',
          from: 'page',
          type: 'timeline_captured',
          payload: {
            source: 'for_you',
            opName: 'HomeTimeline',
            posts,
            accounts,
            bottomCursor: null,
            topCursor: null,
            preBlocked: [],
            unknownAuthors: [],
            staleAuthors: [],
            observedAt,
            fallbackNeeded: true,
            pausedForStrictBuffer: false,
            withheldCount: 0,
          },
        },
      }),
    );
  };
  const makePostStub = (id: string, authorId: string, authorHandle: string, extra: Record<string, unknown> = {}) => ({
    id,
    canonicalId: id,
    authorId,
    authorHandle,
    authorName: authorHandle,
    authorAvatar: '',
    authorVerified: false,
    authorBlueVerified: false,
    isFollowing: false,
    isFollowedBy: false,
    isMutual: false,
    createdAt: nowTs,
    collectedAt: nowTs,
    lastSeenAt: nowTs,
    sources: ['for_you'],
    kind: 'post',
    isThread: false,
    inReplyToId: null,
    inReplyToHandle: null,
    repostedByHandle: null,
    repostedById: null,
    repostedByName: null,
    text: 'Fallback body',
    isLongForm: false,
    language: 'en',
    formats: ['text'],
    media: [],
    poll: null,
    card: null,
    quotedPost: null,
    urls: [],
    hashtags: [],
    mentions: [],
    metrics: { views: 10, likes: 1, reposts: 0, replies: 0, bookmarks: 0, quotes: 0 },
    viewerState: { liked: false, reposted: false, bookmarked: false },
    textHash: `h_${id}`,
    ...extra,
  });

  capturedPayload(
    [
      { id: '9101', handle: 'evicted_pri', name: 'P', avatarUrl: '', bio: '', isVerified: false, isBlueVerified: false, followersCount: 1, followingCount: 1, isFollowing: false, isFollowedBy: false, isMutual: false, selfReportedLocation: null, protected: false, updatedAt: nowTs },
      { id: '9201', handle: 'quote_host', name: 'QH', avatarUrl: '', bio: '', isVerified: false, isBlueVerified: false, followersCount: 1, followingCount: 1, isFollowing: false, isFollowedBy: false, isMutual: false, selfReportedLocation: null, protected: false, updatedAt: nowTs },
      { id: '9102', handle: 'evicted_quo', name: 'Q', avatarUrl: '', bio: '', isVerified: false, isBlueVerified: false, followersCount: 1, followingCount: 1, isFollowing: false, isFollowedBy: false, isMutual: false, selfReportedLocation: null, protected: false, updatedAt: nowTs },
      { id: '9202', handle: 'repost_tgt', name: 'RT', avatarUrl: '', bio: '', isVerified: false, isBlueVerified: false, followersCount: 1, followingCount: 1, isFollowing: false, isFollowedBy: false, isMutual: false, selfReportedLocation: null, protected: false, updatedAt: nowTs },
      { id: '9103', handle: 'evicted_rep', name: 'RP', avatarUrl: '', bio: '', isVerified: false, isBlueVerified: false, followersCount: 1, followingCount: 1, isFollowing: false, isFollowedBy: false, isMutual: false, selfReportedLocation: null, protected: false, updatedAt: nowTs },
      { id: '9209', handle: 'shared_alias', name: 'New', avatarUrl: '', bio: '', isVerified: false, isBlueVerified: false, followersCount: 1, followingCount: 1, isFollowing: false, isFollowedBy: false, isMutual: false, selfReportedLocation: null, protected: false, updatedAt: nowTs },
    ],
    [
      makePostStub('7101', '9101', 'evicted_pri'),
      makePostStub('7102', '9201', 'quote_host', { quotedPost: { id: '71020', authorId: '9102', authorHandle: 'evicted_quo', authorName: 'Q', createdAt: nowTs, text: 'q', media: [] } }),
      makePostStub('7103', '9202', 'repost_tgt', { kind: 'repost', repostedByHandle: 'evicted_rep', repostedById: '9103' }),
      makePostStub('7104', '9209', 'shared_alias'),
    ],
  );

  // Older stale claim that @shared_alias belonged to blocked 9101 must NOT hijack @shared_alias from 9209
  capturedPayload(
    [{ id: '9101', handle: 'shared_alias', name: 'Old', avatarUrl: '', bio: '', isVerified: false, isBlueVerified: false, followersCount: 1, followingCount: 1, isFollowing: false, isFollowedBy: false, isMutual: false, selfReportedLocation: null, protected: false, updatedAt: nowTs - 60_000 }],
    [],
    nowTs - 60_000,
  );

  // Out-of-order L0 sync snapshots (lower rev or stale ruleSig) must be ignored
  messages.forEach((listener) => {
    listener({ type: 'xalg:l0_sync', payload: { pairs: [], swEpoch: 'epoch-1', l0Revision: 3, prefsRevision: 1, ruleSig: countryRuleSignature(prefs.country) } });
    listener({ type: 'xalg:l0_sync', payload: { pairs: [], swEpoch: 'epoch-1', l0Revision: 9, prefsRevision: 1, ruleSig: 'mismatch-rule' } });
  });

  // Stale delta attempting to mark preblocked as allowed with older timestamp must not override L1/L0
  const staleJpDelta = encodeL1Tuples([
    { ...toL1GeoEntry(buildGeoMetadata({ accountId: '11', handle: 'preblocked', platformLocation: 'Japan', locationAccurate: true })), updatedAt: 1000, nextRefreshAt: 2000 },
  ]);
  messages.forEach((listener) => listener({ type: 'xalg:l1_delta', payload: { tuples: staleJpDelta, revision: 9 } }));

  const col = document.querySelector('[data-testid="primaryColumn"]')!;
  const makeArticle = (domId: string, tweetId: string, handle: string, extraHtml = '') => {
    const a = document.createElement('article');
    a.id = domId;
    a.dataset.testid = 'tweet';
    a.innerHTML =
      extraHtml +
      `<div data-testid="User-Name"><a href="/${handle}">${handle}</a><a href="/${handle}/status/${tweetId}"><time datetime="2026-11-01"></time></a></div>` +
      '<div data-testid="tweetText" lang="en">Text</div>';
    col.append(a);
    return a;
  };

  const domEvictedPri = makeArticle('evicted-pri', '7101', 'evicted_pri');
  const domEvictedQuo = makeArticle(
    'evicted-quo',
    '7102',
    'quote_host',
    '<div data-testid="quote"><a href="/evicted_quo/status/71020"><time datetime="2026-11-01"></time></a></div>',
  );
  const domEvictedRep = makeArticle(
    'evicted-rep',
    '7103',
    'repost_tgt',
    '<div data-testid="socialContext"><a href="/evicted_rep">evicted_rep</a> reposted</div>',
  );
  const domReassignedSafe = makeArticle('reassigned-safe', '7104', 'shared_alias');

  await vi.waitFor(() => {
    expect(domEvictedPri.getAttribute('data-xa-hidden')).toBe('1');
    expect(domEvictedQuo.getAttribute('data-xa-hidden')).toBe('1');
    expect(domEvictedRep.getAttribute('data-xa-hidden')).toBe('1');
  }, { timeout: 5000 });
  expect(domReassignedSafe.hasAttribute('data-xa-hidden')).toBe(false);
  expect(preblocked.getAttribute('data-xa-hidden')).toBe('1');
  expect(enqueuedHandles.has('evicted_pri')).toBe(false);
  expect(enqueuedHandles.has('evicted_quo')).toBe(false);
  expect(enqueuedHandles.has('evicted_rep')).toBe(false);
  expect(enqueuedStaleItems.get('evicted_pri')).toBe('9101');
  expect(enqueuedStaleItems.has('preblocked')).toBe(false);

  // The response can identify an account without including a post already mounted in X.
  // One case has no L1 entry; the other has an older allowed owner of the same handle.
  const lateBlocked = makeArticle('late-blocked', '7105', 'late_known');
  const lateRebind = makeArticle('late-rebind', '7106', 'late_rebind');
  await vi.waitFor(() => {
    expect(seenContentIds.has('7105')).toBe(true);
    expect(seenContentIds.has('7106')).toBe(true);
  }, { timeout: 5000 });
  expect(lateBlocked.hasAttribute('data-xa-hidden')).toBe(false);
  expect(lateRebind.hasAttribute('data-xa-hidden')).toBe(false);
  capturedPayload([
    { id: '9104', handle: 'late_known', updatedAt: nowTs + 1 },
    { id: '9105', handle: 'late_rebind', updatedAt: nowTs + 1 },
  ], [], nowTs + 1);
  await vi.waitFor(() => {
    expect(lateBlocked.getAttribute('data-xa-reason')).toContain('India');
    expect(lateRebind.getAttribute('data-xa-reason')).toContain('India');
  });
  expect(getComputedStyle(lateBlocked).display).toBe('none');
  expect(getComputedStyle(lateRebind).display).toBe('none');

  // Native ads in other surfaces stay hidden while organic video with placementTracking stays visible
  const otherSurface = document.createElement('aside');
  otherSurface.innerHTML =
    '<article data-testid="tweet" id="paid"><span aria-label="Promoted by X">Anzeige</span></article>' +
    '<article data-testid="tweet" id="organic"><div data-testid="tweetText"><span>Ad</span></div>' +
    '<div data-testid="placementTracking"><video></video></div></article>' +
    '<div data-testid="trend" id="promoted-trend"><span>Promocionado</span></div>';
  document.body.append(otherSurface);
  const paid = otherSurface.querySelector<HTMLElement>('#paid')!;
  const organic = otherSurface.querySelector<HTMLElement>('#organic')!;
  const trend = otherSurface.querySelector<HTMLElement>('#promoted-trend')!;
  await vi.waitFor(() => expect(getComputedStyle(paid).display).toBe('none'));
  expect(getComputedStyle(trend).display).toBe('none');
  expect(organic.hasAttribute('data-xa-native-ad')).toBe(false);
  expect(getComputedStyle(organic).display).not.toBe('none');

  // Legacy storage and bridge data cannot stop late posts or restore a previous position.
  const legacyPrefs = { ...prefs, freezeTimeline: true };
  storageUpdates.forEach((listener) => listener({ [PREFS_KEY]: { newValue: legacyPrefs } }, 'local'));
  const latePost = document.createElement('article');
  latePost.dataset.testid = 'tweet';
  latePost.innerHTML = '<a href="/account/status/301"><time datetime="2026-11-01"></time></a>';
  document.querySelector('[data-testid="primaryColumn"]')!.append(latePost);
  await vi.waitFor(() => expect(seenContentIds.has('301')).toBe(true));
  expect(latePost.hasAttribute('data-xa-frozen')).toBe(false);
  const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.dispatchEvent(new MessageEvent('message', { source: window, origin: location.origin, data: {
    channel: 'x-algorithm-bridge', from: 'page', type: 'home_refresh', payload: { phase: 'manual', source: 'for_you' },
  } }));
  const requestStatus = (type: string) => {
    let result: any;
    messages.forEach((listener) => (listener as Function)({ type }, {}, (value: unknown) => { result = value; }));
    return result;
  };
  expect(requestStatus('xalg:get_timeline_status')).not.toHaveProperty('canRestorePosition');
  expect(requestStatus('xalg:restore_timeline')).toBeUndefined();
  expect(scroll).not.toHaveBeenCalled();
  expect(preblocked.getAttribute('data-xa-hidden')).toBe('1');
  scroll.mockRestore();

  // Simulate pre-render network blocks so turning filtering off displays reload restore hint
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window,
      origin: location.origin,
      data: {
        channel: 'x-algorithm-bridge',
        from: 'page',
        type: 'timeline_captured',
        payload: {
          source: 'for_you',
          opName: 'HomeTimeline',
          posts: [],
          accounts: [],
          bottomCursor: null,
          topCursor: null,
          preBlocked: [{ postId: '991', authorHandle: 'preblocked', reason: 'India', category: 'country' }],
          unknownAuthors: [],
          fallbackNeeded: false,
          pausedForStrictBuffer: false,
          withheldCount: 0,
        },
      },
    }),
  );

  storageUpdates.forEach((listener) => listener({ [PREFS_KEY]: { newValue: { ...legacyPrefs, filterEnabled: false } } }, 'local'));
  expect(document.querySelectorAll('article[data-xa-hidden]')).toHaveLength(0);
  expect(latePost.hasAttribute('data-xa-frozen')).toBe(false);
  expect(getComputedStyle(paid).display).not.toBe('none');
  expect(document.querySelector('#x-algorithm-filter-toggle, #x-algorithm-status-pill')).toBeNull();
  const snapshot = requestStatus('xalg:get_timeline_status');
  expect(snapshot).toMatchObject({ ok: true, onFeed: true, domHidden: 0, preFiltered: 1, hidden: 1 });
  expect(snapshot.analyzed).toBe(snapshot.kept + snapshot.hidden);

  vi.unstubAllGlobals();
}, 20000);
