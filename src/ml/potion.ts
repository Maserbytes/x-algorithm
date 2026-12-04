import { Tokenizer } from '@huggingface/tokenizers';
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import { l2Normalize } from './local-encoder';
import { POTION_FILES, readWeight } from './model-store';

import { POTION_DIM } from './potion-relevance';

export function potionInput(tokenizer: Pick<Tokenizer, 'encode'>, texts: string[]) {
  const ids: number[] = [];
  const offsets: number[] = [];
  const empty: boolean[] = [];
  for (const text of texts) {
    offsets.push(ids.length);
    const tokens = tokenizer.encode(text.slice(0, 3500), { add_special_tokens: false }).ids;
    empty.push(!tokens.length);
    ids.push(...(tokens.length ? tokens.slice(0, 512) : [0]));
  }
  return { ids, offsets, empty };
}

export async function openPotion(weights: ArrayBuffer, tokenizer: Tokenizer, wasmBaseUrl?: string) {
  env.wasm.numThreads = 1;
  if (wasmBaseUrl) env.wasm.wasmPaths = wasmBaseUrl;
  const session = await InferenceSession.create(weights, { executionProviders: ['wasm'] });
  if (session.inputNames.length !== 2 || !session.inputNames.includes('input_ids') ||
      !session.inputNames.includes('offsets') || session.outputNames.join() !== 'embeddings' ||
      !session.inputMetadata.every((input) => input.isTensor && input.type === 'int64' && input.shape.length === 1)) {
    await session.release();
    throw new Error('Unexpected Potion model signature');
  }
  return {
    async embed(texts: string[]) {
      if (!texts.length) return [];
      const { ids, offsets, empty } = potionInput(tokenizer, texts);
      const tensor = (values: number[]) => new Tensor('int64', BigInt64Array.from(values, BigInt), [values.length]);
      const { embeddings } = await session.run({ input_ids: tensor(ids), offsets: tensor(offsets) });
      if (embeddings?.type !== 'float32' || embeddings.dims.join() !== texts.length + ',' + POTION_DIM) {
        throw new Error('Unexpected Potion embedding dimensions');
      }
      const data = embeddings.data as Float32Array;
      return texts.map((_, i) => {
        const row = data.subarray(i * POTION_DIM, (i + 1) * POTION_DIM);
        if (!row.every(Number.isFinite)) throw new Error('Nonfinite Potion embedding');
        return empty[i] ? Array<number>(POTION_DIM).fill(0) : l2Normalize(row);
      });
    },
    dispose: () => session.release(),
  };
}

export async function loadPotion(wasmBaseUrl?: string) {
  const spec = JSON.parse(new TextDecoder().decode(await readWeight(POTION_FILES['tokenizer.json'])));
  return openPotion(await readWeight(POTION_FILES['model.onnx']), new Tokenizer(spec, {}), wasmBaseUrl);
}
