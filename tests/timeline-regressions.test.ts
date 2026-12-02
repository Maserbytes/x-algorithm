// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { liveFilterSettings } from '../src/geo/feed-country-plan';
import { createDefaultPreferences } from '../src/presets/defaults';

it('drains all visible batches, refreshes country decisions, and restores posts when disabled', async () => {
  history.replaceState(null, '', '/home');
  const prefs = createDefaultPreferences();
  prefs.filterEnabled = true;
  prefs.filters.hideAiGeneratedContent = true;
  const messages: Array<(message: unknown) => void> = [];
  const seenIds = new Set<string>();
  const scoredImages = new Set<string>();
  let exclude = false;
  const extraLookups = new Set<string>();
  let countryResolved = false;
  let pendingReply: (() => void) | undefined;
  const stylesheet = document.createElement('style');
  stylesheet.textContent = readFileSync('src/content/timeline.css', 'utf8');
  document.head.append(stylesheet);
  vi.spyOn(window, 'postMessage').mockImplementation((request) => {
    if (request.type !== 'fetch_about_account') return;
    if (request.payload.screenName !== 'newaccount') {
      extraLookups.add(request.payload.screenName);
      return;
    }
    pendingReply = () => window.dispatchEvent(new MessageEvent('message', {
      source: window, origin: location.origin, data: {
        channel: request.channel, from: 'page', type: 'rpc_reply', replyTo: request.requestId,
        payload: { ok: true, status: 200, about: { handle: 'newaccount', accountBasedIn: 'India' } },
      },
    }));
  });
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'fixture',
      onMessage: { addListener: (listener: (message: unknown) => void) => messages.push(listener) },
      sendMessage: ({ type, payload }: any, callback: (result: unknown) => void) => {
        if (type === 'xalg:get_prefs') callback({ ok: true, prefs });
        else if (type === 'xalg:ingest_about_account') {
          countryResolved = true;
          callback({ ok: true });
        } else if (type === 'xalg:ingest_timeline') {
          const rules = JSON.stringify({ ...prefs.country, excludedCodes: ['IN'] });
          callback({ ok: true, countryPlan: {
            rules, filterRules: liveFilterSettings(changed), lookupHandles: ['newaccount', 'independent'], retryAt: 0,
            ready: [{ id: '778', identity: 'cleared||', validUntil: Date.now() + 60_000,
              signature: JSON.stringify(['cleared||', null, false, false]) }],
            blocked: [{ id: '777', identity: 'preblocked||', reason: 'Excluded country/region (India)', validUntil: Date.now() + 60_000 }],
          } });
        } else if (type === 'xalg:evaluate_posts') {
          for (const post of payload.posts) seenIds.add(post.id);
          callback({ ok: true, decisions: payload.posts.map((post: { id: string }) => ({
            id: post.id, keep: (!exclude || post.id !== '144') && (!countryResolved || post.id !== '201') && post.id !== '779',
            geoLookups: post.id === '201' && !countryResolved ? ['newaccount'] : post.id === '779' ? ['tailpending'] : [],
            category: 'country', reasons: ['Excluded country/region (India)'],
          })) });
        } else if (type === 'xalg:evaluate_ai_content') {
          const image = payload.posts.find((post: { id: string }) => post.id === '142');
          if (payload.detector === 'image' && image?.media[0]) {
            scoredImages.add(image.media[0].url);
            callback({ ok: true, matches: [{ id: '142', reason: 'Likely AI-generated image' }] });
          } else callback({ ok: true, matches: [] });
        } else callback({ ok: true });
      },
    },
  });
  const articles = Array.from({ length: 45 }, (_, index) => {
    const id = index + 100;
    const photo = id === 142 ? '<img src="https://pbs.twimg.com/media/fixture?format=jpg">' : '';
    return '<article data-testid="tweet" id="post-' + id + '">' +
      '<a href="/quoted/status/8999">quoted link shown first</a>' +
      '<div data-testid="User-Name"><a href="/account/status/' + id + '"><time datetime="2026-11-01"></time></a></div>' +
      '<div data-testid="tweetText" lang="en">Fixture ' + id + '</div>' + photo + '</article>';
  });
  document.body.innerHTML = '<div data-testid="primaryColumn"><div><div role="tablist">' +
    '<a role="tab" aria-selected="true">For You</a><a role="tab">Following</a></div></div>' +
    articles.join('') + '</div>';

  await import('../src/content/timeline-app');
  await vi.waitFor(() => expect(seenIds.size).toBe(45), { timeout: 7000 });
  expect(seenIds.has('8999')).toBe(false);
  await vi.waitFor(() => expect(document.querySelector('#post-142')?.getAttribute('data-xa-reason')).toBe('Likely AI-generated image'));
  expect(scoredImages.size).toBe(1);

  exclude = true;
  const changed = { ...prefs, country: { ...prefs.country, excludedCodes: ['IN'] } };
  messages.forEach((listener) => listener({ type: 'xalg:prefs_updated', payload: changed }));
  await vi.waitFor(() => expect(document.querySelector('#post-144')?.getAttribute('data-xa-reason')).toContain('India'), { timeout: 7000 });

  window.dispatchEvent(new MessageEvent('message', {
    source: window, origin: location.origin, data: {
      channel: 'x-algorithm-bridge', from: 'page', type: 'timeline_captured',
      payload: { source: 'for_you', posts: [{ id: '777', authorHandle: 'preblocked' }], accounts: [] },
    },
  }));
  await vi.waitFor(() => expect(pendingReply).toBeDefined(), { timeout: 7000 });
  expect(seenIds.has('201')).toBe(false);

  const preparedPost = document.createElement('div');
  preparedPost.setAttribute('role', 'article');
  preparedPost.dataset.testid = 'tweet';
  preparedPost.innerHTML = '<a href="/preblocked/status/777"><time datetime="2026-11-01"></time></a>';
  document.querySelector('[data-testid="primaryColumn"]')!.append(preparedPost);
  await vi.waitFor(() => expect(preparedPost.getAttribute('data-xa-hidden')).toBe('1'));
  expect(seenIds.has('777')).toBe(false);
  expect(getComputedStyle(preparedPost).display).toBe('none');

  const cleared = document.createElement('article');
  cleared.dataset.testid = 'tweet';
  cleared.innerHTML = '<a href="/cleared/status/778"><time></time></a>';
  preparedPost.after(cleared);
  await vi.waitFor(() => expect(cleared.hasAttribute('data-xa-country-cleared')).toBe(true));
  expect(seenIds.has('778')).toBe(false);
  expect(getComputedStyle(cleared).visibility).toBe('visible');
  await vi.waitFor(() => expect(extraLookups.has('independent')).toBe(true), { timeout: 5000 });

  const newPost = document.querySelector<HTMLElement>('#post-143')!;
  await vi.waitFor(() => expect(newPost.hasAttribute('data-xa-country-cleared')).toBe(true));
  newPost.innerHTML =
    '<div role="link"><a href="/quoted/status/8999"><time datetime="2026-11-01"></time></a></div>' +
    '<div data-testid="User-Name"><a href="/newaccount">New account</a>' +
    '<a href="/newaccount/status/201"><time datetime="2026-11-01"></time></a></div>';
  await Promise.resolve();
  expect(getComputedStyle(newPost).visibility).toBe('hidden');
  await vi.waitFor(() => expect(pendingReply).toBeDefined(), { timeout: 7000 });
  expect(getComputedStyle(newPost).visibility).toBe('hidden');
  expect(newPost.hasAttribute('data-xa-country-cleared')).toBe(false);
  await vi.waitFor(() => expect(newPost.hasAttribute('data-xa-pending-collapse')).toBe(true));
  expect(getComputedStyle(newPost).display).toBe('none');
  expect(getComputedStyle(cleared).visibility).toBe('visible');

  const tailPending = document.createElement('article');
  tailPending.dataset.testid = 'tweet';
  tailPending.innerHTML = '<div data-testid="User-Name"><a href="/tailpending">Tail</a>' +
    '<a href="/tailpending/status/779"><time datetime="2026-11-01"></time></a></div>';
  cleared.after(tailPending);
  await vi.waitFor(() => expect(tailPending.hasAttribute('data-xa-location-pending')).toBe(true), { timeout: 7000 });
  expect(getComputedStyle(tailPending).visibility).toBe('hidden');
  expect(tailPending.hasAttribute('data-xa-pending-collapse')).toBe(false);
  expect(getComputedStyle(tailPending).display).not.toBe('none');

  pendingReply!();
  await vi.waitFor(() => expect(newPost.getAttribute('data-xa-hidden')).toBe('1'), { timeout: 7000 });
  expect(getComputedStyle(newPost).display).toBe('none');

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

  const frozen = { ...changed, freezeTimeline: true };
  messages.forEach((listener) => listener({ type: 'xalg:prefs_updated', payload: frozen }));
  const latePost = document.createElement('article');
  latePost.dataset.testid = 'tweet';
  latePost.innerHTML = '<a href="/account/status/301"><time datetime="2026-11-01"></time></a>';
  document.querySelector('[data-testid="primaryColumn"]')!.append(latePost);
  await vi.waitFor(() => expect(latePost.hasAttribute('data-xa-frozen')).toBe(true));

  messages.forEach((listener) => listener({ type: 'xalg:prefs_updated', payload: { ...frozen, filterEnabled: false } }));
  expect(document.querySelectorAll('article[data-xa-hidden]')).toHaveLength(0);
  expect(latePost.hasAttribute('data-xa-frozen')).toBe(false);
  expect(getComputedStyle(paid).display).not.toBe('none');
  vi.unstubAllGlobals();
}, 20000);
