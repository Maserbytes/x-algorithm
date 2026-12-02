import { describe, expect, it } from 'vitest';
import {
  COUNTRIES,
  buildGeoMetadata,
  parseSelfReportedLocation,
  resolvePlatformLocation,
} from '../src/geo/countries';

describe('Geographic Metadata Engine', () => {
  it('supports comprehensive ISO countries and macro-regions', () => {
    expect(COUNTRIES.length).toBeGreaterThanOrEqual(240);
    expect(COUNTRIES.some((c) => c.code === 'JP' && c.name === 'Japan')).toBe(true);
    expect(COUNTRIES.some((c) => c.code === 'BR' && c.name === 'Brazil')).toBe(true);
    expect(COUNTRIES.some((c) => c.code === 'NG' && c.name === 'Nigeria')).toBe(true);
  });

  it('distinguishes platform_inferred, profile_self_reported, and unknown without fabrication', () => {
    const plat = buildGeoMetadata({
      accountId: '1',
      handle: 'alice',
      platformLocation: 'Germany',
      locationAccurate: true,
      profileLocation: 'Mars',
    });
    expect(plat.provenance).toBe('platform_inferred');
    expect(plat.code).toBe('DE');
    expect(plat.locationAccurate).toBe(true);

    const macroPlat = resolvePlatformLocation('Western Europe');
    expect(macroPlat.code).toBe('REG:western_europe');
    expect(macroPlat.label).toBe('Western Europe');
    expect(resolvePlatformLocation('Europe').macroRegion).toBeNull();
    expect(resolvePlatformLocation('Nigeria (Lagos)').code).toBe('NG');
    expect(resolvePlatformLocation('Japan / Nigeria').code).toMatch(/^RAW:/);

    const bio = buildGeoMetadata({
      accountId: '2',
      handle: 'bob',
      profileLocation: 'San Francisco, CA',
    });
    expect(bio.provenance).toBe('profile_self_reported');
    expect(bio.code).toBe('US');

    // Novelty/ambiguous strings must resolve to unknown, never fabricated
    for (const joke of ['Earth', 'Everywhere', 'Mars', '127.0.0.1', 'The Matrix', '']) {
      expect(parseSelfReportedLocation(joke).code).toBeNull();
    }

    const unknown = buildGeoMetadata({
      accountId: '3',
      handle: 'charlie',
      profileLocation: 'Rent free in your head',
    });
    expect(unknown.provenance).toBe('unknown');
    expect(unknown.code).toBeNull();
  });

  it('never overwrites cached platform_inferred metadata with weaker bio text', () => {
    const first = buildGeoMetadata({
      accountId: '99',
      handle: 'dev',
      platformLocation: 'United Kingdom',
      locationAccurate: true,
    });
    const second = buildGeoMetadata({
      accountId: '99',
      handle: 'dev',
      profileLocation: 'New York',
      previous: first,
    });
    expect(second.provenance).toBe('platform_inferred');
    expect(second.code).toBe('GB');
  });

  it('normalizes Unicode diacritics, smart punctuation, spacing, and official country/region aliases without misclassifying broad regions', () => {
    const cases: Array<[string, string]> = [
      ['Viet Nam', 'VN'],
      ['Türkiye', 'TR'],
      ['Turkiye', 'TR'],
      ["Côte d’Ivoire", 'CI'],
      ["Cote d'Ivoire", 'CI'],
      ['Czechia', 'CZ'],
      ['Czech Republic', 'CZ'],
      ['Eswatini', 'SZ'],
      ['Cabo Verde', 'CV'],
      ['North Macedonia', 'MK'],
      ['Myanmar', 'MM'],
      ['Burma', 'MM'],
      ['Timor–Leste', 'TL'],
      ['DR Congo', 'CD'],
      ['Republic of the Congo', 'CG'],
      ['Macao', 'MO'],
      ['Macau', 'MO'],
      ['Hong Kong', 'HK'],
      ['Taiwan, Province of China', 'TW'],
      ['The Gambia', 'GM'],
      ['Holy See', 'VA'],
      ['Palestine', 'PS'],
      ['The Netherlands', 'NL'],
      ['South   Asia', 'REG:south_asia'],
    ];
    for (const [input, expectedCode] of cases) {
      expect(resolvePlatformLocation(input).code, `Expected "${input}" -> ${expectedCode}`).toBe(expectedCode);
    }

    // Preserve Hangul and Cyrillic normalization cleanly
    expect(resolvePlatformLocation('한국').code).toBe('KR');
    expect(resolvePlatformLocation('україна').code).toBe('UA');

    // Broad X regions must NEVER collapse to a single ISO country code
    for (const broad of ['East Asia & Pacific', 'Europe & Central Asia', 'Africa', 'Europe', 'Asia', 'West Asia']) {
      const resolved = resolvePlatformLocation(broad);
      expect(resolved.code).toMatch(/^RAW:/);
      expect(resolved.macroRegion).toBeNull();
    }
  });
});

