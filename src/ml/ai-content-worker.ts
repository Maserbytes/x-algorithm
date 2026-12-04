import { readAiScores, writeAiScores } from '../storage/db';
import {
  AI_MODELS_META,
  aiInputKey,
  type AiDetectionResult,
  type AiDetectorKind,
  type AiInput,
  type AiModelLoadReason,
  type QaThreads,
} from './ai-content';

export type { AiDetectionResult, AiDetectorKind, AiInput, AiOutcome } from './ai-content';

type Score = { label: string; score: number };
type Detector = {
  classify(value: string, isObsolete: () => boolean, onImageLoad: (ms: number) => void, signal?: AbortSignal): Promise<Score[] | null>;
  dispose(): Promise<unknown>;
};
let active: { kind: AiDetectorKind; detector: Detector } | undefined;
let lastEviction: Exclude<AiModelLoadReason, 'empty worker'> | undefined;
const failures = new Map<AiDetectorKind, number>();
let requested = 1;
let readEffective = () => 0;
let enabled = false;
let wasmConfigured = false;
const NativeWorker = globalThis.Worker;
const workerNames: string[] = [];

export function configureQaThreads(count: 1 | 2 | undefined): void {
  if (!count) return;
  if (!enabled) {
    enabled = true;
    requested = count;
    if (NativeWorker) {
      globalThis.Worker = class extends NativeWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          workerNames.push(options?.name ?? '(unnamed)');
        }
      };
    }
  }
  if (requested !== count) throw new Error('Thread changes require a fresh Chromium profile session');
}

export async function releaseAiModel(reason: Exclude<AiModelLoadReason, 'empty worker'>): Promise<void> {
  const previous = active;
  active = undefined;
  if (previous) lastEviction = reason;
  await previous?.detector.dispose();
}

export function residentAiDetector(): AiDetectorKind | undefined {
  return active?.kind;
}

