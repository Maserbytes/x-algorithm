import type { FilteredPostRecord } from '../types/domain';
import { COUNTRIES, formatGeoProvenanceLabel } from './countries';

export function formatBlockedStageLabel(stage?: FilteredPostRecord['blockedStage']): string {
  switch (stage) {
    case 'dom_live':
      return 'Live DOM hidden';
    case 'fallback':
      return 'Fallback hidden';
    case 'pre_render':
    default:
      return 'Pre-render stripped';
  }
}

export function formatBlockedLocationSummary(rec: FilteredPostRecord): {
  locationText: string;
  provenanceText: string;
  matchedHandle: string;
  isDifferentAccount: boolean;
} {
  const matchedHandle = (rec.matchedHandle || rec.authorHandle || '').replace(/^@/, '').toLowerCase();
  const authorHandle = (rec.authorHandle || '').replace(/^@/, '').toLowerCase();
  const code = rec.matchedLocationCode || null;
  const countryName = code ? COUNTRIES.find((c) => c.code === code)?.name : null;
  const label = rec.matchedLocationLabel || countryName || null;

  let locationText = 'Unverified / Unknown';
  if (
    label &&
    code &&
    !code.startsWith('REG:') &&
    !code.startsWith('RAW:') &&
    !label.toUpperCase().includes(`(${code.toUpperCase()})`)
  ) {
    locationText = `${label} (${code})`;
  } else if (label) {
    locationText = label;
  } else if (code) {
    locationText = code;
  }

  return {
    locationText,
    provenanceText: formatGeoProvenanceLabel(rec.matchedProvenance ?? 'unknown'),
    matchedHandle,
    isDifferentAccount: Boolean(matchedHandle && authorHandle && matchedHandle !== authorHandle),
  };
}

export function buildPostUrl(authorHandle: string, postId: string): string {
  const handle = encodeURIComponent(authorHandle.replace(/^@/, '') || 'i');
  const id = encodeURIComponent(postId);
  return `https://x.com/${handle}/status/${id}`;
}

export function buildAboutAccountUrl(handle: string): string {
  const clean = encodeURIComponent(handle.replace(/^@/, ''));
  return `https://x.com/${clean}/about`;
}

export function formatBlockedTimestamp(ts: number, now = Date.now()): string {
  if (!ts || !Number.isFinite(ts)) return 'Unknown time';
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleString();
}
