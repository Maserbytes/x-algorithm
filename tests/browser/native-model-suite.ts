import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchExtensionHarness } from './x-harness.ts';

const android = process.argv.includes('--android');
const desktopSieve = !android;
const modelOnly = process.argv.includes('--model-only');
const root = process.env.FEEDSCULPT_TEST_DIST || path.resolve(import.meta.dirname, android ? '../../dist-edge-android' : '../../dist');
const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'feedsculpt-native-'));
const setup = { batchesByOp: {}, aboutResponses: {}, userDataDir };
let h: Awaited<ReturnType<typeof launchExtensionHarness>> | undefined;
const start = () => launchExtensionHarness(root, setup, { width: android ? 320 : 380, height: 650 });
try {
  h = await start();
  console.log('Launched', android ? 'Android package' : 'desktop package');
  const panel = await h.context.newPage();
  await panel.goto('chrome-extension://' + h.extensionId + '/popup.html');
  await panel.getByRole('button', { name: 'More', exact: true }).click();
  if (!modelOnly) {
    const appearance = panel.getByRole('group', { name: 'Appearance' });
    const themeButton = (name: string) => appearance.getByRole('button', { name, exact: true });
    assert.equal(await themeButton('System').getAttribute('aria-pressed'), 'true');
    for (const theme of ['dark', 'light'] as const) {
      await panel.emulateMedia({ colorScheme: theme });
      assert.equal(await panel.locator('html').evaluate(node => getComputedStyle(node).colorScheme), theme);
    }
    await themeButton('Dark').click();
    await panel.reload();
    await panel.getByRole('button', { name: 'More', exact: true }).click();
    assert.equal(await themeButton('Dark').getAttribute('aria-pressed'), 'true');
    await panel.emulateMedia({ colorScheme: 'light' });
    assert.equal(await panel.locator('html').evaluate(node => getComputedStyle(node).colorScheme), 'dark');
    for (const theme of ['Light', 'Dark'] as const) {
      await panel.emulateMedia({ colorScheme: theme === 'Light' ? 'dark' : 'light' });
      await themeButton(theme).click();
      const contrast = await panel.evaluate(() => {
        const style=getComputedStyle(document.documentElement);
        const brightness=(hex:string)=>{
          const v=hex.trim().slice(1); const r=v.length===3?[...v].map(c=>c+c):v.match(/../g)!;
          return r.reduce((sum,n,i)=>{const c=parseInt(n,16)/255;const x=c<=.04045?c/12.92:((c+.055)/1.055)**2.4;return sum+x*[.2126,.7152,.0722][i]!},0);
        };
        const on=brightness(style.getPropertyValue('--xa-on-fill'));
        return ['--xa-accent','--xa-fill'].map(name=>{const bg=brightness(style.getPropertyValue(name));return (Math.max(on,bg)+.05)/(Math.min(on,bg)+.05)});
      });
      assert.ok(contrast.every(ratio=>ratio>=3), 'Checked state and active toggle contrast: '+JSON.stringify({theme,contrast}));
      for (const name of ['Feed', 'Countries', 'Filters', 'Blocked', 'Ranking', 'More']) {
        await panel.getByRole('button', { name, exact: true }).click();
        const layout = await panel.locator('html').evaluate(node => ({
          scheme: getComputedStyle(node).colorScheme, width: node.clientWidth, scroll: node.scrollWidth,
        }));
        assert.equal(layout.scheme, theme.toLowerCase());
        assert.ok(layout.scroll <= layout.width, JSON.stringify(layout));
      }
    }
  }
  const command = (action: string, id?: string) => panel.evaluate(({ action, id }) =>
    chrome.runtime.sendMessage({ type: 'xalg:model_manager', payload: { action, id } }), { action, id });
  if (!modelOnly) console.log('PASS theme changes and layout on all tabs');
  const initial = await command('status');
  console.log('Model status response', initial.ok, initial.error ?? '');
  assert.equal(initial.ok, true, JSON.stringify(initial));
  for (const [id, state] of Object.entries(initial.models) as [string, any][]) {
    if ((!android && id === 'modernbert') || (desktopSieve && id === 'sieve')) {
      const modernCard = panel.getByRole('article', { name: id === 'sieve' ? 'Sieve QUInt8' : 'ModernBERT Q8', exact: true });
      assert.equal(state.bundled, true);
      assert.equal(state.installed, true);
      await modernCard.getByText('Included with FeedSculpt · ready offline').waitFor();
      await modernCard.getByText('Selected', { exact: true }).waitFor();
      assert.equal(await modernCard.getByRole('button', { name: 'Install', exact: true }).count(), 0);
      assert.equal(await modernCard.getByRole('button', { name: 'Remove', exact: true }).count(), 0);
      assert.equal((await command('remove', id)).ok, false);
    } else {
      assert.equal(state.installed, false);
      assert.equal(state.stored, 0);
    }
  }
  if (android && process.argv.includes('--cancel')) {
    const card = panel.getByRole('article', { name: 'ModernBERT Q8' });
    await card.getByRole('button', { name: 'Install', exact: true }).click();
    await card.getByRole('progressbar').waitFor();
    await card.getByRole('button', { name: 'Cancel', exact: true }).click();
    await card.getByRole('button', { name: 'Retry', exact: true }).waitFor();
    const state = (await command('status')).models.modernbert;
    assert.equal(state.installed, false);
    assert.match(state.error, /cancelled/i);
    console.log('PASS cancellation and retry from the packaged popup');
  }
  const advanced = panel.locator('details.xa-model-advanced');
  const advancedSummary = advanced.locator('summary');
  const textAlternative = panel.getByRole('article', { name: 'TMR Q8', includeHidden: true });
  const imageAlternative = panel.getByRole('article', { name: 'Tamarillo Image Tiny', includeHidden: true });
  const ensureAdvancedOpen = async () => {
    if (!(await advanced.evaluate((node) => (node as HTMLDetailsElement).open))) await advancedSummary.click();
  };
  assert.equal(await advanced.evaluate((node) => (node as HTMLDetailsElement).open), false);
  assert.equal(await textAlternative.isVisible(), false);
  assert.equal(await imageAlternative.isVisible(), false);
  const fp16Alternative = advanced.getByRole('article', { name: 'Sieve Auto upgrade (FP16)', includeHidden: true });
  assert.equal(await fp16Alternative.count(), 1);
  assert.equal(await fp16Alternative.isVisible(), false);
  await panel.getByRole('article', { name: 'ModernBERT Q8' }).getByText('Recommended', { exact: true }).waitFor();
  const sieve = panel.getByRole('article', { name: 'Sieve QUInt8', exact: true });
  if (!desktopSieve) await sieve.getByText(/Unavailable for download/).waitFor();
  else assert.equal(await sieve.getByText(/experimental|unavailable for download/i).count(), 0);
  assert.equal(await sieve.getByRole('button', { name: 'Install', exact: true }).count(), 0);
  assert.equal(await sieve.getByText('Recommended', { exact: true }).count(), desktopSieve ? 1 : 0);
  await ensureAdvancedOpen();
  assert.equal(await fp16Alternative.isVisible(), true);
  if (desktopSieve) {
    await panel.getByRole('button', { name: 'Verify installed Sieve checksum' }).click();
    await panel.getByText('Sieve QUInt8 SHA-256 verified.', { exact: true }).waitFor();
    console.log('PASS checksum control verifies bundled Sieve on a fresh install');
  }
  for (const alternative of [textAlternative, imageAlternative]) {
    await alternative.getByRole('button', { name: 'Install', exact: true }).waitFor();
    assert.equal(await alternative.getByRole('button', { name: 'Remove', exact: true }).count(), 0);
  }
  await advancedSummary.click();
  console.log('PASS collapsed Advanced models and availability-gated actions');

  if (android) {
    const capability = await panel.evaluate(async () => ({
      offscreen: typeof chrome.offscreen?.createDocument === 'function',
      wasm: (await WebAssembly.instantiate(new Uint8Array([0,97,115,109,1,0,0,0]))).instance instanceof WebAssembly.Instance,
    }));
    const status = await h.sendExtMessage('xalg:get_ai_status');
    assert.deepEqual(capability, { offscreen: false, wasm: true });
    assert.equal(status.available, false);
    console.log('PASS Android manifest in desktop Chromium: WASM compiles, offscreen API absent, inference feature gate closed');
  }
  if (!android && process.argv.includes('--bundled')) {
    const requests: string[] = [];
    h.context.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
    await h.context.setOffline(true);
    await h.setPreferences({ ragebait: { enabled: false }, filters: { hideAiGeneratedContent: true } });
    const post = { id: '98014901', canonicalId: '98014901', authorHandle: 'fixture', authorId: '990011',
      text: 'The garden had a row of bricks along the path. While I waited for the kettle to boil, I noticed the rain had finally stopped. I brought my shoes into the hall and left the muddy pair by the door.',
      language: 'en', textHash: 'bundled-offline', formats: ['text'], media: [], sources: ['for_you'] };
    const result = await h.sendExtMessage('xalg:evaluate_ai_content', { detector: 'text', posts: [post] });
    assert.ok(result.ok && result.outcomes?.length === 1, JSON.stringify(result));
    assert.ok(['no_evidence', 'ambiguous', 'likely'].includes(result.outcomes[0].outcome), JSON.stringify(result));
    const status = await h.sendExtMessage('xalg:get_ai_status');
    assert.equal(status.detectors.text.inferences > 0, true);
    assert.deepEqual(requests.filter(url => /huggingface|xethub/.test(url)), []);
    console.log('PASS fresh default ModernBERT ran offline with zero model download');
    if (desktopSieve) {
      const assets = readdirSync(path.join(root, 'assets'));
      const worker = 'assets/' + assets.find(name => /^ml\.worker-.*\.js$/.test(name));
      const photo = 'assets/' + assets.find(name => /^sieve-check-photo-.*\.jpg$/.test(name));
      const image = await panel.evaluate(({ worker, photo }) => new Promise<any>((resolve, reject) => {
        const inference = new Worker(chrome.runtime.getURL(worker), { type: 'module' });
        const timeout = setTimeout(() => { inference.terminate(); reject(new Error('Sieve worker timed out')); }, 115_000);
        inference.onerror = (e) => { clearTimeout(timeout); inference.terminate(); reject(e.message); };
        inference.onmessage = (e) => { clearTimeout(timeout); inference.terminate(); resolve(e.data); };
        inference.postMessage({ id: 'bundled-photo', type: 'detect_ai', detector: 'image', imageModel: 'sieve-q8',
          items: [{ id: 'bundled-local-photo', values: [chrome.runtime.getURL(photo)] }],
          wasmBaseUrl: chrome.runtime.getURL('ort/'), diagnostics: true });
      }), { worker, photo });
      assert.equal(image.ok, true, JSON.stringify(image));
      assert.equal(image.result.executedImageModel, 'sieve-q8', JSON.stringify(image.result));
      assert.ok(image.result.inferences > 0, JSON.stringify(image.result));
      const sie = JSON.parse(readFileSync(path.join(root, 'bundled-models/sieve-q8/bundle.json'), 'utf8'));
      const bert = JSON.parse(readFileSync(path.join(root, 'bundled-models/modernbert/bundle.json'), 'utf8'));
      const duplicates = await panel.evaluate(async (hashes) => {
        const store = await navigator.storage.getDirectory();
        const cache = await caches.open('xalg-private-weights-v1');
        return (await Promise.all(hashes.map(async (sha) =>
          Boolean(await store.getFileHandle(sha).catch(() => null)) ||
          Boolean(await cache.match(new URL('/private-models/' + sha, location.href).href))))).filter(Boolean).length;
      }, [sie.sha, ...Object.values(bert.files).map((file: any) => file.sha)]);
      assert.equal(duplicates, 0);
      assert.deepEqual(requests.filter(url => /huggingface|xethub/.test(url)), []);
      console.log('PASS exact bundled Sieve ran real WASM inference on a packaged image offline; no duplicate weights written');
    }
    await h.setPreferences({ filters: { aiTextModel: 'legacy', aiImageModel: 'legacy' } });
    await h.cleanup(); h = await start();
    const upgraded = await h.sendExtMessage('xalg:get_popup_state');
    assert.equal(upgraded.prefs.filters.aiTextModel, 'legacy');
    assert.equal(upgraded.prefs.filters.aiImageModel, 'legacy');
    console.log('PASS persisted TMR selection survived extension reload');
  }
  const fixtures = process.env.FEEDSCULPT_MODEL_FIXTURES;
  if (!process.argv.includes('--download') && !fixtures) {
    console.log(modelOnly ? 'PASS clean installation and model manager:' : 'PASS clean installation, live system theme, manual persistence and all-tab widths:', android ? 'Android package' : 'desktop package');
  } else {
    const choice = ['modernbert', 'tmr', 'tamarillo'].filter(id =>
      !initial.models[id]?.bundled && (!process.env.TEST_MODEL || process.env.TEST_MODEL === id));
    if (fixtures) {
      await ensureAdvancedOpen();
      for (const [id, directory, model] of [
        ['modernbert', 'text-model', 'model_quantized.onnx'],
        ['tmr', 'tmr-model', 'onnx/model_quantized.onnx'],
      ] as const) {
        const label = id === 'tmr' ? 'Import TMR Q8' : 'Import ModernBERT Q8';
        if (!choice.includes(id)) continue;
        await panel.getByLabel(label).setInputFiles([model, 'tokenizer.json', 'tokenizer_config.json', 'config.json']
          .map(file => path.join(fixtures, directory, file)));
        await panel.getByRole('article', { name: label.slice(7) }).getByText(/^Installed/).waitFor({ timeout: 60_000 });
        console.log('PASS Advanced import of exact pinned files', id);
      }
    }
    if (fixtures) {
      // Keep the exact existing weights, but make the native manager acquire
      // required companion files across the real network.
      await panel.evaluate(async () => {
        const origin = await navigator.storage.getDirectory();
        await origin.removeEntry('c16f1b07f93d05be753ec0acf8cb511d895a8bdb09669f6b156df81e3f96c2eb').catch(() => {});
        await (await caches.open('transformers-cache')).delete(
          'https://huggingface.co/onnx-community/tmr-ai-text-detector-ONNX/resolve/b9aa251e5bcda7e429fcc936767d921435945b60/tokenizer_config.json',
        );
      });
    }
    for (const id of fixtures ? choice.filter(id => id !== 'tamarillo') : choice) {
      if (id === 'tmr' || id === 'tamarillo') await ensureAdvancedOpen();
      const card = panel.getByRole('article', { name: initial.models[id] && ({
        modernbert: 'ModernBERT Q8', tmr: 'TMR Q8', tamarillo: 'Tamarillo Image Tiny',
      } as Record<string, string>)[id] });
      await card.getByRole('button', { name: 'Install', exact: true }).click();
      const deadline = Date.now() + 20 * 60_000;
      let logged = 0;
      for (;;) {
        const { models, error } = await command('status');
        assert.ok(models, error);
        const state = models[id];
        if (Date.now() - logged > 5_000) { console.log(id, state); logged = Date.now(); }
        if (state.installed) { console.log('PASS pinned upstream install', id, state.stored); break; }
        assert.equal(state.error, undefined, state.error);
        assert.ok(Date.now() < deadline, 'Native install timed out: ' + id);
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    await h.cleanup();
    h = await start();
    assert.ok((await h.sendExtMessage('xalg:model_manager', { action: 'status' })).models);
    await h.context.setOffline(true);
    const sample = 'The garden had a row of bricks along the path. While I waited for the kettle to boil, I noticed the rain had finally stopped. I brought my shoes into the hall and left the muddy pair by the door.';
    const post = { id: '98012300', canonicalId: '98012300', authorHandle: 'fixture', authorId: '990011',
      text: sample, language: 'en', textHash: 'offline', formats: ['text'], media: [], sources: ['for_you'] };
    for (const id of choice.filter(id => id !== 'tamarillo')) {
      await h.setPreferences({
        ragebait: { enabled: false }, filters: { hideAiGeneratedContent: true, aiTextModel: id === 'tmr' ? 'legacy' : 'modernbert-q8' },
      });
      const result = await h.sendExtMessage('xalg:evaluate_ai_content', {
        detector: 'text', posts: [{ ...post, id: id === 'tmr' ? '98012301' : post.id }],
      });
      assert.ok(result.ok && result.outcomes?.length === 1, JSON.stringify(result));
      assert.ok(['no_evidence', 'ambiguous', 'likely'].includes(result.outcomes[0].outcome), JSON.stringify(result));
      const status = await h.sendExtMessage('xalg:get_ai_status');
      assert.equal(status.detectors.text.inferences > 0, true);
      console.log('PASS offline inference after browser restart', id);
    }
  }
} catch (error) {
  console.error(error);
  throw error;
} finally {
  await h?.cleanup();
  rmSync(userDataDir, { recursive: true, force: true });
}
