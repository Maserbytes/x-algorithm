import {
  MACRO_REGIONS,
  getAuthoritativeRegionForCode,
  getCountryByCode,
  getCountryCodesInRegion,
  getEffectiveCountrySets,
  hasLocationExclusions,
  isCountryExcluded,
  normalizeCountryCode,
  normalizeRegionId,
  resolveUmbrellaPlatformRegions,
} from './countries';
import type {
  AccountOverride,
  CountryFilteringMode,
  CountrySettings,
  GeoMetadata,
  GeoProvenance,
  GeoResolutionStatus,
  UserPreferences,
} from '../types/domain';

export interface L1GeoEntry {
  accountId: string;
  handle: string;
  code: string | null;
  label: string | null;
  macroRegion: string | null;
  provenance: GeoProvenance;
  locationAccurate: boolean | null;
  updatedAt: number;
  nextRefreshAt: number;
  negativeUntil: number | null;
  lastFailureAt: number | null;
  consecutiveFailures: number;
}

export type CompactL1Tuple = [
  accountId: string,
  handle: string,
  code: string | null,
  label: string | null,
  macroRegion: string | null,
  provenanceChar: 'p' | 's' | 'u',
  locationAccurateBit: 1 | 0 | -1,
  updatedAt: number,
  nextRefreshAt: number,
  negativeUntil: number,
  lastFailureAt: number,
  consecutiveFailures: number,
];

export interface PreRenderFilterConfig {
  filterEnabled: boolean;
  hideAdsPromotions: boolean;
  blockedHandles: string[];
  blockedOverrideHandles: string[];
  country: CountrySettings;
  revision: number;
}

export interface CountryClassification {
  status: GeoResolutionStatus;
  entry: L1GeoEntry | null;
  reason: string | null;
  needsLookup: boolean;
}

const VALID_HANDLE_RE = /^[a-z0-9_]{1,15}$/;
const NUMERIC_ID_RE = /^\d+$/;

function provenanceToChar(p: GeoProvenance): 'p' | 's' | 'u' {
  return p === 'platform_inferred' ? 'p' : p === 'profile_self_reported' ? 's' : 'u';
}

function charToProvenance(c: 'p' | 's' | 'u'): GeoProvenance {
  return c === 'p' ? 'platform_inferred' : c === 's' ? 'profile_self_reported' : 'unknown';
}

export function extractPreRenderConfig(prefs: UserPreferences, revision = 1): PreRenderFilterConfig {
  const blockedOverrideHandles = Object.values(prefs.accountOverrides || {})
    .filter((o: AccountOverride) => o.mode === 'block')
    .map((o) => o.handle.toLowerCase());
  return {
    filterEnabled: Boolean(prefs.filterEnabled),
    hideAdsPromotions: Boolean(prefs.filters?.hideAdsPromotions),
    blockedHandles: (prefs.filters?.blockedHandles || []).map((h) => h.toLowerCase()),
    blockedOverrideHandles,
    country: {
      ...prefs.country,
      filteringMode: prefs.country.filteringMode ?? 'smooth',
    },
    revision,
  };
}

export function toL1GeoEntry(geo: GeoMetadata): L1GeoEntry {
  const normCode = normalizeCountryCode(geo.code);
  const authRegion = getAuthoritativeRegionForCode(normCode);
  return {
    accountId: String(geo.accountId || ''),
    handle: String(geo.handle || '').toLowerCase(),
    code: normCode,
    label: geo.label ?? null,
    macroRegion: authRegion ?? (normCode?.startsWith('RAW:') ? null : normalizeRegionId(geo.macroRegion)),
    provenance: geo.provenance,
    locationAccurate: geo.locationAccurate ?? null,
    updatedAt: geo.updatedAt || 0,
    nextRefreshAt: geo.nextRefreshAt || 0,
    negativeUntil: geo.negativeUntil ?? null,
    lastFailureAt: geo.lastFailureAt ?? null,
    consecutiveFailures: geo.consecutiveFailures ?? 0,
  };
}

export function fromL1GeoEntry(entry: L1GeoEntry): GeoMetadata {
  return {
    accountId: entry.accountId,
    handle: entry.handle,
    code: entry.code,
    label: entry.label,
    macroRegion: entry.macroRegion,
    provenance: entry.provenance,
    locationAccurate: entry.locationAccurate,
    rawProfileLocation: null,
    rawPlatformLocation: null,
    updatedAt: entry.updatedAt,
    nextRefreshAt: entry.nextRefreshAt,
    attempts: 1,
    negativeUntil: entry.negativeUntil,
    lastFailureAt: entry.lastFailureAt,
    consecutiveFailures: entry.consecutiveFailures,
  };
}

function l1RetentionTier(
  entry: L1GeoEntry,
  rules: CompiledCountryRules | null,
  now: number,
): number {
  const isFresh = entry.provenance === 'platform_inferred' && entry.nextRefreshAt > now;
  const code = normalizeCountryCode(entry.code);
  const authRegion = getAuthoritativeRegionForCode(code) ?? (code?.startsWith('RAW:') ? null : normalizeRegionId(entry.macroRegion));
  if (entry.provenance === 'platform_inferred' && rules) {
    const cleanCountryCode = code && !code.startsWith('RAW:') ? code : null;
    if (
      (authRegion && (rules.blockedRegionsSet.has(authRegion) || rules.overlappingRegionsSet.has(authRegion))) ||
      (cleanCountryCode && rules.excludedSet.has(cleanCountryCode))
    ) {
      return 3; // Confirmed blocked or overlapping platform country/region — keep last even near expiry!
    }
    if (isFresh) return 2;
  }
  if (isFresh) return 2;
  if (entry.provenance === 'profile_self_reported') return 1;
  if (entry.negativeUntil && entry.negativeUntil > now) return 1;
  if (entry.lastFailureAt && entry.consecutiveFailures > 0) return 1;
  return 0; // Expired or cold unknown — evict first
}

