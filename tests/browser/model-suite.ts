import type { ModelReply, ModelStatus } from '../../src/ml/model-manager.ts';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchExtensionHarness } from './x-harness.ts';

const root = path.resolve(import.meta.dirname, '../../dist');
const corpus = 'https://huggingface.co/datasets/textsightai/ai-text-detection-benchmark-2026/resolve/423b1768f0827675295fd6dc3cd255ad2f411183/data/';
const samples = [
  { file: 'ai_generated_2026-09-29', class: 'ai', count: 16 },
  { file: 'human_pmc_ccby_nonanglophone', class: 'human', count: 8 },
  { file: 'human_literature_publicdomain', class: 'human', count: 8 },
  { file: 'human_wikipedia_pre2022', class: 'human', count: 8 },
];

const photoExamples = [
  { media: 'FLe9Yu1XsAMMw96', type: 'portrait' },
  { media: 'FTcq7-pWUAArBkA', type: 'earth' },
  { media: 'FLU7VUJXMAsTdhQ', type: 'photo' },
  { media: 'D19kpl_X4AEbm2R', type: 'diagram' },
];

function fixture(id: number, text: string, language = 'en', mediaId?: string) {
  const media = mediaId ? [{ id: mediaId, type: 'photo', url: 'https://pbs.twimg.com/media/' + mediaId + '?format=jpg' }] : [];
  return {
    id: String(id), canonicalId: String(id), authorHandle: 'model_fixture', authorId: '990011',
    text, language, textHash: String(id), formats: media.length ? ['image'] : ['text'], media, sources: ['for_you'],
  };
}

async function sampleText() {
  return (await Promise.all(samples.map(async (group) => {
    const response = await fetch(corpus + group.file + '.jsonl', { signal: AbortSignal.timeout(45_000) });
    if (!response.ok) throw Error(group.file + ' unavailable: ' + response.status);
    const rows = (await response.text()).trim().split(/\r?\n/).map((line) => JSON.parse(line));
    assert.ok(rows.length >= group.count);
    return Array.from({ length: group.count }, (_, i) => ({
      source: rows[Math.floor(i * rows.length / group.count)].id as string,
      text: rows[Math.floor(i * rows.length / group.count)].text as string,
      class: group.class,
    }));
  }))).flat().map((row, index) => ({ ...row, post: fixture(980010 + index, row.text) }));
}

const texts = await sampleText();
const profile = mkdtempSync(path.join(os.tmpdir(), 'xalgo-model-profile-'));
const setup = { batchesByOp: {}, aboutResponses: {}, userDataDir: profile };
let h: Awaited<ReturnType<typeof launchExtensionHarness>> | undefined;

