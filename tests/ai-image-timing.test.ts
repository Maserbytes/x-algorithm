import { afterEach, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  clock: 0,
  read: vi.fn(),
  classify: Object.assign(vi.fn(), { dispose: vi.fn() }),
  pipeline: vi.fn(),
  write: vi.fn(),
}));
vi.mock('@huggingface/transformers', () => ({
  env: { backends: { onnx: { wasm: {} } } },
  pipeline: f.pipeline,
  RawImage: { read: f.read },
}));
vi.mock('../src/storage/db', () => ({
  readAiScores: async () => new Map<string, number>(),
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
  f.write.mockResolvedValue(undefined);
  return import('../src/ml/ai-content-worker');
}

const url = 'https://pbs.twimg.com/media/pilot?name=small';

it('reports image fetch and decode separately without changing the scored outcome', async () => {
  const { detectAiBatch } = await fixture();
  const decoded = { fixture: 'decoded image' };
  f.read.mockImplementation(async () => { f.clock += 11; return decoded; });
  const result = await detectAiBatch('image', [{ id: '1', values: [url] }], () => false);
  expect(f.read).toHaveBeenCalledExactlyOnceWith(url);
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
  f.read.mockImplementation(async () => { f.clock += 17; obsolete = true; return {}; });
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
  f.read.mockImplementation(async () => { f.clock += 8; throw Error('bad image'); });
  const result = await detectAiBatch('image', [{ id: '1', values: [url] }], () => false);
  expect(f.classify).not.toHaveBeenCalled();
  expect(result).toMatchObject({
    imageLoadMs: 8, inferences: 0, outcomes: [{ id: '1', outcome: 'failed' }],
  });
  expect(f.write).toHaveBeenCalledExactlyOnceWith(new Map());
});

it('keeps the last measured batch visible when a later request is entirely cache hits', async () => {
  const { describeAiTiming, retainLastAiTiming } = await import('../src/ml/ai-content');
  const previous = { queueWaitMs: 10, modelLoadMs: 1200, imageLoadMs: 350, inferenceMs: 700 };
  const cacheOnly = { outcomes: [], cacheHits: 1, inferences: 0, modelLoadMs: 0, inferenceMs: 0, imageLoadMs: 0 };
  expect(retainLastAiTiming(undefined, cacheOnly, 0)).toBeUndefined();
  expect(retainLastAiTiming(previous, cacheOnly, 0)).toBe(previous);
  expect(describeAiTiming('image', previous)).toBe('queue 10 ms · model load 1.20 s · fetch & decode 350 ms · preprocess & run 350 ms');
  expect(describeAiTiming('text', { ...previous, imageLoadMs: 0 })).not.toContain('fetch & decode');
});
