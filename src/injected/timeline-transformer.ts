import { resolvePlatformLocation } from '../geo/countries';
import {
  L0BlockedAccounts,
  evaluatePostPreRender,
  type BatchPostAuthors,
  type L1CountryCache,
  type L1GeoEntry,
  type PreRenderFilterConfig,
  type PreRenderVerdict,
} from '../geo/country-cache';
import type { CountrySettings, FeedSource, GeoProvenance } from '../types/domain';

export interface TransformerBlockedRecord {
  postId: string;
  authorHandle: string;
  authorName?: string;
  textSnippet?: string;
  reason: string;
  category: 'country' | 'account' | 'spam_safety';
  matchedHandle?: string;
  matchedLocationCode?: string | null;
  matchedLocationLabel?: string | null;
  matchedProvenance?: GeoProvenance;
}

export interface BufferedStrictEntry {
  id: string;
  source: FeedSource;
  opName: string;
  entry: any;
  meta: BatchPostAuthors;
  bufferedAt: number;
}

export interface TransformTimelineResult {
  supported: boolean;
  modified: boolean;
  payload: any;
  emittedTweetCount: number;
  allowedCount: number;
  blocked: TransformerBlockedRecord[];
  withheld: BufferedStrictEntry[];
  unknownAuthors: Array<{ id: string; handle: string }>;
  staleAuthors: Array<{ id: string; handle: string }>;
  inlineGeoEntries: L1GeoEntry[];
  bottomCursor: string | null;
  topCursor: string | null;
  pausedForStrictBuffer: boolean;
  consumedStrictIds: string[];
  cacheHits: number;
  cacheMisses: number;
}

function normalizeHandle(raw: unknown): string {
  return String(raw || '').trim().replace(/^@/, '').toLowerCase();
}

const NUMERIC_USER_ID_RE = /^\d+$/;

function unwrapUserResult(rawUser: any): any {
  let node = rawUser;
  for (let depth = 0; depth < 4 && node && typeof node === 'object'; depth++) {
    if (node.user && typeof node.user === 'object') {
      node = node.user;
      continue;
    }
    if (node.result && typeof node.result === 'object' && node.result !== node) {
      node = node.result;
      continue;
    }
    break;
  }
  return node;
}

function extractUserIds(rawUser: any, fallbackUserId?: string): { id: string; handle: string } | null {
  const user = unwrapUserResult(rawUser);
  const rawFallbackId = fallbackUserId && NUMERIC_USER_ID_RE.test(fallbackUserId) ? fallbackUserId : '';
  if (!user || typeof user !== 'object') {
    return rawFallbackId ? { id: rawFallbackId, handle: '' } : null;
  }
  if (user.__typename === 'UserUnavailable' || user.__typename === 'UserTombstone') {
    return rawFallbackId ? { id: rawFallbackId, handle: '' } : null;
  }
  const id = String(user.rest_id || user.id_str || rawFallbackId || '').trim();
  const handle = normalizeHandle(user.core?.screen_name || user.legacy?.screen_name || user.screen_name);
  if (!handle) {
    return NUMERIC_USER_ID_RE.test(id) ? { id, handle: '' } : null;
  }
  return { id: id || `handle:${handle}`, handle };
}

function unwrapTweetResult(rawResult: any): any {
  let node = rawResult;
  for (let depth = 0; depth < 5 && node && typeof node === 'object'; depth++) {
    if (node.tweet && typeof node.tweet === 'object') {
      node = node.tweet;
      continue;
    }
    if (node.result && typeof node.result === 'object' && node.result !== node) {
      node = node.result;
      continue;
    }
    break;
  }
  return node;
}

function isUnavailableTweetNode(node: any): boolean {
  return Boolean(
    node &&
      typeof node === 'object' &&
      (node.__typename === 'TweetTombstone' || node.__typename === 'TweetUnavailable') &&
      !node.legacy?.full_text &&
      !node.note_tweet,
  );
}

