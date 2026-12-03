import { useMemo, useState } from 'preact/hooks';
import { Globe, Plus, Search, X } from 'lucide-preact';
import {
  COUNTRIES,
  MACRO_REGIONS,
  getCountryCodesInRegion,
  getEffectiveCountrySets,
  normalizeRegionId,
  type MacroRegionId,
} from '../../geo/countries';
import type { CountrySettings, GeoGroup, UnknownLocationPolicy } from '../../types/domain';
import { BipolarSlider } from './BipolarSlider';

interface CountryPickerProps {
  country: CountrySettings;
  onChange: (next: CountrySettings) => void;
  compact?: boolean;
}

export function CountryPicker({ country, onChange, compact = false }: CountryPickerProps) {
  const [query, setQuery] = useState('');
  const [selectedRegion, setSelectedRegion] = useState<MacroRegionId | 'all'>('all');
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupCodes, setNewGroupCodes] = useState<string[]>([]);

  const filteredCountries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return COUNTRIES.filter((c) => {
      if (selectedRegion !== 'all' && c.region !== selectedRegion) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.code.toLowerCase() === q ||
        (c.aliases || []).some((a) => a.toLowerCase().includes(q))
      );
    }).slice(0, compact ? 28 : 80);
  }, [query, selectedRegion, compact]);

  const countrySets = useMemo(() => getEffectiveCountrySets(country), [country]);

  const activeCodes = useMemo(() => {
    const set = new Set<string>([
      ...Object.keys(country.preferences),
      ...country.prioritizedCodes,
      ...country.reducedCodes,
      ...country.excludedCodes,
    ]);
    return Array.from(set);
  }, [country]);

  const toggleRegionBlock = (regionId: MacroRegionId) => {
    const current = (country.blockedRegions || []).map((r) => normalizeRegionId(r) || r);
    const has = current.includes(regionId);
    const nextRegions = has ? current.filter((r) => r !== regionId) : [...current, regionId];
    onChange({ ...country, blockedRegions: nextRegions });
  };

  const setCodePreference = (code: string, val: number) => {
    const next = structuredClone(country);
    next.preferences[code] = val;
    next.prioritizedCodes = next.prioritizedCodes.filter((c) => c !== code);
    next.reducedCodes = next.reducedCodes.filter((c) => c !== code);
    next.excludedCodes = next.excludedCodes.filter((c) => c !== code);
    if (val === 0) next.excludedCodes.push(code);
    else if (val >= 70) next.prioritizedCodes.push(code);
    else if (val <= 30) next.reducedCodes.push(code);
    onChange(next);
  };

  const removeCodeRule = (code: string) => {
    const next = structuredClone(country);
    delete next.preferences[code];
    next.prioritizedCodes = next.prioritizedCodes.filter((c) => c !== code);
    next.reducedCodes = next.reducedCodes.filter((c) => c !== code);
    next.excludedCodes = next.excludedCodes.filter((c) => c !== code);
    onChange(next);
  };

  const applyRegionBulk = (regionId: MacroRegionId, val: number) => {
    if (val === 0) {
      // Blocking a region via blockedRegions automatically inherits constituent countries while keeping individual exclusions independent
      const current = (country.blockedRegions || []).map((r) => normalizeRegionId(r) || r);
      if (!current.includes(regionId)) {
        onChange({ ...country, blockedRegions: [...current, regionId] });
      }
      return;
    }
    const codes = getCountryCodesInRegion(regionId);
    const next = structuredClone(country);
    for (const code of codes) {
      next.preferences[code] = val;
      next.prioritizedCodes = next.prioritizedCodes.filter((c) => c !== code);
      next.reducedCodes = next.reducedCodes.filter((c) => c !== code);
      next.excludedCodes = next.excludedCodes.filter((c) => c !== code);
      if (val >= 70) next.prioritizedCodes.push(code);
      else if (val <= 30) next.reducedCodes.push(code);
    }
    onChange(next);
  };

  const addGeoGroup = () => {
    const name = newGroupName.trim();
    if (!name || !newGroupCodes.length) return;
    const grp: GeoGroup = {
      id: `geo_${Date.now().toString(36)}`,
      name,
      codes: Array.from(new Set(newGroupCodes)),
      preference: 80,
      action: 'prefer',
    };
    onChange({ ...country, groups: [...country.groups, grp] });
    setNewGroupName('');
    setNewGroupCodes([]);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {/* Unknown Location & Metadata Lookup Controls */}
      <div class="xa-panel-box">
        <div class="xa-row-between" style={{ marginBottom: '10px' }}>
          <div>
            <div class="xa-field-title">Unknown Location Handling</div>
            <div class="xa-field-desc">
              Accounts without accessible X Account Based In or unambiguous profile location. Never fabricated.
            </div>
          </div>
          <select
            class="xa-select"
            value={country.unknownPolicy}
            onChange={(e) =>
              onChange({
                ...country,
                unknownPolicy: (e.target as HTMLSelectElement).value as UnknownLocationPolicy,
              })
            }
          >
            <option value="neutral">Neutral (50/100)</option>
            <option value="slight_boost">Slight Boost (62/100)</option>
            <option value="slight_demote">Slight Demote (35/100)</option>
            <option value="hide">Hide Unknown Locations</option>
          </select>
        </div>
        <div class="xa-row-between" style={{ marginBottom: '10px' }}>
          <div>
            <div class="xa-field-title">Live Timeline Filtering Mode</div>
            <div class="xa-field-desc">
              Smooth removes known excluded countries before render without stalling; Strict withholds unverified posts until confirmed.
            </div>
          </div>
          <select
            class="xa-select"
            value={country.filteringMode ?? 'smooth'}
            onChange={(e) =>
              onChange({
                ...country,
                filteringMode: (e.target as HTMLSelectElement).value as 'smooth' | 'strict',
              })
            }
          >
            <option value="smooth">Smooth (Default)</option>
            <option value="strict">Strict (Withhold Unverified)</option>
          </select>
        </div>
        <label class="xa-check-row">
          <input type="checkbox" checked={country.requireConfirmedLocation}
            onChange={(event) => onChange({ ...country, requireConfirmedLocation: event.currentTarget.checked })} />
          <span>Require a confirmed location for country blocks</span>
        </label>
        <label class="xa-check-row">
          <input
            type="checkbox"
            checked={country.lookupPlatformMetadata}
            onChange={(e) =>
              onChange({
                ...country,
                lookupPlatformMetadata: (e.target as HTMLInputElement).checked,
              })
            }
          />
          <span>Fetch public X "Account Based In" metadata automatically (rate-limit safe, cached locally)</span>
        </label>
      </div>

      {/* Whole Region Blocks (inherits all constituent countries automatically) */}
      <div class="xa-panel-box">
        <div class="xa-field-title" style={{ marginBottom: '4px' }}>
          Blocked Regions ({countrySets.blockedRegions.size})
        </div>
        <div class="xa-field-desc" style={{ marginBottom: '10px' }}>
          Blocking a region automatically excludes every constituent country without modifying your individual country rules.
        </div>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {MACRO_REGIONS.map((region) => {
            const active = countrySets.blockedRegions.has(region.id);
            return (
              <button
                key={region.id}
                type="button"
                class={`xa-chip-btn ${active ? 'active-danger' : ''}`}
                aria-pressed={active}
                onClick={() => toggleRegionBlock(region.id)}
              >
                {region.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Searchable Country & Region Selector */}
      <div class="xa-panel-box">
        <div class="xa-row-between" style={{ gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
          <div class="xa-search-input-wrap" style={{ flex: '1 1 220px' }}>
            <Search size={15} />
            <input
              type="text"
              class="xa-input"
              placeholder="Search any country, city alias, or ISO code (e.g. Japan, UK, Brazil)..."
              value={query}
              onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
            />
          </div>
          <select
            class="xa-select"
            value={selectedRegion}
            onChange={(e) => setSelectedRegion((e.target as HTMLSelectElement).value as MacroRegionId | 'all')}
          >
            <option value="all">All Regions ({COUNTRIES.length})</option>
            {MACRO_REGIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          {selectedRegion !== 'all' ? (
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                class="xa-btn"
                onClick={() => applyRegionBulk(selectedRegion, 85)}
              >
                Boost Region
              </button>
              <button
                type="button"
                class="xa-btn xa-btn-danger"
                onClick={() => applyRegionBulk(selectedRegion, 0)}
              >
                Exclude Region
              </button>
            </div>
          ) : null}
        </div>

        <div class="xa-country-list">
          {filteredCountries.map((c) => {
            const pref = country.preferences[c.code] ?? 50;
            const inheritedRegionBlock = countrySets.blockedRegions.has(c.region);
            const directExcluded = countrySets.directExcludedCodes.has(c.code);
            const effectivelyExcluded = countrySets.effectiveExcludedCodes.has(c.code);
            return (
              <div key={c.code} class="xa-country-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <span class="xa-code-pill xa-tabular">{c.code}</span>
                  <span class="xa-country-name">{c.name}</span>
                  {inheritedRegionBlock && !directExcluded ? (
                    <span class="xa-code-pill" style={{ fontSize: '10px', color: 'var(--xa-danger)' }}>
                      via region
                    </span>
                  ) : null}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <button
                    type="button"
                    class={`xa-chip-btn ${pref >= 75 ? 'active-boost' : ''}`}
                    onClick={() => setCodePreference(c.code, 85)}
                  >
                    Prioritize
                  </button>
                  <button
                    type="button"
                    class={`xa-chip-btn ${pref > 0 && pref <= 30 ? 'active-warn' : ''}`}
                    onClick={() => setCodePreference(c.code, 22)}
                  >
                    Reduce
                  </button>
                  <button
                    type="button"
                    class={`xa-chip-btn ${effectivelyExcluded || pref === 0 ? 'active-danger' : ''}`}
                    onClick={() => setCodePreference(c.code, 0)}
                  >
                    Exclude
                  </button>
                  <button
                    type="button"
                    class="xa-chip-btn"
                    title="Add to custom group draft"
                    onClick={() =>
                      setNewGroupCodes((prev) =>
                        prev.includes(c.code) ? prev : [...prev, c.code]
                      )
                    }
                  >
                    +Grp
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Active Country-Specific Preference Sliders */}
      {activeCodes.length > 0 ? (
        <div class="xa-panel-box">
          <div class="xa-field-title" style={{ marginBottom: '12px' }}>
            Active Country Preferences ({activeCodes.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {activeCodes.map((code) => {
              const info = COUNTRIES.find((c) => c.code === code);
              const val =
                country.preferences[code] ??
                (country.excludedCodes.includes(code)
                  ? 0
                  : country.prioritizedCodes.includes(code)
                  ? 85
                  : country.reducedCodes.includes(code)
                  ? 22
                  : 50);
              return (
                <BipolarSlider
                  key={code}
                  label={`${info?.name || code} (${code})`}
                  value={val}
                  onChange={(v) => setCodePreference(code, v)}
                  rightSlot={
                    <button
                      type="button"
                      class="xa-icon-btn"
                      aria-label={`Remove ${code}`}
                      onClick={() => removeCodeRule(code)}
                    >
                      <X size={14} />
                    </button>
                  }
                />
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Custom Geographic Groups */}
      {!compact ? (
        <div class="xa-panel-box">
          <div class="xa-field-title" style={{ marginBottom: '6px' }}>
            Custom Geographic Groups
          </div>
          <div class="xa-field-desc" style={{ marginBottom: '10px' }}>
            Click "+Grp" on countries above, name your group (e.g. "DACH", "East Asia Tech", "Nordics"), and assign a unified preference.
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
            <input
              type="text"
              class="xa-input"
              style={{ flex: '1 1 180px' }}
              placeholder="Group name (e.g., Nordics)"
              value={newGroupName}
              onInput={(e) => setNewGroupName((e.target as HTMLInputElement).value)}
            />
            <span class="xa-code-pill" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
              <Globe size={13} /> {newGroupCodes.length ? newGroupCodes.join(', ') : 'No countries selected'}
            </span>
            <button type="button" class="xa-btn xa-btn-primary" onClick={addGeoGroup}>
              <Plus size={14} /> Create Group
            </button>
          </div>
          {country.groups.map((grp) => (
            <div key={grp.id} class="xa-panel-subbox" style={{ marginTop: '10px' }}>
              <BipolarSlider
                label={`${grp.name} (${grp.codes.join(', ')})`}
                value={grp.preference}
                onChange={(v) => {
                  const nextGroups = country.groups.map((g) =>
                    g.id === grp.id
                      ? {
                          ...g,
                          preference: v,
                          action: (v === 0 ? 'exclude' : v >= 70 ? 'prefer' : v <= 30 ? 'reduce' : 'neutral') as GeoGroup['action'],
                        }
                      : g
                  );
                  onChange({ ...country, groups: nextGroups });
                }}
                rightSlot={
                  <button
                    type="button"
                    class="xa-icon-btn"
                    onClick={() =>
                      onChange({
                        ...country,
                        groups: country.groups.filter((g) => g.id !== grp.id),
                      })
                    }
                  >
                    <X size={14} />
                  </button>
                }
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
