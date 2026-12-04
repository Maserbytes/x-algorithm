import { POTION_MODEL } from './potion-relevance';
import { detectAiBatch, releaseAiModel, residentAiDetector, residentAiModel, type AiDetectorKind, type AiInput } from './ai-content-worker';
import type { AiImageModel, AiTextModel } from './ai-content';
import { encodeLocalSemanticVector, l2Normalize } from './local-encoder';
import type { ModelChoice } from '../types/domain';

// Transformers.js is loaded only when a neural model is actually selected. The
// bundled local engine must not trigger WebGPU adapter probing at worker startup.
let transformersModule: typeof import('@huggingface/transformers') | null = null;
async function getTransformers() {
  if (!transformersModule) {
    transformersModule = await import('@huggingface/transformers');
  }
  return transformersModule;
}

export interface WorkerRequest {
  id: string;
  type: 'init' | 'embed_batch' | 'benchmark' | 'capabilities' | 'detect_ai' | 'release_ai' | 'cancel';
  modelChoice?: ModelChoice;
  preferWebGPU?: boolean;
  wasmBaseUrl?: string;
  texts?: string[];
  detector?: AiDetectorKind;
  imageModel?: AiImageModel;
  textModel?: AiTextModel;
  diagnostics?: boolean;
  items?: AiInput[];
}

export interface WorkerCapabilities {
  webgpu: boolean;
  wasmSimd: boolean;
  hardwareConcurrency: number;
  activeBackend: 'webgpu' | 'wasm' | 'local-js';
  loadedModel: string | null;
}

let activeExtractor: any = null;
let activeModelId: string | null = null;
let potion: Awaited<ReturnType<typeof import('./potion')['loadPotion']>> | undefined;
let activeBackend: WorkerCapabilities['activeBackend'] = 'local-js';
// Report actual residency, never infer it from the requested detector: cache
// hits, cancellations and load failures can leave a different/no session live.
function reply(message: Record<string, unknown>) {
  self.postMessage({ ...message, residentAiDetector: residentAiDetector() ?? null, residentAiModel: residentAiModel(), residentPotion: Boolean(potion) });
}

let activeAiRequest: { id: string; controller: AbortController } | undefined;

async function releasePotion() {
  const previous = potion;
  potion = undefined;
  await previous?.dispose();
}

async function ensurePotion(wasmBaseUrl?: string) {
  await releaseExtractor();
  if (!potion) potion = await (await import('./potion')).loadPotion(wasmBaseUrl);
  return potion;
}

async function releaseExtractor() {
  const previous = activeExtractor;
  activeExtractor = null;
  activeModelId = null;
  activeBackend = 'local-js';
  await previous?.dispose();
}

