import type { AiBlockEvidence, PostCandidate } from '../types/domain';

export const AI_TEXT_WORD_MINIMUM = 35;
export const AI_TEXT_THRESHOLD = 0.98;
export const AI_IMAGE_THRESHOLD = 0.96;

export type AiImageModel = 'legacy' | 'sieve-q8' | 'sieve-auto';
export type AiTextModel = 'legacy' | 'modernbert-q8';
export type AiModelChoice = AiImageModel | AiTextModel;

export function selectedAiTextModel(filters: { aiTextModel?: AiTextModel }): AiTextModel {
  return filters.aiTextModel === 'modernbert-q8' ? 'modernbert-q8' : 'legacy';
}

export function selectedAiImageModel(filters: { aiImageModel?: AiImageModel }): AiImageModel {
  return filters.aiImageModel === 'sieve-auto' || filters.aiImageModel === 'sieve-q8'
    ? filters.aiImageModel : 'legacy';
}

export type AiDetectorKind = 'text' | 'image';
export type AiModelLoadReason = 'empty worker' | 'idle release' | 'detector switch' | 'ranking switch';
export type AiInput = { id: string; values: string[] };
export type AiOutcome = 'likely' | 'ambiguous' | 'no_evidence' | 'failed' | 'deferred' | 'abstained';
export type SieveBackendStatus = {
  backend: 'wasm-q8' | 'webgpu-fp16';
  reason?: 'no-adapter' | 'gpu-failed' | 'gpu-slow' | 'device-lost' | 'gpu-runtime' | 'fp16-missing';
};
export type AiImageTrace = {
  id: string;
  url: string;
  stage: 'service-cache' | 'worker-cache' | 'worker' | 'skipped';
  detail?: string;
  score?: number;
  width?: number;
  height?: number;
  block?: number;
  d12?: number;
  first?: number;
  second?: number;
  imageMs?: number;
  fetchMs?: number;
  decodeMs?: number;
  qualityMs?: number;
  firstPreprocessMs?: number;
  firstInferenceMs?: number;
  secondPreprocessMs?: number;
  secondInferenceMs?: number;
  queueMs?: number;
  encodedBytes?: number;
  modelMs?: number;
  backend?: SieveBackendStatus['backend'];
};
export type AiDetectionResult = {
  imageTrace?: AiImageTrace[];
  evidence?: Record<string, AiBlockEvidence>;
  outcomes: Array<{ id: string; outcome: AiOutcome }>;
  cacheHits: number;
  inferences: number;
  executedImageModel?: AiImageModel;
  sieveBackend?: SieveBackendStatus;
  executedTextModel?: AiTextModel;
  modelLoadMs: number;
  modelLoadReason?: AiModelLoadReason;
  inferenceMs: number;
  imageLoadMs: number;
};

export type AiBatchTiming = {
  executedImageModel?: AiImageModel;
  sieveBackend?: SieveBackendStatus;
  executedTextModel?: AiTextModel;
  completedInferences?: number;
  queueWaitMs: number;
  modelLoadMs: number;
  modelLoadReason?: AiModelLoadReason;
  imageLoadMs: number;
  inferenceMs: number;
};

export function retainLastAiTiming(
  previous: AiBatchTiming | undefined, result: AiDetectionResult, queueWaitMs: number,
): AiBatchTiming | undefined {
  // A queued cache-only reply should not erase the last measured run.
  if (!result.inferences && !result.modelLoadMs && !result.inferenceMs) return previous;
  return {
    ...(result.sieveBackend ? { sieveBackend: result.sieveBackend } : {}),
    queueWaitMs, modelLoadMs: result.modelLoadMs, imageLoadMs: result.imageLoadMs, inferenceMs: result.inferenceMs,
    ...(result.inferences && result.executedImageModel
      ? { executedImageModel: result.executedImageModel, completedInferences: result.inferences } : {}),
    ...(result.inferences && result.executedTextModel
      ? { executedTextModel: result.executedTextModel, completedInferences: result.inferences } : {}),
    ...(result.modelLoadReason ? { modelLoadReason: result.modelLoadReason } : {}),
  };
}