try {
  h = await launchExtensionHarness(root, setup);
  await h.setPreferences({
    ragebait: { enabled: false },
    filters: { hideAiGeneratedContent: true, hideGiveaways: false, hideSuspectedAiSpam: false, aiTextModel: 'legacy' },
  });
  const execute = (detector: string, posts: ReturnType<typeof fixture>[]) =>
    h!.sendExtMessage('xalg:evaluate_ai_content', { detector, posts });

  const timed = async (detector: string, posts: ReturnType<typeof fixture>[]) => {
    const started = performance.now();
    const result = await execute(detector, posts);
    const status = await h!.sendExtMessage('xalg:get_ai_status');
    return { ...result, elapsedMs: Math.round(performance.now() - started), detector: status.detectors[detector] };
  };

  const unsupported = await timed('text', [fixture(980001, 'This text is too short.'), fixture(980002, texts[0]!.text, 'es')]);
  assert.equal(unsupported.unsupported, 2);
  assert.deepEqual(unsupported.matches, []);

  for (const id of ['tmr', 'tamarillo'] as const) {
    const setup = await h.sendExtMessage('xalg:model_manager', { action: 'start', id });
    assert.equal(setup?.ok, true, JSON.stringify(setup));
    const deadline = Date.now() + 20 * 60_000;
    for (;;) {
      const status: ModelReply = await h.sendExtMessage('xalg:model_manager', { action: 'status' });
      const state: ModelStatus | undefined = status?.models?.[id];
      assert.ok(state, JSON.stringify(status));
      if (state.installed) break;
      assert.equal(state.error, undefined, state.error);
      assert.ok(Date.now() < deadline, 'Native installer timed out: ' + id);
      await new Promise(resolve => setTimeout(resolve, 750));
    }
  }
  const results = new Map<string, string>();
  const timings = [];
  for (let i = 0; i < texts.length; i += 8) {
    const result = await timed('text', texts.slice(i, i + 8).map((row) => row.post));
    assert.equal(result.ok, true, JSON.stringify(result));
    for (const row of result.outcomes) {
      assert.notEqual(row.outcome, 'failed', JSON.stringify(result));
      assert.notEqual(row.outcome, 'deferred', JSON.stringify(result));
      results.set(row.id, row.outcome);
    }
    timings.push({ elapsedMs: result.elapsedMs, ...result.detector });
  }
  assert.ok(results.size > 20);
  const textResults = texts.map((row) => ({ id: row.source, class: row.class, outcome: results.get(row.post.id) ?? 'unsupported' }));
  console.log('TEXT_MODEL', JSON.stringify({ results: textResults, timings }));

  const goodImages = photoExamples.map((row, i) => fixture(981000 + i, '', 'und', row.media));
  const badImage = fixture(981099, '', 'und', 'XAlgorithmNoFixturePhoto0000');
  const images = await timed('image', [badImage, ...goodImages]);
  assert.equal(images.ok, true, JSON.stringify(images));
  assert.equal(images.outcomes.find((row: {id: string}) => row.id === badImage.id)?.outcome, 'failed');
  for (const post of goodImages) {
    const result = images.outcomes.find((row: {id: string}) => row.id === post.id);
    assert.ok(result && !['failed', 'deferred'].includes(result.outcome), JSON.stringify(images));
  }
  console.log('IMAGE_MODEL', JSON.stringify(images));

  const previouslyScored = texts.filter((row) => results.has(row.post.id)).slice(0, 4).map((row) => row.post);
  const seen = await timed('text', previouslyScored.map((post, i) => ({ ...post, id: String(982000 + i) })));
  assert.equal(seen.detector.inferences, timings.at(-1)?.inferences);
  assert.equal(seen.detector.cacheHits, timings.at(-1)?.cacheHits + previouslyScored.length);
  const stopped = await timed('text', []);
  assert.deepEqual(stopped.matches, []);
  await h.stopServiceWorkers();
  const recovered = await timed('text', previouslyScored);
  assert.deepEqual(recovered.outcomes.map((row: {outcome: string}) => row.outcome),
    seen.outcomes.map((row: {outcome: string}) => row.outcome));

  const panel = await h.context.newPage();
  try {
    await panel.goto('chrome-extension://' + h.extensionId + '/popup.html');
    const cancelled = await panel.evaluate(async (post) => {
      const send = (type: string, payload: object) => new Promise<any>((resolve) =>
        chrome.runtime.sendMessage({ type, payload }, resolve));
      const scope = 'cancel-model-fixture';
      const pending = send('xalg:evaluate_ai_content', { detector: 'text', posts: [post], scope });
      await send('xalg:cancel_ai_content', { scope });
      return pending;
    }, fixture(982099, texts[0]!.text + ' This extra sentence changes the model input.'));
    assert.deepEqual(cancelled?.matches, []);
  } finally {
    await panel.close();
  }

  await h.cleanup();
  h = await launchExtensionHarness(root, setup);
  await h.context.setOffline(true);
  const afterRestart = await timed('text', previouslyScored);
  assert.equal(afterRestart.detector.inferences, 0);
  assert.equal(afterRestart.detector.cacheHits, previouslyScored.length);
  assert.equal(afterRestart.detector.modelLoadMs, 0);
  console.log('CACHE_RECOVERY', JSON.stringify({ seen, recovered, afterRestart }));
} finally {
  await h?.cleanup();
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (error) {
    // A transient Windows Chromium/antivirus lock must not hide the original failure.
    console.warn('Could not remove the temporary model-test profile:', error);
  }
}

// Playwright's offline setting does not always reach the extension's offscreen Worker.
const cold = await launchExtensionHarness(root, { batchesByOp: {}, aboutResponses: {}, blockModelDownloads: true });
try {
  await cold.setPreferences({ filters: { hideAiGeneratedContent: true, aiTextModel: 'legacy' } });
  await cold.context.setOffline(true);
  const failed = await cold.sendExtMessage('xalg:evaluate_ai_content', {
    detector: 'text', posts: [fixture(983001, texts[0]!.text)],
  });
  const status = await cold.sendExtMessage('xalg:get_ai_status');
  assert.equal(status.detectors.text?.state, 'failed', JSON.stringify({ failed, status }));
  assert.deepEqual(failed.matches, []);
  console.log('COLD_OFFLINE', JSON.stringify({ failed, textState: status.detectors.text.state }));
} finally {
  await cold.cleanup();
}
