import type { TimelineTraceSummary } from '../diagnostics/timeline-trace';
import type { UserPreferences } from '../types/domain';

interface SchedulerStatus {
  rateLimited?: boolean;
  budgetPaused?: boolean;
  nativePaused?: boolean;
  pausedUntil?: number;
  backoffUntil?: number;
}

export type LookupStatus = { rateLimitedUntil: number; scheduler?: SchedulerStatus | null };
export type TimelineStatus = LookupStatus & {
  ok: boolean;
  onFeed: boolean;
  domHidden: number;
  analyzed: number;
  kept: number;
  hidden: number;
  canRestorePosition: boolean;
  automaticRefreshesHeld: number;
  trace?: TimelineTraceSummary;
  preFiltered: number;
  strict: { readyCount: number; pendingCount: number; pausedCursor: boolean };
};

export function formatCountryCheckStatus(
  prefs: Pick<UserPreferences, 'filterEnabled' | 'country'>, lookup: LookupStatus | null,
  strictBuffer: TimelineStatus['strict'] | undefined, now = Date.now(),
): string {
  if (!prefs.filterEnabled) return 'Feed filtering is off';
  if (!prefs.country.lookupPlatformMetadata) return 'Automatic checks are off';
  const strict = prefs.country.filteringMode === 'strict';
  const prefix = strict ? 'Strict: ' : '';
  if (strict && strictBuffer?.readyCount) return `Strict: ${strictBuffer.readyCount} verified ready`;
  const scheduler = lookup?.scheduler;
  const backoff = Math.max(lookup?.rateLimitedUntil ?? 0, scheduler?.rateLimited ? scheduler.backoffUntil ?? 0 : 0);
  const budget = scheduler?.budgetPaused ? scheduler.pausedUntil ?? 0 : 0;
  const remaining = (until: number) => until - now < 60_000
    ? `${Math.ceil((until - now) / 1000)}s` : `${Math.ceil((until - now) / 60_000)}m`;
  if (backoff > now) return `${prefix}Paused by rate limit (${remaining(backoff)})`;
  if (budget > now) return `${prefix}Paced by lookup budget (${remaining(budget)})`;
  if (scheduler?.nativePaused) return `${prefix}Waiting for X’s About check`;
  if (strict && (strictBuffer?.pausedCursor || strictBuffer?.pendingCount)) {
    return `Strict: verifying ${strictBuffer.pendingCount || 'authors'}`;
  }
  return strict ? 'Strict checks ready' : 'Smooth checks ready';
}
