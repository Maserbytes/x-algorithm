import fs from 'node:fs';
import { bundleModernBert } from './bundle-modernbert.mjs';
import { bundlePrivateSieve } from './bundle-private-sieve.mjs';
import path from 'node:path';
import { build } from 'vite';
import preact from '@preact/preset-vite';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const androidDistDir = path.join(root, 'dist-edge-android');

function copyOrtAssets(targetDist) {
  const ortSrc = path.join(root, 'node_modules', 'onnxruntime-web', 'dist');
  const ortDst = path.join(targetDist, 'ort');
  fs.mkdirSync(ortDst, { recursive: true });
  const files = [
    'ort-wasm-simd-threaded.asyncify.mjs',
    'ort-wasm-simd-threaded.asyncify.wasm',
    'ort-wasm-simd-threaded.jspi.mjs',
    'ort-wasm-simd-threaded.jspi.wasm',
    'ort-wasm-simd-threaded.jsep.mjs',
    'ort-wasm-simd-threaded.jsep.wasm',
    'ort-wasm-simd-threaded.mjs',
    'ort-wasm-simd-threaded.wasm',
  ];
  for (const f of files) {
    const src = path.join(ortSrc, f);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(ortDst, f));
    }
  }
}

async function runBuild() {
  fs.rmSync(distDir, { recursive: true, force: true });
  fs.rmSync(androidDistDir, { recursive: true, force: true });

  // 1. Build HTML pages (dashboard.html, popup.html, offscreen.html) + service-worker + ml.worker
  await build({
    root,
    configFile: false,
    plugins: [preact()],
    publicDir: 'public',
    base: './',
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      target: 'es2022',
      rollupOptions: {
        input: {
          dashboard: path.join(root, 'public', 'dashboard.html'),
          popup: path.join(root, 'public', 'popup.html'),
          offscreen: path.join(root, 'public', 'offscreen.html'),
          'service-worker': path.join(root, 'src', 'background', 'service-worker.ts'),
        },
        output: {
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name]-[hash].js',
          assetFileNames: 'assets/[name]-[hash][extname]',
        },
      },
    },
    worker: {
      format: 'es',
      plugins: () => [preact()],
    },
  });

  // Flatten Vite HTML outputs from dist/public/*.html to dist/*.html if nested
  const nestedPublic = path.join(distDir, 'public');
  if (fs.existsSync(nestedPublic)) {
    for (const file of fs.readdirSync(nestedPublic)) {
      fs.renameSync(path.join(nestedPublic, file), path.join(distDir, file));
    }
    fs.rmdirSync(nestedPublic);
  }

  // Fix HTML script/link relative paths if needed
  for (const htmlFile of ['dashboard.html', 'popup.html', 'offscreen.html']) {
    const p = path.join(distDir, htmlFile);
    if (fs.existsSync(p)) {
      let html = fs.readFileSync(p, 'utf8');
      html = html.replace(/(href|src)="\.\.\/([^"]+)"/g, '$1="./$2"');
      fs.writeFileSync(p, html);
    }
  }

  // 2. Build standalone IIFE for MAIN-world x-bridge.js
  await build({
    root,
    configFile: false,
    publicDir: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      target: 'es2022',
      lib: {
        entry: path.join(root, 'src', 'injected', 'x-bridge.ts'),
        name: 'XAlgorithmBridge',
        formats: ['iife'],
        fileName: () => 'x-bridge.js',
      },
    },
  });

  // 3. Build standalone IIFE for ISOLATED-world timeline-app.js + timeline-app.css
  await build({
    root,
    configFile: false,
    plugins: [preact()],
    publicDir: false,
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir: 'dist',
      emptyOutDir: false,
      target: 'es2022',
      cssCodeSplit: false,
      lib: {
        entry: path.join(root, 'src', 'content', 'timeline-app.tsx'),
        name: 'XAlgorithmTimeline',
        formats: ['iife'],
        fileName: () => 'timeline-app.js',
      },
      rollupOptions: {
        output: {
          assetFileNames: (assetInfo) =>
            assetInfo.name?.endsWith('.css') ? 'timeline-app.css' : 'assets/[name][extname]',
        },
      },
    },
  });

  // Normalize Vite's default style.css fallback name if emitted
  const styleCss = path.join(distDir, 'style.css');
  const targetCss = path.join(distDir, 'timeline-app.css');
  if (fs.existsSync(styleCss) && !fs.existsSync(targetCss)) {
    fs.renameSync(styleCss, targetCss);
  }

  // 4. Copy local ONNX Runtime WASM/WebGPU assets for MV3 CSP compliance
  copyOrtAssets(distDir);

  // 5. Produce Edge-on-Android compatible build variant (omits desktop-only "offscreen" permission)
  fs.cpSync(distDir, androidDistDir, { recursive: true });
  const manifestPath = path.join(androidDistDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  manifest.permissions = (manifest.permissions || []).filter((p) => p !== 'offscreen');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  // The Android fallback build has no browser offscreen inference API.
  await bundleModernBert(root, distDir);
  await bundlePrivateSieve(distDir, process.env.FEEDSCULPT_PRIVATE_SIEVE_ONNX);

  console.log('Build complete: dist/ (Chrome & Edge Desktop) and dist-edge-android/ (Edge on Android)');
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
