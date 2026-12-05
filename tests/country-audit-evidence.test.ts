import { describe, expect, it } from 'vitest';
import { locationBlock } from '../src/filters/filter-engine';
import { buildGeoMetadata } from '../src/geo/countries';
import { createDefaultPreferences } from '../src/presets/defaults';
import { evaluatePostPreRender, extractPreRenderConfig, L1CountryCache, L0BlockedAccounts, toL1GeoEntry } from '../src/geo/country-cache';
import {
  currentCountryAuditLocation,
  enrichCountryAuditRecord,
  formatBlockedLocationSummary,
  formatBlockedStageLabel,
  preserveRecordedCountryAudit,
} from '../src/geo/blocked-log-utils';
import type { FilteredPostRecord, PostCandidate } from '../src/types/domain';

const earlier: FilteredPostRecord = {
  postId: '20', authorHandle: 'outer', reasons: ['Blocked region (@quoted)'],
  category: 'country', sources: ['for_you'], timestamp: 10,
};
const post = {
  id: '20', authorHandle: 'outer', authorId: '100', text: 'A quote',
  quotedPost: { authorHandle: 'quoted', authorId: '200' },
} as PostCandidate;

function cache() {
  const result = new L1CountryCache();
  for (const [handle, accountId, platformLocation] of [['outer', '100', 'Japan'], ['quoted', '200', 'India']]) {
    result.set(toL1GeoEntry(buildGeoMetadata({ accountId: accountId!, handle: handle!, platformLocation })));
  }
  return result;
}

describe('country audit attribution', () => {
  it('uses the quoted account identity, not the outer author, for legacy records', () => {
    const geo = cache();
    expect(geo.get(post.authorId, 'quoted')?.code).toBe('JP'); // The previous call mixed two different accounts.
    const audit = enrichCountryAuditRecord(earlier, post, (id, handle) => geo.get(id, handle));
    expect(audit).toMatchObject({ matchedHandle: 'quoted', matchedLocationCode: 'IN', locationFromCurrentCache: true });
    expect(formatBlockedLocationSummary(audit)).toMatchObject({ matchedAccountLabel: 'Quoted author', isDifferentAccount: true });
    expect(formatBlockedLocationSummary(audit).provenanceText).toMatch(/^Current cache/);
    expect(audit.blockedStage).toBeUndefined();
    expect(formatBlockedStageLabel(audit.blockedStage)).toBe('Stage not recorded');
  });

  it('distinguishes original and reposting accounts without guessing missing or ambiguous roles', () => {
    const show = (row: FilteredPostRecord, candidate?: PostCandidate) =>
      formatBlockedLocationSummary(enrichCountryAuditRecord(row, candidate, () => null));
    expect(show(earlier)).toMatchObject({
      matchedHandle: 'quoted', matchedAccountLabel: 'Related account', isDifferentAccount: true,
    });
    expect(show(earlier, { ...post, quotedPost: null, repostedByHandle: 'quoted' }).matchedAccountLabel).toBe('Reposted by');
    expect(show(earlier, { ...post, repostedByHandle: 'quoted' }).matchedAccountLabel).toBe('Related account');
    expect(show(earlier, { ...post, id: '21' }).matchedAccountLabel).toBe('Related account');
    expect(show({ ...earlier, matchedHandle: 'outer' }, post)).toMatchObject({
      matchedAccountLabel: 'Post author', isDifferentAccount: false,
    });
  });

  it('does not blend captured unknown or partial evidence with the current cache', () => {
    const geo = cache();
    const audit = enrichCountryAuditRecord(
      { ...earlier, matchedHandle: 'quoted', matchedLocationCode: null, matchedLocationLabel: null, blockedStage: 'dom_live' },
      post, (id, handle) => geo.get(id, handle),
    );
    expect(audit.matchedLocationLabel).toBeNull();
    expect(audit.locationFromCurrentCache).toBeUndefined();
    expect(formatBlockedStageLabel(audit.blockedStage)).toBe('Live DOM hidden');
  });

  it('does not infer a location from a rebound quoted handle', () => {
    const geo = cache();
    const oldPost = { ...post, quotedPost: { ...post.quotedPost!, authorId: '999' } };
    const audit = enrichCountryAuditRecord(earlier, oldPost, (id, handle) => geo.get(id, handle));
    expect(audit.matchedLocationCode).toBeUndefined();
  });

  it('protects recorded stage and evidence from generic re-evaluation', () => {
    const recorded = { ...earlier, matchedLocationCode: 'IN', blockedStage: 'dom_live' } as const;
    const newer = { ...earlier, timestamp: 20 };
    expect(preserveRecordedCountryAudit(recorded, newer)).toBe(true);
    expect(preserveRecordedCountryAudit(recorded, { ...newer, blockedStage: 'pre_render' })).toBe(false);
    expect(preserveRecordedCountryAudit(recorded, { ...newer, category: 'account' })).toBe(false);
  });

  it('labels ranking-only exclusions without overwriting live evidence', () => {
    const ranked = { ...earlier, blockedStage: 'ranked_preview' } as const;
    const live = { ...earlier, blockedStage: 'pre_render' } as const;
    expect(formatBlockedStageLabel(ranked.blockedStage)).toBe('Ranked preview only');
    expect(preserveRecordedCountryAudit(live, ranked)).toBe(true);
    expect(preserveRecordedCountryAudit({ ...earlier, matchedLocationCode: null }, ranked)).toBe(true);
    expect(preserveRecordedCountryAudit(ranked, live)).toBe(false);
    expect(preserveRecordedCountryAudit(earlier, ranked)).toBe(false);
  });
});