function hasIdentifiableTweetContent(rawResult: any, itemContent: any): boolean {
  if (!rawResult || typeof rawResult !== 'object') return false;
  const node = unwrapTweetResult(rawResult);
  if (!node || typeof node !== 'object' || isUnavailableTweetNode(node)) return false;
  return Boolean(
    itemContent?.itemType === 'TimelineTweet' ||
      node.__typename === 'Tweet' ||
      node.legacy?.full_text ||
      node.legacy?.id_str ||
      node.note_tweet ||
      (node.rest_id && (node.core || node.legacy || node.views)),
  );
}

function seedInlineAboutGeo(
  rawUser: any,
  cache: L1CountryCache | undefined,
  now: number,
  collected?: Map<string, L1GeoEntry>,
  l0?: L0BlockedAccounts | null,
  country?: CountrySettings,
): void {
  if (!cache) return;
  const user = unwrapUserResult(rawUser);
  if (!user || typeof user !== 'object') return;
  const about = user.about_profile ?? user.aboutProfile;
  if (!about || typeof about !== 'object') return;
  const rawLoc = about.account_based_in ?? about.accountBasedIn ?? about.based_in_country;
  const platformLocation = typeof rawLoc === 'string' ? rawLoc.trim() : '';
  if (!platformLocation) return;

  const id = String(user.rest_id || user.id_str || '');
  const handle = normalizeHandle(user.core?.screen_name || user.legacy?.screen_name || user.screen_name);
  if (!handle && !NUMERIC_USER_ID_RE.test(id)) return;

  const resolved = resolvePlatformLocation(platformLocation);
  const accurateRaw = about.location_accurate ?? about.locationAccurate;
  const nextAccurate = typeof accurateRaw === 'boolean' ? accurateRaw : null;

  const existing = cache.peek(id || null, handle || null);
  if (existing && existing.updatedAt > now) {
    // Preserve authoritative existing metadata across L0 and L1
    if (l0 && country) l0.updateFromEntry(existing, country);
    return;
  }
  if (
    existing?.provenance === 'platform_inferred' &&
    existing.nextRefreshAt > now &&
    existing.code === resolved.code &&
    existing.label === resolved.label &&
    existing.macroRegion === resolved.macroRegion &&
    existing.locationAccurate === nextAccurate
  ) {
    // Even if L1 matches, keep handle & L0 synced cleanly
    if (l0 && country) l0.updateFromEntry(existing, country);
    return;
  }

  const entry: L1GeoEntry = {
    accountId: id || existing?.accountId || `handle:${handle}`,
    handle: handle || existing?.handle || '',
    code: resolved.code,
    label: resolved.label,
    macroRegion: resolved.macroRegion,
    provenance: 'platform_inferred',
    locationAccurate: nextAccurate,
    updatedAt: now,
    nextRefreshAt: now + 7 * 86_400_000,
    negativeUntil: null,
    lastFailureAt: null,
    consecutiveFailures: 0,
  };
  const accepted = cache.set(entry);
  if (l0 && country) l0.updateFromEntry(accepted, country);
  if (
    accepted.accountId === entry.accountId &&
    accepted.code === entry.code &&
    accepted.updatedAt === entry.updatedAt &&
    accepted.locationAccurate === entry.locationAccurate
  ) {
    collected?.set(accepted.handle || accepted.accountId, accepted);
  }
}

interface ExtractedTweetMeta extends BatchPostAuthors {
  authorName?: string;
  textSnippet?: string;
}

