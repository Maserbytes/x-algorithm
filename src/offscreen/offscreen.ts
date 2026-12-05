import { modelCommand } from '../ml/model-manager';
import type { AiDetectorKind, AiModelChoice } from '../ml/ai-content';
import type { WorkerRequest } from '../ml/ml.worker';

type Payload = Omit<WorkerRequest, 'id'> & { owner?: string; priority?: number };
type Job = {
  id: string;
  payload: Payload;
  enqueuedAt: number;
  deadline: number;
  startedAt?: number;
  respond(response: unknown): void;
};

const queue: Job[] = [];
const timeoutBackoff = new Map<string, number>();
let worker: Worker | undefined;
let active: Job | undefined;
let activeDetector: string | undefined;

function detectorSlot(detector?: AiDetectorKind, model?: AiModelChoice) {
  if (detector === 'image' && (model === 'sieve-q8' || model === 'sieve-auto')) return model;
  if (detector === 'text' && model === 'modernbert-q8') return model;
  return detector;
}

function jobModel(job: Job) {
  const { detector, imageModel, textModel } = job.payload;
  return detectorSlot(detector, detector === 'image' ? imageModel : textModel);
}
let idleReleaseId: string | undefined;
let workerReleased = false;
const IDLE_RELEASE_MS = 45_000;
const IDLE_TERMINATE_MS = 90_000;
const RELEASE_TIMEOUT_MS = 5_000;
let timer: ReturnType<typeof setTimeout> | undefined;
let releaseTimer: ReturnType<typeof setTimeout> | undefined;

function finish(response: unknown, restart = false): void {
  clearTimeout(timer);
  clearTimeout(releaseTimer);
  idleReleaseId = undefined;
  if (restart) {
    worker?.terminate();
    worker = undefined;
    activeDetector = undefined;
    workerReleased = false;
  }
  const job = active;
  active = undefined;
  job?.respond(response);
  dispatch();
}

function dispatch(): void {
  if (active || idleReleaseId) return;
  clearTimeout(timer);
  clearTimeout(releaseTimer);
  const now = Date.now();
  // Prune before choosing so an expired/failed high-priority request never
  // wins. Preserve foreground preference, then serve an aged request before
  // favoring model reuse. Looking at age pairwise in a sort is non-transitive.
  for (let i = 0; i < queue.length;) {
    const job = queue[i]!;
    const detector = jobModel(job);
    if (job.deadline <= now) {
      queue.splice(i, 1);
      job.respond({ ok: false, status: 'deferred' });
    } else if (detector && (timeoutBackoff.get(detector) ?? 0) > now) {
      queue.splice(i, 1);
      job.respond({ ok: false, status: 'failed', error: 'AI detector is recovering from a timeout' });
    } else {
      i++;
    }
  }
  if (queue.length) {
    const highest = Math.max(...queue.map((job) => job.payload.priority ?? 0));
    const atHighest = (job: Job): boolean => (job.payload.priority ?? 0) === highest;
    const aged = queue.findIndex((job) => atHighest(job) && now - job.enqueuedAt >= 12_000);
    const sameModel = activeDetector ? queue.findIndex((job) =>
      atHighest(job) && job.payload.type === 'detect_ai' && jobModel(job) === activeDetector) : -1;
    const index = aged >= 0 ? aged : sameModel >= 0 ? sameModel : queue.findIndex(atHighest);
    const job = queue.splice(index, 1)[0]!;
    const detector = jobModel(job);
    job.startedAt = Date.now();
    active = job;
    try {
      if (!worker) {
        const instance = new Worker(new URL('../ml/ml.worker.ts', import.meta.url), { type: 'module' });
        worker = instance;
        activeDetector = undefined;
        instance.onmessage = (event) => {
          if (worker !== instance || typeof event.data?.id !== 'string') return;
          const current = active;
          if (event.data.id === idleReleaseId) {
            workerReleased = event.data.ok === true;
            finish(event.data, !workerReleased);
          } else if (current && event.data.id === current.id) {
            const resident = event.data.residentAiDetector;
            activeDetector = resident === 'image' || resident === 'text' ? detectorSlot(resident, event.data.residentAiModel) : undefined;
            const queueWaitMs = Math.max(0, (current.startedAt ?? current.enqueuedAt) - current.enqueuedAt);
            finish(current.payload.type === 'detect_ai' ? { ...event.data, queueWaitMs } : event.data);
          }
        };
        instance.onerror = () => {
          if (worker === instance) finish({ ok: false, status: 'failed', error: 'Local model worker failed' }, true);
        };
      }
      workerReleased = false;
      timer = setTimeout(() => {
        if (detector) timeoutBackoff.set(detector, Date.now() + 60_000);
        finish({ ok: false, status: 'failed', error: 'Local model timed out' }, true);
      }, detector ? 120_000 : 45_000);
      const { owner, priority, ...request } = job.payload;
      worker.postMessage({ ...request, id: job.id, wasmBaseUrl: chrome.runtime.getURL('ort/') });
    } catch {
      finish({ ok: false, status: 'failed', error: 'Local model worker could not start' }, true);
    }
    return;
  }
  if (worker && !workerReleased) {
    releaseTimer = setTimeout(() => {
      if (active || queue.length || !worker) return;
      // Release both model types before admitting another job into this worker.
      // In particular, asynchronous ONNX disposal can overlap a new allocation
      // if release is sent as an untracked message.
      activeDetector = undefined;
      idleReleaseId = crypto.randomUUID();
      timer = setTimeout(() => finish({ ok: false }, true), RELEASE_TIMEOUT_MS);
      try {
        worker.postMessage({ type: 'release_ai', id: idleReleaseId } satisfies WorkerRequest);
      } catch {
        finish({ ok: false }, true);
      }
    }, IDLE_RELEASE_MS);
  } else if (worker) {
    timer = setTimeout(() => {
      worker?.terminate();
      worker = undefined;
      activeDetector = undefined;
      workerReleased = false;
    }, IDLE_TERMINATE_MS - IDLE_RELEASE_MS);
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === 'offscreen-models') {
    if (sender.url !== chrome.runtime.getURL('service-worker.js')) return false;
    void modelCommand(message.command).then(sendResponse, (error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Model storage unavailable' }));
    return true;
  }
  if (message?.target !== 'offscreen-ml') return false;
  const payload = message.payload as Payload;
  if (payload.type === 'cancel') {
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i]!.payload.owner !== payload.owner) continue;
      queue.splice(i, 1)[0]?.respond({ ok: false, status: 'deferred' });
    }
    if (active && active.payload.owner === payload.owner) {
      worker?.postMessage({ type: 'cancel', id: active.id } satisfies WorkerRequest);
    }
    sendResponse({ ok: true });
    return false;
  }
  if (queue.length >= 8) {
    sendResponse({ ok: false, status: 'deferred' });
    return false;
  }
  const now = Date.now();
  queue.push({ payload, respond: sendResponse, id: crypto.randomUUID(), enqueuedAt: now, deadline: now + 60_000 });
  dispatch();
  return true;
});
