import { expect, it } from 'vitest';
import { liveFilterSettings } from '../src/geo/feed-country-plan';
import { createDefaultPreferences } from '../src/presets/defaults';

it('treats reordered nested preference keys as the same live filter rules', () => {
  const prefs = createDefaultPreferences();
  const reverseKeys = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).reverse()) as T;
  const reordered = {
    ...prefs,
    filters: reverseKeys(prefs.filters),
    country: reverseKeys(prefs.country),
    ragebait: reverseKeys({ ...prefs.ragebait, categories: reverseKeys(prefs.ragebait.categories) }),
  };
  expect(liveFilterSettings(reordered)).toBe(liveFilterSettings(prefs));
  expect(liveFilterSettings({
    ...reordered, ragebait: { ...reordered.ragebait, enabled: !reordered.ragebait.enabled },
  })).not.toBe(liveFilterSettings(prefs));
  expect(liveFilterSettings({
    ...reordered, country: { ...reordered.country, excludedCodes: ['IN'] },
  })).not.toBe(liveFilterSettings(prefs));
});
