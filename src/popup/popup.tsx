import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  COUNTRIES,
  MACRO_REGIONS,
  getEffectiveCountrySets,
  normalizeCountryCode,
  normalizeRegionId,
} from '../geo/countries';
import {
  buildAboutAccountUrl,
  buildPostUrl,
  formatBlockedLocationSummary,
  formatBlockedStageLabel,
  formatBlockedTimestamp,
} from '../geo/blocked-log-utils';
import type { AlgorithmPreset, AnalyticsSummary, FilteredPostRecord, ModelChoice, UserPreferences } from '../types/domain';
import { POTION_MODEL } from '../ml/potion-relevance';
import { hasStoredWeight, installWeight, MODERN_TEXT_FILES, POTION_FILES, removeWeight, SIEVE_FP16, SIEVE_Q8, verifyStoredWeight } from '../ml/model-store';
import { describeAiTiming, selectedAiImageModel, selectedAiTextModel, type AiBatchTiming, type AiImageModel, type SieveBackendStatus } from '../ml/ai-content';
import { sieveFallbackText } from '../ml/sieve/capabilities';
import { ORGANIC_PROMOTIONS, promotionEnabled, setNativeAds } from '../filters/promotion';
import { formatCountryCheckStatus, type LookupStatus, type TimelineStatus } from './feed-status';
import './popup.css';

type SectionId = 'feed' | 'countries' | 'filters' | 'blocked' | 'ranking' | 'advanced';
type ReviewItem = FilteredPostRecord & { feedback?: 'allow' | 'confirm' | 'less' };
type AiStatus = { available: boolean; detectors: Partial<Record<'text' | 'image', { state: string; lastTiming?: AiBatchTiming; sieveBackend?: SieveBackendStatus; model?: AiImageModel }>> };

const SECTIONS: Array<{ id: SectionId; label: string }> = [
  { id: 'feed', label: 'Feed' },
  { id: 'countries', label: 'Countries' },
  { id: 'filters', label: 'Filters' },
  { id: 'blocked', label: 'Blocked' },
  { id: 'ranking', label: 'Ranking' },
  { id: 'advanced', label: 'More' },
];

const QUICK_COUNTRIES = ['IN', 'PK', 'BD', 'LK', 'NP', 'US', 'GB', 'CA', 'AU'];
const MODELS: ModelChoice[] = [
  POTION_MODEL,
  'local-semantic-v1',
  'SmartComponents/bge-micro-v2',
  'Xenova/all-MiniLM-L6-v2',
  'Xenova/paraphrase-multilingual-MiniLM-L12-v2',
  'Xenova/multilingual-e5-small',
];

function sendBg<T = any>(type: string, payload?: unknown): Promise<T> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, payload }, (res) => resolve((res ?? { ok: false }) as T));
  });
}

function SieveStatusLine({ selected, status }: { selected: AiImageModel; status: AiStatus | null }) {
  const image = status?.detectors.image;
  const backend = image?.model === selected ? image?.sieveBackend : undefined;
  const reason = backend && sieveFallbackText(backend.reason);
  const label = status?.available === false ? 'Neural image checks are unavailable on this browser.' :
    backend?.backend === 'webgpu-fp16' ? 'Last backend: WebGPU FP16' :
      backend ? 'Last backend: CPU WASM QUInt8' : 'Backend reported after the first eligible check.';
  return <p class="xa-row-desc" role="status">{label}{reason ? ' · ' + reason : ''}</p>;
}

function Switch({ label, checked, onClick }: { label: string; checked: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      class={`xa-switch ${checked ? 'is-on' : ''}`}
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={onClick}
    >
      <span class="xa-switch-knob" />
    </button>
  );
}

function Slider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label class="xa-slider">
      <span class="xa-slider-head">
        <span>{label}</span>
        <span class="xa-num">{value}</span>
      </span>
      <input
        type="range"
        min="0"
        max="100"
        value={value}
        onInput={(e) => onChange(Number((e.target as HTMLInputElement).value))}
      />
    </label>
  );
}

function Check({
  label,
  checked,
  onClick,
}: {
  label: string;
  checked: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" class={`xa-check ${checked ? 'is-on' : ''}`} onClick={onClick}>
      <span class="xa-check-box">{checked ? '✓' : ''}</span>
      <span>{label}</span>
    </button>
  );
}

