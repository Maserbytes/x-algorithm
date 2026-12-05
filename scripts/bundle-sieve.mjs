import fs from 'node:fs/promises';
import path from 'node:path';
import { verifyBundledBytes } from './bundle-modernbert.mjs';

export const SIEVE_PATH = 'bundled-models/sieve-q8';
export const SIEVE_NOTICES = ['SIEVE-NOTICE.txt', 'Sieve-MIT.txt', 'Community-Forensics-MIT.txt'];
const specPath = new URL('../models/sieve.json', import.meta.url);
export const sieveSpec = JSON.parse(await fs.readFile(specPath, 'utf8'));

export async function bundleSieve(root, dist) {
  const source = process.env.FEEDSCULPT_SIEVE_ONNX ||
    path.join(root, '.bundled-model-cache', 'sieve-q8', sieveSpec.file);
  const bytes = await fs.readFile(source).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('Missing verified Sieve QUInt8 artifact. Set FEEDSCULPT_SIEVE_ONNX to the exact file pinned in models/sieve.json.');
  });
  if (!verifyBundledBytes(bytes, sieveSpec)) throw new Error('Sieve QUInt8 size or SHA-256 mismatch.');
  const dest = path.join(dist, SIEVE_PATH);
  await fs.mkdir(dest, { recursive: true });
  await fs.writeFile(path.join(dest, sieveSpec.file), bytes);
  await fs.copyFile(specPath, path.join(dest, 'bundle.json'));
  for (const notice of SIEVE_NOTICES) {
    await fs.copyFile(new URL('../models/' + notice, import.meta.url), path.join(dest, notice));
  }
}
