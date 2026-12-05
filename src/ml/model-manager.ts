import { hasBundledSieve } from './bundled-sieve';
import { hasBundledModernBert } from './bundled-modernbert';
import { isModelId, MODEL_CATALOG, type InstallableModel, type ModelFile, type ModelId } from './model-catalog';
import { getStoredWeight, installWeight, removeWeight, verifyWeight } from './model-store';

const transformersCache = 'transformers-cache';
const stagingCache = 'feedsculpt-model-staging-v1';
type Download = { id: ModelId; controller: AbortController; received: number; total: number; cancelling: boolean };
export type ModelStatus = {
  installed: boolean; stored: number; total: number; remaining: number; bundled?: boolean;
  error?: string; download?: { received: number; total: number; cancelling: boolean };
};
export type ModelSnapshot = Partial<Record<ModelId, ModelStatus>>;
export type ModelCommand = { action: 'status' | 'start' | 'cancel' | 'remove'; id?: ModelId };
export type ModelReply = { ok: boolean; models?: ModelSnapshot; error?: string };

const catalog: Record<ModelId, InstallableModel> = MODEL_CATALOG;
let current: Download | undefined;
const failures = new Map<ModelId, string>();

function bundle(id: ModelId) { return catalog[id]; }
async function fileStored(file: ModelFile): Promise<Blob | undefined> {
  if (file.legacyCache) return (await (await caches.open(transformersCache)).match(file.url!))?.blob();
  return getStoredWeight(file);
}
async function haveFile(file: ModelFile) { return (await fileStored(file))?.size === file.size; }
async function saveVerified(file: ModelFile, blob: Blob, signal?: AbortSignal) {
  await verifyWeight(file, blob);
  signal?.throwIfAborted();
  if (file.legacyCache) {
    await (await caches.open(transformersCache)).put(file.url!, new Response(blob, {
      headers: { 'content-length': String(file.size) },
    }));
  } else {
    await installWeight(file, blob, signal, true);
  }
}
async function removeFile(file: ModelFile) {
  if (file.legacyCache) await (await caches.open(transformersCache)).delete(file.url!);
  else await removeWeight(file);
}
async function modelBundled(id: ModelId) {
  return id === 'modernbert' ? hasBundledModernBert() : id === 'sieve' ? hasBundledSieve() : false;
}
export async function modelInstalled(id: ModelId) {
  if (await modelBundled(id)) return true;
  const required = bundle(id).files.filter((file) => !file.optionalForUpgrade);
  return (await Promise.all(required.map(haveFile))).every(Boolean);
}
async function snapshot(): Promise<ModelSnapshot> {
  const running = current;
  return Object.fromEntries(await Promise.all((Object.keys(catalog) as ModelId[]).map(async (id) => {
    const files = bundle(id).files;
    if (await modelBundled(id)) {
      const total = files.reduce((sum, file) => sum + file.size, 0);
      return [id, { installed: true, bundled: true, stored: total, total, remaining: 0 }];
    }
    const blobs = await Promise.all(files.map(fileStored));
    const stored = blobs.reduce((sum, blob) => sum + (blob?.size ?? 0), 0);
    const total = files.reduce((sum, file) => sum + file.size, 0);
    const remaining = files.reduce((sum, file, i) => sum + (blobs[i]?.size === file.size ? 0 : file.size), 0);
    const installed = files.every((file, i) => file.optionalForUpgrade || blobs[i]?.size === file.size);
    return [id, { stored, installed, total, remaining, error: failures.get(id),
      download: running?.id === id
        ? { received: running.received, total: running.total, cancelling: running.cancelling } : undefined }];
  })));
}

async function downloadFile(file: ModelFile, job: Download, base: number, fetcher = fetch) {
  const signal = job.controller.signal;
  const stage = await caches.open(stagingCache);
  const key = file.url!;
  await stage.delete(key); // Recover an abandoned temporary entry from a browser shutdown.
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const pulse = () => {
    clearTimeout(timeout);
    timeout = setTimeout(() => job.controller.abort(new Error('Download stalled. Please retry.')), 30_000);
  };
  try {
    pulse();
    const response = await fetcher(key, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal });
    if (!response.ok || !response.body) throw new Error(`Download unavailable (HTTP ${response.status}). Please retry.`);
    let received = 0;
    const stream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        signal.throwIfAborted();
        received += chunk.byteLength;
        if (received > file.size) throw new Error('Downloaded file exceeds its expected size.');
        job.received = base + received;
        pulse();
        controller.enqueue(chunk);
      },
    }), { signal });
    await stage.put(key, new Response(stream));
    clearTimeout(timeout);
    signal.throwIfAborted();
    const staged = await stage.match(key);
    if (!staged) throw new Error('Could not stage the model file.');
    await saveVerified(file, await staged.blob(), signal);
  } finally {
    clearTimeout(timeout);
    await stage.delete(key);
  }
}

