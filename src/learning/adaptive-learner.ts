import type {
  LearnedInterestItem,
  PostCandidate,
  RagebaitCategory,
  SemanticAnalysis,
  UserPreferences,
} from '../types/domain';
import {
  addFeedbackEvent,
  addInteractionEvent,
  getLearnedInterests,
  upsertLearnedInterests,
  type FeedbackEvent,
  type InteractionEvent,
} from '../storage/db';
import { encodeLocalSemanticVector } from '../ml/local-encoder';

const INTERACTION_WEIGHTS: Record<InteractionEvent['kind'], number> = {
  like: 4.5,
  bookmark: 7.0,
  repost: 6.5,
  reply: 8.0,
  profile_visit: 3.5,
  dwell: 2.2,
};

export async function recordObservedInteraction(params: {
  kind: InteractionEvent['kind'];
  post?: PostCandidate;
  analysis?: SemanticAnalysis;
  authorHandle: string;
  dwellMs?: number;
  prefs: UserPreferences;
}): Promise<void> {
  const { kind, post, analysis, authorHandle, dwellMs, prefs } = params;
  if (!prefs.learning.enabled) return;

  const enabledMap: Record<InteractionEvent['kind'], boolean> = {
    like: prefs.learning.observeLikes,
    reply: prefs.learning.observeReplies,
    repost: prefs.learning.observeReposts,
    bookmark: prefs.learning.observeBookmarks,
    profile_visit: prefs.learning.observeProfileVisits,
    dwell: prefs.learning.observeDwellTime,
  };
  if (!enabledMap[kind]) return;

  const topicIds = analysis?.topics.slice(0, 2).map((t) => t.topicId) || [];
  const terms = analysis?.extractedTerms.slice(0, 4) || [];
  const now = Date.now();

  await addInteractionEvent({
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    kind,
    postId: post?.id,
    authorHandle: authorHandle.toLowerCase(),
    topicIds,
    terms,
    dwellMs,
    createdAt: now,
  });

  const existing = await getLearnedInterests();
  const map = new Map<string, LearnedInterestItem>(existing.map((i) => [i.key, i]));
  const strengthScale = Math.max(0.1, prefs.learning.strength / 50);
  const deltaBase = INTERACTION_WEIGHTS[kind] * strengthScale;

  const bump = (key: string, label: string, delta: number) => {
    const prev = map.get(key);
    const nextScore = prev
      ? Math.max(-100, Math.min(100, prev.score * 0.96 + delta))
      : Math.max(-100, Math.min(100, delta));
    map.set(key, {
      key,
      label,
      score: Number(nextScore.toFixed(1)),
      interactions: (prev?.interactions || 0) + 1,
      lastUpdatedAt: now,
      pinnedOverride: prev?.pinnedOverride ?? null,
    });
  };

  for (const tid of topicIds) {
    const tLabel = analysis?.topics.find((t) => t.topicId === tid)?.label || tid;
    bump(`topic:${tid}`, tLabel, deltaBase);
  }
  for (const term of terms) {
    bump(`term:${term}`, term, deltaBase * 0.55);
  }

  await upsertLearnedInterests(Array.from(map.values()));
}

export type ExplicitFeedbackAction =
  | { type: 'more_like_this'; post: PostCandidate; analysis: SemanticAnalysis }
  | { type: 'less_like_this'; post: PostCandidate; analysis: SemanticAnalysis }
  | { type: 'prioritize_account'; post: PostCandidate }
  | { type: 'demote_account'; post: PostCandidate }
  | { type: 'never_topic'; post: PostCandidate; analysis: SemanticAnalysis; topicId?: string }
  | { type: 'more_country'; post: PostCandidate; countryCode: string; countryLabel: string }
  | { type: 'less_country'; post: PostCandidate; countryCode: string; countryLabel: string }
  | { type: 'mark_ragebait'; post: PostCandidate; analysis: SemanticAnalysis; category?: RagebaitCategory }
  | {
      type: 'correct_classification';
      post: PostCandidate;
      analysis: SemanticAnalysis;
      isNotRagebait: boolean;
      correctedTopicId?: string;
    };

/**
 * Applies explicit post-menu feedback directly to UserPreferences and persistent feedback prototypes.
 * Returns updated UserPreferences so recommendations re-rank immediately.
 */
export async function applyExplicitFeedback(
  action: ExplicitFeedbackAction,
  prefs: UserPreferences
): Promise<UserPreferences> {
  const next: UserPreferences = structuredClone(prefs);
  const now = Date.now();
  const handle = action.post.authorHandle.toLowerCase();
  const vec = encodeLocalSemanticVector(action.post.text);

  const event: FeedbackEvent = {
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    type: action.type,
    postId: action.post.id,
    authorHandle: handle,
    textSnippet: action.post.text.slice(0, 220),
    vector: vec,
    createdAt: now,
  };

  switch (action.type) {
    case 'more_like_this': {
      const primary = action.analysis.primaryTopicId;
      const cur = next.topicPreferences[primary] ?? 50;
      next.topicPreferences[primary] = Math.min(100, cur + 14);
      event.topicId = primary;
      break;
    }
    case 'less_like_this': {
      const primary = action.analysis.primaryTopicId;
      const cur = next.topicPreferences[primary] ?? 50;
      next.topicPreferences[primary] = Math.max(0, cur - 16);
      event.topicId = primary;
      break;
    }
    case 'prioritize_account': {
      next.accountOverrides[handle] = {
        handle,
        accountId: action.post.authorId,
        mode: 'prioritize',
        weightOffset: 55,
        updatedAt: now,
      };
      break;
    }
    case 'demote_account': {
      next.accountOverrides[handle] = {
        handle,
        accountId: action.post.authorId,
        mode: 'demote',
        weightOffset: -60,
        updatedAt: now,
      };
      break;
    }
    case 'never_topic': {
      const tid = action.topicId || action.analysis.primaryTopicId;
      next.topicPreferences[tid] = 0;
      if (!next.strictExcludedTopics.includes(tid)) {
        next.strictExcludedTopics.push(tid);
      }
      event.topicId = tid;
      break;
    }
    case 'more_country': {
      const cur = next.country.preferences[action.countryCode] ?? 50;
      next.country.preferences[action.countryCode] = Math.min(100, cur + 20);
      if (!next.country.prioritizedCodes.includes(action.countryCode)) {
        next.country.prioritizedCodes.push(action.countryCode);
      }
      next.country.reducedCodes = next.country.reducedCodes.filter((c) => c !== action.countryCode);
      event.countryCode = action.countryCode;
      break;
    }
    case 'less_country': {
      const cur = next.country.preferences[action.countryCode] ?? 50;
      next.country.preferences[action.countryCode] = Math.max(0, cur - 22);
      if (!next.country.reducedCodes.includes(action.countryCode)) {
        next.country.reducedCodes.push(action.countryCode);
      }
      next.country.prioritizedCodes = next.country.prioritizedCodes.filter((c) => c !== action.countryCode);
      event.countryCode = action.countryCode;
      break;
    }
    case 'mark_ragebait': {
      event.correctedLabel = action.category || 'potential_ragebait';
      break;
    }
    case 'correct_classification': {
      event.isNotRagebait = action.isNotRagebait;
      if (action.correctedTopicId) {
        event.topicId = action.correctedTopicId;
        event.correctedLabel = action.correctedTopicId;
      }
      break;
    }
  }

  await addFeedbackEvent(event);
  return next;
}