function PopupApp() {
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [presets, setPresets] = useState<AlgorithmPreset[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [poolCount, setPoolCount] = useState(0);
  const [section, setSection] = useState<SectionId>('feed');
  const [countryQuery, setCountryQuery] = useState('');
  const [handleInput, setHandleInput] = useState('');
  const [status, setStatus] = useState('');
  const [recentBlocks, setRecentBlocks] = useState<{ items: FilteredPostRecord[]; totalCount: number } | null>(null);
  const [recentBlocksLoading, setRecentBlocksLoading] = useState(false);
  const [recentBlocksError, setRecentBlocksError] = useState(false);
  const [blockedQuery, setBlockedQuery] = useState('');
  const [showCountryBlocked, setShowCountryBlocked] = useState(false);
  const [blockedPosts, setBlockedPosts] = useState<FilteredPostRecord[]>([]);
  const [blockedTotal, setBlockedTotal] = useState(0);
  const [blockedLoading, setBlockedLoading] = useState(false);
  const [contentReview, setContentReview] = useState<ReviewItem[] | null>(null);
  const [sieveStatus, setSieveStatus] = useState<'checking' | 'missing' | 'verified' | 'error'>('checking');
  const [sieveFp16Ready, setSieveFp16Ready] = useState(false);
  const [sieveBusy, setSieveBusy] = useState(false);
  const [potionReady, setPotionReady] = useState(false);
  const [potionBusy, setPotionBusy] = useState(false);
  const [modernReady, setModernReady] = useState(false);
  const [modernBusy, setModernBusy] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);
  const [tabFeed, setTabFeed] = useState<{ tabId: number; status: TimelineStatus } | null>(null);
  const [lookupStatus, setLookupStatus] = useState<LookupStatus | null>(null);

  const loadContentReview = async () => {
    const res = await sendBg<{ ok: boolean; items?: ReviewItem[] }>('xalg:get_content_review');
    if (res.ok) setContentReview(res.items ?? []);
    else setStatus('Could not read recent filter decisions');
  };

  const saveContentFeedback = async (row: ReviewItem, action: string) => {
    const result = await sendBg('xalg:set_content_feedback', { id: row.postId, detector: row.detector, action });
    setStatus(result.ok ? 'Feedback saved' : result.error || 'Could not save feedback');
    if (result.ok) await loadContentReview();
  };

  const loadRecentBlocks = async () => {
    setRecentBlocksLoading(true);
    setRecentBlocksError(false);
    try {
      const result = await sendBg<{ ok: boolean; items: FilteredPostRecord[]; totalCount: number }>(
        'xalg:get_blocked_posts', { limit: 60, query: blockedQuery },
      );
      if (result.ok) setRecentBlocks(result);
      else setRecentBlocksError(true);
    } catch {
      setRecentBlocksError(true);
    } finally {
      setRecentBlocksLoading(false);
    }
  };

  useEffect(() => {
    if (section === 'blocked') void loadRecentBlocks();
  }, [section]);

  const loadCountryBlockedPosts = async () => {
    setBlockedLoading(true);
    const res = await sendBg<any>('xalg:get_country_blocked_posts', { limit: 60 });
    setBlockedLoading(false);
    if (res?.ok) {
      setBlockedPosts(res.items || []);
      setBlockedTotal(res.totalCount || 0);
    }
  };

  const clearCountryBlockedPosts = async () => {
    const res = await sendBg<any>('xalg:clear_country_blocked_posts');
    if (res?.ok) {
      setBlockedPosts([]);
      setBlockedTotal(0);
      setStatus(`Cleared ${res.removed || 0} blocked post records`);
    }
  };

  const refreshAnalytics = async (collect = false) => {
    if (collect) {
      setStatus('Refreshing configured sources…');
      const sources = await sendBg<any>('xalg:refresh_sources');
      setStatus(sources?.ok ? 'Sources refreshed' : sources?.error || 'Ranking local posts');
    }
    const result = await sendBg<any>('xalg:get_ranked_feed', { limit: 0 });
    if (result?.ok) {
      setAnalytics(result.analytics);
      setPoolCount(result.totalPool);
    }
  };

  useEffect(() => {
    void sendBg<any>('xalg:get_popup_state').then((res) => {
      if (!res?.ok) return;
      setPrefs(res.prefs);
      setPresets(res.presets || []);
      setPoolCount(res.poolCount || 0);
      if (res.analytics) setAnalytics(res.analytics);
      const theme =
        res.prefs.themeOverride === 'auto'
          ? window.matchMedia('(prefers-color-scheme: light)').matches
            ? 'light'
            : 'dark'
          : res.prefs.themeOverride;
      document.documentElement.setAttribute('data-xa-theme', theme);
    });
  }, []);

  useEffect(() => {
    if (section !== 'advanced') return;
    if (!analytics) void refreshAnalytics();
    let active = true;
    void hasStoredWeight(SIEVE_FP16).then((installed) => {
      if (active) setSieveFp16Ready(installed);
    }).catch(() => { if (active) setSieveFp16Ready(false); });
    setSieveStatus('checking');
    void verifyStoredWeight(SIEVE_Q8).then((installed) => {
      if (active) setSieveStatus(installed ? 'verified' : 'missing');
    }).catch(() => {
      if (active) setSieveStatus('error');
    });
    void Promise.all(Object.values(MODERN_TEXT_FILES).map(hasStoredWeight)).then((installed) => {
      if (active) setModernReady(installed.every(Boolean));
    }).catch(() => { if (active) setModernReady(false); });
    void Promise.all(Object.values(POTION_FILES).map(hasStoredWeight)).then((installed) => {
      if (active) setPotionReady(installed.every(Boolean));
    }).catch(() => { if (active) setPotionReady(false); });
    return () => { active = false; };
  }, [section]);

  useEffect(() => {
    if ((section !== 'filters' && section !== 'advanced') || !prefs?.filters.hideAiGeneratedContent) return;
    let active = true;
    const refresh = () => void sendBg<AiStatus & { ok: boolean }>('xalg:get_ai_status').then((res) => {
      if (active && res.ok) setAiStatus(res);
    });
    refresh();
    const timer = window.setInterval(refresh, 2000);
    return () => { active = false; clearInterval(timer); };
  }, [section, prefs?.filters.hideAiGeneratedContent]);

  useEffect(() => {
    if (section !== 'feed' && section !== 'countries') return;
    let active = true;
    let busy = false;
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        let status: TimelineStatus | null = null;
        if (tab?.id !== undefined && /^https:\/\/(?:x|twitter)\.com\//i.test(tab.url ?? '')) {
          status = await chrome.tabs.sendMessage(tab.id, { type: 'xalg:get_timeline_status' })
            .catch(() => null) as TimelineStatus | null;
        }
        if (!active) return;
        setTabFeed(status?.ok && tab?.id !== undefined ? { tabId: tab.id, status } : null);
        if (status?.ok) setLookupStatus(status);
        else {
          const fallback = await sendBg<LookupStatus & { ok: boolean }>('xalg:get_sw_diagnostics');
          if (active && fallback.ok) setLookupStatus(fallback);
        }
      } finally {
        busy = false;
      }
    };
    const check = () => void refresh().catch(() => {});
    check();
    const timer = window.setInterval(check, 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [section]);

  const commit = async (next: UserPreferences, note = '') => {
    setPrefs(next);
    setStatus(note);
    const res = await sendBg<any>('xalg:update_preferences', next);
    if (!res?.ok) setStatus(res?.error || 'Could not save settings');
    return Boolean(res?.ok);
  };

  const updateSieveWeight = async (file?: File) => {
    if (!prefs) return;
    setSieveBusy(true);
    try {
      if (file) {
        await installWeight(SIEVE_Q8, file);
        setSieveStatus('checking');
        const installed = await verifyStoredWeight(SIEVE_Q8).catch(() => false);
        setSieveStatus(installed ? 'verified' : 'error');
        setStatus(installed ? 'Verified Sieve model imported' : 'Could not verify Sieve in extension storage');
      } else {
        if (selectedAiImageModel(prefs.filters) !== 'legacy' &&
            !await commit({ ...prefs, filters: { ...prefs.filters, aiImageModel: 'legacy' } })) return;
        await removeWeight(SIEVE_Q8);
        setSieveStatus('missing');
        setStatus('Sieve model removed');
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not update the Sieve model');
    } finally {
      setSieveBusy(false);
    }
  };

  const updateSieveFp16 = async (file?: File) => {
    if (!prefs) return;
    setSieveBusy(true);
    try {
      if (file) {
        await installWeight(SIEVE_FP16, file);
        setSieveFp16Ready(true);
        setStatus('Verified Sieve FP16 model imported');
      } else {
        if (selectedAiImageModel(prefs.filters) === 'sieve-auto' &&
            !await commit({ ...prefs, filters: { ...prefs.filters, aiImageModel: sieveStatus === 'verified' ? 'sieve-q8' : 'legacy' } })) return;
        await removeWeight(SIEVE_FP16);
        setSieveFp16Ready(false);
        setStatus('Sieve FP16 model removed');
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not update Sieve FP16');
    } finally {
      setSieveBusy(false);
    }
  };

  const updateModernText = async (files?: File[]) => {
    if (!prefs) return;
    setModernBusy(true);
    try {
      if (files) {
        const assets = Object.entries(MODERN_TEXT_FILES).map(([name, asset]) => ({
          asset, file: files.find((file) => file.name === name),
        }));
        if (assets.some(({ file }) => !file)) throw new Error('Select all three pinned ModernBERT files');
        // Verify and store one at a time to bound peak memory on small devices.
        for (const { asset, file } of assets) await installWeight(asset, file!);
        setModernReady(true);
        setStatus('ModernBERT model and tokenizer imported');
      } else {
        if (selectedAiTextModel(prefs.filters) === 'modernbert-q8' &&
            !await commit({ ...prefs, filters: { ...prefs.filters, aiTextModel: 'legacy' } })) return;
        for (const asset of Object.values(MODERN_TEXT_FILES)) await removeWeight(asset);
        setModernReady(false);
        setStatus('ModernBERT files removed');
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not update ModernBERT');
    } finally {
      setModernBusy(false);
    }
  };

  const updatePotion = async (files?: File[]) => {
    if (!prefs) return;
    setPotionBusy(true);
    try {
      if (files) {
        const model = files.find((file) => file.name === 'model.onnx');
        const tokenizer = files.find((file) => file.name === 'tokenizer.json');
        if (!model || !tokenizer) throw new Error('Select both pinned Potion files');
        await installWeight(POTION_FILES['tokenizer.json'], tokenizer);
        await installWeight(POTION_FILES['model.onnx'], model);
        setPotionReady(true);
        setStatus('Verified Potion model and tokenizer imported');
      } else {
        if (prefs.engine.modelChoice === POTION_MODEL &&
            !await commit({ ...prefs, engine: { ...prefs.engine, modelChoice: 'local-semantic-v1' } })) return;
        await Promise.all(Object.values(POTION_FILES).map(removeWeight));
        setPotionReady(false);
        setStatus('Potion files removed');
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not update Potion');
    } finally {
      setPotionBusy(false);
    }
  };

  const setRagebaitSensitivity = (value: number) => {
    if (!prefs) return;
    const categories = structuredClone(prefs.ragebait.categories);
    for (const category of Object.values(categories)) category.sensitivity = value;
    void commit({ ...prefs, ragebait: { ...prefs.ragebait, globalSensitivity: value, categories } });
  };

  if (!prefs) return <div class="xa-popup">Loading…</div>;

  const blockedRegions = (prefs.country.blockedRegions || []).map((r) => normalizeRegionId(r) || r);
  const countrySets = getEffectiveCountrySets(prefs.country);
  const directExcluded = countrySets.directExcludedCodes;
  const effectiveExcluded = countrySets.effectiveExcludedCodes;
  const blockedHandles = new Set((prefs.filters.blockedHandles || []).map((h) => h.toLowerCase()));

  const toggleRegion = (id: string) => {
    const normId = normalizeRegionId(id) || id;
    const isBlocked = blockedRegions.includes(normId);
    const next = isBlocked
      ? blockedRegions.filter((r) => r !== normId)
      : [...blockedRegions, normId];
    // Preserve individual excludedCodes & preferences independently of region toggles
    void commit(
      { ...prefs, country: { ...prefs.country, blockedRegions: next } },
      `${MACRO_REGIONS.find((r) => r.id === normId)?.label || normId} ${next.includes(normId) ? 'blocked' : 'unblocked'}`
    );
  };

  const toggleCountry = (code: string) => {
    const normCode = normalizeCountryCode(code) || code.toUpperCase();
    const currentlyDirect = (prefs.country.excludedCodes || []).some(
      (c) => normalizeCountryCode(c) === normCode,
    );
    const next = currentlyDirect
      ? prefs.country.excludedCodes.filter((c) => normalizeCountryCode(c) !== normCode)
      : [...prefs.country.excludedCodes, normCode];
    const nextPrefs = { ...(prefs.country.preferences || {}) };
    if (currentlyDirect && nextPrefs[normCode] === 0) {
      delete nextPrefs[normCode];
    }
    void commit(
      { ...prefs, country: { ...prefs.country, excludedCodes: next, preferences: nextPrefs } },
      `${normCode} ${next.includes(normCode) ? 'blocked' : 'unblocked'}`
    );
  };

  const toggleHandle = (handle: string) => {
    const clean = handle.trim().replace(/^@/, '').toLowerCase();
    if (!clean) return;
    const next = blockedHandles.has(clean)
      ? prefs.filters.blockedHandles.filter((h) => h.toLowerCase() !== clean)
      : [...prefs.filters.blockedHandles, clean];
    setHandleInput('');
    void commit({ ...prefs, filters: { ...prefs.filters, blockedHandles: next } }, `@${clean} updated`);
  };

  const applyPreset = async (presetId: string) => {
    const res = await sendBg<any>('xalg:apply_preset', { presetId });
    if (res?.ok && res.prefs) {
      setPrefs(res.prefs);
      if (res.analytics) setAnalytics(res.analytics);
      setStatus(`Preset: ${res.prefs.activePresetId}`);
    }
  };

  const countryList = countryQuery.trim()
    ? COUNTRIES.filter((c) => `${c.name} ${c.code}`.toLowerCase().includes(countryQuery.trim().toLowerCase())).slice(0, 30)
    : QUICK_COUNTRIES.map((code) => COUNTRIES.find((c) => c.code === code)).filter(Boolean);

  return (
    <div class="xa-popup">
      <div class="xa-popup-head">
        <div class="xa-popup-brand">
          <span class="xa-popup-logo">X</span>
          <div>
            <div class="xa-popup-title">X Algorithm</div>
            <div class="xa-popup-sub">Your feed. Your rules.</div>
          </div>
        </div>
        <span class="xa-pool">{poolCount} pooled</span>
      </div>

      <div class="xa-tabs">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            class={section === s.id ? 'is-active' : ''}
            onClick={() => setSection(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div class="xa-popup-body">
        {section === 'feed' ? (
          <div class="xa-section">
            <div class="xa-row xa-row-primary">
              <div>
                <div class="xa-row-title">Filter my feed</div>
                <div class="xa-row-desc">Hide posts you don't want in For You / Following</div>
              </div>
              <Switch
                label="Filter my feed"
                checked={prefs.filterEnabled}
                onClick={() => void commit({ ...prefs, filterEnabled: !prefs.filterEnabled })}
              />
            </div>
            <div class="xa-row">
              <div>
                <div class="xa-row-title">Freeze timeline</div>
                <div class="xa-row-desc">Hold detected automatic Home updates. Scrolling and manual refresh still work.</div>
              </div>
              <Switch
                label="Freeze timeline"
                checked={prefs.freezeTimeline}
                onClick={() =>
                  void commit(
                    { ...prefs, freezeTimeline: !prefs.freezeTimeline },
                    prefs.freezeTimeline ? 'Timeline unfrozen' : 'Timeline frozen'
                  )
                }
              />
            </div>
            <button
              type="button"
              class="xa-action"
              disabled={!prefs.freezeTimeline || !tabFeed?.status.canRestorePosition}
              onClick={() => {
                if (!tabFeed) return;
                void chrome.tabs.sendMessage(tabFeed.tabId, { type: 'xalg:restore_timeline' }).then((result) =>
                  setStatus(result?.ok ? 'Returned to your previous feed position' : result?.error || 'Previous position unavailable'),
                  () => setStatus('Previous position unavailable'));
              }}
            >
              Return to previous feed position
            </button>
            {prefs.freezeTimeline && <p class="xa-note">
              Works only while the earlier posts are still in this tab. A browser reload clears the saved position.
              {tabFeed?.status.automaticRefreshesHeld ? ` Held ${tabFeed.status.automaticRefreshesHeld} automatic updates.` : ''}
            </p>}
            {tabFeed && ((!prefs.filterEnabled && tabFeed.status.preFiltered > 0) ||
              (prefs.filterEnabled && prefs.country.filteringMode === 'strict' && tabFeed.status.strict.readyCount > 0)) && (
              <button type="button" class="xa-action" onClick={() => void chrome.tabs.reload(tabFeed.tabId)
                .catch(() => setStatus('Could not reload the X tab'))}>
                {!prefs.filterEnabled ? 'Reload feed to restore pre-filtered posts' : 'Refresh feed to show verified posts'}
              </button>
            )}
            <p class="xa-note">Country checks: {formatCountryCheckStatus(prefs, lookupStatus, tabFeed?.status.strict)}</p>
            <p class="xa-note">Current feed in this X tab · resets when you reload or switch feeds</p>
            <div class="xa-stats" aria-label="Current X feed statistics">
              <div><b>{tabFeed?.status.onFeed ? tabFeed.status.analyzed : '-'}</b><span>Analyzed</span></div>
              <div><b>{tabFeed?.status.onFeed ? tabFeed.status.kept : '-'}</b><span>Kept</span></div>
              <div><b>{tabFeed?.status.onFeed ? tabFeed.status.hidden : '-'}</b><span>Hidden</span></div>
            </div>
            {!tabFeed?.status.onFeed && <p class="xa-note">Open an X feed to see these counts. Blocked posts shows historical records.</p>}
            {prefs.engine.diagnosticsEnabled && tabFeed?.status.onFeed && <details>
              <summary class="xa-subhead">Timeline stability diagnostics</summary>
              <button type="button" class="xa-action" disabled={tabFeed.status.trace?.active}
                onClick={() => void chrome.tabs.sendMessage(tabFeed.tabId, { type: 'xalg:start_timeline_trace' })
                  .then((result) => setStatus(result?.ok ? 'Recording for 40 seconds. Return to X now.' : 'Could not start timeline trace'))
                  .catch(() => setStatus('Could not start timeline trace'))}>
                Record 40-second trace
              </button>
              {tabFeed.status.trace && <p class="xa-note">
                {tabFeed.status.trace.active ? 'Recording' : 'Recorded'} {Math.round(tabFeed.status.trace.ms / 1000)}s ·
                {' '}frames {tabFeed.status.trace.frames} · slow {tabFeed.status.trace.slowFrames} ·
                {' '}inserted {tabFeed.status.trace.inserted} · removed {tabFeed.status.trace.removed} ·
                {' '}recycled {tabFeed.status.trace.recycled} · visibility changes {tabFeed.status.trace.visibilityChanges} ·
                {' '}same-post reversals {tabFeed.status.trace.reversals} · scroll reversals {tabFeed.status.trace.scrollReversals} ·
                {' '}layout shifts {tabFeed.status.trace.layoutShifts} · stationary shifts {tabFeed.status.trace.stationaryLayoutShifts} ·
                {' '}mutation batches {tabFeed.status.trace.mutationBatches} · snapshots {tabFeed.status.trace.snapshots} ·
                {' '}restores {tabFeed.status.trace.restores} · automatic updates held {tabFeed.status.trace.automaticUpdatesHeld}
              </p>}
              {tabFeed.status.trace && <p class="xa-note">
                Home requests: pagination {tabFeed.status.trace.paginationRequests} · manual {tabFeed.status.trace.manualRequests} · unclassified {tabFeed.status.trace.unclassifiedRequests}
              </p>}
              {Object.entries(tabFeed.status.trace?.reversalPaths ?? {}).map(([path, count]) =>
                <p key={path} class="xa-note">{path}: {count}</p>
              )}
            </details>}
            <button
              type="button"
              class="xa-action"
              onClick={() => void refreshAnalytics(true)}
            >
              Re-rank now
            </button>
          </div>
        ) : null}

        {section === 'countries' ? (
          <div class="xa-section xa-countries">
            <div class="xa-subhead">Block regions</div>
            <div class="xa-grid">
              {MACRO_REGIONS.map((region) => (
                <Check
                  key={region.id}
                  label={region.label}
                  checked={blockedRegions.includes(region.id)}
                  onClick={() => toggleRegion(region.id)}
                />
              ))}
            </div>
            <div class="xa-subhead">Block countries</div>
            <input
              class="xa-search"
              placeholder="Search country or ISO code"
              value={countryQuery}
              onInput={(e) => setCountryQuery((e.target as HTMLInputElement).value)}
            />
            <div class="xa-grid">
              {countryList.map(
                (country) =>
                  country && (
                    <Check
                      key={country.code}
                      label={`${country.code} · ${country.name}${
                        !directExcluded.has(country.code) && countrySets.blockedRegions.has(country.region)
                          ? ' (region)'
                          : ''
                      }`}
                      checked={effectiveExcluded.has(country.code)}
                      onClick={() => toggleCountry(country.code)}
                    />
                  )
              )}
            </div>
            <label class="xa-select-row">
              Unknown locations
              <select
                value={prefs.country.unknownPolicy}
                onChange={(e) =>
                  void commit(
                    {
                      ...prefs,
                      country: {
                        ...prefs.country,
                        unknownPolicy: (e.target as HTMLSelectElement).value as UserPreferences['country']['unknownPolicy'],
                      },
                    },
                    'Unknown-location policy updated'
                  )
                }
              >
                <option value="neutral">Leave them alone</option>
                <option value="slight_demote">Slight demote</option>
                <option value="slight_boost">Slight boost</option>
                <option value="hide">Hide</option>
              </select>
            </label>
            <label class="xa-select-row">
              Country filtering mode
              <select
                value={prefs.country.filteringMode ?? 'smooth'}
                onChange={(e) =>
                  void commit(
                    {
                      ...prefs,
                      country: {
                        ...prefs.country,
                        filteringMode: (e.target as HTMLSelectElement).value as 'smooth' | 'strict',
                      },
                    },
                    'Country mode updated'
                  )
                }
              >
                <option value="smooth">Smooth (fast, background verify)</option>
                <option value="strict">Strict (withhold unverified)</option>
              </select>
            </label>
            <Check label="Require a confirmed location for country blocks" checked={prefs.country.requireConfirmedLocation} onClick={() => void commit({ ...prefs, country: { ...prefs.country, requireConfirmedLocation: !prefs.country.requireConfirmedLocation } })} />
            <Check label="Look up X Account Based In" checked={prefs.country.lookupPlatformMetadata} onClick={() => void commit({ ...prefs, country: { ...prefs.country, lookupPlatformMetadata: !prefs.country.lookupPlatformMetadata } })} />
            <p class="xa-note">Smooth hides blocked countries pre-render while verifying unknowns in the background; Strict withholds unverified accounts until confirmed.</p>

            <button
              type="button"
              class="xa-action xa-action-disclosure"
              aria-expanded={showCountryBlocked}
              onClick={() => {
                const next = !showCountryBlocked;
                setShowCountryBlocked(next);
                if (next) void loadCountryBlockedPosts();
              }}
            >
              <span>Blocked posts by country or region filtering</span>
              <span>{showCountryBlocked ? `▾${blockedTotal ? ` (${blockedTotal})` : ''}` : '▸'}</span>
            </button>

            {showCountryBlocked ? (
              <div class="xa-blocked-panel">
                <div class="xa-blocked-toolbar">
                  <button
                    type="button"
                    class="xa-chip"
                    onClick={() => void loadCountryBlockedPosts()}
                    disabled={blockedLoading}
                  >
                    {blockedLoading ? 'Loading…' : 'Refresh'}
                  </button>
                  <button
                    type="button"
                    class="xa-chip"
                    onClick={() => void clearCountryBlockedPosts()}
                    disabled={blockedLoading || blockedTotal === 0}
                  >
                    Clear log
                  </button>
                  <button
                    type="button"
                    class="xa-chip xa-chip-accent"
                    onClick={() =>
                      void chrome.tabs.create({
                        url: chrome.runtime.getURL('dashboard.html#blocked-country'),
                      })
                    }
                  >
                    Open full viewer ↗
                  </button>
                </div>
                <p class="xa-note" style={{ marginTop: '6px', marginBottom: '6px' }}>
                  Inspect the detected location, provenance source, and rule match for recent country/region blocks ({blockedTotal} total logged).
                </p>
                {blockedLoading && !blockedPosts.length ? (
                  <p class="xa-note">Loading blocked posts…</p>
                ) : blockedPosts.length === 0 ? (
                  <p class="xa-note">No country or region blocked posts recorded yet. Scroll your X timeline to log blocks here.</p>
                ) : (
                  <div class="xa-blocked-list">
                    {blockedPosts.map((rec) => {
                      const geo = formatBlockedLocationSummary(rec);
                      return (
                        <div key={`${rec.postId}-${rec.timestamp}`} class="xa-blocked-card">
                          <div class="xa-blocked-head">
                            <span class="xa-blocked-author">
                              Post author: @{rec.authorHandle}
                              {rec.authorName ? ` · ${rec.authorName}` : ''}
                            </span>
                            <span class="xa-blocked-time">{formatBlockedTimestamp(rec.timestamp)}</span>
                          </div>
                          <div class="xa-blocked-badges">
                            <span class="xa-blocked-pill">{formatBlockedStageLabel(rec.blockedStage)}</span>
                            <span class="xa-blocked-pill is-geo">{rec.locationFromCurrentCache ? 'Matched account current cache: ' : 'Matched account at block: '}{geo.locationText}</span>
                          </div>
                          <div class="xa-blocked-evidence">
                            Country rule matched: @{geo.matchedHandle} ({geo.matchedAccountLabel}) · {geo.provenanceText}
                          </div>
                          <div class="xa-blocked-reason">{rec.reasons[0] || 'Country/region filter match'}</div>
                          <div class="xa-blocked-snippet">
                            {rec.textSnippet || `Post ID ${rec.postId} (stripped before snippet capture in older entry)`}
                          </div>
                          <div class="xa-blocked-links">
                            <a href={buildPostUrl(rec.authorHandle, rec.postId)} target="_blank" rel="noreferrer">
                              View post ↗
                            </a>
                            {geo.matchedHandle ? (
                              <a href={buildAboutAccountUrl(geo.matchedHandle)} target="_blank" rel="noreferrer">
                                Check @{geo.matchedHandle} on X About ↗
                              </a>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        ) : null}

        {section === 'blocked' && (
          <div class="xa-section">
            <form onSubmit={(event) => { event.preventDefault(); void loadRecentBlocks(); }}>
              <input class="xa-search" type="search" aria-label="Search blocked posts"
                placeholder="Search account, post ID or text" maxLength={100} value={blockedQuery}
                onInput={(event) => setBlockedQuery(event.currentTarget.value)} />
              <button type="submit" class="xa-chip" disabled={recentBlocksLoading}>Search</button>
            </form>
            <div class="xa-blocked-toolbar">
              <span>{recentBlocks ? `Showing ${recentBlocks.items.length} of ${recentBlocks.totalCount} logged` : 'AI and country filters'}</span>
              <button type="button" class="xa-chip" disabled={recentBlocksLoading} onClick={() => void loadRecentBlocks()}>
                {recentBlocksLoading ? 'Loading…' : 'Refresh'}
              </button>
            </div>
            {recentBlocksError && <p role="alert" class="xa-note">Could not load blocked posts.</p>}
            {recentBlocks?.items.length === 0 && !recentBlocksLoading && !recentBlocksError &&
              <p class="xa-note">No AI or country blocks match this view.</p>}
            <p class="xa-note">These entries record past filtering decisions.</p>
            <div class="xa-blocked-list">
              {recentBlocks?.items.map((post) => {
                const geo = post.category === 'country' ? formatBlockedLocationSummary(post) : null;
                const current = post.currentLocation;
                const ai = post.aiEvidence;
                const locationStatus = current?.status === 'excluded' ? 'Blocked by current location rules' :
                  current?.status === 'withheld' ? 'Awaiting verification' : 'Not blocked by current location rules';
                return (
                  <article key={`${post.postId}-${post.category}-${post.timestamp}`} class="xa-blocked-card">
                    <div class="xa-blocked-head">
                      <strong class="xa-blocked-author">{geo ? 'Post author: ' : ''}@{post.authorHandle}</strong>
                      <time class="xa-blocked-time">{formatBlockedTimestamp(post.timestamp)}</time>
                    </div>
                    <div class="xa-blocked-badges">
                      <span class={`xa-blocked-pill${geo ? ' is-geo' : ''}`}>{geo ? 'Country / region' : 'AI'}</span>

                      {ai && <span class="xa-blocked-pill">{ai.detector}</span>}
                    </div>
                    <div class="xa-blocked-reason">{post.reasons.join(' · ')}</div>
                    {geo && <div class="xa-blocked-snippet">
                      <strong>Country rule matched: @{geo.matchedHandle}</strong> ({geo.matchedAccountLabel})
                      <br />Matched account location at block: {post.locationFromCurrentCache ? 'Not recorded' : geo.locationText + ' · ' + geo.provenanceText}
                    </div>}
                    {!current && geo && post.locationFromCurrentCache && <div class="xa-blocked-snippet">
                      Matched account current cache · {geo.locationText}
                    </div>}
                    {current && <div class="xa-blocked-snippet">
                      Matched account current location · {current.label ?? 'Unknown'} · {locationStatus}
                      {current.accurate === false ? ' · X marked the location as inaccurate' : ''}
                      {current.reason ? ' · ' + current.reason : ''}
                    </div>}
                    {ai && <details class="xa-blocked-snippet">
                      <summary>Score {ai.score.toFixed(4)} · threshold {ai.threshold.toFixed(2)} · {
                        ai.source === 'worker' ? 'inference' : ai.source === 'service-cache' ? 'background cache' : 'worker cache'
                      }</summary>
                      <div>Model revision {ai.revision}</div>
                      <div>{ai.rawLogits ? 'Raw logits ' + ai.rawLogits.map((logit) => logit.toFixed(4)).join(', ') : 'Raw logits unavailable'}</div>
                      <div style={{ overflowWrap: 'anywhere' }}>{ai.kind === 'text' ? 'Evaluated text preview · ' : 'Evaluated image · '}{ai.input}</div>
                      <div style={{ overflowWrap: 'anywhere' }}>Input SHA-256 {ai.inputKey.split(':').at(-1)}</div>
                    </details>}
                    {!geo && !ai && post.reasons.some((reason) => reason.startsWith('Likely AI-generated')) &&
                      <div class="xa-blocked-snippet">Model and score were unavailable for this event.</div>}
                    {post.textSnippet && <div class="xa-blocked-snippet">{post.textSnippet}</div>}
                    <div class="xa-blocked-links">
                      <a href={buildPostUrl(post.authorHandle, post.postId)} target="_blank" rel="noreferrer">View on X ↗</a>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {section === 'filters' ? (
          <div class="xa-section">
            <div class="xa-row">
              <div>
                <div class="xa-row-title">Block ragebaits</div>
                <div class="xa-row-desc">Choose what happens to detected ragebait.</div>
              </div>
              <Switch
                label="Block ragebaits"
                checked={prefs.ragebait.enabled}
                onClick={() =>
                  void commit({ ...prefs, ragebait: { ...prefs.ragebait, enabled: !prefs.ragebait.enabled } })
                }
              />
            </div>
            <label class="xa-select-row">
              <span>Ragebait restriction</span>
              <select value={prefs.ragebait.restrictionMode ?? ''} onChange={(event) => {
                const value = event.currentTarget.value;
                if (value === 'mild' || value === 'full') {
                  void commit({ ...prefs, ragebait: { ...prefs.ragebait, restrictionMode: value } });
                }
              }}>
                <option value="" disabled hidden>Saved category actions</option>
                <option value="mild">Mild restriction</option>
                <option value="full">Full restriction</option>
              </select>
            </label>
            <p class="xa-note">Mild collapses posts with a reveal option. Full hides them.</p>
            <Slider
              label="Ragebait sensitivity"
              value={prefs.ragebait.globalSensitivity}
              onChange={setRagebaitSensitivity}
            />
            <div class="xa-inline">
              {([['Conservative', 35], ['Balanced', 55], ['Aggressive', 80]] as const).map(([label, value]) => (
                <button type="button" class="xa-chip" key={label} aria-pressed={prefs.ragebait.globalSensitivity === value}
                  onClick={() => setRagebaitSensitivity(value)}>{label}</button>
              ))}
            </div>
            <div class="xa-subhead">Hide automatically</div>
            <div class="xa-grid">
              <Check label="Paid ads on X" checked={prefs.filters.hideAdsPromotions} onClick={() => void commit({ ...prefs, filters: setNativeAds(prefs.filters, !prefs.filters.hideAdsPromotions) })} />
              {ORGANIC_PROMOTIONS.map(([category, label]) => (
                <Check key={category} label={label} checked={promotionEnabled(prefs.filters, category)} onClick={() => void commit({
                  ...prefs, filters: { ...prefs.filters, organicPromotions: {
                    ...prefs.filters.organicPromotions, [category]: !promotionEnabled(prefs.filters, category),
                  } },
                })} />
              ))}
              <Check label="Giveaways" checked={prefs.filters.hideGiveaways} onClick={() => void commit({ ...prefs, filters: { ...prefs.filters, hideGiveaways: !prefs.filters.hideGiveaways } })} />
              <Check label="AI-generated content" checked={prefs.filters.hideAiGeneratedContent} onClick={() => void commit({ ...prefs, filters: { ...prefs.filters, hideAiGeneratedContent: !prefs.filters.hideAiGeneratedContent } })} />
              <Check label="AI engagement spam" checked={prefs.filters.hideSuspectedAiSpam} onClick={() => void commit({ ...prefs, filters: { ...prefs.filters, hideSuspectedAiSpam: !prefs.filters.hideSuspectedAiSpam } })} />
              <Check label="Repetitive memes" checked={prefs.filters.hideRepetitiveMemes} onClick={() => void commit({ ...prefs, filters: { ...prefs.filters, hideRepetitiveMemes: !prefs.filters.hideRepetitiveMemes } })} />
              <Check label="Reposts" checked={prefs.filters.includeReposts} onClick={() => void commit({ ...prefs, filters: { ...prefs.filters, includeReposts: !prefs.filters.includeReposts } })} />
              <Check label="Replies" checked={prefs.filters.includeReplies} onClick={() => void commit({ ...prefs, filters: { ...prefs.filters, includeReplies: !prefs.filters.includeReplies } })} />
            </div>
            {prefs.filters.hideAiGeneratedContent && (
              <>
                <label class="xa-select-row">
                  <span>AI evidence</span>
                  <select value={prefs.filters.aiGeneratedEvidence ?? 'disclosed_and_likely'} onChange={(event) => {
                    const value = event.currentTarget.value as UserPreferences['filters']['aiGeneratedEvidence'];
                    void commit({ ...prefs, filters: { ...prefs.filters, aiGeneratedEvidence: value } });
                  }}>
                    <option value="disclosed_and_likely">Disclosures and strong model signals</option>
                    <option value="disclosed_only">Disclosures only</option>
                  </select>
                </label>
                {prefs.filters.aiGeneratedEvidence !== 'disclosed_only' && aiStatus?.available === false && (
                  <p class="xa-row-desc">Only disclosures are available on this browser.</p>
                )}
                {prefs.filters.aiGeneratedEvidence !== 'disclosed_only' && aiStatus?.available && (
                  <p class="xa-row-desc" role="status">
                    First use can download about 214 MB of model files.{' '}
                    {(['text', 'image'] as const).map((kind) => {
                      const state = aiStatus.detectors[kind]?.state;
                      const label = state === 'ready' ? 'active' : state === 'failed' ? 'check failed' :
                        state === 'deferred' ? 'some checks deferred' : state === 'checking' ? 'downloading or checking' : 'waiting for eligible posts';
                      return `${kind === 'text' ? 'Text' : 'Images'} ${label}.`;
                    }).join(' ')}
                  </p>
                )}
                {prefs.filters.aiGeneratedEvidence !== 'disclosed_only' && aiStatus?.available && (
                  <p class="xa-row-desc">Model checks cover eligible English text and photos. No AI flag does not mean the content is human-made.</p>
                )}
                {prefs.engine.diagnosticsEnabled && prefs.filters.aiGeneratedEvidence !== 'disclosed_only' &&
                  (['text', 'image'] as const).map((kind) => {
                    const timing = aiStatus?.detectors[kind]?.lastTiming;
                    return timing ? <p class="xa-row-desc" key={kind}>
                      Last {kind} model batch: {describeAiTiming(kind, timing)}
                    </p> : null;
                  })}
              </>
            )}
            <details onToggle={(event) => { if (event.currentTarget.open) void loadContentReview(); }}>
              <summary class="xa-subhead">Review recent filter decisions</summary>
              {contentReview?.length === 0 && <p class="xa-row-desc">No AI or ragebait decisions to review yet.</p>}
              {contentReview?.map((row) => (
                <div class="xa-card" key={row.postId}>
                  <strong>@{row.authorHandle}</strong>
                  <p class="xa-row-desc">{row.reasons.join(' · ')}</p>
                  {row.textSnippet && <p>{row.textSnippet}</p>}
                  <div class="xa-inline">
                    {row.feedback ? (
                      <button type="button" class="xa-chip" onClick={() => void saveContentFeedback(row, 'undo')}>
                        Undo {row.feedback === 'allow' ? 'restore' : row.feedback === 'confirm' ? 'confirmation' : 'show fewer'}
                      </button>
                    ) : (
                      <>
                        <button type="button" class="xa-chip" onClick={() => void saveContentFeedback(row, 'allow')}>
                          {row.detector === 'ai' ? 'Restore · AI flag was wrong' : 'Not ragebait · Restore'}
                        </button>
                        <button type="button" class="xa-chip" onClick={() => void saveContentFeedback(row, 'confirm')}>Correctly filtered</button>
                        {row.detector === 'ragebait' && (
                          <button type="button" class="xa-chip" onClick={() => void saveContentFeedback(row, 'less')}>Show fewer like this</button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
              {contentReview?.some((row) => row.feedback) && (
                <button type="button" class="xa-chip" onClick={async () => {
                  const res = await sendBg('xalg:reset_content_feedback');
                  setStatus(res.ok ? 'Content feedback reset' : 'Could not reset content feedback');
                  if (res.ok) await loadContentReview();
                }}>Reset content feedback</button>
              )}
            </details>
            <div class="xa-subhead">Blocked accounts</div>
            <div class="xa-inline">
              <input
                class="xa-search"
                placeholder="@handle"
                value={handleInput}
                onInput={(e) => setHandleInput((e.target as HTMLInputElement).value)}
              />
              <button type="button" class="xa-action xa-action-small" onClick={() => toggleHandle(handleInput)}>
                Add
              </button>
            </div>
            <div class="xa-chips">
              {prefs.filters.blockedHandles.map((h) => (
                <button key={h} type="button" class="xa-chip" onClick={() => toggleHandle(h)}>
                  @{h} ×
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {section === 'ranking' ? (
          <div class="xa-section">
            <label class="xa-select-row">
              Preset
              <select value={prefs.activePresetId} onChange={(e) => void applyPreset((e.target as HTMLSelectElement).value)}>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </label>
            <Slider label="Topic relevance" value={prefs.rankingWeights.topicRelevance} onChange={(v) => void commit({ ...prefs, activePresetId: 'custom', rankingWeights: { ...prefs.rankingWeights, topicRelevance: v } })} />
            <Slider label="Mutual priority" value={prefs.rankingWeights.mutualPriority} onChange={(v) => void commit({ ...prefs, activePresetId: 'custom', rankingWeights: { ...prefs.rankingWeights, mutualPriority: v } })} />
            <Slider label="Freshness" value={prefs.rankingWeights.freshness} onChange={(v) => void commit({ ...prefs, activePresetId: 'custom', rankingWeights: { ...prefs.rankingWeights, freshness: v } })} />
            <Slider label="Exploration" value={prefs.rankingWeights.explorationRate} onChange={(v) => void commit({ ...prefs, activePresetId: 'custom', rankingWeights: { ...prefs.rankingWeights, explorationRate: v } })} />
            <Slider label="Original content" value={prefs.rankingWeights.originalContent} onChange={(v) => void commit({ ...prefs, activePresetId: 'custom', rankingWeights: { ...prefs.rankingWeights, originalContent: v } })} />
            <div class="xa-subhead">Adaptive learning</div>
            <div class="xa-row">
              <div>
                <div class="xa-row-title">Passive learning</div>
                <div class="xa-row-desc">Learn from your own likes and replies</div>
              </div>
              <Switch label="Learning" checked={prefs.learning.enabled} onClick={() => void commit({ ...prefs, learning: { ...prefs.learning, enabled: !prefs.learning.enabled } })} />
            </div>
            <Slider label="Learning strength" value={prefs.learning.strength} onChange={(v) => void commit({ ...prefs, learning: { ...prefs.learning, strength: v } })} />
          </div>
        ) : null}

        {section === 'advanced' ? (
          <div class="xa-section">
            <label class="xa-select-row">
              Image detector
              <select value={selectedAiImageModel(prefs.filters)} disabled={sieveBusy} onChange={(event) => {
                const aiImageModel = selectedAiImageModel({ aiImageModel: event.currentTarget.value as AiImageModel });
                void commit({ ...prefs, filters: { ...prefs.filters, aiImageModel } });
              }}>
                <option value="legacy">Tamarillo (default)</option>
                <option value="sieve-q8" disabled={sieveStatus !== 'verified'}>Sieve QUInt8 (experimental)</option>
                <option value="sieve-auto" disabled={sieveStatus !== 'verified' || !sieveFp16Ready}>Sieve Auto (experimental)</option>
              </select>
            </label>
            {selectedAiImageModel(prefs.filters) !== 'legacy' && (
              <SieveStatusLine selected={selectedAiImageModel(prefs.filters)} status={aiStatus} />
            )}
            <label class="xa-select-row">
              Import Sieve QUInt8
              <input type="file" accept=".onnx" disabled={sieveBusy} onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void updateSieveWeight(file);
              }} />
            </label>
            <p class="xa-row-desc" role="status">
              {sieveStatus === 'verified' ? 'Sieve installed · SHA-256 verified · 23,820,955 bytes' :
                sieveStatus === 'missing' ? 'Sieve model not installed' :
                sieveStatus === 'error' ? 'Stored Sieve model could not be verified. Import the pinned model again.' :
                'Checking Sieve in extension storage…'}
            </p>
            {(sieveStatus === 'verified' || sieveStatus === 'error') && (
              <button type="button" class="xa-action" disabled={sieveBusy} onClick={() => void updateSieveWeight()}>
                Remove Sieve model
              </button>
            )}
            <label class="xa-select-row">
              Import Sieve FP16
              <input type="file" accept=".onnx" disabled={sieveBusy} onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) void updateSieveFp16(file);
              }} />
            </label>
            <p class="xa-row-desc">{sieveFp16Ready ? 'FP16 file installed' : 'Import the pinned w5810_best_fp16.onnx to enable Sieve Auto.'}</p>
            {sieveFp16Ready && (
              <button type="button" class="xa-action" disabled={sieveBusy} onClick={() => void updateSieveFp16()}>
                Remove Sieve FP16
              </button>
            )}
            <label class="xa-select-row">
              Text detector
              <select value={selectedAiTextModel(prefs.filters)} disabled={modernBusy} onChange={(event) => {
                const aiTextModel = event.currentTarget.value === 'modernbert-q8' ? 'modernbert-q8' : 'legacy';
                void commit({ ...prefs, filters: { ...prefs.filters, aiTextModel } });
              }}>
                <option value="legacy">TMR (default)</option>
                <option value="modernbert-q8" disabled={!modernReady}>ModernBERT Q8 (experimental)</option>
              </select>
            </label>
            <label class="xa-select-row">
              Import ModernBERT
              <input type="file" multiple accept=".onnx,.json" disabled={modernBusy} onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                if (files.length) void updateModernText(files);
              }} />
            </label>
            <p class="xa-row-desc" role="status">
              {modernReady ? 'ModernBERT files installed' : 'Select model_quantized.onnx, tokenizer.json and tokenizer_config.json together.'}
            </p>
            {modernReady && (
              <button type="button" class="xa-action" disabled={modernBusy} onClick={() => void updateModernText()}>
                Remove ModernBERT files
              </button>
            )}
            <label class="xa-select-row">
              Performance
              <select
                value={prefs.engine.performanceMode}
                onChange={(e) =>
                  void commit({
                    ...prefs,
                    engine: {
                      ...prefs.engine,
                      performanceMode: (e.target as HTMLSelectElement).value as UserPreferences['engine']['performanceMode'],
                    },
                  })
                }
              >
                <option value="lightweight">Lightweight (offline, zero download)</option>
                <option value="balanced">Balanced</option>
                <option value="maximum">Maximum intelligence</option>
              </select>
            </label>
            <label class="xa-select-row">
              Embedding model
              <select
                value={prefs.engine.modelChoice}
                onChange={(e) =>
                  void commit({
                    ...prefs,
                    engine: { ...prefs.engine, modelChoice: (e.target as HTMLSelectElement).value as ModelChoice },
                  })
                }
              >
                {MODELS.map((m) => (
                  <option key={m} value={m} disabled={m === POTION_MODEL && !potionReady}>
                    {m === POTION_MODEL ? 'Potion Base 8M (experimental ranking)' : m}
                  </option>
                ))}
              </select>
            </label>
            <label class="xa-select-row">
              Import Potion files
              <input type="file" multiple accept=".onnx,.json" disabled={potionBusy} onChange={(event) => {
                const input = event.currentTarget;
                if (input.files?.length) void updatePotion(Array.from(input.files));
                input.value = '';
              }} />
            </label>
            <p class="xa-muted">
              {potionReady ? 'Potion files installed. Select Balanced or Maximum to use semantic ranking.'
                : 'Select the pinned model.onnx and tokenizer.json files together.'}
            </p>
            {potionReady && (
              <button type="button" class="xa-action" disabled={potionBusy} onClick={() => void updatePotion()}>
                Remove Potion files
              </button>
            )}
            <div class="xa-grid">
              <Check label="Prefer WebGPU" checked={prefs.engine.preferWebGPU} onClick={() => void commit({ ...prefs, engine: { ...prefs.engine, preferWebGPU: !prefs.engine.preferWebGPU } })} />
              <Check label="Search custom interests" checked={prefs.engine.enableActiveInterestSearch} onClick={() => void commit({ ...prefs, engine: { ...prefs.engine, enableActiveInterestSearch: !prefs.engine.enableActiveInterestSearch } })} />
              <Check label="Developer diagnostics" checked={Boolean(prefs.engine.diagnosticsEnabled)} onClick={() => void commit({ ...prefs, engine: { ...prefs.engine, diagnosticsEnabled: !prefs.engine.diagnosticsEnabled } })} />
            </div>
            <Slider label="Retention days" value={prefs.engine.maxPoolAgeDays} onChange={(v) => void commit({ ...prefs, engine: { ...prefs.engine, maxPoolAgeDays: v } })} />
            <button type="button" class="xa-action" onClick={() => void sendBg('xalg:prune_now').then((r: any) => setStatus(`Pruned ${r?.removed ?? 0} old posts`))}>
              Prune old posts now
            </button>
            <button type="button" class="xa-action" onClick={() => void sendBg<any>('xalg:ml_benchmark').then((r: any) => setStatus(r?.ok ? `Benchmark: ${r.result?.perPostMs ?? '?'} ms/post` : 'Benchmark failed'))}>
              Run local model benchmark
            </button>
            {analytics ? (
              <div class="xa-table-wrap">
                <div class="xa-subhead">Before vs. after</div>
                <table class="xa-table">
                  <tr><th>Metric</th><th>Raw X</th><th>Yours</th></tr>
                  <tr><td>Mutual share</td><td>{Math.round(analytics.beforeAfterComparison.rawPool.mutualShare * 100)}%</td><td>{Math.round(analytics.beforeAfterComparison.personalizedFeed.mutualShare * 100)}%</td></tr>
                  <tr><td>Ragebait share</td><td>{Math.round(analytics.beforeAfterComparison.rawPool.ragebaitShare * 100)}%</td><td>{Math.round(analytics.beforeAfterComparison.personalizedFeed.ragebaitShare * 100)}%</td></tr>
                  <tr><td>Original posts</td><td>{Math.round(analytics.beforeAfterComparison.rawPool.originalShare * 100)}%</td><td>{Math.round(analytics.beforeAfterComparison.personalizedFeed.originalShare * 100)}%</td></tr>
                </table>
              </div>
            ) : null}
            <button type="button" class="xa-link" onClick={() => window.open(chrome.runtime.getURL('dashboard.html'), '_blank')}>
              Full analytics dashboard ↗
            </button>
          </div>
        ) : null}
      </div>

      {status ? <div class="xa-status">{status}</div> : null}
    </div>
  );
}

render(<PopupApp />, document.getElementById('app')!);
