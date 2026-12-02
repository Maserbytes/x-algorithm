import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { build } from 'vite';
import preact from '@preact/preset-vite';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const androidDistDir = path.join(root, 'dist-edge-android');

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c = (c >>> 8) ^ crcTable[(c ^ buf[i]) & 0xff];
  }
  return (c ^ -1) >>> 0;
}
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const name = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
  return Buffer.concat([len, name, data, crc]);
}

function generateCrispIconPng(size) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const rCorner = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      // Rounded square mask
      const dx = Math.max(0, Math.abs(x - cx) - (size / 2 - rCorner));
      const dy = Math.max(0, Math.abs(y - cy) - (size / 2 - rCorner));
      const inRounded = dx * dx + dy * dy <= rCorner * rCorner;

      if (!inRounded) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Draw crisp geometric X + signal slider node accent in #1D9BF0
      const nx = (x - cx) / (size * 0.34);
      const ny = (y - cy) / (size * 0.34);
      const dDiag1 = Math.abs(nx - ny);
      const dDiag2 = Math.abs(nx + ny);
      const inBox = Math.abs(nx) <= 0.88 && Math.abs(ny) <= 0.88;
      const stroke = size <= 16 ? 0.28 : 0.22;
      const isX = inBox && (dDiag1 < stroke || dDiag2 < stroke);

      // Signal dot on right arm
      const dotDx = x - size * 0.72;
      const dotDy = y - size * 0.28;
      const isAccentDot = dotDx * dotDx + dotDy * dotDy <= (size * 0.11) ** 2;

      if (isAccentDot) {
        raw[px] = 29;
        raw[px + 1] = 155;
        raw[px + 2] = 240;
        raw[px + 3] = 255;
      } else if (isX) {
        raw[px] = 231;
        raw[px + 1] = 233;
        raw[px + 2] = 234;
        raw[px + 3] = 255;
      } else {
        raw[px] = 15;
        raw[px + 1] = 20;
        raw[px + 2] = 25;
        raw[px + 3] = 255;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function ensureIcons() {
  const iconsDir = path.join(root, 'public', 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 48, 128]) {
    fs.writeFileSync(path.join(iconsDir, `icon${size}.png`), generateCrispIconPng(size));
  }
}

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
  ensureIcons();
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

  console.log('Build complete: dist/ (Chrome & Edge Desktop) and dist-edge-android/ (Edge on Android)');
}

runBuild().catch((err) => {
  console.error(err);
  process.exit(1);
});