export function describeAiTiming(kind: AiDetectorKind, timing: AiBatchTiming): string {
  const duration = (ms: number) => ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms';
  const steps = [
    ...(timing.executedImageModel
      ? [(timing.sieveBackend?.backend === 'webgpu-fp16' ? 'Sieve WebGPU FP16' :
         timing.executedImageModel !== 'legacy' ? 'Sieve QUInt8' : 'Tamarillo') +
         ' · completed inferences ' + timing.completedInferences] : []),
    ...(timing.executedTextModel
      ? [(timing.executedTextModel === 'modernbert-q8' ? 'ModernBERT Q8' : 'TMR') +
         ' · completed inferences ' + timing.completedInferences] : []),
    'queue ' + duration(timing.queueWaitMs),
    'model load ' + duration(timing.modelLoadMs) + (timing.modelLoadReason ? ' (' + timing.modelLoadReason + ')' : ''),
  ];
  if (kind === 'image') steps.push('fetch & decode ' + duration(timing.imageLoadMs));
  steps.push('preprocess & run ' + duration(Math.max(0, timing.inferenceMs - timing.imageLoadMs)));
  return steps.join(' · ');
}

export const AI_MODELS_META = {
  text: {
    task: 'text-classification' as const,
    id: 'onnx-community/tmr-ai-text-detector-ONNX',
    revision: 'b9aa251e5bcda7e429fcc936767d921435945b60',
    dtype: 'q8',
    label: 'ai',
    threshold: AI_TEXT_THRESHOLD,
  },
  image: {
    task: 'image-classification' as const,
    id: 'Tamarillo/ai-image-forensics-guard-tiny',
    revision: '9f10e7139ec3d3a1a408ca1fd66b9a24e9600f9c',
    dtype: 'fp32',
    label: 'artificial',
    threshold: AI_IMAGE_THRESHOLD,
  },
} as const;

export function aiModelMeta(kind: AiDetectorKind, model: AiModelChoice = 'legacy') {
  if (kind === 'text' && model === 'modernbert-q8') {
    return { ...AI_MODELS_META.text, id: 'Tamarillo/ai-text-forensics-guard-tiny-en',
      revision: '8d8113c4f95f37bc90dbfffab564bba2fc1ed5d4', dtype: 'q8-tokenizer512-v1',
      label: 'ai_generated', threshold: 0.95 };
  }
  if (kind === 'image' && model === 'sieve-auto') {
    return { ...AI_MODELS_META.image, revision: 'sieve-w5810-8392faaf', dtype: 'fp16-webgpu-pixels-v1', threshold: 0.95 };
  }
  return kind === 'image' && model === 'sieve-q8'
    ? { ...AI_MODELS_META.image, revision: 'sieve-w5810-e43ea7da', dtype: 'uint8-pixels-v1', threshold: 0.95 }
    : AI_MODELS_META[kind];
}

export function aiBlockEvidence(
  kind: AiDetectorKind, choice: AiModelChoice, value: string, inputKey: string, score: number,
  source: AiBlockEvidence['source'], trace?: AiImageTrace,
): AiBlockEvidence {
  const model = aiModelMeta(kind, choice);
  const detector = choice === 'sieve-auto' ? 'Sieve WebGPU FP16' : choice === 'sieve-q8' ? 'Sieve WASM QUInt8' :
    choice === 'modernbert-q8' ? 'ModernBERT Q8' : kind === 'text' ? 'TMR Q8' : 'Tamarillo Image Tiny';
  const rawLogits = trace?.first === undefined ? undefined : trace.second === undefined
    ? [trace.first] : [trace.first, trace.second];
  return { kind, detector, revision: model.revision, score, threshold: model.threshold, source,
    input: kind === 'text' ? value.slice(0, 220) : value, inputKey, rawLogits };
}