it.each([['Ukraine', 'UA'], ['Africa', 'RAW:africa']])(
  'treats an inaccurate %s label as uncertainty and clears it when reliable evidence arrives',
  (label, code) => {
    const prefs = createDefaultPreferences();
    prefs.filterEnabled = true;
    prefs.country = { ...prefs.country, blockedRegions: ['south_asia'], excludedCodes: [],
      filteringMode: 'smooth', unknownPolicy: 'neutral', requireConfirmedLocation: true, lookupPlatformMetadata: true };
    const geo = new L1CountryCache();
    const l0 = new L0BlockedAccounts();
    const now = Date.now();
    const author = { id: '100', handle: 'example' };
    const makeEntry = (accurate: boolean, observedAt: number, platformLocation = label) =>
      toL1GeoEntry(buildGeoMetadata({ accountId: author.id, handle: author.handle,
        platformLocation, locationAccurate: accurate, observedAt }));
    const verdict = () => evaluatePostPreRender({ id: '1', isPromoted: false, authors: [author] },
      extractPreRenderConfig(prefs), geo, now + 2, l0).verdict;
    geo.set(makeEntry(false, now));
    expect(geo.peek(author.id)?.code).toBe(code);
    expect(verdict()).toBe('allow');
    expect(locationBlock(buildGeoMetadata({ accountId: author.id, handle: author.handle,
      platformLocation: label, locationAccurate: false }), prefs)).toBeNull();
    prefs.country = { ...prefs.country, unknownPolicy: 'hide' };
    expect(verdict()).toBe('block_country');
    prefs.country = { ...prefs.country, unknownPolicy: 'neutral' };
    prefs.country = { ...prefs.country, filteringMode: 'strict' };
    expect(verdict()).toBe('block_country');
    l0.updateFromEntry(geo.set(makeEntry(true, now + 1)), prefs.country);
    expect(verdict()).toBe('allow');
    l0.updateFromEntry(geo.set(makeEntry(false, now + 2, 'India')), prefs.country);
    expect(verdict()).toBe('block_country');
    prefs.country = { ...prefs.country, filteringMode: 'smooth' };
    expect(verdict()).toBe('block_country');
    expect(locationBlock(buildGeoMetadata({ accountId: author.id, handle: author.handle,
      platformLocation: 'India', locationAccurate: true }), prefs)).toBe('Blocked region: South Asia');
  },
);

it('keeps a captured quote location and reason separate from the current policy outcome', () => {
  const geo = cache();
  const now = Date.now();
  geo.set(toL1GeoEntry(buildGeoMetadata({ accountId: '200', handle: 'quoted', platformLocation: 'Ukraine',
    locationAccurate: false, observedAt: now + 1 })));
  const record = { ...earlier, matchedHandle: 'quoted', matchedLocationCode: 'IN', matchedLocationLabel: 'India' };
  const p = createDefaultPreferences();
  p.filterEnabled = true;
  p.country = { ...p.country, excludedCodes: [], blockedRegions: ['south_asia'], filteringMode: 'smooth',
    unknownPolicy: 'neutral', requireConfirmedLocation: true };
  const l0 = new L0BlockedAccounts();
  const historical = enrichCountryAuditRecord(record, post, (id, handle) => geo.peek(id, handle));
  expect(historical).toMatchObject({ matchedLocationCode: 'IN', matchedLocationLabel: 'India', reasons: earlier.reasons });
  const current = () => currentCountryAuditLocation(historical, post, extractPreRenderConfig(p), geo, l0, now + 2);
  expect(current()).toMatchObject({ label: 'Ukraine', accurate: false, status: 'allowed', reason: null });
  p.country = { ...p.country, filteringMode: 'strict' };
  expect(current()).toMatchObject({ label: 'Ukraine', status: 'excluded' });
  expect(currentCountryAuditLocation(historical, { ...post, quotedPost: { ...post.quotedPost!, authorId: '999' } },
    extractPreRenderConfig(p), geo, l0, now + 2)).toBeUndefined();
});
