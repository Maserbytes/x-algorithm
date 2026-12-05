import { expect, it } from 'vitest';
import { classifyHomeRequest, suppressAutomaticHomeUpdate } from '../src/injected/home-refresh';
import { FeedSessionStats } from '../src/content/feed-session';

const url = (variables: unknown) => new URL('https://x.com/i/api/graphql/fixture/HomeTimeline?variables=' +
  encodeURIComponent(JSON.stringify(variables)));

it('distinguishes initial and browser reload, pagination, manual, automatic and unknown requests', () => {
  expect(classifyHomeRequest('HomeTimeline', url({ requestContext: 'background_refresh' }), false, false)).toBe('initial');
  expect(classifyHomeRequest('HomeTimeline', url({ cursor: 'next', requestContext: 'auto' }), true, false)).toBe('pagination');
  expect(classifyHomeRequest('HomeTimeline', url({ requestContext: 'ptr' }), true, false)).toBe('manual');
  expect(classifyHomeRequest('HomeLatestTimeline', url({ requestContext: 'polling' }), true, true)).toBe('manual');
  expect(classifyHomeRequest('HomeLatestTimeline', url({ requestContext: 'polling' }), true, false)).toBe('automatic');
  expect(classifyHomeRequest('HomeTimeline', url({ requestContext: 'launch' }), true, false)).toBe('unclassified');
  expect(classifyHomeRequest('SearchTimeline', url({ requestContext: 'auto' }), true, false)).toBe('unrelated');
});

it('holds only recognized successful Home instructions and does not mutate ambiguous responses', () => {
  const input = { data: { home: { home_timeline_urt: { instructions: [
    { type: 'TimelineClearCache' }, { type: 'TimelineAddEntries', entries: [1] },
  ] } } } };
  expect(suppressAutomaticHomeUpdate(input, 'SearchTimeline')).toBe(false);
  expect(suppressAutomaticHomeUpdate(input, 'HomeTimeline')).toBe(true);
  expect(input.data.home.home_timeline_urt.instructions).toEqual([]);
  const unknown = { data: { home: { home_latest_urt: { instructions: [{ type: 'UnfamiliarOperation' }] } } } };
  expect(suppressAutomaticHomeUpdate(unknown, 'HomeLatestTimeline')).toBe(false);
  expect(unknown.data.home.home_latest_urt.instructions).toHaveLength(1);
});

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
