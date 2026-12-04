// Alternate the pinned image and text graphs with the same inputs in fresh Node
// WASM processes. No browser, network, tokenization, or image decoding involved.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [imagePath, textPath, policy] = process.argv.slice(2);
if (!imagePath || !textPath) throw new Error('Usage: node scripts/bench-ai-residency.mjs <image.onnx> <text.onnx>');
const hashes = {
  image: '6e2d9fb000bcbd1552c7cdb719d8e5fdf378a589c7f56ad391808537c6aac832',
  text: 'a1ff8a917090467375ceaf47667459e431217d5691df463c57b7194624f3ff79',
};
if (policy) {
  if (!['one', 'two'].includes(policy)) throw new Error('Unknown residency policy');
  const { env, InferenceSession, Tensor } = await import('onnxruntime-web/wasm');
  env.wasm.numThreads = 1;
  const sessions = new Map(), runs = [];
  const imageValues = Float32Array.from({ length: 3 * 224 * 224 }, (_, i) => (i % 257) / 65 - 2);
  const tokenIds = BigInt64Array.from({ length: 64 }, (_, i) => BigInt(100 + i % 20));
  const mask = new BigInt64Array(64).fill(1n);
  const readModel = async (kind) => {
    const bytes = await readFile(kind === 'image' ? imagePath : textPath);
    if (createHash('sha256').update(bytes).digest('hex') !== hashes[kind]) throw new Error('Wrong model: ' + kind);
    return bytes;
  };
  // Validate inputs before timing. Re-read files for each cold session so the
  // benchmark doesn't permanently retain both byte buffers alongside sessions.
  await readModel('image');
  await readModel('text');
  const begin = performance.now();
  try {
    for (const kind of ['image', 'text', 'image', 'text', 'image', 'text']) {
      let session = sessions.get(kind);
      let loadMs = 0;
      const loaded = !session;
      if (!session) {
        const loadStart = performance.now();
        if (policy === 'one') {
          for (const other of sessions.values()) await other.release();
          sessions.clear();
        }
        session = await InferenceSession.create(await readModel(kind), { executionProviders: ['wasm'] });
        sessions.set(kind, session);
        loadMs = performance.now() - loadStart;
      }
      const feeds = kind === 'image' ? { [session.inputNames[0]]: new Tensor('float32', imageValues, [1, 3, 224, 224]) } :
        { input_ids: new Tensor('int64', tokenIds, [1, 64]), attention_mask: new Tensor('int64', mask, [1, 64]) };
      const runStart = performance.now();
      try {
        const outputs = await session.run(feeds);
        const runMs = performance.now() - runStart;
        const logits = Array.from(outputs[session.outputNames[0]].data);
        Object.values(outputs).forEach((output) => output.dispose());
        runs.push({ kind, loaded, loadMs, runMs, logits, rssMiB: process.memoryUsage.rss() / 2 ** 20 });
      } finally {
        Object.values(feeds).forEach((input) => input.dispose());
      }
    }
  } finally {
    for (const session of sessions.values()) await session.release();
  }
  console.log(JSON.stringify({ policy, elapsedMs: performance.now() - begin,
    peakRssMiB: process.resourceUsage().maxRSS / 1024, runs }));
} else {
  const samples = [];
  for (const mode of ['one', 'two', 'two', 'one', 'one', 'two']) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), imagePath, textPath, mode], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr || String(r.error ?? r.signal));
    samples.push(JSON.parse(r.stdout));
  }
  const median = (v) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];
  const reference = samples[0].runs;
  console.log(JSON.stringify({ hashes, rssIncludesWholeNodeProcess: true, results: ['one', 'two'].map((policy) => {
    const group = samples.filter((s) => s.policy === policy);
    return {
      policy, medianElapsedMs: median(group.map((s) => s.elapsedMs)),
      medianPeakRssMiB: median(group.map((s) => s.peakRssMiB)),
      medianMaxSampledRssMiB: median(group.map((s) => Math.max(...s.runs.map((r) => r.rssMiB)))),
      sessionsCreated: group[0].runs.filter((r) => r.loaded).length,
      maxLogitDiff: Math.max(...group.flatMap((s) => s.runs.flatMap((r, i) =>
        r.logits.map((v, j) => Math.abs(v - reference[i].logits[j]))))),
    };
  }), samples }, null, 2));
}