async function detectWebGPU(): Promise<boolean> {
  try {
    const gpu = (globalThis as any).navigator?.gpu;
    if (!gpu || typeof gpu.requestAdapter !== 'function') return false;
    // Some Chrome builds reject instead of resolving null when no adapter exists.
    // Settle both outcomes here so no rejection escapes the worker context.
    const adapter = await Promise.resolve(gpu.requestAdapter()).catch(() => null);
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function ensureModel(
  modelChoice: ModelChoice,
  preferWebGPU: boolean,
  wasmBaseUrl?: string
): Promise<{ backend: WorkerCapabilities['activeBackend']; modelId: string }> {
  if (modelChoice === POTION_MODEL) {
    await ensurePotion(wasmBaseUrl);
    if (residentAiDetector()) await releasePotion();
    return { backend: 'wasm', modelId: modelChoice };
  }
  await releasePotion();
  if (modelChoice === 'local-semantic-v1') {
    await releaseExtractor();
    activeModelId = 'local-semantic-v1';
    activeBackend = 'local-js';
    return { backend: 'local-js', modelId: 'local-semantic-v1' };
  }

  if (activeExtractor && activeModelId === modelChoice) {
    return { backend: activeBackend, modelId: modelChoice };
  }

  await releaseAiModel('ranking switch');
  await releaseExtractor();
  const { pipeline, env } = await getTransformers();
  if (wasmBaseUrl && env.backends.onnx.wasm) {
    env.backends.onnx.wasm.wasmPaths = wasmBaseUrl;
  }
  env.allowLocalModels = false;
  env.useBrowserCache = true;

  const hasGpu = preferWebGPU ? await detectWebGPU() : false;
  const device: 'webgpu' | 'wasm' = hasGpu ? 'webgpu' : 'wasm';

  try {
    activeExtractor = await pipeline('feature-extraction', modelChoice, {
      device,
      dtype: 'q8',
    });
    activeModelId = modelChoice;
    activeBackend = device;
    return { backend: device, modelId: modelChoice };
  } catch (err) {
    if (device === 'webgpu') {
      activeExtractor = await pipeline('feature-extraction', modelChoice, {
        device: 'wasm',
        dtype: 'q8',
      });
      activeModelId = modelChoice;
      activeBackend = 'wasm';
      return { backend: 'wasm', modelId: modelChoice };
    }
    throw err;
  }
}

async function embedTexts(
  texts: string[],
  modelChoice: ModelChoice,
  preferWebGPU: boolean,
  wasmBaseUrl?: string
): Promise<{ vectors: number[][]; backend: string; elapsedMs: number; modelId: string }> {
  const t0 = performance.now();
  if (modelChoice === 'local-semantic-v1') {
    const vectors = texts.map((t) => encodeLocalSemanticVector(t));
    return {
      vectors,
      backend: 'local-js',
      elapsedMs: Number((performance.now() - t0).toFixed(2)),
      modelId: 'local-semantic-v1',
    };
  }

  if (modelChoice === POTION_MODEL) {
    try {
      const vectors = await (await ensurePotion(wasmBaseUrl)).embed(texts.slice(0, 64));
      return { vectors, backend: 'wasm', elapsedMs: performance.now() - t0, modelId: modelChoice };
    } finally {
      // A ranking batch is optional and bounded. Release its session when an AI detector is already resident.
      if (residentAiDetector()) await releasePotion();
    }
  }
  const info = await ensureModel(modelChoice, preferWebGPU, wasmBaseUrl);
  const formatted = modelChoice.includes('e5')
    ? texts.map((t) => `passage: ${t}`)
    : texts;

  const output = await activeExtractor(formatted, { pooling: 'mean', normalize: true });
  const data = output.data as Float32Array;
  const dims = output.dims as number[];
  const dim = dims[dims.length - 1] || 384;
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i++) {
    const start = i * dim;
    const slice = Array.from(data.subarray(start, start + dim));
    vectors.push(l2Normalize(slice));
  }

  return {
    vectors,
    backend: info.backend,
    elapsedMs: Number((performance.now() - t0).toFixed(2)),
    modelId: info.modelId,
  };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  if (req.type === 'cancel') {
    if (activeAiRequest?.id === req.id) activeAiRequest.controller.abort();
    return;
  }
  try {
    if (req.type === 'release_ai') {
      await releaseAiModel('idle release');
      await releaseExtractor();
      await releasePotion();
      reply({ id: req.id, ok: true });
      return;
    }
    if (req.type === 'detect_ai' && req.detector) {
      await releasePotion();
      const request = { id: req.id, controller: new AbortController() };
      activeAiRequest = request;
      let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = Date.now() + 115_000;
        deadlineTimer = setTimeout(() => request.controller.abort(), 115_000);
        const result = await detectAiBatch(
          req.detector, req.items ?? [], () => Date.now() >= deadline, req.wasmBaseUrl, request.controller.signal, releaseExtractor, req.detector === 'image' ? req.imageModel : req.textModel, req.diagnostics,
        );
        reply({ id: req.id, ok: true, result });
      } finally {
        clearTimeout(deadlineTimer);
        if (activeAiRequest === request) activeAiRequest = undefined;
      }
      return;
    }

    if (req.type === 'capabilities') {
      // Only probe WebGPU when a neural model is actually in use. The bundled
      // local engine never needs an adapter, and probing on machines without
      // one produces a noisy "No available adapters" warning.
      const webgpu =
        req.modelChoice && req.modelChoice !== 'local-semantic-v1' && req.modelChoice !== POTION_MODEL && req.preferWebGPU !== false
          ? await detectWebGPU()
          : false;
      reply({
        id: req.id,
        ok: true,
        result: {
          webgpu,
          wasmSimd: typeof WebAssembly === 'object',
          hardwareConcurrency: self.navigator?.hardwareConcurrency || 2,
          activeBackend: potion ? 'wasm' : activeBackend,
          loadedModel: potion ? POTION_MODEL : activeModelId,
        } satisfies WorkerCapabilities,
      });
      return;
    }

    if (req.type === 'init') {
      const info = await ensureModel(
        req.modelChoice || 'local-semantic-v1',
        req.preferWebGPU !== false,
        req.wasmBaseUrl
      );
      reply({ id: req.id, ok: true, result: info });
      return;
    }

    if (req.type === 'embed_batch') {
      const res = await embedTexts(
        req.texts || [],
        req.modelChoice || 'local-semantic-v1',
        req.preferWebGPU !== false,
        req.wasmBaseUrl
      );
      reply({ id: req.id, ok: true, result: res });
      return;
    }

    if (req.type === 'benchmark') {
      const sampleTexts = [
        'Quantized open-weights DeepSeek and Qwen models running at 50 tok/s locally with GGUF.',
        'Unpopular opinion: everyone who disagrees with this is completely delusional, wake up!',
        'Just shipped a clean TypeScript refactor for our browser extension indexeddb storage layer.',
        'Great thread breaking down the latency tradeoffs between WebGPU and WASM SIMD kernels.',
      ];
      const res = await embedTexts(
        sampleTexts,
        req.modelChoice || 'local-semantic-v1',
        req.preferWebGPU !== false,
        req.wasmBaseUrl
      );
      reply({
        id: req.id,
        ok: true,
        result: {
          ...res,
          perPostMs: Number((res.elapsedMs / sampleTexts.length).toFixed(2)),
          dim: res.vectors[0]?.length || 0,
        },
      });
    }
  } catch (err: any) {
    reply({
      id: req.id,
      ok: false,
      error: err?.message || String(err),
    });
  }
};
