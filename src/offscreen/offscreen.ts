import type { WorkerRequest } from '../ml/ml.worker';

const worker = new Worker(new URL('../ml/ml.worker.ts', import.meta.url), { type: 'module' });
const pending = new Map<string, (res: any) => void>();

worker.onmessage = (event) => {
  const { id, ok, result, error } = event.data || {};
  const resolve = pending.get(id);
  if (resolve) {
    pending.delete(id);
    resolve({ ok, result, error });
  }
};

function callWorker(req: Omit<WorkerRequest, 'id'>): Promise<any> {
  return new Promise((resolve) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        resolve({ ok: false, error: 'ML worker timeout' });
      }
    }, req.type === 'detect_ai' ? 245_000 : 45_000);
    pending.set(id, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
    worker.postMessage({
      ...req,
      id,
      wasmBaseUrl: chrome.runtime.getURL('ort/'),
    });
  });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== 'offscreen-ml') return false;
  void callWorker(message.payload).then(sendResponse);
  return true;
});