function extractAuthorsFromTweetResult(
  rawResult: any,
  isPromotedHint = false,
  cache?: L1CountryCache,
  now = Date.now(),
  collectedGeo?: Map<string, L1GeoEntry>,
  l0?: L0BlockedAccounts | null,
  country?: CountrySettings,
): ExtractedTweetMeta | null {
  if (!rawResult || typeof rawResult !== 'object') return null;
  const tweetNode = unwrapTweetResult(rawResult);
  if (!tweetNode || typeof tweetNode !== 'object') return null;
  if (isUnavailableTweetNode(tweetNode)) return null;
  const legacy = tweetNode.legacy;
  const primaryUserRaw =
    tweetNode.core?.user_results ||
    tweetNode.user_results ||
    rawResult.core?.user_results ||
    rawResult.user_results;
  seedInlineAboutGeo(primaryUserRaw, cache, now, collectedGeo, l0, country);
  const primaryAuthor = extractUserIds(primaryUserRaw, legacy?.user_id_str || rawResult.legacy?.user_id_str);
  const repostResult =
    legacy?.retweeted_status_result?.result ||
    legacy?.retweeted_status_result ||
    tweetNode.retweeted_status_result?.result ||
    tweetNode.retweeted_status_result ||
    rawResult.retweeted_status_result?.result ||
    rawResult.retweeted_status_result;
  const isRepost = Boolean(repostResult || legacy?.retweeted_status_id_str);
  const targetTweet = isRepost ? unwrapTweetResult(repostResult) : tweetNode;
  const targetUserRaw = targetTweet?.core?.user_results || targetTweet?.user_results;
  if (isRepost && targetUserRaw) {
    seedInlineAboutGeo(targetUserRaw, cache, now, collectedGeo, l0, country);
  }
  const targetAuthor = isRepost
    ? extractUserIds(targetUserRaw, targetTweet?.legacy?.user_id_str || legacy?.retweeted_status_user_id_str)
    : primaryAuthor;
  const id = String(tweetNode.rest_id || rawResult.rest_id || legacy?.id_str || '');
  if (!id || (!targetAuthor && !primaryAuthor)) return null;

  const authors: Array<{ id: string; handle: string }> = [];
  const pushAuthor = (cand: { id: string; handle: string } | null) => {
    if (!cand) return;
    if (authors.some((a) => (cand.id && a.id === cand.id) || (cand.handle && a.handle === cand.handle))) return;
    authors.push(cand);
  };
  pushAuthor(targetAuthor);
  pushAuthor(primaryAuthor);

  const quotedRaw =
    targetTweet?.quoted_status_result?.result ||
    targetTweet?.quoted_status_result ||
    tweetNode.quoted_status_result?.result ||
    tweetNode.quoted_status_result ||
    rawResult.quoted_status_result?.result ||
    rawResult.quoted_status_result;
  const quotedTweet = unwrapTweetResult(quotedRaw);
  const quotedUserRaw = quotedTweet?.core?.user_results || quotedTweet?.user_results;
  if (quotedUserRaw) {
    seedInlineAboutGeo(quotedUserRaw, cache, now, collectedGeo, l0, country);
  }
  pushAuthor(extractUserIds(quotedUserRaw, quotedTweet?.legacy?.user_id_str));

  const targetUserRawObj = targetUserRaw ? unwrapUserResult(targetUserRaw) : unwrapUserResult(primaryUserRaw);
  const leadAuthor = authors[0]!;
  const authorName = String(
    targetUserRawObj?.core?.name || targetUserRawObj?.legacy?.name || targetUserRawObj?.name || leadAuthor.handle || leadAuthor.id,
  );
  const rawText = String(
    targetTweet?.note_tweet?.note_tweet_results?.result?.text ??
      tweetNode?.note_tweet?.note_tweet_results?.result?.text ??
      targetTweet?.legacy?.full_text ??
      legacy?.full_text ??
      '',
  )
    .replace(/\s+/g, ' ')
    .trim();
  const textSnippet = rawText.length > 220 ? `${rawText.slice(0, 217)}...` : rawText;

  return {
    id,
    isPromoted: isPromotedHint,
    authors,
    authorName,
    textSnippet,
  };
}

function isCursorEntry(entry: any): { type: 'Top' | 'Bottom' | 'Other'; value: string } | null {
  const cursorObj = entry?.cursorType
    ? entry
    : entry?.content?.cursorType
    ? entry.content
    : entry?.itemContent?.cursorType
    ? entry.itemContent
    : entry?.operation?.cursor;
  if (!cursorObj?.cursorType) {
    if (entry?.content?.entryType === 'TimelineTimelineCursor') {
      const ct = entry.content.cursorType;
      return {
        type: ct === 'Top' ? 'Top' : ct === 'Bottom' ? 'Bottom' : 'Other',
        value: String(entry.content.value || ''),
      };
    }
    return null;
  }
  const ct = cursorObj.cursorType;
  return {
    type: ct === 'Top' ? 'Top' : ct === 'Bottom' ? 'Bottom' : 'Other',
    value: String(cursorObj.value || ''),
  };
}

