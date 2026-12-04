import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { Tokenizer } from '@huggingface/tokenizers';
import { scorePotionInterest } from '../src/ml/potion-relevance';
import { cosineSimilarity } from '../src/ml/local-encoder';
import { openPotion, potionInput } from '../src/ml/potion';

describe('Potion Base 8M', () => {
  it('packs offsets, truncates long input and preserves empty rows', () => {
    const tokenizer = { encode: (text: string) => ({ ids: text ? Array<number>(600).fill(7) : [] }) };
    const result = potionInput(tokenizer as Pick<Tokenizer, 'encode'>, ['row', '', 'row']);
    expect(result.offsets).toEqual([0, 512, 513]);
    expect(result.empty).toEqual([false, true, false]);
    expect(result.ids[512]).toBe(0);
    expect(result.ids).toHaveLength(1025);
  });

  it('uses lexical context for moderate similarity and ignores empty vectors', () => {
    const anchor = [1, 0];
    const post = [0.55, Math.sqrt(1 - 0.55 ** 2)];
    expect(scorePotionInterest('PostgreSQL backup', 'PostgreSQL replication', post, anchor)).toBeGreaterThan(0);
    expect(scorePotionInterest('Coffee tasting', 'PostgreSQL replication', post, anchor)).toBe(0);
    expect(scorePotionInterest('PostgreSQL backup', 'PostgreSQL replication', [0, 0], anchor)).toBe(0);
  });

  it.skipIf(process.env.XALG_LOCAL_POTION !== '1')('matches the pinned native tokenizer and embeddings', async () => {
    const files = new URL('../research/potion/', import.meta.url);
    const reference = JSON.parse(await readFile(new URL('reference.json', files), 'utf8'));
    const tokenizer = new Tokenizer(JSON.parse(await readFile(new URL('tokenizer.json', files), 'utf8')), {});
    const weights = await readFile(new URL('model.onnx', files));
    const backend = await openPotion(weights.buffer.slice(weights.byteOffset, weights.byteOffset + weights.byteLength), tokenizer);
    try {
      const input = potionInput(tokenizer, reference.texts);
      expect(input.ids).toEqual(reference.tokens.flatMap((row: number[]) => row.length ? row : [0]));
      const output = await backend.embed(reference.texts);
      let maxError = 0;
      output.forEach((row, i) => {
        expect(row).toHaveLength(256);
        expect(Math.hypot(...row)).toBeCloseTo(reference.tokens[i].length ? 1 : 0, 5);
        row.forEach((value, j) => { maxError = Math.max(maxError, Math.abs(value - reference.vectors[i][j])); });
      });
      expect(maxError).toBeLessThan(1e-5);
      expect(cosineSimilarity(output[0]!, output[1]!)).toBeCloseTo(0.96891969, 5);
      console.log('Potion WASM max absolute error', maxError);
    } finally {
      await backend.dispose();
    }
  }, 20_000);
});