export function encodeL1Tuples(
  entries: Iterable<L1GeoEntry>,
  maxCount = 8000,
  country?: CountrySettings,
): CompactL1Tuple[] {
  const now = Date.now();
  const rules = country ? compileCountryRules(country) : null;
  const decorated = Array.from(entries, (entry) => ({
    entry,
    tier: l1RetentionTier(entry, rules, now),
  }));
  decorated.sort((a, b) => {
    const tierDiff = b.tier - a.tier;
    if (tierDiff !== 0) return tierDiff;
    return b.entry.updatedAt - a.entry.updatedAt;
  });
  const limit = Math.min(decorated.length, maxCount);
  const out: CompactL1Tuple[] = new Array(limit);
  for (let i = 0; i < limit; i++) {
    const e = decorated[i]!.entry;
    out[i] = [
      e.accountId,
      e.handle,
      e.code,
      e.label,
      e.macroRegion,
      provenanceToChar(e.provenance),
      e.locationAccurate === true ? 1 : e.locationAccurate === false ? 0 : -1,
      e.updatedAt,
      e.nextRefreshAt,
      e.negativeUntil ?? 0,
      e.lastFailureAt ?? 0,
      e.consecutiveFailures ?? 0,
    ];
  }
  return out;
}

export function decodeL1Tuples(tuples: CompactL1Tuple[]): L1GeoEntry[] {
  if (!Array.isArray(tuples)) return [];
  const out: L1GeoEntry[] = [];
  for (const t of tuples) {
    if (!Array.isArray(t) || t.length < 9) continue;
    const normCode = normalizeCountryCode(t[2]);
    const authRegion = getAuthoritativeRegionForCode(normCode);
    out.push({
      accountId: String(t[0] || ''),
      handle: String(t[1] || '').toLowerCase(),
      code: normCode,
      label: t[3] ?? null,
      macroRegion: authRegion ?? (normCode?.startsWith('RAW:') ? null : normalizeRegionId(t[4])),
      provenance: charToProvenance(t[5] || 'u'),
      locationAccurate: t[6] === 1 ? true : t[6] === 0 ? false : null,
      updatedAt: Number(t[7]) || 0,
      nextRefreshAt: Number(t[8]) || 0,
      negativeUntil: t[9] ? Number(t[9]) : null,
      lastFailureAt: t[10] ? Number(t[10]) : null,
      consecutiveFailures: Number(t[11]) || 0,
    });
  }
  return out;
}

export function hasActiveCountryRules(country: CountrySettings): boolean {
  return hasLocationExclusions(country) || country.unknownPolicy === 'hide';
}

interface CompiledCountryRules {
  hasExclusions: boolean;
  rulesActive: boolean;
  directExcludedSet: Set<string>;
  excludedSet: Set<string>;
  blockedRegionsSet: Set<string>;
  overlappingRegionsSet: Set<string>;
  requireConfirmed: boolean;
  lookupPlatform: boolean;
  hideUnknown: boolean;
  l0Blocks: Map<string, { reason: string; code: string; label: string | null } | null>;
}

const compiledRulesCache = new WeakMap<CountrySettings, { sig: string; compiled: CompiledCountryRules }>();
const REGION_LABEL_MAP = new Map(MACRO_REGIONS.map((r) => [r.id, r.label]));
const REGION_CODES_MAP = new Map(MACRO_REGIONS.map((r) => [r.id, getCountryCodesInRegion(r.id)]));

export function warmCountryRules(country: CountrySettings): void {
  compileCountryRules(country);
}

function compileCountryRules(country: CountrySettings): CompiledCountryRules {
  const sig = JSON.stringify([
    country.excludedCodes,
    country.blockedRegions,
    country.preferences,
    country.groups,
    country.unknownPolicy,
    country.filteringMode,
    country.requireConfirmedLocation,
    country.lookupPlatformMetadata,
  ]);
  const cached = compiledRulesCache.get(country);
  if (cached && cached.sig === sig) return cached.compiled;

  const effectiveSets = getEffectiveCountrySets(country);
  const directExcludedSet = effectiveSets.directExcludedCodes;
  const blockedRegionsSet = new Set<string>(effectiveSets.blockedRegions);
  // Expand every blocked region into all its constituent country codes so lookup never depends solely on cached geo.macroRegion
  const excludedSet = effectiveSets.effectiveExcludedCodes;
  const hasExclusions = blockedRegionsSet.size > 0 || excludedSet.size > 0;
  const overlappingRegionsSet = new Set<string>(blockedRegionsSet);
  if (hasExclusions) {
    for (const [regionId, codes] of REGION_CODES_MAP) {
      if (codes.some((code) => excludedSet.has(code))) {
        overlappingRegionsSet.add(regionId);
      }
    }
  }
  const compiled: CompiledCountryRules = {
    hasExclusions,
    rulesActive: hasExclusions || country.unknownPolicy === 'hide',
    directExcludedSet,
    excludedSet,
    blockedRegionsSet,
    overlappingRegionsSet,
    requireConfirmed: Boolean(country.requireConfirmedLocation),
    lookupPlatform: Boolean(country.lookupPlatformMetadata),
    hideUnknown: country.unknownPolicy === 'hide',
    l0Blocks: new Map(),
  };
  compiledRulesCache.set(country, { sig, compiled });
  return compiled;
}

