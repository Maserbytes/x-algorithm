import type { FilteredPostRecord, GeoMetadata, PostCandidate } from '../types/domain';
import { COUNTRIES, formatGeoProvenanceLabel, relatedLocationAuthors } from './countries';
import { evaluatePostPreRender, type L0BlockedAccounts, type L1CountryCache, type PreRenderFilterConfig } from './country-cache';

export function formatBlockedStageLabel(stage?: FilteredPostRecord['blockedStage']): string {
  switch (stage) {
    case 'dom_live':
      return 'Live DOM hidden';
    case 'fallback':
      return 'Fallback hidden';
    case 'pre_render':
      return 'Pre-render stripped';
    case 'ranked_preview':
      return 'Ranked preview only';
    default:
      return 'Stage not recorded';
  }
}

export function hasRecordedLocation(rec: FilteredPostRecord): boolean {
  // Explicit null is a captured unknown, not permission to attach current data.
  return rec.matchedLocationCode !== undefined || rec.matchedLocationLabel !== undefined ||
    rec.matchedProvenance !== undefined;
}

export function preserveRecordedCountryAudit(
  existing: FilteredPostRecord, incoming: FilteredPostRecord,
): boolean {
  if (existing.category !== 'country' || incoming.category !== 'country') return false;
  // Recomputing the ranked candidate pool never proves a native-timeline removal.
  const existingLiveStage = existing.blockedStage && existing.blockedStage !== 'ranked_preview';
  if (incoming.blockedStage === 'ranked_preview') {
    return Boolean(existingLiveStage || hasRecordedLocation(existing));
  }
  return Boolean(existing.blockedStage || hasRecordedLocation(existing)) &&
    !incoming.blockedStage && !hasRecordedLocation(incoming);
}

// Enrichment of legacy records is viewer-only. Never persist current cache data
// as historical evidence, and never pair a quote/repost handle with the outer ID.
export function enrichCountryAuditRecord(
  rec: FilteredPostRecord,
  post: PostCandidate | undefined,
  lookup: (accountId: string, handle: string) =>
    Pick<GeoMetadata, 'handle' | 'code' | 'label' | 'provenance'> | null,
): FilteredPostRecord {
  const normalize = (value: string | null | undefined) => (value ?? '').replace(/^@/, '').toLowerCase();
  const reasonMention = rec.reasons.map((reason) => /\(@([a-z0-9_]{1,15})\)/i.exec(reason)?.[1]).find(Boolean);
  const matchedHandle = normalize(rec.matchedHandle || reasonMention || rec.authorHandle);
  // Do not guess the subtype from different handles alone. A historical row
  // can outlive its saved post, and the same account may have both roles.
  const samePost = post?.id === rec.postId && normalize(post?.authorHandle) === normalize(rec.authorHandle);
  const distinct = Boolean(matchedHandle && matchedHandle !== normalize(rec.authorHandle));
  const quoted = samePost && distinct && normalize(post?.quotedPost?.authorHandle) === matchedHandle;
  const reposted = samePost && distinct && normalize(post?.repostedByHandle) === matchedHandle;
  const matchedAccountRole = quoted === reposted ? undefined : quoted ? 'quoted' : 'reposter';
  let cachedGeo: ReturnType<typeof lookup> = null;
  if (post && matchedHandle && !hasRecordedLocation(rec)) {
    const author = [{ id: post.authorId, handle: post.authorHandle }, ...relatedLocationAuthors(post)]
      .find(({ handle }) => normalize(handle) === matchedHandle);
    const hit = author && lookup(author.id, matchedHandle);
    if (hit && normalize(hit.handle) === matchedHandle && (hit.code || hit.label)) cachedGeo = hit;
  }
  return {
    ...rec,
    authorName: rec.authorName || post?.authorName,
    textSnippet: rec.textSnippet || post?.text?.replace(/\s+/g, ' ').trim().slice(0, 220) || undefined,
    matchedHandle: matchedHandle || rec.authorHandle,
    matchedAccountRole,
    ...(cachedGeo ? {
      locationFromCurrentCache: true,
      matchedLocationCode: cachedGeo.code,
      matchedLocationLabel: cachedGeo.label,
      matchedProvenance: cachedGeo.provenance,
    } : {}),
  };
}

export function currentCountryAuditLocation(
  rec: FilteredPostRecord, post: PostCandidate | undefined, config: PreRenderFilterConfig,
  cache: L1CountryCache, blocked: L0BlockedAccounts, now = Date.now(),
): FilteredPostRecord['currentLocation'] {
  if (!post) return;
  const matched = [{ id: post.authorId, handle: post.authorHandle }, ...relatedLocationAuthors(post)]
    .find(({ id, handle }) => /^\d+$/.test(id) && handle.toLowerCase() === rec.matchedHandle);
  if (!matched) return;
  const entry = cache.peek(matched.id, matched.handle);
  if (!entry || entry.accountId !== matched.id) return;
  const decision = evaluatePostPreRender({ id: post.id, authors: [matched] }, {
    ...config, blockedHandles: [], blockedOverrideHandles: [],
  }, cache, now, blocked);
  return {
    label: entry.label ?? entry.code, provenance: entry.provenance, accurate: entry.locationAccurate,
    status: decision.verdict === 'block_country' ? 'excluded' : decision.verdict === 'withhold_strict' ? 'withheld' : 'allowed',
    reason: decision.reason,
  };
}

export function formatBlockedLocationSummary(rec: FilteredPostRecord): {
  locationText: string;
  provenanceText: string;
  matchedHandle: string;
  isDifferentAccount: boolean;
  matchedAccountLabel: string;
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
    provenanceText: (rec.locationFromCurrentCache ? 'Current cache: ' : '') +
      formatGeoProvenanceLabel(rec.matchedProvenance ?? 'unknown'),
    matchedHandle,
    isDifferentAccount: Boolean(matchedHandle && authorHandle && matchedHandle !== authorHandle),
    matchedAccountLabel: rec.matchedAccountRole === 'quoted' ? 'Quoted author' :
      rec.matchedAccountRole === 'reposter' ? 'Reposted by' :
      matchedHandle && authorHandle && matchedHandle !== authorHandle ? 'Related account' : 'Post author',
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
