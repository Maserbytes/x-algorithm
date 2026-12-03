import { resolvePlatformLocation } from '../geo/countries';
import {
  evaluatePostPreRender,
  type BatchPostAuthors,
  type L1CountryCache,
  type L1GeoEntry,
  type PreRenderFilterConfig,
  type PreRenderVerdict,
} from '../geo/country-cache';
import type { FeedSource, GeoProvenance } from '../types/domain';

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

function extractUserIds(rawUser: any): { id: string; handle: string } | null {
  const user = rawUser?.result || rawUser;
  if (!user || typeof user !== 'object') return null;
  const id = String(user.rest_id || '');
  const handle = normalizeHandle(user.core?.screen_name || user.legacy?.screen_name);
  if (!handle) return null;
  return { id: id || `handle:${handle}`, handle };
}

function unwrapTweetResult(rawResult: any): any {
  let node = rawResult;
  for (let depth = 0; depth < 4 && node && typeof node === 'object'; depth++) {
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

function seedInlineAboutGeo(
  rawUser: any,
  cache: L1CountryCache | undefined,
  now: number,
  collected?: Map<string, L1GeoEntry>,
): void {
  if (!cache) return;
  const user = rawUser?.result || rawUser;
  if (!user || typeof user !== 'object') return;
  const about = user.about_profile ?? user.aboutProfile;
  if (!about || typeof about !== 'object') return;
  const rawLoc = about.account_based_in ?? about.accountBasedIn ?? about.based_in_country;
  const platformLocation = typeof rawLoc === 'string' ? rawLoc.trim() : '';
  if (!platformLocation) return;

  const id = String(user.rest_id || '');
  const handle = normalizeHandle(user.core?.screen_name || user.legacy?.screen_name);
  if (!handle) return;

  const existing = cache.get(id || null, handle);
  if (existing?.provenance === 'platform_inferred' && existing.code && existing.nextRefreshAt > now) return;

  const resolved = resolvePlatformLocation(platformLocation);
  const accurate = about.location_accurate ?? about.locationAccurate;
  const entry: L1GeoEntry = {
    accountId: id || `handle:${handle}`,
    handle,
    code: resolved.code,
    label: resolved.label,
    macroRegion: resolved.macroRegion,
    provenance: 'platform_inferred',
    locationAccurate: typeof accurate === 'boolean' ? accurate : null,
    updatedAt: now,
    nextRefreshAt: now + 7 * 86_400_000,
    negativeUntil: null,
    lastFailureAt: null,
    consecutiveFailures: 0,
  };
  cache.set(entry);
  collected?.set(handle, entry);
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
): ExtractedTweetMeta | null {
  if (!rawResult || typeof rawResult !== 'object') return null;
  const tweetNode = unwrapTweetResult(rawResult);
  if (!tweetNode || typeof tweetNode !== 'object') return null;
  if (tweetNode.__typename === 'TweetTombstone' || tweetNode.__typename === 'TweetUnavailable') return null;
  const legacy = tweetNode.legacy;
  const primaryUserRaw = tweetNode.core?.user_results || rawResult.core?.user_results;
  seedInlineAboutGeo(primaryUserRaw, cache, now, collectedGeo);
  const primaryAuthor = extractUserIds(primaryUserRaw);
  const repostResult =
    legacy?.retweeted_status_result?.result ||
    tweetNode.retweeted_status_result?.result ||
    rawResult.retweeted_status_result?.result;
  const isRepost = Boolean(repostResult || legacy?.retweeted_status_id_str);
  const targetTweet = isRepost ? unwrapTweetResult(repostResult) : tweetNode;
  if (isRepost && targetTweet?.core?.user_results) {
    seedInlineAboutGeo(targetTweet.core.user_results, cache, now, collectedGeo);
  }
  const targetAuthor = isRepost ? extractUserIds(targetTweet?.core?.user_results) : primaryAuthor;
  const id = String(tweetNode.rest_id || rawResult.rest_id || legacy?.id_str || '');
  if (!id || !targetAuthor) return null;

  const authors: Array<{ id: string; handle: string }> = [targetAuthor];
  if (isRepost && primaryAuthor && primaryAuthor.handle !== targetAuthor.handle) {
    authors.push(primaryAuthor);
  }
  const quotedRaw = targetTweet?.quoted_status_result?.result || tweetNode.quoted_status_result?.result;
  const quotedTweet = unwrapTweetResult(quotedRaw);
  if (quotedTweet?.core?.user_results) {
    seedInlineAboutGeo(quotedTweet.core.user_results, cache, now, collectedGeo);
  }
  const quotedAuthor = extractUserIds(quotedTweet?.core?.user_results);
  if (quotedAuthor && !authors.some((a) => a.handle === quotedAuthor.handle)) {
    authors.push(quotedAuthor);
  }

  const targetUser = isRepost ? (targetTweet?.core?.user_results?.result || targetTweet?.core?.user_results) : (primaryUserRaw?.result || primaryUserRaw);
  const authorName = String(targetUser?.core?.name || targetUser?.legacy?.name || targetAuthor.handle);
  const rawText = String(
    targetTweet?.note_tweet?.note_tweet_results?.result?.text ??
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

export function transformTimelinePayload(params: {
  payload: any;
  source: FeedSource;
  opName: string;
  config: PreRenderFilterConfig;
  cache: L1CountryCache;
  strictBufferSupply?: BufferedStrictEntry[];
  now?: number;
}): TransformTimelineResult {
  const { payload, source, opName, config, cache, strictBufferSupply, now = Date.now() } = params;
  const emptyResult: TransformTimelineResult = {
    supported: false,
    modified: false,
    payload,
    emittedTweetCount: 0,
    allowedCount: 0,
    blocked: [],
    withheld: [],
    unknownAuthors: [],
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
    const meta = extractAuthorsFromTweetResult(rawResult, promoted, cache, now, inlineGeoMap);
    if (!meta) return { verdict: 'allow', meta: null };

    const res = evaluatePostPreRender(meta, effectiveConfig, cache, now);
    cacheHits += res.cacheHits;
    cacheMisses += res.cacheMisses;

    for (const u of res.unknownAuthors) {
      if (!unknownMap.has(u.handle)) unknownMap.set(u.handle, u);
    }

    if (res.verdict === 'block_ad' || res.verdict === 'block_account' || res.verdict === 'block_country') {
      const cat: TransformerBlockedRecord['category'] =
        res.verdict === 'block_country' ? 'country' : res.verdict === 'block_account' ? 'account' : 'spam_safety';
      blocked.push({
        postId: meta.id,
        authorHandle: meta.authors[0]?.handle || 'unknown',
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
              const itemContent = modItem?.item?.itemContent;
              if (!itemContent) {
                keptItems.push(modItem);
                continue;
              }
              const hasTweet = Boolean(itemContent.tweet_results?.result);
              if (hasTweet) modTweetCount++;
              const { verdict, meta } = evaluateItemContent(itemContent, Boolean(content.promotedMetadata || modItem?.item?.promotedMetadata));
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
          (blocked.length > 0 || withheld.length > 0)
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
          const itemContent = modItem?.item?.itemContent;
          if (!itemContent) {
            keptItems.push(modItem);
            continue;
          }
          const hasTweet = Boolean(itemContent.tweet_results?.result);
          if (hasTweet) modTweetCount++;
          const { verdict, meta } = evaluateItemContent(itemContent, Boolean(modItem?.item?.promotedMetadata));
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
    inlineGeoEntries: Array.from(inlineGeoMap.values()),
    bottomCursor,
    topCursor,
    pausedForStrictBuffer,
    consumedStrictIds,
    cacheHits,
    cacheMisses,
  };
}
