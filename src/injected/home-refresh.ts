export type HomeRequestKind = 'initial' | 'pagination' | 'manual' | 'automatic' | 'unclassified' | 'unrelated';

const AUTO = new Set(['auto', 'automatic', 'auto_refresh', 'background', 'background_refresh', 'poll', 'polling']);
const MANUAL = new Set(['ptr', 'pull_to_refresh', 'manual', 'user_refresh']);

export function classifyHomeRequest(op: string, url: URL, initialized: boolean, gesture: boolean): HomeRequestKind {
  if (op !== 'HomeTimeline' && op !== 'HomeLatestTimeline') return 'unrelated';
  let variables: Record<string, unknown>;
  try { variables = JSON.parse(url.searchParams.get('variables') ?? '{}') ?? {}; }
  catch { return 'unclassified'; }
  if (typeof variables.cursor === 'string' && variables.cursor.trim()) return 'pagination';
  if (!initialized) return 'initial';
  const context = typeof variables.requestContext === 'string' ? variables.requestContext.toLowerCase() : '';
  if (gesture || MANUAL.has(context)) return 'manual';
  if (AUTO.has(context)) return 'automatic';
  return 'unclassified';
}

/** Keep the request and its status intact. Only recognized Home update instructions are suppressed. */
export function suppressAutomaticHomeUpdate(payload: any, op: string): boolean {
  const key = op === 'HomeTimeline' ? 'home_timeline_urt' : op === 'HomeLatestTimeline' ? 'home_latest_urt' : null;
  const holder = key && payload?.data?.home?.[key];
  if (!Array.isArray(holder?.instructions) || payload?.errors?.length) return false;
  const canSuppress = new Set(['TimelineAddEntries', 'TimelineReplaceEntry', 'TimelineClearCache',
    'TimelinePinEntry', 'TimelineAddToModule', 'TimelineShowAlert']);
  const instructions = holder.instructions as Array<{ type?: string }>;
  if (!instructions.length || instructions.some((item) => !canSuppress.has(item?.type ?? ''))) return false;
  holder.instructions = [];
  return true;
}

export function isManualHomeControl(target: EventTarget | null): boolean {
  const control = target instanceof Element
    ? target.closest('button, [role="button"], [role="tab"], a[href="/home"]') : null;
  if (!control) return false;
  const label = (control.getAttribute('aria-label') || control.textContent || '').trim();
  return control.matches('a[href="/home"], [role="tab"][aria-selected="true"]') ||
    /^(?:show|see|load)\s+(?:\d+\+?\s+)?(?:new\s+)?posts\b/i.test(label);
}
