import type { AiDetectionResult } from '../ml/ai-content';
import { identifyMediaTile, type MediaTileIdentity } from '../ml/search-media';
import { sendBg } from './page-bridge';

const tiles = 'a[href*="/status/"][href*="/photo/"]';
const hidden = 'data-xa-media-grid-hidden';
const traceAttribute = 'data-xa-ai-trace';
const backoff = 5_000;

export function isSearchMediaGrid(location: Pick<Location, 'pathname' | 'search'>) {
  return location.pathname === '/search' && new URLSearchParams(location.search).get('f') === 'media';
}

function readTile(link: HTMLAnchorElement) {
  if (link.closest('[data-testid="tweet"], [role="dialog"]')) return null;
  const image = link.querySelector<HTMLImageElement>('img[src*="pbs.twimg.com/media/"]');
  return image && identifyMediaTile(link.getAttribute('href') ?? '', image.currentSrc || image.src);
}

export function createMediaGridController(session: string, allowScan: () => boolean, diagnostics: () => boolean) {
  let generation = 0;
  let timer: number | undefined;
  let inFlight = false;
  let deferUntil = 0;
  let checked = new WeakMap<HTMLAnchorElement, { key: string; retryAt: number; retry: boolean }>();
  const scope = () => session + ':media:' + generation;

  function schedule(delay = 150) {
    if (!allowScan() || timer !== undefined || inFlight) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      void scan();
    }, delay);
  }

  async function scan() {
    if (!allowScan()) return;
    if (performance.now() < deferUntil) {
      schedule(deferUntil - performance.now());
      return;
    }
    const current = generation;
    const mounted = document.querySelectorAll<HTMLAnchorElement>('main ' + tiles);
    const batch = new Map<string, MediaTileIdentity>();
    const links: Array<{ link: HTMLAnchorElement; identity: MediaTileIdentity; href: string }> = [];
    const now = Date.now();
    let nextRetry = Number.POSITIVE_INFINITY;
    for (const link of mounted) {
      const identity = readTile(link);
      if (!identity) continue;
      const href = link.getAttribute('href')!;
      const key = href + identity.url;
      const previous = checked.get(link);
      if (previous && previous.key !== key) {
        link.removeAttribute(hidden);
        link.removeAttribute(traceAttribute);
      }
      const rect = link.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > innerHeight) continue;
      if (previous?.key === key && previous.retryAt > now) {
        if (previous.retry) nextRetry = Math.min(nextRetry, previous.retryAt);
        continue;
      }
      batch.set(identity.id + identity.url, identity);
      links.push({ link, identity, href });
      if (batch.size === 2) break;
    }
    if (!batch.size) {
      if (Number.isFinite(nextRetry)) schedule(nextRetry - now);
      return;
    }
    inFlight = true;
    type Reply = {
      ok?: boolean;
      matches?: Array<{ id: string; reason: string }>;
      gridChecked?: string[];
      gridNeural?: string[];
      imageTrace?: AiDetectionResult['imageTrace'];
      outcomes?: AiDetectionResult['outcomes'];
      logged?: string[];
    };
    const request = (mediaTiles: MediaTileIdentity[], gridHardOnly = false) => sendBg<Reply>(
      'xalg:evaluate_ai_content', { detector: 'image', scope: scope(), mediaTiles, gridHardOnly },
    );
    const apply = (result: Reply, validLinks: typeof links) => {
      if (generation !== current || !allowScan()) return;
      const matches = new Map(result.matches?.map(({ id, reason }) => [id, reason]));
      for (const { link, identity, href } of validLinks) {
        if (!link.isConnected || link.getAttribute('href') !== href || readTile(link)?.url !== identity.url) continue;
        const reason = matches.get(identity.id);
        if (reason) link.setAttribute(hidden, reason);
        else link.removeAttribute(hidden);
        const retry = Boolean(result.gridChecked?.includes(identity.id) && /^Awaiting/i.test(reason ?? ''));
        checked.set(link, { key: href + identity.url, retryAt: Date.now() +
          (result.ok && result.gridChecked?.includes(identity.id) && !retry ? 60_000 : backoff), retry });
        if (diagnostics()) link.setAttribute(traceAttribute, JSON.stringify({
          id: identity.id, hidden: Boolean(reason), reason, images: result.imageTrace?.filter((row) => row.id === identity.id),
          outcome: result.outcomes?.find((row) => row.id === identity.id)?.outcome, known: result.gridChecked?.includes(identity.id),
          logged: result.logged?.includes(identity.id),
        }));
      }
    };
    try {
      // Apply hard country/account decisions without waiting for a neural job.
      const hard = await request([...batch.values()], true);
      apply(hard, links);
      if (generation !== current || !allowScan() || !hard.gridNeural?.length) return;
      const admitted = new Set(hard.gridNeural);
      const activeLinks = links.filter(({ identity, href, link }) =>
        admitted.has(identity.id) && link.isConnected && link.getAttribute('href') === href && readTile(link)?.url === identity.url,
      );
      if (!activeLinks.length) return;
      const neural = await request(activeLinks.map(({ identity }) => identity));
      apply(neural, activeLinks);
    } catch {
      for (const { link, href, identity } of links) checked.set(link, { key: href + identity.url, retryAt: Date.now() + backoff, retry: false });
    } finally {
      inFlight = false;
      schedule(500);
    }
  }

  return {
    schedule,
    scroll() {
      if (!allowScan()) return;
      deferUntil = performance.now() + 200;
      schedule();
    },
    refreshLocations() {
      if (!allowScan()) return;
      checked = new WeakMap();
      schedule();
    },
    reset() {
      if (inFlight) void sendBg('xalg:cancel_ai_content', { scope: scope() });
      generation++;
      checked = new WeakMap();
      window.clearTimeout(timer);
      timer = undefined;
      for (const link of document.querySelectorAll('[' + hidden + ']')) {
        link.removeAttribute(hidden);
        link.removeAttribute(traceAttribute);
      }
      schedule();
    },
  };
}
