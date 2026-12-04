import type { PostCandidate } from '../types/domain';

export type MediaTileIdentity = { id: string; handle: string; url: string };

function cdnPath(value: string) {
  try {
    const url = new URL(value);
    if (url.origin === 'https://pbs.twimg.com' && !url.username && !url.password &&
        /^\/media\/[\w.-]+$/.test(url.pathname)) return url.pathname.replace(/\.(?:jpe?g|png|webp)$/i, '');
  } catch { /* Ignore invalid media URLs. */ }
  return null;
}

export function identifyMediaTile(href: string, url: string): MediaTileIdentity | null {
  const match = /^\/([a-z0-9_]{1,15})\/status\/(\d{1,25})\/photo\/[1-4]\/?$/i.exec(href);
  return match && cdnPath(url) ? { handle: match[1]!.toLowerCase(), id: match[2]!, url } : null;
}

export function matchMediaTile(post: PostCandidate | undefined, tile: MediaTileIdentity): PostCandidate | null {
  if (!post || post.id !== tile.id || post.authorHandle.toLowerCase() !== tile.handle) return null;
  const path = cdnPath(tile.url);
  if (!path || !post.media.some((media) => media.type === 'photo' && cdnPath(media.url) === path)) return null;
  // Use the trusted captured post for country, repost and quote identities.
  // Its original media URL also avoids scoring a gallery-only cropped rendition.
  return post;
}