function findTimelineContainers(payload: any): Array<{ holder: any; instructions: any[] }> {
  const data = payload?.data;
  if (!data || typeof data !== 'object') return [];
  const fastPaths = [
    data.home?.home_timeline_urt,
    data.home?.home_latest_urt,
    data.search_by_raw_query?.search_timeline?.timeline,
    data.user?.result?.timeline_v2?.timeline,
    data.user?.result?.timeline?.timeline,
    data.list?.tweets_timeline?.timeline,
    data.bookmark_timeline_v2?.timeline,
    data.threaded_conversation_with_injections_v2,
    data.explore_page?.body?.initialTimeline?.timeline?.timeline,
  ];
  for (const fp of fastPaths) {
    if (fp && typeof fp === 'object' && Array.isArray(fp.instructions)) {
      return [{ holder: fp, instructions: fp.instructions }];
    }
  }
  const seeds = [
    data.home,
    data.timeline,
    data.user,
    data.user_result,
    data.search_by_raw_query,
    data.bookmark_timeline_v2,
    data.list,
    data.explore_page,
    data,
  ];
  const visited = new Set<any>();
  const containers: Array<{ holder: any; instructions: any[] }> = [];
  const queue = seeds.filter((s) => s && typeof s === 'object');
  let steps = 0;

  while (queue.length && steps < 80) {
    const node = queue.shift();
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);
    steps++;
    if (Array.isArray(node.instructions)) {
      containers.push({ holder: node, instructions: node.instructions });
      continue;
    }
    if (Array.isArray(node)) {
      for (const child of node) {
        if (child && typeof child === 'object') queue.push(child);
      }
    } else {
      for (const val of Object.values(node)) {
        if (val && typeof val === 'object') queue.push(val);
      }
    }
  }
  return containers;
}

function resolveModItemContent(modItem: any): any {
  return modItem?.item?.itemContent ?? modItem?.itemContent ?? modItem?.item?.content?.itemContent ?? null;
}

