import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')) {
      const target = new URL(specifier + '.ts', context.parentURL);
      if (existsSync(target)) return nextResolve(target.href, context);
    }
    return nextResolve(specifier, context);
  },
});

const project = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const baselineIndex = args.indexOf('--baseline');
const fixture = JSON.parse(readFileSync(new URL('../tests/fixtures/content-benchmark.json', import.meta.url), 'utf8'));
const imported = args.includes('--isarcasm') ? await loadSarcasm() : [];
const projects = baselineIndex >= 0 ? [['baseline', args[baselineIndex + 1]], ['current', project]] : [['current', project]];
const modes = { conservative: 35, balanced: 55, aggressive: 80 };
const round = (value) => Number(value.toFixed(4));
const ratio = (numerator, denominator) => denominator ? round(numerator / denominator) : null;

function postFor(row, i) {
  return {
    id: String(300000 + i), canonicalId: String(300000 + i),
    authorId: String(400000 + i), authorHandle: 'fixture_' + i, authorName: 'Fixture ' + i,
    text: row.text, textHash: 'content-' + i, kind: row.kind ?? (row.quote ? 'quote' : 'post'),
    language: row.language ?? 'en', formats: ['text'], media: [], sources: ['for_you'],
    hashtags: [], mentions: [], urls: [], isLongForm: row.text.length > 280,
    authorVerified: false, authorBlueVerified: false, authorAvatar: '',
    inReplyToId: row.kind === 'reply' ? '290001' : null, inReplyToHandle: null, isThread: false,
    isFollowing: Boolean(row.mutual), isFollowedBy: Boolean(row.mutual), isMutual: Boolean(row.mutual),
    metrics: { replies: row.engagement ?? 2, likes: 40, quotes: row.engagement ? 22 : 1, reposts: 2, bookmarks: 1, views: 450 },
    quotedPost: row.quote ? { id: '290001', text: row.quote, media: [] } : null,
  };
}

function csvRows(csv) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];
    if (char === '"' && quoted && csv[i + 1] === '"') { field += '"'; i++; }
    else if (char === '"') quoted = !quoted;
    else if (char === ',' && !quoted) { row.push(field); field = ''; }
    else if (char === '\n' && !quoted) {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
    } else field += char;
  }
  if (row.length || field) rows.push([...row, field]);
  return rows;
}

async function loadSarcasm() {
  const source = 'https://raw.githubusercontent.com/iabufarha/iSarcasmEval/dfc708b53bde1bb571abfb5692f63231c2232195/test/';
  return Promise.all([['en', 'task_A_En_test.csv'], ['ar', 'task_A_Ar_test.csv'], ['satire', 'task_B_En_test.csv']].map(async ([language, file]) => {
    const response = await fetch(source + file);
    if (!response.ok) throw new Error('Unable to load iSarcasmEval ' + file + ' ' + response.status);
    const [header, ...rows] = csvRows(await response.text());
    const labelColumn = header.indexOf(language === 'satire' ? 'satire' : 'sarcastic');
    const unique = new Set();
    return { language, rows: rows.flatMap(([text, ...values]) => {
      const label = values[labelColumn - 1];
      if (!text || unique.has(text) || (label !== '0' && label !== '1')) return [];
      unique.add(text);
      return [{ text, language: language === 'satire' ? 'en' : language, labeled: label === '1' }];
    }) };
  }));
}

function assessRows(analyze, prefs, rows, action) {
  const summary = { tp: 0, fp: 0, tn: 0, fn: 0, ambiguous: 0, ambiguousActioned: 0 };
  const byGroup = {};
  const errors = [];
  const samples = [];
  for (const [i, row] of rows.entries()) {
    const post = postFor(row, i);
    const started = performance.now();
    const assessed = analyze({
      post, prefs, customInterestVecs: [], clusters: [],
      recentHashCounts: new Map([[post.textHash, row.copies ?? 1]]), authorRecentRagebaitCount: 0,
    }).ragebait;
    samples.push(performance.now() - started);
    const actioned = assessed.recommendedAction === action;
    const group = (byGroup[row.group] ??= { total: 0, actioned: 0, errors: 0 });
    group.total++;
    if (actioned) group.actioned++;
    if (row.expected === 'ambiguous') {
      summary.ambiguous++;
      if (actioned) summary.ambiguousActioned++;
      continue;
    }
    const positive = row.expected === 'filter';
    summary[positive ? actioned ? 'tp' : 'fn' : actioned ? 'fp' : 'tn']++;
    if (positive !== actioned) {
      group.errors++;
      errors.push({ row: row.id, group: row.group, expected: row.expected, actual: assessed.recommendedAction });
    }
  }
  const { tp, fp, tn, fn } = summary;
  samples.sort((a, b) => a - b);
  return {
    ...summary, precision: ratio(tp, tp + fp), recall: ratio(tp, tp + fn), f1: ratio(2 * tp, 2 * tp + fp + fn),
    falsePositiveRate: ratio(fp, fp + tn), falseNegativeRate: ratio(fn, tp + fn),
    latencyMs: { median: round(samples[Math.floor(samples.length / 2)]), p95: round(samples[Math.ceil(samples.length * 0.95) - 1]), max: round(samples.at(-1)) },
    byGroup, errors,
  };
}

const report = {};
for (const [name, directory] of projects) {
  const load = (file) => import(pathToFileURL(resolve(directory, 'src', file)).href);
  const { analyzePostLocally } = await load('ml/semantic-engine.ts');
  const { createDefaultPreferences } = await load('presets/defaults.ts');
  const { detectSpecialFlags } = await load('ml/ragebait-detector.ts');
  const { disclosedAiReason, textForAiDetection } = await load('ml/ai-content.ts');
  const current = report[name] = { ragebait: {}, sarcasm: {}, organicPromotion: {}, aiEvidence: {} };
  for (const [profile, sensitivity] of Object.entries(modes)) {
    current.ragebait[profile] = {};
    for (const action of ['hide', 'collapse']) {
      const prefs = createDefaultPreferences();
      prefs.ragebait.globalSensitivity = sensitivity;
      for (const rule of Object.values(prefs.ragebait.categories)) Object.assign(rule, { action, sensitivity });
      current.ragebait[profile][action] = assessRows(analyzePostLocally, prefs, fixture.ragebait, action);
      if (action !== 'hide') continue;
      for (const { language, rows } of imported) {
        const groups = rows.map((row) => ({ ...row, group: row.labeled ? 'labeled' : 'other', expected: 'allow' }));
        const { byGroup } = assessRows(analyzePostLocally, prefs, groups, 'hide');
        (current.sarcasm[language] ??= {})[profile] = {
          labeled: byGroup.labeled.total, labeledHides: byGroup.labeled.actioned,
          other: byGroup.other.total, otherHides: byGroup.other.actioned,
        };
      }
    }
  }
  for (const [i, row] of fixture.promotion.entries()) {
    const post = postFor(row, i);
    current.organicPromotion[row.id] = { expected: row.expected, flagged: detectSpecialFlags(post, new Map()).advertisement };
  }
  for (const [i, row] of fixture.aiEvidence.entries()) {
    const post = postFor(row, i);
    current.aiEvidence[row.id] = {
      expected: row.expected, disclosed: Boolean(disclosedAiReason(post)), neuralTextEligibility: Boolean(textForAiDetection(post)),
    };
  }
}
console.log(JSON.stringify(report, null, 2));
