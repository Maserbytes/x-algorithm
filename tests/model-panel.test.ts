// @vitest-environment jsdom
import { h, render } from 'preact';
import { afterEach, expect, it, vi } from 'vitest';
import type { UserPreferences } from '../src/types/domain';
import { ModelPanel } from '../src/popup/model-panel';
import { MODEL_CATALOG } from '../src/ml/model-catalog';
import type { ModelId } from '../src/ml/model-catalog';
import type { ModelSnapshot } from '../src/ml/model-manager';

const modelState = (id: ModelId, stored = 0, installed = false) => {
  const total = MODEL_CATALOG[id].files.reduce((n, f) => n + f.size, 0);
  return { installed, stored: installed ? total : stored, total, remaining: installed ? 0 : total - stored };
};

afterEach(() => {
  render(null, document.body);
  vi.unstubAllGlobals();
});

it('surfaces selected detectors without opening Advanced, and gates Install and Remove', async () => {
  const models: ModelSnapshot = {
    modernbert: modelState('modernbert', 1401), tmr: modelState('tmr', 0, true),
    tamarillo: modelState('tamarillo'), sieve: modelState('sieve', 0, true),
    'sieve-fp16': modelState('sieve-fp16'),
  };
  const sendMessage = vi.fn(async () => ({ ok: true, models: structuredClone(models) }));
  vi.stubGlobal('chrome', { runtime: { sendMessage } });
  const prefs = { filters: { aiTextModel: 'legacy', aiImageModel: 'sieve-q8' } } as UserPreferences;
  const commit = vi.fn(async () => true);
  render(h(ModelPanel, { prefs, commit }), document.body);

  const card = (name: string) => document.querySelector(`article[aria-label="${name}"]`);
  const actions = (name: string) => [...(card(name)?.querySelectorAll('button') ?? [])].map(el => el.textContent?.trim());
  await vi.waitFor(() => expect(actions('TMR Q8')).toEqual(['Remove']));
  const advanced = document.querySelector<HTMLDetailsElement>('details.xa-model-advanced')!;
  expect(advanced?.open).toBe(false);
  expect(advanced?.querySelector('[aria-label="TMR Q8"]')).toBe(card('TMR Q8'));
  expect(advanced?.querySelector('[aria-label="Tamarillo Image Tiny"]')).toBe(card('Tamarillo Image Tiny'));
  expect(card('ModernBERT Q8')?.textContent).toContain('Recommended');
  expect(document.body.textContent).toContain('Selected: TMR Q8 for text · Sieve QUInt8 for images.');
  expect(card('Sieve QUInt8')?.textContent).not.toContain('Recommended');
  expect(actions('Sieve QUInt8')).toEqual(['Remove']);
  expect(actions('Sieve Auto upgrade (FP16)')).toEqual([]);
  expect(actions('ModernBERT Q8')).toEqual(['Install']); // Existing partial bytes are not an installed model.
  expect(actions('Tamarillo Image Tiny')).toEqual(['Install']);
  expect(commit).not.toHaveBeenCalled();
  expect(sendMessage.mock.calls.length).toBeGreaterThan(0);

  models['sieve-fp16'] = modelState('sieve-fp16', 0, true);
  await vi.waitFor(() => expect(actions('Sieve Auto upgrade (FP16)')).toEqual(['Use model','Remove']), { timeout: 3000 });
  card('Sieve Auto upgrade (FP16)')!.querySelector('button')!.click();
  expect(commit).toHaveBeenCalledWith({ filters: { aiTextModel: 'legacy', aiImageModel: 'sieve-auto' } });
});
