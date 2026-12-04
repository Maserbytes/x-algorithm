import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AI_MODELS_META, type AiModelLoadReason } from '../../src/ml/ai-content.ts';
import { launchExtensionHarness } from './x-harness.ts';

const root = path.resolve(import.meta.dirname, '../../dist');
const profile = mkdtempSync(path.join(os.tmpdir(), 'xalg-cache-bytes-'));
const config = { batchesByOp: {}, aboutResponses: {} };
const prefs = { filters: { hideAiGeneratedContent: true, hideGiveaways: false, hideSuspectedAiSpam: false } };
const media = ['FLe9Yu1XsAMMw96', 'FTcq7-pWUAArBkA'];
const weights = {
  text: `https://huggingface.co/${AI_MODELS_META.text.id}/resolve/${AI_MODELS_META.text.revision}/onnx/model_quantized.onnx`,
  image: `https://huggingface.co/${AI_MODELS_META.image.id}/resolve/${AI_MODELS_META.image.revision}/onnx/model.onnx`,
};
const marker = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
type Harness = Awaited<ReturnType<typeof launchExtensionHarness>>;
type Detector = 'text' | 'image';

function post(index: number, kind: Detector, photo = media[0]!) {
  const id = String(992_001 + index + (kind === 'image' ? 100 : 0));
  const text = kind === 'text' ? `In the ${marker[index]} sample, our neighborhood library scheduled a reading group near the window. People borrowed novels, told stories about their favorite authors, and helped move the chairs away from the shelf before everyone walked back home in the rain.` : '';
  return {
    id, canonicalId: id, authorHandle: 'cache_probe', authorId: '992010',
    text, language: kind === 'text' ? 'en' : 'und', textHash: id,
    formats: kind === 'text' ? ['text'] : ['image'], sources: ['for_you'],
    media: kind === 'image' ? [{ id: photo, type: 'photo', url: `https://pbs.twimg.com/media/${photo}?format=jpg` }] : [],
  };
}

async function attempt(h: Harness, kind: Detector, index: number, photo?: string) {
  const fixture = post(index, kind, photo);
  const previous = (await h.sendExtMessage('xalg:get_ai_status')).detectors[kind];
  const response = await h.sendExtMessage('xalg:evaluate_ai_content', { detector: kind, posts: [fixture] });
  const next = (await h.sendExtMessage('xalg:get_ai_status')).detectors[kind];
  return { response, next, previous, fixture };
}

async function infer(h: Harness, name: string, kind: Detector, index: number,
  reason: AiModelLoadReason | undefined, photo?: string) {
  const { response, next, previous, fixture } = await attempt(h, kind, index, photo);
  assert.equal(response?.ok, true, JSON.stringify({ name, kind, response, next }));
  assert.equal(response.unsupported, 0);
  assert.equal(response.outcomes?.[0]?.id, fixture.id);
  assert.ok(['likely', 'ambiguous', 'no_evidence'].includes(response.outcomes[0].outcome), JSON.stringify({ name, response, next }));
  // The service worker is expected to sleep between phases. This passes only
  // if a new model inference was actually performed, including after restart.
  assert.equal(next.inferences, (previous?.inferences ?? 0) + 1, JSON.stringify({ name, previous, next }));
  assert.equal(next.cacheHits, previous?.cacheHits ?? 0, JSON.stringify({ name, previous, next }));
  assert.equal(next.lastTiming?.modelLoadReason, reason, JSON.stringify({ name, next }));
  assert.equal(next.modelLoadMs > 0, reason !== undefined, JSON.stringify({ name, next }));
  console.log('MODEL_LIFECYCLE', JSON.stringify({ name, kind, timing: next.lastTiming }));
}

async function cacheKeys(h: Harness, clear = false): Promise<string[]> {
  const p = await h.context.newPage();
  try {
    await p.goto(`chrome-extension://${h.extensionId}/popup.html`);
    return await p.evaluate(async ({ clear, keys }) => {
      if (!(await caches.has('transformers-cache'))) return [];
      if (clear) { await caches.delete('transformers-cache'); return []; }
      const stored = await (await caches.open('transformers-cache')).keys();
      return stored.map((entry) => entry.url).filter((url) => keys.includes(url)).sort();
    }, { clear, keys: Object.values(weights) });
  } finally {
    await p.close();
  }
}

async function probeFixtureMedia(h: Harness, photo: string): Promise<string> {
  const p = await h.context.newPage();
  try {
    await p.goto(`chrome-extension://${h.extensionId}/popup.html`);
    return await p.evaluate(async (mediaId) => {
      const url = `https://pbs.twimg.com/media/${mediaId}?format=jpg&name=small`;
      try {
        const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
        return String(response.status);
      } catch (error) {
        return error instanceof Error ? error.name + ': ' + error.message : String(error);
      }
    }, photo);
  } finally {
    await p.close();
  }
}

let h: Harness | undefined;
try {
  // Establish the positive control with an empty disposable profile.
  h = await launchExtensionHarness(root, { ...config, userDataDir: profile });
  await h.setPreferences(prefs);
  assert.deepEqual(await cacheKeys(h), []);
  await infer(h, 'prime text', 'text', 0, 'empty worker');
  const primeImage = await attempt(h, 'image', 0);
  assert.ok(primeImage.response?.ok && primeImage.next?.inferences === 1, JSON.stringify(primeImage.next));
  assert.deepEqual(await cacheKeys(h), Object.values(weights).sort(), 'model bytes did not enter CacheStorage');
  await h.cleanup();
  h = undefined;

  // Restart into the same profile with model hosts blocked. Prove text
  // reloads first: an unrelated photo CDN failure cannot obscure this result.
  h = await launchExtensionHarness(root, { ...config, userDataDir: profile, blockModelDownloads: true });
  assert.deepEqual(await cacheKeys(h), Object.values(weights).sort());
  await infer(h, 'text from persisted weights', 'text', 1, 'empty worker');
  await infer(h, 'warm resident text model', 'text', 2, undefined);
  await delay(50_000);
  await infer(h, 'after idle model release', 'text', 3, 'idle release');
  await delay(100_000);
  await infer(h, 'after idle worker termination', 'text', 4, 'empty worker');

  // The second photo was never scored while priming. Its CDN is not a
  // model-weight source and must be reachable to exercise new image inference.
  const mediaStatus = await probeFixtureMedia(h, media[1]!);
  if (mediaStatus === '200') {
    await infer(h, 'image from persisted weights', 'image', 1, 'detector switch', media[1]);
  } else {
    console.log('IMAGE_RELOAD_NOT_VERIFIED', JSON.stringify({ mediaStatus }));
  }
  await cacheKeys(h, true);
  await h.cleanup();
  h = undefined;

  // Same primed profile, same blocked network, but no model CacheStorage.
  // This detects false positives due to retained HTTP cache or a network leak.
  h = await launchExtensionHarness(root, { ...config, userDataDir: profile, blockModelDownloads: true });
  const missing = await attempt(h, 'text', 5);
  assert.equal(missing.next?.state, 'failed', JSON.stringify({ outcome: missing.response, diagnostics: missing.next }));
  assert.equal(missing.next?.inferences ?? 0, 0);
  assert.deepEqual(missing.response?.matches, []);
  console.log('MODEL_CACHE_NEGATIVE_CONTROL', JSON.stringify({ state: missing.next.state, inferences: missing.next.inferences }));
} finally {
  await h?.cleanup();
  rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
