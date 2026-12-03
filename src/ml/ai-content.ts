import type { PostCandidate } from '../types/domain';

export const AI_TEXT_WORD_MINIMUM = 35;
export const AI_TEXT_THRESHOLD = 0.98;
export const AI_IMAGE_THRESHOLD = 0.96;

export function disclosedAiReason(post: PostCandidate): string | null {
  if (post.aiMediaDisclosed) return 'Made with AI label on X';
  const text = post.text.replace(/“[^”]*”|"[^"]*"/g, ' ').trim();
  const disclosure = /(?:^|[.!?\n]\s*)(?:(?:this|my|the attached) (?:post|text|image|photo|artwork|video|gif) (?:was |is )?(?:fully |entirely )?(?:generated|created|written|made)|i (?:fully |entirely )?(?:generated|created|wrote|made) (?:this|the attached)(?: (?:post|text|image|photo|artwork|video|gif))?) (?:with|by|using) (?:an? )?(?:generative ai|ai|chatgpt|midjourney|sora|veo|stable diffusion)\b(?!\s+(?:to|for)\s+(?:discuss|compare|detect|check|illustrate how))/i;
  const caption = /(?:^|\n)\s*(?:generated|created|made) (?:with|by|using) (?:generative ai|chatgpt|midjourney|sora|veo|stable diffusion)\s*[.!]?\s*$/i;
  const match = disclosure.exec(text);
  const qualification = match ? text.slice(match.index + match[0].length).split(/[.!\n]/, 1)[0] ?? '' : '';
  const explicit = match && !/\?|\b(?:touch[- ]?ups?|retouching|noise reduction|color correction|editing only)\b/i.test(qualification);
  return explicit || (post.media.length > 0 && caption.test(text))
    ? 'Author disclosed AI-generated content' : null;
}

export function neuralAiEnabled(filters: { hideAiGeneratedContent: boolean; aiGeneratedEvidence?: string }): boolean {
  return filters.hideAiGeneratedContent && filters.aiGeneratedEvidence !== 'disclosed_only';
}

export function textForAiDetection(post: PostCandidate): string | null {
  if (!/^en(?:-|$)/i.test(post.language)) return null;
  const text = post.text.replace(/https?:\/\/\S+|(?<!\w)@[a-z0-9_]+/gi, '').trim().slice(0, 3500);
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latinLetters = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (latinLetters < letters * 0.9) return null;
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
      url.hash = '';
      if (format && /^(?:jpg|jpeg|png|webp)$/i.test(format)) url.searchParams.set('format', format.toLowerCase());
      url.searchParams.set('name', 'small');
      urls.add(url.href);
    } catch {
      // Ignore malformed or unsupported media.
    }
    if (urls.size >= 4) break;
  }
  return [...urls];
}
