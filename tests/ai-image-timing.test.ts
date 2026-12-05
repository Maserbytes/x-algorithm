import { afterEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  clock: 0,
  loadSieve: vi.fn(),
  prepareSieve: vi.fn(),
  loadModern: vi.fn(),
  modernClassify: vi.fn(),
  modernDispose: vi.fn(),
  sieveClassify: vi.fn(),
  sieveDispose: vi.fn(),
  hub: { remotePathTemplate: '{model}/resolve/{revision}/' },
  fetch: vi.fn(),
  decode: vi.fn(),
  classify: Object.assign(vi.fn(), { dispose: vi.fn() }),
  pipeline: vi.fn(),
  processor: vi.fn(),
  imagePipeline: vi.fn(),
  write: vi.fn(),
  read: vi.fn(),
}));
vi.mock('@huggingface/transformers', () => ({
  env: Object.assign(f.hub, { fetch: f.fetch, backends: { onnx: { wasm: {} } } }),
  pipeline: f.pipeline,
  AutoProcessor: { from_pretrained: f.processor },
  AutoModelForImageClassification: { from_pretrained: (id: string, opts: unknown) => f.pipeline('image-classification', id, opts) },
  ImageClassificationPipeline: class {
    constructor(components: unknown) { return f.imagePipeline(components); }
  },
  RawImage: { fromBlob: f.decode },
}));
vi.mock('../src/ml/modern-text', () => ({ loadModernTextDetector: f.loadModern }));
vi.mock('../src/ml/sieve/detector', () => ({ loadSieveDetector: f.loadSieve, prepareSieveImage: f.prepareSieve }));
vi.mock('../src/storage/db', () => ({
  readAiScores: f.read,
  writeAiScores: f.write,
}));

afterEach(() => { vi.restoreAllMocks(); });

async function fixture() {
  vi.resetModules();
  vi.clearAllMocks();
  f.clock = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => f.clock);
  f.pipeline.mockImplementation(async () => {
    f.clock += 23;
    return f.classify;
  });
  f.classify.mockImplementation(async () => {
    f.clock += 31;
    return [{ label: 'artificial', score: 0.99 }];
  });
  f.processor.mockResolvedValue({ fixture: 'image processor' });
  f.imagePipeline.mockImplementation(({model}) => model);
  f.write.mockResolvedValue(undefined);
  f.read.mockResolvedValue(new Map());
  f.prepareSieve.mockResolvedValue({ width: 32, height: 32, data: new Uint8ClampedArray(4096) });
  f.fetch.mockImplementation(async () => new Response(new Blob()));
  return import('../src/ml/ai-content-worker');
}

const url = 'https://pbs.twimg.com/media/pilot?name=small';

it('reports image fetch and decode separately without changing the scored outcome', async () => {
  const { detectAiBatch } = await fixture();
  const decoded = { fixture: 'decoded image' };
  f.decode.mockImplementation(async () => { f.clock += 11; return decoded; });
  const result = await detectAiBatch('image', [{ id: '1', values: [url] }], () => false);
  expect(f.fetch).toHaveBeenCalledExactlyOnceWith(url, { signal: undefined });
  expect(f.decode).toHaveBeenCalledExactlyOnceWith(expect.any(Blob));
  expect(f.classify).toHaveBeenCalledExactlyOnceWith(decoded, { top_k: 2 });
  expect(result).toMatchObject({
    modelLoadMs: 23, imageLoadMs: 11, inferenceMs: 42, inferences: 1,
    outcomes: [{ id: '1', outcome: 'likely' }],
  });
  expect([...f.write.mock.calls[0]![0].values()]).toEqual([0.99]);
});

it('never runs or caches a prediction if an image-only job becomes obsolete while decoding', async () => {
  const { detectAiBatch } = await fixture();
  let obsolete = false;
  f.decode.mockImplementation(async () => { f.clock += 17; obsolete = true; return {}; });
  const result = await detectAiBatch('image', [{ id: '1', values: [url] }], () => obsolete);
  expect(f.classify).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    imageLoadMs: 17, inferenceMs: 17, inferences: 0,
    outcomes: [{ id: '1', outcome: 'deferred' }],
  });
  expect(f.write).toHaveBeenCalledExactlyOnceWith(new Map());
});