function checkUmbrellaOverlap(
  codeOrLabel: string | null | undefined,
  rules: CompiledCountryRules,
): { umbrella: NonNullable<ReturnType<typeof resolveUmbrellaPlatformRegions>>; overlapsBlocked: boolean } | null {
  const umbrella = resolveUmbrellaPlatformRegions(codeOrLabel);
  if (!umbrella) return null;
  const overlapsBlocked = umbrella.countryCodes?.length
    ? umbrella.countryCodes.some((rawCode) => {
        const c = normalizeCountryCode(rawCode);
        if (!c) return false;
        if (rules.excludedSet.has(c)) return true;
        const country = getCountryByCode(c);
        return Boolean(country?.region && rules.blockedRegionsSet.has(country.region));
      })
    : umbrella.regions.some((r) => rules.blockedRegionsSet.has(r) || rules.overlappingRegionsSet.has(r));
  return { umbrella, overlapsBlocked };
}

function matchesExplicitLocationExclusion(
  code: string | null, region: string | null, umbrellaOverlaps: boolean | undefined, rules: CompiledCountryRules,
): boolean {
  return Boolean((region && rules.blockedRegionsSet.has(region)) ||
    (region && code?.startsWith('REG:') && rules.requireConfirmed && rules.overlappingRegionsSet.has(region)) ||
    (code && rules.excludedSet.has(code)) || umbrellaOverlaps);
}

// The stateless fallback/ranking path has no pending lookup state. In Smooth
// neutral mode a lack of confirmation is not a hard exclusion anywhere.
export function checkLocationBlock(
  geo: Parameters<typeof checkLocationRule>[0], country: CountrySettings,
): string | null {
  const reason = checkLocationRule(geo, country);
  if (!reason || country.filteringMode === 'strict' || country.unknownPolicy === 'hide') return reason;
  const rules = compileCountryRules(country);
  const raw = normalizeCountryCode(geo?.code);
  const code = raw && !raw.startsWith('RAW:') ? raw : null;
  const region = code ? getAuthoritativeRegionForCode(code) ??
    (code.startsWith('REG:') ? normalizeRegionId(geo?.macroRegion) : null) : null;
  return matchesExplicitLocationExclusion(code, region, raw?.startsWith('RAW:') ?
    checkUmbrellaOverlap(raw, rules)?.overlapsBlocked : false, rules) ? reason : null;
}

export function checkLocationRule(
  geo: Pick<L1GeoEntry, 'code' | 'label' | 'macroRegion' | 'provenance' | 'locationAccurate'> | null,
  country: CountrySettings,
): string | null {
  const rules = compileCountryRules(country);
  const rawCode = normalizeCountryCode(geo?.code);
  const code = rawCode && !rawCode.startsWith('RAW:') ? rawCode : null;
  const umbrellaCheck = rawCode?.startsWith('RAW:') ? checkUmbrellaOverlap(rawCode, rules) : null;
  // Derive authoritative region from ISO catalog rather than trusting stale/missing/wrong geo.macroRegion
  const authoritativeRegion = code
    ? code.startsWith('REG:')
      ? getAuthoritativeRegionForCode(code) ?? normalizeRegionId(geo?.macroRegion)
      : getAuthoritativeRegionForCode(code)
    : null;

  if (authoritativeRegion && rules.blockedRegionsSet.has(authoritativeRegion)) {
    return 'Blocked region: ' + (REGION_LABEL_MAP.get(authoritativeRegion) || authoritativeRegion);
  }
  if (code && rules.excludedSet.has(code)) {
    return 'Excluded country/region (' + (geo?.label || getCountryByCode(code)?.name || code) + ')';
  }
  if (!code && !umbrellaCheck && rules.hideUnknown) {
    return 'Unknown location hidden by preference';
  }
  if (!rules.requireConfirmed || !rules.hasExclusions) {
    if (umbrellaCheck?.overlapsBlocked) {
      return 'Broad region overlaps excluded country/region (' + umbrellaCheck.umbrella.label + ')';
    }
    return null;
  }
  const trusted = Boolean(
    geo &&
      geo.locationAccurate !== false &&
      (geo.provenance === 'platform_inferred' ||
        (!rules.lookupPlatform && geo.provenance === 'profile_self_reported')),
  );
  if (code?.startsWith('REG:') && authoritativeRegion && rules.overlappingRegionsSet.has(authoritativeRegion)) {
    return 'Broad region overlaps excluded country/region (' + (REGION_LABEL_MAP.get(authoritativeRegion) ?? authoritativeRegion) + ')';
  }
  if (trusted && code && getCountryByCode(code)) {
    return null;
  }
  if (
    trusted &&
    code?.startsWith('REG:') &&
    authoritativeRegion &&
    !rules.overlappingRegionsSet.has(authoritativeRegion) &&
    REGION_LABEL_MAP.has(authoritativeRegion)
  ) {
    return null;
  }
  if (trusted && umbrellaCheck) {
    if (!umbrellaCheck.overlapsBlocked) return null;
    return 'Broad region overlaps excluded country/region (' + umbrellaCheck.umbrella.label + ')';
  }
  if (umbrellaCheck?.overlapsBlocked) {
    return 'Broad region overlaps excluded country/region (' + umbrellaCheck.umbrella.label + ')';
  }
  return 'Location could not be cleared against your country and region blocks';
}

function l1Rank(e: L1GeoEntry): number {
  return e.provenance === 'platform_inferred' ? 2 : e.provenance === 'profile_self_reported' ? 1 : 0;
}

function pickBetterL1(a: L1GeoEntry | undefined, b: L1GeoEntry): L1GeoEntry {
  if (!a) return b;
  const ra = l1Rank(a);
  const rb = l1Rank(b);
  if (rb !== ra) return rb > ra ? b : a;
  const aCode = a.code ? 1 : 0;
  const bCode = b.code ? 1 : 0;
  if (bCode !== aCode) return bCode > aCode ? b : a;
  if (b.updatedAt !== a.updatedAt) return b.updatedAt > a.updatedAt ? b : a;
  const aNum = NUMERIC_ID_RE.test(a.accountId) ? 1 : 0;
  const bNum = NUMERIC_ID_RE.test(b.accountId) ? 1 : 0;
  if (bNum !== aNum) return bNum > aNum ? b : a;
  return b;
}

