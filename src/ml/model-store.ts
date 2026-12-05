import modernBundle from '../../models/modernbert.json';
import sieveBundle from '../../models/sieve-private.json';
import { bundledSieveBytes } from './bundled-sieve';

// Imported development weights remain private to this extension origin.
export const SIEVE_Q8 = { name: sieveBundle.name, size: sieveBundle.size, sha: sieveBundle.sha };
export const SIEVE_FP16 = {
  name: 'Sieve w5810 FP16', size: 43772286,
  sha: '8392faaf0191c339ed76cf68861b1f4fac15da67e8669fa222e3181c59b2d748',
};
export const MODERN_TEXT = modernBundle.files['model_quantized.onnx'];
export const MODERN_TEXT_TOKENIZER = modernBundle.files['tokenizer.json'];
export const MODERN_TEXT_TOKENIZER_CONFIG = modernBundle.files['tokenizer_config.json'];
export const MODERN_TEXT_FILES = {
  'tokenizer.json': MODERN_TEXT_TOKENIZER,
  'tokenizer_config.json': MODERN_TEXT_TOKENIZER_CONFIG,
  'model_quantized.onnx': MODERN_TEXT,
};
export const POTION_FILES = {
  'tokenizer.json': {
    name: 'Potion tokenizer.json', size: 683666,
    sha: 'e67e803f624fb4d67dea1c730d06e1067e1b14d830e2c2202569e3ef0f70bb50',
  },
  'model.onnx': {
    name: 'Potion Base 8M', size: 30240854,
    sha: 'da4c828fe012ec97f053278f363645b52c3815ec9a1d13d695ac901398c10f2e',
  },
};
export type ModelAsset = typeof SIEVE_Q8;
type Asset = ModelAsset;
const cacheName = 'xalg-private-weights-v1';

async function directory() {
  try { return await navigator.storage?.getDirectory?.(); } catch { return undefined; }
}

export async function verifyWeight(asset: Asset, file: Blob) {
  if (file.size !== asset.size) throw new Error('Unexpected file size for ' + asset.name);
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  if (hex !== asset.sha) throw new Error('Integrity check failed for ' + asset.name + '.');
  return bytes;
}

function url(asset: Asset) { return new URL('/private-models/' + asset.sha, location.origin + '/').href; }

export async function installWeight(asset: Asset, file: Blob, signal?: AbortSignal, verified = false) {
  if (!verified) await verifyWeight(asset, file);
  signal?.throwIfAborted();
  const root = await directory();
  if (root) {
    const handle = await root.getFileHandle(asset.sha, { create: true });
    const writer = await handle.createWritable();
    try {
      await writer.write(file);
      signal?.throwIfAborted();
      await writer.close(); // OPFS commits the temporary backing file on close.
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    }
  } else {
    await (await caches.open(cacheName)).put(url(asset), new Response(file));
  }
}

export async function getStoredWeight(asset: Asset) {
  const root = await directory();
  if (!root) return (await (await caches.open(cacheName)).match(url(asset)))?.blob();
  try {
    return await (await root.getFileHandle(asset.sha)).getFile();
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
    return (await (await caches.open(cacheName)).match(url(asset)))?.blob();
  }
}

export async function hasStoredWeight(asset: Asset) {
  return (await getStoredWeight(asset))?.size === asset.size;
}

export async function verifyInstalledWeight(asset: Asset) {
  // Verify the package copy before any older imported copy, matching Sieve load priority.
  const bundled = asset.sha === SIEVE_Q8.sha ? await bundledSieveBytes() : undefined;
  const file = bundled ?? await getStoredWeight(asset);
  if (!file) return false;
  await verifyWeight(asset, file);
  return true;
}

export async function readWeight(asset: Asset) {
  let bundleError: unknown;
  if (asset.sha === SIEVE_Q8.sha) {
    try {
      const bundled = await bundledSieveBytes();
      if (bundled) return await verifyWeight(asset, bundled);
    } catch (error) { bundleError = error; }
  }
  const file = await getStoredWeight(asset);
  if (!file && bundleError) throw bundleError;
  if (!file) throw new Error('Import ' + asset.name + ' in Advanced settings.');
  return verifyWeight(asset, file);
}

export async function removeWeight(asset: Asset) {
  const root = await directory();
  if (root) {
    try { await root.removeEntry(asset.sha); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error; }
  }
  if (typeof caches !== 'undefined') await (await caches.open(cacheName)).delete(url(asset));
}
