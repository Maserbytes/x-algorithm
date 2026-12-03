import { describe, expect, it, vi } from 'vitest';
import {
  L0BlockedAccounts,
  L1CountryCache,
  evaluatePostPreRender,
  extractPreRenderConfig,
  isL0EligibleBlockedEntry,
  toL1GeoEntry,
} from '../src/geo/country-cache';
import { buildGeoMetadata, reconcileGeoMetadata } from '../src/geo/countries';
import { GeoLookupScheduler } from '../src/geo/lookup-scheduler';
import { createDefaultPreferences } from '../src/presets/defaults';

describe('L0 Correctness and Cache Consistency Audit', () => {
  it('surfaces expired/evicted L0 blocked accounts for bounded low-priority refresh and invalidates L0 on IN -> JP and JP -> IN', () => {
    const now = 1_770_000_000_000;
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];
    prefs.country.lookupPlatformMetadata = true;
    const cfg = extractPreRenderConfig(prefs, 1);

    const l1 = new L1CountryCache(100);
    const l0 = new L0BlockedAccounts(100);

    // Expired excluded account present in L1 + L0
    const expiredIn = {
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '1001', handle: 'expired_in', platformLocation: 'India', locationAccurate: true, observedAt: now - 10 * 86_400_000 })),
      updatedAt: now - 10 * 86_400_000,
      nextRefreshAt: now - 1_000,
    };
    l1.set(expiredIn);
    l0.updateFromEntry(expiredIn, prefs.country);

    // Fresh excluded account present in L1 + L0 (must NOT revalidate)
    const freshIn = {
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '1002', handle: 'fresh_in', platformLocation: 'India', locationAccurate: true, observedAt: now })),
      updatedAt: now,
      nextRefreshAt: now + 7 * 86_400_000,
    };
    l1.set(freshIn);
    l0.updateFromEntry(freshIn, prefs.country);

    const staleEval = evaluatePostPreRender({ id: 'p1', authors: [{ id: '1001', handle: 'expired_in' }] }, cfg, l1, now, l0);
    expect(staleEval.verdict).toBe('block_country');
    expect(staleEval.unknownAuthors).toEqual([]);
    expect((staleEval as any).staleAuthors).toEqual([{ id: '1001', handle: 'expired_in' }]);

    const freshEval = evaluatePostPreRender({ id: 'p2', authors: [{ id: '1002', handle: 'fresh_in' }] }, cfg, l1, now, l0);
    expect(freshEval.verdict).toBe('block_country');
    expect((freshEval as any).staleAuthors).toEqual([]);

    // IN -> JP invalidates L0 and allows subsequent evaluation
    const updatedJp = {
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '1001', handle: 'expired_in', platformLocation: 'Japan', locationAccurate: true })),
      updatedAt: now + 100,
      nextRefreshAt: now + 7 * 86_400_000,
    };
    const chosenJp = l1.set(updatedJp);
    l0.updateFromEntry(chosenJp, prefs.country);
    expect(l0.has('1001')).toBe(false);
    expect(evaluatePostPreRender({ id: 'p3', authors: [{ id: '1001', handle: 'expired_in' }] }, cfg, l1, now + 100, l0).verdict).toBe('allow');

    // JP -> IN populates L0 and blocks subsequent evaluation
    const updatedBackIn = {
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '1001', handle: 'expired_in', platformLocation: 'India', locationAccurate: true })),
      updatedAt: now + 200,
      nextRefreshAt: now + 7 * 86_400_000,
    };
    const chosenIn = l1.set(updatedBackIn);
    l0.updateFromEntry(chosenIn, prefs.country);
    expect(l0.get('1001')).toBe('IN');
    expect(evaluatePostPreRender({ id: 'p4', authors: [{ id: '1001', handle: 'expired_in' }] }, cfg, l1, now + 200, l0).verdict).toBe('block_country');
  });

  it('preserves blocked-account protection in L0 and L1 even when negativeUntil/failure cooldowns are set on confirmed platform metadata', () => {
    const now = 1_770_000_000_000;
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = [];
    prefs.country.blockedRegions = ['south_asia'];

    const confirmedWithFailureCooldown = {
      accountId: '2001',
      handle: 'failed_refresh_lk',
      code: 'LK',
      label: 'Sri Lanka',
      macroRegion: 'south_asia',
      provenance: 'platform_inferred' as const,
      locationAccurate: true,
      updatedAt: now - 8 * 86_400_000,
      nextRefreshAt: now - 1_000,
      negativeUntil: now + 6 * 3600_000,
      lastFailureAt: now,
      consecutiveFailures: 2,
    };

    expect(isL0EligibleBlockedEntry(confirmedWithFailureCooldown, prefs.country)).toBe('LK');
    const l0 = new L0BlockedAccounts(100);
    l0.updateFromEntry(confirmedWithFailureCooldown, prefs.country);
    expect(l0.get('2001')).toBe('LK');

    const l1 = new L1CountryCache(100);
    l1.set(confirmedWithFailureCooldown);
    expect(l1.classify('2001', 'failed_refresh_lk', prefs.country, now)).toMatchObject({
      status: 'excluded',
      needsLookup: false,
    });
  });

  it('makes L1/L0 reconciliation authoritative against rejected updates, delayed timestamps, and handle reassignments', () => {
    const now = 1_770_000_000_000;
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];

    // Delayed older timeline observation must not overwrite newer AboutAccountQuery
    const liveJp = buildGeoMetadata({
      accountId: '3001',
      handle: 'delayed_test',
      platformLocation: 'Japan',
      locationAccurate: true,
      observedAt: now,
    });
    const delayedIn = buildGeoMetadata({
      accountId: '3001',
      handle: 'delayed_test',
      platformLocation: 'India',
      locationAccurate: true,
      observedAt: now - 10_000,
    });
    expect(reconcileGeoMetadata(delayedIn, liveJp).code).toBe('JP');

    // Rejected L1 update must not corrupt L0 via return value of l1.set()
    const l1 = new L1CountryCache(100);
    const l0 = new L0BlockedAccounts(100);
    const newerJp = toL1GeoEntry(liveJp);
    l0.updateFromEntry(l1.set(newerJp), prefs.country);
    expect(l0.has('3001')).toBe(false);

    const olderIn = toL1GeoEntry(delayedIn);
    const acceptedAfterStale = l1.set(olderIn);
    expect(acceptedAfterStale.code).toBe('JP');
    l0.updateFromEntry(acceptedAfterStale, prefs.country);
    expect(l0.has('3001')).toBe(false);

    // Handle reassignment: old numeric ID delayed packet must not reclaim reassigned @handle in byHandle
    const newOwner = {
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '4002', handle: 'reassigned_h', platformLocation: 'Japan', locationAccurate: true, observedAt: now })),
      updatedAt: now,
      nextRefreshAt: now + 7 * 86_400_000,
    };
    const oldOwnerStale = {
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '4001', handle: 'reassigned_h', platformLocation: 'India', locationAccurate: true, observedAt: now - 5_000 })),
      updatedAt: now - 5_000,
      nextRefreshAt: now + 86_400_000,
    };
    l1.set(newOwner);
    l1.set(oldOwnerStale);
    expect(l1.get(null, 'reassigned_h')?.accountId).toBe('4002');
    expect(l1.get('4001', null)?.code).toBe('IN');
  });

  it('bounds low-priority stale revalidation in GeoLookupScheduler behind viewport/batch unknowns and tight budgets', async () => {
    let clock = 1_770_000_000_000;
    const executed: string[] = [];
    const scheduler = new GeoLookupScheduler({
      minIntervalMs: 0,
      rollingShortLimit: 10,
      rollingLongLimit: 45,
      now: () => clock,
      random: () => 0.5,
      execute: async (handle) => {
        executed.push(handle);
        return { ok: true, status: 200, about: { accountId: '99', handle, accountBasedIn: 'Japan', locationAccurate: true } };
      },
      onOutcome: () => {},
    });

    scheduler.enqueue([
      { handle: 'stale_1', priority: 'stale' as any, tabId: 1, generation: 1 },
      { handle: 'batch_1', priority: 'batch', tabId: 1, generation: 1 },
      { handle: 'view_1', priority: 'viewport', tabId: 1, generation: 1 },
    ]);

    await vi.waitFor(() => expect(executed.length).toBe(3), { timeout: 2000 });
    expect(executed).toEqual(['view_1', 'batch_1', 'stale_1']);

    // When rolling short budget reaches >= 50% (5+ of 10), stale lookups pause while viewport still runs
    const nowUsed = scheduler.stats().shortWindowUsed;
    for (let i = nowUsed; i < 6; i++) {
      scheduler.enqueue([{ handle: `fill_${i}`, priority: 'batch', tabId: 1, generation: 1 }]);
    }
    await vi.waitFor(() => expect(scheduler.stats().shortWindowUsed).toBeGreaterThanOrEqual(6), { timeout: 2000 });

    scheduler.enqueue([
      { handle: 'stale_busy', priority: 'stale', tabId: 1, generation: 1 },
      { handle: 'view_busy', priority: 'viewport', tabId: 1, generation: 1 },
    ]);
    await vi.waitFor(() => expect(executed).toContain('view_busy'), { timeout: 2000 });
    expect(executed).not.toContain('stale_busy');

    // Rate-limit degradation (degradeLevel > 0) pauses stale revalidation even when short count drops
    scheduler.setExternalBackoff(clock - 1, true);
    clock += 120_000;
    scheduler.enqueue([
      { handle: 'stale_degraded', priority: 'stale', tabId: 1, generation: 1 },
      { handle: 'view_degraded', priority: 'viewport', tabId: 1, generation: 1 },
    ]);
    await vi.waitFor(() => expect(executed).toContain('view_degraded'), { timeout: 2000 });
    expect(executed).not.toContain('stale_degraded');
    scheduler.dispose();
  });

  it('maintains L0/L1 parity after rejected updates, account renames, and cooldown gating on stale refreshes', () => {
    const now = 1_770_000_000_000;
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country.excludedCodes = ['IN'];
    prefs.country.lookupPlatformMetadata = true;
    const cfg = extractPreRenderConfig(prefs, 1);

    const l1 = new L1CountryCache(100);
    const l0 = new L0BlockedAccounts(100);

    // Case A: Confirmed blocked account receives rejected weaker/older JP update -> L0 and L1 both stay blocked
    const confirmedIn = {
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '5001', handle: 'old_in', platformLocation: 'India', locationAccurate: true, observedAt: now })),
      updatedAt: now,
      nextRefreshAt: now + 7 * 86_400_000,
    };
    l0.updateFromEntry(l1.set(confirmedIn), prefs.country);

    const staleJp = {
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '5001', handle: 'old_in', platformLocation: 'Japan', locationAccurate: true, observedAt: now - 5_000 })),
      updatedAt: now - 5_000,
    };
    const weakProfileJp = {
      ...toL1GeoEntry(buildGeoMetadata({ accountId: '5001', handle: 'old_in', profileLocation: 'Tokyo, Japan', observedAt: now + 5_000 })),
      updatedAt: now + 5_000,
    };
    l0.updateFromEntry(l1.set(staleJp), prefs.country);
    l0.updateFromEntry(l1.set(weakProfileJp), prefs.country);

    const p5001 = { id: 'p5001', authors: [{ id: '5001', handle: 'old_in' }] };
    expect(evaluatePostPreRender(p5001, cfg, l1, now, l0).verdict).toBe('block_country');
    expect(evaluatePostPreRender(p5001, cfg, l1, now, null).verdict).toBe('block_country');

    // Account rename (old_in -> new_in) keeps numeric ID protected and clears old alias cleanly
    const renamed = { ...confirmedIn, handle: 'new_in', updatedAt: now + 100 };
    l0.updateFromEntry(l1.set(renamed), prefs.country);
    expect(l1.get(null, 'old_in')).toBeNull();
    expect(l1.get(null, 'new_in')?.accountId).toBe('5001');
    expect(l0.get('5001')).toBe('IN');
    expect(evaluatePostPreRender({ id: 'p5001r', authors: [{ id: '5001', handle: 'new_in' }] }, cfg, l1, now + 100, l0).verdict).toBe('block_country');

    // Case B: Cooldown-gated expired blocked account stays blocked in L0 without re-queueing stale lookups during cooldown
    const failedExpired = {
      ...confirmedIn,
      accountId: '5002',
      handle: 'cooldown_in',
      updatedAt: now - 9 * 86_400_000,
      nextRefreshAt: now - 10_000,
      negativeUntil: now + 3600_000,
      lastFailureAt: now,
      consecutiveFailures: 2,
    };
    l0.updateFromEntry(l1.set(failedExpired), prefs.country);
    const cdEval = evaluatePostPreRender({ id: 'p5002', authors: [{ id: '5002', handle: 'cooldown_in' }] }, cfg, l1, now, l0);
    expect(cdEval.verdict).toBe('block_country');
    expect(cdEval.staleAuthors).toEqual([]);
  });
});
