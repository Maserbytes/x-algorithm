// Imported development weights remain private to this extension origin.
export const SIEVE_Q8 = {
  name: 'Sieve w5810 QUInt8', size: 23820955,
  sha: 'e43ea7da0e1d08620062d00152094ab0c670fbdc971918ef7c3307c427a55cd3',
};
export const SIEVE_FP16 = {
  name: 'Sieve w5810 FP16', size: 43772286,
  sha: '8392faaf0191c339ed76cf68861b1f4fac15da67e8669fa222e3181c59b2d748',
};
export const MODERN_TEXT = {
  name: 'Tamarillo ModernBERT Q8', size: 70426604,
  sha: '8d340b157e6d04f55b50571fbb80b0d83124bc3b9ec2c3a60427ce899d1c7485',
};
export const MODERN_TEXT_TOKENIZER = {
  name: 'ModernBERT tokenizer.json', size: 3583327,
  sha: 'c4d6854a74370769dcf674360468feb68f80d5c14ab4e9ebe388914f1e646a34',
};
export const MODERN_TEXT_TOKENIZER_CONFIG = {
  name: 'ModernBERT tokenizer_config.json', size: 20836,
  sha: 'c16f1b07f93d05be753ec0acf8cb511d895a8bdb09669f6b156df81e3f96c2eb',
};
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

export async function verifyStoredWeight(asset: Asset) {
  const file = await getStoredWeight(asset);
  if (!file) return false;
  await verifyWeight(asset, file);
  return true;
}

export async function readWeight(asset: Asset) {
  const file = await getStoredWeight(asset);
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
