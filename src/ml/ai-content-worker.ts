import type { PipelineType } from '@huggingface/transformers';
import { readAiScores, writeAiScores } from '../storage/db';
import { AI_IMAGE_THRESHOLD, AI_TEXT_THRESHOLD } from './ai-content';

export type AiDetectorKind = 'text' | 'image';
export type AiInput = { id: string; values: string[] };
export type AiOutcome = 'likely' | 'ambiguous' | 'no_evidence' | 'failed' | 'deferred';
export type AiDetectionResult = {
  outcomes: Array<{ id: string; outcome: AiOutcome }>;
  cacheHits: number;
  inferences: number;
  modelLoadMs: number;
  inferenceMs: number;
};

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
type Detector = { classify(value: string): Promise<Score[]>; dispose(): Promise<unknown> };
let active: { kind: AiDetectorKind; detector: Detector } | undefined;
const failures = new Map<AiDetectorKind, number>();

export async function releaseAiModel(): Promise<void> {
  const previous = active;
  active = undefined;
  await previous?.detector.dispose();
}

async function loadDetector(kind: AiDetectorKind, wasmBaseUrl?: string): Promise<Detector> {
  if (active?.kind === kind) return active.detector;
  if ((failures.get(kind) ?? 0) > Date.now()) throw new Error('AI model temporarily unavailable');
  await releaseAiModel();
  const model = MODELS[kind];
  try {
    const { env, pipeline } = await import('@huggingface/transformers');
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    if (env.backends.onnx.wasm) {
      env.backends.onnx.wasm.numThreads = 1;
      if (wasmBaseUrl) env.backends.onnx.wasm.wasmPaths = wasmBaseUrl;
    }
    let detector: Detector;
    if (kind === 'text') {
      const classifier = await pipeline('text-classification', model.id, {
        revision: model.revision, dtype: model.dtype, device: 'wasm',
      });
      detector = {
        classify: async (value) => await classifier(value, { top_k: 2, truncation: true }) as Score[],
        dispose: () => classifier.dispose(),
      };
    } else {
      const classifier = await pipeline('image-classification', model.id, {
        revision: model.revision, dtype: model.dtype, device: 'wasm',
      });
      detector = {
        classify: async (value) => await classifier(value, { top_k: 2 }) as Score[],
        dispose: () => classifier.dispose(),
      };
    }
    active = { kind, detector };
    return detector;
  } catch (error) {
    failures.set(kind, Date.now() + 60_000);
    throw error;
  }
}

async function inputKey(kind: AiDetectorKind, value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const model = MODELS[kind];
  return ['v1', kind, model.revision, model.dtype, hash].join(':');
}

export async function detectAiBatch(
  kind: AiDetectorKind, items: AiInput[], isObsolete: () => boolean, wasmBaseUrl?: string,
): Promise<AiDetectionResult> {
  const model = MODELS[kind];
  const result: AiDetectionResult = { outcomes: [], cacheHits: 0, inferences: 0, modelLoadMs: 0, inferenceMs: 0 };
  const distinctValues = [...new Set(items.flatMap(({ values }) => values))];
  const keys = new Map(await Promise.all(distinctValues.map(async (value) => [value, await inputKey(kind, value)] as const)));
  const cached = await readAiScores([...keys.values()]).catch(() => new Map<string, number>());
  const scored = new Map<string, number>();
  const failed = new Set<string>();
  let detector: Detector | undefined;
  let loadFailed = false;
  for (const { id, values } of items) {
    let bestScore = 0;
    let incomplete: 'failed' | 'deferred' | undefined;
    for (const value of values) {
      const key = keys.get(value)!;
      let score = scored.get(key) ?? cached.get(key);
      if (score !== undefined) {
        result.cacheHits++;
      } else if (isObsolete()) {
        incomplete ??= 'deferred';
        continue;
      } else if (failed.has(key) || loadFailed) {
        incomplete = 'failed';
        continue;
      } else {
        if (!detector) {
          const started = performance.now();
          try {
            detector = await loadDetector(kind, wasmBaseUrl);
          } catch {
            loadFailed = true;
            incomplete = 'failed';
            continue;
          } finally {
            result.modelLoadMs += performance.now() - started;
          }
        }
        if (isObsolete()) {
          incomplete ??= 'deferred';
          continue;
        }
        const started = performance.now();
        try {
          const scores = await detector.classify(value);
          score = scores.find((entry) => entry.label.toLowerCase() === model.label)?.score;
          if (score === undefined || !Number.isFinite(score) || score < 0 || score > 1) {
            throw new Error('Missing expected AI classification score');
          }
          scored.set(key, score);
          result.inferences++;
        } catch {
          incomplete = 'failed';
          failed.add(key);
          continue;
        } finally {
          result.inferenceMs += performance.now() - started;
        }
      }
      bestScore = Math.max(bestScore, score);
      if (bestScore >= model.threshold) break;
    }
    const outcome = bestScore >= model.threshold ? 'likely' : incomplete ??
      (bestScore >= 0.8 ? 'ambiguous' : 'no_evidence');
    result.outcomes.push({ id, outcome });
  }
  await writeAiScores(scored).catch(() => {});
  return result;
}