export async function aiInputKey(kind: AiDetectorKind, value: string, modelChoice?: AiModelChoice): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const model = aiModelMeta(kind, modelChoice);
  return ['v1', kind, model.revision, model.dtype, hash].join(':');
}

export function resolveCachedAiOutcomes(
  kind: AiDetectorKind,
  items: AiInput[],
  keys: Map<string, string>,
  cached: Map<string, number>,
  modelChoice?: AiModelChoice,
): {
  resolvedOutcomes: Map<string, AiOutcome>;
  evidence: Record<string, AiBlockEvidence>;
  uncachedItems: AiInput[];
  cacheHits: number;
} {
  const threshold = aiModelMeta(kind, modelChoice).threshold;
  const resolvedOutcomes = new Map<string, AiOutcome>();
  const evidence: Record<string, AiBlockEvidence> = Object.create(null);
  const uncachedItems: AiInput[] = [];
  let cacheHits = 0;

  for (const item of items) {
    let bestScore = 0;
    let missing = false;
    let itemHits = 0;
    for (const value of item.values) {
      const score = cached.get(keys.get(value)!);
      if (score === undefined) {
        missing = true;
        continue;
      }
      itemHits++;
      bestScore = Math.max(bestScore, score);
      if (bestScore >= threshold) {
        evidence[item.id] = aiBlockEvidence(kind, modelChoice ?? 'legacy', value, keys.get(value)!, score, 'service-cache');
        break;
      }
    }
    if (bestScore >= threshold) {
      cacheHits += itemHits;
      resolvedOutcomes.set(item.id, 'likely');
    } else if (!missing) {
      cacheHits += itemHits;
      resolvedOutcomes.set(item.id, bestScore >= 0.8 ? 'ambiguous' : 'no_evidence');
    } else {
      uncachedItems.push(item);
    }
  }

  return { resolvedOutcomes, uncachedItems, cacheHits, evidence };
}

