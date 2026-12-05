import type { PostCandidate, UserPreferences } from '../types/domain';

export interface FeedCountryPlan {
  rules: string;
  filterRules: string;
  ready: Array<{ id: string; signature: string; identity: string; validUntil: number }>;
  lookupHandles: string[];
  retryAt: number;
  blocked: Array<{ id: string; identity: string; reason: string; validUntil: number }>;
}

export function feedCountryIdentity(post: Pick<PostCandidate, 'authorHandle' | 'quotedPost' | 'repostedByHandle'>): string {
  return [post.authorHandle, post.quotedPost?.authorHandle, post.repostedByHandle].join('|').toLowerCase();
}

export function liveFilterSettings(value: UserPreferences): string {
  // A storage change and the background broadcast can deliver the same rules
  // with different key order. Treat them as one change, including nested prefs.
  return JSON.stringify([value.filterEnabled, value.filters, value.country, value.ragebait,
    value.accountOverrides, value.strictExcludedTopics, value.topicPreferences, value.customInterests],
    (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
      : item);
}

export function feedContentSignature(post: PostCandidate): string {
  return JSON.stringify([
    feedCountryIdentity(post),
    post.quotedPost?.id ?? null,
    Boolean(post.isPromoted),
    Boolean(post.aiMediaDisclosed),
  ]);
}
