// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { beginTimelineTrace } from '../src/diagnostics/timeline-trace';

it('records repeat visibility changes, recycling, and DOM churn without exposing post IDs', async () => {
  document.body.innerHTML = '<main data-testid="primaryColumn"><article data-testid="tweet"><a href="/sample/status/101">post</a></article></main>';
  const article = document.querySelector('article')!;
  const link = article.querySelector('a')!;
  const trace = beginTimelineTrace((card) => card.querySelector('a')?.pathname.split('/').at(-1) ?? null);
  try {
    trace.noteVisibilityWrite(article, true, 'country-hide');
    article.setAttribute('data-xa-hidden', '1');
    await Promise.resolve();
    trace.noteVisibilityWrite(article, false, 'hard-cleared');
    article.removeAttribute('data-xa-hidden');
    await Promise.resolve();
    link.href = '/sample/status/102';
    await Promise.resolve();
    const next = article.cloneNode(true);
    article.after(next);
    article.remove();
    await Promise.resolve();
    trace.count('snapshots');
    trace.count('restores');
    expect(trace.snapshot()).toMatchObject({ visibilityChanges: 2, reversals: 1, recycled: 1, inserted: 1, removed: 1, snapshots: 1, restores: 1 });
    expect(trace.snapshot().reversalPaths).toEqual({ 'country-hide to hard-cleared': 1 });
    expect(trace.snapshot()).not.toHaveProperty('posts');
  } finally {
    trace.finish();
  }
});
