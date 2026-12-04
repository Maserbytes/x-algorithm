import { readFile } from 'node:fs/promises';
import { Tokenizer } from '@huggingface/tokenizers';
import { expect, it } from 'vitest';
import { cosineSimilarity, encodeLocalSemanticVector } from '../src/ml/local-encoder';
import { scorePotionInterest } from '../src/ml/potion-relevance';
import { openPotion } from '../src/ml/potion';
import { classifyOrganicPromotion } from '../src/filters/promotion';
import { analyzePostLocally, buildCustomInterestVectors } from '../src/ml/semantic-engine';
import { createDefaultPreferences } from '../src/presets/defaults';
import type { PostCandidate } from '../src/types/domain';

it.skipIf(process.env.XALG_LOCAL_POTION !== '1')('measures held-out candidate scoring', async () => {
  const path = 'research/potion/';
  const holdout = JSON.parse(await readFile('tests/fixtures/potion-heldout.json', 'utf8'));
  const tokenizer = new Tokenizer(JSON.parse(await readFile(path + 'tokenizer.json', 'utf8')), {});
  const bytes = await readFile(path + 'model.onnx');
  const potion = await openPotion(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), tokenizer);
  const prefs = createDefaultPreferences();
  prefs.customInterests = [{id:'test-topic', name:holdout.topic.anchor, description:'', createdAt:0, preference:100, strictExclude:false}];
  const vectors = buildCustomInterestVectors(prefs.customInterests);
  const measurements: Array<{kind: string; text: string; expected: boolean; similarity: number; existing: boolean; hash: number; proposed: boolean}> = [];
  try {
    for (const [kind, raw] of Object.entries(holdout)) {
      const {anchor, positive, negative} = raw as {anchor:string; positive:string[]; negative:string[]};
      const texts = [...positive, ...negative];
      const [prototype, ...embedded] = await potion.embed([anchor, ...texts]);
      const hashedAnchor = encodeLocalSemanticVector(anchor);
      for (const [i, text] of texts.entries()) {
        const post = {id:String(i), text, textHash:String(i), formats:['text'], hashtags:[], urls:[], mentions:[], media:[],
          metrics:{}, sources:['for_you']} as unknown as PostCandidate;
        const result = analyzePostLocally({
          post, prefs, customInterestVecs:vectors, clusters:[], recentHashCounts:new Map(), authorRecentRagebaitCount:0,
        });
        const match = embedded[i]!;
        const similarity = cosineSimilarity(match, prototype!);
        const existing = kind === 'ragebait' ? result.ragebait.triggeredCategories.some((category) => category !== 'spam_engagement_prompts') :
          kind === 'organic' ? classifyOrganicPromotion(post) !== null :
          kind === 'affiliate' ? classifyOrganicPromotion(post) === 'affiliate' :
          kind === 'engagement' ? result.ragebait.triggeredCategories.includes('spam_engagement_prompts') :
          result.topics.some((topic) => topic.topicId === 'test-topic');
        measurements.push({kind, text, expected:i<positive.length, similarity, existing,
          hash:cosineSimilarity(encodeLocalSemanticVector(text), hashedAnchor),
          proposed:kind === 'topic' ? scorePotionInterest(text, anchor, match, prototype!) > 0 : similarity >= 0.45});
      }
    }
  } finally {
    await potion.dispose();
  }
  const categories = Object.fromEntries(Object.keys(holdout).map((kind) => {
    const rows = measurements.filter((row) => row.kind === kind);
    const confusion = (key: 'existing' | 'proposed') => [
      rows.filter((r) => r.expected && r[key]).length,
      rows.filter((r) => !r.expected && r[key]).length,
    ];
    return [kind, {existing:confusion('existing'), potion:confusion('proposed')}];
  }));
  const {writeFile} = await import('node:fs/promises');
  await writeFile(path+'heldout-results.json', JSON.stringify({categories, measurements}, null, 2));
  expect(measurements).toHaveLength(55);
  console.log(JSON.stringify(categories));
}, 20_000);
