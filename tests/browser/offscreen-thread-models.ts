import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { setTimeout as pause } from 'node:timers/promises';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchExtensionHarness } from './x-harness.ts';
import type { QaThreads } from '../../src/ml/ai-content.ts';

type Detector = 'text' | 'image';
type Result = { kind: Detector; qa: QaThreads; timing: Record<string, number>; totalMs: number; outcome: string[] };
const graceComparison = process.argv.includes('--compare-grace');
const lifecycle = process.argv.includes('--lifecycle') || graceComparison;
const base = path.resolve(import.meta.dirname, '../../dist');
const root = mkdtempSync(path.join(os.tmpdir(), 'xalg-browser-thread-models-'));
const textSamples = [
  'The volunteers met early to clear leaves from the park path. They brought rakes from their homes and stopped for tea once it began to rain. A nearby shop offered a dry room to sort leftover gloves and bags before taking them to the next group.',
  'The museum opened a small room for a collection of weather diaries. Visitors can turn the pages through a glass panel, read the handwritten records from the oldest notebooks, and compare local snowfall with the more recent figures. The curator said the council plans to add a second display about river levels and the winters when skaters used the flooded fields behind the station.',
];
const photo = ['FLe9Yu1XsAMMw96', 'FTcq7-pWUAArBkA'];
const makePosts = (kind: Detector) => [0, 1].map((i) => ({
  id: String(991_000 + (kind === 'image' ? 10 : 0) + i),
  canonicalId: String(991_000 + (kind === 'image' ? 10 : 0) + i),
  authorHandle: 'thread_test_fixture', authorId: '991100',
  text: kind === 'text' ? textSamples[i] : '', language: kind === 'text' ? 'en' : 'und',
  textHash: String(i), formats: [kind === 'image' ? 'image' : 'text'], sources: ['for_you'],
  media: kind === 'image' ? [{ type: 'photo', id: photo[i], url: `https://pbs.twimg.com/media/${photo[i]}?format=jpg` }] : [],
}));

