import type { Pixels } from './sieve/pixels.js';
import { readAiScores, writeAiScores } from '../storage/db';
import {
  AI_MODELS_META,
  aiBlockEvidence, aiInputKey, aiModelMeta, type AiModelChoice, type AiImageTrace,
  type AiDetectionResult,
  type AiDetectorKind,
  type AiInput,
  type AiModelLoadReason,
  type SieveBackendStatus,
} from './ai-content';

export type { AiDetectionResult, AiDetectorKind, AiInput, AiOutcome } from './ai-content';

type Score = { label: string; score: number; rawLogits?: number[] };
type Detector = {
  classify(value: string, isObsolete: () => boolean, onImageLoad: (ms: number) => void, signal?: AbortSignal, trace?: AiImageTrace): Promise<Score[] | 'abstained' | null>;
  classifyPrepared?(image: Pixels, isObsolete: () => boolean, signal?: AbortSignal, trace?: AiImageTrace): Promise<Score[] | 'abstained' | null>;
  dispose(): Promise<unknown>;
  backendStatus?(): SieveBackendStatus;
};
let active: { kind: AiDetectorKind; modelChoice: AiModelChoice; detector: Detector } | undefined;
let lastEviction: Exclude<AiModelLoadReason, 'empty worker'> | undefined;
const failures = new Map<string, number>();

export async function releaseAiModel(reason: Exclude<AiModelLoadReason, 'empty worker'>): Promise<void> {
  const previous = active;
  active = undefined;
  if (previous) lastEviction = reason;
  await previous?.detector.dispose();
}

export function residentAiDetector(): AiDetectorKind | undefined {
  return active?.kind;
}

export function residentAiModel(): AiModelChoice | undefined {
  return active?.modelChoice;
}

