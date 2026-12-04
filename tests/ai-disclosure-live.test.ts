// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { encodeL1Tuples, toL1GeoEntry } from '../src/geo/country-cache';
import { buildGeoMetadata, countryRuleSignature } from '../src/geo/countries';
import { disclosedAiReason } from '../src/ml/ai-content';
import { createDefaultPreferences } from '../src/presets/defaults';
import type { PostCandidate } from '../src/types/domain';

it('filters genuine AI credits, ads, and excluded accounts on X Search without hiding highlighted discussion or recycled cards', async () => {
  history.replaceState(null, '', '/search?q=generative+art');
  const prefs = createDefaultPreferences();
  prefs.filterEnabled = true;
  prefs.filters.hideAiGeneratedContent = true;
  prefs.filters.aiGeneratedEvidence = 'disclosed_only';
  prefs.country.lookupPlatformMetadata = false;
  prefs.country.blockedRegions = ['south_asia'];
  prefs.filters.hideAdsPromotions = true;
  const tuples = encodeL1Tuples([
    toL1GeoEntry(buildGeoMetadata({ accountId: '10', handle: 'excluded', platformLocation: 'India', locationAccurate: true })),
  ]);

  const checked = new Set<string>();
  let modelRequests = 0;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'fixture',
      getManifest: () => ({ version: '1.3.0' }),
      onMessage: { addListener() {} },
      sendMessage: ({ type, payload }: { type: string; payload: { posts?: PostCandidate[] } }, done: (response: unknown) => void) => {
        if (type === 'xalg:get_bootstrap') return done({
          ok: true, prefs, tuples, l1Revision: 1, swEpoch: 'test', l0Revision: 1, l0Pairs: [],
          prefsRevision: 1, ruleSig: countryRuleSignature(prefs.country),
        });
        if (type === 'xalg:evaluate_ai_content') modelRequests++;
        if (type !== 'xalg:evaluate_content_batch') return done({ ok: true });
        return done({ ok: true, decisions: (payload.posts ?? []).map((post) => {
          checked.add(post.id);
          const reason = disclosedAiReason(post);
          return { id: post.id, keep: !reason, reasons: reason ? [reason] : [], category: 'spam_safety', detector: 'ai' };
        }) });
      },
    },
  });

  const photo = '<img src="https://pbs.twimg.com/media/fixture?format=jpg">';
  const card = (id: string, caption: string, media: string) =>
    '<article data-testid="tweet" id="post-' + id + '">' +
    '<div data-testid="User-Name"><a href="/artist">Artist</a>' +
    '<a href="/artist/status/' + id + '"><time datetime="2026-12-01"></time></a></div>' +
    '<div data-testid="tweetText">' + caption + '</div>' + media + '</article>';

  document.body.innerHTML = '<div data-testid="primaryColumn">' +
    card('101', 'Winter landscape<br><span>Generated with Midjourney</span>', photo) +
    card('102', 'Generated with Midjourney', '<img id="lazy">') +
    card('103', 'Generated with Midjourney', '<div data-testid="quote">' + photo + '</div>') +
    card('104', 'Is it fair to call this “Generated with Midjourney”?', photo) +
    card('105', 'The catalogue lists designs <mark>generated with Midjourney</mark>; the photo shows the storefront.', photo) +
    card('106', 'A paid placement', '<span data-testid="promotedIndicator">Ad</span>') +
    card('107', 'Generated with Midjourney', photo).replaceAll('/artist', '/excluded') +
    card('109', 'A quoted art piece', '<div data-testid="quote"><div data-testid="User-Name"><a href="/source">Source</a>' +
      '<a href="/source/status/110"><time></time></a></div><div data-testid="tweetText">#AIart</div>' + photo + '</div>') + '</div>';

  try {
    await import('../src/content/timeline-app');
    await vi.waitFor(() => expect(checked.has('105')).toBe(true), { timeout: 5000 });
    expect(document.querySelector('#post-102')?.hasAttribute('data-xa-hidden')).toBe(false);
    document.querySelector('#lazy')!.setAttribute('src', 'https://pbs.twimg.com/media/second?format=jpg');
    await vi.waitFor(() => {
      expect(document.querySelector('#post-101')?.getAttribute('data-xa-hidden')).toBe('1');
      expect(document.querySelector('#post-102')?.getAttribute('data-xa-hidden')).toBe('1');
      expect(document.querySelector('#post-109')?.getAttribute('data-xa-reason')).toMatch(/Quoted author/);
    }, { timeout: 3000 });
    expect(document.querySelector('#post-103')?.hasAttribute('data-xa-hidden')).toBe(false);
    expect(document.querySelector('#post-104')?.hasAttribute('data-xa-hidden')).toBe(false);
    expect(document.querySelector('#post-105')?.hasAttribute('data-xa-hidden')).toBe(false);
    const prior = document.querySelector<HTMLElement>('#post-101')!;
    await vi.waitFor(() => {
      expect(document.querySelector('#post-106')?.hasAttribute('data-xa-hidden')).toBe(true);
      expect(document.querySelector('#post-107')?.getAttribute('data-xa-reason')).toMatch(/country|region/i);
    });
    prior.innerHTML = '<div data-testid="User-Name"><a href="/artist">Artist</a>' +
      '<a href="/artist/status/108"><time datetime="2026-12-01"></time></a></div>' +
      '<div data-testid="tweetText">A new real photograph.</div>' + photo;
    await vi.waitFor(() => {
      expect(checked.has('108')).toBe(true);
      expect(prior.hasAttribute('data-xa-hidden')).toBe(false);
    });
    expect(document.querySelector('#post-107')?.hasAttribute('data-xa-hidden')).toBe(true);
    expect(modelRequests).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
