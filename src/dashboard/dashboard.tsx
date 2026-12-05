import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  BarChart3,
  Brain,
  Copy,
  Cpu,
  Download,
  Filter,
  Globe,
  Layers,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-preact';
import type {
  AlgorithmPreset,
  AnalyticsSummary,
  EmergingTopicCluster,
  FilteredPostRecord,
  LearnedInterestItem,
  ModelChoice,
  PerformanceMode,
  RagebaitAction,
  RankedPost,
  UserPreferences,
} from '../types/domain';
import {
  buildAboutAccountUrl,
  buildPostUrl,
  formatBlockedLocationSummary,
  formatBlockedStageLabel,
  formatBlockedTimestamp,
} from '../geo/blocked-log-utils';
import { BUILTIN_TOPICS } from '../ml/topics-taxonomy';
import { setNativeAds } from '../filters/promotion';
import { RAGEBAIT_CATEGORIES } from '../presets/defaults';
import { BipolarSlider } from '../ui/components/BipolarSlider';
import { CountryPicker } from '../ui/components/CountryPicker';
import './dashboard.css';

type SectionId =
  | 'analytics'
  | 'topics'
  | 'ranking'
  | 'countries'
  | 'ragebait'
  | 'filters'
  | 'presets'
  | 'learning'
  | 'engine';

function sendBg<T = any>(type: string, payload?: unknown): Promise<T> {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type, payload }, (res) => {
      resolve((res ?? { ok: false }) as T);
    });
  });
}

