import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import type { AiImageTrace, SieveBackendStatus } from '../ai-content';
import { hasStoredWeight, readWeight, SIEVE_Q8, SIEVE_FP16 } from '../model-store';
import { adaptiveSieveScorer } from './adaptive';
import { findSieveAdapter } from './capabilities';
import { sieveGpuProbes } from './probes';
import { imageDimensions } from './image-dimensions';
import {
  calibrate, degradationStats, degenerateReason, preprocess, preprocessFit, preprocessNative, selftestInput,
  type Pixels,
} from './pixels.js';

const size = 384;
const meta = {
  input_size: size, resize_shorter_side: 440,
  norm_mean: [0.485, 0.456, 0.406], norm_std: [0.229, 0.224, 0.225],
  calibration: { bias: 0.2, temperature: 1 },
};
const maxBytes = 8 * 1024 * 1024;
const maxPixels = 4_000_000;

function checkSieveQuality(image: Pixels, cancelled: () => boolean, trace?: AiImageTrace) {
  if (cancelled()) return null;
  if (trace) Object.assign(trace, { width: image.width, height: image.height });
  const qualityStart = trace && performance.now();
  const degenerate = Math.min(image.width, image.height) < 32 ? 'too-small' : degenerateReason(image);
  if (degenerate) {
    if (trace) Object.assign(trace, { detail: degenerate, qualityMs: performance.now() - qualityStart! });
    return 'abstained';
  }
  const { block, d12 } = degradationStats(image);
  if (trace) Object.assign(trace, { block, d12, qualityMs: performance.now() - qualityStart! });
  if (block >= 1.8 || d12 < 0.528) {
    if (trace) trace.detail = 'degraded';
    return 'abstained';
  }
  return image;
}

export async function scoreSievePixels(image: Pixels, logit: Logit, cancelled: () => boolean, trace?: AiImageTrace) {
  const checked = checkSieveQuality(image, cancelled, trace);
  return checked && checked !== 'abstained' ? scoreSieveViews(checked, logit, cancelled, trace) : checked;
}

async function scoreSieveViews(image: Pixels, logit: Logit, cancelled: () => boolean, trace?: AiImageTrace) {
  let started = trace && performance.now();
  const firstInput = preprocess(image, meta);
  if (trace) trace.firstPreprocessMs = performance.now() - started!;
  started = trace && performance.now();
  const first = await logit(firstInput);
  if (trace) trace.firstInferenceMs = performance.now() - started!;
  if (trace) trace.first = first;
  if (cancelled()) return null;
  const score = calibrate(first, meta);
  if (score < 0.25 || score > 0.85) return score;
  const secondView = Math.min(image.width, image.height) >= size ? preprocessNative : preprocessFit;
  started = trace && performance.now();
  const secondInput = secondView(image, meta);
  if (trace) trace.secondPreprocessMs = performance.now() - started!;
  started = trace && performance.now();
  const second = await logit(secondInput);
  if (trace) trace.secondInferenceMs = performance.now() - started!;
  if (trace) trace.second = second;
  return cancelled() ? null : calibrate((first + second) / 2, meta);
}

type Logit = (pixels: Float32Array<ArrayBuffer>) => Promise<number>;