export class L1CountryCache {
  private readonly maxEntries: number;
  private readonly byId = new Map<string, L1GeoEntry>();
  private readonly byHandle = new Map<string, L1GeoEntry>();
  private readonly handleById = new Map<string, string>();
  private readonly pendingHandles = new Map<string, number>();
  private protectedRules: CompiledCountryRules | null = null;

  constructor(maxEntries = 10_000) {
    this.maxEntries = maxEntries;
  }

  setProtectedCountry(country: CountrySettings): void {
    this.protectedRules = compileCountryRules(country);
  }

  get size(): number {
    return Math.max(this.byId.size, this.byHandle.size);
  }

  clear(): void {
    this.byId.clear();
    this.byHandle.clear();
    this.handleById.clear();
    this.pendingHandles.clear();
  }

  values(): L1GeoEntry[] {
    const merged = new Map<string, L1GeoEntry>();
    for (const [id, entry] of this.byId) merged.set(id, entry);
    for (const [handle, entry] of this.byHandle) {
      const key = entry.accountId || `@${handle}`;
      if (!merged.has(key)) merged.set(key, entry);
    }
    return Array.from(merged.values());
  }

  hydrate(entries: L1GeoEntry[]): void {
    for (const entry of entries) this.set(entry);
  }

  set(raw: L1GeoEntry): L1GeoEntry {
    const handle = String(raw.handle || '').toLowerCase();
    const normCode = normalizeCountryCode(raw.code);
    const authRegion = getAuthoritativeRegionForCode(normCode);
    const entry: L1GeoEntry = {
      ...raw,
      handle,
      code: normCode,
      macroRegion: authRegion ?? (normCode?.startsWith('RAW:') ? null : normalizeRegionId(raw.macroRegion)),
    };

    if (entry.accountId) {
      const prevHandle = this.handleById.get(entry.accountId);
      if (prevHandle && prevHandle !== handle && handle) {
        const mapped = this.byHandle.get(prevHandle);
        if (mapped && mapped.accountId === entry.accountId) {
          this.byHandle.delete(prevHandle);
        }
        this.pendingHandles.delete(prevHandle);
      }

      // Reconcile any synthetic `handle:<handle>` entry before writing numeric ID record
      let existing = this.byId.get(entry.accountId);
      if (NUMERIC_ID_RE.test(entry.accountId) && handle) {
        const syntheticKey = `handle:${handle}`;
        const synById = this.byId.get(syntheticKey);
        const synAlias = this.byHandle.get(handle);
        const synEntry = synById || (synAlias?.accountId === syntheticKey ? synAlias : undefined);
        if (synEntry) {
          existing = pickBetterL1(existing, { ...synEntry, accountId: entry.accountId });
          this.byId.delete(syntheticKey);
        }
      }

      const chosen = pickBetterL1(existing, entry);
      this.byId.delete(entry.accountId);
      this.byId.set(entry.accountId, chosen);
      if (chosen.handle) {
        const existingAlias = this.byHandle.get(chosen.handle);
        if (!existingAlias) {
          this.handleById.set(chosen.accountId, chosen.handle);
          this.byHandle.set(chosen.handle, chosen);
        } else if (
          NUMERIC_ID_RE.test(chosen.accountId) &&
          NUMERIC_ID_RE.test(existingAlias.accountId) &&
          existingAlias.accountId !== chosen.accountId
        ) {
          // Only reassign @handle to a different numeric account if incoming observation is at least as fresh
          if (chosen.updatedAt >= existingAlias.updatedAt) {
            if (this.handleById.get(existingAlias.accountId) === chosen.handle) {
              this.handleById.delete(existingAlias.accountId);
            }
            this.handleById.set(chosen.accountId, chosen.handle);
            this.byHandle.delete(chosen.handle);
            this.byHandle.set(chosen.handle, chosen);
          }
        } else {
          const mergedAlias = pickBetterL1(existingAlias, chosen);
          this.byHandle.delete(chosen.handle);
          this.byHandle.set(chosen.handle, mergedAlias);
          this.handleById.set(chosen.accountId, chosen.handle);
        }
        if (NUMERIC_ID_RE.test(chosen.accountId)) {
          this.byId.delete(`handle:${chosen.handle}`);
        }
      }
      if (handle) this.pendingHandles.delete(handle);
      this.enforceLimit();
      return chosen;
    }

    if (handle) {
      const existingAlias = this.byHandle.get(handle);
      const chosen = pickBetterL1(existingAlias, entry);
      this.byHandle.delete(handle);
      this.byHandle.set(handle, chosen);
      this.pendingHandles.delete(handle);
      this.enforceLimit();
      return chosen;
    }

    this.enforceLimit();
    return entry;
  }

  setFromGeoMetadata(geo: GeoMetadata): L1GeoEntry {
    return this.set(toL1GeoEntry(geo));
  }

  markPending(handle: string, now = Date.now()): void {
    const norm = handle.toLowerCase();
    if (VALID_HANDLE_RE.test(norm)) {
      this.pendingHandles.set(norm, now);
      if (this.pendingHandles.size > 1000) {
        this.pendingHandles.delete(this.pendingHandles.keys().next().value!);
      }
    }
  }

  clearPending(handle: string): void {
    this.pendingHandles.delete(handle.toLowerCase());
  }

  isPending(handle: string, now = Date.now()): boolean {
    if (this.pendingHandles.size === 0) return false;
    const norm = handle.toLowerCase();
    const ts = this.pendingHandles.get(norm);
    if (!ts) return false;
    if (now - ts > 45_000) {
      this.pendingHandles.delete(norm);
      return false;
    }
    return true;
  }

