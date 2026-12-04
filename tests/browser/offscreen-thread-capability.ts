import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AI_MODELS_META } from '../../src/ml/ai-content.ts';
import { launchExtensionHarness } from './x-harness.ts';

const base = path.resolve(import.meta.dirname, '../../dist');
const root = mkdtempSync(path.join(os.tmpdir(), 'xalg-offscreen-capability-'));
const model = AI_MODELS_META.image;
const urls = [
  `https://huggingface.co/${model.id}/resolve/${model.revision}/config.json`,
  'https://pbs.twimg.com/media/FTcq7-pWUAArBkA?format=jpg&name=small',
];

try {
  for (const isolated of [false, true]) {
    const extension = path.join(root, isolated ? 'isolated' : 'unmodified');
    cpSync(base, extension, { recursive: true, errorOnExist: true });
    const manifestPath = path.join(extension, 'manifest.json');
    if (isolated) {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      manifest.cross_origin_opener_policy = { value: 'same-origin' };
      manifest.cross_origin_embedder_policy = { value: 'require-corp' };
      writeFileSync(manifestPath, JSON.stringify(manifest));
    }
    writeFileSync(path.join(extension, 'qa-probe.html'), '<!doctype html><script src="qa-probe-document.js"></script>');
    writeFileSync(path.join(extension, 'qa-probe-document.js'), `
      chrome.runtime.onMessage.addListener((message, _sender, respond) => {
        if (message.target !== "qa-offscreen-probe") return false;
        const worker = new Worker("qa-probe-worker.js");
        worker.onmessage = ({data}) => {
          respond({offscreenIsolated: self.crossOriginIsolated, ...data});
          worker.terminate();
        };
        worker.onerror = (event) => { respond({error: event.message}); worker.terminate(); };
        worker.postMessage(message.urls);
        return true;
      });`);
    writeFileSync(path.join(extension, 'qa-probe-worker.js'), `
      self.onmessage = async ({data: urls}) => {
        let sharedWasm = false;
        try {
          sharedWasm = typeof SharedArrayBuffer === "function" &&
            new WebAssembly.Memory({initial:1, maximum:1, shared:true}).buffer instanceof SharedArrayBuffer;
        } catch {}
        const statuses = await Promise.all(urls.map(async url => {
          try {
            const response = await fetch(url, {signal: AbortSignal.timeout(15000)});
            await response.body?.cancel();
            return response.status;
          } catch (error) { return String(error); }
        }));
        postMessage({workerIsolated: self.crossOriginIsolated, sharedWasm, statuses});
      };`);
    const harness = await launchExtensionHarness(extension, { batchesByOp: {}, aboutResponses: {} });
    try {
      assert.ok(harness.extensionId);
      const page = await harness.context.newPage();
      try {
        await page.goto(`chrome-extension://${harness.extensionId}/popup.html`);
        const result = await page.evaluate(async (urls) => {
          await chrome.offscreen.createDocument({
            url: 'qa-probe.html', reasons: ['WORKERS' as chrome.offscreen.Reason],
            justification: 'Run a harmless fixture capability check in an isolated extension worker',
          });
          return chrome.runtime.sendMessage({ target: 'qa-offscreen-probe', urls });
        }, urls);
        assert.ok(result && !result.error, JSON.stringify(result));
        assert.deepEqual(result.statuses?.length, urls.length, JSON.stringify(result));
        console.log('OFFSCREEN_THREAD_CAPABILITY', JSON.stringify({ isolatedManifest: isolated, ...result }));
      } finally { await page.close(); }
    } finally { await harness.cleanup(); }
  }
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
