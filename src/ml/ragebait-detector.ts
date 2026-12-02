import type {
  PostCandidate,
  RagebaitAction,
  RagebaitAssessment,
  RagebaitCategory,
  RagebaitCategoryAssessment,
  RagebaitSettings,
  SpecialContentFlags,
} from '../types/domain';
import { cosineSimilarity, encodeLocalSemanticVector } from './local-encoder';
import { RAGEBAIT_CATEGORIES } from '../presets/defaults';

interface CategorySpec {
  prototypes: string[];
  patterns: RegExp[];
  weightSemantic: number;
  weightPattern: number;
}

const CATEGORY_SPECS: Record<RagebaitCategory, CategorySpec> = {
  potential_ragebait: {
    prototypes: [
      'unpopular opinion nobody is ready for this conversation wake up people are delusional if they disagree',
      'why is nobody talking about how completely ruined and pathetic this entire generation is',
      'if you still believe this you are literally brainwashed let that sink in',
    ],
    patterns: [
      /\bunpopular opinion\b/i,
      /\bnobody is ready for this conversation\b/i,
      /\blet that sink in\b/i,
      /\bwake up\b.*\bsheep|brainwashed\b/i,
      /\bchange my mind\b/i,
      /\byou(?:'re| are) not ready to hear\b/i,
    ],
    weightSemantic: 0.55,
    weightPattern: 0.45,
  },
  engagement_farming: {
    prototypes: [
      'drop your favorite below wrong answers only reply with one word who wins this debate',
      'bet you cant name one person who disagrees retweet if you agree like for yes comment for no',
      '99 percent of people get this wrong only geniuses can spot what is wrong in this picture',
    ],
    patterns: [
      /\bwrong answers only\b/i,
      /\bdrop your\b.*\bbelow\b/i,
      /\bcomment below\b|\breply with\b/i,
      /\b99%\s+of\s+people\b/i,
      /\bbet you can'?t\b/i,
      /\blike for\b.*\bretweet for\b/i,
      /\bname a better\b|\bwho wins\b|\byour\s+(?:3rd|last)\s+emoji\b/i,
    ],
    weightSemantic: 0.42,
    weightPattern: 0.58,
  },
  manufactured_outrage: {
    prototypes: [
      'this is an absolute disgrace outrage scandal destroying everything we care about boycott immediately',
      'horrifying sickening betrayal everyone should be furious and outraged right now',
    ],
    patterns: [
      /\babsolute disgrace\b|\btotal betrayal\b|\bcomplete collapse\b/i,
      /\beveryone should be furious\b|\bboycott\b.*\bnow\b/i,
      /\bdestroying\s+(?:our|everything|society|civilization)\b/i,
      /\bthis is pure evil\b|\bwar on\b/i,
    ],
    weightSemantic: 0.58,
    weightPattern: 0.42,
  },
  inflammatory_language: {
    prototypes: [
      'disgusting trash subhuman parasites idiots morons pathetic losers garbage people',
      'utterly braindead clowns worthless scum ruining everything',
    ],
    patterns: [
      /\b(?:subhuman|scum|parasites|vermin|braindead|mouthbreather|degenerates)\b/i,
      /\b(?:complete\s+idiots|total\s+morons|utter\s+trash|human\s+garbage)\b/i,
    ],
    weightSemantic: 0.5,
    weightPattern: 0.5,
  },
  personal_attacks: {
    prototypes: [
      'you are a pathetic fraud liar grifter idiot shut up nobody likes you delete your account',
      'imagine being this stupid and ugly embarrassing yourself publicly every single day',
    ],
    patterns: [
      /\bdelete your account\b|\blog off\b|\bshut\s+the\s+f+\s*up\b/i,
      /\byou(?:'re| are)\s+(?:a|an)\s+(?:pathetic|fraud|grifter|clown|idiot|loser|moron)\b/i,
      /\bimagine being this\s+(?:stupid|dumb|ignorant|delusional)\b/i,
    ],
    weightSemantic: 0.45,
    weightPattern: 0.55,
  },
  hostile_discussions: {
    prototypes: [
      'ratio cope seethe cry harder stay mad clown take L take',
      'getting absolutely cooked in the replies ratioed to oblivion',
    ],
    patterns: [
      /\b(?:cope|seethe|cry harder|stay mad|take the L|didn'?t ask)\b/i,
      /\bratio(?:ed)?\b/i,
    ],
    weightSemantic: 0.45,
    weightPattern: 0.55,
  },
  fanbase_wars: {
    prototypes: [
      'fandom war stans delusional mid washed overrated flopped cleared diffs ratio console war messi ronaldo swifties',
      'only toxic fanboys defend this garbage flopped hard completely washed',
    ],
    patterns: [
      /\b(?:fanboys?|stans?|washed|flopped|overrated|mid|cleared|diffs)\b.*\b(?:trash|garbage|delusional|cope|ratio)\b/i,
      /\b(?:console war|pc master race|swifties|kpop stans|penaldo|pessi)\b/i,
    ],
    weightSemantic: 0.55,
    weightPattern: 0.45,
  },
  repetitive_controversy: {
    prototypes: [
      'men vs women dating war body count high value alpha beta traditional modern discourse',
      'tipping culture pineapple on pizza endless tired internet debate bait',
    ],
    patterns: [
      /\b(?:high value man|high value woman|body count|alpha male|beta male)\b/i,
      /\b(?:unpopular opinion|hot take)\b.*\b(?:men|women|dating|tipping)\b/i,
    ],
    weightSemantic: 0.55,
    weightPattern: 0.45,
  },
  political_ragebait: {
    prototypes: [
      'radical extremists destroying the country traitors communist fascist woke mind virus sheep',
      'both sides rigged corrupt regime collapse civil war election theft propaganda',
    ],
    patterns: [
      /\b(?:woke mind virus|libtard|conservatard|sheeple|traitors to|groomer|fascist pigs)\b/i,
      /\bdestroying\s+(?:america|the country|western civilization|democracy)\b/i,
    ],
    weightSemantic: 0.55,
    weightPattern: 0.45,
  },
  spam_engagement_prompts: {
    prototypes: [
      'follow me and repost to win comment YES and i will dm you bookmark this thread before it gets deleted',
      'like and retweet if you are awake follow everyone who likes this tweet gain train',
    ],
    patterns: [
      /\b(?:follow\s*(?:&|and|\+)\s*(?:rt|retweet|like)|gain train|follow back)\b/i,
      /\bcomment\s+["']?[A-Z0-9]{2,12}["']?\s+and\s+i(?:'ll| will)\s+(?:dm|send)\b/i,
      /\bbookmark this\b.*\bbefore it gets deleted\b/i,
    ],
    weightSemantic: 0.35,
    weightPattern: 0.65,
  },
  promotional_spam: {
    prototypes: [
      'limited time discount use promo code link in bio dm for crypto signals guaranteed 100x profit',
      'buy now massive airdrop presale live claim tokens free money side hustle',
    ],
    patterns: [
      /\b(?:use\s+(?:promo\s+)?code|link in bio|limited time offer|dm me ["']?\w+["']?)\b/i,
      /\b(?:100x|guaranteed returns|airdrop claim|presale live|crypto signals)\b/i,
    ],
    weightSemantic: 0.4,
    weightPattern: 0.6,
  },
};

const BENIGN_CRITICISM_PATTERNS: RegExp[] = [
  /\b(?:however|although|nevertheless|on the other hand|caveat|trade-?off|nuance)\b/i,
  /\b(?:benchmark|methodology|evidence|dataset|source:|citation|peer-reviewed|in practice)\b/i,
  /\b(?:i disagree|respectfully|fair point|worth noting|constructive|counterargument)\b/i,
];

const SATIRE_HUMOR_PATTERNS: RegExp[] = [
  /\b(?:satire|parody|jk|just kidding|shitpost|lmao|haha|😂|🤣|🙃)\b/i,
  /\b(?:onion|babylon bee|hard drive|clickhole)\b/i,
  /^pov:\s+/i,
];

const LOCAL_PROTO_VECS: Record<RagebaitCategory, number[][]> = (() => {
  const out = {} as Record<RagebaitCategory, number[][]>;
  for (const cat of RAGEBAIT_CATEGORIES) {
    out[cat.id] = CATEGORY_SPECS[cat.id].prototypes.map((p) => encodeLocalSemanticVector(p));
  }
  return out;
})();

export interface FeedbackPrototypes {
  positiveRagebaitVecs: number[][];
  negativeBenignVecs: number[][];
}

export function detectSpecialFlags(
  post: PostCandidate,
  recentHashes: Map<string, number>
): SpecialContentFlags {
  const text = post.text || '';
  const lower = text.toLowerCase();

  const spoiler =
    /\b(?:spoiler alert|spoilers ahead|leaked ending|post-credits scene|just died in|ending explained)\b/i.test(text) ||
    post.hashtags.some((h) => h === 'spoilers' || h === 'spoiler');

  const giveaway =
    /\b(?:giveaway|giving away\s+\$?\d+|win\s+(?:a|an|this)\s+(?:iphone|macbook|ps5|rtx|\$)|rt\s*(?:&|\+|and)\s*follow\s+to\s+(?:enter|win))\b/i.test(text);

  const advertisement =
    Boolean(post.isPromoted) ||
    /(?:^|\s)#(?:ad|sponsored)\b|\b(?:paid partnership|affiliate link|use code\s+\w+|promo code|shop now)\b/i.test(lower);

  const hashCount = recentHashes.get(post.textHash) || 0;
  const repetitiveMeme =
    hashCount >= 2 ||
    (post.formats.includes('gif') && text.length < 40 && /\b(?:me when|pov|literally me|nobody:)\b/i.test(lower));

  const aiSpamMarkers = [
    /\b(?:here are \d+ (?:ways|reasons|lessons|tools|prompts)|thread\s*🧵\s*👇|let'?s dive in|in today'?s fast-paced)\b/i,
    /\b(?:game-?changer|delve into|unlock your potential|skyrocket your|bookmark this thread)\b/i,
  ];
  const aiHits = aiSpamMarkers.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
  const suspectedAiSpam = aiHits >= 2 || (aiHits === 1 && /🧵|👇/.test(text) && text.length > 220);

  return { spoiler, giveaway, advertisement, repetitiveMeme, suspectedAiSpam };
}

export function assessRagebait(params: {
  post: PostCandidate;
  postLocalVector: number[];
  recentHashCount: number;
  authorRecentRagebaitCount: number;
  settings: RagebaitSettings;
  feedbackPrototypes?: FeedbackPrototypes;
}): RagebaitAssessment {
  const { post, postLocalVector, recentHashCount, authorRecentRagebaitCount, settings, feedbackPrototypes } = params;
  const text = post.text || '';

  // Statistical / structural cues
  const letters = text.replace(/[^a-zA-Z]/g, '');
  const upperLetters = text.replace(/[^A-Z]/g, '');
  const capsRatio = letters.length > 16 ? upperLetters.length / letters.length : 0;
  const exclamRatio = Math.min(1, ((text.match(/[!?]{2,}/g) || []).length) * 0.25);

  const likes = post.metrics.likes;
  const replies = post.metrics.replies;
  const quotes = post.metrics.quotes;
  const ratioSignal =
    replies >= 8 && replies > Math.max(10, likes * 0.48)
      ? Math.min(0.45, ((replies / Math.max(1, likes)) - 0.3) * 0.35)
      : 0;
  const quoteDunkSignal =
    quotes >= 5 && quotes > Math.max(6, likes * 0.28)
      ? Math.min(0.35, ((quotes / Math.max(1, likes)) - 0.2) * 0.4)
      : 0;

  const repetitionSignal = recentHashCount > 1 ? Math.min(0.4, (recentHashCount - 1) * 0.15) : 0;
  const authorHistoryBoost = Math.min(0.25, authorRecentRagebaitCount * 0.08);
  const punctuationIntensity = Math.min(0.3, (capsRatio > 0.45 ? 0.2 : 0) + exclamRatio * 0.3);

  // Benign nuance counter-signals (satire, legitimate criticism, humor, civil disagreement)
  let benignContextScore = 0;
  let benignReason: string | null = null;
  const critHits = BENIGN_CRITICISM_PATTERNS.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);
  const satireHits = SATIRE_HUMOR_PATTERNS.reduce((n, re) => n + (re.test(text) ? 1 : 0), 0);

  if (critHits >= 1 && capsRatio < 0.35) {
    benignContextScore = Math.max(benignContextScore, Math.min(0.42, critHits * 0.18));
    benignReason = 'Contains nuance, evidence, or constructive disagreement cues';
  }
  if (satireHits >= 1 && !/\b(?:subhuman|vermin|delete your account)\b/i.test(text)) {
    benignContextScore = Math.max(benignContextScore, Math.min(0.45, satireHits * 0.24));
    benignReason = benignReason || 'Likely satire, parody, or self-aware humor';
  }
  if (feedbackPrototypes?.negativeBenignVecs.length) {
    const simBenign = Math.max(
      ...feedbackPrototypes.negativeBenignVecs.map((v) => cosineSimilarity(postLocalVector, v))
    );
    if (simBenign > 0.48) {
      benignContextScore = Math.max(benignContextScore, Math.min(0.55, (simBenign - 0.35) * 0.9));
      benignReason = 'Matches posts you marked as legitimate/not ragebait';
    }
  }

  let userRagebaitSim = 0;
  if (feedbackPrototypes?.positiveRagebaitVecs.length) {
    userRagebaitSim = Math.max(
      0,
      ...feedbackPrototypes.positiveRagebaitVecs.map((v) => cosineSimilarity(postLocalVector, v))
    );
  }

  const categories = {} as Record<RagebaitCategory, RagebaitCategoryAssessment>;
  const triggeredCategories: RagebaitCategory[] = [];
  let maxScore = 0;
  let dominantCat: RagebaitCategory = 'potential_ragebait';
  let dominantAction: RagebaitAction = 'none';

  const actionPriority: Record<RagebaitAction, number> = {
    none: 0,
    demote: 1,
    collapse: 2,
    hide: 3,
  };

  for (const catDef of RAGEBAIT_CATEGORIES) {
    const cat = catDef.id;
    const spec = CATEGORY_SPECS[cat];
    const protoVecs = LOCAL_PROTO_VECS[cat];
    const semSim = Math.max(0, ...protoVecs.map((pv) => cosineSimilarity(postLocalVector, pv)));
    const semScore = Math.max(0, Math.min(1, (semSim - 0.14) / 0.42));

    let patHits = 0;
    const triggers: string[] = [];
    for (const re of spec.patterns) {
      const m = text.match(re);
      if (m) {
        patHits++;
        triggers.push(m[0].slice(0, 36));
      }
    }
    const patScore = Math.min(1, patHits * 0.48);

    let raw = semScore * spec.weightSemantic + patScore * spec.weightPattern;
    if (cat === 'hostile_discussions' || cat === 'potential_ragebait') {
      raw += ratioSignal * 0.45 + quoteDunkSignal * 0.4 + punctuationIntensity * 0.35;
    }
    if (cat === 'repetitive_controversy') {
      raw += repetitionSignal + authorHistoryBoost;
    }
    if (userRagebaitSim > 0.45 && (cat === 'potential_ragebait' || cat === 'manufactured_outrage')) {
      raw += (userRagebaitSim - 0.4) * 0.7;
      triggers.push('Similar to posts you flagged');
    }

    // Apply benign damping except on direct severe personal attack or spam prompts
    const damp =
      settings.preserveSatireAndCriticism &&
      cat !== 'personal_attacks' &&
      cat !== 'spam_engagement_prompts' &&
      cat !== 'promotional_spam'
        ? benignContextScore * 0.68
        : benignContextScore * 0.2;

    const score = Math.max(0, Math.min(1, raw - damp));
    categories[cat] = { category: cat, score, triggers };

    const rule = settings.categories[cat];
    const sensitivity = rule?.sensitivity ?? settings.globalSensitivity;
    // sensitivity 100 -> threshold 0.25; sensitivity 50 -> threshold 0.50; sensitivity 0 -> disabled (1.05)
    const threshold = sensitivity <= 0 ? 1.05 : Math.max(0.24, 0.85 - (sensitivity / 100) * 0.58);

    if (settings.enabled && score >= threshold) {
      triggeredCategories.push(cat);
      if (rule && actionPriority[rule.action] > actionPriority[dominantAction]) {
        dominantAction = rule.action;
      }
    }
    if (score > maxScore) {
      maxScore = score;
      dominantCat = cat;
    }
  }

  const rawHostilityScore = Math.min(1, maxScore + benignContextScore * 0.5);
  const overallScore = Math.max(0, Math.min(1, maxScore));

  let explanation = 'Low hostility / normal post signals.';
  if (triggeredCategories.length > 0) {
    const label = RAGEBAIT_CATEGORIES.find((c) => c.id === dominantCat)?.label || dominantCat;
    const triggerList = categories[dominantCat].triggers;
    explanation = triggerList.length
      ? `${label} (${Math.round(overallScore * 100)}%): matched ${triggerList.slice(0, 2).join(', ')}.`
      : `${label} (${Math.round(overallScore * 100)}%): semantic + discourse pattern match.`;
    if (benignReason) explanation += ` Note: ${benignReason}.`;
  } else if (benignReason && rawHostilityScore > 0.35) {
    explanation = `Preserved (${Math.round(overallScore * 100)}% net): ${benignReason}.`;
  }

  return {
    overallScore,
    rawHostilityScore,
    benignContextScore,
    benignReason,
    categories,
    triggeredCategories,
    recommendedAction: settings.enabled ? dominantAction : 'none',
    explanation,
  };
}