  /** Fast O(1) read without mutating LRU order. */
  peek(accountId?: string | null, handle?: string | null): L1GeoEntry | null {
    const id = accountId ? String(accountId) : '';
    const normHandle = handle ? handle.toLowerCase() : '';
    const byPrimary = id ? this.byId.get(id) : undefined;
    const bySecondary = normHandle ? this.byHandle.get(normHandle) : undefined;
    if (
      bySecondary &&
      NUMERIC_ID_RE.test(bySecondary.accountId) &&
      NUMERIC_ID_RE.test(id) &&
      bySecondary.accountId !== id
    ) {
      return byPrimary ?? null;
    }
    if (byPrimary && bySecondary) return pickBetterL1(byPrimary, bySecondary);
    return byPrimary ?? bySecondary ?? null;
  }

  get(accountId?: string | null, handle?: string | null): L1GeoEntry | null {
    const id = accountId ? String(accountId) : '';
    const normHandle = handle ? handle.toLowerCase() : '';
    const byPrimary = id ? this.byId.get(id) : undefined;
    const bySecondary = normHandle ? this.byHandle.get(normHandle) : undefined;
    if (
      bySecondary &&
      NUMERIC_ID_RE.test(bySecondary.accountId) &&
      NUMERIC_ID_RE.test(id) &&
      bySecondary.accountId !== id
    ) {
      if (byPrimary) this.touchId(byPrimary.accountId, byPrimary);
      return byPrimary ?? null;
    }
    if (byPrimary && bySecondary) {
      const best = pickBetterL1(byPrimary, bySecondary);
      this.touchId(best.accountId, best);
      if (best.handle) this.touchHandle(best.handle, best);
      return best;
    }
    const found = byPrimary ?? bySecondary ?? null;
    if (found) {
      if (byPrimary) this.touchId(byPrimary.accountId, byPrimary);
      if (bySecondary && normHandle) this.touchHandle(normHandle, bySecondary);
    }
    return found;
  }

  private touchId(id: string, entry: L1GeoEntry): void {
    this.byId.delete(id);
    this.byId.set(id, entry);
  }

  private touchHandle(handle: string, entry: L1GeoEntry): void {
    this.byHandle.delete(handle);
    this.byHandle.set(handle, entry);
  }

  classify(
    accountId: string | null | undefined,
    handle: string | null | undefined,
    country: CountrySettings,
    now = Date.now(),
  ): CountryClassification {
    const normHandle = handle ? handle.toLowerCase() : '';
    const entry = this.get(accountId, normHandle);
    const rules = compileCountryRules(country);
    if (rules.rulesActive) this.protectedRules = rules;

    if (!rules.rulesActive) {
      return {
        status: entry?.provenance === 'platform_inferred' && entry.nextRefreshAt > now ? 'allowed' : 'unknown',
        entry,
        reason: null,
        needsLookup: false,
      };
    }

    const validHandle = Boolean(normHandle && VALID_HANDLE_RE.test(normHandle) && normHandle !== 'unknown');
    const canLookup = Boolean(rules.lookupPlatform && validHandle);

    if (!entry) {
      const pending = validHandle && this.isPending(normHandle, now);
      return {
        status: pending ? 'pending' : 'unknown',
        entry: null,
        reason: checkLocationRule(null, country),
        needsLookup: canLookup && !pending,
      };
    }

    const isNegativelyCached = Boolean(entry.negativeUntil && entry.negativeUntil > now);
    const isFreshPlatform = entry.provenance === 'platform_inferred' && entry.nextRefreshAt > now;
    const isStalePlatform = entry.provenance === 'platform_inferred' && entry.nextRefreshAt <= now;
    const failureCooldownMs = entry.consecutiveFailures > 0
      ? Math.min(15 * 60_000, 15_000 * 2 ** Math.min(entry.consecutiveFailures - 1, 6))
      : 0;
    const isTempFailed = Boolean(
      entry.lastFailureAt && entry.lastFailureAt + failureCooldownMs > now,
    );

    const ruleReason = checkLocationRule(entry, country);
    const normCode = normalizeCountryCode(entry.code);
    const code = normCode && !normCode.startsWith('RAW:') ? normCode : null;
    const authRegion = code ? getAuthoritativeRegionForCode(code) ??
      (code.startsWith('REG:') ? normalizeRegionId(entry.macroRegion) : null) : null;
    const umbrellaCheck = normCode?.startsWith('RAW:') ? checkUmbrellaOverlap(normCode, rules) : null;
    const isExplicitCountryOrRegionBlock = matchesExplicitLocationExclusion(code, authRegion, umbrellaCheck?.overlapsBlocked, rules);

    // Explicitly excluded country/region or un-clearable overlapping region stays blocked even while stale/re-verifying
    if (ruleReason) {
      if (isExplicitCountryOrRegionBlock) {
        return {
          status: 'excluded',
          entry,
          reason: ruleReason,
          needsLookup: canLookup && !isFreshPlatform && !isNegativelyCached && !isTempFailed && !this.isPending(normHandle, now),
        };
      }
      if (entry.provenance === 'platform_inferred' && (code || umbrellaCheck || isFreshPlatform && normCode?.startsWith('RAW:'))) {
        // A platform label may be marked inaccurate or too broad to clear the rules.
        // Apply the uncertainty policy; only explicit matches above are exclusions.
        return {
          status: 'unavailable',
          entry,
          reason: ruleReason,
          needsLookup: canLookup && !isFreshPlatform && !isNegativelyCached && !isTempFailed && !this.isPending(normHandle, now),
        };
      }
      if (validHandle && this.isPending(normHandle, now)) {
        return { status: 'pending', entry, reason: ruleReason, needsLookup: false };
      }
      if (isNegativelyCached) {
        return { status: 'unavailable', entry, reason: ruleReason, needsLookup: false };
      }
      if (isTempFailed) {
        return { status: 'temp_failure', entry, reason: ruleReason, needsLookup: false };
      }
      if (isStalePlatform) {
        return { status: 'stale', entry, reason: ruleReason, needsLookup: canLookup };
      }
      return {
        status: 'unknown',
        entry,
        reason: ruleReason,
        needsLookup: canLookup,
      };
    }

    // Passed rule check
    if (isStalePlatform) {
      return {
        status: 'stale',
        entry,
        reason: null,
        needsLookup: canLookup && !isNegativelyCached && !isTempFailed && !this.isPending(normHandle, now),
      };
    }
    if (entry.provenance === 'platform_inferred' || (!country.lookupPlatformMetadata && entry.provenance === 'profile_self_reported')) {
      return {
        status: 'allowed',
        entry,
        reason: null,
        needsLookup: false,
      };
    }
    // Self-reported or unknown passed because requireConfirmedLocation=false and unknownPolicy!='hide'
    if (validHandle && this.isPending(normHandle, now)) {
      return { status: 'pending', entry, reason: null, needsLookup: false };
    }
    if (isNegativelyCached) {
      return { status: 'unavailable', entry, reason: null, needsLookup: false };
    }
    if (isTempFailed) {
      return { status: 'temp_failure', entry, reason: null, needsLookup: false };
    }
    return {
      status: 'unknown',
      entry,
      reason: null,
      needsLookup: canLookup,
    };
  }

