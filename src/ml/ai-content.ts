import type { PostCandidate } from '../types/domain';

export const AI_TEXT_WORD_MINIMUM = 35;
export const AI_TEXT_THRESHOLD = 0.98;
export const AI_IMAGE_THRESHOLD = 0.96;

export function disclosedAiReason(post: PostCandidate): string | null {
  if (post.aiMediaDisclosed) return 'Made with AI label on X';
  const disclosure = /(?:^|[.!?\n]\s*)(?:this (?:post|text|image|photo|artwork|video) (?:was |is )?(?:entirely )?(?:generated|created|written) (?:with|by|using) (?:an? )?(?:ai|chatgpt|midjourney|sora|veo|stable diffusion)\b|(?:generated|created|made|written) (?:with|by|using) (?:generative ai|chatgpt|midjourney|sora|veo|stable diffusion)\b)/i;
  return disclosure.test(post.text) ? 'Author disclosed AI-generated content' : null;
}

export function textForAiDetection(post: PostCandidate): string | null {
  if (post.language !== 'und' && !/^en(?:-|$)/i.test(post.language)) return null;
  const text = post.text.replace(/https?:\/\/\S+|(?<!\w)@[a-z0-9_]+/gi, '').trim().slice(0, 3500);
  const words = text.match(/[a-z]+(?:'[a-z]+)?/gi);
  return (words?.length ?? 0) >= AI_TEXT_WORD_MINIMUM ? text : null;
}

export function photosForAiDetection(post: PostCandidate): string[] {
  const urls = new Set<string>();
  for (const media of post.media) {
    if (media.type !== 'photo') continue;
    try {
      const url = new URL(media.url);
      if (url.protocol !== 'https:' || url.hostname !== 'pbs.twimg.com' ||
          url.port || !/^\/media\/[\w.-]+$/.test(url.pathname)) continue;
      url.username = '';
      url.password = '';
      const format = url.searchParams.get('format');
      url.search = '';
      if (format && /^(?:jpg|jpeg|png|webp)$/i.test(format)) url.searchParams.set('format', format);
      url.searchParams.set('name', 'small');
      urls.add(url.href);
    } catch {
      // Ignore malformed or unsupported media.
    }
    if (urls.size >= 4) break;
  }
  return [...urls];
}