export async function openSieveSession(weights: ArrayBuffer, wasmBaseUrl?: string, threads = 1) {
  env.wasm.numThreads = threads;
  if (wasmBaseUrl) env.wasm.wasmPaths = wasmBaseUrl;
  const session = await InferenceSession.create(weights, { executionProviders: ['wasm'] });
  const logit: Logit = async (data) => {
    const output = await session.run({ input: new Tensor('float32', data, [1, 3, size, size]) });
    const tensor = output.logit;
    const value = tensor?.data[0];
    if (tensor?.type !== 'float32' || tensor.dims.join() !== '1,1' ||
        typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid Sieve logit');
    return value;
  };
  try {
    const input = session.inputMetadata[0];
    if (session.inputNames.join() !== 'input' || session.outputNames.join() !== 'logit' ||
        !input?.isTensor || input.type !== 'float32' || input.shape.length !== 4 ||
        input.shape.slice(1).join() !== '3,384,384') throw new Error('Unexpected Sieve model signature');
    const probe = await logit(selftestInput(size));
    // The supplied ORT Web reference uses the same deterministic probe.
    if (Math.abs(probe - (-0.259243)) > 0.5) throw new Error('Sieve WASM numerical self-test failed');
    return { logit, probe, dispose: () => session.release() };
  } catch (error) {
    await session.release();
    throw error;
  }
}

async function fetchPixels(url: string, cancelled: () => boolean, signal?: AbortSignal, trace?: AiImageTrace): Promise<Pixels | null> {
  const fetchStart = trace && performance.now();
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    throw new Error('Sieve image download failed or exceeded the byte limit');
  }
  const reader = response.body.getReader(), chunks: Uint8Array<ArrayBuffer>[] = [];
  try {
    let length = 0;
    while (!cancelled()) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw new Error('Sieve image exceeded the byte limit');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (cancelled()) return null;
  const blob = new Blob(chunks);
  if (trace) Object.assign(trace, { fetchMs: performance.now() - fetchStart!, encodedBytes: blob.size });
  const decodeStart = trace && performance.now();
  // Most files expose dimensions near the start. Fall back for JPEGs with
  // large metadata instead of making an unconditional full compressed copy.
  const prefix = new Uint8Array(await blob.slice(0, 64 * 1024).arrayBuffer());
  let dimensions: ReturnType<typeof imageDimensions>;
  try {
    dimensions = imageDimensions(prefix);
  } catch (error) {
    if (prefix.byteLength === blob.size) throw error;
    dimensions = imageDimensions(new Uint8Array(await blob.arrayBuffer()));
  }
  const { width, height, type } = dimensions;
  if (cancelled()) return null;
  if (width * height > maxPixels || Math.max(width, height) / Math.min(width, height) > 8) {
    throw new Error('Sieve image exceeded the pixel or aspect ratio limit');
  }
  if (!width || !height) throw new Error('Invalid Sieve image dimensions');
  const bitmap = await createImageBitmap(new Blob([blob], { type }), { imageOrientation: 'none' });
  try {
    if (cancelled()) return null;
    if (bitmap.width !== width || bitmap.height !== height) throw new Error('Unexpected decoded Sieve dimensions');
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Sieve image decoding is unavailable');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, width, height);
    if (trace) trace.decodeMs = performance.now() - decodeStart!;
    return pixels;
  } finally {
    bitmap.close();
  }
}

export async function prepareSieveImage(
  url: string, isObsolete: () => boolean, onImageLoad: (ms: number) => void,
  signal?: AbortSignal, trace?: AiImageTrace,
) {
  const cancelled = () => Boolean(signal?.aborted) || isObsolete();
  if (cancelled()) return null;
  const started = performance.now();
  let image: Pixels | null;
  try {
    image = await fetchPixels(url, cancelled, signal, trace);
  } catch (error) {
    if (cancelled()) return null;
    throw error;
  } finally {
    onImageLoad(performance.now() - started);
  }
  return image ? checkSieveQuality(image, cancelled, trace) : null;
}

let gpuRejection: SieveBackendStatus['reason'];
let cpuWarmMs: number | undefined;

export async function loadSieveDetector(wasmBaseUrl?: string, adaptive = false) {
  const openWasm = async () => openSieveSession(await readWeight(SIEVE_Q8), wasmBaseUrl);
  let status: SieveBackendStatus = { backend: 'wasm-q8' };
  let session: Awaited<ReturnType<typeof openWasm>> | Awaited<ReturnType<typeof import('./gpu')['openSieveGpu']>> | undefined;
  if (adaptive) {
    if (!gpuRejection && await hasStoredWeight(SIEVE_FP16).catch(() => false)) {
      const gpu = (navigator as Navigator & { gpu?: Parameters<typeof findSieveAdapter>[0] }).gpu;
      const adapter = await findSieveAdapter(gpu);
      if (!adapter) gpuRejection = 'no-adapter';
      else {
        try {
          if (cpuWarmMs === undefined) {
            const cpu = await openWasm();
            try {
              const samples = [];
              for (const probe of sieveGpuProbes().slice(1)) {
                const start = performance.now();
                await cpu.logit(probe);
                samples.push(performance.now() - start);
              }
              cpuWarmMs = Math.min(...samples);
            } finally {
              await cpu.dispose();
            }
          }
          const { openSieveGpu } = await import('./gpu');
          const candidate = await openSieveGpu(await readWeight(SIEVE_FP16), adapter, wasmBaseUrl, async () => {
            const url = new URL('./sieve-check-photo.jpg', import.meta.url).href;
            const image = await fetchPixels(url, () => false);
            if (!image) throw new Error('Sieve photo probe unavailable');
            return [preprocess(image, meta), preprocessNative(image, meta)];
          });
          if (candidate.warmMs <= cpuWarmMs * 0.85) {
            session = candidate;
            status = { backend: 'webgpu-fp16' };
          } else {
            gpuRejection = 'gpu-slow';
            await candidate.dispose().catch(() => {});
          }
        } catch {
          gpuRejection = 'gpu-failed';
        }
      }
    }
    if (!session) status.reason = gpuRejection ?? 'fp16-missing';
  }
  const scorer = adaptiveSieveScorer({
    session: session ?? await openWasm(), status, openWasm, score: scoreSieveViews,
    onGpuFailure: (error) => {
      gpuRejection = error instanceof Error && error.name === 'SieveDeviceLost' ? 'device-lost' : 'gpu-runtime';
      return gpuRejection;
    },
  });
  const classifyPrepared = async (image: Pixels, isObsolete: () => boolean, signal?: AbortSignal, trace?: AiImageTrace) => {
    const cancelled = () => Boolean(signal?.aborted) || isObsolete();
    const score = await scorer.score(image, cancelled, trace);
    return typeof score === 'number' ? [{ label: 'artificial', score }] : score;
  };
  return {
    async classify(url: string, isObsolete: () => boolean, onImageLoad: (ms: number) => void, signal?: AbortSignal, trace?: AiImageTrace) {
      const image = await prepareSieveImage(url, isObsolete, onImageLoad, signal, trace);
      return image && image !== 'abstained' ? classifyPrepared(image, isObsolete, signal, trace) : image;
    },
    classifyPrepared,
    dispose: scorer.dispose,
    backendStatus: scorer.backendStatus,
  };
}