function DashboardApp() {
  const [section, setSection] = useState<SectionId>('analytics');
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [presets, setPresets] = useState<AlgorithmPreset[]>([]);
  const [clusters, setClusters] = useState<EmergingTopicCluster[]>([]);
  const [learned, setLearned] = useState<LearnedInterestItem[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [preview, setPreview] = useState<RankedPost[]>([]);
  const [poolCount, setPoolCount] = useState(0);
  const [knownGeoCount, setKnownGeoCount] = useState(0);
  const [topicQuery, setTopicQuery] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  // Custom interest draft
  const [ciName, setCiName] = useState('');
  const [ciDesc, setCiDesc] = useState('');
  const [ciStrict, setCiStrict] = useState(false);

  // Account override draft
  const [ovrHandle, setOvrHandle] = useState('');
  const [ovrMode, setOvrMode] = useState<'prioritize' | 'demote' | 'whitelist_bypass' | 'block'>('prioritize');

  // Selected accounts draft
  const [selAccInput, setSelAccInput] = useState('');

  // Preset sharing
  const [presetName, setPresetName] = useState('');
  const [presetDesc, setPresetDesc] = useState('');
  const [shareCode, setShareCode] = useState('');
  const [importInput, setImportInput] = useState('');

  // Benchmarks
  const [benchResult, setBenchResult] = useState<any>(null);
  const [benchBusy, setBenchBusy] = useState(false);
  const [capabilities, setCapabilities] = useState<any>(null);

  // Country/region blocked posts audit log
  const [showCountryBlocked, setShowCountryBlocked] = useState(
    typeof window !== 'undefined' && window.location.hash === '#blocked-country'
  );
  const [countryBlockedPosts, setCountryBlockedPosts] = useState<FilteredPostRecord[]>([]);
  const [countryBlockedTotal, setCountryBlockedTotal] = useState(0);
  const [countryBlockedLoading, setCountryBlockedLoading] = useState(false);
  const [countryBlockedQuery, setCountryBlockedQuery] = useState('');
  const [countryBlockedStage, setCountryBlockedStage] = useState<'all' | 'unrecorded' | NonNullable<FilteredPostRecord['blockedStage']>>('all');

  const loadCountryBlockedPosts = async () => {
    setCountryBlockedLoading(true);
    const res = await sendBg<any>('xalg:get_country_blocked_posts', { limit: 300 });
    setCountryBlockedLoading(false);
    if (res?.ok) {
      setCountryBlockedPosts(res.items || []);
      setCountryBlockedTotal(res.totalCount || 0);
    }
  };

  const clearCountryBlockedPosts = async () => {
    const res = await sendBg<any>('xalg:clear_country_blocked_posts');
    if (res?.ok) {
      setCountryBlockedPosts([]);
      setCountryBlockedTotal(0);
      flashStatus(`Cleared ${res.removed || 0} country-blocked records`);
    }
  };

  const flashStatus = (msg: string) => {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg((cur) => (cur === msg ? '' : cur)), 3200);
  };

  const applyTheme = (themeOverride: UserPreferences['themeOverride']) => {
    let resolved: 'dark' | 'dim' | 'light' = 'dark';
    if (themeOverride === 'auto') {
      resolved = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    } else {
      resolved = themeOverride;
    }
    document.documentElement.setAttribute('data-xa-theme', resolved);
  };

  const refreshState = async () => {
    const res = await sendBg<any>('xalg:get_state');
    if (res?.ok) {
      setPrefs(res.prefs);
      setPresets(res.presets || []);
      setClusters(res.clusters || []);
      setLearned(res.learnedInterests || []);
      setAnalytics(res.analytics || null);
      setPreview(res.previewItems || []);
      setPoolCount(res.poolCount || 0);
      setKnownGeoCount(res.knownGeoCount || 0);
      applyTheme(res.prefs.themeOverride);
    }
    const cap = await sendBg<any>('xalg:ml_capabilities');
    if (cap?.ok) {
      setCapabilities(cap.result);
    } else {
      setCapabilities({
        webgpu: typeof (navigator as any).gpu !== 'undefined',
        wasmSimd: typeof WebAssembly === 'object',
        hardwareConcurrency: navigator.hardwareConcurrency || 2,
        activeBackend: 'local-js',
        loadedModel: prefs?.engine?.modelChoice || 'local-semantic-v1',
      });
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hash === '#blocked-country') {
      setSection('countries');
      setShowCountryBlocked(true);
    }
    void refreshState();
  }, []);

  useEffect(() => {
    if (section === 'countries' && showCountryBlocked) {
      void loadCountryBlockedPosts();
    }
  }, [section, showCountryBlocked]);

  const previewTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(previewTimer.current), []);

  const commitPrefs = async (next: UserPreferences) => {
    setPrefs(next);
    applyTheme(next.themeOverride);
    const res = await sendBg<any>('xalg:update_preferences', next);
    if (res?.ok) {
      window.clearTimeout(previewTimer.current);
      previewTimer.current = window.setTimeout(async () => {
        const preview = await sendBg<any>('xalg:get_ranked_feed', { limit: 8 });
        if (preview?.ok) {
          setAnalytics(preview.analytics);
          setPreview(preview.items);
        }
      }, 350);
    }
  };

  const filteredTopics = useMemo(() => {
    const q = topicQuery.trim().toLowerCase();
    return BUILTIN_TOPICS.filter(
      (t) =>
        !q ||
        t.label.toLowerCase().includes(q) ||
        t.keywords.some((k) => k.includes(q))
    );
  }, [topicQuery]);

  if (!prefs) {
    return (
      <div style={{ padding: '40px', textAlign: 'center', color: 'var(--xa-text-secondary)' }}>
        Loading FeedSculpt workspace...
      </div>
    );
  }

  const navItems: Array<{ id: SectionId; label: string; icon: any }> = [
    { id: 'analytics', label: 'Analytics & Feed Diff', icon: BarChart3 },
    { id: 'topics', label: 'Topics & Interests', icon: Sparkles },
    { id: 'ranking', label: 'Ranking & Weights', icon: SlidersHorizontal },
    { id: 'countries', label: 'Countries & Regions', icon: Globe },
    { id: 'ragebait', label: 'Ragebait Shield', icon: ShieldAlert },
    { id: 'filters', label: 'Content Filters', icon: Filter },
    { id: 'presets', label: 'Presets & Sharing', icon: Layers },
    { id: 'learning', label: 'Adaptive Learning', icon: Brain },
    { id: 'engine', label: 'Local Intelligence', icon: Cpu },
  ];

  return (
    <div class="xa-dash-shell">
      <aside class="xa-dash-sidebar">
        <div class="xa-brand-lockup">
          <img class="xa-brand-mark" src={chrome.runtime.getURL('icons/icon128.png')} alt="" />
          <div>
            <div style={{ fontWeight: 800, fontSize: '15px' }}>FeedSculpt</div>
            <div class="xa-field-desc">Your feed. Your rules.</div>
          </div>
        </div>

        <nav class="xa-nav-list" aria-label="Dashboard Sections">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                class="xa-nav-btn"
                data-active={String(section === item.id)}
                onClick={() => setSection(item.id)}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div class="xa-panel-box" style={{ marginTop: 'auto' }}>
          <div class="xa-field-title" style={{ fontSize: '12px', marginBottom: '6px' }}>
            Appearance
          </div>
          <select
            class="xa-select"
            style={{ width: '100%' }}
            value={prefs.themeOverride}
            onChange={(e) =>
              void commitPrefs({
                ...prefs,
                themeOverride: (e.target as HTMLSelectElement).value as UserPreferences['themeOverride'],
              })
            }
          >
            <option value="auto">Auto (System)</option>
            <option value="dark">Lights Out (Black)</option>
            <option value="dim">Dim (Slate)</option>
            <option value="light">Light (Paper)</option>
          </select>
        </div>
      </aside>

      <main class="xa-dash-main">
        <header class="xa-dash-header">
          <div>
            <h1 class="xa-dash-title">{navItems.find((n) => n.id === section)?.label}</h1>
            <p class="xa-dash-subtitle xa-tabular">
              Active preset: <strong>{presets.find((p) => p.id === prefs.activePresetId)?.name || 'Custom'}</strong> ·{' '}
              {poolCount} collected posts · {knownGeoCount} known-location accounts
              {statusMsg ? ` · ${statusMsg}` : ''}
            </p>
          </div>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            <button type="button" class="xa-btn" onClick={() => void refreshState()}>
              <RefreshCw size={14} /> Refresh Data
            </button>
          </div>
        </header>

        {/* SECTION: ANALYTICS */}
        {section === 'analytics' && analytics ? (
          <div>
            <div class="xa-kpi-strip">
              <div class="xa-kpi-box">
                <div class="xa-kpi-label">Posts Analyzed</div>
                <div class="xa-kpi-val">{analytics.totalAnalyzed}</div>
              </div>
              <div class="xa-kpi-box">
                <div class="xa-kpi-label">Recommended</div>
                <div class="xa-kpi-val" style={{ color: 'var(--xa-accent)' }}>{analytics.totalRecommended}</div>
              </div>
              <div class="xa-kpi-box">
                <div class="xa-kpi-label">Filtered Out</div>
                <div class="xa-kpi-val" style={{ color: 'var(--xa-warn)' }}>{analytics.totalFiltered}</div>
              </div>
              <div class="xa-kpi-box">
                <div class="xa-kpi-label">Detected Ragebait</div>
                <div class="xa-kpi-val" style={{ color: 'var(--xa-danger)' }}>{analytics.ragebaitSummary.detectedCount}</div>
              </div>
              <div class="xa-kpi-box">
                <div class="xa-kpi-label">Discovery Rate</div>
                <div class="xa-kpi-val">{analytics.discoveryRate}%</div>
              </div>
              <div class="xa-kpi-box">
                <div class="xa-kpi-label">Unknown Geo Accounts</div>
                <div class="xa-kpi-val">{analytics.unknownGeoCount}</div>
              </div>
            </div>

            {/* Before vs After Composition */}
            <div class="xa-card" style={{ marginBottom: '16px' }}>
              <h2 class="xa-card-title">Before vs. After Feed Composition</h2>
              <p class="xa-card-desc">
                Real comparison between your raw collected X candidate pool and the final ranked Your Algorithm output.
              </p>
              <table class="xa-diff-table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Raw X Pool ({analytics.beforeAfterComparison.rawPool.total})</th>
                    <th>Your Algorithm ({analytics.beforeAfterComparison.personalizedFeed.total})</th>
                    <th>Net Shift</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    {
                      label: 'Mutual Connections Share',
                      before: analytics.beforeAfterComparison.rawPool.mutualShare,
                      after: analytics.beforeAfterComparison.personalizedFeed.mutualShare,
                    },
                    {
                      label: 'Original Posts / Threads',
                      before: analytics.beforeAfterComparison.rawPool.originalShare,
                      after: analytics.beforeAfterComparison.personalizedFeed.originalShare,
                    },
                    {
                      label: 'Detected Ragebait Share',
                      before: analytics.beforeAfterComparison.rawPool.ragebaitShare,
                      after: analytics.beforeAfterComparison.personalizedFeed.ragebaitShare,
                    },
                    {
                      label: 'Known-Location Accounts',
                      before: analytics.beforeAfterComparison.rawPool.knownGeoShare,
                      after: analytics.beforeAfterComparison.personalizedFeed.knownGeoShare,
                    },
                  ].map((row) => {
                    const diff = Number((row.after - row.before).toFixed(1));
                    return (
                      <tr key={row.label}>
                        <td><strong>{row.label}</strong></td>
                        <td>{row.before}%</td>
                        <td>{row.after}%</td>
                        <td style={{ color: diff > 0 ? 'var(--xa-positive)' : diff < 0 ? 'var(--xa-warn)' : 'var(--xa-text-secondary)' }}>
                          {diff > 0 ? `+${diff}%` : `${diff}%`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div class="xa-grid-2">
              {/* Topic Distribution */}
              <div class="xa-card">
                <h2 class="xa-card-title">Topic Distribution</h2>
                <p class="xa-card-desc">Top semantic topics in your personalized recommendations.</p>
                {analytics.topicDistribution.length === 0 ? (
                  <div class="xa-field-desc">Browse X or use Re-rank now in the extension popup.</div>
                ) : (
                  analytics.topicDistribution.map((t) => (
                    <div key={t.topicId} class="xa-bar-row">
                      <div class="xa-row-between" style={{ fontSize: '13px' }}>
                        <span>{t.label}</span>
                        <span class="xa-tabular">{t.count} ({t.share}%)</span>
                      </div>
                      <div class="xa-bar-track">
                        <div class="xa-bar-fill" style={{ width: `${Math.min(100, t.share)}%` }} />
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Filtering Reasons */}
              <div class="xa-card">
                <h2 class="xa-card-title">Filtering Reasons</h2>
                <p class="xa-card-desc">Explicit rules, exclusions, and shields applied to candidates.</p>
                {analytics.filteringReasons.length === 0 ? (
                  <div class="xa-field-desc">No posts filtered under current rules.</div>
                ) : (
                  analytics.filteringReasons.map((r) => (
                    <div key={r.reason} class="xa-bar-row">
                      <div class="xa-row-between" style={{ fontSize: '13px' }}>
                        <span>{r.reason}</span>
                        <span class="xa-tabular">{r.count}</span>
                      </div>
                      <div class="xa-bar-track">
                        <div
                          class="xa-bar-fill"
                          style={{
                            width: `${Math.min(100, (r.count / Math.max(1, analytics.totalFiltered)) * 100)}%`,
                            background: 'var(--xa-warn)',
                          }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Geographic Distribution (Known Locations Only) */}
              <div class="xa-card">
                <h2 class="xa-card-title">Geographic Distribution (Known Locations)</h2>
                <p class="xa-card-desc">
                  Accounts with verified platform or parsed bio locations ({analytics.unknownGeoCount} unknown omitted).
                </p>
                {analytics.geographicDistribution.length === 0 ? (
                  <div class="xa-field-desc">No known-location accounts recorded yet.</div>
                ) : (
                  analytics.geographicDistribution.map((g) => (
                    <div key={g.code} class="xa-bar-row">
                      <div class="xa-row-between" style={{ fontSize: '13px' }}>
                        <span>{g.label}</span>
                        <span class="xa-tabular">
                          {g.count} ({g.share}%) · {g.provenanceCounts.platform_inferred} platform /{' '}
                          {g.provenanceCounts.profile_self_reported} bio
                        </span>
                      </div>
                      <div class="xa-bar-track">
                        <div
                          class="xa-bar-fill"
                          style={{ width: `${Math.min(100, g.share)}%`, background: 'var(--xa-positive)' }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Relationship, Formats & Top Accounts */}
              <div class="xa-card">
                <h2 class="xa-card-title">Relationship & Format Mix</h2>
                <p class="xa-card-desc">Mutual vs following vs discovery breakdown and top recommended accounts.</p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                  <span class="xa-code-pill">Mutuals: {analytics.mutualDistribution.mutuals}</span>
                  <span class="xa-code-pill">Following: {analytics.mutualDistribution.followingOnly}</span>
                  <span class="xa-code-pill">Unfamiliar: {analytics.mutualDistribution.unfamiliar}</span>
                  <span class="xa-code-pill">Unknown: {analytics.mutualDistribution.unknown}</span>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '14px' }}>
                  {analytics.formatDistribution.map((f) => (
                    <span key={f.format} class="xa-code-pill">
                      {f.format}: {f.count} ({f.share}%)
                    </span>
                  ))}
                </div>
                <div class="xa-field-title" style={{ fontSize: '13px', marginBottom: '6px' }}>
                  Most Recommended Accounts
                </div>
                {analytics.topRecommendedAccounts.slice(0, 6).map((a) => (
                  <div key={a.handle} class="xa-row-between" style={{ fontSize: '13px', padding: '4px 0' }}>
                    <span>
                      @{a.handle} {a.isMutual ? '· Mutual' : ''}
                    </span>
                    <span class="xa-tabular">
                      {a.count} posts · avg {a.avgScore}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {/* SECTION: TOPICS & CUSTOM INTERESTS */}
        {section === 'topics' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div class="xa-card">
              <h2 class="xa-card-title">Custom Natural-Language Interests</h2>
              <p class="xa-card-desc">
                Describe any interest in plain language. The semantic engine matches conceptually related posts, slang, and terminology even when exact keywords are absent.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr auto', gap: '8px', marginBottom: '10px' }}>
                <input
                  type="text"
                  class="xa-input"
                  placeholder="Interest label (e.g., Open-Source AI Models)"
                  value={ciName}
                  onInput={(e) => setCiName((e.target as HTMLInputElement).value)}
                />
                <input
                  type="text"
                  class="xa-input"
                  placeholder="Semantic description (e.g., open weights LLMs, GGUF, quantization, local inference, vLLM, benchmarks)"
                  value={ciDesc}
                  onInput={(e) => setCiDesc((e.target as HTMLInputElement).value)}
                />
                <button
                  type="button"
                  class="xa-btn xa-btn-primary"
                  onClick={() => {
                    const name = ciName.trim();
                    if (!name) return;
                    const next: UserPreferences = {
                      ...prefs,
                      activePresetId: 'custom',
                      customInterests: [
                        ...prefs.customInterests,
                        {
                          id: `ci_${Date.now().toString(36)}`,
                          name,
                          description: ciDesc.trim() || name,
                          preference: ciStrict ? 0 : 90,
                          strictExclude: ciStrict,
                          createdAt: Date.now(),
                        },
                      ],
                    };
                    setCiName('');
                    setCiDesc('');
                    void commitPrefs(next);
                    flashStatus('Added semantic interest');
                  }}
                >
                  <Plus size={14} /> Add Interest
                </button>
              </div>
              <label class="xa-check-row" style={{ marginBottom: '14px' }}>
                <input
                  type="checkbox"
                  checked={ciStrict}
                  onChange={(e) => setCiStrict((e.target as HTMLInputElement).checked)}
                />
                <span>Create as strict exclusion (0 = suppress completely)</span>
              </label>

              {prefs.customInterests.map((ci) => (
                <div key={ci.id} class="xa-panel-subbox" style={{ marginBottom: '10px' }}>
                  <BipolarSlider
                    label={ci.name}
                    description={ci.description}
                    value={ci.preference}
                    onChange={(v) =>
                      void commitPrefs({
                        ...prefs,
                        activePresetId: 'custom',
                        customInterests: prefs.customInterests.map((c) =>
                          c.id === ci.id ? { ...c, preference: v } : c
                        ),
                      })
                    }
                    rightSlot={
                      <button
                        type="button"
                        class="xa-icon-btn"
                        aria-label={`Delete ${ci.name}`}
                        onClick={() =>
                          void commitPrefs({
                            ...prefs,
                            activePresetId: 'custom',
                            customInterests: prefs.customInterests.filter((c) => c.id !== ci.id),
                          })
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    }
                  />
                </div>
              ))}
            </div>

            {clusters.length > 0 ? (
              <div class="xa-card">
                <h2 class="xa-card-title">Discovered Emerging Topics ({clusters.length})</h2>
                <p class="xa-card-desc">
                  Automatically clustered from recent collected posts via online spherical clustering and c-TF-IDF.
                </p>
                <div class="xa-grid-2">
                  {clusters.map((c) => (
                    <div key={c.id} class="xa-panel-subbox">
                      <BipolarSlider
                        label={`${c.label} (${c.postCount} posts)`}
                        description={`Terms: ${c.keywords.join(', ')}`}
                        value={prefs.topicPreferences[c.id] ?? 50}
                        onChange={(v) =>
                          void commitPrefs({
                            ...prefs,
                            activePresetId: 'custom',
                            topicPreferences: { ...prefs.topicPreferences, [c.id]: v },
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div class="xa-card">
              <div class="xa-row-between" style={{ marginBottom: '14px', flexWrap: 'wrap' }}>
                <div>
                  <h2 class="xa-card-title">Topic Preferences (0–100)</h2>
                  <p class="xa-card-desc" style={{ marginBottom: 0 }}>
                    0 = Suppress · 50 = Neutral · 100 = Maximum Priority. Toggle Strict Exclude to drop matching posts completely.
                  </p>
                </div>
                <input
                  type="text"
                  class="xa-input"
                  placeholder="Filter topics..."
                  value={topicQuery}
                  onInput={(e) => setTopicQuery((e.target as HTMLInputElement).value)}
                />
              </div>
              <div class="xa-grid-2">
                {filteredTopics.map((t) => {
                  const strict = prefs.strictExcludedTopics.includes(t.id);
                  return (
                    <div key={t.id} class="xa-panel-subbox">
                      <BipolarSlider
                        label={t.label}
                        value={prefs.topicPreferences[t.id] ?? 50}
                        onChange={(v) =>
                          void commitPrefs({
                            ...prefs,
                            activePresetId: 'custom',
                            topicPreferences: { ...prefs.topicPreferences, [t.id]: v },
                          })
                        }
                        rightSlot={
                          <button
                            type="button"
                            class={`xa-chip-btn ${strict ? 'active-danger' : ''}`}
                            onClick={() => {
                              const nextStrict = strict
                                ? prefs.strictExcludedTopics.filter((x) => x !== t.id)
                                : [...prefs.strictExcludedTopics, t.id];
                              void commitPrefs({
                                ...prefs,
                                activePresetId: 'custom',
                                strictExcludedTopics: nextStrict,
                              });
                            }}
                          >
                            {strict ? 'Excluded' : 'Strict'}
                          </button>
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}

        {/* SECTION: RANKING WEIGHTS & REAL-TIME PREVIEW */}
        {section === 'ranking' ? (
          <div class="xa-grid-2">
            <div class="xa-card" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <h2 class="xa-card-title">Algorithm Signal Weights</h2>
              <p class="xa-card-desc">
                Every slider directly controls the mathematical ranker and diversity-aware MMR re-ranker.
              </p>
              {(
                [
                  ['topicRelevance', 'Topic Relevance'],
                  ['mutualPriority', 'Mutual Prioritization'],
                  ['followedAccounts', 'Followed Accounts'],
                  ['unfamiliarAccounts', 'Unfamiliar Accounts'],
                  ['accountDiscovery', 'Account Discovery'],
                  ['freshness', 'Post Freshness'],
                  ['engagementQuality', 'Engagement Quality'],
                  ['topicDiversity', 'Topic Diversity'],
                  ['accountDiversity', 'Account Diversity'],
                  ['trendingDiscussions', 'Trending Discussions'],
                  ['originalContent', 'Original Content'],
                  ['contentFormats', 'Content Format Weight'],
                  ['repetitionPenalty', 'Repetition Penalty'],
                  ['explorationRate', 'Exploration vs Exploitation'],
                  ['geoImportance', 'Geographic Preference Weight'],
                  ['learnedInfluence', 'Adaptive Learning Weight'],
                ] as Array<[keyof UserPreferences['rankingWeights'], string]>
              ).map(([key, label]) => (
                <BipolarSlider
                  key={key}
                  label={label}
                  bipolar={false}
                  value={prefs.rankingWeights[key]}
                  onChange={(v) =>
                    void commitPrefs({
                      ...prefs,
                      activePresetId: 'custom',
                      rankingWeights: { ...prefs.rankingWeights, [key]: v },
                    })
                  }
                />
              ))}

              <div class="xa-panel-subbox" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div class="xa-field-title">Format Preferences (0–100)</div>
                {(
                  [
                    ['text', 'Text Posts'],
                    ['image', 'Images'],
                    ['video', 'Videos'],
                    ['gif', 'GIFs'],
                    ['poll', 'Polls'],
                    ['long_form', 'Long-form Notes & Articles'],
                  ] as Array<[keyof UserPreferences['formatPreferences'], string]>
                ).map(([fk, flabel]) => (
                  <BipolarSlider
                    key={fk}
                    label={flabel}
                    value={prefs.formatPreferences[fk]}
                    onChange={(v) =>
                      void commitPrefs({
                        ...prefs,
                        activePresetId: 'custom',
                        formatPreferences: { ...prefs.formatPreferences, [fk]: v },
                      })
                    }
                  />
                ))}
              </div>
            </div>

            <div class="xa-card">
              <h2 class="xa-card-title">Real-Time Preference Preview</h2>
              <p class="xa-card-desc">
                Live preview of top-ranked posts from your collected pool as you adjust weights.
              </p>
              {preview.length === 0 ? (
                <div class="xa-field-desc">Collect posts on x.com to see real-time ranking previews here.</div>
              ) : (
                preview.map((item, idx) => (
                  <div key={item.post.id} class="xa-preview-card">
                    <div class="xa-row-between" style={{ marginBottom: '4px' }}>
                      <strong style={{ fontSize: '13px' }}>
                        #{idx + 1} @{item.post.authorHandle}
                      </strong>
                      <span class="xa-code-pill xa-tabular">
                        Score {item.score.toFixed(1)} · {item.analysis.primaryTopicLabel}
                      </span>
                    </div>
                    <div style={{ fontSize: '13px', lineHeight: '1.4', marginBottom: '6px' }}>
                      {item.post.text.slice(0, 160)}
                      {item.post.text.length > 160 ? '...' : ''}
                    </div>
                    <div class="xa-field-desc">{item.explanationSummary}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}

        {/* SECTION: COUNTRIES & REGIONS */}
        {section === 'countries' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <CountryPicker
              country={prefs.country}
              onChange={(nextCountry) =>
                void commitPrefs({ ...prefs, activePresetId: 'custom', country: nextCountry })
              }
            />

            <div class="xa-card" id="blocked-country">
              <div class="xa-row-between" style={{ flexWrap: 'wrap' }}>
                <div>
                  <h2 class="xa-card-title">Blocked posts by country or region filtering</h2>
                  <p class="xa-card-desc" style={{ marginBottom: 0 }}>
                    Review recent country and region decisions. Ranked preview entries do not show that a post was removed from the live X timeline.
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    class="xa-btn"
                    onClick={() => setShowCountryBlocked((prev) => !prev)}
                  >
                    {showCountryBlocked
                      ? `Hide audit log (${countryBlockedTotal})`
                      : 'Show blocked posts'}
                  </button>
                  {showCountryBlocked ? (
                    <>
                      <button
                        type="button"
                        class="xa-btn"
                        onClick={() => void loadCountryBlockedPosts()}
                        disabled={countryBlockedLoading}
                      >
                        <RefreshCw size={14} /> {countryBlockedLoading ? 'Refreshing…' : 'Refresh'}
                      </button>
                      <button
                        type="button"
                        class="xa-btn"
                        onClick={() => void clearCountryBlockedPosts()}
                        disabled={countryBlockedLoading || countryBlockedTotal === 0}
                      >
                        <Trash2 size={14} /> Clear log
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              {showCountryBlocked ? (
                <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div class="xa-row-between" style={{ flexWrap: 'wrap', gap: '10px' }}>
                    <input
                      type="search"
                      class="xa-input"
                      style={{ flex: '1 1 240px', maxWidth: '420px' }}
                      placeholder="Filter by @handle, text snippet, country, or rule reason…"
                      value={countryBlockedQuery}
                      onInput={(e) => setCountryBlockedQuery((e.target as HTMLInputElement).value)}
                    />
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {(
                        [
                          ['all', 'All stages'],
                          ['pre_render', 'Pre-render stripped'],
                          ['dom_live', 'Live DOM hidden'],
                          ['fallback', 'Fallback hidden'],
                          ['ranked_preview', 'Ranked preview only'],
                          ['unrecorded', 'Stage not recorded'],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          type="button"
                          class={`xa-chip-btn ${countryBlockedStage === id ? 'active-danger' : ''}`}
                          onClick={() => setCountryBlockedStage(id)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(() => {
                    const q = countryBlockedQuery.trim().toLowerCase();
                    const filtered = countryBlockedPosts.filter((rec) => {
                      if (countryBlockedStage !== 'all' && (rec.blockedStage ?? 'unrecorded') !== countryBlockedStage) {
                        return false;
                      }
                      if (!q) return true;
                      const geo = formatBlockedLocationSummary(rec);
                      return (
                        rec.authorHandle.toLowerCase().includes(q) ||
                        (rec.authorName || '').toLowerCase().includes(q) ||
                        (rec.textSnippet || '').toLowerCase().includes(q) ||
                        geo.matchedHandle.toLowerCase().includes(q) ||
                        geo.locationText.toLowerCase().includes(q) ||
                        geo.provenanceText.toLowerCase().includes(q) ||
                        rec.reasons.some((r) => r.toLowerCase().includes(q))
                      );
                    });

                    if (countryBlockedLoading && !countryBlockedPosts.length) {
                      return <p class="xa-card-desc">Loading country-blocked post records…</p>;
                    }
                    if (filtered.length === 0) {
                      return (
                        <div class="xa-panel-subbox">
                          <div class="xa-field-desc">
                            {countryBlockedPosts.length === 0
                              ? 'No blocked posts by country or region filtering have been logged yet. Browse X with country filters active, then click Refresh.'
                              : 'No logged blocked posts match your current search or stage filter.'}
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div class="xa-blocked-audit-list">
                        {filtered.map((rec) => {
                          const geo = formatBlockedLocationSummary(rec);
                          return (
                            <div key={`${rec.postId}-${rec.timestamp}`} class="xa-blocked-audit-item">
                              <div class="xa-row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                  <strong>Post author: @{rec.authorHandle}</strong>
                                  {rec.authorName ? (
                                    <span style={{ color: 'var(--xa-text-secondary)', fontSize: '12px' }}>
                                      {rec.authorName}
                                    </span>
                                  ) : null}
                                  <span class="xa-code-pill">{formatBlockedStageLabel(rec.blockedStage)}</span>
                                  <span class="xa-code-pill xa-code-pill-danger">{rec.locationFromCurrentCache ? 'Matched account current cache: ' : 'Matched account at block: '}{geo.locationText}</span>
                                </div>
                                <span style={{ color: 'var(--xa-text-secondary)', fontSize: '12px' }}>
                                  {formatBlockedTimestamp(rec.timestamp)}
                                </span>
                              </div>

                              <div style={{ fontSize: '12px', color: 'var(--xa-text-secondary)' }}>
                                <strong>Country rule matched: @{geo.matchedHandle}</strong> ({geo.matchedAccountLabel}) ·
                                Source: <strong>{geo.provenanceText}</strong> · Feed: <code>{rec.sources.join(', ')}</code>
                              </div>

                              <div style={{ fontSize: '12px', fontWeight: 600 }}>
                                {rec.reasons.join(' · ')}
                              </div>

                              <div class="xa-blocked-audit-snippet">
                                {rec.textSnippet || `Post ID ${rec.postId} (stripped before snippet capture in older log entry)`}
                              </div>

                              <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', fontSize: '12px', fontWeight: 700 }}>
                                <a
                                  class="xa-audit-link"
                                  href={buildPostUrl(rec.authorHandle, rec.postId)}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  View post on X ↗
                                </a>
                                {geo.matchedHandle ? (
                                  <a
                                    class="xa-audit-link"
                                    href={buildAboutAccountUrl(geo.matchedHandle)}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    Verify @{geo.matchedHandle} on X About ↗
                                  </a>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* SECTION: RAGEBAIT SHIELD */}
        {section === 'ragebait' ? (
          <div class="xa-card" style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div class="xa-row-between" style={{ flexWrap: 'wrap' }}>
              <div>
                <h2 class="xa-card-title">Semantic Ragebait & Manipulation Shield</h2>
                <p class="xa-card-desc" style={{ marginBottom: 0 }}>
                  {prefs.ragebait.restrictionMode ? 'The popup restriction mode overrides what happens to detected posts. Category actions are saved for when you switch back.' : 'Choose a sensitivity and action for each category. The native X timeline supports collapse and hide. Reduced ranking applies to the local ranking preview.'}
                </p>
              </div>
              <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap' }}>
                {prefs.ragebait.restrictionMode && <button type="button" class="xa-btn" onClick={() => {
                  const ragebait = { ...prefs.ragebait };
                  delete ragebait.restrictionMode;
                  void commitPrefs({ ...prefs, activePresetId: 'custom', ragebait });
                }}>
                  Use saved category actions
                </button>}
                <label class="xa-check-row">
                  <input
                    type="checkbox"
                    checked={prefs.ragebait.enabled}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        activePresetId: 'custom',
                        ragebait: { ...prefs.ragebait, enabled: (e.target as HTMLInputElement).checked },
                      })
                    }
                  />
                  <span>Block ragebaits</span>
                </label>
                <label class="xa-check-row">
                  <input
                    type="checkbox"
                    checked={prefs.ragebait.preserveSatireAndCriticism}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        activePresetId: 'custom',
                        ragebait: {
                          ...prefs.ragebait,
                          preserveSatireAndCriticism: (e.target as HTMLInputElement).checked,
                        },
                      })
                    }
                  />
                  <span>Preserve Satire & Legitimate Criticism</span>
                </label>
              </div>
            </div>

            <div class="xa-grid-2">
              {RAGEBAIT_CATEGORIES.map((cat) => {
                const rule = prefs.ragebait.categories[cat.id];
                return (
                  <div key={cat.id} class="xa-panel-subbox">
                    <BipolarSlider
                      label={cat.label}
                      description={cat.description}
                      bipolar={false}
                      value={rule.sensitivity}
                      onChange={(v) => {
                        const cats = structuredClone(prefs.ragebait.categories);
                        cats[cat.id].sensitivity = v;
                        void commitPrefs({
                          ...prefs,
                          activePresetId: 'custom',
                          ragebait: { ...prefs.ragebait, categories: cats },
                        });
                      }}
                      rightSlot={
                        <select
                          class="xa-select"
                          value={rule.action}
                          onChange={(e) => {
                            const cats = structuredClone(prefs.ragebait.categories);
                            cats[cat.id].action = (e.target as HTMLSelectElement).value as RagebaitAction;
                            void commitPrefs({
                              ...prefs,
                              activePresetId: 'custom',
                              ragebait: { ...prefs.ragebait, categories: cats },
                            });
                          }}
                        >
                          <option value="none">No filtering</option>
                          <option value="demote">Reduced ranking in preview</option>
                          <option value="collapse">Collapse post</option>
                          <option value="hide">Hide completely</option>
                        </select>
                      }
                    />
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* SECTION: CONTENT FILTERS & OVERRIDES */}
        {section === 'filters' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div class="xa-grid-2">
              <div class="xa-card" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <h2 class="xa-card-title">Post Formats & Types</h2>
                <div class="xa-row-between" style={{ marginBottom: '6px' }}>
                  <span class="xa-field-desc">Condition combination logic</span>
                  <select
                    class="xa-select"
                    value={prefs.filters.logic}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        activePresetId: 'custom',
                        filters: { ...prefs.filters, logic: (e.target as HTMLSelectElement).value as 'all' | 'any' },
                      })
                    }
                  >
                    <option value="all">Strict (Match ALL enabled types)</option>
                    <option value="any">Permissive (Drop only multi-fail)</option>
                  </select>
                </div>
                {(
                  [
                    ['includeReposts', 'Include Reposts'],
                    ['includeQuotes', 'Include Quote Posts'],
                    ['includeReplies', 'Include Replies'],
                    ['includeImages', 'Include Images'],
                    ['includeVideos', 'Include Videos'],
                    ['includeGifs', 'Include GIFs'],
                    ['includePolls', 'Include Polls'],
                    ['includeTextOnly', 'Include Text-Only Posts'],
                    ['includeLongForm', 'Include Long-Form Posts'],
                  ] as Array<[keyof UserPreferences['filters'], string]>
                ).map(([fk, flabel]) => (
                  <label key={fk} class="xa-check-row">
                    <input
                      type="checkbox"
                      checked={Boolean(prefs.filters[fk])}
                      onChange={(e) =>
                        void commitPrefs({
                          ...prefs,
                          activePresetId: 'custom',
                          filters: { ...prefs.filters, [fk]: (e.target as HTMLInputElement).checked },
                        })
                      }
                    />
                    <span>{flabel}</span>
                  </label>
                ))}
              </div>

              <div class="xa-card" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <h2 class="xa-card-title">Accounts, Languages & Safety</h2>
                <div class="xa-row-between">
                  <span class="xa-field-desc">Verification Filter</span>
                  <select
                    class="xa-select"
                    value={prefs.filters.verifiedFilter}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        activePresetId: 'custom',
                        filters: { ...prefs.filters, verifiedFilter: (e.target as HTMLSelectElement).value as any },
                      })
                    }
                  >
                    <option value="all">All Accounts</option>
                    <option value="verified_only">Verified Only</option>
                    <option value="unverified_only">Unverified Only</option>
                  </select>
                </div>
                <div class="xa-row-between">
                  <span class="xa-field-desc">Relationship Filter</span>
                  <select
                    class="xa-select"
                    value={prefs.filters.relationshipFilter}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        activePresetId: 'custom',
                        filters: { ...prefs.filters, relationshipFilter: (e.target as HTMLSelectElement).value as any },
                      })
                    }
                  >
                    <option value="all">All Accounts</option>
                    <option value="mutuals_only">Mutuals Only</option>
                    <option value="following_only">Followed Accounts Only</option>
                    <option value="unfamiliar_only">Unfamiliar Accounts Only</option>
                  </select>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                  <span class="xa-field-desc">Allowed Languages (comma-separated ISO codes, empty = all; e.g. en,ja,es)</span>
                  <input
                    type="text"
                    class="xa-input"
                    value={prefs.filters.allowedLanguages.join(', ')}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        activePresetId: 'custom',
                        filters: {
                          ...prefs.filters,
                          allowedLanguages: (e.target as HTMLInputElement).value
                            .split(',')
                            .map((s) => s.trim().toLowerCase())
                            .filter(Boolean),
                        },
                      })
                    }
                  />
                </div>
                {(
                  [
                    ['hideSpoilers', 'Hide Spoilers'],
                    ['hideGiveaways', 'Hide Giveaways & Contests'],
                    ['hideAdsPromotions', 'Hide Paid Ads on X'],
                    ['hideRepetitiveMemes', 'Hide Repetitive Memes'],
                    ['hideSuspectedAiSpam', 'Hide Suspected AI Engagement Spam'],
                    ['hideAiGeneratedContent', 'Hide AI-Generated Content'],
                  ] as Array<[keyof UserPreferences['filters'], string]>
                ).map(([fk, flabel]) => (
                  <label key={fk} class="xa-check-row">
                    <input
                      type="checkbox"
                      checked={Boolean(prefs.filters[fk])}
                      onChange={(e) =>
                        void commitPrefs({
                          ...prefs,
                          activePresetId: 'custom',
                          filters: fk === 'hideAdsPromotions'
                            ? setNativeAds(prefs.filters, (e.target as HTMLInputElement).checked)
                            : { ...prefs.filters, [fk]: (e.target as HTMLInputElement).checked },
                        })
                      }
                    />
                    <span>{flabel}</span>
                  </label>
                ))}
              </div>
            </div>

            {/* Account-level exceptions & Selected Accounts */}
            <div class="xa-grid-2">
              <div class="xa-card">
                <h2 class="xa-card-title">Account Exceptions & Priority Overrides</h2>
                <p class="xa-card-desc">
                  Override global filters for specific accounts (Whitelist Bypass skips non-block filters).
                </p>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                  <input
                    type="text"
                    class="xa-input"
                    style={{ flex: 1 }}
                    placeholder="@handle"
                    value={ovrHandle}
                    onInput={(e) => setOvrHandle((e.target as HTMLInputElement).value)}
                  />
                  <select
                    class="xa-select"
                    value={ovrMode}
                    onChange={(e) => setOvrMode((e.target as HTMLSelectElement).value as any)}
                  >
                    <option value="prioritize">Prioritize (+55)</option>
                    <option value="whitelist_bypass">Whitelist Bypass</option>
                    <option value="demote">Demote (-60)</option>
                    <option value="block">Block Account</option>
                  </select>
                  <button
                    type="button"
                    class="xa-btn xa-btn-primary"
                    onClick={() => {
                      const clean = ovrHandle.replace(/^@/, '').trim().toLowerCase();
                      if (!clean) return;
                      const offset = ovrMode === 'prioritize' ? 55 : ovrMode === 'demote' ? -60 : ovrMode === 'whitelist_bypass' ? 35 : -100;
                      const next = structuredClone(prefs);
                      next.accountOverrides[clean] = {
                        handle: clean,
                        mode: ovrMode,
                        weightOffset: offset,
                        updatedAt: Date.now(),
                      };
                      setOvrHandle('');
                      void commitPrefs(next);
                    }}
                  >
                    Add
                  </button>
                </div>
                {Object.values(prefs.accountOverrides).map((o) => (
                  <div key={o.handle} class="xa-country-row" style={{ marginBottom: '6px' }}>
                    <span>
                      <strong>@{o.handle}</strong> · {o.mode}
                    </span>
                    <button
                      type="button"
                      class="xa-icon-btn"
                      onClick={() => {
                        const next = structuredClone(prefs);
                        delete next.accountOverrides[o.handle];
                        void commitPrefs(next);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>

              <div class="xa-card">
                <h2 class="xa-card-title">Selected Accounts Source</h2>
                <p class="xa-card-desc">
                  Actively pull fresh posts from specific accounts into your local candidate pool.
                </p>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                  <input
                    type="text"
                    class="xa-input"
                    style={{ flex: 1 }}
                    placeholder="@handle to follow in pool"
                    value={selAccInput}
                    onInput={(e) => setSelAccInput((e.target as HTMLInputElement).value)}
                  />
                  <button
                    type="button"
                    class="xa-btn xa-btn-primary"
                    onClick={() => {
                      const clean = selAccInput.replace(/^@/, '').trim().toLowerCase();
                      if (!clean) return;
                      if (!prefs.engine.selectedAccounts.includes(clean)) {
                        void commitPrefs({
                          ...prefs,
                          engine: {
                            ...prefs.engine,
                            selectedAccounts: [...prefs.engine.selectedAccounts, clean],
                          },
                        });
                      }
                      setSelAccInput('');
                    }}
                  >
                    Add
                  </button>
                </div>
                {prefs.engine.selectedAccounts.map((h) => (
                  <div key={h} class="xa-country-row" style={{ marginBottom: '6px' }}>
                    <span>@{h}</span>
                    <button
                      type="button"
                      class="xa-icon-btn"
                      onClick={() =>
                        void commitPrefs({
                          ...prefs,
                          engine: {
                            ...prefs.engine,
                            selectedAccounts: prefs.engine.selectedAccounts.filter((x) => x !== h),
                          },
                        })
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}

        {/* SECTION: PRESETS & SHARING */}
        {section === 'presets' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div class="xa-card">
              <h2 class="xa-card-title">Algorithm Presets</h2>
              <p class="xa-card-desc">Switch presets instantly or save, duplicate, rename, and delete custom algorithms.</p>
              <div class="xa-grid-2">
                {presets.map((p) => (
                  <div key={p.id} class="xa-panel-subbox">
                    <div class="xa-row-between" style={{ marginBottom: '6px' }}>
                      <strong>{p.name}</strong>
                      <div style={{ display: 'flex', gap: '6px' }}>
                        <button
                          type="button"
                          class={`xa-btn ${prefs.activePresetId === p.id ? 'xa-btn-primary' : ''}`}
                          onClick={async () => {
                            const res = await sendBg<any>('xalg:apply_preset', { presetId: p.id });
                            if (res?.ok && res.prefs) {
                              setPrefs(res.prefs);
                              flashStatus(`Applied "${p.name}"`);
                            }
                          }}
                        >
                          {prefs.activePresetId === p.id ? 'Active' : 'Activate'}
                        </button>
                        <button
                          type="button"
                          class="xa-btn"
                          onClick={async () => {
                            const dup: AlgorithmPreset = {
                              ...structuredClone(p),
                              id: `custom_${Date.now().toString(36)}`,
                              name: `${p.name} Copy`,
                              builtin: false,
                              createdAt: Date.now(),
                              updatedAt: Date.now(),
                            };
                            const res = await sendBg<any>('xalg:save_custom_preset', dup);
                            if (res?.ok) setPresets(res.presets);
                          }}
                        >
                          Duplicate
                        </button>
                        {!p.builtin ? (
                          <button
                            type="button"
                            class="xa-icon-btn"
                            onClick={async () => {
                              const res = await sendBg<any>('xalg:delete_custom_preset', { presetId: p.id });
                              if (res?.ok) setPresets(res.presets);
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <div class="xa-field-desc">{p.description}</div>
                  </div>
                ))}
              </div>
            </div>

            <div class="xa-grid-2">
              <div class="xa-card">
                <h2 class="xa-card-title">Save & Share Algorithm Code</h2>
                <p class="xa-card-desc">
                  Exports your weights, filters, topics, and country settings with private accounts & history stripped out—safe to post on X.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                  <input
                    type="text"
                    class="xa-input"
                    placeholder="Preset name (e.g., Clean Open-Source AI)"
                    value={presetName}
                    onInput={(e) => setPresetName((e.target as HTMLInputElement).value)}
                  />
                  <input
                    type="text"
                    class="xa-input"
                    placeholder="Short description"
                    value={presetDesc}
                    onInput={(e) => setPresetDesc((e.target as HTMLInputElement).value)}
                  />
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      class="xa-btn xa-btn-primary"
                      onClick={async () => {
                        const { version: _v, activePresetId: _a, accountOverrides: _ao, themeOverride: _to, ...cfg } = prefs;
                        const custom: AlgorithmPreset = {
                          id: `custom_${Date.now().toString(36)}`,
                          name: presetName.trim() || 'My Algorithm',
                          description: presetDesc.trim() || 'Custom FeedSculpt setup',
                          builtin: false,
                          createdAt: Date.now(),
                          updatedAt: Date.now(),
                          config: structuredClone(cfg),
                        };
                        const res = await sendBg<any>('xalg:save_custom_preset', custom);
                        if (res?.ok) {
                          setPresets(res.presets);
                          flashStatus('Custom preset saved');
                        }
                      }}
                    >
                      Save Preset
                    </button>
                    <button
                      type="button"
                      class="xa-btn"
                      onClick={async () => {
                        const res = await sendBg<any>('xalg:export_code', {
                          name: presetName || 'Shared FeedSculpt',
                          description: presetDesc,
                        });
                        if (res?.ok) setShareCode(res.code);
                      }}
                    >
                      <Download size={14} /> Generate Share Code
                    </button>
                  </div>
                </div>
                {shareCode ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <textarea class="xa-textarea" rows={4} readOnly value={shareCode} />
                    <button
                      type="button"
                      class="xa-btn"
                      onClick={() => {
                        void navigator.clipboard.writeText(shareCode);
                        flashStatus('Share code copied to clipboard');
                      }}
                    >
                      <Copy size={14} /> Copy Share Code
                    </button>
                  </div>
                ) : null}
              </div>

              <div class="xa-card">
                <h2 class="xa-card-title">Import Algorithm Code or JSON</h2>
                <p class="xa-card-desc">
                  Paste an <code>XALG1Z:...</code> code from X or JSON preset file to apply immediately.
                </p>
                <textarea
                  class="xa-textarea"
                  rows={5}
                  placeholder="Paste XALG1Z:... code or JSON here..."
                  value={importInput}
                  onInput={(e) => setImportInput((e.target as HTMLTextAreaElement).value)}
                />
                <div style={{ marginTop: '10px', display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    class="xa-btn xa-btn-primary"
                    onClick={async () => {
                      if (!importInput.trim()) return;
                      const res = await sendBg<any>('xalg:import_code', { code: importInput.trim() });
                      if (res?.ok) {
                        setPrefs(res.prefs);
                        setPresets(res.presets);
                        setImportInput('');
                        flashStatus(`Imported "${res.preset.name}"`);
                      } else {
                        flashStatus(res?.error || 'Invalid import code');
                      }
                    }}
                  >
                    <Upload size={14} /> Import & Activate
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* SECTION: ADAPTIVE LEARNING */}
        {section === 'learning' ? (
          <div class="xa-card" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div class="xa-row-between">
              <div>
                <h2 class="xa-card-title">Optional Adaptive Learning</h2>
                <p class="xa-card-desc" style={{ marginBottom: 0 }}>
                  Passively observes your organic interactions—never performs automatic likes/follows/reposts. Explicit sliders always override learned weights.
                </p>
              </div>
              <button
                type="button"
                class="xa-btn xa-btn-danger"
                onClick={async () => {
                  const res = await sendBg<any>('xalg:reset_learning');
                  if (res?.ok) {
                    setLearned([]);
                    flashStatus('Cleared learned interest history');
                  }
                }}
              >
                Reset Learning
              </button>
            </div>

            <label class="xa-check-row">
              <input
                type="checkbox"
                checked={prefs.learning.enabled}
                onChange={(e) =>
                  void commitPrefs({
                    ...prefs,
                    learning: { ...prefs.learning, enabled: (e.target as HTMLInputElement).checked },
                  })
                }
              />
              <span>Enable passive adaptive learning</span>
            </label>

            <BipolarSlider
              label="Learning Strength"
              bipolar={false}
              value={prefs.learning.strength}
              onChange={(v) =>
                void commitPrefs({
                  ...prefs,
                  learning: { ...prefs.learning, strength: v },
                })
              }
            />

            <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
              {(
                [
                  ['observeLikes', 'Likes'],
                  ['observeReplies', 'Replies'],
                  ['observeReposts', 'Reposts'],
                  ['observeBookmarks', 'Bookmarks'],
                  ['observeProfileVisits', 'Profile Visits'],
                  ['observeDwellTime', 'Dwell Time (>4s)'],
                ] as Array<[keyof UserPreferences['learning'], string]>
              ).map(([lk, ll]) => (
                <label key={lk} class="xa-check-row">
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.learning[lk])}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        learning: { ...prefs.learning, [lk]: (e.target as HTMLInputElement).checked },
                      })
                    }
                  />
                  <span>{ll}</span>
                </label>
              ))}
            </div>

            <div class="xa-field-title" style={{ marginTop: '8px' }}>
              Learned Interests ({learned.length})
            </div>
            {learned.length === 0 ? (
              <div class="xa-field-desc">No organic interactions recorded yet.</div>
            ) : (
              learned.map((item) => (
                <div key={item.key} class="xa-panel-subbox">
                  <BipolarSlider
                    label={`${item.label} (${item.interactions} signals)`}
                    value={Math.max(0, Math.min(100, Math.round(50 + (item.pinnedOverride ?? item.score) / 2)))}
                    onChange={async (v) => {
                      const override = (v - 50) * 2;
                      const res = await sendBg<any>('xalg:edit_learned_interest', {
                        key: item.key,
                        pinnedOverride: override,
                      });
                      if (res?.ok) setLearned(res.learnedInterests);
                    }}
                  />
                </div>
              ))
            )}
          </div>
        ) : null}

        {/* SECTION: LOCAL INTELLIGENCE & BENCHMARKS */}
        {section === 'engine' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div class="xa-card" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <h2 class="xa-card-title">Performance Modes & Local Models</h2>
              <p class="xa-card-desc">
                All classification, embeddings, clustering, and ranking run 100% locally in Web Workers, WebGPU/WASM, and IndexedDB.
              </p>

              <div class="xa-grid-2">
                <div>
                  <label class="xa-field-title" style={{ display: 'block', marginBottom: '6px' }}>
                    Performance Mode
                  </label>
                  <select
                    class="xa-select"
                    style={{ width: '100%' }}
                    value={prefs.engine.performanceMode}
                    onChange={(e) => {
                      const mode = (e.target as HTMLSelectElement).value as PerformanceMode;
                      const nextModel: ModelChoice =
                        mode === 'lightweight'
                          ? 'local-semantic-v1'
                          : mode === 'balanced'
                          ? 'SmartComponents/bge-micro-v2'
                          : 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
                      void commitPrefs({
                        ...prefs,
                        engine: { ...prefs.engine, performanceMode: mode, modelChoice: nextModel },
                      });
                    }}
                  >
                    <option value="lightweight">Lightweight (Bundled Local Semantic Engine — Zero Download, Mobile/Edge Android Ready)</option>
                    <option value="balanced">Balanced (Quantized INT8 ONNX Embeddings via WASM/WebGPU)</option>
                    <option value="maximum">Maximum Intelligence (WebGPU Multilingual Embeddings + Full Clustering)</option>
                  </select>
                </div>

                <div>
                  <label class="xa-field-title" style={{ display: 'block', marginBottom: '6px' }}>
                    Embedding Model
                  </label>
                  <select
                    class="xa-select"
                    style={{ width: '100%' }}
                    value={prefs.engine.modelChoice}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        engine: { ...prefs.engine, modelChoice: (e.target as HTMLSelectElement).value as ModelChoice },
                      })
                    }
                  >
                    <option value="local-semantic-v1">Bundled Local Semantic Encoder v1 (0 MB · Offline)</option>
                    <option value="potion-base-8m-v1">Potion Base 8M (import files in More)</option>
                    <option value="SmartComponents/bge-micro-v2">bge-micro-v2 Q8 (~17 MB ONNX)</option>
                    <option value="Xenova/all-MiniLM-L6-v2">all-MiniLM-L6-v2 Q8 (~23 MB ONNX)</option>
                    <option value="Xenova/paraphrase-multilingual-MiniLM-L12-v2">paraphrase-multilingual-MiniLM-L12-v2 Q8 (~113 MB · 50+ langs)</option>
                    <option value="Xenova/multilingual-e5-small">multilingual-e5-small Q8 (~118 MB · 100 langs)</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
                <label class="xa-check-row">
                  <input
                    type="checkbox"
                    checked={prefs.engine.preferWebGPU}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        engine: { ...prefs.engine, preferWebGPU: (e.target as HTMLInputElement).checked },
                      })
                    }
                  />
                  <span>Prefer WebGPU Hardware Acceleration (fallback to WASM SIMD)</span>
                </label>
                <label class="xa-check-row">
                  <input
                    type="checkbox"
                    checked={prefs.engine.enableActiveInterestSearch}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        engine: { ...prefs.engine, enableActiveInterestSearch: (e.target as HTMLInputElement).checked },
                      })
                    }
                  />
                  <span>Active Search Collection for Custom Interests</span>
                </label>
                <label class="xa-check-row">
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.engine.diagnosticsEnabled)}
                    onChange={(e) =>
                      void commitPrefs({
                        ...prefs,
                        engine: { ...prefs.engine, diagnosticsEnabled: (e.target as HTMLInputElement).checked },
                      })
                    }
                  />
                  <span>Developer Performance Diagnostics (Performance API & Cache Telemetry)</span>
                </label>
              </div>

              <div class="xa-grid-2">
                <BipolarSlider
                  label="Storage Retention (Days)"
                  bipolar={false}
                  value={prefs.engine.maxPoolAgeDays}
                  badgeText={`${prefs.engine.maxPoolAgeDays} days`}
                  onChange={(v) =>
                    void commitPrefs({
                      ...prefs,
                      engine: { ...prefs.engine, maxPoolAgeDays: Math.max(1, v) },
                    })
                  }
                />
                <BipolarSlider
                  label="Inference Batch Size"
                  bipolar={false}
                  value={prefs.engine.batchSize}
                  badgeText={`${Math.max(4, prefs.engine.batchSize)} posts`}
                  onChange={(v) =>
                    void commitPrefs({
                      ...prefs,
                      engine: { ...prefs.engine, batchSize: Math.max(4, v) },
                    })
                  }
                />
              </div>

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  class="xa-btn xa-btn-primary"
                  disabled={benchBusy}
                  onClick={async () => {
                    setBenchBusy(true);
                    let res = await sendBg<any>('xalg:ml_benchmark', {
                      modelChoice: prefs.engine.modelChoice,
                      preferWebGPU: prefs.engine.preferWebGPU,
                    });
                    // Fallback to direct page Web Worker when Offscreen API is absent (e.g., Edge on Android)
                    if (!res?.ok) {
                      res = await new Promise((resolve) => {
                        const w = new Worker(new URL('../ml/ml.worker.ts', import.meta.url), { type: 'module' });
                        w.onmessage = (ev) => {
                          w.terminate();
                          resolve(ev.data);
                        };
                        w.onerror = (err) => {
                          w.terminate();
                          resolve({ ok: false, error: err.message || 'Worker error' });
                        };
                        w.postMessage({
                          id: 'dash_bench',
                          type: 'benchmark',
                          modelChoice: prefs.engine.modelChoice,
                          preferWebGPU: prefs.engine.preferWebGPU,
                          wasmBaseUrl: chrome.runtime.getURL('ort/'),
                        });
                      });
                    }
                    setBenchBusy(false);
                    setBenchResult(res);
                  }}
                >
                  <Cpu size={14} /> {benchBusy ? 'Benchmarking...' : 'Run Local Model Benchmark'}
                </button>
                <button
                  type="button"
                  class="xa-btn"
                  onClick={async () => {
                    const res = await sendBg<any>('xalg:prune_now');
                    if (res?.ok) {
                      flashStatus(`Pruned ${res.removed} expired posts`);
                      void refreshState();
                    }
                  }}
                >
                  Prune Old Storage Now
                </button>
              </div>

              {capabilities ? (
                <div class="xa-panel-subbox xa-tabular" style={{ fontSize: '13px' }}>
                  Hardware Capabilities: WebGPU <strong>{capabilities.webgpu ? 'Available' : 'Unavailable'}</strong> ·
                  WASM SIMD <strong>{capabilities.wasmSimd ? 'Yes' : 'No'}</strong> · CPU Threads{' '}
                  <strong>{capabilities.hardwareConcurrency}</strong> · Active Backend{' '}
                  <strong>{capabilities.activeBackend}</strong>
                </div>
              ) : null}

              {benchResult ? (
                <div class="xa-panel-subbox xa-tabular" style={{ fontSize: '13px' }}>
                  {benchResult.ok ? (
                    <span>
                      Benchmark Passed · Model: <strong>{benchResult.result.modelId}</strong> · Backend:{' '}
                      <strong>{benchResult.result.backend}</strong> · Dim: <strong>{benchResult.result.dim}</strong> ·{' '}
                      Batch Time: <strong>{benchResult.result.elapsedMs} ms</strong> ({benchResult.result.perPostMs}{' '}
                      ms/post)
                    </span>
                  ) : (
                    <span style={{ color: 'var(--xa-warn)' }}>
                      Worker check: {benchResult.error}. Bundled Local Semantic Encoder v1 remains active as instant fallback.
                    </span>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}

render(<DashboardApp />, document.getElementById('app')!);
