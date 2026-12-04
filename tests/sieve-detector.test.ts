import { createHash } from 'node:crypto';
import { preprocess, preprocessFit } from '../src/ml/sieve/pixels.js';
import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import { aiInputKey, aiModelMeta, type AiImageTrace } from '../src/ml/ai-content';
import { openSieveSession, scoreSievePixels } from '../src/ml/sieve/detector';
import { imageDimensions } from '../src/ml/sieve/image-dimensions';

const chart = (width: number, height: number, value: (x: number, y: number) => number) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data.set([value(x, y), value(x, y), value(x, y), 255], i);
    }
  }
  return { width, height, data };
};

it('abstains on tiny, flat and delivery-degraded inputs without producing a score', async () => {
  const logit = vi.fn(async () => 5);
  const cancelled = () => false;
  for (const image of [
    chart(24, 24, (x) => x),
    chart(64, 64, () => 90),
    chart(64, 64, (x) => Math.floor(x / 8) * 20),
    chart(64, 64, (x) => x * 4),
  ]) {
    expect(await scoreSievePixels(image, logit, cancelled)).toBe('abstained');
  }
  expect(logit).not.toHaveBeenCalled();
});

it.each([64, 400])('averages raw logits for the second view at width %i', async (width) => {
  const image = chart(width, width, (x, y) => Math.round(120 + 60 * Math.cos(x / 5) + 12 * ((x + y) % 2)));
  const logit = vi.fn(async (_data: Float32Array) => 0).mockResolvedValueOnce(-0.4).mockResolvedValueOnce(1.6);
  const trace: AiImageTrace = { id: 'sample', url: 'photo', stage: 'worker' };
  expect(await scoreSievePixels(image, logit, () => false, trace)).toBeCloseTo(1 / (1 + Math.exp(-0.8)));
  expect(trace).toMatchObject({ first: -0.4, second: 1.6, width, height: width });
  expect(trace.d12).toBeGreaterThanOrEqual(0.528);
  expect(logit).toHaveBeenCalledTimes(2);
  expect(logit.mock.calls[0]![0]).not.toEqual(logit.mock.calls[1]![0]);

  const cancelled = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  logit.mockClear();
  expect(await scoreSievePixels(image, logit, cancelled)).toBeNull();
  expect(logit).toHaveBeenCalledTimes(1);
  logit.mockClear().mockResolvedValue(5);
  expect(await scoreSievePixels(image, logit, () => false)).toBeGreaterThan(0.95);
  expect(logit).toHaveBeenCalledTimes(1);
});

it('isolates Sieve scores by model and delivery variant', async () => {
  const media = 'https://pbs.twimg.com/media/sample?format=jpg&name=';
  const keys = await Promise.all([
    aiInputKey('image', media + 'small'),
    aiInputKey('image', media + 'small', 'sieve-q8'),
    aiInputKey('image', media + 'large', 'sieve-q8'),
  ]);
  expect(new Set(keys).size).toBe(3);
  expect(aiModelMeta('image', 'sieve-q8').threshold).toBe(0.95);
});

it('rejects unknown and truncated image headers', () => {
  expect(() => imageDimensions(Uint8Array.of(0xff, 0xd8, 0xff, 0xc0, 0xff, 0xff))).toThrow();
  expect(() => imageDimensions(new Uint8Array(31))).toThrow();
});

it.runIf(process.env.XALG_LOCAL_SIEVE === '1')('executes the pinned WASM graph on a reference photo', async () => {
  const path = 'research/sieve-upstream/eval/e2e/sample_images/000000575500.jpg';
  const { width, height } = imageDimensions(await readFile(path));
  const data = new Uint8ClampedArray(await readFile('research/results/sieve-reference.rgba'));
  expect(data.length).toBe(width * height * 4);
  const model = await readFile('research/sieve_w5810_uint8_dyn_onnx/sieve_w5810_uint8_dyn.onnx');
  const session = await openSieveSession(Uint8Array.from(model).buffer);
  try {
    const score = await scoreSievePixels({ width, height, data }, session.logit, () => false);
    expect(typeof score).toBe('number');
    expect(score).toBeCloseTo(0.00011956633, 4);
    console.info(JSON.stringify({ reference: '000000575500.jpg', probe: session.probe, score }));
  } finally {
    await session.dispose();
  }
}, 60000);


it.each([
  [61, 113, '82f1d1b3f16f25966784bc5cb6c46fc18679bb3c0a04d0a9009dd54432bb3067', 'ce7e758e082a9e3fd30374f411fb45a7f5f460c1c428df88a7db140b547be823'],
  [2400, 350, 'ded53e40c094591bc28e020ad2424d8ee5e8eadfc5d15cedb898862fd2b68821', '4c969eb4d966b34606c82fae22159f781878c790fadc02e0d8ed9b8723bacbe9'],
])('keeps the full-resize tensor bytes for %ix%i', (width, height, first, second) => {
  let state = 34;
  const data = Uint8ClampedArray.from({ length: width * height * 4 }, () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 24);
  const image = { width, height, data };
  const meta = { input_size: 384, resize_shorter_side: 440,
    norm_mean: [0.485, 0.456, 0.406], norm_std: [0.229, 0.224, 0.225],
    calibration: { bias: 0.2, temperature: 1 } };
  const digest = (tensor: Float32Array) => createHash('sha256').update(new Uint8Array(tensor.buffer)).digest('hex');
  expect(digest(preprocess(image, meta))).toBe(first);
  expect(digest(preprocessFit(image, meta))).toBe(second);
});
