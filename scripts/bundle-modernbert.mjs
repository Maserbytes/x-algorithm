import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const MODEL_PATH = 'bundled-models/modernbert';
export const MODEL_NOTICES = ['MODEL-NOTICE.txt', 'Apache-2.0.txt', 'Ettin-MIT.txt'];
const catalogPath = new URL('../models/modernbert.json', import.meta.url);
export const bundleManifest = JSON.parse(await fs.readFile(catalogPath, 'utf8'));
export function verifyBundledBytes(bytes, spec) {
  return bytes.length === spec.size && createHash('sha256').update(bytes).digest('hex') === spec.sha;
}

export async function bundleModernBert(root, dist) {
  const target = path.join(dist, MODEL_PATH);
  const cache = path.join(root, '.bundled-model-cache', bundleManifest.revision);
  const local = process.env.FEEDSCULPT_MODERNBERT_DIR;
  await fs.mkdir(target, { recursive: true });
  if (!local) await fs.mkdir(cache, { recursive: true });
  for (const [name, spec] of Object.entries(bundleManifest.files)) {
    const source = path.join(local || cache, name);
    let bytes = await fs.readFile(source).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (!bytes || !verifyBundledBytes(bytes, spec)) {
      if (local) throw new Error('Missing or invalid verified ModernBERT file: ' + source);
      const url = 'https://huggingface.co/' + bundleManifest.id + '/resolve/' + bundleManifest.revision + '/onnx/' + name;
      const response = await fetch(url, { signal: AbortSignal.timeout(25 * 60_000) });
      if (!response.ok) throw new Error('ModernBERT upstream returned HTTP ' + response.status + ' for ' + name);
      bytes = Buffer.from(await response.arrayBuffer());
      if (!verifyBundledBytes(bytes, spec)) throw new Error('ModernBERT SHA-256 or byte count mismatch: ' + name);
      await fs.writeFile(source, bytes);
    }
    await fs.writeFile(path.join(target, name), bytes);
  }
  for (const notice of MODEL_NOTICES) await fs.copyFile(path.join(root, 'models', notice), path.join(target, notice));
  await fs.copyFile(catalogPath, path.join(target, 'bundle.json'));
}
