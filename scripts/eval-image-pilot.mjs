// Local, labeled, paired image evaluation. Never fetches assets or runs on a live feed.
// Usage: node scripts/eval-image-pilot.mjs MODEL.onnx PROCESSOR_DIR MANIFEST.json IMAGE_DIR
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { AutoProcessor, RawImage, env as transformersEnv } from '@huggingface/transformers';
import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';
import sharp from 'sharp';

const [modelPath, processorDir, manifestPath, imageDir] = process.argv.slice(2);
if (![modelPath, processorDir, manifestPath, imageDir].every(Boolean)) {
  throw Error('Usage: node scripts/eval-image-pilot.mjs MODEL.onnx PROCESSOR_DIR MANIFEST.json IMAGE_DIR');
}
const hash = (data) => createHash('sha256').update(data).digest('hex');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const entries = [...manifest].sort((a, b) => a.sha256.localeCompare(b.sha256));
if (new Set(entries.map((row) => row.id)).size !== entries.length) throw Error('Duplicate manifest IDs');
if (new Set(entries.map((row) => row.sha256)).size !== entries.length) throw Error('Duplicate source bytes');
const model = await readFile(modelPath);
const config = JSON.parse(await readFile(resolve(processorDir, 'config.json'), 'utf8'));
if (config.id2label?.['0'] !== 'artificial' || config.id2label?.['1'] !== 'human') {
  throw Error('Unexpected label order');
}
env.wasm.numThreads = 1;
transformersEnv.allowRemoteModels = false;
transformersEnv.useFSCache = false;
const beforeProcessor = performance.now();
const processor = await AutoProcessor.from_pretrained(resolve(processorDir));
const processorLoadMs = performance.now() - beforeProcessor;
const beforeSession = performance.now();
const session = await InferenceSession.create(model, { executionProviders: ['wasm'] });
const sessionMs = performance.now() - beforeSession;
const threshold = 0.96;
const rows = [];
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
      const processed = await processor(raw);
      const tensor = new Tensor('float32', processed.pixel_values.data, processed.pixel_values.dims);
      const preprocessMs = performance.now() - preprocessStart;
      try {
        const inferenceStart = performance.now();
        const result = await session.run({ [session.inputNames[0]]: tensor });
        const inferenceMs = performance.now() - inferenceStart;
        const logits = result[session.outputNames[0]];
        try {
          const [ai, human] = logits.data;
          if (!Number.isFinite(ai) || !Number.isFinite(human)) throw Error('Invalid model outputs');
          const score = 1 / (1 + Math.exp(human - ai));
          rows.push({
            id: entry.id, label: entry.label, group: entry.group, variant,
            score, decision: score >= threshold ? 'likely' : score >= 0.8 ? 'ambiguous' : 'no_evidence',
            preprocessMs, inferenceMs,
          });
        } finally {
          logits.dispose();
        }
      } finally {
        tensor.dispose();
      }
    }
  }
} finally {
  await session.release();
}
console.log(JSON.stringify({
  environment: 'Node WASM single thread; Transformers.js/Sharp Node image preprocessing',
  sha256: hash(model), modelBytes: model.length, processorLoadMs, sessionMs, threshold,
  processPeakRssKiB: process.resourceUsage().maxRSS, rows,
}, null, 2));
