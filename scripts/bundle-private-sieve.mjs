import fs from 'node:fs/promises';
import path from 'node:path';
import { verifyBundledBytes } from './bundle-modernbert.mjs';
export const PRIVATE_SIEVE_PATH = 'bundled-models/sieve-q8';
const specPath = new URL('../models/sieve-private.json', import.meta.url);
export const privateSieveSpec = JSON.parse(await fs.readFile(specPath, 'utf8'));
export async function bundlePrivateSieve(dist, source) {
  if (!source) return;
  const bytes = await fs.readFile(source);
  if (!verifyBundledBytes(bytes, privateSieveSpec)) throw new Error('Private Sieve size or SHA-256 mismatch.');
  const dest = path.join(dist, PRIVATE_SIEVE_PATH);
  await fs.mkdir(dest, { recursive: true });
  await fs.writeFile(path.join(dest, privateSieveSpec.file), bytes);
  await fs.copyFile(specPath, path.join(dest, 'bundle.json'));
  await fs.writeFile(path.join(dest, 'PRIVATE-NO-REDISTRIBUTION.txt'), 'PRIVATE release candidate only. Do not redistribute this Sieve model until rights are confirmed.\n');
}
