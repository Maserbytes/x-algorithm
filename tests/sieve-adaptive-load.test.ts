import { afterEach, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  create: vi.fn(),
  openGpu: vi.fn(),
  readWeight: vi.fn(),
  hasWeight: vi.fn(),
}));

vi.mock('onnxruntime-web/wasm', () => ({
  env: { wasm: {} },
  InferenceSession: { create: fake.create },
  Tensor: class {},
}));
vi.mock('../src/ml/sieve/gpu', () => ({ openSieveGpu: fake.openGpu }));
vi.mock('../src/ml/model-store', () => ({
  readWeight: fake.readWeight, hasStoredWeight: fake.hasWeight, SIEVE_Q8: 'Q8', SIEVE_FP16: 'FP16',
}));

afterEach(() => { vi.unstubAllGlobals(); });

it('falls back after GPU initialization failure, releasing CPU probe before attempting GPU', async () => {
  vi.resetModules();
  const release = vi.fn(async () => {});
  fake.create.mockResolvedValue({
    inputNames: ['input'], outputNames: ['logit'],
    inputMetadata: [{ isTensor: true, type: 'float32', shape: [1, 3, 384, 384] }],
    run: async () => ({ logit: { data: [-0.259243], dims: [1, 1], type: 'float32' } }),
    release,
  });
  fake.readWeight.mockResolvedValue(new ArrayBuffer(1));
  fake.hasWeight.mockResolvedValue(true);
  fake.openGpu.mockImplementation(async () => {
    expect(release).toHaveBeenCalledOnce();
    throw new Error('unsupported GPU operator');
  });
  vi.stubGlobal('navigator', {
    gpu: {
      requestAdapter: async () => ({ info: { isFallbackAdapter: false }, features: new Set(['shader-f16']) }),
    },
  });
  const { loadSieveDetector } = await import('../src/ml/sieve/detector');
  const detector = await loadSieveDetector(undefined, true);
  expect(detector.backendStatus()).toEqual({ backend: 'wasm-q8', reason: 'gpu-failed' });
  expect(fake.readWeight.mock.calls.map(([asset]) => asset)).toEqual(['Q8', 'FP16', 'Q8']);
  await detector.dispose();
  expect(release).toHaveBeenCalledTimes(2);
});