it('reports failed image loading without caching it as human content', async () => {
  const { detectAiBatch } = await fixture();
  f.decode.mockImplementation(async () => { f.clock += 8; throw Error('bad image'); });
  const result = await detectAiBatch('image', [{ id: '1', values: [url] }], () => false);
  expect(f.classify).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    imageLoadMs: 8, inferences: 0, outcomes: [{ id: '1', outcome: 'failed' }],
  });
  expect(f.write).toHaveBeenCalledExactlyOnceWith(new Map());
});

it('aborts an in-flight photo download and frees the serial worker for the next image', async () => {
  const { detectAiBatch } = await fixture();
  const controller = new AbortController();
  let begin!: () => void;
  const downloading = new Promise<void>((resolve) => { begin = resolve; });
  f.fetch.mockImplementationOnce((_url, { signal }: { signal: AbortSignal }) =>
    new Promise<Response>((_resolve, reject) => {
      signal.addEventListener('abort', () => { f.clock += 7; reject(signal.reason); }, { once: true });
      begin();
    }),
  );
  const pending = detectAiBatch('image', [{ id: '1', values: [url] }], () => false, undefined, controller.signal);
  await downloading;
  controller.abort();
  const cancelled = await pending;
  expect(cancelled).toMatchObject({ imageLoadMs: 7, inferences: 0, outcomes: [{ id: '1', outcome: 'deferred' }] });
  expect(f.decode).not.toHaveBeenCalled();
  expect(f.classify).not.toHaveBeenCalled();
  expect(f.write).toHaveBeenCalledExactlyOnceWith(new Map());

  const decoded = { fixture: 'decoded image' };
  f.decode.mockResolvedValue(decoded);
  const next = await detectAiBatch('image', [{ id: '2', values: [url] }], () => false);
  expect(next.outcomes).toEqual([{ id: '2', outcome: 'likely' }]);
  expect(f.classify).toHaveBeenCalledExactlyOnceWith(decoded, { top_k: 2 });
  expect(f.pipeline).toHaveBeenCalledTimes(1);
});

it('aborts image-body consumption without caching unscored results', async () => {
  const { detectAiBatch } = await fixture();
  const controller = new AbortController();
  f.fetch.mockImplementationOnce(async () => ({
    status: 200,
    blob: async () => { controller.abort(); throw controller.signal.reason; },
  }));
  const result = await detectAiBatch('image', [{ id: '1', values: [url] }], () => false, undefined, controller.signal);
  expect(result.outcomes).toEqual([{ id: '1', outcome: 'deferred' }]);
  expect(f.decode).not.toHaveBeenCalled();
  expect(f.write).toHaveBeenCalledExactlyOnceWith(new Map());
});

it('routes the worker cancel message only to the matching photo request', async () => {
  await fixture();
  const runtime = { onmessage: null as null | ((event: { data: object }) => Promise<void>), postMessage: vi.fn() };
  vi.stubGlobal('self', runtime);
  try {
    await import('../src/ml/ml.worker');
    let signalSeen!: (signal: AbortSignal) => void;
    const signalReady = new Promise<AbortSignal>((resolve) => { signalSeen = resolve; });
    f.fetch.mockImplementationOnce((_value, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        signalSeen(signal);
      }));
    const result = runtime.onmessage!({ data: {
      type: 'detect_ai', id: 'photo-1', detector: 'image', items: [{ id: 'post-1', values: [url] }],
    } });
    const signal = await signalReady;
    await runtime.onmessage!({ data: { type: 'cancel', id: 'other-photo' } });
    expect(signal.aborted).toBe(false);
    await runtime.onmessage!({ data: { type: 'cancel', id: 'photo-1' } });
    await result;
    expect(signal.aborted).toBe(true);
    expect(runtime.postMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      id: 'photo-1', ok: true, result: expect.objectContaining({ outcomes: [{ id: 'post-1', outcome: 'deferred' }] }),
    }));
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps the last measured batch visible when a later request is entirely cache hits', async () => {
  const { describeAiTiming, retainLastAiTiming } = await import('../src/ml/ai-content');
  const previous = { queueWaitMs: 10, modelLoadMs: 1200, imageLoadMs: 350, inferenceMs: 700 };
  const cacheOnly = { outcomes: [], cacheHits: 1, inferences: 0, modelLoadMs: 0, inferenceMs: 0, imageLoadMs: 0 };
  expect(retainLastAiTiming(undefined, cacheOnly, 0)).toBeUndefined();
  expect(retainLastAiTiming(previous, cacheOnly, 0)).toBe(previous);
  expect(retainLastAiTiming(previous, cacheOnly, 500)).toBe(previous);
  expect(describeAiTiming('image', previous)).toBe('queue 10 ms · model load 1.20 s · fetch & decode 350 ms · preprocess & run 350 ms');
  expect(describeAiTiming('text', { ...previous, imageLoadMs: 0 })).not.toContain('fetch & decode');
});

