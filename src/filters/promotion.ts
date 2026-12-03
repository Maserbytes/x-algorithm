import type { PostCandidate, UserPreferences } from '../types/domain';

export type OrganicPromotion = 'sponsorship' | 'affiliate' | 'spam';
export const ORGANIC_PROMOTIONS = [
  ['sponsorship', 'Paid partnerships'],
  ['affiliate', 'Affiliate marketing'],
  ['spam', 'Promotional spam'],
] as const satisfies Array<readonly [OrganicPromotion, string]>;

const sponsorship = /(?:^|\n)\s*(?:paid (?:partnership|promotion) with|sponsored by|this (?:post|video|thread) is sponsored by)\s+\S|(?:^|[\s(])#(?:ad|sponsored)(?![\w-])/i;
const affiliate = /(?:^|\n)\s*(?:affiliate (?:links?|disclosure)\s*[:—-]|(?:some of |the links in )?this (?:post|thread) contains affiliate links)|(?:^|[\s(])#affiliate(?:link)?(?![\w-])|\bi (?:may |might )?(?:earn|receive) (?:a |an )?commission (?:(?:if|when) you (?:buy|order|purchase)|(?:from|through) (?:these|my|this) links?)\b/i;
const offer = /\b(?:limited[- ]time (?:offer|deal)|buy now|shop now|use (?:my |our |promo |discount )?code|claim (?:your|the) (?:free )?airdrop)\b/i;
const manipulation = /\b(?:guaranteed (?:returns?|profits?)|risk[- ]free (?:profits?|returns?)|100x (?:returns?|profits?|gains?)|dm (?:me|us) (?:now|for (?:access|signals))|act (?:now|before)|only \d+ (?:spots?|slots?) left)\b/i;
const discussingAds = /\b(?:quoted|mocked|discussed|criticized|analys(?:is|ed)|example of|require[sd]?|label(?:s|ing)?|disclo(?:se|sure)|meaning of)\b/i;

export function classifyOrganicPromotion(post: PostCandidate): OrganicPromotion | null {
  const text = post.text.replace(/https?:\/\/\S+/gi, '');
  if (affiliate.test(text)) return 'affiliate';
  if (sponsorship.test(text) && !discussingAds.test(text)) return 'sponsorship';
  if (offer.test(text) && manipulation.test(text) && !discussingAds.test(text)) return 'spam';
  return null;
}

export function promotionEnabled(filters: UserPreferences['filters'], category: OrganicPromotion): boolean {
  return filters.organicPromotions?.[category] ?? filters.hideAdsPromotions;
}

export function setNativeAds(filters: UserPreferences['filters'], enabled: boolean): UserPreferences['filters'] {
  return {
    ...filters, hideAdsPromotions: enabled,
    organicPromotions: {
      sponsorship: promotionEnabled(filters, 'sponsorship'),
      affiliate: promotionEnabled(filters, 'affiliate'),
      spam: promotionEnabled(filters, 'spam'),
    },
  };
}

const reasons: Record<OrganicPromotion, string> = {
  sponsorship: 'Disclosed sponsorship or paid partnership',
  affiliate: 'Disclosed affiliate marketing',
  spam: 'Promotional spam with a sales prompt and pressure tactics',
};

export function organicPromotionReason(post: PostCandidate, filters: UserPreferences['filters']): string | null {
  if (!filters.hideAdsPromotions && !Object.values(filters.organicPromotions ?? {}).some(Boolean)) return null;
  const category = classifyOrganicPromotion(post);
  return category && promotionEnabled(filters, category) ? reasons[category] : null;
}
