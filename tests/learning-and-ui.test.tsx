// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render } from 'preact';
import { BipolarSlider } from '../src/ui/components/BipolarSlider';
import { CountryPicker } from '../src/ui/components/CountryPicker';
import { createDefaultPreferences } from '../src/presets/defaults';
import { rankCandidatePool } from '../src/ranking/ranker';
import { analyzePostLocally, buildCustomInterestVectors } from '../src/ml/semantic-engine';
import type { PostCandidate, SemanticAnalysis } from '../src/types/domain';

describe('UI Components & Explicit Override Hierarchy', () => {
  it('renders BipolarSlider with neutral center tick and updates value cleanly', () => {
    const host = document.createElement('div');
    let latest = 50;
    render(
      <BipolarSlider
        label="Open-Source AI"
        value={78}
        onChange={(v) => {
          latest = v;
        }}
      />,
      host
    );

    const badge = host.querySelector('.xa-slider-badge');
    expect(badge?.textContent).toContain('78 · Boost');
    const tick = host.querySelector('.xa-bipolar-tick');
    expect(tick).not.toBeNull();

    const input = host.querySelector('input[type="range"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    input.value = '15';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(latest).toBe(15);
  });

  it('renders CountryPicker and filters searchable countries & regions', async () => {
    const host = document.createElement('div');
    let current = createDefaultPreferences().country;
    render(
      <CountryPicker
        country={current}
        onChange={(next) => {
          current = next;
        }}
      />,
      host
    );

    const searchInput = host.querySelector('input[type="text"]') as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    searchInput.value = 'Japan';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));

    const rows = host.querySelectorAll('.xa-country-row');
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(host.textContent).toContain('Japan');
  });

  it('shows inherited region status in CountryPicker and keeps individual excludedCodes intact when unblocking region', async () => {
    const host = document.createElement('div');
    let current: ReturnType<typeof createDefaultPreferences>['country'] = {
      ...createDefaultPreferences().country,
      excludedCodes: ['IN'],
      blockedRegions: ['south_asia'],
      preferences: { IN: 0 },
    };
    const renderPicker = () =>
      render(
        <CountryPicker
          country={current}
          onChange={(next) => {
            current = next;
          }}
        />,
        host
      );
    renderPicker();

    const searchInput = host.querySelector('input[type="text"]') as HTMLInputElement;
    searchInput.value = 'Sri Lanka';
    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 20));

    expect(host.textContent).toContain('Sri Lanka');
    expect(host.textContent).toContain('via region');

    const southAsiaBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('South Asia')
    ) as HTMLButtonElement | undefined;
    expect(southAsiaBtn).toBeDefined();
    southAsiaBtn!.click();
    await new Promise((r) => setTimeout(r, 20));

    expect(current.blockedRegions).toEqual([]);
    expect(current.excludedCodes).toContain('IN');
  });

  it('ensures explicit preferences override learned interests cleanly', () => {
    const prefs = createDefaultPreferences();
    prefs.topicPreferences = { gaming_esports: 5 }; // Explicit suppression
    prefs.rankingWeights.topicRelevance = 95;
    prefs.rankingWeights.learnedInfluence = 80;

    const post: PostCandidate = {
      id: 'p_override',
      canonicalId: 'p_override',
      authorId: 'u_game',
      authorHandle: 'gamer',
      authorName: 'Gamer',
      authorAvatar: '',
      authorVerified: false,
      authorBlueVerified: false,
      isFollowing: false,
      isFollowedBy: false,
      isMutual: false,
      createdAt: Date.now() - 1000_000,
      collectedAt: Date.now(),
      lastSeenAt: Date.now(),
      sources: ['for_you'],
      kind: 'post',
      isThread: false,
      inReplyToId: null,
      inReplyToHandle: null,
      repostedByHandle: null,
      repostedByName: null,
      text: 'New PlayStation RPG gameplay trailer and Steam patch notes!',
      isLongForm: false,
      language: 'en',
      formats: ['text'],
      media: [],
      poll: null,
      card: null,
      quotedPost: null,
      urls: [],
      hashtags: [],
      mentions: [],
      metrics: { views: 1000, likes: 50, reposts: 5, replies: 2, bookmarks: 3, quotes: 0 },
      viewerState: { liked: false, reposted: false, bookmarked: false },
      textHash: 'hg1',
    };

    const analysis = analyzePostLocally({
      post,
      prefs,
      customInterestVecs: buildCustomInterestVectors(prefs.customInterests),
      clusters: [],
      recentHashCounts: new Map(),
      authorRecentRagebaitCount: 0,
    });
    const analyses = new Map<string, SemanticAnalysis>([[post.id, analysis]]);

    const res = rankCandidatePool({
      posts: [post],
      analyses,
      geoMap: new Map(),
      prefs,
      learnedInterests: [
        {
          key: 'topic:gaming_esports',
          label: 'Gaming & Esports',
          score: 95, // Strong learned affinity, but explicit preference = 5 overrides!
          interactions: 40,
          lastUpdatedAt: Date.now(),
          pinnedOverride: null,
        },
      ],
      feedbackEvents: [],
    });

    const item = res.ranked[0]!;
    expect(item.contributions.some((c) => c.key === 'learned')).toBe(false);
    expect(item.score).toBeLessThan(50);
  });
});
