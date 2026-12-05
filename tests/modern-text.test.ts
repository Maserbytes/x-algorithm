import { readFile } from 'node:fs/promises';
import { Tokenizer } from '@huggingface/tokenizers';
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import { expect, it, vi } from 'vitest';
import { aiInputKey, aiModelMeta, selectedAiTextModel, textForAiDetection } from '../src/ml/ai-content';
import { encodeModernText, loadModernTextDetector, modernTextProbability, modernTextTokenizer } from '../src/ml/modern-text';
import type { PostCandidate } from '../src/types/domain';

vi.mock('../src/ml/model-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ml/model-store')>();
  return { ...actual, readWeight: async (asset: typeof actual.MODERN_TEXT) => {
    const file = Object.entries(actual.MODERN_TEXT_FILES).find(([, spec]) => spec.sha === asset.sha)?.[0];
    if (!file) throw new Error('Unexpected verification input');
    return Uint8Array.from(await readFile('research/text-model/' + file)).buffer;
  } };
});

it('isolates ModernBERT from TMR scores and keeps the legacy default and language gate', async () => {
  const sentence = Array(35).fill('english').join(' ');
  expect(selectedAiTextModel({})).toBe('legacy');
  expect(aiModelMeta('text', 'legacy').threshold).toBe(0.98);
  expect(aiModelMeta('text', 'modernbert-q8').threshold).toBe(0.95);
  expect(await aiInputKey('text', sentence, 'modernbert-q8')).not.toBe(await aiInputKey('text', sentence));
  expect(textForAiDetection({ text: sentence, language: 'en' } as PostCandidate)).toBe(sentence);
  expect(textForAiDetection({ text: sentence.slice(8), language: 'en' } as PostCandidate)).toBeNull();
  expect(textForAiDetection({ text: sentence, language: 'fr' } as PostCandidate)).toBeNull();
});

it('uses class one and a numerically stable binary softmax', () => {
  expect(modernTextProbability([10000, 10003])).toBeCloseTo(0.952574, 6);
  expect(modernTextProbability([10003, 10000])).toBeCloseTo(0.047426, 6);
  expect(() => modernTextProbability([Infinity, 0])).toThrow();
});

it.runIf(process.env.XALG_LOCAL_MODERNBERT === '1')('compares actual JS tokenization and WASM scores with native ONNX', async () => {
  const json = async (path: string) => JSON.parse(await readFile('research/' + path, 'utf8'));
  const probes = await json('results/modernbert-probes.json') as string[];
  const reference = await json('results/modernbert-native.json');
  const tokenizer = modernTextTokenizer(await json('text-model/tokenizer.json'), await json('text-model/tokenizer_config.json'));
  const detector = await loadModernTextDetector();
  const observations: object[] = [];
  try {
    for (const [i, prompt] of probes.entries()) {
      const { ids, mask } = encodeModernText(tokenizer, prompt);
      expect(ids).toEqual(reference.modern.rows[i].ids);
      expect(mask).toEqual(reference.modern.rows[i].mask);
      const start = performance.now();
      const score = (await detector.classify(prompt, () => false, () => {}))?.[0]?.score;
      expect(score).toBeDefined();
      expect(Math.abs(score! - reference.modern.rows[i].score)).toBeLessThan(.02);
      expect(score! >= .95).toBe(reference.modern.rows[i].score >= .95);
      observations.push({ kind: 'modern', index: i, tokens: ids.length, score, nativeScore: reference.modern.rows[i].score, ms: performance.now() - start });
    }
    expect(await detector.classify(probes[0]!, () => true, () => {})).toBeNull();
  } finally { await detector.dispose(); }

  env.wasm.numThreads = 1;
  const legacy = new Tokenizer(await json('tmr-model/tokenizer.json'), await json('tmr-model/tokenizer_config.json'));
  const weights = Uint8Array.from(await readFile('research/tmr-model/onnx/model_quantized.onnx'));
  const tmr = await InferenceSession.create(weights, { executionProviders: ['wasm'] });
  try {
    for (const [i, prompt] of probes.slice(0, 5).entries()) {
      const { ids, attention_mask } = legacy.encode(prompt, { add_special_tokens: true });
      expect(ids).toEqual(reference.tmr.rows[i].ids);
      expect(attention_mask).toEqual(reference.tmr.rows[i].mask);
      const shape = [1, ids.length];
      const start = performance.now();
      const { logits } = await tmr.run({
        input_ids: new Tensor('int64', BigInt64Array.from(ids, BigInt), shape),
        attention_mask: new Tensor('int64', BigInt64Array.from(attention_mask, BigInt), shape),
      });
      const score = modernTextProbability(logits!.data as Float32Array);
      // The quantized TMR CPU/WASM kernels can differ. Record parity at
      // the actual threshold without assuming identical logits.
      expect(Number.isFinite(score)).toBe(true);
      observations.push({ kind: 'tmr', index: i, tokens: ids.length, score, nativeScore: reference.tmr.rows[i].score,
        decisionMatches: (score >= .98) === (reference.tmr.rows[i].score >= .98), ms: performance.now() - start });
    }
  } finally { await tmr.release(); }
  console.info(JSON.stringify(observations));
}, 120000);

it('uses commentary for text eligibility without treating attributed dialogue as the author’s prose', () => {
  const excerpt = 'This deliberate passage has enough fluent words to make the original post eligible once combined with the short comment about a model output in the conversation.';
  const withText = (text: string) => ({ text, language: 'en' } as PostCandidate);
  expect(textForAiDetection(withText('Sonnet shared this response: “' + excerpt + '”'))).toBeNull();
  expect(textForAiDetection(withText('Sonnet shared this response:\n> ' + excerpt))).toBeNull();
  const own = 'I tried the newest version at work today and honestly found the older version much easier to use because I had already learned where the settings were and could fix a small mistake without reading the full documentation.';
  expect(textForAiDetection(withText(own + ' “' + excerpt + '”'))).toBe(own);
  expect(textForAiDetection(withText(own + ' I called it “a useful surprise”.'))).toContain('“a useful surprise”');
});