it('keeps the resident model for uncached images after a cache-only request for another detector', async () => {
  const { detectAiBatch } = await fixture();
  const { aiInputKey } = await import('../src/ml/ai-content');
  f.decode.mockResolvedValue({});
  const disposeExtractor = vi.fn().mockResolvedValue(undefined);
  await detectAiBatch('image', [{ id: '1', values: [url] }], () => false, undefined, undefined, disposeExtractor);
  const cachedText = 'known text input';
  f.read.mockResolvedValueOnce(new Map([[await aiInputKey('text', cachedText), 0.12]]));
  const cached = await detectAiBatch('text', [{ id: '2', values: [cachedText] }], () => false, undefined, undefined, disposeExtractor);
  expect(cached.outcomes[0]?.outcome).toBe('no_evidence');
  const later = await detectAiBatch('image', [{ id: '3', values: [url + '&second'] }], () => false, undefined, undefined, disposeExtractor);
  expect(later).toMatchObject({ inferences: 1, modelLoadMs: 0, outcomes: [{ id: '3', outcome: 'likely' }] });
  expect(f.pipeline).toHaveBeenCalledOnce();
});

it('uses an already-likely sibling photo before starting a new model', async () => {
  const { detectAiBatch } = await fixture();
  const { aiInputKey } = await import('../src/ml/ai-content');
  const known = url + '&known';
  f.read.mockResolvedValueOnce(new Map([[await aiInputKey('image', known), 0.99]]));
  const result = await detectAiBatch('image', [{ id: '1', values: [url, known] }], () => false);
  expect(result).toMatchObject({ cacheHits: 1, inferences: 0, modelLoadMs: 0, outcomes: [{ id: '1', outcome: 'likely' }] });
  expect(f.pipeline).not.toHaveBeenCalled();
  expect(f.fetch).not.toHaveBeenCalled();
});