async function loadDetector(kind: AiDetectorKind, modelChoice: AiModelChoice, wasmBaseUrl?: string): Promise<Detector> {
  if (active?.kind === kind && active.modelChoice === modelChoice) return active.detector;
  await releaseAiModel('detector switch');
  const model = AI_MODELS_META[kind];
  try {
    if (kind === 'image' && modelChoice !== 'legacy') {
      const { loadSieveDetector } = await import('./sieve/detector');
      const detector = await (modelChoice === 'sieve-auto'
        ? loadSieveDetector(wasmBaseUrl, true)
        : loadSieveDetector(wasmBaseUrl));
      active = { kind, modelChoice, detector };
      return detector;
    }
    if (kind === 'text' && modelChoice === 'modernbert-q8') {
      const { loadModernTextDetector } = await import('./modern-text');
      const detector = await loadModernTextDetector(wasmBaseUrl);
      active = { kind, modelChoice, detector };
      return detector;
    }
    const { env, pipeline, RawImage, AutoProcessor, AutoModelForImageClassification, ImageClassificationPipeline } =
      await import('@huggingface/transformers');
    env.allowLocalModels = false;
    env.useBrowserCache = true;
    if (env.backends.onnx.wasm) {
      env.backends.onnx.wasm.numThreads = 1;
      if (wasmBaseUrl) env.backends.onnx.wasm.wasmPaths = wasmBaseUrl;
    }
    // Transformers.js's startup preflight omits the requested revision when
    // discovering config/tokenizer/processor files. While the serial worker
    // initializes a detector, have discovery and loading share pinned keys.
    const initializePinned = async <T>(load: () => Promise<T>): Promise<T> => {
      const previous = env.remotePathTemplate;
      const originalFetch = env.fetch;
      const installedExtension = globalThis.location?.protocol === 'chrome-extension:';
      if (installedExtension) {
        // Preflight may probe optional model files. Do not acquire anything
        // outside the explicit, integrity-checked installer.
        env.fetch = (input, options) => {
          const url = input instanceof Request ? input.url : String(input);
          return url.startsWith('https://huggingface.co/')
            ? Promise.resolve(new Response(null, { status: 404 })) : originalFetch(input, options);
        };
      }
      env.remotePathTemplate = `{model}/resolve/${encodeURIComponent(model.revision)}/`;
      try { return await load(); }
      finally { env.remotePathTemplate = previous; env.fetch = originalFetch; }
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
    active = { kind, modelChoice, detector };
    return detector;
  } catch (error) {
    failures.set(kind + ':' + modelChoice, Date.now() + 60_000);
    throw error;
  }
}

export async function detectAiBatch(
  kind: AiDetectorKind, items: AiInput[], isObsolete: () => boolean, wasmBaseUrl?: string, signal?: AbortSignal, beforeModelLoad?: () => Promise<void>, modelChoice: AiModelChoice = 'legacy', diagnostics = false,
): Promise<AiDetectionResult> {
  const model = aiModelMeta(kind, modelChoice);
  const result: AiDetectionResult = { outcomes: [], cacheHits: 0, inferences: 0, modelLoadMs: 0, inferenceMs: 0, imageLoadMs: 0 };
  const traces = diagnostics && kind === 'image' ? (result.imageTrace = [] as AiImageTrace[]) : undefined;
  const adaptive = kind === 'image' && modelChoice === 'sieve-auto';
  const distinctValues = [...new Set(items.flatMap(({ values }) => values))];
  const buildKeys = async (choice: AiModelChoice) => new Map(await Promise.all(
    distinctValues.map(async (value) => [value, await aiInputKey(kind, value, choice)] as const),
  ));
  const keys = await buildKeys(adaptive ? 'sieve-q8' : modelChoice);
  const fp16Keys = adaptive ? await buildKeys('sieve-auto') : undefined;
  const cached = await readAiScores([...keys.values(), ...(fp16Keys?.values() ?? [])]).catch(() => new Map<string, number>());
  const scored = new Map<string, number>();
  const failed = new Set<string>();
  const abstained = new Set<string>();
  let detector: Detector | undefined;
  const cacheKey = (value: string) => {
    if (!adaptive) return keys.get(value)!;
    const backend = (detector ?? (active?.modelChoice === modelChoice ? active.detector : undefined))?.backendStatus?.();
    if (backend?.backend === 'webgpu-fp16') return fp16Keys!.get(value)!;
    return backend ? keys.get(value)! : undefined;
  };
  const getScore = (value: string) => {
    const key = cacheKey(value);
    return key === undefined ? undefined : scored.get(key) ?? cached.get(key);
  };
  const recordHit = (id: string, value: string, score: number, trace?: AiImageTrace, rawLogits?: number[]) => {
    const key = cacheKey(value);
    if (!key) return;
    const choice = adaptive && key !== fp16Keys!.get(value) ? 'sieve-q8' : modelChoice;
    result.evidence ??= Object.create(null);
    const hit = aiBlockEvidence(kind, choice, value, key, score, trace ? 'worker' : 'worker-cache', trace);
    if (rawLogits) hit.rawLogits = rawLogits;
    result.evidence![id] = hit;
  };
  let loadFailed = false;
  for (const { id, values } of items) {
    // A score completed by an earlier job can resolve the entire post. Do not
    // evict the resident model just to score a sibling photo unnecessarily.
    const cachedMatch = values.find((value) => (getScore(value) ?? 0) >= model.threshold);
    if (cachedMatch !== undefined) {
      recordHit(id, cachedMatch, getScore(cachedMatch)!);
      result.cacheHits++;
      if (traces) for (const url of values) {
        const score = getScore(url);
        traces.push({ id, url, stage: score === undefined ? 'skipped' : 'worker-cache', score });
      }
      result.outcomes.push({ id, outcome: 'likely' });
      continue;
    }
    let bestScore = 0;
    let incomplete: 'failed' | 'deferred' | 'abstained' | undefined;
    for (const value of values) {
      let score = getScore(value);
      let inferenceTrace: AiImageTrace | undefined;
      let rawLogits: number[] | undefined;
      if (score !== undefined) {
        result.cacheHits++;
        traces?.push({ id, url: value, stage: 'worker-cache', score });
      } else if (signal?.aborted || isObsolete()) {
        incomplete ??= 'deferred';
        continue;
      } else if (abstained.has(value)) {
        incomplete ??= 'abstained';
        continue;
      } else if (failed.has(value) || loadFailed) {
        incomplete = 'failed';
        continue;
      } else {
        let prepared: Pixels | undefined;
        const trace: AiImageTrace = { id, url: value, stage: 'worker' };
        if (trace) traces?.push(trace);
        const recordImageLoad = (ms: number) => { result.imageLoadMs += ms; if (trace) trace.imageMs = ms; };
        if (!detector) {
          const isResident = active?.kind === kind && active.modelChoice === modelChoice;
          if (!isResident && (failures.get(kind + ':' + modelChoice) ?? 0) > Date.now()) {
            loadFailed = true;
            incomplete = 'failed';
            continue;
          }
          // Both Sieve backends share the same image quality guard. Skip
          // GPU qualification and model eviction for photos it will reject.
          if (!isResident && (adaptive || (kind === 'image' && modelChoice === 'sieve-q8'))) {
            const started = performance.now();
            try {
              const { prepareSieveImage } = await import('./sieve/detector');
              const image = await prepareSieveImage(value, isObsolete, recordImageLoad, signal, trace);
              if (image === null) {
                incomplete ??= 'deferred';
                continue;
              }
              if (image === 'abstained') {
                abstained.add(value);
                incomplete ??= 'abstained';
                continue;
              }
              prepared = image;
            } catch (error) {
              if (trace) trace.detail = error instanceof Error ? error.message : String(error);
              incomplete = 'failed';
              failed.add(value);
              continue;
            } finally {
              result.inferenceMs += performance.now() - started;
            }
          }
          const started = isResident ? undefined : performance.now();
          try {
            if (started !== undefined && beforeModelLoad) await beforeModelLoad();
            if (signal?.aborted || isObsolete()) {
              incomplete ??= 'deferred';
              continue;
            }
            if (!isResident) result.modelLoadReason = active ? 'detector switch' : lastEviction ?? 'empty worker';
            detector = await loadDetector(kind, modelChoice, wasmBaseUrl);
            result.sieveBackend = detector.backendStatus?.();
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
        const known = getScore(value);
        if (known !== undefined) {
          result.cacheHits++;
          traces?.push({ id, url: value, stage: 'worker-cache', score: known });
          bestScore = Math.max(bestScore, known);
          if (bestScore >= model.threshold) {
            recordHit(id, value, known);
            break;
          }
          continue;
        }
        const started = performance.now();
        try {
          const scores = prepared && detector.classifyPrepared
            ? await detector.classifyPrepared(prepared, isObsolete, signal, trace)
            : await detector.classify(value, isObsolete, recordImageLoad, signal, trace);
          if (scores === null || signal?.aborted || isObsolete()) {
            if (trace) trace.detail = 'cancelled';
            incomplete ??= 'deferred';
            continue;
          }
          if (scores === 'abstained') {
            abstained.add(value);
            incomplete ??= 'abstained';
            continue;
          }
          const match = scores.find((entry) => entry.label.toLowerCase() === model.label);
          score = match?.score;
          rawLogits = match?.rawLogits;
          if (score === undefined || !Number.isFinite(score) || score < 0 || score > 1) {
            throw new Error('Missing expected AI classification score');
          }
          trace.score = score;
          inferenceTrace = trace;
          const key = cacheKey(value);
          if (key !== undefined) scored.set(key, score);
          result.inferences++;
          if (kind === 'image') result.executedImageModel = modelChoice === 'modernbert-q8' ? 'legacy' : modelChoice;
          else result.executedTextModel = modelChoice === 'modernbert-q8' ? modelChoice : 'legacy';
        } catch (error) {
          if (trace) trace.detail = error instanceof Error ? error.message : String(error);
          incomplete = 'failed';
          failed.add(value);
          continue;
        } finally {
          result.sieveBackend = detector.backendStatus?.();
          const elapsed = performance.now() - started;
          result.inferenceMs += elapsed;
          if (trace) trace.modelMs = elapsed - (prepared ? 0 : (trace.imageMs ?? 0));
        }
      }
      bestScore = Math.max(bestScore, score);
      if (bestScore >= model.threshold) {
        recordHit(id, value, score, inferenceTrace, rawLogits);
        break;
      }
    }
    const outcome = bestScore >= model.threshold ? 'likely' : incomplete ??
      (bestScore >= 0.8 ? 'ambiguous' : 'no_evidence');
    result.outcomes.push({ id, outcome });
  }
  await writeAiScores(scored).catch(() => {});
  return result;
}
