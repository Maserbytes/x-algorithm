import { afterEach, describe, expect, it, vi } from 'vitest';

class MockWorker {
  messages: Array<{ id: string; type: string }> = [];
  onmessage?: (event: { data: unknown }) => void;
  terminate = vi.fn();
  postMessage(message: { id: string; type: string }) {
    this.messages.push(message);
  }
  finish(index: number) {
    this.onmessage?.({ data: { id: this.messages[index]!.id, ok: true } });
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
  function detect(detector: 'image' | 'text') {
    const respond = vi.fn();
    expect(listen({ target: 'offscreen-ml', payload: { type: 'detect_ai', detector } }, {}, respond)).toBe(true);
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
