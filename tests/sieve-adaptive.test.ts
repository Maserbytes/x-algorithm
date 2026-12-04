import { describe, expect, it, vi } from 'vitest';
import { adaptiveSieveScorer, type SieveSession } from '../src/ml/sieve/adaptive';
import { findSieveAdapter } from '../src/ml/sieve/capabilities';
import { gpuLogitMatches } from '../src/ml/sieve/probes';
import type { AiImageTrace } from '../src/ml/ai-content';

const input = new Float32Array(1);
const image = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
const usable = (overrides: Record<string, unknown> = {}) => ({
  info: { isFallbackAdapter: false },
  features: { has: (feature: string) => feature === 'shader-f16' },
  ...overrides,
}) as unknown as GPUAdapter;

describe('Sieve hardware selection', () => {
  it('requires known hardware and shader-f16 support and handles rejected adapters', async () => {
    const request = (adapter: GPUAdapter | null) => ({ requestAdapter: async () => adapter });
    expect(await findSieveAdapter()).toBeNull();
    expect(await findSieveAdapter(request(usable({ info: { isFallbackAdapter: true } })))).toBeNull();
    expect(await findSieveAdapter(request(usable({ info: {} })))).toBeNull();
    expect(await findSieveAdapter(request(usable({ features: new Set() })))).toBeNull();
    expect(await findSieveAdapter({ requestAdapter: async () => { throw new Error('unavailable'); } })).toBeNull();
    const hardware = usable();
    expect(await findSieveAdapter(request(hardware))).toBe(hardware);
  });

  it('accepts matching logits and rejects numerical drift or decision drift', () => {
    expect(gpuLogitMatches(-2.18, -2.19)).toBe(true);
    expect(gpuLogitMatches(1.4, 1.6)).toBe(false); // TTA boundary
    expect(gpuLogitMatches(2.9, 2.7)).toBe(false); // hide threshold
    expect(gpuLogitMatches(-1.4, -1.2)).toBe(false); // lower TTA boundary
    expect(gpuLogitMatches(7, 8)).toBe(false);
    expect(gpuLogitMatches(NaN, 0)).toBe(false);
  });

  it('replays both views after device loss, disposes GPU first, and keeps the fallback', async () => {
    const gpuDispose = vi.fn(async () => {});
    const cpu = { dispose: vi.fn(async () => {}), logit: vi.fn(async () => 0.8) };
    const generate = vi.fn(async () => {
      expect(gpuDispose).toHaveBeenCalledOnce();
      return cpu;
    });
    const gpu = { dispose: gpuDispose, logit: vi.fn<SieveSession['logit']>()
      .mockResolvedValueOnce(0.3).mockRejectedValueOnce(new Error('device lost')) };
    const trace: AiImageTrace = { id: '1', url: 'photo', stage: 'worker' };
    const detector = adaptiveSieveScorer({
      session: gpu, status: { backend: 'webgpu-fp16' }, openWasm: generate,
      onGpuFailure: () => 'device-lost',
      score: async (_image, logit, _cancelled, current) => {
        const first = await logit(input);
        if (current) current.first = first;
        const second = await logit(input);
        return (first + second) / 2;
      },
    });
    expect(await detector.score(image, () => false, trace)).toBe(0.8);
    expect(trace).toMatchObject({ first: 0.8, backend: 'wasm-q8' });
    expect(detector.backendStatus()).toEqual({ backend: 'wasm-q8', reason: 'device-lost' });
    expect(await detector.score(image, () => false)).toBe(0.8);
    expect(cpu.logit).toHaveBeenCalledTimes(4);
    expect(generate).toHaveBeenCalledOnce();
    await detector.dispose();
    expect(cpu.dispose).toHaveBeenCalledOnce();
  });

  it('does not open fallback for a cancelled image', async () => {
    let cancelled = false;
    const openWasm = vi.fn();
    const detector = adaptiveSieveScorer({
      session: { dispose: vi.fn(async () => {}), logit: async () => { cancelled = true; throw new Error('lost'); } },
      status: { backend: 'webgpu-fp16' }, openWasm,
      onGpuFailure: () => 'gpu-runtime',
      score: (_image, logit) => logit(input),
    });
    expect(await detector.score(image, () => cancelled)).toBeNull();
    expect(openWasm).not.toHaveBeenCalled();
  });
});