  private enforceLimit(): void {
    const now = Date.now();
    if (this.byId.size > this.maxEntries) {
      const targetSize = this.maxEntries >= 200
        ? Math.max(100, this.maxEntries - Math.floor(this.maxEntries * 0.05))
        : this.maxEntries;
      let toEvict = this.byId.size - targetSize;
      for (let tier = 0; tier <= 3 && toEvict > 0; tier++) {
        for (const [key, entry] of this.byId) {
          if (toEvict <= 0) break;
          if (l1RetentionTier(entry, this.protectedRules, now) !== tier) continue;
          this.byId.delete(key);
          toEvict--;
          if (entry.handle) {
            const alias = this.byHandle.get(entry.handle);
            if (alias?.accountId === key) this.byHandle.delete(entry.handle);
            this.handleById.delete(key);
          }
        }
      }
    }
    if (this.byHandle.size > this.maxEntries) {
      const targetSize = this.maxEntries >= 200
        ? Math.max(100, this.maxEntries - Math.floor(this.maxEntries * 0.05))
        : this.maxEntries;
      let toEvict = this.byHandle.size - targetSize;
      for (let tier = 0; tier <= 3 && toEvict > 0; tier++) {
        for (const [hKey, entry] of this.byHandle) {
          if (toEvict <= 0) break;
          if (l1RetentionTier(entry, this.protectedRules, now) !== tier) continue;
          this.byHandle.delete(hKey);
          toEvict--;
        }
      }
    }
  }
}

export interface BatchPostAuthors {
  id: string;
  isPromoted?: boolean;
  authors: Array<{ id: string; handle: string }>;
}

export type PreRenderVerdict = 'allow' | 'block_ad' | 'block_account' | 'block_country' | 'withhold_strict';

export interface MatchedBlockedAuthor {
  handle: string;
  code: string | null;
  label: string | null;
  provenance: GeoProvenance;
}

function isL0CodeWithRules(code: string | null | undefined, rules: CompiledCountryRules): string | null {
  if (!rules.hasExclusions || !code) return null;
  const norm = normalizeCountryCode(code);
  if (!norm) return null;
  if (norm.startsWith('RAW:')) {
    return checkUmbrellaOverlap(norm, rules)?.overlapsBlocked ? norm : null;
  }
  if (rules.excludedSet.has(norm)) return norm;
  const region = getAuthoritativeRegionForCode(norm);
  return region && rules.blockedRegionsSet.has(region) ? norm : null;
}

export function isL0CodeExcluded(code: string | null | undefined, country: CountrySettings): boolean {
  return Boolean(isL0CodeWithRules(code, compileCountryRules(country)));
}

export function isL0EligibleBlockedEntry(
  entry: Pick<L1GeoEntry, 'accountId' | 'code' | 'provenance'>,
  country: CountrySettings,
): string | null {
  if (!NUMERIC_ID_RE.test(entry.accountId)) return null;
  // Lookup cooldown fields (negativeUntil/lastFailureAt) never invalidate confirmed platform_inferred verification
  if (entry.provenance !== 'platform_inferred') return null;
  return isL0CodeWithRules(entry.code, compileCountryRules(country));
}

function getL0BlockWithRules(
  code: string,
  rules: CompiledCountryRules,
  country: CountrySettings,
): { reason: string; code: string; label: string | null } | null {
  const cached = rules.l0Blocks.get(code);
  if (cached !== undefined) return cached;
  const norm = isL0CodeWithRules(code, rules);
  if (!norm) {
    rules.l0Blocks.set(code, null);
    return null;
  }
  const authRegion = getAuthoritativeRegionForCode(norm);
  const label = norm.startsWith('RAW:')
    ? resolveUmbrellaPlatformRegions(norm)?.label || norm.slice(4)
    : norm.startsWith('REG:')
    ? (authRegion ? REGION_LABEL_MAP.get(authRegion) : null) || norm.slice(4)
    : getCountryByCode(norm)?.name || norm;
  const reason =
    checkLocationRule(
      {
        code: norm,
        label,
        macroRegion: authRegion,
        provenance: 'platform_inferred',
        locationAccurate: true,
      },
      country,
    ) || 'Excluded country/region (' + (label || norm) + ')';
  const desc = { reason, code: norm, label };
  rules.l0Blocks.set(code, desc);
  if (norm !== code) rules.l0Blocks.set(norm, desc);
  return desc;
}

