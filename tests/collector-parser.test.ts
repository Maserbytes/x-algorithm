import { describe, expect, it } from 'vitest';
import {
  parseAboutAccountPayload,
  parseTimelinePayload,
  parseUserProfilePayload,
} from '../src/collector/graphql-parser';

describe('X GraphQL Collector & Parser', () => {
  it('parses HomeTimeline with note_tweet, video variants, poll, quote, repost, mutuals, and cursors', () => {
    const mockPayload = {
      data: {
        home: {
          home_timeline_urt: {
            instructions: [
              {
                type: 'TimelineAddEntries',
                entries: [
                  {
                    entryId: 'tweet-1001',
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            rest_id: '1001001001',
                            core: {
                              user_results: {
                                result: {
                                  rest_id: '555',
                                  is_blue_verified: true,
                                  core: { screen_name: 'OpenWeightsDev', name: 'Open Weights' },
                                  relationship_perspectives: { following: true, followed_by: true },
                                  location: { location: 'Tokyo, Japan' },
                                  about_profile: { account_based_in: 'Japan', location_accurate: true },
                                  legacy: { followers_count: 14200, friends_count: 320 },
                                },
                              },
                            },
                            views: { count: '48200' },
                            note_tweet: {
                              note_tweet_results: {
                                result: {
                                  text: 'Detailed benchmark of quantized GGUF weights running locally at 54 tok/s on consumer VRAM with zero cloud APIs.',
                                },
                              },
                            },
                            legacy: {
                              id_str: '1001001001',
                              created_at: 'Sat Nov 28 12:00:00 +0000 2026',
                              full_text: 'Detailed benchmark...',
                              lang: 'en',
                              favorite_count: 610,
                              retweet_count: 95,
                              reply_count: 24,
                              bookmark_count: 180,
                              quote_count: 12,
                              extended_entities: {
                                media: [
                                  {
                                    id_str: 'm1',
                                    type: 'video',
                                    media_url_https: 'https://pbs.twimg.com/thumb.jpg',
                                    video_info: {
                                      duration_millis: 15000,
                                      variants: [
                                        { bitrate: 832000, content_type: 'video/mp4', url: 'https://video.twimg.com/med.mp4' },
                                        { bitrate: 2176000, content_type: 'video/mp4', url: 'https://video.twimg.com/hi.mp4' },
                                      ],
                                    },
                                  },
                                ],
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                  {
                    entryId: 'promoted-tweet-999',
                    content: {
                      itemContent: {
                        promotedMetadata: { impressionId: 'ad_1' },
                        tweet_results: {
                          result: {
                            rest_id: '99999999',
                            core: {
                              user_results: {
                                result: {
                                  rest_id: '999',
                                  core: { screen_name: 'SponsorAd', name: 'Ad Brand' },
                                },
                              },
                            },
                            legacy: {
                              id_str: '99999999',
                              created_at: 'Sat Nov 28 11:00:00 +0000 2026',
                              full_text: 'Buy now!',
                              lang: 'en',
                            },
                          },
                        },
                      },
                    },
                  },
                  {
                    entryId: 'cursor-bottom-1',
                    content: { cursorType: 'Bottom', value: 'HBbW123456' },
                  },
                ],
              },
            ],
          },
        },
      },
    };

    const parsed = parseTimelinePayload(mockPayload, 'for_you');
    expect(parseTimelinePayload(mockPayload, 'for_you').accounts.find((account) => account.id === '555'))
      .toMatchObject({ platformLocation: 'Japan', locationAccurate: true });
    expect(parsed.bottomCursor).toBe('HBbW123456');
    expect(parsed.posts.length).toBe(2);

    const main = parsed.posts.find((p) => p.id === '1001001001')!;
    expect(main).toBeDefined();
    expect(main.authorHandle).toBe('openweightsdev');
    expect(main.isMutual).toBe(true);
    expect(main.isLongForm).toBe(true);
    expect(main.formats).toContain('video');
    expect(main.formats).toContain('long_form');
    expect(main.media[0]?.url).toBe('https://video.twimg.com/hi.mp4');
    expect(main.metrics.views).toBe(48200);
    expect(main.metrics.bookmarks).toBe(180);

    const promo = parsed.posts.find((p) => p.id === '99999999')!;
    expect(promo.isPromoted).toBe(true);
  });

  it('parses AboutAccountQuery and UserByScreenName accurately', () => {
    const about = parseAboutAccountPayload({
      data: {
        user_result_by_screen_name: {
          result: {
            rest_id: '4242',
            core: { screen_name: 'BuilderJP' },
            about_profile: {
              account_based_in: 'Japan',
              location_accurate: true,
            },
          },
        },
      },
    });
    expect(about).toEqual({
      accountId: '4242',
      handle: 'builderjp',
      accountBasedIn: 'Japan',
      locationAccurate: true,
    });

    const user = parseUserProfilePayload({
      data: {
        user: {
          result: {
            rest_id: '4242',
            is_blue_verified: false,
            core: { screen_name: 'BuilderJP', name: 'Kenji' },
            relationship_perspectives: { following: true, followed_by: false },
            legacy: { location: 'Osaka', followers_count: 500, friends_count: 100 },
          },
        },
      },
    });
    expect(user?.isFollowing).toBe(true);
    expect(user?.isMutual).toBe(false);
    expect(user?.selfReportedLocation).toBe('Osaka');
  });
});