// Native downloads, removal and Advanced import share one writer lock. Inference
// only starts when the required bundle exists; it never fetches missing files.
async function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  return navigator.locks.request('feedsculpt-model-writer', { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error('Another model operation is in progress.');
    return fn();
  });
}
export async function importModel(id: ModelId, files: File[]) {
  if (await modelBundled(id)) throw new Error(bundle(id).label + ' is already included with this build.');
  await exclusive(async () => {
    const entries = bundle(id).files.map((file) => ({
      file, blob: files.find((entry) => entry.name === file.path.split('/').at(-1)) ??
        (bundle(id).files.length === 1 && files.length === 1 ? files[0] : undefined),
    }));
    if (entries.some(({ file, blob }) => !file.optionalForUpgrade && !blob)) {
      throw new Error('Choose all required files for this model.');
    }
    // Verify the entire selection before replacing any existing file.
    for (const { blob, file } of entries) if (blob) await verifyWeight(file, blob);
    for (const { blob, file } of entries) if (blob) await saveVerified(file, blob);
  });
}

async function run(job: Download, fetcher?: typeof fetch) {
  const heartbeat = typeof ServiceWorkerGlobalScope !== 'undefined' && globalThis instanceof ServiceWorkerGlobalScope
    ? setInterval(() => void chrome.storage.local.get('feedsculpt-model-keepalive').catch(() => {}), 20_000) : undefined;
  try {
    await exclusive(async () => {
      let base = 0;
      // Validate already stored files before reusing them after an interrupted
      // install, without downloading verified artifacts a second time.
      for (const file of bundle(job.id).files) {
        const signal = job.controller.signal;
        signal.throwIfAborted();
        const existing = await fileStored(file);
        const valid = existing && await verifyWeight(file, existing).then(() => true, () => false);
        signal.throwIfAborted();
        if (!valid) await downloadFile(file, job, base, fetcher);
        base += file.size;
        job.received = base;
      }
    });
  } catch (error) {
    const reason = job.controller.signal.aborted ? job.controller.signal.reason : error;
    failures.set(job.id, job.cancelling ? 'Download cancelled. You can retry.' :
      reason instanceof DOMException && reason.name === 'QuotaExceededError' ? 'Not enough storage. Free up space and retry.' :
      reason instanceof Error ? reason.message : 'Could not install the model. Please retry.');
  } finally {
    clearInterval(heartbeat);
    if (current === job) current = undefined;
  }
}

export async function modelCommand(command: ModelCommand, fetcher?: typeof fetch): Promise<ModelReply> {
  if (command?.action === 'status') return { ok: true, models: await snapshot() };
  if (!isModelId(command?.id)) return { ok: false, error: 'Unknown model' };
  const id = command.id;
  if (command.action === 'cancel') {
    if (current?.id === id) {
      current.cancelling = true;
      current.controller.abort();
    }
    return { ok: true };
  }
  if (current) return { ok: false, error: 'Another model download is in progress.' };
  if (await modelBundled(id)) {
    return { ok: false, error: bundle(id).label + ' is included with this build.' };
  }
  // An install can be admitted while the bundled-model check above awaits I/O.
  // Recheck before fetching the lock or replacing the active download handle.
  if (current) return { ok: false, error: 'Another model download is in progress.' };
  if (command.action === 'remove') {
    await exclusive(async () => {
      for (const file of bundle(id).files) {
        await removeFile(file);
        if (file.url) await (await caches.open(stagingCache)).delete(file.url);
      }
    });
    failures.delete(id);
    return { ok: true };
  }
  if (command.action !== 'start' || bundle(id).files.some((file) => !file.url)) {
    return { ok: false, error: 'This model is not available for download.' };
  }
  failures.delete(id);
  const total = bundle(id).files.reduce((sum, file) => sum + file.size, 0);
  current = { id, received: 0, total, cancelling: false, controller: new AbortController() };
  void run(current, fetcher);
  return { ok: true };
}