export function describeL0Block(
  code: string,
  country: CountrySettings,
): { reason: string; code: string; label: string | null } {
  const rules = compileCountryRules(country);
  const resolved = getL0BlockWithRules(code, rules, country);
  if (resolved) return resolved;
  const norm = normalizeCountryCode(code) || code;
  const authRegion = getAuthoritativeRegionForCode(norm);
  const label = getCountryByCode(norm)?.name || norm;
  return { reason: 'Excluded country/region (' + (label || norm) + ')', code: norm, label };
}

/**
 * Lightweight bounded L0 blocked-identity memory layer mapping verified excluded numeric
 * account IDs -> normalized location code. Recomputed dynamically from persistent country
 * metadata and current effective exclusions; never stores irreversible account blocks.
 */
export class L0BlockedAccounts {
  private readonly maxEntries: number;
  private readonly blockedIds = new Map<string, string>();

  constructor(maxEntries = 50_000) {
    this.maxEntries = maxEntries;
  }

  get size(): number {
    return this.blockedIds.size;
  }

  clear(): void {
    this.blockedIds.clear();
  }

  get(accountId?: string | null): string | null {
    if (!accountId || !this.blockedIds.size) return null;
    return this.blockedIds.get(accountId) ?? null;
  }

  has(accountId?: string | null): boolean {
    return Boolean(accountId && this.blockedIds.size > 0 && this.blockedIds.has(accountId));
  }

  delete(accountId?: string | null): void {
    if (accountId) this.blockedIds.delete(accountId);
  }

  updateFromEntry(entry: L1GeoEntry, country: CountrySettings): void {
    if (!NUMERIC_ID_RE.test(entry.accountId)) return;
    const code = isL0EligibleBlockedEntry(entry, country);
    if (!code) {
      this.blockedIds.delete(entry.accountId);
      return;
    }
    this.setPair(entry.accountId, code);
  }

  setPair(accountId: string, code: string): void {
    if (!NUMERIC_ID_RE.test(accountId) || !code) return;
    this.blockedIds.delete(accountId);
    this.blockedIds.set(accountId, code);
    while (this.blockedIds.size > this.maxEntries) {
      this.blockedIds.delete(this.blockedIds.keys().next().value!);
    }
  }

  recompute(
    country: CountrySettings,
    l1Cache?: L1CountryCache,
    authoritativePairs?: Array<[string, string]>,
  ): void {
    if (!compileCountryRules(country).hasExclusions) {
      this.blockedIds.clear();
      return;
    }
    for (const [id, code] of this.blockedIds) {
      if (!isL0CodeExcluded(code, country)) {
        this.blockedIds.delete(id);
      }
    }
    if (authoritativePairs?.length) {
      for (const [id, rawCode] of authoritativePairs) {
        const norm = normalizeCountryCode(rawCode);
        if (norm && isL0CodeExcluded(norm, country)) {
          this.setPair(id, norm);
        }
      }
    }
    if (l1Cache) {
      for (const entry of l1Cache.values()) {
        this.updateFromEntry(entry, country);
      }
    }
  }

  hydratePairs(pairs: Array<[string, string]>, country: CountrySettings, replace = false): void {
    if (replace) this.blockedIds.clear();
    if (!compileCountryRules(country).hasExclusions) {
      this.blockedIds.clear();
      return;
    }
    for (const [id, rawCode] of pairs) {
      const norm = normalizeCountryCode(rawCode);
      if (norm && isL0CodeExcluded(norm, country)) {
        this.setPair(id, norm);
      }
    }
  }

  exportPairs(limit = this.maxEntries): Array<[string, string]> {
    if (this.blockedIds.size <= limit) return Array.from(this.blockedIds.entries());
    const entries = Array.from(this.blockedIds.entries());
    return entries.slice(entries.length - limit);
  }
}

