import { afterEach, describe, expect, it, vi } from 'vitest';

class MockWorker {
  messages: Array<{ id: string; type: string; detector?: 'image' | 'text' }> = [];
  onmessage?: (event: { data: unknown }) => void;
  terminate = vi.fn();
  postMessage(message: MockWorker['messages'][number]) {
    this.messages.push(message);
  }
  finish(index: number, residentAiDetector = this.messages[index]?.detector) {
    this.onmessage?.({ data: { id: this.messages[index]!.id, ok: true, residentAiDetector } });
  }
}

async function setup() {
  vi.useFakeTimers();
  vi.resetModules();
  let listen!: (msg: unknown, sender: unknown, respond: (result: unknown) => void) => boolean;
  const instances: MockWorker[] = [];
  vi.stubGlobal('Worker', class extends MockWorker {
    constructor() { super(); instances.push(this); }
  });
  vi.stubGlobal('chrome', { runtime: {
    getURL: (name: string) => name,
    onMessage: { addListener: (cb: typeof listen) => { listen = cb; } },
  } });
  await import('../src/offscreen/offscreen');
  function detect(detector: 'image' | 'text', priority = 0) {
    const respond = vi.fn();
    expect(listen({ target: 'offscreen-ml', payload: { type: 'detect_ai', detector, priority } }, {}, respond)).toBe(true);
    return respond;
  }
  return { instances, detect };
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('offscreen model residency', () => {
  it('does not begin inference while the previous model is being disposed', async () => {
    const { instances, detect } = await setup();
    const first = detect('image');
    const worker = instances[0]!;
    worker.finish(0);
    expect(first).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(45_000);
    expect(worker.messages.map((m) => m.type)).toEqual(['detect_ai', 'release_ai']);

    const next = detect('text');
    expect(worker.messages.map((m) => m.type)).toEqual(['detect_ai', 'release_ai']);
    expect(next).not.toHaveBeenCalled();
    worker.finish(1);
    expect(worker.messages.map((m) => m.type)).toEqual(['detect_ai', 'release_ai', 'detect_ai']);
    worker.finish(2);
    expect(next).toHaveBeenCalledOnce();
  });

  it('measures actual wait before dispatch, not elapsed inference time', async () => {
    const { instances, detect } = await setup();
    const first = detect('image');
    const second = detect('text');
    const worker = instances[0]!;
    vi.advanceTimersByTime(120);
    worker.finish(0);
    vi.advanceTimersByTime(110);
    worker.finish(1);
    expect(first).toHaveBeenCalledWith(expect.objectContaining({ queueWaitMs: 0 }));
    expect(second).toHaveBeenCalledWith(expect.objectContaining({ queueWaitMs: 120 }));
  });

  it('terminates a released worker that remains idle without sending another release', async () => {
    const { instances, detect } = await setup();
    detect('image');
    const worker = instances[0]!;
    worker.finish(0);
    vi.advanceTimersByTime(45_000);
    worker.finish(1);
    vi.advanceTimersByTime(44_999);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(worker.messages.map((m) => m.type)).toEqual(['detect_ai', 'release_ai']);
  });

  it('restarts a stuck disposal and ignores replies from the discarded worker', async () => {
    const { instances, detect } = await setup();
    detect('image');
    const first = instances[0]!;
    first.finish(0);
    vi.advanceTimersByTime(45_000);
    const next = detect('text');
    vi.advanceTimersByTime(5_000);

    const second = instances[1]!;
    expect(first.terminate).toHaveBeenCalledOnce();
    expect(second.messages.map((m) => m.type)).toEqual(['detect_ai']);
    first.finish(1);
    expect(next).not.toHaveBeenCalled();
    second.finish(0);
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('mixed detector scheduling', () => {
  it('reuses the actual image model when the last text request was handled without loading text', async () => {
    const { instances, detect } = await setup();
    detect('image');
    const worker = instances[0]!;
    worker.finish(0);
    detect('text');  // cached in another job while waiting, no model switch
    vi.advanceTimersByTime(1);
    detect('text');
    vi.advanceTimersByTime(1);
    detect('image');
    worker.finish(1, 'image');
    expect(worker.messages[2]?.detector).toBe('image');
    worker.finish(2);
    expect(worker.messages[3]?.detector).toBe('text');
    worker.finish(3);
    // Before: image -> text -> image (two real swaps). After: image -> image -> text (one).
    const trueInferenceKinds = [0, 2, 3].map((index) => worker.messages[index]?.detector);
    expect(trueInferenceKinds.filter((kind, i) => i > 0 && trueInferenceKinds[i - 1] !== kind)).toHaveLength(1);
  });

  it('serves aged jobs FIFO rather than starving a different detector', async () => {
    const { instances, detect } = await setup();
    detect('image', 1);
    const worker = instances[0]!;
    vi.advanceTimersByTime(1);
    detect('text', 1);
    vi.advanceTimersByTime(12_000);
    detect('image', 1);
    worker.finish(0);
    expect(worker.messages[1]?.detector).toBe('text');
  });

  it('keeps foreground priority ahead of affinity and background age', async () => {
    const { instances, detect } = await setup();
    detect('image', 1);
    const worker = instances[0]!;
    detect('image', 0);
    vi.advanceTimersByTime(13_000);
    detect('text', 1);
    worker.finish(0);
    expect(worker.messages[1]?.detector).toBe('text');
  });
});
