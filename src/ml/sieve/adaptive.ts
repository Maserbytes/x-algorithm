import type { AiImageTrace, SieveBackendStatus } from '../ai-content';
import type { Pixels } from './pixels.js';

export type SieveSession = {
  logit(data: Float32Array<ArrayBuffer>): Promise<number>;
  dispose(): Promise<unknown>;
};

export function adaptiveSieveScorer(options: {
  session: SieveSession;
  status: SieveBackendStatus;
  openWasm(): Promise<SieveSession>;
  onGpuFailure(error: unknown): SieveBackendStatus['reason'];
  score(image: Pixels, logit: SieveSession['logit'], cancelled: () => boolean, trace?: AiImageTrace): Promise<number | 'abstained' | null>;
}) {
  let session: SieveSession | undefined = options.session;
  let status = options.status;

  return {
    backendStatus: () => status,
    async score(image: Pixels, cancelled: () => boolean, trace?: AiImageTrace) {
      if (cancelled()) return null;
      try {
        if (!session) {
          session = await options.openWasm();
          if (cancelled()) return null;
        }
        return await options.score(image, session.logit, cancelled, trace);
      } catch (error) {
        if (status.backend !== 'webgpu-fp16') throw error;
        status = { backend: 'wasm-q8', reason: options.onGpuFailure(error) };
        const failed = session;
        session = undefined;
        await failed?.dispose().catch(() => {});
        if (cancelled()) return null;
        // Restart both views with one precision. A successful first GPU view
        // cannot contribute to an image whose second view required recovery.
        if (trace) {
          delete trace.first;
          delete trace.second;
          delete trace.firstInferenceMs;
          delete trace.secondInferenceMs;
          delete trace.secondPreprocessMs;
        }
        session = await options.openWasm();
        if (cancelled()) return null;
        return options.score(image, session.logit, cancelled, trace);
      } finally {
        if (trace) trace.backend = status.backend;
      }
    },
    async dispose() {
      const previous = session;
      session = undefined;
      await previous?.dispose();
    },
  };
}
