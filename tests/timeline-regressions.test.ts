// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { encodeL1Tuples, toL1GeoEntry } from '../src/geo/country-cache';
import { buildGeoMetadata } from '../src/geo/countries';
import { createDefaultPreferences } from '../src/presets/defaults';

it('hydrates L1 cache, evaluates DOM in bounded frames, reacts to L1 deltas, blocks ads/AI, and restores on disable', async () => {
  history.replaceState(null, '', '/home');
  const prefs = createDefaultPreferences();
  prefs.filterEnabled = true;
  prefs.filters.hideAiGeneratedContent = true;
  prefs.country.excludedCodes = ['IN'];
  prefs.country.filteringMode = 'smooth';

  const messages: Array<(message: unknown) => void> = [];
  const seenContentIds = new Set<string>();
  const scoredImages = new Set<string>();
  const enqueuedHandles = new Set<string>();

  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/content/timeline.css', 'utf8');
  document.head.append(stylesheet);

  const initialTuples = encodeL1Tuples([
    toL1GeoEntry(buildGeoMetadata({ accountId: '10', handle: 'account', platformLocation: 'Japan', locationAccurate: true })),
    toL1GeoEntry(buildGeoMetadata({ accountId: '11', handle: 'preblocked', platformLocation: 'India', locationAccurate: true })),
  ]);

  vi.stubGlobal('chrome', {
    runtime: {
      id: 'fixture',
      getManifest: () => ({ version: '1.3.0' }),
      onMessage: { addListener: (listener: (message: unknown) => void) => messages.push(listener) },
      sendMessage: ({ type, payload }: any, callback: (result: unknown) => void) => {
        if (type === 'xalg:get_bootstrap') {
          callback({ ok: true, prefs, tuples: initialTuples, l1Revision: 1, rateLimitedUntil: 0 });
        } else if (type === 'xalg:enqueue_geo_lookups') {
          for (const item of payload.items || []) enqueuedHandles.add(item.handle);
          callback({ ok: true, queued: payload.items?.length ?? 0 });
        } else if (type === 'xalg:evaluate_content_batch') {
          for (const post of payload.posts) seenContentIds.add(post.id);
          callback({
            ok: true,
            decisions: payload.posts.map((post: { id: string }) => ({
              id: post.id,
              keep: true,
              reasons: [],
            })),
          });
        } else if (type === 'xalg:evaluate_ai_content') {
          const image = payload.posts.find((post: { id: string }) => post.id === '142');
          if (payload.detector === 'image' && image?.media[0]) {
            scoredImages.add(image.media[0].url);
            callback({ ok: true, matches: [{ id: '142', reason: 'Likely AI-generated image' }] });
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

  await import('../src/content/timeline-app');

  // All 45 allowed cards drain across frames without waiting on geo lookups
  await vi.waitFor(() => expect(seenContentIds.size).toBe(45), { timeout: 7000 });
  expect(seenContentIds.has('8999')).toBe(false);
  await vi.waitFor(() =>
    expect(document.querySelector('#post-142')?.getAttribute('data-xa-reason')).toBe('Likely AI-generated image'),
  );
  expect(scoredImages.size).toBe(1);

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

  // Freeze timeline freezes late posts and turning filtering off restores everything
  const frozen = { ...prefs, freezeTimeline: true };
  messages.forEach((listener) => listener({ type: 'xalg:prefs_updated', payload: frozen }));
  const latePost = document.createElement('article');
  latePost.dataset.testid = 'tweet';
  latePost.innerHTML = '<a href="/account/status/301"><time datetime="2026-11-01"></time></a>';
  document.querySelector('[data-testid="primaryColumn"]')!.append(latePost);
  await vi.waitFor(() => expect(latePost.hasAttribute('data-xa-frozen')).toBe(true));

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

  messages.forEach((listener) => listener({ type: 'xalg:prefs_updated', payload: { ...frozen, filterEnabled: false } }));
  expect(document.querySelectorAll('article[data-xa-hidden]')).toHaveLength(0);
  expect(latePost.hasAttribute('data-xa-frozen')).toBe(false);
  expect(getComputedStyle(paid).display).not.toBe('none');
  expect(document.getElementById('x-algorithm-status-pill')?.textContent).toContain('Reload feed');

  vi.unstubAllGlobals();
}, 20000);
