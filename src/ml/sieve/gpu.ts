import { env, InferenceSession, Tensor } from 'onnxruntime-web/webgpu';
import { gpuLogitMatches, sieveGpuProbes } from './probes';
import type { SieveSession } from './adaptive';

import type { SieveGpuAdapter } from './capabilities';

class SieveDeviceLost extends Error {
  override name = 'SieveDeviceLost';
}

const reference = [0.57012165, -4.77772141, 1.58593488];

function failAfter<T>(operation: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Sieve WebGPU operation timed out')), ms);
  });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

export async function openSieveGpu(
  weights: ArrayBuffer, adapter: SieveGpuAdapter, wasmBaseUrl: string | undefined,
  photoProbes: () => Promise<Float32Array<ArrayBuffer>[]>,
) {
  env.wasm.numThreads = 1;
  if (wasmBaseUrl) env.wasm.wasmPaths = wasmBaseUrl;
  const request = adapter.requestDevice({ requiredFeatures: ['shader-f16'] });
  let device: GPUDevice;
  try {
    device = await failAfter(request, 4_000);
  } catch (error) {
    void request.then((late) => late.destroy(), () => {});
    throw error;
  }
  const lost = device.lost.then(() => { throw new SieveDeviceLost('Sieve WebGPU device lost'); });
  // Handle losses between runs as well as during compilation or execution.
  void lost.catch(() => {});
  const pending = InferenceSession.create(new Uint8Array(weights), {
    executionProviders: [{ name: 'webgpu', device, validationMode: 'basic' }],
    graphOptimizationLevel: 'all',
  });
  let session: InferenceSession;
  try {
    session = await failAfter(Promise.race([pending, lost]), 25_000);
  } catch (error) {
    device.destroy();
    void pending.then((late) => late.release(), () => {}).catch(() => {});
    throw error;
  }
  const logit: SieveSession['logit'] = async (data) => {
    const input = new Tensor('float32', data, [1, 3, 384, 384]);
    const result = await failAfter(Promise.race([session.run({ input }), lost]), 12_000);
    const output = result.logit;
    const value = output?.data[0];
    if (output?.type !== 'float32' || output.dims.join() !== '1,1' ||
        typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid Sieve GPU output');
    return value;
  };
  const dispose = async () => {
    try { await failAfter(session.release(), 2_000); }
    finally { device.destroy(); }
  };
  try {
    if (session.inputNames.join() !== 'input' || session.outputNames.join() !== 'logit') {
      throw new Error('Unexpected Sieve WebGPU model signature');
    }
    const probes = sieveGpuProbes();
    const samples = [];
    for (const [index, probe] of probes.entries()) {
      const start = performance.now();
      if (!gpuLogitMatches(await logit(probe), reference[index]!)) {
        throw new Error('Sieve WebGPU numerical self-test failed');
      }
      if (index > 0) samples.push(performance.now() - start);
    }
    const photo = await photoProbes();
    const photoReference = [-2.19073963, -0.27701923];
    if (photo.length !== photoReference.length) throw new Error('Unexpected Sieve photo probes');
    for (const [index, view] of photo.entries()) {
      if (!gpuLogitMatches(await logit(view), photoReference[index]!)) {
        throw new Error('Sieve WebGPU photo self-test failed');
      }
    }
    return { logit, dispose, warmMs: Math.max(...samples) };
  } catch (error) {
    await dispose().catch(() => {});
    throw error;
  }
}
