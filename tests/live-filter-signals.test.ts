import { expect, it } from 'vitest';
import { parseAboutAccountPayload } from '../src/collector/graphql-parser';
import { buildGeoMetadata, geoForPost } from '../src/geo/countries';
import { disclosedAiReason, photosForAiDetection, textForAiDetection } from '../src/ml/ai-content';
import type { PostCandidate } from '../src/types/domain';
import { classifyOrganicPromotion, promotionEnabled, setNativeAds } from '../src/filters/promotion';
import { createDefaultPreferences } from '../src/presets/defaults';

it('uses platform country metadata even when a numeric author ID holds weaker profile data', () => {
  const parsed = parseAboutAccountPayload({ data: { user_result_by_screen_name: { result: {
    rest_id: '123', aboutProfile: { accountBasedIn: 'India', locationAccurate: false },
  } } } }, 'Example');
  expect(parsed).toMatchObject({ accountId: '123', handle: 'example', accountBasedIn: 'India', locationAccurate: false });
  const profile = buildGeoMetadata({ accountId: '123', handle: 'example', profileLocation: 'New York' });
  const platform = buildGeoMetadata({ accountId: '123', handle: 'example', platformLocation: parsed?.accountBasedIn });
  const map = new Map([['123', profile], ['@example', platform]]);
  expect(geoForPost(map, '123', 'example')?.code).toBe('IN');
  expect(geoForPost(map, 'handle:example', 'example')?.code).toBe('IN');
  expect(geoForPost(map, '789', 'example')).toBeNull();
});

it('treats AI disclosure and text about AI differently, and only scans approved photo URLs', () => {
  const post = {
    text: 'I wrote about how to spot AI-generated images.',
    language: 'en',
    media: [
      { id: '1', type: 'photo', url: 'https://pbs.twimg.com/media/test?format=jpg&name=large' },
      { id: '2', type: 'photo', url: 'https://example.com/media/remote.jpg' },
    ],
  } as PostCandidate;
  expect(disclosedAiReason(post)).toBeNull();
  expect(disclosedAiReason({ ...post, aiMediaDisclosed: true })).toBe('Made with AI label on X');
  expect(disclosedAiReason({ ...post, text: 'This image was generated with AI.' })).toBeTruthy();
  expect(disclosedAiReason({ ...post, text: 'This image was generated with AI? Look at the film negative.' })).toBeNull();
  expect(disclosedAiReason({ ...post, text: 'This photo was edited using ChatGPT to remove dust.' })).toBeNull();
  expect(disclosedAiReason({ ...post, text: 'We read about the image “Generated with ChatGPT”.' })).toBeNull();
  expect(disclosedAiReason({ ...post, text: 'A winter scene.\nGenerated with Midjourney https://t.co/aB3XZ' })).toBeTruthy();
  expect(disclosedAiReason({ ...post, media: [], text: 'Generated with Midjourney https://t.co/aB3XZ' })).toBeNull();
  expect(disclosedAiReason({ ...post, text: 'Generated with Midjourney for the discussion below' })).toBeNull();
  expect(disclosedAiReason({ ...post, text: 'Generated with Midjourney https://example.test' })).toBeNull();
  expect(disclosedAiReason({ ...post, text: 'AI-generated artwork. https://t.co/AbC123' })).toBeTruthy();
  expect(disclosedAiReason({ ...post, text: 'AI-generated artwork? This is a painting.' })).toBeNull();
  const quoteOnly = { ...post, media: [], quotedPost: { id: '2', authorId: '3', authorHandle: 'artist', authorName: 'Artist', isVerified: false, createdAt: 0, text: '', media: post.media } };
  expect(disclosedAiReason({ ...quoteOnly, text: 'AI-generated artwork' })).toBeNull();
  expect(disclosedAiReason({ ...post, text: '#AIart' })).toBeTruthy();
  expect(disclosedAiReason({ ...post, text: 'Original fan art.\n#fanart #AIイラスト' })).toBeTruthy();
  expect(disclosedAiReason({ ...post, text: 'Made a little AI art gallery for a friend.' })).toBeTruthy();
  expect(disclosedAiReason({ ...post, text: 'I dislike the noise about #AIart' })).toBeNull();
  expect(disclosedAiReason({ ...quoteOnly, quotedPost: { ...quoteOnly.quotedPost, text: '#AIart' } })).toMatch(/Quoted author/);
  expect(photosForAiDetection(quoteOnly, 'sieve-q8')).toEqual(['https://pbs.twimg.com/media/test?format=jpg&name=large']);
  expect(textForAiDetection(post)).toBeNull();
  expect(photosForAiDetection(post)).toEqual(['https://pbs.twimg.com/media/test?format=jpg&name=small']);
});

it('keeps native ad controls independent from legacy organic promotion defaults', () => {
  const legacy = createDefaultPreferences().filters;
  const changed = setNativeAds(legacy, false);
  expect(changed.hideAdsPromotions).toBe(false);
  expect(promotionEnabled(changed, 'sponsorship')).toBe(true);
  const post = (text: string) => ({ text } as PostCandidate);
  expect(classifyOrganicPromotion(post('Affiliate links: I used these tools.'))).toBe('affiliate');
  expect(classifyOrganicPromotion(post('I earn a commission when a house sells.'))).toBeNull();
  expect(classifyOrganicPromotion(post('We published a new dashboard with better accessibility.'))).toBeNull();
  expect(classifyOrganicPromotion(post('Buy now, guaranteed returns.'))).toBe('spam');
});

it('does not mistake quoted ads, affiliate education or questions for the author’s promotion', () => {
  const classify = (text: string) => classifyOrganicPromotion({ text } as PostCandidate);
  expect(classify('A caller told me “Buy now, guaranteed returns.” I walked away.')).toBeNull();
  expect(classify('A scam screenshot said "#ad"; the replies spotted it.')).toBeNull();
  expect(classify('How do #affiliate links work?')).toBeNull();
  expect(classify('What does #affiliate mean?')).toBeNull();
  expect(classify('Sponsored by whom?')).toBeNull();
  expect(classify('Sponsored by Example Studio? No, it is an independent review.')).toBeNull();
  expect(classify('This post contains affiliate links? No.')).toBeNull();
  expect(classify('Sponsored by "Example Studio"')).toBe('sponsorship');
  expect(classify('Affiliate disclosure: I tested this before recommending it.')).toBe('affiliate');
  expect(classify('This is the lens I use. #affiliate and sample shots in the thread.')).toBe('affiliate');
  expect(classify('Paid partnership with Example Studio\nI disclose every paid post.')).toBe('sponsorship');
});
