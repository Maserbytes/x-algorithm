import { expect, it } from 'vitest';
import { parseAboutAccountPayload } from '../src/collector/graphql-parser';
import { buildGeoMetadata, geoForPost } from '../src/geo/countries';
import { disclosedAiReason, photosForAiDetection, textForAiDetection } from '../src/ml/ai-content';
import type { PostCandidate } from '../src/types/domain';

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
  expect(textForAiDetection(post)).toBeNull();
  expect(photosForAiDetection(post)).toEqual(['https://pbs.twimg.com/media/test?format=jpg&name=small']);
});
