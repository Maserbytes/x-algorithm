import type { SieveBackendStatus } from '../ai-content';

export type SieveGpuAdapter = Pick<GPUAdapter, 'info' | 'features' | 'requestDevice'> & {
  isFallbackAdapter?: boolean;
};

type WebGpu = { requestAdapter(options: { powerPreference: 'low-power' }): Promise<SieveGpuAdapter | null> };

export async function findSieveAdapter(gpu?: WebGpu) {
  if (!gpu) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const adapter = await Promise.race([
      gpu.requestAdapter({ powerPreference: 'low-power' }),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 2500); }),
    ]);
    if (!adapter || (adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter) !== false ||
        !adapter.features.has('shader-f16')) return null;
    return adapter;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function sieveFallbackText(reason: SieveBackendStatus['reason']) {
  switch (reason) {
    case 'no-adapter': return 'No compatible hardware WebGPU adapter';
    case 'gpu-failed': return 'WebGPU initialization or validation failed';
    case 'gpu-slow': return 'WebGPU was slower in the startup check';
    case 'device-lost': return 'WebGPU device lost';
    case 'gpu-runtime': return 'WebGPU inference failed';
    case 'fp16-missing': return 'FP16 model file unavailable';
    default: return '';
  }
}
