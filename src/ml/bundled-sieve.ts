import spec from '../../models/sieve-private.json';
let bundled: Promise<boolean> | undefined;
function localUrl(file: string) {
  if (typeof location === 'undefined' || location.protocol !== 'chrome-extension:') return undefined;
  return new URL('/bundled-models/sieve-q8/' + file, location.href);
}
export function hasBundledSieve() {
  const marker = localUrl('bundle.json');
  if (!marker) return Promise.resolve(false);
  return bundled ??= fetch(marker, { cache: 'no-store' }).then(async (r) => {
    if (!r.ok) return false;
    const manifest = await r.json();
    return manifest.privateOnly === true && manifest.sha === spec.sha && manifest.size === spec.size;
  }).catch(() => false);
}
export async function bundledSieveBytes() {
  if (!await hasBundledSieve()) return undefined;
  const response = await fetch(localUrl(spec.file)!, { cache: 'no-store' });
  if (!response.ok) throw new Error('Bundled Sieve file is missing');
  return await response.blob();
}
