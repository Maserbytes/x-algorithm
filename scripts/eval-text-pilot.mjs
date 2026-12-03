// Offline Node/WASM comparison using the same eligibility gate as the extension.
// Usage: node scripts/eval-text-pilot.mjs TOKENIZER_DIR MODEL.onnx CORPUS_DIR [MAX_TOKENS]
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { AutoTokenizer, env as transformers } from '@huggingface/transformers';
import { InferenceSession, Tensor, env } from 'onnxruntime-web/wasm';
import { AI_TEXT_THRESHOLD, textForAiDetection } from '../src/ml/ai-content.ts';

const [tokenizerDir, modelPath, corpusDir, cap] = process.argv.slice(2);
const maxTokens = cap === undefined ? undefined : Number(cap);
if (maxTokens !== undefined && (!Number.isInteger(maxTokens) || maxTokens < 2 || maxTokens > 1024)) {
  throw Error('Invalid experimental token cap');
}
if (![tokenizerDir, modelPath, corpusDir].every(Boolean)) throw Error('Missing arguments');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const groups = [
  ['ai_generated_2026-09-29', 'ai', 56],
  ['human_pmc_ccby_nonanglophone', 'human', 20],
  ['human_literature_publicdomain', 'human', 20],
  ['human_wikipedia_pre2022', 'human', 20],
];
const selected = [];
const disallowed = new Set();
for (const [group, expectedLabel, count] of groups) {
  const text = await readFile(resolve(corpusDir, group + '.jsonl'), 'utf8');
  const rows = text.trim().split(/\r?\n/).map((line) => JSON.parse(line));
  const groupRows = [];
  for (const row of rows) {
    if (row.label !== expectedLabel) throw Error('Unexpected label in ' + group);
    const input = textForAiDetection({ text: row.text, language: 'en' });
    if (!input) disallowed.add(row.id);
    else groupRows.push({ id: row.id, group, label: row.label, input, inputHash: hash(input) });
  }
  groupRows.sort((a, b) => hash(a.id).localeCompare(hash(b.id)));
  selected.push(...groupRows.slice(0, count));
}
if (new Set(selected.map((row) => row.id)).size !== selected.length) throw Error('Duplicate row IDs');
if (new Set(selected.map((row) => row.inputHash)).size !== selected.length) throw Error('Duplicate text inputs');
selected.sort((a, b) => hash(a.id).localeCompare(hash(b.id)));

env.wasm.numThreads = 1;
transformers.allowRemoteModels = false;
transformers.useFSCache = false;
const bytes = await readFile(modelPath);
const config = JSON.parse(await readFile(resolve(tokenizerDir, 'config.json'), 'utf8'));
const humanIndex = Object.entries(config.id2label).find(([, name]) => /^human$/i.test(name))?.[0];
const aiIndex = Object.entries(config.id2label).find(([, name]) => /^ai(?:_generated)?$/i.test(name))?.[0];
if (!humanIndex || !aiIndex || humanIndex === aiIndex) throw Error('Unrecognized classifier label order');
const tokenStart = performance.now();
const tokenizer = await AutoTokenizer.from_pretrained(resolve(tokenizerDir));
const tokenizerMs = performance.now() - tokenStart;
const loadStart = performance.now();
const session = await InferenceSession.create(bytes, { executionProviders: ['wasm'] });
const sessionMs = performance.now() - loadStart;
const rows = [];
try {
  for (const { input, ...row } of selected) {
    const inputs = {};
    const tokenizeStart = performance.now();
    const tokens = tokenizer(input, { truncation: true, ...(maxTokens ? { max_length: maxTokens } : {}) });
    try {
      for (const name of session.inputNames) {
        const token = tokens[name];
        if (!token) throw Error('Tokenizer did not supply ' + name);
        inputs[name] = new Tensor(token.type, token.data, token.dims);
      }
      const tokenizeMs = performance.now() - tokenizeStart;
      const started = performance.now();
      const out = await session.run(inputs);
      const inferenceMs = performance.now() - started;
      try {
        const logits = out.logits ?? out[session.outputNames[0]];
        const fake = logits.data[Number(aiIndex)];
        const human = logits.data[Number(humanIndex)];
        if (!Number.isFinite(fake) || !Number.isFinite(human)) throw Error('Unexpected logits');
        rows.push({
          ...row, tokens: tokens.input_ids.size, score: 1 / (1 + Math.exp(human - fake)),
          inferenceMs, tokenizeMs,
        });
      } finally {
        for (const tensor of Object.values(out)) tensor.dispose();
      }
    } finally {
      for (const tensor of Object.values(inputs)) tensor.dispose();
      for (const tensor of Object.values(tokens)) tensor.dispose();
    }
  }
} finally {
  await session.release();
}
console.log(JSON.stringify({
  sha256: hash(bytes), modelBytes: bytes.length, modelType: config.model_type,
  sessionMs, tokenizerMs, maxTokens: maxTokens ?? null, threshold: AI_TEXT_THRESHOLD, ineligible: disallowed.size,
  processPeakRssKiB: process.resourceUsage().maxRSS, rows,
}, null, 2));
