import type { CountrySettings, PostCandidate } from '../types/domain';
import type { GeoMetadata, GeoProvenance } from '../types/domain';

export interface CountryEntry {
  code: string;
  name: string;
  region: MacroRegionId;
  aliases?: string[];
}

export type MacroRegionId =
  | 'north_america'
  | 'latin_america'
  | 'western_europe'
  | 'eastern_europe'
  | 'middle_east_north_africa'
  | 'sub_saharan_africa'
  | 'south_asia'
  | 'east_asia'
  | 'southeast_asia'
  | 'central_asia'
  | 'oceania'
  | 'antarctica';

export const MACRO_REGIONS: Array<{ id: MacroRegionId; label: string; platformAliases: string[] }> = [
  { id: 'north_america', label: 'North America', platformAliases: ['north america'] },
  { id: 'latin_america', label: 'Latin America & Caribbean', platformAliases: ['latin america', 'south america', 'central america', 'caribbean'] },
  { id: 'western_europe', label: 'Western Europe', platformAliases: ['western europe'] },
  { id: 'eastern_europe', label: 'Eastern Europe', platformAliases: ['eastern europe'] },
  { id: 'middle_east_north_africa', label: 'Middle East & North Africa', platformAliases: ['middle east', 'north africa', 'mena'] },
  { id: 'sub_saharan_africa', label: 'Sub-Saharan Africa', platformAliases: ['sub-saharan africa', 'west africa', 'east africa', 'southern africa'] },
  { id: 'south_asia', label: 'South Asia', platformAliases: ['south asia'] },
  { id: 'east_asia', label: 'East Asia', platformAliases: ['east asia'] },
  { id: 'southeast_asia', label: 'Southeast Asia', platformAliases: ['southeast asia'] },
  { id: 'central_asia', label: 'Central Asia', platformAliases: ['central asia'] },
  { id: 'oceania', label: 'Oceania', platformAliases: ['oceania', 'australasia', 'pacific islands'] },
  { id: 'antarctica', label: 'Antarctica', platformAliases: ['antarctica'] },
];

export interface UmbrellaRegionDefinition {
  label: string;
  regions: MacroRegionId[];
  /** Optional exact ISO country subset (e.g. West Asia covers Middle East + Caucasus, not Egypt/Morocco). */
  countryCodes?: string[];
}

export const UMBRELLA_PLATFORM_REGIONS: Record<string, UmbrellaRegionDefinition> = {
  africa: {
    label: 'Africa',
    regions: ['sub_saharan_africa', 'middle_east_north_africa'],
    countryCodes: [
      'NG', 'ZA', 'KE', 'GH', 'ET', 'TZ', 'UG', 'RW', 'BI', 'CD', 'CG', 'CM', 'CI', 'SN', 'ML',
      'BF', 'NE', 'TD', 'SD', 'SS', 'ER', 'DJ', 'SO', 'ZM', 'ZW', 'MW', 'MZ', 'AO', 'NA', 'BW',
      'SZ', 'LS', 'MG', 'MU', 'SC', 'KM', 'CV', 'GW', 'GN', 'SL', 'LR', 'TG', 'BJ', 'MR', 'GM',
      'GA', 'GQ', 'CF', 'ST', 'RE', 'YT', 'SH', 'EG', 'MA', 'DZ', 'TN', 'LY', 'EH',
    ],
  },
  europe: {
    label: 'Europe',
    regions: ['western_europe', 'eastern_europe'],
  },
  northern_europe: {
    label: 'Northern Europe',
    regions: ['western_europe', 'eastern_europe'],
  },
  southern_europe: {
    label: 'Southern Europe',
    regions: ['western_europe', 'eastern_europe'],
  },
  central_europe: {
    label: 'Central Europe',
    regions: ['western_europe', 'eastern_europe'],
  },
  east_and_central_europe: {
    label: 'East & Central Europe',
    regions: ['eastern_europe', 'western_europe'],
  },
  east_central_europe: {
    label: 'East & Central Europe',
    regions: ['eastern_europe', 'western_europe'],
  },
  west_asia: {
    label: 'West Asia',
    regions: ['middle_east_north_africa', 'eastern_europe'],
    countryCodes: [
      'AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'YE', 'IL', 'PS', 'JO', 'LB', 'SY', 'IQ', 'IR', 'TR',
      'CY', 'GE', 'AM', 'AZ',
    ],
  },
  western_asia: {
    label: 'West Asia',
    regions: ['middle_east_north_africa', 'eastern_europe'],
    countryCodes: [
      'AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'YE', 'IL', 'PS', 'JO', 'LB', 'SY', 'IQ', 'IR', 'TR',
      'CY', 'GE', 'AM', 'AZ',
    ],
  },
  asia: {
    label: 'Asia',
    regions: ['south_asia', 'east_asia', 'southeast_asia', 'central_asia', 'middle_east_north_africa'],
  },
  east_and_southeast_asia: {
    label: 'East & Southeast Asia',
    regions: ['east_asia', 'southeast_asia'],
  },
  east_southeast_asia: {
    label: 'East & Southeast Asia',
    regions: ['east_asia', 'southeast_asia'],
  },
  central_and_south_asia: {
    label: 'Central & South Asia',
    regions: ['central_asia', 'south_asia'],
  },
  central_south_asia: {
    label: 'Central & South Asia',
    regions: ['central_asia', 'south_asia'],
  },
  americas: {
    label: 'Americas',
    regions: ['north_america', 'latin_america'],
  },
  east_asia_and_pacific: {
    label: 'East Asia & Pacific',
    regions: ['east_asia', 'southeast_asia', 'oceania'],
  },
  east_asia_pacific: {
    label: 'East Asia & Pacific',
    regions: ['east_asia', 'southeast_asia', 'oceania'],
  },
  europe_and_central_asia: {
    label: 'Europe & Central Asia',
    regions: ['western_europe', 'eastern_europe', 'central_asia'],
  },
  europe_central_asia: {
    label: 'Europe & Central Asia',
    regions: ['western_europe', 'eastern_europe', 'central_asia'],
  },
  latin_america_and_the_caribbean: {
    label: 'Latin America & Caribbean',
    regions: ['latin_america'],
  },
  latin_america_and_caribbean: {
    label: 'Latin America & Caribbean',
    regions: ['latin_america'],
  },
  middle_east_and_north_africa: {
    label: 'Middle East & North Africa',
    regions: ['middle_east_north_africa'],
  },
  east_and_south_asia: {
    label: 'East & South Asia',
    regions: ['east_asia', 'south_asia'],
  },
  east_south_asia: {
    label: 'East & South Asia',
    regions: ['east_asia', 'south_asia'],
  },
  south_america: {
    label: 'South America',
    regions: ['latin_america'],
  },
  central_america: {
    label: 'Central America',
    regions: ['latin_america'],
  },
  caribbean: {
    label: 'Caribbean',
    regions: ['latin_america'],
  },
};