function processMemory(ids: number[]) {
  const pids = [...new Set(ids)].filter(id => Number.isSafeInteger(id) && id > 0);
  if (process.platform !== 'win32' || !pids.length) return null;
  const probe = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$p=@(Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue); ` +
    `[pscustomobject]@{count=$p.Count;workingSet=($p | Measure-Object WorkingSet64 -Sum).Sum;privateCommit=($p | Measure-Object PrivateMemorySize64 -Sum).Sum} | ConvertTo-Json -Compress`],
  { encoding: 'utf8', timeout: 10_000, windowsHide: true });
  if (probe.status !== 0) return null;
  try {
    const out = JSON.parse(probe.stdout);
    return { count: out.count, expected: pids.length, workingSetMiB: out.workingSet / 2 ** 20, privateCommitMiB: out.privateCommit / 2 ** 20 };
  } catch { return null; }
}

async function run(extension: string, profile: string, asked: 1 | 2, mode: string, trial: number, prime = false, shorten = false) {
  const h = await launchExtensionHarness(extension, { batchesByOp: {}, aboutResponses: {}, userDataDir: profile, blockModelDownloads: !prime });
  try {
    const p = await h.context.newPage();
    try {
      await p.goto(`chrome-extension://${h.extensionId}/popup.html`);
      if (prime) await h.setPreferences({ filters: { hideAiGeneratedContent: true, hideGiveaways: false, hideSuspectedAiSpam: false } });
      await h.page.goto('https://x.com/home');
      await h.page.bringToFront();
      const cdp = await h.context.browser()?.newBrowserCDPSession().catch(() => null);
      const processStats = async () => cdp?.send('SystemInfo.getProcessInfo').then(x => x.processInfo).catch(() => undefined);
      const idleMemory = processMemory((await processStats())?.map(x => x.id) ?? []);
      await h.page.evaluate(() => {
        // Lightweight foreground page timer, not a physical/laptop scroll test.
        const state = { active: true, frames: [] as number[] };
        Object.assign(window, { __xalgQaFrameState: state });
        let previous = 0;
        const watch = (ts: number) => {
          if (!state.active) return;
          if (previous) state.frames.push(ts - previous);
          previous = ts;
          requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
      });
      const before = await processStats();
      const samples: Result[] = [];
      for (const kind of (trial % 2 ? ['image', 'text'] : ['text', 'image']) as Detector[]) {
        for (let round = 0; round < (prime ? 1 : 3); round++) {
          const r = await p.evaluate(async ({ kind, posts, asked, shorten }) => {
            // The profile is disposable. Clear only final scores, not model files.
            const db = await new Promise<IDBDatabase>((resolve, reject) => {
              const req = indexedDB.open('XAlgorithmDB');
              req.onsuccess = () => resolve(req.result);
              req.onerror = () => reject(req.error);
            });
            try {
              if (db.objectStoreNames.contains('ai_scores')) {
                await new Promise<void>((resolve, reject) => {
                  const tx = db.transaction('ai_scores', 'readwrite');
                  tx.objectStore('ai_scores').clear();
                  tx.oncomplete = () => resolve();
                  tx.onerror = () => reject(tx.error);
                });
              }
            } finally { db.close(); }
            const t0 = performance.now();
            const response = await chrome.runtime.sendMessage({ type: 'xalg:evaluate_ai_content', payload: { detector: kind, posts, qaThreads: asked, ...(shorten ? { qaIdleGrace: 5000 } : {}) } });
            const totalMs = performance.now() - t0;
            const status = await chrome.runtime.sendMessage({ type: 'xalg:get_ai_status' });
            return { response, timing: status.detectors[kind]?.lastTiming, totalMs };
          }, { kind, posts: makePosts(kind), asked, shorten });
          const qa = r.response?.qaThreads as QaThreads | undefined;
          assert.ok(r.response?.ok && r.response.outcomes?.length === 2, JSON.stringify({ mode, trial, kind, round, r }));
          assert.ok(qa && qa.requested === asked && qa.scores.length === 2 && qa.scores.every(Number.isFinite), JSON.stringify({ mode, trial, kind, round, r }));
          assert.ok(r.response.outcomes.every((o: { outcome: string }) => !['failed', 'deferred'].includes(o.outcome)));
          assert.equal(r.timing.modelLoadMs > 0, round === 0, JSON.stringify(r.timing));
          samples.push({ kind, qa, timing: r.timing, totalMs: r.totalMs, outcome: r.response.outcomes.map((o: { outcome: string }) => o.outcome) });
        }
      }
      const after = await processStats();
      const beforeCPU = new Map(before?.map((entry: {id: number; cpuTime: number}) => [entry.id, entry.cpuTime]));
      const cpuSeconds = after && before?.length ? after.reduce((sum: number, entry: {id: number; cpuTime: number}) =>
        sum + Math.max(0, entry.cpuTime - Number(beforeCPU.get(entry.id) ?? 0)), 0) : null;
      const frames = await h.page.evaluate(() => {
        const state = (window as unknown as { __xalgQaFrameState: { active: boolean; frames: number[] } }).__xalgQaFrameState;
        state.active = false;
        return state.frames;
      });
      const sorted = [...frames].sort((l, r) => l - r);
      console.log('PACKAGED_WASM_TRIAL', JSON.stringify({
        mode, asked, trial, prime, samples,
        frameTimer: { count: frames.length, p95Ms: sorted[Math.floor(sorted.length * 0.95)] ?? null, over50: frames.filter(t => t > 50).length },
        observedChromeCpuSeconds: cpuSeconds, idleMemory,
        finalMemory: processMemory(after?.map(x => x.id) ?? []),
      }));
      if (lifecycle && !prime) {
        const sampleMemory = async (phase: string) => {
          const ps = await processStats();
          const targets = await cdp?.send('Target.getTargets').catch(() => undefined);
          const workerCount = targets?.targetInfos.filter(t =>
            t.type === 'worker' && t.url.startsWith(`chrome-extension://${h.extensionId}/assets/ml.worker-`)).length ?? null;
          console.log('BROWSER_IDLE_MEMORY', JSON.stringify({ phase, trial, shorten, lastDetector: samples.at(-1)?.kind,
            workerCount, memory: processMemory(ps?.map(x => x.id) ?? []) }));
        };
        await sampleMemory('last model resident');
        if (graceComparison) {
          await pause(58_000);
          await sampleMemory('58 seconds idle');
        } else {
          await pause(52_000);
          await sampleMemory('after model release');
          await pause(52_000);
          await sampleMemory('after worker termination');
        }
        const post = makePosts('text')[0]!;
        const resumed = await h.sendExtMessage('xalg:evaluate_ai_content', { detector: 'text', qaThreads: 1, ...(shorten ? { qaIdleGrace: 5000 } : {}), posts: [{
          ...post, id: '991900', canonicalId: '991900',
          text: post.text + ' This final measurement uses a distinct input after the idle period ended.',
        }] });
        const diagnostics = (await h.sendExtMessage('xalg:get_ai_status')).detectors.text;
        assert.ok(resumed?.ok && resumed.qaThreads?.scores.length === 1, JSON.stringify({ resumed, diagnostics }));
        assert.equal(diagnostics.lastTiming?.modelLoadReason, graceComparison && !shorten ? 'idle release' : 'empty worker',
          JSON.stringify({trial, shorten, diagnostics}));
        console.log('BROWSER_IDLE_RESUMED', JSON.stringify({trial, shorten, timing: diagnostics.lastTiming}));
      }
      await cdp?.detach().catch(() => {});
      return samples;
    } finally { await p.close(); }
  } finally { await h.cleanup(); }
}