async function loadDetector(kind: AiDetectorKind, wasmBaseUrl?: string): Promise<Detector> {
  if (active?.kind === kind) return active.detector;
  await releaseAiModel('detector switch');
  const model = AI_MODELS_META[kind];
  try {
    const { env, pipeline, RawImage, AutoProcessor, AutoModelForImageClassification, ImageClassificationPipeline } =
      await import('@huggingface/transformers');
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    if (env.backends.onnx.wasm) {
      if (!wasmConfigured) env.backends.onnx.wasm.numThreads = requested;
      wasmConfigured = true;
      readEffective = () => env.backends.onnx.wasm?.numThreads ?? 0;
      if (wasmBaseUrl) env.backends.onnx.wasm.wasmPaths = wasmBaseUrl;
    }
    // Transformers.js's startup preflight omits the requested revision when
    // discovering config/tokenizer/processor files. While the serial worker
    // initializes a detector, have discovery and loading share pinned keys.
    const initializePinned = async <T>(load: () => Promise<T>): Promise<T> => {
      const previous = env.remotePathTemplate;
      env.remotePathTemplate = `{model}/resolve/${encodeURIComponent(model.revision)}/`;
      try { return await load(); }
      finally { env.remotePathTemplate = previous; }
    };
    let detector: Detector;
    if (kind === 'text') {
      const classifier = await initializePinned(() => pipeline('text-classification', model.id, {
        revision: model.revision, dtype: model.dtype, device: 'wasm',
      }));
      detector = {
        classify: async (value) => await classifier(value, { top_k: 2, truncation: true }) as Score[],
        dispose: () => classifier.dispose(),
      };
    } else {
      // The generic image pipeline probes for a tokenizer this model does
      // not have. The unsuccessful lookup isn't cached and fails offline.
      // Instantiate the same vision classifier with its required components.
      const classifier = await initializePinned(async () => {
        const options = { revision: model.revision, dtype: model.dtype, device: 'wasm' as const };
        const processor = await AutoProcessor.from_pretrained(model.id, options);
        const imageModel = await AutoModelForImageClassification.from_pretrained(model.id, options);
        return new ImageClassificationPipeline({ task: 'image-classification', model: imageModel, processor });
      });
      detector = {
        classify: async (value, isObsolete, onImageLoad, signal) => {
          const started = performance.now();
          let image: InstanceType<typeof RawImage>;
          try {
            // In browsers RawImage.fromURL uses env.fetch, requires status 200,
            // and decodes response.blob(). Keep that exact input path, but pass
            // the request's signal so scrolling away can release a stalled fetch.
            const response = await env.fetch(value, { signal });
            if (response.status !== 200) throw new Error('Unable to load image for local classification');
            image = await RawImage.fromBlob(await response.blob());
          } catch (error) {
            if (signal?.aborted || isObsolete()) return null;
            throw error;
          } finally {
            onImageLoad(performance.now() - started);
          }
          // Decoding or ONNX execution already in progress cannot be interrupted here.
          return signal?.aborted || isObsolete() ? null : await classifier(image, { top_k: 2 }) as Score[];
        },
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

export async function detectAiBatch(
  kind: AiDetectorKind, items: AiInput[], isObsolete: () => boolean, wasmBaseUrl?: string, signal?: AbortSignal, beforeModelLoad?: () => Promise<void>,
): Promise<AiDetectionResult> {
  const model = AI_MODELS_META[kind];
  const result: AiDetectionResult = { outcomes: [], cacheHits: 0, inferences: 0, modelLoadMs: 0, inferenceMs: 0, imageLoadMs: 0 };
  const qaScores: number[] = [];
  const distinctValues = [...new Set(items.flatMap(({ values }) => values))];
  const keys = new Map(await Promise.all(distinctValues.map(async (value) => [value, await aiInputKey(kind, value)] as const)));
  const cached = await readAiScores([...keys.values()]).catch(() => new Map<string, number>());
  const scored = new Map<string, number>();
  const failed = new Set<string>();
  let detector: Detector | undefined;
  let loadFailed = false;
  for (const { id, values } of items) {
    // A score completed by an earlier job can resolve the entire post. Do not
    // evict the resident model just to score a sibling photo unnecessarily.
    if (values.some((value) => (scored.get(keys.get(value)!) ?? cached.get(keys.get(value)!) ?? 0) >= model.threshold)) {
      result.cacheHits++;
      result.outcomes.push({ id, outcome: 'likely' });
      continue;
    }
    let bestScore = 0;
    let incomplete: 'failed' | 'deferred' | undefined;
    for (const value of values) {
      const key = keys.get(value)!;
      let score = scored.get(key) ?? cached.get(key);
      if (score !== undefined) {
        result.cacheHits++;
      } else if (signal?.aborted || isObsolete()) {
        incomplete ??= 'deferred';
        continue;
      } else if (failed.has(key) || loadFailed) {
        incomplete = 'failed';
        continue;
      } else {
        if (!detector) {
          const isResident = residentAiDetector() === kind;
          if (!isResident && (failures.get(kind) ?? 0) > Date.now()) {
            loadFailed = true;
            incomplete = 'failed';
            continue;
          }
          const started = isResident ? undefined : performance.now();
          try {
            if (started !== undefined && beforeModelLoad) await beforeModelLoad();
            if (signal?.aborted || isObsolete()) {
              incomplete ??= 'deferred';
              continue;
            }
            if (!isResident) result.modelLoadReason = active ? 'detector switch' : lastEviction ?? 'empty worker';
            detector = await loadDetector(kind, wasmBaseUrl);
          } catch {
            loadFailed = true;
            incomplete = 'failed';
            continue;
          } finally {
            if (started !== undefined) result.modelLoadMs += performance.now() - started;
          }
        }
        if (signal?.aborted || isObsolete()) {
          incomplete ??= 'deferred';
          continue;
        }
        const started = performance.now();
        try {
          const scores = await detector.classify(value, isObsolete, (ms) => { result.imageLoadMs += ms; }, signal);
          if (scores === null) {
            incomplete ??= 'deferred';
            continue;
          }
          score = scores.find((entry) => entry.label.toLowerCase() === model.label)?.score;
          if (score === undefined || !Number.isFinite(score) || score < 0 || score > 1) {
            throw new Error('Missing expected AI classification score');
          }
          scored.set(key, score);
          if (enabled) qaScores.push(score);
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
  if (enabled) result.qaThreads = {
    requested, effective: readEffective(), isolated: globalThis.crossOriginIsolated,
    workerNames: [...workerNames], scores: qaScores,
  } satisfies QaThreads;
  return result;
}
