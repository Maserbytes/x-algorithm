// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { PostCandidate } from '../src/types/domain';
import { identifyMediaTile, matchMediaTile } from '../src/ml/search-media';
import { createMediaGridController, isSearchMediaGrid } from '../src/content/search-media-grid';
import { sendBg } from '../src/content/page-bridge';

vi.mock('../src/content/page-bridge', () => ({ sendBg: vi.fn() }));

const source = 'https://pbs.twimg.com/media/public123?format=jpg&name=360x360';
const href = '/Artist/status/123/photo/1';
const post = {
  id: '123', authorHandle: 'artist', authorId: '11', repostedById: '22', repostedByHandle: 'booster',
  media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/public123.jpg' }],
} as PostCandidate;

it('matches a gallery thumbnail to its captured photo without losing repost identities', () => {
  const identity = identifyMediaTile(href, source)!;
  expect(matchMediaTile(post, identity)).toBe(post);
  expect(matchMediaTile({ ...post, authorHandle: 'another' }, identity)).toBeNull();
  expect(matchMediaTile(post, { ...identity, url: source.replace('public123', 'other') })).toBeNull();
  expect(identifyMediaTile('/Artist/status/123/video/1', source)).toBeNull();
  expect(identifyMediaTile(href, 'https://example.com/media/public123')).toBeNull();
  expect(isSearchMediaGrid({ pathname: '/search', search: '?q=cat&f=media' })).toBe(true);
  expect(isSearchMediaGrid({ pathname: '/search', search: '?q=cat&f=live' })).toBe(false);
});

it('applies a gallery decision only to the matching mounted photo and clears it on reset', async () => {
  vi.mocked(sendBg).mockResolvedValue({ ok: true, gridChecked: ['123'], matches: [{ id: '123', reason: 'Likely AI-generated image' }] });
  document.body.innerHTML = `<main><a href="${href}"><img src="${source}"></a></main>`;
  const link = document.querySelector('a')!;
  vi.spyOn(link, 'getBoundingClientRect').mockReturnValue({ width: 200, height: 180, top: 10, bottom: 190 } as DOMRect);
  let allowed = true;
  const controller = createMediaGridController('test', () => allowed, () => true);
  controller.schedule(0);
  await vi.waitFor(() => expect(link.getAttribute('data-xa-media-grid-hidden')).toBe('Likely AI-generated image'));
  expect(sendBg).toHaveBeenCalledWith('xalg:evaluate_ai_content', expect.objectContaining({
    mediaTiles: [{ id: '123', handle: 'artist', url: source }],
  }));
  allowed = false;
  controller.reset();
  expect(link.hasAttribute('data-xa-media-grid-hidden')).toBe(false);
});


it('hides a country exclusion before the separate neural request completes', async () => {
  const send = vi.mocked(sendBg);
  send.mockReset();
  let finish: (value: unknown) => void = () => {};
  send.mockResolvedValueOnce({
    ok: true, gridChecked: ['123', '124'], gridNeural: ['124'],
    matches: [{ id: '123', reason: 'Excluded country/region' }],
  }).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  document.body.innerHTML = `<main><a href="${href}"><img src="${source}"></a>
    <a href="/Artist/status/124/photo/1"><img src="${source.replace('public123', 'public124')}"></a></main>`;
  const [excluded, eligible] = [...document.querySelectorAll('a')];
  for (const link of [excluded!, eligible!]) {
    vi.spyOn(link, 'getBoundingClientRect').mockReturnValue({ width: 200, height: 180, top: 10, bottom: 190 } as DOMRect);
  }
  let allowed = true;
  const controller = createMediaGridController('test', () => allowed, () => true);
  controller.schedule(0);
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(excluded?.getAttribute('data-xa-media-grid-hidden')).toBe('Excluded country/region');
  expect(eligible?.hasAttribute('data-xa-media-grid-hidden')).toBe(false);
  expect(send.mock.calls[1]?.[1]).toMatchObject({ gridHardOnly: false, mediaTiles: [{ id: '124' }] });
  allowed = false;
  controller.reset();
  finish({ ok: true, matches: [{ id: '124', reason: 'Likely AI-generated image' }] });
  await Promise.resolve();
  expect(eligible?.hasAttribute('data-xa-media-grid-hidden')).toBe(false);
});