try {
  for (const mode of ['stock', 'isolated']) {
    const extension = path.join(root, `extension-${mode}`);
    const profile = path.join(root, `profile-${mode}`);
    cpSync(base, extension, { recursive: true });
    const manifestPath = path.join(extension, 'manifest.json');
    if (mode === 'isolated') {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      manifest.cross_origin_opener_policy = { value: 'same-origin' };
      manifest.cross_origin_embedder_policy = { value: 'require-corp' };
      writeFileSync(manifestPath, JSON.stringify(manifest));
    }
    await run(extension, profile, 1, mode, -1, true);
    if (lifecycle) {
      const order = graceComparison ? [false, true, true, false] : [false, false];
      for (const [i, shorten] of order.entries()) await run(extension, profile, 1, mode, i, false, shorten);
      break;
    }
    const trials: Result[][] = [];
    for (const [i, asked] of ([1, 2, 2, 1, 2, 1, 1, 2] as const).entries()) {
      trials.push(await run(extension, profile, asked, mode, i));
      const anchor = trials[0]!;
      for (const sample of trials[i]!) {
        const ref = anchor.find(s => s.kind === sample.kind)!;
        assert.deepEqual(sample.outcome, ref.outcome, JSON.stringify({ mode, asked, kind: sample.kind, ref, sample }));
        assert.ok(sample.qa.scores.every((value, j) => Math.abs(value - ref.qa.scores[j]!) <= 1e-5),
          JSON.stringify({ mode, asked, kind: sample.kind, ref, sample }));
      }
      if (i === 1 && mode === 'stock' && trials[i]!.every(sample => sample.qa.effective !== 2 || !sample.qa.workerNames.some(name => name.includes('em-pthread')))) break;
    }
    const two = trials[1]!;
    const effectiveTwo = two.every(sample => sample.qa.effective === 2 && sample.qa.workerNames.some(name => name.includes('em-pthread')));
    console.log('PACKAGED_WASM_CONCLUSION', JSON.stringify({ mode, effectiveTwo, trialCount: trials.length }));
    if (effectiveTwo) break;
  }
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
