import { expect, it } from 'vitest';
import { formatCountryCheckStatus } from '../src/popup/feed-status';
import { createDefaultPreferences } from '../src/presets/defaults';

it('keeps pace, countdown, and native-check status in the popup', () => {
  const prefs = createDefaultPreferences();
  prefs.filterEnabled = true;
  prefs.country.lookupPlatformMetadata = true;
  const status = { rateLimitedUntil: 33_000, scheduler: { budgetPaused: true, pausedUntil: 93_000, nativePaused: true } };
  expect(formatCountryCheckStatus(prefs, status, undefined, 3000)).toBe('Paused by rate limit (30s)');
  expect(formatCountryCheckStatus(prefs, status, undefined, 34_000)).toBe('Paced by lookup budget (59s)');
  expect(formatCountryCheckStatus(prefs, status, undefined, 94_000)).toBe('Waiting for X’s About check');
  prefs.filterEnabled = false;
  expect(formatCountryCheckStatus(prefs, status, undefined, 3000)).toBe('Feed filtering is off');
});

it('keeps strict verification and refresh readiness in the popup', () => {
  const prefs = createDefaultPreferences();
  prefs.filterEnabled = true;
  prefs.country.lookupPlatformMetadata = true;
  prefs.country.filteringMode = 'strict';
  expect(formatCountryCheckStatus(prefs, null, { readyCount: 0, pendingCount: 3, pausedCursor: true })).toBe('Strict: verifying 3');
  expect(formatCountryCheckStatus(prefs, null, { readyCount: 2, pendingCount: 3, pausedCursor: true })).toBe('Strict: 2 verified ready');
});
