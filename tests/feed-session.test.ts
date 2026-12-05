import { expect, it } from 'vitest';
import { createDefaultPreferences, withoutRetiredFreeze } from '../src/presets/defaults';
import { FeedSessionStats } from '../src/content/feed-session';

it('counts one current verdict per post across network, DOM, duplicate scans and revised decisions', () => {
  const stats = new FeedSessionStats();
  stats.record('1', 'network', 'kept');
  stats.record('1', 'dom', 'hidden');
  stats.record('1', 'dom', 'hidden');
  stats.record('1', 'network', 'kept');
  stats.record('2', 'network', 'hidden');
  stats.record('2', 'network', 'hidden');
  stats.record('3', 'dom', 'kept');
  expect(stats.snapshot()).toEqual({ analyzed: 3, kept: 1, hidden: 2, preFiltered: 1 });
  stats.record('1', 'dom', 'kept');
  expect(stats.snapshot()).toEqual({ analyzed: 3, kept: 2, hidden: 1, preFiltered: 1 });
  stats.record('2', 'network', 'kept');
  expect(stats.snapshot()).toEqual({ analyzed: 3, kept: 3, hidden: 0, preFiltered: 0 });
});

it('drops only the retired preference from old configurations', () => {
  const prefs = createDefaultPreferences();
  const legacy = { ...prefs, freezeTimeline: true };
  expect(withoutRetiredFreeze(legacy)).toEqual(prefs);
  expect(legacy.freezeTimeline).toBe(true);
  expect(withoutRetiredFreeze(prefs)).toBe(prefs);
});
