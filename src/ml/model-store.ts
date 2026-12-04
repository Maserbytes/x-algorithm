// Imported development weights remain private to this extension origin.
export const SIEVE_Q8 = {
  name: 'Sieve w5810 QUInt8', size: 23820955,
  sha: 'e43ea7da0e1d08620062d00152094ab0c670fbdc971918ef7c3307c427a55cd3',
};
export const MODERN_TEXT = {
  name: 'Tamarillo ModernBERT Q8', size: 70426604,
  sha: '8d340b157e6d04f55b50571fbb80b0d83124bc3b9ec2c3a60427ce899d1c7485',
};
type Asset = typeof SIEVE_Q8;
const cacheName = 'xalg-private-weights-v1';

async function directory() {
  try { return await navigator.storage?.getDirectory?.(); } catch { return undefined; }
}

async function verify(asset: Asset, file: Blob) {
  if (file.size !== asset.size) throw new Error('Unexpected file size for ' + asset.name);
  const bytes = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  if (hex !== asset.sha) throw new Error('Checksum mismatch. Import the pinned ' + asset.name + ' file.');
  return bytes;
}

function url(asset: Asset) { return new URL('/private-models/' + asset.sha, location.origin + '/').href; }

export async function installWeight(asset: Asset, file: Blob) {
  await verify(asset, file);
  const root = await directory();
  if (root) {
    const handle = await root.getFileHandle(asset.sha, { create: true });
    const writer = await handle.createWritable();
    try {
      await writer.write(file);
      await writer.close(); // OPFS commits the temporary backing file on close.
    } catch (error) {
      await writer.abort().catch(() => {});
      throw error;
    }
  } else {
    await (await caches.open(cacheName)).put(url(asset), new Response(file));
  }
}

async function storedWeight(asset: Asset) {
  const root = await directory();
  if (!root) return (await (await caches.open(cacheName)).match(url(asset)))?.blob();
  try {
    return await (await root.getFileHandle(asset.sha)).getFile();
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
  }
}

export async function verifyStoredWeight(asset: Asset) {
  const file = await storedWeight(asset);
  if (!file) return false;
  await verify(asset, file);
  return true;
}

export async function readWeight(asset: Asset) {
  const file = await storedWeight(asset);
  if (!file) throw new Error('Import ' + asset.name + ' in Advanced settings.');
  return verify(asset, file);
}

export async function removeWeight(asset: Asset) {
  const root = await directory();
  if (root) {
    try { await root.removeEntry(asset.sha); }
    catch (error) { if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error; }
  }
  if (typeof caches !== 'undefined') await (await caches.open(cacheName)).delete(url(asset));
}
