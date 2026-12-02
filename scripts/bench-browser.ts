import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchExtensionHarness, type FixtureTweetSpec, type TimelinePageBatch } from '../tests/browser/x-harness.ts';

function buildDataset(mode: 'warm' | 'cold') {
  const batches: TimelinePageBatch[] = [];
  const aboutResponses: Record<string, { status: number; accountId: string; accountBasedIn: string | null; locationAccurate: boolean; delayMs?: number }> = {};

  for (let p = 0; p < 4; p++) {
    const tweets: FixtureTweetSpec[] = [];
    for (let i = 0; i < 20; i++) {
      const idx = p * 20 + i;
      const id = String(100000 + idx);
      const isIndia = i % 4 === 0;
      const isCold = mode === 'cold' ? (p === 0 ? i >= 2 : true) : (p === 3 && i >= 10);
      const handle = isCold ? `cold_${idx}` : isIndia ? `in_user_${idx}` : `jp_user_${idx}`;
      const country = isIndia ? 'India' : 'Japan';
      aboutResponses[handle] = {
        status: 200,
        accountId: String(90000 + idx),
        accountBasedIn: country,
        locationAccurate: true,
        delayMs: isCold ? 30 : 10,
      };
      tweets.push({
        id,
        authorId: String(90000 + idx),
        handle,
        text: `Post ${idx} from ${handle} discussing distributed systems and photography.`,
        country,
        hasMedia: i % 3 === 0 ? 'photo' : undefined,
      });
    }
    batches.push({
      cursor: p === 0 ? null : `cur_${p}`,
      nextCursor: p < 3 ? `cur_${p + 1}` : null,
      terminated: p === 3,
      tweets,
    });
  }
  return { batches, aboutResponses };
}

async function runScenario(label: string, mode: 'warm' | 'cold', extDir: string | null) {
  const { batches, aboutResponses } = buildDataset(mode);
  const h = await launchExtensionHarness(extDir, {
    batchesByOp: { HomeTimeline: batches },
    aboutResponses,
    htmlOptions: { transport: 'fetch', recycleDom: true, pageDelayMs: 10, engagementTicks: true },
  });

  try {
    if (extDir) {
      await h.setPreferences({
        filterEnabled: true,
        engine: { diagnosticsEnabled: true },
        country: {
          excludedCodes: ['IN'],
          requireConfirmedLocation: true,
          lookupPlatformMetadata: true,
        },
      });
      if (mode === 'warm') {
        const warmSeed: Array<{ accountId: string; handle: string; accountBasedIn: string }> = [];
        for (const b of batches) {
          for (const t of b.tweets) {
            if (!t.handle.startsWith('cold_')) {
              warmSeed.push({ accountId: t.authorId, handle: t.handle, accountBasedIn: t.country! });
            }
          }
        }
        await h.seedGeoCache(warmSeed);
      } else {
        await h.seedGeoCache(
          batches[0]!.tweets.slice(0, 2).map((t) => ({ accountId: t.authorId, handle: t.handle, accountBasedIn: t.country! }))
        );
      }
    }

    const tNav0 = performance.now();
    await h.page.goto('https://x.com/home', { waitUntil: 'domcontentloaded' });
    await h.page.waitForFunction(() => (window as any).__xMockStats?.firstPaintMs !== null, null, { timeout: 10000 });
    await h.page.waitForTimeout(450);

    const initialMetrics = await h.page.evaluate(() => {
      const stats = (window as any).__xMockStats;
      const articles = Array.from(document.querySelectorAll<HTMLElement>('article[data-testid="tweet"]'));
      const visibleBlocked = articles.filter((a) => {
        const handle = a.getAttribute('data-fixture-handle') || '';
        const cs = getComputedStyle(a);
        return handle.startsWith('in_user_') && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      }).length;
      const visibleAllowed = articles.filter((a) => {
        const cs = getComputedStyle(a);
        return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      }).length;
      return {
        firstPaintMs: Math.round(stats.firstPaintMs),
        timelineRequests: stats.timelineRequests,
        renderedCount: stats.renderedIds.length,
        visibleBlockedAtStart: visibleBlocked,
        totalVisibleAtStart: visibleAllowed,
        loadingLoops: stats.loadingLoops,
      };
    });

    const tScroll0 = performance.now();
    for (let s = 0; s < 5; s++) {
      await h.page.evaluate(() => window.scrollBy(0, 1200));
      await h.page.waitForTimeout(300);
    }
    const scrollDurationMs = Math.round(performance.now() - tScroll0);

    const afterScroll = await h.page.evaluate(() => {
      const stats = (window as any).__xMockStats;
      const articles = Array.from(document.querySelectorAll<HTMLElement>('article[data-testid="tweet"]'));
      const visibleBlocked = articles.filter((a) => {
        const handle = a.getAttribute('data-fixture-handle') || '';
        const cs = getComputedStyle(a);
        return handle.startsWith('in_user_') && cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
      }).length;
      const pendingBlank = articles.filter((a) => {
        const cs = getComputedStyle(a);
        return cs.display !== 'none' && (cs.visibility === 'hidden' || cs.opacity === '0');
      }).length;
      return {
        timelineRequests: stats.timelineRequests,
        renderedCount: stats.renderedIds.length,
        recycledReuses: stats.recycledReuses,
        loadingLoops: stats.loadingLoops,
        visibleBlockedAfterScroll: visibleBlocked,
        pendingBlankSlots: pendingBlank,
        avgTimelineLatencyMs: stats.timelineLatencies.length
          ? Math.round((stats.timelineLatencies.reduce((a: number, b: number) => a + b, 0) / stats.timelineLatencies.length) * 100) / 100
          : 0,
      };
    });

    let diagnostics: any = null;
    if (extDir) {
      diagnostics = await h.page.evaluate(() => (window as any).__xAlgorithmDiagnostics?.snapshot?.() ?? null);
    }

    const totalElapsedMs = Math.round(performance.now() - tNav0);
    console.log(JSON.stringify({
      label,
      mode,
      totalElapsedMs,
      scrollDurationMs,
      initialMetrics,
      afterScroll,
      aboutCalls: h.aboutCallLog.length,
      timelineCalls: h.timelineCallLog.length,
      diagnostics,
    }, null, 2));
  } finally {
    await h.cleanup();
  }
}

const target = process.argv[2] || 'baseline';
if (target === 'baseline') {
  await runScenario('disabled', 'warm', null);
  const tmp128 = fs.mkdtempSync(path.join(os.tmpdir(), 'xalg-128-'));
  try {
    execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -Path 'D:\\x-algorithm\\release\\x-algorithm-1.2.8-chrome-edge-desktop.zip' -DestinationPath '${tmp128}' -Force`]);
    await runScenario('v1.2.8', 'warm', tmp128);
    await runScenario('v1.2.8', 'cold', tmp128);
  } finally {
    fs.rmSync(tmp128, { recursive: true, force: true });
  }
} else if (target === 'v1.3.0') {
  await runScenario('disabled', 'warm', null);
  await runScenario('v1.3.0', 'warm', 'D:\\x-algorithm\\dist');
  await runScenario('v1.3.0', 'cold', 'D:\\x-algorithm\\dist');
}
