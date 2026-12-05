const TWEET = '[data-testid="tweet"]';
const MARKS = ['data-xa-hidden', 'data-xa-frozen'] as const;

export type TimelineTraceSummary = {
  active: boolean;
  ms: number;
  frames: number;
  slowFrames: number;
  inserted: number;
  removed: number;
  recycled: number;
  visibilityChanges: number;
  reversals: number;
  reversalPaths: Record<string, number>;
  scrollReversals: number;
  layoutShifts: number;
  stationaryLayoutShifts: number;
  mutationBatches: number;
  snapshots: number;
  restores: number;
  automaticUpdatesHeld: number;
  paginationRequests: number;
  manualRequests: number;
  unclassifiedRequests: number;
};

/** On-demand, bounded, aggregate-only instrumentation. No post text or IDs leave this function. */
export function beginTimelineTrace(identity: (article: HTMLElement) => string | null, duration = 20_000) {
  const started = performance.now();
  let last = started;
  let lastY = window.scrollY;
  let direction = 0;
  let lastScroll = -Infinity;
  const identities = new WeakMap<HTMLElement, string>();
  const visibility = new WeakMap<HTMLElement, { id: string; hidden: boolean; at: number; cause: string }>();
  const writes = new WeakMap<HTMLElement, { hidden: boolean; cause: string }>();
  const summary: TimelineTraceSummary = {
    active: true, ms: 0, frames: 0, slowFrames: 0, inserted: 0, removed: 0, recycled: 0,
    visibilityChanges: 0, reversals: 0, reversalPaths: {}, scrollReversals: 0, layoutShifts: 0,
    stationaryLayoutShifts: 0, mutationBatches: 0, snapshots: 0, restores: 0, automaticUpdatesHeld: 0,
    paginationRequests: 0, manualRequests: 0, unclassifiedRequests: 0,
  };
  function observeIdentity(article: HTMLElement) {
    const id = identity(article);
    if (!id) return null;
    const previous = identities.get(article);
    if (previous && previous !== id) summary.recycled++;
    identities.set(article, id);
    return id;
  }
  const root = document.querySelector('[data-testid="primaryColumn"]') ?? document.documentElement;
  root.querySelectorAll<HTMLElement>(TWEET).forEach(observeIdentity);
  const mutations = new MutationObserver((records) => {
    summary.mutationBatches++;
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          const cards = node.matches(TWEET) ? [node] : Array.from(node.querySelectorAll<HTMLElement>(TWEET));
          summary.inserted += cards.length;
          cards.forEach(observeIdentity);
        }
        for (const node of record.removedNodes) {
          if (node instanceof HTMLElement) summary.removed += node.matches(TWEET) ? 1 : node.querySelectorAll(TWEET).length;
        }
      } else if (record.target instanceof HTMLElement) {
        const article = record.target.closest<HTMLElement>(TWEET);
        if (!article) continue;
        const id = observeIdentity(article);
        if (!id || !MARKS.some(mark => mark === record.attributeName)) continue;
        const hidden = article.hasAttribute('data-xa-hidden') || article.hasAttribute('data-xa-frozen');
        const at = performance.now(), previous = visibility.get(article);
        if (previous?.id === id && previous.hidden === hidden) continue;
        if (!previous && Boolean(record.oldValue) === hidden) continue;
        const write = writes.get(article);
        writes.delete(article);
        const cause = write?.hidden === hidden ? write.cause : 'unattributed';
        summary.visibilityChanges++;
        if (previous?.id === id && at - previous.at < 1000) {
          summary.reversals++;
          const path = previous.cause + ' to ' + cause;
          summary.reversalPaths[path] = (summary.reversalPaths[path] ?? 0) + 1;
        }
        visibility.set(article, { id, hidden, at, cause });
      }
    }
  });
  mutations.observe(root, { childList: true, subtree: true, attributes: true,
    attributeOldValue: true, attributeFilter: [...MARKS, 'href'] });
  const layout = typeof PerformanceObserver === 'undefined' ? null : new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries()) {
      summary.layoutShifts++;
      const hadInput = (entry as PerformanceEntry & { hadRecentInput?: boolean }).hadRecentInput;
      if (!hadInput && entry.startTime - lastScroll > 250) summary.stationaryLayoutShifts++;
    }
  });
  try { layout?.observe({ type: 'layout-shift' }); } catch { /* browser does not expose layout shifts */ }
  const finish = () => {
    if (!summary.active) return;
    summary.active = false;
    summary.ms = Math.round(performance.now() - started);
    mutations.disconnect();
    layout?.disconnect();
    window.cancelAnimationFrame(raf);
    window.clearTimeout(timer);
  };
  function frame(at: number) {
    if (!summary.active) return;
    summary.frames++;
    if (at - last > 50) summary.slowFrames++;
    const y = window.scrollY, delta = y - lastY;
    if (Math.abs(delta) > 8) {
      const next = Math.sign(delta);
      if (direction && next !== direction && at - lastScroll < 180) summary.scrollReversals++;
      direction = next;
      lastScroll = at;
    }
    lastY = y;
    last = at;
    raf = window.requestAnimationFrame(frame);
  }
  let raf = window.requestAnimationFrame(frame);
  const timer = window.setTimeout(finish, duration);
  return {
    finish,
    noteVisibilityWrite(article: HTMLElement, hidden: boolean, cause: string) {
      if (summary.active) writes.set(article, { hidden, cause });
    },
    count(event: 'snapshots' | 'restores' | 'automaticUpdatesHeld' | 'paginationRequests' | 'manualRequests' | 'unclassifiedRequests') { if (summary.active) summary[event]++; },
    snapshot(): TimelineTraceSummary {
      return { ...summary, reversalPaths: { ...summary.reversalPaths }, ms: summary.active ? Math.round(performance.now() - started) : summary.ms };
    },
  };
}
