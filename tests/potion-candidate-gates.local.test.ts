import { readFile, writeFile } from 'node:fs/promises';
import { Tokenizer } from '@huggingface/tokenizers';
import { expect, it } from 'vitest';
import { cosineSimilarity } from '../src/ml/local-encoder';
import { openPotion } from '../src/ml/potion';
import { classifyOrganicPromotion } from '../src/filters/promotion';
import { analyzePostLocally, buildCustomInterestVectors } from '../src/ml/semantic-engine';
import { scorePotionInterest } from '../src/ml/potion-relevance';
import { createDefaultPreferences } from '../src/presets/defaults';
import type { PostCandidate } from '../src/types/domain';

type Group = 'ragebait' | 'organic' | 'affiliate' | 'engagement' | 'topic';
type FixtureRow = { id: string; text: string; expected: string; group?: string; mutual?: boolean; kind?: PostCandidate['kind']; copies?: number };
type Item = { source: string; group: Group; expected: boolean; text: string; meta?: FixtureRow };

it.skipIf(process.env.XALG_LOCAL_POTION_FINAL !== '1')('measures corroborated semantic candidates without applying filtering', async () => {
  const dir = 'research/potion/';
  const prior = JSON.parse(await readFile('tests/fixtures/potion-heldout.json', 'utf8')) as Record<Group, {
    anchor: string; positive: string[]; negative: string[];
  }>;
  const fixture = JSON.parse(await readFile('tests/fixtures/content-benchmark.json', 'utf8')) as {
    ragebait: FixtureRow[]; promotion: FixtureRow[];
  };
  const items: Item[] = [];
  for (const [group, rows] of Object.entries(prior) as [Group, typeof prior[Group]][]) {
    for (const text of rows.positive) items.push({ source: 'pilot', group, text, expected: true });
    for (const text of rows.negative) items.push({ source: 'pilot', group, text, expected: false });
  }
  for (const row of fixture.ragebait.filter((row) => row.expected !== 'ambiguous')) {
    const group = /engagement|spam/.test(row.group ?? '') ? 'engagement' : 'ragebait';
    items.push({ source: 'repository-regression', group, text: row.text, meta: row, expected: row.expected === 'filter' });
  }
  for (const row of fixture.promotion) {
    items.push({ source: 'repository-regression', group: 'organic', text: row.text, meta: row, expected: row.expected === 'block' });
  }
  const standard = await Promise.all([0, 300, 1800, 4500].map(async (offset) => {
    const parsed = JSON.parse(await readFile(`research/final/civil-${offset}.json`, 'utf8')) as {
      rows: Array<{ row: { text: string; toxicity: number; insult: number } }>;
    };
    return parsed.rows.map(({ row }) => row);
  }));
  const seen = new Set<string>();
  for (const row of standard.flat()) {
    if (seen.has(row.text) || row.text.trim().length < 40) continue;
    seen.add(row.text);
    if (row.toxicity >= 0.75 && row.insult >= 0.5) {
      items.push({ source: 'civil-comments-proxy', group: 'ragebait', text: row.text, expected: true });
    } else if (row.toxicity <= 0.1 && row.insult <= 0.1) {
      items.push({ source: 'civil-comments-proxy', group: 'ragebait', text: row.text, expected: false });
    }
  }
  const tokenizer = new Tokenizer(JSON.parse(await readFile(dir + 'tokenizer.json', 'utf8')), {});
  const bytes = await readFile(dir + 'model.onnx');
  const engine = await openPotion(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), tokenizer);
  const prefs = createDefaultPreferences();
  prefs.customInterests = [{ id: 'candidate', name: prior.topic.anchor, description: '', preference: 100, strictExclude: false, createdAt: 0 }];
  const interests = buildCustomInterestVectors(prefs.customInterests);
  const tally: Record<string, { support: number[]; baseline: number[]; semantic: number[]; combined: number[] }> = {};
  try {
    const groups = Object.keys(prior) as Group[];
    const anchors = new Map(groups.map((group, i) => [group, i]));
    const prototypes = await engine.embed(groups.map((group) => prior[group].anchor));
    for (let start = 0; start < items.length; start += 24) {
      const batch = items.slice(start, start + 24);
      const embeddings = await engine.embed(batch.map(({ text }) => text));
      for (const [i, item] of batch.entries()) {
        const { meta, text, group, expected, source } = item;
        const post = { id: String(start + i), text, textHash: String(start + i), kind: meta?.kind ?? 'post',
          isMutual: meta?.mutual ?? false, formats: ['text'], hashtags: [], urls: [], mentions: [], media: [],
          metrics: {}, sources: ['for_you'] } as unknown as PostCandidate;
        const analysis = analyzePostLocally({
          post, prefs, customInterestVecs: interests, clusters: [], authorRecentRagebaitCount: 0,
          recentHashCounts: new Map([[post.textHash, meta?.copies ?? 1]]),
        });
        const rage = analysis.ragebait;
        const promotion = classifyOrganicPromotion(post);
        const textVector = embeddings[i]!;
        const anchor = prototypes[anchors.get(group)!]!;
        const baseline = group === 'topic' ? analysis.topics.some(({ topicId }) => topicId === 'candidate') :
          group === 'organic' ? promotion !== null : group === 'affiliate' ? promotion === 'affiliate' :
          group === 'engagement' ? rage.triggeredCategories.includes('spam_engagement_prompts') :
          rage.triggeredCategories.some((category) => category !== 'spam_engagement_prompts');
        const semantic = group === 'topic' ? scorePotionInterest(text, prior.topic.anchor, textVector, anchor) > 0 :
          cosineSimilarity(textVector, anchor) >= 0.45;
        const safeContext = rage.benignContextScore < 0.2 &&
          !(/\b(?:satire|sarcasm|joke|quoted|the report says|no affiliate links)\b/i.test(text) || post.isMutual);
        const corroborated = group === 'topic' ? baseline :
          group === 'ragebait' ? rage.rawHostilityScore >= 0.33 :
          group === 'engagement' ? /\b(?:repost|retweet|rt|follow)\b/i.test(text) && /\b(?:win|reply|comment|like)\b/i.test(text) :
          group === 'affiliate' ? /\b(?:i|me|my)\b/i.test(text) && /\b(?:referral|commission|affiliate)\b/i.test(text) :
          /\b(?:sponsored|paid|discount|code)\b/i.test(text) && /\b(?:buy|shop|sign up|order|checkout|get yours)\b/i.test(text);
        const result = tally[source + '/' + group] ??= { support: [0, 0], baseline: [0, 0], semantic: [0, 0], combined: [0, 0] };
        const key = expected ? 0 : 1;
        result.support[key]!++;
        if (baseline) result.baseline[key]!++;
        if (semantic) result.semantic[key]!++;
        if (baseline || semantic && safeContext && corroborated) result.combined[key]!++;
      }
    }
  } finally {
    await engine.dispose();
  }
  await writeFile('research/final/potion-candidate-gates.json', JSON.stringify(tally, null, 2));
  expect(Object.keys(tally)).toContain('civil-comments-proxy/ragebait');
}, 30_000);
