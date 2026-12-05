import manifest from '../../models/modernbert.json';
import { readWeight, verifyWeight } from './model-store';
type FileName = keyof typeof manifest.files;
let bundled: Promise<boolean> | undefined;
function localUrl(file: string) {
  if (typeof location === 'undefined' || location.protocol !== 'chrome-extension:') return undefined;
  return new URL('/bundled-models/modernbert/' + file, location.href);
}
export function hasBundledModernBert() {
  const marker = localUrl('bundle.json');
  if (!marker) return Promise.resolve(false);
  return bundled ??= fetch(marker, { cache: 'no-store' }).then(async (r) =>
    r.ok && (await r.json()).revision === manifest.revision).catch(() => false);
}
export async function readModernBertFile(file: FileName) {
  const asset = manifest.files[file];
  if (await hasBundledModernBert()) {
    try {
      const response = await fetch(localUrl(file)!, { cache: 'no-store' });
      if (!response.ok) throw new Error('Bundled ModernBERT file missing: ' + file);
      return await verifyWeight(asset, await response.blob());
    } catch (error) {
      // Existing manual installs remain a fallback if an unpacked build gets damaged.
      return readWeight(asset).catch(() => { throw error; });
    }
  }
  return readWeight(asset);
}
