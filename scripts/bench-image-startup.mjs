// Offline architecture experiment with the exact pinned FP32 image detector.
// Fresh Node processes model WASM/session startup; no browser, download or decoding.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const sha = '6e2d9fb000bcbd1552c7cdb719d8e5fdf378a589c7f56ad391808537c6aac832';
const [path, mode] = process.argv.slice(2);
if (!path) throw new Error('Usage: node scripts/bench-image-startup.mjs <pinned model.onnx>');
if (mode) {
  const { InferenceSession, Tensor, env } = await import('onnxruntime-web/wasm');
  const model = await readFile(path);
  if (createHash('sha256').update(model).digest('hex') !== sha) throw new Error('Incorrect model bytes');
  env.wasm.numThreads = 1;
  const now = performance.now.bind(performance);
  const began = now();
  const session = await InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: mode });
  const sessionMs = now() - began;
  const count = 3 * 224 * 224;
  const input = new Tensor('float32', Float32Array.from({ length: count }, (_, i) => (i % 257) / 65 - 2), [1, 3, 224, 224]);
  const durations = [], logits = [];
  try {
    for (let j = 0; j < 4; j++) {
      const start = now();
      const outputs = await session.run({ [session.inputNames[0]]: input });
      durations.push(now() - start);
      const t = outputs[session.outputNames[0]];
      logits.push(...t.data);
      t.dispose();
    }
  } finally {
    input.dispose();
    await session.release();
  }
  console.log(JSON.stringify({ mode, sessionMs, firstInferenceMs: durations[0], warmMs: durations.slice(1),
    peakRssMiB: process.resourceUsage().maxRSS / 1024, logits }));
} else {
  const modes = ['all', 'extended', 'disabled'], samples = [];
  for (let round = 0; round < modes.length; round++) {
    for (let offset = 0; offset < modes.length; offset++) {
      const mode = modes[(round + offset) % modes.length];
      const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), path, mode], { encoding: 'utf8' });
      if (r.status !== 0) throw new Error(r.stderr || String(r.error ?? r.signal));
      samples.push(JSON.parse(r.stdout));
    }
  }
  const median = (values) => { const a = [...values].sort((a, b) => a - b); return a[Math.floor(a.length / 2)]; };
  const ref = samples[0].logits;
  console.log(JSON.stringify({ sha, environment: 'Node WASM; 1 thread; preprocessed synthetic tensor; 3 fresh processes per mode',
    results: modes.map((mode) => {
      const group = samples.filter((sample) => sample.mode === mode);
      return { mode, medianSessionMs: median(group.map((s) => s.sessionMs)),
        medianFirstInferenceMs: median(group.map((s) => s.firstInferenceMs)),
        medianWarmMs: median(group.flatMap((s) => s.warmMs)),
        medianPeakRssMiB: median(group.map((s) => s.peakRssMiB)),
        maxAbsLogitDiffVsAll: Math.max(...group.flatMap((s) => s.logits.map((v, i) => Math.abs(v - ref[i])))),
        samples: group };
    }) }, null, 2));
}
