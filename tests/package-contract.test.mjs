import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../scripts/bundle-modernbert.mjs', () => ({
  MODEL_PATH: 'bundled-models/modernbert', MODEL_NOTICES: ['notice.txt'],
  bundleManifest: { files: { 'model.onnx': { size: 3 } } },
  verifyBundledBytes: (bytes, spec) => bytes.length === spec.size,
}));
import { verifyBothBuilds } from '../scripts/verify-package.mjs';
import { SIEVE_PATH, SIEVE_NOTICES, sieveSpec } from '../scripts/bundle-sieve.mjs';

const opened = new Set();
const src = JSON.parse(fs.readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8'));

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xalg-package-'));
  opened.add(root);
  function put(variant, filename, body = '') {
    const dst = path.join(root, variant, filename);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, body);
  }
  for (const variant of ['dist', 'dist-edge-android']) {
    const manifest = structuredClone(src);
    if (variant === 'dist-edge-android') manifest.permissions = manifest.permissions.filter((p) => p !== 'offscreen');
    put(variant, 'manifest.json', JSON.stringify(manifest));
    for (const file of [
      manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page,
      ...Object.values(manifest.icons),
      ...manifest.content_scripts.flatMap((x) => [...(x.js ?? []), ...(x.css ?? [])]),
      'assets/gpu-fixture.js', 'assets/sieve-check-photo-fixture.jpg',
      'ort/ort-wasm-simd-threaded.asyncify.mjs', 'ort/ort-wasm-simd-threaded.asyncify.wasm',
      ...(variant === 'dist' ? ['offscreen.html'] : []),
    ]) put(variant, file);
  }
  put('dist', 'bundled-models/modernbert/model.onnx', 'foo');
  put('dist', 'bundled-models/modernbert/notice.txt', 'license');
  put('dist', 'bundled-models/modernbert/bundle.json', JSON.stringify({ files: { 'model.onnx': { size: 3 } } }));
  put('dist', SIEVE_PATH + '/' + sieveSpec.file, Buffer.alloc(sieveSpec.size));
  put('dist', SIEVE_PATH + '/bundle.json', JSON.stringify(sieveSpec));
  for (const notice of SIEVE_NOTICES) {
    put('dist', SIEVE_PATH + '/' + notice, fs.readFileSync(new URL('../models/' + notice, import.meta.url)));
  }
  function change(variant, changeManifest) {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, variant, 'manifest.json'), 'utf8'));
    changeManifest(manifest);
    put(variant, 'manifest.json', JSON.stringify(manifest));
  }
  return { root, put, change };
}

afterEach(() => {
  for (const dir of opened) fs.rmSync(dir, { recursive: true, force: true });
  opened.clear();
});

it('accepts both expected artifact shapes', () => {
  const { root } = fixture();
  expect(verifyBothBuilds(root)).toEqual({ desktop: 23, android: 14 });
});
it('rejects newly added network permissions', () => {
  const { root, change } = fixture();
  change('dist', (m) => m.host_permissions.push('https://example.com/*'));
  expect(() => verifyBothBuilds(root)).toThrow('Unexpected network host permissions');
});
it('rejects offscreen permission in the Android variant', () => {
  const { root, change } = fixture();
  change('dist-edge-android', (m) => m.permissions.push('offscreen'));
  expect(() => verifyBothBuilds(root)).toThrow('Unexpected extension permissions');
});
it('rejects remote JavaScript in CSP', () => {
  const { root, change } = fixture();
  change('dist', (m) => { m.content_security_policy.extension_pages = "script-src 'self' https://example.com"; });
  expect(() => verifyBothBuilds(root)).toThrow('Unexpected script sources');
});
it('rejects missing worker assets and accidental bundled weights', () => {
  const { root, put } = fixture();
  put('dist', 'model.onnx');
  expect(() => verifyBothBuilds(root)).toThrow('Unexpected packaged model artifact');
  fs.rmSync(path.join(root, 'dist', 'model.onnx'));
  fs.rmSync(path.join(root, 'dist', 'ort', 'ort-wasm-simd-threaded.asyncify.wasm'));
  expect(() => verifyBothBuilds(root)).toThrow('Missing referenced artifact');
});
it('rejects a different filter implementation across variants', () => {
  const { root, put } = fixture();
  put('dist-edge-android', 'timeline-app.js', 'different code');
  expect(() => verifyBothBuilds(root)).toThrow('Content asset differs between variants');
});

it('rejects missing, invalid or misplaced Sieve weights', () => {
  const { root, put } = fixture();
  const model = SIEVE_PATH + '/' + sieveSpec.file;
  fs.unlinkSync(path.join(root, 'dist', model));
  expect(() => verifyBothBuilds(root)).toThrow('Missing or invalid bundled Sieve QUInt8 weight');
  put('dist', model, 'wrong weight');
  expect(() => verifyBothBuilds(root)).toThrow('Missing or invalid bundled Sieve QUInt8 weight');
  put('dist', model, Buffer.alloc(sieveSpec.size));
  put('dist-edge-android', model, 'must not be shipped');
  expect(() => verifyBothBuilds(root)).toThrow('Unexpected packaged model artifact');
});
it('rejects missing or altered Sieve attribution', () => {
  const { root, put } = fixture();
  put('dist', SIEVE_PATH + '/Sieve-MIT.txt', 'wrong notice');
  expect(() => verifyBothBuilds(root)).toThrow('Missing or altered Sieve notice');
});