export function transformTimelinePayload(params: {
  payload: any;
  source: FeedSource;
  opName: string;
  config: PreRenderFilterConfig;
  cache: L1CountryCache;
  l0?: L0BlockedAccounts | null;
  strictBufferSupply?: BufferedStrictEntry[];
  now?: number;
}): TransformTimelineResult {
  const { payload, source, opName, config, cache, l0, strictBufferSupply, now = Date.now() } = params;
  const emptyResult: TransformTimelineResult = {
    supported: false,
    modified: false,
    payload,
    emittedTweetCount: 0,
    allowedCount: 0,
    blocked: [],
    withheld: [],
    unknownAuthors: [],
    staleAuthors: [],
    inlineGeoEntries: [],
    bottomCursor: null,
    topCursor: null,
    pausedForStrictBuffer: false,
    consumedStrictIds: [],
    cacheHits: 0,
    cacheMisses: 0,
  };

  if (!payload || typeof payload !== 'object') return emptyResult;
  const containers = findTimelineContainers(payload);
  if (!containers.length) return emptyResult;

  // Profile timelines (UserTweets) keep tweets on visited profile pages unless blocked explicitly
  const applyCountryOnSource = source !== 'selected_account';
  const effectiveConfig: PreRenderFilterConfig = applyCountryOnSource
    ? config
    : {
        ...config,
        country: { ...config.country, excludedCodes: [], blockedRegions: [], unknownPolicy: 'neutral' },
      };

  const blocked: TransformerBlockedRecord[] = [];
  const withheld: BufferedStrictEntry[] = [];
  const unknownMap = new Map<string, { id: string; handle: string }>();
  const staleMap = new Map<string, { id: string; handle: string }>();
  const inlineGeoMap = new Map<string, L1GeoEntry>();
  let emittedTweetCount = 0;
  let allowedCount = 0;
  let bottomCursor: string | null = null;
  let topCursor: string | null = null;
  let modified = false;
  let cacheHits = 0;
  let cacheMisses = 0;
  let pausedForStrictBuffer = false;
  const consumedStrictIds: string[] = [];
  let suppliedOnce = false;

  const evaluateItemContent = (itemContent: any, entryMetaHint: boolean): {
    verdict: PreRenderVerdict;
    meta: BatchPostAuthors | null;
  } => {
    const promoted = entryMetaHint || Boolean(itemContent?.promotedMetadata);
    const rawResult = itemContent?.tweet_results?.result;
    if (!rawResult) {
      if (effectiveConfig.filterEnabled && effectiveConfig.hideAdsPromotions && promoted) {
        return { verdict: 'block_ad', meta: null };
      }
      return { verdict: 'allow', meta: null };
    }
    const meta = extractAuthorsFromTweetResult(
      rawResult,
      promoted,
      cache,
      now,
      inlineGeoMap,
      l0,
      effectiveConfig.country,
    );
    if (!meta) {
      // In Strict mode, identifiable tweet content whose author identity cannot be recovered must NOT bypass filtering
      if (
        effectiveConfig.filterEnabled &&
        (effectiveConfig.country.filteringMode ?? 'smooth') === 'strict' &&
        applyCountryOnSource &&
        (effectiveConfig.country.excludedCodes.length > 0 ||
          effectiveConfig.country.blockedRegions.length > 0 ||
          effectiveConfig.country.unknownPolicy === 'hide') &&
        hasIdentifiableTweetContent(rawResult, itemContent)
      ) {
        const unresolvedTweetId = String(unwrapTweetResult(rawResult)?.rest_id || rawResult.rest_id || '');
        if (unresolvedTweetId) {
          cacheMisses++;
          return {
            verdict: 'withhold_strict',
            meta: { id: unresolvedTweetId, isPromoted: promoted, authors: [] },
          };
        }
        cacheMisses++;
        return { verdict: 'withhold_strict', meta: null };
      }
      return { verdict: 'allow', meta: null };
    }

    const res = evaluatePostPreRender(meta, effectiveConfig, cache, now, l0);
    cacheHits += res.cacheHits;
    cacheMisses += res.cacheMisses;

    for (const u of res.unknownAuthors) {
      if (!unknownMap.has(u.handle)) unknownMap.set(u.handle, u);
    }
    if (staleMap.size < 8) {
      for (const s of res.staleAuthors) {
        if (!staleMap.has(s.handle)) {
          staleMap.set(s.handle, s);
          if (staleMap.size >= 8) break;
        }
      }
    }

    if (res.verdict === 'block_ad' || res.verdict === 'block_account' || res.verdict === 'block_country') {
      const cat: TransformerBlockedRecord['category'] =
        res.verdict === 'block_country' ? 'country' : res.verdict === 'block_account' ? 'account' : 'spam_safety';
      blocked.push({
        postId: meta.id,
        authorHandle: meta.authors[0]?.handle || res.matchedAuthor?.handle || 'unknown',
        authorName: meta.authorName,
        textSnippet: meta.textSnippet,
        reason: res.reason || 'Blocked',
        category: cat,
        ...(res.matchedAuthor
          ? {
              matchedHandle: res.matchedAuthor.handle,
              matchedLocationCode: res.matchedAuthor.code,
              matchedLocationLabel: res.matchedAuthor.label,
              matchedProvenance: res.matchedAuthor.provenance,
            }
          : {}),
      });
    }
    return { verdict: res.verdict, meta };
  };

  for (const container of containers) {
    const newInstructions: any[] = [];
    let containerModified = false;

    for (const instr of container.instructions) {
      if (!instr || typeof instr !== 'object') {
        newInstructions.push(instr);
        continue;
      }

      if (instr.type === 'TimelineAddEntries' && Array.isArray(instr.entries)) {
        const nextEntries: any[] = [];
        let entriesModified = false;
        let hasBottomCursorInInstr = false;

        for (const entry of instr.entries) {
          if (!entry || typeof entry !== 'object') {
            nextEntries.push(entry);
            continue;
          }

          const cursor = isCursorEntry(entry);
          if (cursor) {
            if (cursor.type === 'Bottom') {
              bottomCursor = cursor.value || bottomCursor;
              hasBottomCursorInInstr = true;
            }
            if (cursor.type === 'Top') topCursor = cursor.value || topCursor;
            nextEntries.push(entry);
            continue;
          }

          const content = entry.content;
          if (!content || typeof content !== 'object') {
            nextEntries.push(entry);
            continue;
          }

          // Module entry (e.g. VerticalConversation / Home module)
          if (Array.isArray(content.items)) {
            let modTweetCount = 0;
            let modModified = false;
            const keptItems: any[] = [];
            for (const modItem of content.items) {
              const itemContent = resolveModItemContent(modItem);
              if (!itemContent) {
                keptItems.push(modItem);
                continue;
              }
              const hasTweet = Boolean(itemContent.tweet_results?.result);
              if (hasTweet) modTweetCount++;
              const { verdict, meta } = evaluateItemContent(
                itemContent,
                Boolean(content.promotedMetadata || modItem?.item?.promotedMetadata || modItem?.promotedMetadata),
              );
              if (verdict === 'allow') {
                if (hasTweet) {
                  emittedTweetCount++;
                  allowedCount++;
                }
                keptItems.push(modItem);
              } else {
                modModified = true;
                if (verdict === 'withhold_strict' && meta) {
                  // Wrap single item as standalone entry if promoted later from buffer
                  withheld.push({
                    id: meta.id,
                    source,
                    opName,
                    entry: {
                      entryId: modItem.entryId || `tweet-${meta.id}`,
                      content: { entryType: 'TimelineTimelineItem', itemContent },
                    },
                    meta,
                    bufferedAt: now,
                  });
                }
              }
            }
            if (modModified) {
              entriesModified = true;
              if (keptItems.length === 0 && modTweetCount > 0) {
                continue; // Drop empty tweet module completely
              }
              nextEntries.push({
                ...entry,
                content: { ...content, items: keptItems },
              });
            } else {
              nextEntries.push(entry);
            }
            continue;
          }

          // Single tweet / item entry
          const itemContent = content.itemContent;
          if (itemContent) {
            const hasTweet = Boolean(itemContent.tweet_results?.result);
            const { verdict, meta } = evaluateItemContent(itemContent, Boolean(content.promotedMetadata));
            if (verdict === 'allow') {
              if (hasTweet) {
                emittedTweetCount++;
                allowedCount++;
              }
              nextEntries.push(entry);
            } else {
              entriesModified = true;
              if (verdict === 'withhold_strict' && meta) {
                withheld.push({
                  id: meta.id,
                  source,
                  opName,
                  entry,
                  meta,
                  bufferedAt: now,
                });
              }
            }
            continue;
          }

          nextEntries.push(entry);
        }

        // Strict mode safety: if 0 tweets remain in this batch:
        // 1) Splice any already-verified entries from strictBufferSupply before Bottom cursor
        // 2) If STILL 0 tweets remain and Bottom cursor would trigger uncontrolled pagination, hold Bottom cursor
        if (
          effectiveConfig.filterEnabled &&
          (effectiveConfig.country.filteringMode ?? 'smooth') === 'strict' &&
          emittedTweetCount === 0 &&
          (blocked.length > 0 || withheld.length > 0 || entriesModified)
        ) {
          if (!suppliedOnce && strictBufferSupply?.length) {
            suppliedOnce = true;
            const insertIdx = hasBottomCursorInInstr ? Math.max(0, nextEntries.length - 1) : nextEntries.length;
            const spliced = strictBufferSupply.slice(0, 12);
            const splicedEntries = spliced.map((s) => s.entry);
            for (const s of spliced) consumedStrictIds.push(s.id);
            nextEntries.splice(insertIdx, 0, ...splicedEntries);
            emittedTweetCount += spliced.length;
            allowedCount += spliced.length;
            entriesModified = true;
          }
          if (emittedTweetCount === 0 && hasBottomCursorInInstr) {
            // Remove Bottom cursor temporarily so X does not immediately loop into empty pagination
            for (let idx = nextEntries.length - 1; idx >= 0; idx--) {
              const c = isCursorEntry(nextEntries[idx]);
              if (c?.type === 'Bottom') {
                nextEntries.splice(idx, 1);
                entriesModified = true;
                pausedForStrictBuffer = true;
              }
            }
          }
        }

        if (entriesModified) {
          containerModified = true;
          newInstructions.push({ ...instr, entries: nextEntries });
        } else {
          newInstructions.push(instr);
        }
        continue;
      }

      if (instr.type === 'TimelinePinEntry' && instr.entry) {
        const itemContent = instr.entry.content?.itemContent;
        if (itemContent) {
          const hasTweet = Boolean(itemContent.tweet_results?.result);
          const { verdict, meta } = evaluateItemContent(itemContent, Boolean(instr.entry.content?.promotedMetadata));
          if (verdict === 'allow') {
            if (hasTweet) { emittedTweetCount++; allowedCount++; }
            newInstructions.push(instr);
          } else {
            containerModified = true;
            if (verdict === 'withhold_strict' && meta) {
              withheld.push({ id: meta.id, source, opName, entry: instr.entry, meta, bufferedAt: now });
            }
          }
        } else {
          newInstructions.push(instr);
        }
        continue;
      }

      if (instr.type === 'TimelineReplaceEntry' && instr.entry) {
        const cursor = isCursorEntry(instr.entry);
        if (cursor) {
          if (cursor.type === 'Bottom') bottomCursor = cursor.value || bottomCursor;
          if (cursor.type === 'Top') topCursor = cursor.value || topCursor;
          newInstructions.push(instr);
          continue;
        }
        const itemContent = instr.entry.content?.itemContent;
        if (itemContent) {
          const hasTweet = Boolean(itemContent.tweet_results?.result);
          const { verdict, meta } = evaluateItemContent(itemContent, Boolean(instr.entry.content?.promotedMetadata));
          if (verdict === 'allow') {
            if (hasTweet) { emittedTweetCount++; allowedCount++; }
            newInstructions.push(instr);
          } else {
            containerModified = true;
            if (verdict === 'withhold_strict' && meta) {
              withheld.push({ id: meta.id, source, opName, entry: instr.entry, meta, bufferedAt: now });
            }
          }
        } else {
          newInstructions.push(instr);
        }
        continue;
      }

      if (instr.type === 'TimelineAddToModule' && Array.isArray(instr.moduleItems)) {
        let modTweetCount = 0;
        let modModified = false;
        const keptItems: any[] = [];
        for (const modItem of instr.moduleItems) {
          const itemContent = resolveModItemContent(modItem);
          if (!itemContent) {
            keptItems.push(modItem);
            continue;
          }
          const hasTweet = Boolean(itemContent.tweet_results?.result);
          if (hasTweet) modTweetCount++;
          const { verdict, meta } = evaluateItemContent(
            itemContent,
            Boolean(modItem?.item?.promotedMetadata || modItem?.promotedMetadata),
          );
          if (verdict === 'allow') {
            if (hasTweet) { emittedTweetCount++; allowedCount++; }
            keptItems.push(modItem);
          } else {
            modModified = true;
            if (verdict === 'withhold_strict' && meta) {
              withheld.push({
                id: meta.id,
                source,
                opName,
                entry: {
                  entryId: modItem.entryId || `tweet-${meta.id}`,
                  content: { entryType: 'TimelineTimelineItem', itemContent },
                },
                meta,
                bufferedAt: now,
              });
            }
          }
        }
        if (modModified) {
          containerModified = true;
          if (keptItems.length === 0 && modTweetCount > 0) continue;
          newInstructions.push({ ...instr, moduleItems: keptItems });
        } else {
          newInstructions.push(instr);
        }
        continue;
      }

      newInstructions.push(instr);
    }

    if (containerModified) {
      modified = true;
      container.holder.instructions = newInstructions;
    }
  }

  return {
    supported: true,
    modified,
    payload,
    emittedTweetCount,
    allowedCount,
    blocked,
    withheld,
    unknownAuthors: Array.from(unknownMap.values()),
    staleAuthors: Array.from(staleMap.values()),
    inlineGeoEntries: Array.from(inlineGeoMap.values()),
    bottomCursor,
    topCursor,
    pausedForStrictBuffer,
    consumedStrictIds,
    cacheHits,
    cacheMisses,
  };
}
