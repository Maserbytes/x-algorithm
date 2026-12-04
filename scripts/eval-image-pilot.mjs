// Local, labeled, paired image evaluation. Never fetches assets or runs on a live feed.
// Usage: node scripts/eval-image-pilot.mjs MODEL.onnx PROCESSOR_DIR MANIFEST.json IMAGE_DIR [tamarillo|pe-core|gpttrace|detectra] [default|all|extended|disabled|ort] [NODE_THREADS]
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { AutoProcessor, RawImage, env as transformersEnv } from '@huggingface/transformers';
import sharp from 'sharp';

const [modelPath, processorDir, manifestPath, imageDir, profile = 'tamarillo', graphOptimizationLevel = 'default', nodeThreads] = process.argv.slice(2);
if (!['default', 'all', 'extended', 'disabled', 'ort'].includes(graphOptimizationLevel)) throw Error('Unknown graph optimization level');
if (!['tamarillo', 'pe-core', 'gpttrace', 'detectra'].includes(profile)) throw Error('Unknown detector profile');
if (![modelPath, processorDir, manifestPath, imageDir].every(Boolean)) {
  throw Error('Usage: node scripts/eval-image-pilot.mjs MODEL.onnx PROCESSOR_DIR MANIFEST.json IMAGE_DIR [tamarillo|pe-core|gpttrace|detectra] [default|all|extended|disabled|ort] [NODE_THREADS]');
}
const hash = (data) => createHash('sha256').update(data).digest('hex');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const entries = [...manifest].sort((a, b) => a.sha256.localeCompare(b.sha256));
if (new Set(entries.map((row) => row.id)).size !== entries.length) throw Error('Duplicate manifest IDs');
if (new Set(entries.map((row) => row.sha256)).size !== entries.length) throw Error('Duplicate source bytes');
const model = await readFile(modelPath);
const modelSha = hash(model);
const isDetectra = profile === 'detectra';
if (isDetectra && modelSha !== '1414b9aafaa01a644ed706224973f09b53a1388282104409862df9893b1b962b') {
  throw Error('Expected the pinned Detectra v3 ONNX artifact');
}
if (profile === 'tamarillo') {
  const config = JSON.parse(await readFile(resolve(processorDir, 'config.json'), 'utf8'));
  if (config.id2label?.['0'] !== 'artificial' || config.id2label?.['1'] !== 'human') {
    throw Error('Unexpected label order');
  }
}
const threads = nodeThreads === undefined ? 1 : Number(nodeThreads);
if (![1, 2, 4].includes(threads)) throw Error('Choose 1, 2, or 4 threads');
// The /wasm export is browser-targeted and does not launch Node worker threads.
const { InferenceSession, Tensor, env } = nodeThreads === undefined
  ? await import('onnxruntime-web/wasm') : await import('onnxruntime-web');
env.wasm.numThreads = threads;
transformersEnv.allowRemoteModels = false;
transformersEnv.useFSCache = false;
const beforeProcessor = performance.now();
const processor = profile === 'tamarillo' ? await AutoProcessor.from_pretrained(resolve(processorDir)) : null;
const processorLoadMs = performance.now() - beforeProcessor;
const beforeSession = performance.now();
const session = await InferenceSession.create(model, {
  executionProviders: ['wasm'],
  ...(graphOptimizationLevel === 'ort' ? { extra: { session: { load_model_format: 'ORT' } } } :
    graphOptimizationLevel === 'default' ? {} : { graphOptimizationLevel }),
});
const sessionMs = performance.now() - beforeSession;
const threshold = isDetectra ? 0.65 : 0.96;
const ambiguousThreshold = isDetectra ? 0.5 : 0.8;
const rows = [];

async function prepare(raw) {
  if (processor) {
    const { pixel_values } = await processor(raw);
    return { tensor: new Tensor('float32', pixel_values.data, pixel_values.dims), pixels: pixel_values };
  }
  const isGpttrace = profile === 'gpttrace';
  const resize = isGpttrace || isDetectra ? 440 : 256;
  const size = isGpttrace || isDetectra ? 384 : 256;
  const mean = isGpttrace ? [0.4815, 0.4578, 0.4082] : isDetectra ? [0.485, 0.456, 0.406] : [0, 0, 0];
  const std = isGpttrace ? [0.2686, 0.2613, 0.2758] : isDetectra ? [0.229, 0.224, 0.225] : [1, 1, 1];
  const rgb = raw.rgb();
  const resizeOptions = { resample: isDetectra ? 'bilinear' : 2 };
  const resized = rgb.width <= rgb.height
    ? await rgb.resize(resize, null, resizeOptions)
    : await rgb.resize(null, resize, resizeOptions);
  const cropped = await resized.center_crop(size, size);
  const plane = size * size;
  const data = new Float32Array(3 * plane);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < plane; i++) {
      data[c * plane + i] = (cropped.data[3 * i + c] / 255 - mean[c]) / std[c];
    }
  }
  return { tensor: new Tensor('float32', data, [1, 3, size, size]), pixels: null };
}

try {
  for (const [index, entry] of entries.entries()) {
    if (!/^[a-z0-9_.-]+\.(?:jpeg|jpg|png)$/i.test(entry.file) || !['human', 'ai'].includes(entry.label)) {
      throw Error('Invalid manifest row ' + entry.id);
    }
    const original = await readFile(resolve(imageDir, entry.file));
    if (hash(original) !== entry.sha256) throw Error('Source bytes changed for ' + entry.id);
    for (const variant of index % 2 ? ['jpeg45', 'source'] : ['source', 'jpeg45']) {
      const inputBytes = variant === 'source' ? original : await sharp(original)
        .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 45 }).toBuffer();
      const preprocessStart = performance.now();
      const raw = await RawImage.fromBlob(new Blob([inputBytes]));
      const { tensor, pixels } = await prepare(raw);
      const preprocessMs = performance.now() - preprocessStart;
      try {
        const inferenceStart = performance.now();
        const result = await session.run({ [session.inputNames[0]]: tensor });
        const inferenceMs = performance.now() - inferenceStart;
        const logits = result[session.outputNames[0]];
        try {
          const singleLogit = profile === 'gpttrace' || isDetectra;
          if (logits.data.length !== (singleLogit ? 1 : 2) ||
              [...logits.data].some((v) => !Number.isFinite(v))) throw Error('Unexpected model outputs');
          const [ai, human = 0] = logits.data;
          const score = 1 / (1 + Math.exp(human - ai));
          rows.push({
            id: entry.id, label: entry.label, group: entry.group, variant,
            score, decision: score >= threshold ? 'likely' : score >= ambiguousThreshold ? 'ambiguous' : 'no_evidence',
            preprocessMs, inferenceMs,
          });
        } finally {
          logits.dispose();
        }
      } finally {
        tensor.dispose();
        pixels?.dispose();
      }
    }
  }
} finally {
  await session.release();
}
console.log(JSON.stringify({
  environment: 'Node WASM single thread; Transformers.js/Sharp Node image preprocessing',
  profile, graphOptimizationLevel, requestedThreads: threads, effectiveThreads: env.wasm.numThreads, sha256: modelSha, modelBytes: model.length, processorLoadMs, sessionMs, threshold,
  processPeakRssKiB: process.resourceUsage().maxRSS, rows,
}, null, 2));
