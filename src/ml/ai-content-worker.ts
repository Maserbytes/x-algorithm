import type { PipelineType } from '@huggingface/transformers';
import { AI_IMAGE_THRESHOLD, AI_TEXT_THRESHOLD } from './ai-content';

export type AiDetectorKind = 'text' | 'image';
export type AiInput = { id: string; values: string[] };

const MODELS = {
  text: {
    task: 'text-classification',
    id: 'onnx-community/tmr-ai-text-detector-ONNX',
    revision: 'b9aa251e5bcda7e429fcc936767d921435945b60',
    dtype: 'q8',
    label: 'ai',
    threshold: AI_TEXT_THRESHOLD,
  },
  image: {
    task: 'image-classification',
    id: 'Tamarillo/ai-image-forensics-guard-tiny',
    revision: '9f10e7139ec3d3a1a408ca1fd66b9a24e9600f9c',
    dtype: 'fp32',
    label: 'artificial',
    threshold: AI_IMAGE_THRESHOLD,
  },
} as const satisfies Record<AiDetectorKind, { task: PipelineType; id: string; revision: string; dtype: string; label: string; threshold: number }>;

type Score = { label: string; score: number };
type Detector = (value: string) => Promise<Score[]>;
const models = new Map<AiDetectorKind, Promise<Detector>>();
const queues = new Map<AiDetectorKind, Promise<unknown>>();
const failures = new Map<AiDetectorKind, number>();
const cached = new Map<string, boolean>();

function loadDetector(kind: AiDetectorKind, wasmBaseUrl?: string): Promise<Detector> {
  const existing = models.get(kind);
  if (existing) return existing;
  if ((failures.get(kind) ?? 0) > Date.now()) return Promise.reject(new Error('AI model temporarily unavailable'));
  const model = MODELS[kind];
  const loading = import('@huggingface/transformers').then(async ({ env, pipeline }) => {
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    if (env.backends.onnx.wasm) {
      env.backends.onnx.wasm.numThreads = 1;
      if (wasmBaseUrl) env.backends.onnx.wasm.wasmPaths = wasmBaseUrl;
    }
    if (kind === 'text') {
      const classify = await pipeline('text-classification', model.id, {
        revision: model.revision, dtype: model.dtype, device: 'wasm',
      });
      return async (value: string) => await classify(value, { top_k: 2, truncation: true }) as Score[];
    }
    const classify = await pipeline('image-classification', model.id, {
      revision: model.revision, dtype: model.dtype, device: 'wasm',
    });
    return async (value: string) => await classify(value, { top_k: 2 }) as Score[];
  }).catch((error) => {
    models.delete(kind);
    failures.set(kind, Date.now() + 60_000);
    throw error;
  });
  models.set(kind, loading);
  return loading;
}

export function detectAiBatch(kind: AiDetectorKind, items: AiInput[], wasmBaseUrl?: string): Promise<string[]> {
  const expiresAt = Date.now() + 230_000;
  const task = (queues.get(kind) ?? Promise.resolve()).catch(() => {}).then(async () => {
    if (Date.now() >= expiresAt) return [];
    const detector = await loadDetector(kind, wasmBaseUrl);
    const model = MODELS[kind];
    const matched: string[] = [];
    let didScore = false;
    let lastError: unknown;
    for (const { id, values } of items) {
      if (Date.now() >= expiresAt) break;
      for (const value of values) {
        const key = kind + ':' + value;
        let positive = cached.get(key);
        if (positive === undefined) {
          try {
            const scores = await detector(value);
            positive = scores.some((score) => score.label.toLowerCase() === model.label && score.score >= model.threshold);
            cached.set(key, positive);
            if (cached.size > 1000) cached.delete(cached.keys().next().value!);
          } catch (error) {
            lastError = error;
            continue;
          }
        }
        didScore = true;
        if (positive) {
          matched.push(id);
          break;
        }
      }
    }
    if (!didScore && lastError) throw lastError;
    return matched;
  });
  queues.set(kind, task);
  return task;
}
