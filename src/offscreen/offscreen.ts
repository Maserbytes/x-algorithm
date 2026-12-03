import type { AiDetectorKind } from '../ml/ai-content';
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
let activeDetector: AiDetectorKind | undefined;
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
  queue.sort((a, b) => {
    const prioDiff = (b.payload.priority ?? 0) - (a.payload.priority ?? 0);
    if (prioDiff !== 0) return prioDiff;
    const aAffinity = activeDetector && a.payload.detector === activeDetector ? 1 : 0;
    const bAffinity = activeDetector && b.payload.detector === activeDetector ? 1 : 0;
    if (aAffinity !== bAffinity && Math.max(now - a.enqueuedAt, now - b.enqueuedAt) < 12_000) {
      return bAffinity - aAffinity;
    }
    return a.enqueuedAt - b.enqueuedAt;
  });
  while (queue.length) {
    const job = queue.shift()!;
    if (job.deadline <= Date.now()) {
      job.respond({ ok: false, status: 'deferred' });
      continue;
    }
    const detector = job.payload.detector;
    if (detector && (timeoutBackoff.get(detector) ?? 0) > Date.now()) {
      job.respond({ ok: false, status: 'failed', error: 'AI detector is recovering from a timeout' });
      continue;
    }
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
            const queueWaitMs = Math.max(0, (current.startedAt ?? current.enqueuedAt) - current.enqueuedAt);
            finish(current.payload.type === 'detect_ai' ? { ...event.data, queueWaitMs } : event.data);
          }
        };
        instance.onerror = () => {
          if (worker === instance) finish({ ok: false, status: 'failed', error: 'Local model worker failed' }, true);
        };
      }
      workerReleased = false;
      if (detector) activeDetector = detector;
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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
