import { useEffect, useState } from 'preact/hooks';
import type { UserPreferences } from '../types/domain';
import { selectedAiImageModel, selectedAiTextModel } from '../ml/ai-content';
import { MODEL_CATALOG, type InstallableModel, type ModelId } from '../ml/model-catalog';
import { importModel, type ModelCommand, type ModelReply, type ModelSnapshot } from '../ml/model-manager';
import { verifyInstalledWeight, SIEVE_Q8 } from '../ml/model-store';

const catalog: Record<ModelId, InstallableModel> = MODEL_CATALOG;
const ids = Object.keys(catalog) as ModelId[];
const mb = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

async function message(command: ModelCommand): Promise<ModelReply> {
  try { return (await chrome.runtime.sendMessage({ type: 'xalg:model_manager', payload: command })) ?? { ok: false }; }
  catch { return { ok: false, error: 'Model manager is not available. Reopen the popup to retry.' }; }
}

export function ModelPanel({ prefs, commit, advanced }: {
  prefs: UserPreferences;
  commit(next: UserPreferences, note?: string): Promise<boolean>;
  advanced?: import('preact').ComponentChildren;
}) {
  const [models, setModels] = useState<ModelSnapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [diagnostic, setDiagnostic] = useState('');
  useEffect(() => {
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const result = await message({ action: 'status' });
        if (active && result.ok) setModels(result.models);
        if (active && !result.ok) setError((last) => last || result.error || 'Could not read model storage.');
      } finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 850);
    return () => { active = false; window.clearInterval(timer); };
  }, []);

  const command = async (action: ModelCommand['action'], id: ModelId) => {
    setError('');
    setBusy(true);
    try {
      const result = await message({ action, id });
      if (!result.ok) throw new Error(result.error || 'Could not update the model.');
      const next = await message({ action: 'status' });
      if (next.ok) setModels(next.models);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not update the model.');
    } finally { setBusy(false); }
  };

  const text = selectedAiTextModel(prefs.filters);
  const image = selectedAiImageModel(prefs.filters);
  const current: Record<ModelId, boolean> = {
    modernbert: text === 'modernbert-q8', tmr: text === 'legacy',
    tamarillo: image === 'legacy', sieve: image === 'sieve-q8',
    'sieve-fp16': image === 'sieve-auto',
  };
  const running = Object.values(models ?? {}).some((state) => state?.download);
  const alternativeDownloading = (['tmr', 'tamarillo', 'sieve-fp16'] as const).find((id) => models?.[id]?.download);
  const selectedTextLabel = text === 'modernbert-q8' ? catalog.modernbert.label : catalog.tmr.label;
  const selectedImageLabel = image === 'legacy' ? catalog.tamarillo.label : image === 'sieve-auto' ? 'Sieve Auto' : catalog.sieve.label;
  const row = (id: ModelId) => {
    const item = catalog[id];
    const state = models?.[id];
    const download = state?.download;
    const available = !item.unavailable;
    const selected = current[id];
    // Recommend Sieve only when it is bundled or has a pinned download.
    const recommended = id === 'modernbert' || (id === 'sieve' && (available || state?.bundled));
    const choose = () => {
      const filters = { ...prefs.filters };
      if (id === 'tmr' || id === 'modernbert') filters.aiTextModel = id === 'tmr' ? 'legacy' : 'modernbert-q8';
      else filters.aiImageModel = id === 'tamarillo' ? 'legacy' : id === 'sieve' ? 'sieve-q8' : 'sieve-auto';
      void commit({ ...prefs, filters });
    };
    return <article class="xa-model-card" key={id} aria-label={item.label}>
      <div class="xa-model-heading">
        <strong>{item.label}</strong>
        {selected && <span class="xa-model-selected">Selected</span>}
        {recommended && <span class="xa-model-selected">Recommended</span>}
      </div>
      {id === 'modernbert' && <p class="xa-row-desc">Faster with fewer false positives in our tests. TMR remains available in Advanced models.</p>}
      {id === 'sieve-fp16' && <p class="xa-row-desc">Optional GPU acceleration on compatible devices. Requires Sieve QUInt8.</p>}
      <p class="xa-row-desc">
        {download ? (download.cancelling ? 'Cancelling…' : `Downloading or verifying · ${mb(download.received)} / ${mb(download.total)}`)
          : !state ? 'Checking storage…'
          : state.bundled ? 'Included with FeedSculpt · ready offline'
          : state.installed ? `Installed · ${mb(state.stored)} on this device`
          : available ? `Not installed · ${mb(state.remaining)} download`
          : `Unavailable for download · ${mb(state.total)}`}
      </p>
      {!state?.installed && !available && <p class="xa-row-desc">{item.unavailable}</p>}
      {state?.error && !download && <p class="xa-row-desc xa-model-error" role="status">{state.error}</p>}
      {download && <progress aria-label={`${item.label} download`} value={download.received} max={download.total} />}
      <div class="xa-model-actions">
        {download ? <button class="xa-action xa-action-small" type="button" disabled={download.cancelling} onClick={() => void command('cancel', id)}>Cancel</button>
          : state && !state.installed && available ?
            <button class="xa-action xa-action-small" type="button" disabled={busy || running} onClick={() => void command('start', id)}>
              {state.error ? 'Retry' : 'Install'}
            </button> : null}
        {state?.installed && !selected &&
          <button class="xa-action xa-action-small" type="button" onClick={choose} disabled={busy || (id === 'sieve-fp16' && !models?.sieve?.installed)}>Use model</button>}
        {!download && state?.installed && !state.bundled && <button class="xa-action xa-action-small" type="button" disabled={busy || running}
          onClick={() => void command('remove', id)}>Remove</button>}
      </div>
    </article>;
  };
  return <section aria-label="AI models" class="xa-model-panel">
    <h2 class="xa-subhead">AI models</h2>
    <p class="xa-note">Optional models download only when you choose Install. Inference stays on this device.</p>
    {models && Object.values(models).some((state) => state?.download) && <p class="xa-note">You can close this popup while your model downloads.</p>}
    {models && <p class="xa-note">Detector files on this device: {mb(Object.values(models).reduce((n, state) => n + (state?.stored ?? 0), 0))}.</p>}
    <p class="xa-note">Selected: <strong>{selectedTextLabel}</strong> for text · <strong>{selectedImageLabel}</strong> for images.</p>
    {models && (['modernbert', 'tmr', 'tamarillo', 'sieve'] as ModelId[]).some((id) =>
      (current[id] || (id === 'sieve' && image === 'sieve-auto')) && !models[id]?.installed) &&
      <p class="xa-note">If a selected detector is missing, its neural checks pause. Other filters and disclosure checks keep working. Install it or switch to an installed model.</p>}
    {error && <p role="alert" class="xa-note xa-model-error">{error}</p>}
    <h3 class="xa-subhead">Text detectors</h3>
    {row('modernbert')}
    <h3 class="xa-subhead">Image detectors</h3>
    {row('sieve')}
    {alternativeDownloading && <p class="xa-note">{catalog[alternativeDownloading].label} download in progress. Open Advanced models to manage it.</p>}
    <details class="xa-model-advanced">
      <summary class="xa-subhead">Advanced models</summary>
      {row('tmr')}{row('tamarillo')}{row('sieve-fp16')}
      <h3 class="xa-subhead">Manual import and diagnostics</h3>
      {ids.filter((id) => !models?.[id]?.bundled).map((id) => <label class="xa-select-row xa-model-file" key={id}>
        Import {catalog[id].label}
        <input type="file" multiple={catalog[id].files.length > 1} accept=".onnx,.json" disabled={busy || running}
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = '';
            if (!files.length) return;
            setBusy(true);
            setError('');
            void importModel(id, files).catch((failure) => setError(failure instanceof Error ? failure.message : 'Import failed'))
              .finally(() => setBusy(false));
          }} />
      </label>)}
      <p class="xa-note"><a class="xa-link" href="https://github.com/Phineas1500/sieve-ai-image-detector/releases/tag/v0.14.0" target="_blank" rel="noreferrer">Sieve FP16 upstream release</a></p>
      <button class="xa-action" type="button" disabled={busy || running} onClick={() => {
        setBusy(true);
        void verifyInstalledWeight(SIEVE_Q8).then((verified) => setDiagnostic(verified ? 'Sieve QUInt8 SHA-256 verified.' : 'Sieve QUInt8 is not installed.'),
          () => setDiagnostic('Sieve QUInt8 failed verification. Import the pinned file again.')).finally(() => setBusy(false));
      }}>Verify installed Sieve checksum</button>
      {diagnostic && <p class="xa-row-desc" role="status">{diagnostic}</p>}
      {advanced}
    </details>
  </section>;
}
