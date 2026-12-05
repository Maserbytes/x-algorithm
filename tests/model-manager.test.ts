import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/ml/model-catalog', () => {
  const file = (path: string) => ({
    name: path, path, size: 3, legacyCache: true,
    sha: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    url: 'https://models.invalid/fixed/' + path,
  });
  return {
    isModelId: (id: unknown) => id === 'tmr',
    MODEL_CATALOG: { tmr: { label: 'Fixture', files: [file('config.json'), file('model.onnx')] } },
  };
});
import { modelCommand, modelInstalled } from '../src/ml/model-manager';

async function status() { return (await modelCommand({ action: 'status' })).models?.tmr; }
async function done() {
  await vi.waitFor(async () => expect((await status())?.download).toBeUndefined());
  return (await status())!;
}
const key = (path: string) => 'https://models.invalid/fixed/' + path;
let storage: Map<string, Map<string, Blob>>;
beforeEach(async () => {
  storage = new Map();
  vi.stubGlobal('caches', { open: async (name: string) => {
    const cache = storage.get(name) ?? new Map<string, Blob>();
    storage.set(name, cache);
    return {
      match: async (url: string) => cache.has(url) ? new Response(cache.get(url)) : undefined,
      put: async (url: string, response: Response) => { cache.set(url, await response.blob()); },
      delete: async (url: string) => cache.delete(url),
    };
  } });
  vi.stubGlobal('navigator', { locks: { request: async (_key: string, _options: unknown, fn: (lock: object) => unknown) => fn({}) } });
  await modelCommand({ action: 'remove', id: 'tmr' });
});
afterEach(() => vi.unstubAllGlobals());

describe('native detector bundles', () => {
  it('leaves a clean install idle and preserves legacy local caches without downloading', async () => {
    expect(await status()).toMatchObject({ installed: false, remaining: 6 });
    const legacy = await caches.open('transformers-cache');
    await legacy.put(key('config.json'), new Response('abc'));
    await legacy.put(key('model.onnx'), new Response('abc'));
    expect(await status()).toMatchObject({ installed: true, stored: 6, remaining: 0 });
    expect(await modelInstalled('tmr')).toBe(true);
  });

  it('rejects a same-size corrupt artifact, then resumes with only the missing artifact', async () => {
    const bad = vi.fn(async (url: string) => new Response(url.endsWith('onnx') ? 'xyz' : 'abc'));
    await modelCommand({ action: 'start', id: 'tmr' }, bad as unknown as typeof fetch);
    expect(await done()).toMatchObject({ installed: false, stored: 3, error: expect.stringMatching(/integrity/i) });
    expect(storage.get('feedsculpt-model-staging-v1')?.size).toBe(0);
    const retry = vi.fn(async () => new Response('abc'));
    await modelCommand({ action: 'start', id: 'tmr' }, retry as unknown as typeof fetch);
    expect(await done()).toMatchObject({ installed: true, stored: 6 });
    expect(retry.mock.calls).toHaveLength(1);
    expect(await modelCommand({ action: 'remove', id: 'tmr' })).toEqual({ ok: true });
    expect(await status()).toMatchObject({ installed: false, stored: 0 });
  });

  it('cancels an in-flight stream without committing partial bytes', async () => {
    const pending = vi.fn(async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array([97])); },
    })));
    await modelCommand({ action: 'start', id: 'tmr' }, pending as unknown as typeof fetch);
    await vi.waitFor(async () => expect((await status())?.download?.received).toBe(1));
    await modelCommand({ action: 'cancel', id: 'tmr' });
    expect(await done()).toMatchObject({ installed: false, stored: 0, error: expect.stringMatching(/cancelled/i) });
    expect(storage.get('feedsculpt-model-staging-v1')?.size).toBe(0);
  });

  it('admits only one concurrent start and preserves its cancel handle', async () => {
    const pending = vi.fn(async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array([97])); },
    })));
    const fetcher = pending as unknown as typeof fetch;
    const results = await Promise.all([
      modelCommand({ action: 'start', id: 'tmr' }, fetcher),
      modelCommand({ action: 'start', id: 'tmr' }, fetcher),
    ]);
    // On a regressed implementation, avoid waiting on an orphaned stream.
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    await vi.waitFor(async () => expect((await status())?.download?.received).toBe(1));
    await modelCommand({ action: 'cancel', id: 'tmr' });
    expect(await done()).toMatchObject({ installed: false, stored: 0, error: expect.stringMatching(/cancelled/i) });
  });

  it('rejects an oversized stream before committing it', async () => {
    await modelCommand({ action: 'start', id: 'tmr' }, (async () => new Response('abcd')) as typeof fetch);
    expect(await done()).toMatchObject({ installed: false, stored: 0, error: expect.stringMatching(/size/i) });
  });
});
