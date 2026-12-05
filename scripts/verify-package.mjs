// Inspect built, unpacked artifacts before producing either release ZIP. This
// checks the package contract only; it is not a browser installation test.
import assert from 'node:assert/strict';
import { PRIVATE_SIEVE_PATH, privateSieveSpec } from './bundle-private-sieve.mjs';
import { bundleManifest, MODEL_NOTICES, MODEL_PATH, verifyBundledBytes } from './bundle-modernbert.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOSTS = ['https://twitter.com/*', 'https://x.com/*'];
const BASE_PERMISSIONS = ['alarms', 'scripting', 'storage', 'unlimitedStorage'];
const NO_WEIGHT_FILE = /\.(?:onnx|safetensors|gguf|pt|pth|tflite|litertlm)$/i;

function filesAt(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) return filesAt(path.join(dir, entry.name), relative + '/');
    assert.ok(entry.isFile(), 'Unexpected non-file in build: ' + relative);
    return [relative];
  });
}

export function verifyBuiltVariant(dir, isAndroid, { privateSieve = false } = {}) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const files = new Set(filesAt(dir));
  const permissions = [...BASE_PERMISSIONS, ...(isAndroid ? [] : ['offscreen'])];
  assert.equal(manifest.manifest_version, 3, 'Expected Manifest V3');
  assert.deepEqual([...(manifest.permissions ?? [])].sort(), permissions.sort(), 'Unexpected extension permissions');
  assert.deepEqual([...(manifest.host_permissions ?? [])].sort(), HOSTS, 'Unexpected network host permissions');
  assert.deepEqual(manifest.optional_permissions ?? [], [], 'Unexpected optional extension permissions');
  assert.deepEqual(manifest.optional_host_permissions ?? [], [], 'Unexpected optional host permissions');
  assert.equal(manifest.background?.type, 'module', 'Background worker must remain a module');
  const csp = manifest.content_security_policy?.extension_pages ?? '';
  const scriptPolicy = csp.split(';').map((clause) => clause.trim()).find((clause) => /^script-src\s/.test(clause));
  assert.deepEqual(scriptPolicy?.split(/\s+/).slice(1).sort(), ["'self'", "'wasm-unsafe-eval'"], 'Unexpected script sources');

  const refs = [
    manifest.background?.service_worker,
    manifest.action?.default_popup,
    manifest.options_ui?.page,
    ...Object.values(manifest.icons ?? {}),
    ...Object.values(manifest.action?.default_icon ?? {}),
    'ort/ort-wasm-simd-threaded.asyncify.mjs',
    'ort/ort-wasm-simd-threaded.asyncify.wasm',
    ...(isAndroid ? [] : ['offscreen.html']),
  ];
  assert.ok((manifest.content_scripts ?? []).some((script) => script.world === 'MAIN'), 'Missing MAIN-world script');
  assert.ok((manifest.content_scripts ?? []).some((script) => script.world === 'ISOLATED'), 'Missing isolated timeline script');
  for (const script of manifest.content_scripts ?? []) {
    assert.deepEqual([...script.matches].sort(), HOSTS, 'Unexpected content script scope');
    refs.push(...(script.js ?? []), ...(script.css ?? []));
  }
  for (const item of manifest.web_accessible_resources ?? []) {
    assert.deepEqual([...item.matches].sort(), HOSTS, 'Unexpected public resource scope');
    for (const file of item.resources ?? []) {
      assert.ok(!file.startsWith('bundled-models/') && file !== '*', 'Bundled models must stay private to the extension');
      if (file.endsWith('/*')) {
        const resourcePrefix = file.slice(0, -1);
        assert.ok([...files].some((entry) => entry.startsWith(resourcePrefix)), 'Empty public resource pattern: ' + file);
      } else refs.push(file);
    }
  }
  assert.ok([...files].some((file) => /^assets\/gpu-[\w-]+\.js$/.test(file)), 'Missing Sieve WebGPU worker chunk');
  assert.ok([...files].some((file) => /^assets\/sieve-check-photo-[\w-]+\.jpg$/.test(file)), 'Missing Sieve photo probe');
  for (const file of refs) assert.ok(files.has(file), 'Missing referenced artifact: ' + file);
  const bundledFiles = new Set();
  if (!isAndroid) {
    for (const [name, spec] of Object.entries(bundleManifest.files)) {
      const file = MODEL_PATH + '/' + name;
      assert.ok(files.has(file), 'Missing bundled ModernBERT file: ' + file);
      assert.ok(verifyBundledBytes(fs.readFileSync(path.join(dir, file)), spec), 'Invalid bundled ModernBERT file: ' + file);
      bundledFiles.add(file);
    }
    const bundleJson = MODEL_PATH + '/bundle.json';
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, bundleJson), 'utf8')), bundleManifest);
    bundledFiles.add(bundleJson);
    for (const name of MODEL_NOTICES) {
      const file = MODEL_PATH + '/' + name;
      assert.ok(files.has(file) && fs.statSync(path.join(dir, file)).size > 0, 'Missing model notice: ' + file);
      bundledFiles.add(file);
    }
  }
  if (privateSieve && !isAndroid) {
    const asset = PRIVATE_SIEVE_PATH + '/' + privateSieveSpec.file;
    const marker = PRIVATE_SIEVE_PATH + '/bundle.json';
    const notice = PRIVATE_SIEVE_PATH + '/PRIVATE-NO-REDISTRIBUTION.txt';
    assert.ok(files.has(asset) && verifyBundledBytes(fs.readFileSync(path.join(dir, asset)), privateSieveSpec), 'Missing or invalid exact private Sieve weight');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, marker), 'utf8')), privateSieveSpec);
    assert.ok(files.has(notice) && fs.readFileSync(path.join(dir, notice), 'utf8').includes('PRIVATE'), 'Missing private build notice');
    for (const file of [asset, marker, notice]) bundledFiles.add(file);
  }
  for (const file of files) {
    if (file.startsWith('bundled-models/') || NO_WEIGHT_FILE.test(file)) {
      assert.ok(bundledFiles.has(file), 'Unexpected packaged model artifact: ' + file);
    }
  }
  return { fileCount: files.size, scripts: (manifest.content_scripts ?? []).flatMap((script) => [...(script.js ?? []), ...(script.css ?? [])]) };
}

export function verifyBothBuilds(root, options) {
  const desktop = path.join(root, 'dist');
  const android = path.join(root, 'dist-edge-android');
  const a = verifyBuiltVariant(desktop, false, options);
  const b = verifyBuiltVariant(android, true, options);
  assert.deepEqual(a.scripts, b.scripts, 'Content script entries differ between variants');
  for (const file of a.scripts) {
    assert.ok(fs.readFileSync(path.join(desktop, file)).equals(fs.readFileSync(path.join(android, file))),
      'Content asset differs between variants: ' + file);
  }
  return { desktop: a.fileCount, android: b.fileCount };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(import.meta.dirname, '..');
  const verified = verifyBothBuilds(root, { privateSieve: process.argv.includes('--private-sieve') });
  console.log(`Package contract passed: desktop ${verified.desktop} files; Android ${verified.android} files.`);
}
