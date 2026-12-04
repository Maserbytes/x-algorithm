// Direct ONNX Runtime Web WASM in Node, using the shipped model bytes. Synthetic
// tensors control inputs, not label accuracy. No browser, network, or decoding.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const [imagePath, textPath, kind, threadValue] = process.argv.slice(2);
if (!imagePath || !textPath) throw new Error('Usage: node scripts/bench-ai-threads.mjs <pinned image.onnx> <pinned text.onnx>');
const hashes = {
  image: '6e2d9fb000bcbd1552c7cdb719d8e5fdf378a589c7f56ad391808537c6aac832',
  text: 'a1ff8a917090467375ceaf47667459e431217d5691df463c57b7194624f3ff79',
};
const cases = [1, 2, 4];
const usedMs = (start) => {
  const t = process.cpuUsage(start);
  return (t.user + t.system) / 1000;
};
const rss = () => process.memoryUsage.rss() / 2 ** 20;
const exact = (v) => Number(v.toFixed(5));
if (kind) {
  const threads = Number(threadValue);
  if (!Object.hasOwn(hashes, kind) || !cases.includes(threads)) throw new Error('Unsupported model/thread setting');
  const bytes = await readFile(kind === 'image' ? imagePath : textPath);
  if (createHash('sha256').update(bytes).digest('hex') !== hashes[kind]) throw new Error('Incorrect ONNX bytes: ' + kind);
  const { env, InferenceSession, Tensor } = await import('onnxruntime-web');
  env.wasm.numThreads = threads;
  const beforeSession = performance.now(), cpuStart = process.cpuUsage();
  const session = await InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  const setupMs = performance.now() - beforeSession, setupCpuMs = usedMs(cpuStart);
  const loadedRssMiB = rss();
  process.report.excludeEnv = true;
  process.report.excludeNetwork = true;
  const workers = process.report.getReport().workers.length;
  const feed = (index) => {
    if (kind === 'image') {
      const values = Float32Array.from({ length: 3 * 224 * 224 }, (_, i) => ((i * (index + 1)) % 257) / 65 - 2);
      return { [session.inputNames[0]]: new Tensor('float32', values, [1, 3, 224, 224]) };
    }
    const seq = 128;
    return {
      input_ids: new Tensor('int64', BigInt64Array.from({ length: seq }, (_, i) => BigInt(100 + (i + index) % 35)), [1, seq]),
      attention_mask: new Tensor('int64', new BigInt64Array(seq).fill(1n), [1, seq]),
    };
  };
  const expectedRuns = 4, runs = [];
  try {
    for (let i = 0; i < expectedRuns; i++) {
      const feeds = feed(i);
      try {
        const t0 = performance.now(), cpu = process.cpuUsage();
        const results = await session.run(feeds);
        const wallMs = performance.now() - t0, cpuMs = usedMs(cpu);
        const output = results[session.outputNames[0]];
        try {
          const logits = [...output.data];
          if (logits.length !== 2 || !logits.every(Number.isFinite)) throw new Error('Invalid logits');
          const positive = kind === 'image' ? 0 : 1;
          const score = 1 / (1 + Math.exp(logits[1 - positive] - logits[positive]));
          runs.push({ wallMs, cpuMs, rssMiB: rss(), logits, decision: score >= (kind === 'image' ? 0.96 : 0.98) });
        } finally {
          Object.values(results).forEach((tensor) => tensor.dispose());
        }
      } finally {
        Object.values(feeds).forEach((tensor) => tensor.dispose());
      }
    }
  } finally {
    await session.release();
  }
  console.log(JSON.stringify({ kind, threads, effectiveThreads: env.wasm.numThreads, workers, setupMs,
    setupCpuMs, loadedRssMiB, peakRssMiB: process.resourceUsage().maxRSS / 1024, runs }));
} else {
  const samples = [], skipped = [];
  for (let round = 0; round < cases.length; round++) {
    for (const detector of round % 2 ? ['text', 'image'] : ['image', 'text']) {
      for (let offset = 0; offset < cases.length; offset++) {
        const threads = cases[(round + offset) % cases.length];
        if (skipped.some((item) => item.kind === detector && item.threads === threads)) continue;
        const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), imagePath, textPath, detector, String(threads)],
          { encoding: 'utf8', timeout: 60_000 });
        if (run.status !== 0) {
          const reason = run.stderr.split('\n').filter((line) => /^([A-Za-z]*Error:|Error \[)/.test(line))
            .map((line) => line.slice(0, 400)).slice(0, 3).join('\n') ||
            String(run.error ?? run.signal ?? 'Child process unsuccessful');

          if (threads === 1) throw Error(reason);
          skipped.push({ kind: detector, threads, reason });
        } else {
          samples.push(JSON.parse(run.stdout));
        }
      }
    }
  }
  const median = (list) => {
    const a = [...list].sort((x, y) => x - y);
    return exact((a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2);
  };
  console.log(JSON.stringify({ environment: 'Node WASM direct; fresh processes, synthetic tensors',
    cores: availableParallelism(), hashes, skipped, metrics: Object.keys(hashes).flatMap((kind) => {
      const baseline = samples.find((s) => s.kind === kind && s.threads === 1);
      return cases.flatMap((threads) => {
        const group = samples.filter((s) => s.kind === kind && s.threads === threads);
        if (!group.length) return [];
        return [{
          kind, requestedThreads: threads, effectiveThreads: [...new Set(group.map((s) => s.effectiveThreads))],
          nodeWorkersAtLoad: [...new Set(group.map((s) => s.workers))], trials: group.length,
          setupMedianMs: median(group.map((s) => s.setupMs)),
          setupMedianCpuMs: median(group.map((s) => s.setupCpuMs)),
          firstMedianMs: median(group.map((s) => s.runs[0].wallMs)),
          warmMedianMs: median(group.flatMap((s) => s.runs.slice(1).map((r) => r.wallMs))),
          warmMedianCpuMs: median(group.flatMap((s) => s.runs.slice(1).map((r) => r.cpuMs))),
          peakMedianRssMiB: median(group.map((s) => s.peakRssMiB)),
          maxLogitDelta: Math.max(...group.flatMap((s) =>
            s.runs.flatMap((r, i) => r.logits.map((val, j) => Math.abs(val - baseline.runs[i].logits[j]))))),
          decisionsMatchingSingleThread: group.every((s) => s.runs.every((r, i) => r.decision === baseline.runs[i].decision)),
        }];
      });
    }), samples }, null, 2));
}
