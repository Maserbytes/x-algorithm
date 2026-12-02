import { BUILTIN_TOPICS, SLANG_EXPANSIONS } from './topics-taxonomy';

export const LOCAL_DIM = 256;

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'at', 'by', 'for', 'with',
  'about', 'against', 'between', 'into', 'through', 'during', 'before', 'after', 'above', 'below',
  'to', 'from', 'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again', 'further',
  'once', 'here', 'there', 'all', 'any', 'both', 'each', 'few', 'more', 'most', 'other', 'some',
  'such', 'no', 'nor', 'not', 'only', 'own', 'same', 'so', 'than', 'too', 'very', 'can', 'will',
  'just', 'should', 'now', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has',
  'had', 'do', 'does', 'did', 'this', 'that', 'these', 'those', 'it', 'its', 'they', 'them', 'their',
  'you', 'your', 'we', 'our', 'he', 'she', 'his', 'her', 'what', 'which', 'who', 'whom', 'why', 'how',
  'http', 'https', 'www', 'com', 'co', 'tco', 'rt',
]);

function fnv1a(str: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function normalizeTextForSemantics(raw: string): {
  cleaned: string;
  tokens: string[];
  expandedTokens: string[];
} {
  const cleaned = String(raw || '')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[#@]([a-z0-9_]+)/gi, ' $1 ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();

  const rawTokens = cleaned.match(/[\p{L}\p{N}._+-]{2,}/gu) || [];
  const tokens: string[] = [];
  const expandedTokens: string[] = [];

  const pushTokenWithSlang = (tok: string) => {
    if (!tok || tok.length < 2) return;
    if (!STOPWORDS.has(tok)) {
      tokens.push(tok);
      expandedTokens.push(tok);
    }
    const slang = SLANG_EXPANSIONS[tok];
    if (slang) {
      for (const s of slang.split(' ')) {
        if (s && !STOPWORDS.has(s)) expandedTokens.push(s);
      }
    }
  };

  for (const tok of rawTokens) {
    const cleanTok = tok.replace(/^[._+-]+|[._+-]+$/g, '');
    if (!cleanTok || cleanTok.length < 2) continue;
    pushTokenWithSlang(cleanTok);
    // Also split hyphen/dot/slash compounds (e.g., "deepseek-r1" -> "deepseek", "open-source" -> "open", "source")
    if (/[-./_]/.test(cleanTok)) {
      for (const sub of cleanTok.split(/[-./_]+/)) {
        if (sub && sub !== cleanTok) pushTokenWithSlang(sub);
      }
    }
  }

  // Phrase-level semantic bridge for natural-language queries
  if (/\bopen[- ]source\s+ai\b|\bopen[- ]weights?\b|\blocal\s+llm/i.test(cleaned)) {
    for (const s of 'open source ai models open weights quantized gguf llama qwen deepseek ollama vllm local inference'.split(' ')) {
      expandedTokens.push(s);
    }
  }

  return { cleaned, tokens, expandedTokens };
}

export function l2Normalize(vec: Float32Array | number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i]!;
    normSq += v * v;
  }
  const inv = normSq > 1e-12 ? 1 / Math.sqrt(normSq) : 0;
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i]! * inv;
  }
  return out;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (!len) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i]!;
    const bv = b[i]!;
    dot += av * bv;
    na += av * av;
    nb += bv * bv;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-12 ? dot / denom : 0;
}

function projectFeature(vec: Float32Array, feature: string, weight: number): void {
  const h1 = fnv1a(feature, 2166136261);
  const h2 = fnv1a(feature, 2654435761);
  const idx1 = h1 % LOCAL_DIM;
  const idx2 = h2 % LOCAL_DIM;
  // Use upper bits independent of modulo index so signs are truly zero-mean orthogonal
  const sign1 = ((h1 >>> 12) & 1) === 0 ? 1 : -1;
  const sign2 = ((h2 >>> 12) & 1) === 0 ? 1 : -1;
  vec[idx1]! += sign1 * weight;
  vec[idx2]! += sign2 * weight * 0.7;
}

/**
 * Computes a deterministic 256-dimensional multilingual semantic embedding locally.
 * Combines expanded domain concepts, word unigrams, bigrams, and multilingual character 3-4-5 grams.
 */
export function encodeLocalSemanticVector(text: string): number[] {
  const vec = new Float32Array(LOCAL_DIM);
  const { cleaned, tokens, expandedTokens } = normalizeTextForSemantics(text);

  // Count term frequencies with sublinear TF weighting
  const tf = new Map<string, number>();
  for (const tok of expandedTokens) {
    tf.set(tok, (tf.get(tok) || 0) + 1);
  }
  for (const [tok, count] of tf.entries()) {
    const w = (1 + Math.log(count)) * (tokens.includes(tok) ? 1.45 : 1.05);
    projectFeature(vec, `w:${tok}`, w);

    // Character n-grams for morphological & multilingual similarity (Latin, CJK, Cyrillic, Arabic, etc.)
    if (tok.length >= 3) {
      const padded = `^${tok}$`;
      for (let n = 3; n <= 4; n++) {
        if (padded.length < n) continue;
        for (let i = 0; i <= padded.length - n; i++) {
          projectFeature(vec, `c${n}:${padded.slice(i, i + n)}`, 0.35);
        }
      }
    }
  }

  // Word bigrams for phrase semantics
  for (let i = 0; i < tokens.length - 1; i++) {
    projectFeature(vec, `b:${tokens[i]}_${tokens[i + 1]}`, 1.15);
  }

  // Non-space character bigrams/trigrams for CJK / Thai / continuous scripts
  const nonLatin = cleaned.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Devanagari}]{2,}/gu);
  if (nonLatin) {
    for (const seg of nonLatin) {
      for (let i = 0; i < seg.length - 1; i++) {
        projectFeature(vec, `s2:${seg.slice(i, i + 2)}`, 1.25);
        if (i < seg.length - 2) {
          projectFeature(vec, `s3:${seg.slice(i, i + 3)}`, 1.0);
        }
      }
    }
  }

  return l2Normalize(vec);
}

const BUILTIN_TOPIC_VECTORS = new Map<string, number[]>(
  BUILTIN_TOPICS.map((t) => [t.id, encodeLocalSemanticVector(`${t.label} ${t.anchorText}`)])
);

export function getBuiltinTopicVector(topicId: string): number[] | null {
  return BUILTIN_TOPIC_VECTORS.get(topicId) || null;
}
