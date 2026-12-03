// An offline CPU kernel benchmark for the pinned image graph. These deterministic
// tensors test scheduling and numerical parity, NOT detection quality or browser speed.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';

const expected = '6e2d9fb000bcbd1552c7cdb719d8e5fdf378a589c7f56ad391808537c6aac832';
const modelPath = process.argv[2];
if (!modelPath) throw new Error('Usage: node scripts/bench-image-kernel.mjs <pinned model.onnx>');
const model = await readFile(modelPath);
const sha256 = createHash('sha256').update(model).digest('hex');
if (sha256 !== expected) throw new Error('Expected the pinned X Algorithm FP32 image model.');
env.wasm.numThreads = 1;

const durations = new Map([[1, []], [2, []], [4, []]]);
const cpuDurations = new Map([[1, []], [2, []], [4, []]]);
const imageSize = 3 * 224 * 224;
const input = new Float32Array(4 * imageSize);
let seed = 21519;
for (let i = 0; i < input.length; i++) {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  input[i] = seed / 2 ** 30 - 2;
}
const sessionStart = performance.now();
const session = await InferenceSession.create(model, { executionProviders: ['wasm'] });
const sessionMs = performance.now() - sessionStart;
const firstStart = performance.now();
const run = async (count) => {
  const tensor = new Tensor('float32', input.subarray(0, count * imageSize), [count, 3, 224, 224]);
  try {
    const result = await session.run({ [session.inputNames[0]]: tensor });
    const output = result[session.outputNames[0]];
    try {
      return Array.from(output.data);
    } finally {
      output.dispose();
    }
  } finally {
    tensor.dispose();
  }
};
const reference = await run(1);
const firstInferenceMs = performance.now() - firstStart;
let maxAbsLogitDiff = 0;
try {
  // Warm every batch shape, then rotate order to reduce systematic timing bias.
  await run(2);
  await run(4);
  for (let round = 0; round < 6; round++) {
    for (let offset = 0; offset < 3; offset++) {
      const count = [1, 2, 4][(round + offset) % 3];
      const start = performance.now();
      const cpuStart = process.cpuUsage();
      const logits = await run(count);
      const cpu = process.cpuUsage(cpuStart);
      durations.get(count).push(performance.now() - start);
      cpuDurations.get(count).push((cpu.user + cpu.system) / 1_000);
      for (const [i, value] of reference.entries()) {
        maxAbsLogitDiff = Math.max(maxAbsLogitDiff, Math.abs(value - logits[i]));
      }
    }
  }
} finally {
  await session.release();
}
const median = (values) => {
  const ordered = [...values].sort((a, b) => a - b);
  return (ordered[(ordered.length - 1) >> 1] + ordered[ordered.length >> 1]) / 2;
};
console.log(JSON.stringify({
  environment: 'Node WASM; synthetic preprocessed tensors; one thread',
  sha256, sessionMs, firstInferenceMs, maxAbsLogitDiff,
  processPeakRssKiB: process.resourceUsage().maxRSS,
  warm: [...durations].map(([batch, samples]) => ({
    batch, samplesMs: samples, medianMs: median(samples), medianMsPerImage: median(samples) / batch,
    medianCpuMs: median(cpuDurations.get(batch)),
  })),
}, null, 2));
