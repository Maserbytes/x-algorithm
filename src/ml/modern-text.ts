import { Tokenizer } from '@huggingface/tokenizers';
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import { MODERN_TEXT, MODERN_TEXT_TOKENIZER, MODERN_TEXT_TOKENIZER_CONFIG, readWeight } from './model-store';

const tokenLimit = 512;
const clsId = 50281;
const sepId = 50282;

export function modernTextTokenizer(tokenizer: object, config: object) {
  return new Tokenizer(tokenizer, config);
}

export function encodeModernText(tokenizer: Tokenizer, value: string) {
  const { ids, attention_mask: mask } = tokenizer.encode(value, { add_special_tokens: true });
  if (ids[0] !== clsId || ids.at(-1) !== sepId || ids.length !== mask.length) {
    throw new Error('Unexpected ModernBERT tokenizer output');
  }
  if (ids.length <= tokenLimit) return { ids, mask };
  // Match single-sequence right truncation before adding the terminal SEP.
  return { ids: [...ids.slice(0, tokenLimit - 1), sepId], mask: [...mask.slice(0, tokenLimit - 1), 1] };
}

export function modernTextProbability(logits: ArrayLike<number>) {
  const human = logits[0], generated = logits[1];
  if (logits.length !== 2 || human === undefined || generated === undefined ||
      !Number.isFinite(human) || !Number.isFinite(generated)) throw new Error('Invalid ModernBERT logits');
  return 1 / (1 + Math.exp(human - generated));
}

export async function loadModernTextDetector(wasmBaseUrl?: string) {
  const decoder = new TextDecoder();
  const json = async (asset: typeof MODERN_TEXT_TOKENIZER) => JSON.parse(decoder.decode(await readWeight(asset)));
  const tokenizer = modernTextTokenizer(await json(MODERN_TEXT_TOKENIZER), await json(MODERN_TEXT_TOKENIZER_CONFIG));
  env.wasm.numThreads = 1;
  if (wasmBaseUrl) env.wasm.wasmPaths = wasmBaseUrl;
  const session = await InferenceSession.create(await readWeight(MODERN_TEXT), { executionProviders: ['wasm'] });
  if (session.inputNames.length !== 2 || !session.inputNames.includes('input_ids') ||
      !session.inputNames.includes('attention_mask') || session.outputNames.join() !== 'logits' ||
      !session.inputMetadata.every((input) => input.isTensor && input.type === 'int64' && input.shape.length === 2)) {
    await session.release();
    throw new Error('Unexpected ModernBERT model signature');
  }
  return {
    async classify(value: string, isObsolete: () => boolean, _onImageLoad: (ms: number) => void, signal?: AbortSignal) {
      if (signal?.aborted || isObsolete()) return null;
      const { ids, mask } = encodeModernText(tokenizer, value);
      const shape = [1, ids.length];
      const { logits } = await session.run({
        input_ids: new Tensor('int64', BigInt64Array.from(ids, BigInt), shape),
        attention_mask: new Tensor('int64', BigInt64Array.from(mask, BigInt), shape),
      });
      if (signal?.aborted || isObsolete()) return null;
      if (logits?.type !== 'float32' || logits.dims.join() !== '1,2') throw new Error('Invalid ModernBERT output tensor');
      const rawLogits = Array.from(logits.data as Float32Array);
      return [{ label: 'ai_generated', score: modernTextProbability(rawLogits), rawLogits }];
    },
    dispose: () => session.release(),
  };
}
