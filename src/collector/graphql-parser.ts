import type {
  AccountProfile,
  FeedSource,
  LinkCard,
  MediaVariant,
  PostCandidate,
  PostFormat,
  PostMedia,
  PostPoll,
  QuotedPost,
} from '../types/domain';

export interface ParsedTimelineResult {
  posts: PostCandidate[];
  accounts: AccountProfile[];
  bottomCursor: string | null;
  topCursor: string | null;
  terminated: boolean;
}

export interface ParsedAboutAccountResult {
  accountId: string;
  handle: string;
  accountBasedIn: string | null;
  locationAccurate: boolean | null;
}

function normalizeHandle(raw: unknown): string {
  return String(raw || '').trim().replace(/^@/, '').toLowerCase();
}

function safeInt(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, Math.floor(val));
  if (typeof val === 'string' && /^\d+$/.test(val.trim())) {
    const num = Number(val.trim());
    return Number.isSafeInteger(num) ? num : null;
  }
  return null;
}

export function simpleTextHash(text: string): string {
  const normalized = text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/@\w+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${(h >>> 0).toString(36)}:${normalized.length}`;
}

function parseMedia(legacy: any): PostMedia[] {
  const rawList = legacy?.extended_entities?.media || legacy?.entities?.media;
  if (!Array.isArray(rawList)) return [];
  const items: PostMedia[] = [];
  for (const m of rawList) {
    if (!m) continue;
    const type: PostMedia['type'] =
      m.type === 'video' ? 'video' : m.type === 'animated_gif' ? 'animated_gif' : 'photo';
    const rawVariants = Array.isArray(m.video_info?.variants) ? m.video_info.variants : [];
    const variants: MediaVariant[] = rawVariants
      .filter((v: any) => typeof v?.url === 'string' && v.url)
      .map((v: any) => ({
        bitrate: typeof v.bitrate === 'number' ? v.bitrate : undefined,
        contentType: String(v.content_type || ''),
        url: String(v.url),
      }))
      .sort((a: MediaVariant, b: MediaVariant) => (b.bitrate || 0) - (a.bitrate || 0));

    const bestMp4 = variants.find((v) => v.contentType.includes('mp4'))?.url;
    const hlsUrl = variants.find((v) => v.contentType.includes('mpegURL'))?.url;
    const mediaUrl =
      type === 'photo'
        ? String(m.media_url_https || m.media_url || '')
        : bestMp4 || hlsUrl || String(m.media_url_https || '');

    if (!mediaUrl) continue;
    items.push({
      id: String(m.id_str || m.media_key || items.length),
      type,
      url: mediaUrl,
      previewUrl: m.media_url_https ? String(m.media_url_https) : undefined,
      width: m.original_info?.width || undefined,
      height: m.original_info?.height || undefined,
      altText: typeof m.ext_alt_text === 'string' ? m.ext_alt_text : undefined,
      durationMs: typeof m.video_info?.duration_millis === 'number' ? m.video_info.duration_millis : undefined,
      variants: variants.length ? variants : undefined,
    });
  }
  return items;
}

function parsePoll(card: any): PostPoll | null {
  const name = String(card?.legacy?.name || '');
  if (!/poll/i.test(name)) return null;
  const bindings = Array.isArray(card?.legacy?.binding_values) ? card.legacy.binding_values : [];
  const map = new Map<string, any>();
  for (const b of bindings) {
    if (b?.key && b?.value) map.set(b.key, b.value);
  }
  const choices: PostPoll['choices'] = [];
  for (let i = 1; i <= 4; i++) {
    const label = map.get(`choice${i}_label`)?.string_value;
    if (!label) continue;
    const votes = safeInt(map.get(`choice${i}_count`)?.string_value) || 0;
    choices.push({ label: String(label), votes });
  }
  if (!choices.length) return null;
  const endStr = map.get('end_datetime_utc')?.string_value;
  return {
    id: String(card?.rest_id || name),
    choices,
    endDatetime: endStr ? Date.parse(endStr) || undefined : undefined,
    totalVotes: choices.reduce((acc, c) => acc + c.votes, 0),
  };
}

function parseCard(card: any): LinkCard | null {
  const name = String(card?.legacy?.name || '');
  if (!name || /poll/i.test(name)) return null;
  const bindings = Array.isArray(card?.legacy?.binding_values) ? card.legacy.binding_values : [];
  const map = new Map<string, any>();
  for (const b of bindings) {
    if (b?.key && b?.value) map.set(b.key, b.value);
  }
  const url = map.get('card_url')?.string_value || card?.url;
  const title = map.get('title')?.string_value;
  if (!url || !title) return null;
  const imageUrl =
    map.get('photo_image_full_size_large')?.image_value?.url ||
    map.get('summary_photo_image_large')?.image_value?.url ||
    map.get('thumbnail_image_large')?.image_value?.url ||
    undefined;
  return {
    url: String(url),
    title: String(title),
    description: map.get('description')?.string_value ? String(map.get('description').string_value) : undefined,
    domain: map.get('domain')?.string_value ? String(map.get('domain').string_value) : undefined,
    imageUrl,
  };
}

function platformLocationFields(about: any) {
  const raw = about?.account_based_in ?? about?.accountBasedIn ?? about?.based_in_country;
  const accurate = about?.location_accurate ?? about?.locationAccurate;
  return {
    accountBasedIn: typeof raw === 'string' ? raw.trim() || null : null,
    locationAccurate: typeof accurate === 'boolean' ? accurate : null,
  };
}

function unwrapUserNode(rawUser: any): any {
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

function extractUserObject(rawUser: any): AccountProfile | null {
  const user = unwrapUserNode(rawUser);
  if (!user || typeof user !== 'object') return null;
  if (user.__typename === 'UserUnavailable' || user.__typename === 'UserTombstone') return null;
  const id = String(user.rest_id || user.id_str || '');
  const handle = normalizeHandle(user.core?.screen_name || user.legacy?.screen_name || user.screen_name);
  if (!id || !handle) return null;

  const persp = user.relationship_perspectives || {};
  const legacy = user.legacy || {};
  const isFollowing =
    typeof persp.following === 'boolean'
      ? persp.following
      : typeof legacy.following === 'boolean'
      ? legacy.following
      : null;
  const isFollowedBy =
    typeof persp.followed_by === 'boolean'
      ? persp.followed_by
      : typeof legacy.followed_by === 'boolean'
      ? legacy.followed_by
      : null;
  const isMutual =
    isFollowing === true && isFollowedBy === true
      ? true
      : isFollowing === false || isFollowedBy === false
      ? false
      : null;

  const avatarRaw = String(user.avatar?.image_url || legacy.profile_image_url_https || '');
  const avatarUrl = avatarRaw.replace(/_(?:normal|mini)\./, '_bigger.');
  const platform = platformLocationFields(user.about_profile ?? user.aboutProfile);
  const selfLoc = String(user.location?.location ?? legacy.location ?? '').trim() || null;

  return {
    id,
    handle,
    name: String(user.core?.name || legacy.name || handle),
    avatarUrl,
    bio: String(legacy.description || ''),
    isVerified: Boolean(user.is_blue_verified || legacy.verified),
    isBlueVerified: Boolean(user.is_blue_verified),
    verifiedType: user.verification?.verified_type || legacy.verified_type || undefined,
    followersCount: safeInt(legacy.followers_count),
    followingCount: safeInt(legacy.friends_count),
    isFollowing,
    isFollowedBy,
    isMutual,
    selfReportedLocation: selfLoc,
    ...(platform.accountBasedIn ? { platformLocation: platform.accountBasedIn, locationAccurate: platform.locationAccurate } : {}),
    protected: Boolean(user.privacy?.protected ?? legacy.protected),
    updatedAt: Date.now(),
  };
}

function extractQuotedPost(rawQuoted: any): QuotedPost | null {
  const res = rawQuoted?.result?.tweet || rawQuoted?.result || rawQuoted;
  const legacy = res?.legacy;
  if (!legacy) return null;
  const author = extractUserObject(res.core?.user_results);
  if (!author) return null;
  const createdAt = Date.parse(legacy.created_at);
  if (!Number.isFinite(createdAt)) return null;
  const noteText = res.note_tweet?.note_tweet_results?.result?.text;
  return {
    id: String(res.rest_id || legacy.id_str || ''),
    authorId: author.id,
    authorHandle: author.handle,
    authorName: author.name,
    authorAvatar: author.avatarUrl,
    isVerified: author.isVerified,
    createdAt,
    text: String(noteText ?? legacy.full_text ?? ''),
    media: parseMedia(legacy),
  };
}

function extractInstructions(payload: any): any[] {
  const data = payload?.data;
  if (!data || typeof data !== 'object') return [];
  const queue: any[] = [
    data.home,
    data.timeline,
    data.user,
    data.user_result,
    data.search_by_raw_query,
    data.threaded_conversation_with_injections_v2,
    data.bookmark_timeline_v2,
    data.list,
    data.explore_page,
    data,
  ];
  const visited = new Set<any>();
  const collected: any[] = [];
  let steps = 0;

  while (queue.length && steps < 180) {
    const node = queue.shift();
    if (!node || typeof node !== 'object' || visited.has(node)) continue;
    visited.add(node);
    steps++;

    if (Array.isArray(node.instructions)) {
      collected.push(...node.instructions);
      continue;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        if (item && typeof item === 'object') queue.push(item);
      }
    } else {
      for (const val of Object.values(node)) {
        if (val && typeof val === 'object') queue.push(val);
      }
    }
  }
  return collected;
}

export function parseTimelinePayload(payload: any, source: FeedSource): ParsedTimelineResult {
  const instructions = extractInstructions(payload);
  const postsMap = new Map<string, PostCandidate>();
  const accountsMap = new Map<string, AccountProfile>();
  let bottomCursor: string | null = null;
  let topCursor: string | null = null;
  let terminated = false;
  const now = Date.now();

  function visitNode(entry: any, isPromotedHint = false): void {
    if (!entry || typeof entry !== 'object') return;
    if (entry.promotedMetadata || entry.content?.promotedMetadata || entry.itemContent?.promotedMetadata) {
      isPromotedHint = true;
    }

    const cursorObj =
      entry.cursorType
        ? entry
        : entry.content?.cursorType
        ? entry.content
        : entry.itemContent?.cursorType
        ? entry.itemContent
        : entry.operation?.cursor;

    if (cursorObj?.cursorType === 'Bottom' && typeof cursorObj.value === 'string' && cursorObj.value) {
      bottomCursor = cursorObj.value;
      return;
    }
    if (cursorObj?.cursorType === 'Top' && typeof cursorObj.value === 'string' && cursorObj.value) {
      topCursor = cursorObj.value;
      return;
    }

    if (Array.isArray(entry.items)) {
      for (const child of entry.items) visitNode(child, isPromotedHint);
    }
    if (entry.content) visitNode(entry.content, isPromotedHint);
    if (entry.item?.itemContent) visitNode(entry.item.itemContent, isPromotedHint);
    if (entry.itemContent) visitNode(entry.itemContent, isPromotedHint);

    const rawResult = entry.tweet_results?.result;
    if (!rawResult) return;

    const tweetNode = rawResult.tweet || rawResult;
    const legacy = tweetNode?.legacy;
    if (!legacy) return;

    const primaryAuthor = extractUserObject(tweetNode.core?.user_results);
    if (!primaryAuthor || primaryAuthor.protected) return;
    accountsMap.set(primaryAuthor.id, primaryAuthor);

    const repostResult = legacy.retweeted_status_result?.result || tweetNode.retweeted_status_result?.result;
    const isRepost = Boolean(repostResult || legacy.retweeted_status_id_str);
    const targetTweet = isRepost ? repostResult?.tweet || repostResult : tweetNode;
    const targetLegacy = targetTweet?.legacy;
    if (!targetLegacy) return;

    const targetAuthor = isRepost ? extractUserObject(targetTweet.core?.user_results) : primaryAuthor;
    if (!targetAuthor || targetAuthor.protected) return;
    accountsMap.set(targetAuthor.id, targetAuthor);

    const id = String(tweetNode.rest_id || legacy.id_str || '');
    const canonicalId = String(targetTweet.rest_id || targetLegacy.id_str || id);
    const createdAt = Date.parse(targetLegacy.created_at || legacy.created_at);
    if (!/^\d{5,25}$/.test(id) || !Number.isFinite(createdAt)) return;

    const noteText = targetTweet.note_tweet?.note_tweet_results?.result?.text;
    const text = String(noteText ?? targetLegacy.full_text ?? '');
    const isLongForm = Boolean(noteText) || text.length > 280;

    const media = parseMedia(targetLegacy);
    // Accept only an explicit flag, independent of free-form descriptions.
    const aiMediaDisclosed = [targetLegacy.extended_entities?.media, targetLegacy.entities?.media]
      .some((items) => Array.isArray(items) && items.some((item) => item?.media_info?.is_ai_generated === true || item?.is_ai_generated === true));
    const poll = parsePoll(targetTweet.card);
    const card = poll ? null : parseCard(targetTweet.card);
    const quotedPost = extractQuotedPost(targetTweet.quoted_status_result);

    const formats = new Set<PostFormat>();
    if (media.some((m) => m.type === 'photo')) formats.add('image');
    if (media.some((m) => m.type === 'video')) formats.add('video');
    if (media.some((m) => m.type === 'animated_gif')) formats.add('gif');
    if (poll) formats.add('poll');
    if (isLongForm) formats.add('long_form');
    if (!media.length && !poll) formats.add('text');

    const urls = (targetLegacy.entities?.urls || [])
      .map((u: any) => String(u.expanded_url || u.url || ''))
      .filter(Boolean);
    const hashtags = (targetLegacy.entities?.hashtags || [])
      .map((h: any) => String(h.text || '').toLowerCase())
      .filter(Boolean);
    const mentions = (targetLegacy.entities?.user_mentions || [])
      .map((m: any) => normalizeHandle(m.screen_name))
      .filter(Boolean);

    const isReply = Boolean(targetLegacy.in_reply_to_status_id_str);
    const isQuote = Boolean(targetLegacy.is_quote_status || quotedPost);
    const kind: PostCandidate['kind'] = isRepost
      ? 'repost'
      : isReply
      ? 'reply'
      : isQuote
      ? 'quote'
      : 'post';

    const resolvedSource: FeedSource =
      source === 'for_you' && targetAuthor.isMutual === true
        ? 'for_you'
        : source;

    const candidate: PostCandidate = {
      id,
      canonicalId,
      authorId: targetAuthor.id,
      authorHandle: targetAuthor.handle,
      authorName: targetAuthor.name,
      authorAvatar: targetAuthor.avatarUrl,
      authorVerified: targetAuthor.isVerified,
      authorBlueVerified: targetAuthor.isBlueVerified,
      isFollowing: targetAuthor.isFollowing,
      isFollowedBy: targetAuthor.isFollowedBy,
      isMutual: targetAuthor.isMutual,
      createdAt,
      collectedAt: now,
      lastSeenAt: now,
      sources: [resolvedSource],
      kind,
      isThread: Boolean(
        targetLegacy.in_reply_to_user_id_str &&
          targetLegacy.in_reply_to_user_id_str === targetLegacy.user_id_str
      ),
      inReplyToId: targetLegacy.in_reply_to_status_id_str ? String(targetLegacy.in_reply_to_status_id_str) : null,
      inReplyToHandle: targetLegacy.in_reply_to_screen_name
        ? normalizeHandle(targetLegacy.in_reply_to_screen_name)
        : null,
      repostedByHandle: isRepost ? primaryAuthor.handle : null,
      repostedById: isRepost ? primaryAuthor.id : null,
      repostedByName: isRepost ? primaryAuthor.name : null,
      text,
      isLongForm,
      ...(aiMediaDisclosed ? { aiMediaDisclosed } : {}),
      language: String(targetLegacy.lang || 'und').toLowerCase(),
      formats: Array.from(formats),
      media,
      poll,
      card,
      quotedPost,
      urls,
      hashtags,
      mentions,
      metrics: {
        views: safeInt(targetTweet.views?.count ?? targetLegacy.view_count),
        likes: safeInt(targetLegacy.favorite_count) || 0,
        reposts: safeInt(targetLegacy.retweet_count) || 0,
        replies: safeInt(targetLegacy.reply_count) || 0,
        bookmarks: safeInt(targetLegacy.bookmark_count) || 0,
        quotes: safeInt(targetLegacy.quote_count) || 0,
      },
      viewerState: {
        liked: Boolean(targetLegacy.favorited),
        reposted: Boolean(targetLegacy.retweeted),
        bookmarked: Boolean(targetLegacy.bookmarked),
      },
      textHash: simpleTextHash(text),
      isPromoted: isPromotedHint,
    };

    if (quotedPost) {
      const quotedAcc = extractUserObject(
        targetTweet.quoted_status_result?.result?.tweet?.core?.user_results ||
          targetTweet.quoted_status_result?.result?.core?.user_results ||
          targetTweet.quoted_status_result?.core?.user_results,
      );
      if (quotedAcc && !quotedAcc.protected && !accountsMap.has(quotedAcc.id)) {
        accountsMap.set(quotedAcc.id, quotedAcc);
      }
    }
    postsMap.set(id, candidate);
  }

  for (const instr of instructions) {
    if (!instr) continue;
    if (instr.type === 'TimelineTerminateTimeline' && instr.direction === 'Bottom') {
      terminated = true;
    }
    if (Array.isArray(instr.entries)) {
      for (const entry of instr.entries) visitNode(entry);
    }
    if (Array.isArray(instr.moduleItems)) {
      for (const item of instr.moduleItems) visitNode(item);
    }
    if (instr.entry) visitNode(instr.entry);
  }

  return {
    posts: Array.from(postsMap.values()),
    accounts: Array.from(accountsMap.values()),
    bottomCursor,
    topCursor,
    terminated,
  };
}

export function parseAboutAccountPayload(payload: any, fallbackHandle = ''): ParsedAboutAccountResult | null {
  const raw =
    payload?.data?.user_result_by_screen_name?.result ||
    payload?.data?.user_result?.result ||
    payload?.data?.user?.result;
  const res = unwrapUserNode(raw);
  if (!res || typeof res !== 'object') return null;

  if (res.__typename === 'UserUnavailable' || res.__typename === 'UserTombstone') return null;

  const about = res.about_profile || res.aboutProfile || res;
  const accountId = String(res.rest_id || res.id_str || '');
  const handle = normalizeHandle(res.core?.screen_name || res.legacy?.screen_name || res.screen_name || fallbackHandle);
  if (!handle) return null;
  return {
    accountId,
    handle,
    ...platformLocationFields(about),
  };
}

export function parseUserProfilePayload(payload: any): AccountProfile | null {
  const res =
    payload?.data?.user?.result ||
    payload?.data?.user_result_by_screen_name?.result ||
    payload?.data?.user_result?.result;
  return extractUserObject(res);
}