export function evaluatePostPreRender(
  post: BatchPostAuthors,
  config: PreRenderFilterConfig,
  cache: L1CountryCache,
  now = Date.now(),
  l0?: L0BlockedAccounts | null,
): {
  verdict: PreRenderVerdict;
  reason: string | null;
  matchedAuthor?: MatchedBlockedAuthor;
  unknownAuthors: Array<{ id: string; handle: string }>;
  staleAuthors: Array<{ id: string; handle: string }>;
  cacheHits: number;
  cacheMisses: number;
} {
  if (!config.filterEnabled) {
    return { verdict: 'allow', reason: null, unknownAuthors: [], staleAuthors: [], cacheHits: 0, cacheMisses: 0 };
  }
  if (config.hideAdsPromotions && post.isPromoted) {
    return { verdict: 'block_ad', reason: 'Paid ad on X', unknownAuthors: [], staleAuthors: [], cacheHits: 0, cacheMisses: 0 };
  }
  const primaryHandle = (post.authors[0]?.handle || '').toLowerCase();
  if (
    primaryHandle &&
    (config.blockedHandles.includes(primaryHandle) || config.blockedOverrideHandles.includes(primaryHandle))
  ) {
    return { verdict: 'block_account', reason: 'Blocked account @' + primaryHandle, unknownAuthors: [], staleAuthors: [], cacheHits: 0, cacheMisses: 0 };
  }

  const rules = compileCountryRules(config.country);
  if (!rules.rulesActive) {
    return { verdict: 'allow', reason: null, unknownAuthors: [], staleAuthors: [], cacheHits: 0, cacheMisses: 0 };
  }

  const mode: CountryFilteringMode = config.country.filteringMode ?? 'smooth';
  const unknownAuthors: Array<{ id: string; handle: string }> = [];
  const staleAuthors: Array<{ id: string; handle: string }> = [];
  let hasUnresolved = false;
  let unresolvedReason: string | null = null;
  let cacheHits = 0;
  let cacheMisses = 0;

  const isInCooldown = (entry: L1GeoEntry | null | undefined): boolean => {
    if (!entry) return false;
    if (entry.negativeUntil && entry.negativeUntil > now) return true;
    if (!entry.lastFailureAt || entry.consecutiveFailures <= 0) return false;
    const cooldownMs = Math.min(15 * 60_000, 15_000 * 2 ** Math.min(entry.consecutiveFailures - 1, 6));
    return entry.lastFailureAt + cooldownMs > now;
  };

  for (const author of post.authors) {
    const authorHandle = (author.handle || '').toLowerCase();

    // L0 fast-path: O(1) numeric-ID exclusion check above L1/L2 (skipped when no exclusions active)
    if (l0 && rules.hasExclusions && NUMERIC_ID_RE.test(author.id)) {
      const l0Code = l0.get(author.id);
      if (l0Code) {
        const desc = getL0BlockWithRules(l0Code, rules, config.country);
        if (desc) {
          const l1Entry = cache.peek(author.id, authorHandle || null);
          const staleHandle = authorHandle || l1Entry?.handle || '';
          const isStaleOrEvicted = !l1Entry || l1Entry.nextRefreshAt <= now;
          if (
            isStaleOrEvicted &&
            rules.lookupPlatform &&
            staleHandle &&
            VALID_HANDLE_RE.test(staleHandle) &&
            staleHandle !== 'unknown' &&
            !isInCooldown(l1Entry) &&
            !cache.isPending(staleHandle, now)
          ) {
            staleAuthors.push({ id: author.id, handle: staleHandle });
          }
          const suffix = authorHandle && primaryHandle && authorHandle !== primaryHandle ? ` (@${authorHandle})` : '';
          cacheHits++;
          return {
            verdict: 'block_country',
            reason: desc.reason + suffix,
            matchedAuthor: {
              handle: staleHandle || author.id,
              code: desc.code,
              label: desc.label,
              provenance: 'platform_inferred',
            },
            unknownAuthors: [],
            staleAuthors,
            cacheHits,
            cacheMisses,
          };
        }
      }
    }

    const cls = cache.classify(author.id, authorHandle, config.country, now);
    if (cls.status === 'allowed' || cls.status === 'excluded' || cls.status === 'unavailable') cacheHits++;
    else cacheMisses++;
    if (cls.status === 'excluded') {
      const resolvedHandle = authorHandle || cls.entry?.handle || '';
      if (cls.needsLookup && VALID_HANDLE_RE.test(resolvedHandle)) {
        staleAuthors.push({ id: cls.entry?.accountId || author.id, handle: resolvedHandle });
      }
      const suffix = authorHandle && primaryHandle && authorHandle !== primaryHandle ? ` (@${authorHandle})` : '';
      return {
        verdict: 'block_country',
        reason: (cls.reason || 'Excluded country/region') + suffix,
        matchedAuthor: {
          handle: resolvedHandle || author.id,
          code: cls.entry?.code ?? null,
          label: cls.entry?.label ?? null,
          provenance: cls.entry?.provenance ?? 'unknown',
        },
        unknownAuthors: [],
        staleAuthors,
        cacheHits,
        cacheMisses,
      };
    }
    if (cls.needsLookup && VALID_HANDLE_RE.test(authorHandle)) {
      unknownAuthors.push({ id: author.id, handle: authorHandle });
    }
    if (cls.status !== 'allowed') {
      // Check if unavailable/unknown/pending/temp_failure/stale must be withheld in strict mode
      if (mode === 'strict') {
        if (cls.status === 'unavailable' && cls.reason) {
          // Confirmed unavailable and policy blocks unknown/requires confirmed
          return {
            verdict: 'block_country',
            reason: cls.reason + (authorHandle && primaryHandle && authorHandle !== primaryHandle ? ` (@${authorHandle})` : ''),
            matchedAuthor: {
              handle: authorHandle || cls.entry?.handle || author.id,
              code: cls.entry?.code ?? null,
              label: cls.entry?.label ?? null,
              provenance: cls.entry?.provenance ?? 'unknown',
            },
            unknownAuthors: [],
            staleAuthors,
            cacheHits,
            cacheMisses,
          };
        }
        // If stale but previously confirmed allowed, allow smoothly in strict mode while refreshing in background
        if (cls.status === 'stale' && !cls.reason) {
          continue;
        }
        hasUnresolved = true;
        unresolvedReason = unresolvedReason || cls.reason;
      } else {
        // Smooth mode: if unavailable & unknownPolicy === 'hide' (not just pending lookup), hide it;
        // otherwise let unknown pass while async L3 verifies.
        if (cls.status === 'unavailable' && config.country.unknownPolicy === 'hide') {
          return {
            verdict: 'block_country',
            reason: cls.reason || 'Unknown location hidden by preference',
            matchedAuthor: {
              handle: authorHandle || cls.entry?.handle || author.id,
              code: cls.entry?.code ?? null,
              label: cls.entry?.label ?? null,
              provenance: cls.entry?.provenance ?? 'unknown',
            },
            unknownAuthors: [],
            staleAuthors,
            cacheHits,
            cacheMisses,
          };
        }
      }
    }
  }

  if (mode === 'strict' && hasUnresolved) {
    return {
      verdict: 'withhold_strict',
      reason: unresolvedReason || 'Awaiting country verification',
      unknownAuthors,
      staleAuthors,
      cacheHits,
      cacheMisses,
    };
  }

  return { verdict: 'allow', reason: null, unknownAuthors, staleAuthors, cacheHits, cacheMisses };
}
