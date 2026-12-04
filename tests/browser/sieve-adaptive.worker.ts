import { env } from 'onnxruntime-web/wasm';
import { installWeight, readWeight, SIEVE_FP16, SIEVE_Q8 } from '../../src/ml/model-store';
import { loadSieveDetector, openSieveSession } from '../../src/ml/sieve/detector';
import { selftestInput } from '../../src/ml/sieve/pixels.js';

const Q8_FILE = '/research/sieve_w5810_uint8_dyn_onnx/sieve_w5810_uint8_dyn.onnx';
const FP16_FILE = '/research/w5810_best_fp16.onnx';
const wasm = location.origin + '/dist/ort/';
const photo = location.origin + '/src/ml/sieve/sieve-check-photo.jpg';

self.onmessage = async ({ data: job }) => {
  try {
    if (job === 'adaptive') {
      for (const [url, spec] of [[Q8_FILE, SIEVE_Q8], [FP16_FILE, SIEVE_FP16]] as const) {
        await installWeight(spec, await (await fetch(url)).blob());
      }
      const start = performance.now();
      const detector = await loadSieveDetector(wasm, true);
      try {
        const setupMs = performance.now() - start;
        const scores = await detector.classify(photo, () => false, () => {});
        self.postMessage({ job, setupMs, status: detector.backendStatus(), scores });
      } finally {
        await detector.dispose();
      }
      return;
    }
    const weights = await readWeight(SIEVE_Q8).catch(async () => (await fetch(Q8_FILE)).arrayBuffer());
    const start = performance.now();
    const session = await openSieveSession(weights, wasm, job);
    try {
      const setupMs = performance.now() - start;
      const probe = selftestInput(384);
      const samples = [];
      for (let i = 0; i < 5; i++) {
        const tick = performance.now();
        await session.logit(probe);
        samples.push(Math.round(performance.now() - tick));
      }
      self.postMessage({
        job, threads: env.wasm.numThreads, isolated: crossOriginIsolated,
        setupMs: Math.round(setupMs), logit: session.probe, samples,
      });
    } finally {
      await session.dispose();
    }
  } catch (error) {
    self.postMessage({ job, error: String(error) });
  }
};
