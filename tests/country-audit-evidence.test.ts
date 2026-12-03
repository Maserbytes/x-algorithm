import { describe, expect, it } from 'vitest';
import { buildGeoMetadata } from '../src/geo/countries';
import { L1CountryCache, toL1GeoEntry } from '../src/geo/country-cache';
import {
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
    expect(formatBlockedLocationSummary(audit).provenanceText).toMatch(/^Current cache/);
    expect(audit.blockedStage).toBeUndefined();
    expect(formatBlockedStageLabel(audit.blockedStage)).toBe('Stage not recorded');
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