it('does not evict a neural ranking model to serve an AI result already in the score cache', async () => {
  await fixture();
  const { aiInputKey } = await import('../src/ml/ai-content');
  const runtime = { onmessage: null as null | ((event: { data: object }) => Promise<void>), postMessage: vi.fn() };
  vi.stubGlobal('self', runtime);
  try {
    await import('../src/ml/ml.worker');
    await runtime.onmessage!({ data: { type: 'init', id: 'ranking', modelChoice: 'Xenova/all-MiniLM-L6-v2', preferWebGPU: false } });
    expect(runtime.postMessage).toHaveBeenCalledWith(expect.objectContaining({ ok: true, id: 'ranking' }));
    f.read.mockResolvedValueOnce(new Map([[await aiInputKey('image', url), 0.99]]));
    await runtime.onmessage!({ data: { type: 'detect_ai', id: 'cached', detector: 'image', items: [{ id: 'post', values: [url] }] } });
    expect(runtime.postMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 'cached', ok: true, result: expect.objectContaining({ outcomes: [{ id: 'post', outcome: 'likely' }] }),
    }));
    expect(f.classify.dispose).not.toHaveBeenCalled();
    expect(f.pipeline).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('leaves other models alone while the requested detector is in failure backoff', async () => {
  const { detectAiBatch } = await fixture();
  f.pipeline.mockRejectedValueOnce(new Error('Fixture could not load image detector'));
  const releaseOther = vi.fn().mockResolvedValue(undefined);
  const items = [{ id: '1', values: [url] }];
  const first = await detectAiBatch('image', items, () => false, undefined, undefined, releaseOther);
  const retry = await detectAiBatch('image', items, () => false, undefined, undefined, releaseOther);
  expect(first.outcomes).toEqual([{ id: '1', outcome: 'failed' }]);
  expect(retry.outcomes).toEqual(first.outcomes);
  expect(retry.modelLoadMs).toBe(0);
  expect(releaseOther).toHaveBeenCalledOnce();
  expect(f.pipeline).toHaveBeenCalledOnce();
});

it('distinguishes a true model load, warm reuse, and a reload after idle release', async () => {
  const { detectAiBatch, releaseAiModel } = await fixture();
  const { describeAiTiming, retainLastAiTiming } = await import('../src/ml/ai-content');
  f.decode.mockResolvedValue({});
  const infer = (id: string) => detectAiBatch('image', [{ id, values: [url + '&' + id] }], () => false);
  const cold = await infer('cold');
  expect(cold).toMatchObject({ modelLoadReason: 'empty worker', modelLoadMs: 23 });
  const warm = await infer('warm');
  expect(warm.modelLoadMs).toBe(0);
  expect(warm.modelLoadReason).toBeUndefined();
  await releaseAiModel('idle release');
  const reloaded = await infer('reloaded');
  expect(reloaded.modelLoadReason).toBe('idle release');
  expect(describeAiTiming('image', retainLastAiTiming(undefined, reloaded, 0)!)).toContain('model load 23 ms (idle release)');
});

it('reports an actual detector or ranking switch without changing scores', async () => {
  const { detectAiBatch, releaseAiModel } = await fixture();
  f.decode.mockResolvedValue({});
  await detectAiBatch('image', [{ id: '1', values: [url] }], () => false);
  f.classify.mockResolvedValueOnce([{ label: 'AI', score: 0.99 }]);
  const switched = await detectAiBatch('text', [{ id: '2', values: ['different text'] }], () => false);
  expect(switched).toMatchObject({ modelLoadReason: 'detector switch', outcomes: [{ id: '2', outcome: 'likely' }] });
  await releaseAiModel('ranking switch');
  const afterRanking = await detectAiBatch('image', [{ id: '3', values: [url + '&new'] }], () => false);
  expect(afterRanking).toMatchObject({ modelLoadReason: 'ranking switch', outcomes: [{ id: '3', outcome: 'likely' }] });
});

it('pins pipeline discovery to the model revision and restores the library settings after setup', async () => {
  const { detectAiBatch } = await fixture();
  const { AI_MODELS_META } = await import('../src/ml/ai-content');
  f.decode.mockResolvedValue({});
  const seen: string[] = [];
  f.pipeline.mockImplementationOnce(async () => {
    seen.push(f.hub.remotePathTemplate);
    return f.classify;
  });
  const image = await detectAiBatch('image', [{ id: 'a', values: [url] }], () => false);
  expect(image.outcomes).toEqual([{ id: 'a', outcome: 'likely' }]);
  expect(f.hub.remotePathTemplate).toBe('{model}/resolve/{revision}/');
  f.pipeline.mockImplementationOnce(async () => {
    seen.push(f.hub.remotePathTemplate);
    throw Error('fixture startup failure');
  });
  const text = await detectAiBatch('text', [{ id: 'b', values: ['another fixture'] }], () => false);
  expect(text.outcomes).toEqual([{ id: 'b', outcome: 'failed' }]);
  expect(f.hub.remotePathTemplate).toBe('{model}/resolve/{revision}/');
  expect(seen).toEqual([
    `{model}/resolve/${AI_MODELS_META.image.revision}/`,
    `{model}/resolve/${AI_MODELS_META.text.revision}/`,
  ]);
});

it('builds the image pipeline from its pinned processor and model without requiring a tokenizer', async () => {
  const { detectAiBatch } = await fixture();
  const { AI_MODELS_META } = await import('../src/ml/ai-content');
  const image = AI_MODELS_META.image;
  f.decode.mockResolvedValue({});
  await detectAiBatch('image', [{ id: '1', values: [url] }], () => false);
  expect(f.processor).toHaveBeenCalledExactlyOnceWith(image.id, {
    revision: image.revision, dtype: image.dtype, device: 'wasm',
  });
  expect(f.imagePipeline).toHaveBeenCalledExactlyOnceWith({
    task: 'image-classification', model: f.classify, processor: { fixture: 'image processor' },
  });
});

it('switches image sessions, keeps experimental keys separate, and never persists abstentions', async () => {
  const { detectAiBatch } = await fixture();
  const { aiInputKey, describeAiTiming, retainLastAiTiming } = await import('../src/ml/ai-content');
  const items = [{ id: '1', values: [url] }];
  const legacyKey = await aiInputKey('image', url);
  const sieveKey = await aiInputKey('image', url, 'sieve-q8');
  f.decode.mockResolvedValue({});
  f.loadSieve.mockResolvedValue({ classify: f.sieveClassify, classifyPrepared: f.sieveClassify, dispose: f.sieveDispose });
  f.sieveClassify.mockResolvedValueOnce('abstained').mockResolvedValueOnce([{ label: 'artificial', score: 0.955 }]);

  await detectAiBatch('image', items, () => false);
  f.read.mockResolvedValue(new Map([[legacyKey, 0.99]]));
  const first = await detectAiBatch('image', items, () => false, 'local-ort/', undefined, undefined, 'sieve-q8');
  expect(first.outcomes).toEqual([{ id: '1', outcome: 'abstained' }]);
  expect(first.executedImageModel).toBeUndefined();
  expect(f.classify.dispose).toHaveBeenCalledOnce();
  expect(f.loadSieve).toHaveBeenCalledExactlyOnceWith('local-ort/');
  expect(f.prepareSieve).toHaveBeenCalledOnce();
  expect(f.sieveClassify.mock.calls[0]?.[0]).toMatchObject({ width: 32, height: 32 });
  expect(f.write).toHaveBeenLastCalledWith(new Map());

  const second = await detectAiBatch('image', items, () => false, 'local-ort/', undefined, undefined, 'sieve-q8');
  expect(second.outcomes).toEqual([{ id: '1', outcome: 'likely' }]);
  const timing = retainLastAiTiming(undefined, second, 0);
  expect(timing).toMatchObject({ executedImageModel: 'sieve-q8', completedInferences: 1 });
  expect(describeAiTiming('image', timing!)).toContain('Sieve QUInt8');
  expect(f.write).toHaveBeenLastCalledWith(new Map([[sieveKey, 0.955]]));
  expect(f.loadSieve).toHaveBeenCalledOnce();
});


it('keeps one resident session across ModernBERT, Sieve and TMR and discards cancelled scores', async () => {
  const { detectAiBatch, residentAiModel } = await fixture();
  const { aiInputKey } = await import('../src/ml/ai-content');
  const value = 'a text fixture';
  const text = [{ id: 'text', values: [value] }];
  const image = [{ id: 'image', values: [url] }];
  const tmrKey = await aiInputKey('text', value);
  const modernKey = await aiInputKey('text', value, 'modernbert-q8');
  f.read.mockResolvedValue(new Map([[tmrKey, 0.99]]));
  f.loadModern.mockResolvedValue({ classify: f.modernClassify, dispose: f.modernDispose });
  f.loadSieve.mockResolvedValue({ classify: f.sieveClassify, classifyPrepared: f.sieveClassify, dispose: f.sieveDispose });
  f.modernClassify.mockResolvedValue([{ label: 'ai_generated', score: 0.955 }]);
  f.sieveClassify.mockResolvedValue([{ label: 'artificial', score: 0.99 }]);

  const modern = await detectAiBatch('text', text, () => false, undefined, undefined, undefined, 'modernbert-q8');
  expect(modern).toMatchObject({ executedTextModel: 'modernbert-q8', outcomes: [{ id: 'text', outcome: 'likely' }] });
  expect(f.write).toHaveBeenLastCalledWith(new Map([[modernKey, 0.955]]));
  expect(residentAiModel()).toBe('modernbert-q8');

  await detectAiBatch('image', image, () => false, undefined, undefined, undefined, 'sieve-q8');
  expect(f.modernDispose).toHaveBeenCalledOnce();
  expect(residentAiModel()).toBe('sieve-q8');

  const rollback = await detectAiBatch('text', text, () => false);
  expect(rollback.cacheHits).toBe(1);
  expect(residentAiModel()).toBe('sieve-q8');

  const cancelled = new AbortController();
  f.modernClassify.mockImplementationOnce(async () => {
    cancelled.abort();
    return [{ label: 'ai_generated', score: 0.99 }];
  });
  const discarded = await detectAiBatch('text', text, () => false, undefined, cancelled.signal, undefined, 'modernbert-q8');
  expect(discarded.outcomes).toEqual([{ id: 'text', outcome: 'deferred' }]);
  expect(f.sieveDispose).toHaveBeenCalledOnce();
  expect(f.write).toHaveBeenLastCalledWith(new Map());
});

it('uses independent FP16 and Q8 caches and writes recovered scores under Q8', async () => {
  const { detectAiBatch } = await fixture();
  const { aiInputKey } = await import('../src/ml/ai-content');
  const q8 = await aiInputKey('image', url, 'sieve-q8');
  const fp16 = await aiInputKey('image', url, 'sieve-auto');
  expect(q8).not.toBe(fp16);
  let backend: 'webgpu-fp16' | 'wasm-q8' = 'webgpu-fp16';
  f.read.mockResolvedValue(new Map([[q8, 0.99]]));
  f.loadSieve.mockResolvedValue({
    backendStatus: () => ({ backend }),
    dispose: f.sieveDispose,
    classify: vi.fn(async () => { throw new Error('prepared photo was decoded again'); }),
    classifyPrepared: vi.fn(async () => {
      backend = 'wasm-q8';
      return [{ label: 'artificial', score: 0.30 }];
    }),
  });
  const result = await detectAiBatch('image', [{ id: '1', values: [url] }], () => false, undefined, undefined, undefined, 'sieve-auto');
  expect(result.outcomes).toEqual([{ id: '1', outcome: 'no_evidence' }]);
  expect(result.sieveBackend?.backend).toBe('wasm-q8');
  expect(f.write).toHaveBeenCalledExactlyOnceWith(new Map([[q8, 0.30]]));
});

it.each(['sieve-q8', 'sieve-auto'] as const)('checks cold %s image quality before eviction and does not initialize for an abstention', async (model) => {
  const { detectAiBatch, residentAiModel } = await fixture();
  f.prepareSieve.mockImplementationOnce(async (_url, _obsolete, load, _signal, trace) => {
    f.clock += 17;
    load(17);
    if (trace) trace.detail = 'degraded';
    return 'abstained';
  });
  await detectAiBatch('text', [{ id: 'text', values: ['a text input'] }], () => false);
  const beforeModelLoad = vi.fn().mockResolvedValue(undefined);
  const result = await detectAiBatch(
    'image', [{ id: 'image', values: [url] }], () => false, undefined, undefined, beforeModelLoad, model, true,
  );
  expect(result).toMatchObject({
    outcomes: [{ id: 'image', outcome: 'abstained' }],
    modelLoadMs: 0, imageLoadMs: 17, inferences: 0,
    imageTrace: [{ stage: 'worker', detail: 'degraded' }],
  });
  expect(residentAiModel()).toBe('legacy');
  expect(f.classify.dispose).not.toHaveBeenCalled();
  expect(f.loadSieve).not.toHaveBeenCalled();
  expect(beforeModelLoad).not.toHaveBeenCalled();
  expect(f.write).toHaveBeenLastCalledWith(new Map());
});
