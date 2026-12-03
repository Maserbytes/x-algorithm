// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { disclosedAiReason } from '../src/ml/ai-content';
import { createDefaultPreferences } from '../src/presets/defaults';
import type { PostCandidate } from '../src/types/domain';

it('hides an authored image credit on X Search in disclosures-only mode, including a lazy-loaded image', async () => {
  history.replaceState(null, '', '/search?q=generative+art');
  const prefs = createDefaultPreferences();
  prefs.filterEnabled = true;
  prefs.filters.hideAiGeneratedContent = true;
  prefs.filters.aiGeneratedEvidence = 'disclosed_only';
  prefs.country.lookupPlatformMetadata = false;

  const checked = new Set<string>();
  let modelRequests = 0;
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'fixture',
      getManifest: () => ({ version: '1.3.0' }),
      onMessage: { addListener() {} },
      sendMessage: ({ type, payload }: { type: string; payload: { posts?: PostCandidate[] } }, done: (response: unknown) => void) => {
        if (type === 'xalg:get_bootstrap') return done({ ok: true, prefs, tuples: [], prefsRevision: 1 });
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
    card('104', 'Is it fair to call this “Generated with Midjourney”?', photo) + '</div>';

  try {
    await import('../src/content/timeline-app');
    await vi.waitFor(() => expect(checked.size).toBe(4));
    expect(document.querySelector('#post-102')?.hasAttribute('data-xa-hidden')).toBe(false);
    document.querySelector('#lazy')!.setAttribute('src', 'https://pbs.twimg.com/media/second?format=jpg');
    await vi.waitFor(() => {
      expect(document.querySelector('#post-101')?.getAttribute('data-xa-hidden')).toBe('1');
      expect(document.querySelector('#post-102')?.getAttribute('data-xa-hidden')).toBe('1');
    }, { timeout: 3000 });
    expect(document.querySelector('#post-103')?.hasAttribute('data-xa-hidden')).toBe(false);
    expect(document.querySelector('#post-104')?.hasAttribute('data-xa-hidden')).toBe(false);
    expect(modelRequests).toBe(0);
  } finally {
    vi.unstubAllGlobals();
  }
});