const LATIN_SPECIAL_CHAR_MAP: Record<string, string> = {
  ı: 'i',
  İ: 'i',
  ł: 'l',
  Ł: 'l',
  ø: 'o',
  Ø: 'o',
  æ: 'ae',
  Æ: 'ae',
  œ: 'oe',
  Œ: 'oe',
  ß: 'ss',
  đ: 'd',
  Đ: 'd',
};

/**
 * Normalizes geographic labels safely across accents, smart quotes, dashes, ampersands, and spacing,
 * while preserving CJK/Hangul/Cyrillic scripts intact.
 */
export function normalizeGeoText(raw: string): string {
  const replaced = String(raw || '')
    .replace(/[\u2018\u2019\u02bc`]/g, "'")
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[ıİłŁøØæÆœŒßđĐ]/g, (ch) => LATIN_SPECIAL_CHAR_MAP[ch] ?? ch);
  const decomposed = replaced.normalize('NFD');
  const folded = decomposed.replace(/([A-Za-z])[\u0300-\u036f]+/g, '$1').normalize('NFC');
  return folded
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function resolveUmbrellaPlatformRegions(codeOrLabel: string | null | undefined): UmbrellaRegionDefinition | null {
  if (!codeOrLabel) return null;
  const trimmed = codeOrLabel.trim();
  if (!trimmed) return null;
  const normalized = normalizeGeoText(trimmed.startsWith('RAW:') ? trimmed.slice(4) : trimmed)
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!normalized) return null;
  if (UMBRELLA_PLATFORM_REGIONS[normalized]) return UMBRELLA_PLATFORM_REGIONS[normalized];
  const withoutAnd = normalized.replace(/_and_/g, '_');
  return UMBRELLA_PLATFORM_REGIONS[withoutAnd] || null;
}

// Complete ISO-3166-1 alpha-2 mapping to macro-region (249 officially assigned codes)
const REGION_CODES: Record<MacroRegionId, string[]> = {
  north_america: ['US', 'CA', 'BM', 'GL', 'PM'],
  latin_america: [
    'MX', 'AR', 'BR', 'CL', 'CO', 'PE', 'VE', 'EC', 'BO', 'PY', 'UY', 'GY', 'SR', 'GF', 'FK',
    'CU', 'DO', 'HT', 'JM', 'PR', 'TT', 'BS', 'BB', 'LC', 'VC', 'GD', 'AG', 'DM', 'KN',
    'GT', 'HN', 'SV', 'NI', 'CR', 'PA', 'BZ', 'AW', 'CW', 'SX', 'BQ', 'KY', 'TC', 'VG', 'VI',
    'AI', 'MS', 'GP', 'MQ', 'BL', 'MF'
  ],
  western_europe: [
    'GB', 'IE', 'FR', 'DE', 'NL', 'BE', 'LU', 'CH', 'AT', 'ES', 'PT', 'IT', 'GR',
    'SE', 'NO', 'DK', 'FI', 'IS', 'AD', 'MC', 'SM', 'VA', 'LI', 'MT', 'CY', 'GI', 'FO', 'AX',
    'JE', 'GG', 'IM', 'SJ'
  ],
  eastern_europe: [
    'PL', 'UA', 'RO', 'CZ', 'HU', 'SK', 'BG', 'BY', 'MD', 'RU', 'RS', 'HR', 'BA', 'SI',
    'MK', 'AL', 'ME', 'XK', 'EE', 'LV', 'LT', 'GE', 'AM', 'AZ'
  ],
  middle_east_north_africa: [
    'AE', 'SA', 'QA', 'KW', 'BH', 'OM', 'YE', 'IL', 'PS', 'JO', 'LB', 'SY', 'IQ', 'IR', 'TR',
    'EG', 'MA', 'DZ', 'TN', 'LY', 'EH'
  ],
  sub_saharan_africa: [
    'NG', 'ZA', 'KE', 'GH', 'ET', 'TZ', 'UG', 'RW', 'BI', 'CD', 'CG', 'CM', 'CI', 'SN', 'ML',
    'BF', 'NE', 'TD', 'SD', 'SS', 'ER', 'DJ', 'SO', 'ZM', 'ZW', 'MW', 'MZ', 'AO', 'NA', 'BW',
    'SZ', 'LS', 'MG', 'MU', 'SC', 'KM', 'CV', 'GW', 'GN', 'SL', 'LR', 'TG', 'BJ', 'MR', 'GM',
    'GA', 'GQ', 'CF', 'ST', 'RE', 'YT', 'SH', 'IO'
  ],
  south_asia: ['IN', 'PK', 'BD', 'LK', 'NP', 'BT', 'MV', 'AF'],
  east_asia: ['JP', 'KR', 'KP', 'CN', 'TW', 'HK', 'MO', 'MN'],
  southeast_asia: ['SG', 'MY', 'ID', 'TH', 'VN', 'PH', 'MM', 'KH', 'LA', 'BN', 'TL'],
  central_asia: ['KZ', 'UZ', 'TM', 'KG', 'TJ'],
  oceania: [
    'AU', 'NZ', 'PG', 'FJ', 'SB', 'VU', 'NC', 'PF', 'WS', 'TO', 'KI', 'FM', 'MH', 'PW',
    'NR', 'TV', 'GU', 'MP', 'AS', 'CK', 'NU', 'TK', 'WF', 'PN', 'NF', 'CC', 'CX', 'UM', 'HM', 'TF', 'GS', 'BV'
  ],
  antarctica: ['AQ'],
};

const COUNTRY_OVERRIDES: Record<string, { name?: string; aliases: string[] }> = {
  US: { name: 'United States', aliases: ['usa', 'u.s.', 'u.s.a.', 'united states of america', 'the united states', 'america', 'new york', 'nyc', 'san francisco', 'sf', 'bay area', 'los angeles', 'seattle', 'austin', 'chicago', 'boston', 'miami', 'silicon valley', 'texas', 'california'] },
  GB: { name: 'United Kingdom', aliases: ['uk', 'u.k.', 'united kingdom of great britain and northern ireland', 'britain', 'great britain', 'england', 'scotland', 'wales', 'northern ireland', 'london', 'manchester', 'edinburgh'] },
  CA: { aliases: ['toronto', 'vancouver', 'montreal', 'ottawa', 'ontario', 'british columbia'] },
  DE: { aliases: ['deutschland', 'federal republic of germany', 'berlin', 'munich', 'münchen', 'hamburg', 'frankfurt'] },
  FR: { aliases: ['french republic', 'paris', 'lyon', 'marseille'] },
  JP: { aliases: ['nihon', 'nippon', 'tokyo', 'osaka', 'kyoto', '日本', '東京'] },
  KR: { name: 'South Korea', aliases: ['korea', 'republic of korea', 'korea, republic of', 'seoul', 'busan', '한국', '서울'] },
  KP: { name: 'North Korea', aliases: ["democratic people's republic of korea", 'korea, democratic people\'s republic of', 'dprk', 'pyongyang'] },
  IN: { aliases: ['bharat', 'republic of india', 'mumbai', 'bengaluru', 'bangalore', 'new delhi', 'delhi', 'hyderabad', 'pune', 'chennai', 'kolkata', 'india'] },
  BR: { aliases: ['brasil', 'são paulo', 'sao paulo', 'rio de janeiro'] },
  ES: { aliases: ['españa', 'espana', 'madrid', 'barcelona'] },
  IT: { aliases: ['italia', 'rome', 'roma', 'milan', 'milano'] },
  NL: { aliases: ['nederland', 'the netherlands', 'holland', 'amsterdam', 'rotterdam'] },
  AU: { aliases: ['sydney', 'melbourne', 'brisbane', 'perth'] },
  SG: { aliases: ['singapore', 'republic of singapore'] },
  TW: { aliases: ['taiwan', 'taiwan, province of china', 'chinese taipei', 'republic of china', 'taipei', '台灣', '臺灣'] },
  HK: { aliases: ['hong kong', 'hong kong sar china', 'hong kong sar', '香港'] },
  MO: { aliases: ['macao', 'macau', 'macao sar china', 'macau sar china', 'macao sar', 'macau sar', '澳門'] },
  AE: { name: 'United Arab Emirates', aliases: ['uae', 'u.a.e.', 'dubai', 'abu dhabi'] },
  SA: { aliases: ['saudi arabia', 'kingdom of saudi arabia', 'riyadh', 'jeddah', 'ksa'] },
  TR: { name: 'Turkey', aliases: ['türkiye', 'turkiye', 'republic of turkiye', 'republic of turkey', 'istanbul', 'ankara'] },
  RU: { aliases: ['russia', 'russian federation', 'moscow', 'saint petersburg', 'россия', 'москва'] },
  UA: { aliases: ['kyiv', 'kiev', 'ukraine', 'україна'] },
  PL: { aliases: ['polska', 'warsaw', 'krakow'] },
  SE: { aliases: ['sverige', 'stockholm'] },
  CH: { aliases: ['switzerland', 'zurich', 'zürich', 'geneva', 'schweiz', 'suisse'] },
  IL: { aliases: ['tel aviv', 'jerusalem'] },
  ID: { aliases: ['jakarta', 'bali'] },
  PH: { aliases: ['the philippines', 'manila'] },
  VN: { name: 'Vietnam', aliases: ['viet nam', 'ho chi minh city', 'saigon', 'hanoi'] },
  TH: { aliases: ['bangkok'] },
  MY: { aliases: ['kuala lumpur'] },
  MX: { aliases: ['méxico', 'mexico city', 'cdmx'] },
  AR: { aliases: ['buenos aires'] },
  NG: { aliases: ['lagos', 'abuja'] },
  KE: { aliases: ['nairobi'] },
  ZA: { aliases: ['cape town', 'johannesburg'] },
  PK: { aliases: ['karachi', 'lahore', 'islamabad'] },
  BD: { aliases: ['dhaka'] },
  EG: { aliases: ['cairo'] },
  CN: { aliases: ['china', "people's republic of china", 'prc', 'beijing', 'shanghai', 'shenzhen', 'hangzhou', '中国'] },
  CZ: { name: 'Czechia', aliases: ['czech republic', 'prague', 'praha'] },
  CI: { name: "Côte d'Ivoire", aliases: ['ivory coast', "cote d'ivoire", 'cote divoire', 'abidjan'] },
  CV: { aliases: ['cabo verde', 'cape verde'] },
  SZ: { aliases: ['eswatini', 'swaziland'] },
  MK: { aliases: ['north macedonia', 'macedonia', 'republic of north macedonia'] },
  MM: { aliases: ['myanmar', 'burma', 'myanmar (burma)'] },
  TL: { aliases: ['timor-leste', 'east timor'] },
  CD: { aliases: ['democratic republic of the congo', 'congo, democratic republic of the', 'dr congo', 'drc', 'congo-kinshasa', 'congo (kinshasa)', 'kinshasa'] },
  CG: { aliases: ['republic of the congo', 'congo, republic of the', 'congo-brazzaville', 'congo (brazzaville)', 'brazzaville'] },
  IR: { aliases: ['iran', 'islamic republic of iran', 'iran, islamic republic of', 'tehran'] },
  SY: { aliases: ['syria', 'syrian arab republic'] },
  VE: { aliases: ['venezuela', 'bolivarian republic of venezuela'] },
  BO: { aliases: ['bolivia', 'plurinational state of bolivia'] },
  TZ: { aliases: ['tanzania', 'united republic of tanzania'] },
  MD: { aliases: ['moldova', 'republic of moldova'] },
  LA: { aliases: ['laos', 'lao pdr', "lao people's democratic republic"] },
  BN: { aliases: ['brunei', 'brunei darussalam'] },
  VA: { aliases: ['vatican city', 'holy see', 'vatican'] },
  GM: { aliases: ['gambia', 'the gambia'] },
  BS: { aliases: ['bahamas', 'the bahamas'] },
  XK: { name: 'Kosovo', aliases: ['kosova'] },
  PS: { name: 'Palestine', aliases: ['state of palestine', 'palestinian territories', 'west bank and gaza'] },
};

const displayNames = typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
  ? new Intl.DisplayNames(['en'], { type: 'region' })
  : null;

function buildCountryCatalog(): CountryEntry[] {
  const seen = new Set<string>();
  const list: CountryEntry[] = [];
  for (const [region, codes] of Object.entries(REGION_CODES) as Array<[MacroRegionId, string[]]>) {
    for (const code of codes) {
      if (seen.has(code)) continue;
      seen.add(code);
      const override = COUNTRY_OVERRIDES[code];
      let resolvedName = override?.name;
      if (!resolvedName && displayNames) {
        try {
          const dn = displayNames.of(code);
          if (dn && dn !== code) resolvedName = dn;
        } catch {
          // ignore
        }
      }
      list.push({
        code,
        name: resolvedName || code,
        region,
        aliases: override?.aliases,
      });
    }
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export const COUNTRIES: CountryEntry[] = buildCountryCatalog();

const COUNTRY_BY_CODE = new Map<string, CountryEntry>(COUNTRIES.map((c) => [c.code, c]));
const MACRO_REGION_ID_SET = new Set<string>(MACRO_REGIONS.map((r) => r.id));
const REGION_CODES_BY_ID = new Map<MacroRegionId, string[]>(
  MACRO_REGIONS.map((r) => [r.id, COUNTRIES.filter((c) => c.region === r.id).map((c) => c.code)]),
);
const EXACT_NAME_INDEX = new Map<string, CountryEntry>();
const ALIAS_INDEX = new Map<string, CountryEntry>();
const REGION_ALIAS_INDEX = new Map<string, { id: MacroRegionId; label: string }>();

export function normalizeCountryCode(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (/^reg:/i.test(trimmed)) {
    const rest = trimmed.slice(4).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return rest ? `REG:${rest}` : null;
  }
  if (/^raw:/i.test(trimmed)) {
    const rest = trimmed.slice(4).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return rest ? `RAW:${rest}` : null;
  }
  return trimmed.toUpperCase();
}

export function normalizeRegionId(raw: string | null | undefined): MacroRegionId | null {
  if (raw == null) return null;
  const cleaned = String(raw).trim().toLowerCase();
  if (!cleaned) return null;
  const stripped = cleaned.startsWith('reg:') ? cleaned.slice(4).trim() : cleaned;
  if (MACRO_REGION_ID_SET.has(stripped)) return stripped as MacroRegionId;
  const normalizedKey = stripped.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (MACRO_REGION_ID_SET.has(normalizedKey)) return normalizedKey as MacroRegionId;
  return REGION_ALIAS_INDEX.get(cleaned)?.id ?? REGION_ALIAS_INDEX.get(normalizeGeoText(stripped))?.id ?? null;
}

export function getAuthoritativeRegionForCode(code: string | null | undefined): MacroRegionId | null {
  const norm = normalizeCountryCode(code);
  if (!norm) return null;
  if (norm.startsWith('RAW:')) return null;
  if (norm.startsWith('REG:')) return normalizeRegionId(norm.slice(4));
  return COUNTRY_BY_CODE.get(norm)?.region ?? null;
}

for (const c of COUNTRIES) {
  EXACT_NAME_INDEX.set(c.name.toLowerCase(), c);
  EXACT_NAME_INDEX.set(normalizeGeoText(c.name), c);
  EXACT_NAME_INDEX.set(c.code.toLowerCase(), c);
  for (const alias of c.aliases || []) {
    ALIAS_INDEX.set(alias.toLowerCase(), c);
    ALIAS_INDEX.set(normalizeGeoText(alias), c);
  }
}

for (const r of MACRO_REGIONS) {
  REGION_ALIAS_INDEX.set(r.label.toLowerCase(), { id: r.id, label: r.label });
  REGION_ALIAS_INDEX.set(normalizeGeoText(r.label), { id: r.id, label: r.label });
  for (const alias of r.platformAliases) {
    REGION_ALIAS_INDEX.set(alias.toLowerCase(), { id: r.id, label: r.label });
    REGION_ALIAS_INDEX.set(normalizeGeoText(alias), { id: r.id, label: r.label });
  }
}

// Non-geographic novelty locations users commonly write in X bios that must never resolve to a country
const NON_GEO_DENYLIST = new Set([
  'earth', 'world', 'worldwide', 'global', 'everywhere', 'anywhere', 'nowhere', 'mars', 'moon',
  'internet', 'online', 'cloud', 'localhost', '127.0.0.1', 'metaverse', 'hell', 'heaven',
  'in your head', 'rent free', 'behind you', 'home', 'space', 'the matrix', 'matrix',
  'blockchain', 'onchain', 'web3', 'cyberspace', 'narnia', 'gotham', 'wakanda',
  'georgia peach', // ambiguous without country/state
]);

export interface EffectiveCountrySets {
  blockedRegions: Set<MacroRegionId>;
  directExcludedCodes: Set<string>;
  regionalExcludedCodes: Set<string>;
  effectiveExcludedCodes: Set<string>;
}

const effectiveCountrySetsCache = new WeakMap<CountrySettings, { sig: string; sets: EffectiveCountrySets }>();

export function expandBlockedRegionsToCodes(blockedRegions: readonly string[] | undefined): Set<string> {
  const out = new Set<string>();
  for (const rawRegion of blockedRegions || []) {
    const regionId = normalizeRegionId(rawRegion);
    if (!regionId) continue;
    for (const code of REGION_CODES_BY_ID.get(regionId) || []) {
      out.add(code);
    }
  }
  return out;
}

export function getEffectiveCountrySets(country: CountrySettings): EffectiveCountrySets {
  const sig = JSON.stringify([
    country.excludedCodes,
    country.blockedRegions,
    country.preferences,
    country.groups,
  ]);
  const cached = effectiveCountrySetsCache.get(country);
  if (cached && cached.sig === sig) return cached.sets;

  const directExcludedCodes = new Set<string>();
  for (const rawCode of country.excludedCodes || []) {
    const norm = normalizeCountryCode(rawCode);
    if (norm) directExcludedCodes.add(norm);
  }
  for (const [rawCode, pref] of Object.entries(country.preferences || {})) {
    if (pref === 0) {
      const norm = normalizeCountryCode(rawCode);
      if (norm) directExcludedCodes.add(norm);
    }
  }
  for (const group of country.groups || []) {
    if (group.action === 'exclude' || group.preference === 0) {
      for (const rawCode of group.codes || []) {
        const norm = normalizeCountryCode(rawCode);
        if (norm) directExcludedCodes.add(norm);
      }
    }
  }

  const blockedRegions = new Set<MacroRegionId>();
  const regionalExcludedCodes = new Set<string>();
  for (const rawRegion of country.blockedRegions || []) {
    const regionId = normalizeRegionId(rawRegion);
    if (!regionId) continue;
    blockedRegions.add(regionId);
    for (const code of REGION_CODES_BY_ID.get(regionId) || []) {
      regionalExcludedCodes.add(code);
    }
  }

  const effectiveExcludedCodes = new Set<string>(directExcludedCodes);
  for (const code of regionalExcludedCodes) {
    effectiveExcludedCodes.add(code);
  }

  const sets: EffectiveCountrySets = {
    blockedRegions,
    directExcludedCodes,
    regionalExcludedCodes,
    effectiveExcludedCodes,
  };
  effectiveCountrySetsCache.set(country, { sig, sets });
  return sets;
}

export function getDirectExcludedCodes(country: CountrySettings): Set<string> {
  return getEffectiveCountrySets(country).directExcludedCodes;
}

export function getEffectiveExcludedCodes(country: CountrySettings): Set<string> {
  return getEffectiveCountrySets(country).effectiveExcludedCodes;
}

export function hasLocationExclusions(country: CountrySettings): boolean {
  const sets = getEffectiveCountrySets(country);
  return sets.blockedRegions.size > 0 || sets.directExcludedCodes.size > 0;
}

export function countryRuleSignature(country: CountrySettings): string {
  const sets = getEffectiveCountrySets(country);
  return JSON.stringify([
    Array.from(sets.directExcludedCodes).sort(),
    Array.from(sets.blockedRegions).sort(),
    country.unknownPolicy || 'neutral',
    country.filteringMode ?? 'smooth',
    Boolean(country.requireConfirmedLocation),
    Boolean(country.lookupPlatformMetadata),
  ]);
}

export function isCountryDirectlyExcluded(country: CountrySettings, code: string): boolean {
  const norm = normalizeCountryCode(code);
  if (!norm) return false;
  return getEffectiveCountrySets(country).directExcludedCodes.has(norm);
}

export function isCountryExcluded(country: CountrySettings, code: string): boolean {
  const norm = normalizeCountryCode(code);
  if (!norm) return false;
  const sets = getEffectiveCountrySets(country);
  if (sets.effectiveExcludedCodes.has(norm)) return true;
  if (norm.startsWith('REG:')) {
    const reg = normalizeRegionId(norm.slice(4));
    return Boolean(reg && sets.blockedRegions.has(reg));
  }
  const region = getAuthoritativeRegionForCode(norm);
  return Boolean(region && sets.blockedRegions.has(region));
}

export function getCountryByCode(code: string): CountryEntry | null {
  const norm = normalizeCountryCode(code);
  if (!norm) return null;
  return COUNTRY_BY_CODE.get(norm) || null;
}

export function getCountryCodesInRegion(regionId: MacroRegionId): string[] {
  return [...(REGION_CODES_BY_ID.get(regionId) || [])];
}

/**
 * Normalizes X's platform-provided `about_profile.account_based_in` string.
 * Preserves macro-regions honestly as `REG:<regionId>` rather than inventing a single country.
 */
export function resolvePlatformLocation(raw: string | null | undefined): {
  code: string | null;
  label: string | null;
  macroRegion: MacroRegionId | null;
} {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return { code: null, label: null, macroRegion: null };
  const lower = cleaned.toLowerCase();
  const normalized = normalizeGeoText(cleaned);

  const exactCountry =
    EXACT_NAME_INDEX.get(lower) ||
    ALIAS_INDEX.get(lower) ||
    EXACT_NAME_INDEX.get(normalized) ||
    ALIAS_INDEX.get(normalized);
  if (exactCountry) {
    return {
      code: exactCountry.code,
      label: exactCountry.name,
      macroRegion: exactCountry.region,
    };
  }

  const macro = REGION_ALIAS_INDEX.get(lower) || REGION_ALIAS_INDEX.get(normalized);
  if (macro) {
    return {
      code: `REG:${macro.id}`,
      label: macro.label,
      macroRegion: macro.id,
    };
  }

  // Accept a country followed by a qualifier, without guessing across multiple locations.
  const qualifiedName = normalized.match(/^([^()]+)\s*\([^()]+\)$/)?.[1]?.trim();
  const qualifiedCountry = qualifiedName && (EXACT_NAME_INDEX.get(qualifiedName) || ALIAS_INDEX.get(qualifiedName));
  if (qualifiedCountry) {
    return { code: qualifiedCountry.code, label: qualifiedCountry.name, macroRegion: qualifiedCountry.region };
  }

  // Unknown or new X region string: preserve literal label without guessing ISO code
  return {
    code: `RAW:${normalized.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32)}`,
    label: cleaned.replace(/\s+/g, ' ').trim(),
    macroRegion: null,
  };
}

/**
 * Conservatively parses self-reported profile bio location strings (e.g. "San Francisco, CA", "Tokyo", "London, UK").
 * Returns null rather than guessing when ambiguous or novelty text.
 */
export function parseSelfReportedLocation(raw: string | null | undefined): {
  code: string | null;
  label: string | null;
  macroRegion: MacroRegionId | null;
} {
  const cleaned = String(raw || '').trim();
  if (!cleaned || cleaned.length > 80) return { code: null, label: null, macroRegion: null };
  const lower = normalizeGeoText(cleaned).replace(/[|•·]/g, ',');
  if (NON_GEO_DENYLIST.has(lower)) return { code: null, label: null, macroRegion: null };

  // Strip trailing/leading emojis & punctuation carefully
  const parts = lower
    .split(',')
    .map((p) => p.replace(/[^\p{L}\p{N}\s.'-]/gu, '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // Check from most-specific rightmost token (e.g. "Austin, TX, USA" -> check USA, then Austin)
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (!part || NON_GEO_DENYLIST.has(part)) continue;
    // Skip 2-letter code ambiguity inside US city/state unless US state abbreviations explicitly mapped
    if (part.length === 2 && !['uk', 'us', 'eu'].includes(part)) continue;
    const match = EXACT_NAME_INDEX.get(part) || ALIAS_INDEX.get(part);
    if (match) {
      return { code: match.code, label: match.name, macroRegion: match.region };
    }
  }

  // Whole-string exact check (excluding short 2-letter codes that collide with common words like "in", "is", "me", "to", "no", "it")
  const whole = lower.replace(/[^\p{L}\p{N}\s.'-]/gu, '').replace(/\s+/g, ' ').trim();
  if (whole.length >= 3) {
    const match = EXACT_NAME_INDEX.get(whole) || ALIAS_INDEX.get(whole);
    if (match) {
      return { code: match.code, label: match.name, macroRegion: match.region };
    }
  }

  // Flag emoji detection (Regional Indicator Pairs)
  const flagMatch = cleaned.match(/[\u{1F1E6}-\u{1F1FF}]{2}/gu);
  if (flagMatch && flagMatch.length === 1) {
    const chars = [...flagMatch[0]];
    const code = chars
      .map((ch) => String.fromCharCode(ch.codePointAt(0)! - 0x1f1e6 + 65))
      .join('');
    const country = COUNTRY_BY_CODE.get(code);
    if (country) {
      return { code: country.code, label: country.name, macroRegion: country.region };
    }
  }

  return { code: null, label: null, macroRegion: null };
}

export function buildGeoMetadata(params: {
  accountId: string;
  handle: string;
  platformLocation?: string | null;
  locationAccurate?: boolean | null;
  profileLocation?: string | null;
  refreshDays?: number;
  previous?: GeoMetadata | null;
  observedAt?: number;
}): GeoMetadata {
  const now = Date.now();
  const obsTs =
    typeof params.observedAt === 'number' && Number.isFinite(params.observedAt) && params.observedAt > 0
      ? params.observedAt
      : now;
  const ttlMs = Math.max(1, params.refreshDays ?? 7) * 86400_000;
  const rawPlatform = params.platformLocation ? String(params.platformLocation).trim() : null;
  const rawProfile = params.profileLocation ? String(params.profileLocation).trim() : null;

  if (rawPlatform) {
    const resolved = resolvePlatformLocation(rawPlatform);
    return {
      accountId: params.accountId,
      handle: params.handle.toLowerCase(),
      code: resolved.code,
      label: resolved.label,
      macroRegion: resolved.macroRegion,
      provenance: 'platform_inferred',
      locationAccurate: params.locationAccurate ?? null,
      rawProfileLocation: rawProfile ?? params.previous?.rawProfileLocation ?? null,
      rawPlatformLocation: rawPlatform,
      updatedAt: obsTs,
      nextRefreshAt: obsTs + ttlMs,
      attempts: (params.previous?.attempts || 0) + 1,
      negativeUntil: null,
      lastFailureAt: null,
      consecutiveFailures: 0,
    };
  }

  // Never downgrade an already cached platform_inferred location unless explicitly invalidated
  if (params.previous?.provenance === 'platform_inferred' && params.previous.code) {
    const prevNormCode = normalizeCountryCode(params.previous.code);
    return {
      ...params.previous,
      accountId: /^\d+$/.test(params.accountId) ? params.accountId : params.previous.accountId,
      handle: params.handle ? params.handle.toLowerCase() : params.previous.handle,
      code: prevNormCode,
      macroRegion: getAuthoritativeRegionForCode(prevNormCode) ?? params.previous.macroRegion ?? null,
      rawProfileLocation: rawProfile ?? params.previous.rawProfileLocation,
    };
  }

  if (rawProfile) {
    const parsed = parseSelfReportedLocation(rawProfile);
    if (parsed.code) {
      return {
        accountId: params.accountId,
        handle: params.handle.toLowerCase(),
        code: parsed.code,
        label: parsed.label,
        macroRegion: parsed.macroRegion,
        provenance: 'profile_self_reported',
        locationAccurate: null,
        rawProfileLocation: rawProfile,
        rawPlatformLocation: null,
        updatedAt: obsTs,
        nextRefreshAt: obsTs + Math.min(ttlMs, 2 * 86400_000),
        attempts: (params.previous?.attempts || 0) + 1,
      };
    }
  }

  return {
    accountId: params.accountId,
    handle: params.handle.toLowerCase(),
    code: null,
    label: null,
    macroRegion: null,
    provenance: 'unknown',
    locationAccurate: null,
    rawProfileLocation: rawProfile,
    rawPlatformLocation: null,
    updatedAt: obsTs,
    nextRefreshAt: obsTs + 86400_000,
    attempts: (params.previous?.attempts || 0) + 1,
  };
}

export function preferredGeo(a?: GeoMetadata | null, b?: GeoMetadata | null): GeoMetadata | null {
  if (!a) return b ?? null;
  if (!b) return a;
  const rank = (geo: GeoMetadata) => geo.provenance === 'platform_inferred' ? 2
    : geo.provenance === 'profile_self_reported' ? 1 : 0;
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra > rb ? a : b;
  const aCode = a.code ? 1 : 0;
  const bCode = b.code ? 1 : 0;
  if (aCode !== bCode) return aCode > bCode ? a : b;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  const aNum = /^\d+$/.test(a.accountId) ? 1 : 0;
  const bNum = /^\d+$/.test(b.accountId) ? 1 : 0;
  if (aNum !== bNum) return aNum > bNum ? a : b;
  return b;
}

export function reconcileGeoMetadata(
  incoming: GeoMetadata,
  existing?: GeoMetadata | null,
): GeoMetadata {
  const normCode = normalizeCountryCode(incoming.code);
  const authRegion = getAuthoritativeRegionForCode(normCode) ?? (normCode?.startsWith('RAW:') ? null : normalizeRegionId(incoming.macroRegion));
  const normalizedIncoming: GeoMetadata = {
    ...incoming,
    handle: String(incoming.handle || existing?.handle || '').toLowerCase(),
    code: normCode,
    macroRegion: authRegion,
  };
  if (!existing) return normalizedIncoming;
  const normalizedExisting: GeoMetadata = {
    ...existing,
    code: normalizeCountryCode(existing.code),
    macroRegion:
      getAuthoritativeRegionForCode(existing.code) ??
      (normalizeCountryCode(existing.code)?.startsWith('RAW:') ? null : normalizeRegionId(existing.macroRegion)),
  };
  const merged = preferredGeo(normalizedExisting, normalizedIncoming) ?? normalizedIncoming;
  const mergedId = /^\d+$/.test(normalizedIncoming.accountId)
    ? normalizedIncoming.accountId
    : /^\d+$/.test(normalizedExisting.accountId)
    ? normalizedExisting.accountId
    : merged.accountId;
  const mergedHandle =
    merged === normalizedIncoming
      ? normalizedIncoming.handle || normalizedExisting.handle
      : normalizedIncoming.updatedAt >= normalizedExisting.updatedAt && normalizedIncoming.handle
      ? normalizedIncoming.handle
      : normalizedExisting.handle;
  return {
    ...merged,
    accountId: mergedId,
    handle: mergedHandle,
  };
}

export function relatedLocationAuthors(post: PostCandidate): { id: string; handle: string }[] {
  const authors: { id: string; handle: string }[] = [];
  if (post.quotedPost?.authorHandle) {
    authors.push({ id: post.quotedPost.authorId, handle: post.quotedPost.authorHandle.toLowerCase() });
  }
  if (post.repostedByHandle) {
    const handle = post.repostedByHandle.toLowerCase();
    authors.push({ id: post.repostedById || ('handle:' + handle), handle });
  }
  return authors.filter(({ handle }) => handle !== post.authorHandle && /^[a-z0-9_]{1,15}$/.test(handle));
}

export function geoForPost(geoMap: Map<string, GeoMetadata>, authorId: string, handle: string): GeoMetadata | null {
  const account = geoMap.get(authorId);
  const alias = geoMap.get('@' + handle.toLowerCase());
  if (alias && /^\d+$/.test(alias.accountId) && /^\d+$/.test(authorId) && alias.accountId !== authorId) {
    return account ?? null;
  }
  return preferredGeo(account, alias);
}

export function formatGeoProvenanceLabel(provenance: GeoProvenance): string {
  switch (provenance) {
    case 'platform_inferred':
      return 'Account Based In (X metadata)';
    case 'profile_self_reported':
      return 'Self-reported profile location';
    default:
      return 'Unknown location';
  }
}