const attachedAiCaption = /^(?:(?:my |an? )?AI[- ]generated (?:art(?:work)?|illustration|image|photo|portrait)s?|(?:artwork|illustration|image|photo|portrait) generated (?:with|by|using) (?:AI|Midjourney|Stable Diffusion|FLUX|DALL[·-]?E|Nano Banana))[.!]?$/i;
const authorMadeAiArtwork = /^(?:I )?(?:made|created|generated) (?:an? )?(?:little )?AI art (?:gallery|collection|series)\b(?![^.!?]*\?)/i;
const aiArtworkTags = /^(?:#[\p{L}\p{N}_-]+[ \t]*)+$/u;
const explicitAiArtworkTag = /(?:^|\s)#(?:AIart|AIgeneratedart|AIイラスト)(?=\s|$)/iu;
const aiMediaCredit = /(?:^|\n)[ \t]*(?:generated|created|made) (?:with|by|using) (?:generative ai|chatgpt|midjourney|sora|veo|stable diffusion)[ \t]*[.!]?$/i;

export function hasStandaloneAiMediaCredit(text: string): boolean {
  // GraphQL can append the short link for an attached image, unlike the rendered caption.
  // Only remove trailing X short links; arbitrary links or qualifying prose are not ignored.
  const trimmed = text.trimEnd();
  const shortLinkTail = /(?:\s+https:\/\/t\.co\/[a-z0-9]+){1,4}$/i.exec(trimmed.slice(-256));
  const caption = shortLinkTail ? trimmed.slice(0, -shortLinkTail[0].length).trimEnd() : trimmed;
  const lastLine = caption.slice(caption.lastIndexOf('\n') + 1).trim();
  return aiMediaCredit.test(caption) || attachedAiCaption.test(caption.trim()) ||
    authorMadeAiArtwork.test(caption) || (aiArtworkTags.test(lastLine) && explicitAiArtworkTag.test(lastLine));
}

export function disclosedAiReason(post: PostCandidate): string | null {
  if (post.aiMediaDisclosed) return 'Made with AI label on X';
  const text = post.text.replace(/“[^”]*”|"[^"]*"/g, ' ').trim();
  const disclosure = /(?:^|[.!?\n]\s*)(?:(?:this|my|the attached) (?:post|text|image|photo|artwork|video|gif) (?:was |is )?(?:fully |entirely )?(?:generated|created|written|made)|i (?:fully |entirely )?(?:generated|created|wrote|made) (?:this|the attached)(?: (?:post|text|image|photo|artwork|video|gif))?) (?:with|by|using) (?:an? )?(?:generative ai|ai|chatgpt|midjourney|sora|veo|stable diffusion)\b(?!\s+(?:to|for)\s+(?:discuss|compare|detect|check|illustrate how))/i;
  const match = disclosure.exec(text);
  const qualification = match ? text.slice(match.index + match[0].length).split(/[.!\n]/, 1)[0] ?? '' : '';
  const explicit = match && !/\?|\b(?:touch[- ]?ups?|retouching|noise reduction|color correction|editing only)\b/i.test(qualification);
  if (explicit || (post.media.length > 0 && hasStandaloneAiMediaCredit(text))) {
    return 'Author disclosed AI-generated content';
  }
  const quote = post.quotedPost;
  if (quote?.media.some(({type}) => type === 'photo') && hasStandaloneAiMediaCredit(quote.text)) {
    return 'Quoted author disclosed AI-generated content';
  }
  return null;
}

export function neuralAiEnabled(filters: { hideAiGeneratedContent: boolean; aiGeneratedEvidence?: string }): boolean {
  return filters.hideAiGeneratedContent && filters.aiGeneratedEvidence !== 'disclosed_only';
}

export function textForAiDetection(post: PostCandidate): string | null {
  if (!/^en(?:-|$)/i.test(post.language)) return null;
  // X quote-post text is already separate. Exclude explicitly marked in-body excerpts
  // before eligibility, while preserving ordinary short quoted phrases in the author's prose.
  const ownText = post.text
    .replace(/^[ \t]*>[^\r\n]*(?:\r?\n|$)/gm, ' ')
    .replace(/“[^”]+”|"[^"]+"/g, (excerpt) =>
      (excerpt.match(/[a-z]+(?:'[a-z]+)?/gi)?.length ?? 0) >= 12 ? ' ' : excerpt);
  const text = ownText.replace(/https?:\/\/\S+|(?<!\w)@[a-z0-9_]+/gi, '').trim().slice(0, 3500);
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latinLetters = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (latinLetters < letters * 0.9) return null;
  const words = text.match(/[a-z]+(?:'[a-z]+)?/gi);
  return (words?.length ?? 0) >= AI_TEXT_WORD_MINIMUM ? text : null;
}

export function photosForAiDetection(post: PostCandidate, imageModel: AiImageModel = 'legacy'): string[] {
  const urls = new Set<string>();
  for (const media of [...post.media, ...(post.quotedPost?.media ?? [])]) {
    if (media.type !== 'photo') continue;
    try {
      const url = new URL(media.url);
      if (url.protocol !== 'https:' || url.hostname !== 'pbs.twimg.com' ||
          url.port || !/^\/media\/[\w.-]+$/.test(url.pathname)) continue;
      url.username = '';
      url.password = '';
      const extension = /^\/media\/[\w-]+\.(jpe?g|png|webp)$/i.exec(url.pathname)?.[1];
      const format = url.searchParams.get('format') ?? extension;
      if (extension) url.pathname = url.pathname.slice(0, -(extension.length + 1));
      const variant = url.searchParams.get('name');
      url.search = '';
      url.hash = '';
      if (format && /^(?:jpg|jpeg|png|webp)$/i.test(format)) url.searchParams.set('format', format.toLowerCase());
      url.searchParams.set('name', imageModel !== 'legacy' && variant && /^(?:thumb|small|medium|large|orig|[0-9]{2,4}x[0-9]{2,4})$/.test(variant) ? variant : 'small');
      urls.add(url.href);
    } catch {
      // Ignore malformed or unsupported media.
    }
    if (urls.size >= 4) break;
  }
  return [...urls];
}
