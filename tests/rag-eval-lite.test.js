import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateRetrieval, chunkText, chunkStats, buildIndex, search, normalizeArabic, tokenize, scoreGroundedness, evaluateGroundedness } from '../src/index.js';

const load = f => JSON.parse(readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8'));

test('metrics on the example run match hand-computed values', () => {
  const r = evaluateRetrieval(load('run.json'), load('qrels.json'));
  assert.equal(r.evaluated, 3);
  assert.equal(r.mean.mrr, 0.8333);            // (1 + 1 + 1/2) / 3
  assert.equal(r.mean.map, 0.8333);
  assert.equal(r.mean['precision@1'], 0.6667);
  assert.equal(r.mean['recall@1'], 0.5);       // (1/2 + 1 + 0) / 3
  assert.equal(r.mean['recall@3'], 1);
  assert.equal(r.mean['hitRate@1'], 0.6667);
  assert.equal(r.mean['ndcg@3'], 0.877);       // q3: 1/log2(3) = 0.6309
  assert.equal(r.perQuery.q1.ap, 1);
  assert.equal(r.perQuery.q3.mrr, 0.5);
});

test('perfect run scores 1 everywhere; empty run scores 0', () => {
  const perfect = evaluateRetrieval({ q: ['a', 'b'] }, { q: { a: 2, b: 1 } }, { ks: [2] });
  assert.deepEqual(
    [perfect.mean['precision@2'], perfect.mean['recall@2'], perfect.mean['ndcg@2'], perfect.mean.mrr, perfect.mean.map],
    [1, 1, 1, 1, 1]);
  const empty = evaluateRetrieval({}, { q: ['a'] }, { ks: [5] });
  assert.equal(empty.mean.mrr, 0);
  assert.deepEqual(empty.missingFromRun, ['q']);
});

test('graded nDCG rewards putting the grade-2 doc first', () => {
  const good = evaluateRetrieval({ q: ['a', 'b'] }, { q: { a: 2, b: 1 } }, { ks: [2] });
  const bad = evaluateRetrieval({ q: ['b', 'a'] }, { q: { a: 2, b: 1 } }, { ks: [2] });
  assert.equal(good.mean['ndcg@2'], 1);
  assert.ok(bad.mean['ndcg@2'] < 0.8);
  assert.equal(good.mean['precision@2'], bad.mean['precision@2']); // binary metric is order-blind here
});

test('duplicates removed and counted; scores sort the run', () => {
  const r = evaluateRetrieval(
    { q: [{ id: 'x', score: 0.1 }, { id: 'a', score: 0.9 }, { id: 'a', score: 0.8 }] },
    { q: ['a'] }, { ks: [1] });
  assert.equal(r.mean['precision@1'], 1); // a outranks x once sorted by score
  assert.deepEqual(r.duplicates, { q: 1 });
});

test('queries with no relevant docs are skipped, not averaged as zero', () => {
  const r = evaluateRetrieval({ q1: ['a'], q2: ['b'] }, { q1: ['a'], q2: [] });
  assert.equal(r.evaluated, 1); assert.equal(r.skipped, 1);
  assert.equal(r.mean.mrr, 1);
});

test('Arabic normalization folds diacritics, hamza forms, ة/ى, digits', () => {
  assert.equal(normalizeArabic('الْقَهْوَةُ'), 'القهوه');
  assert.equal(normalizeArabic('إسلام على ١٢٣'), 'اسلام علي 123');
  assert.deepEqual(tokenize('قهوةٌ مختصة!'), ['قهوه', 'مختصه']);
  assert.equal(normalizeArabic('قهوة', { foldTaMarbuta: false }), 'قهوة');
});

test('BM25 baseline ranks the right Arabic doc first, deterministically', () => {
  const index = buildIndex(load('docs.json'));
  assert.equal(search(index, 'كيف تحضر القهوة المختصة؟')[0].id, 'coffee');
  assert.equal(search(index, 'فوائد الشاي الأخضر')[0].id, 'tea');
  assert.equal(search(index, 'تقييم الاسترجاع')[0].id, 'rag');
  // diacritic-free query still matches, and reruns are identical
  assert.deepEqual(search(index, 'القهوه'), search(index, 'القهوة'));
  assert.deepEqual(search(index, 'موضوع غير موجود إطلاقا'), []);
});

test('BM25 end-to-end evaluation of the examples', () => {
  const index = buildIndex(load('docs.json'));
  const run = Object.fromEntries(load('queries.json').map(q => [q.id, search(index, q.text, { k: 3 })]));
  const r = evaluateRetrieval(run, load('qrels.json'), { ks: [1, 3] });
  assert.equal(r.mean['hitRate@1'], 1);
  assert.ok(r.mean.mrr >= 0.9);
});

test('chunking: overlap, coverage, validation, sentence-aware breaks', () => {
  const words = Array.from({ length: 100 }, (_, i) => `w${i}`).join(' ');
  const chunks = chunkText(words, { size: 30, overlap: 10 });
  assert.equal(chunks[0].start, 0);
  assert.equal(chunks[1].start, 20); // 30 - 10 overlap
  const stats = chunkStats(chunks, 100);
  assert.equal(stats.coverage, 1);
  assert.ok(stats.overlapRatio > 0.2 && stats.overlapRatio < 0.4);
  assert.equal(stats.duplicates, 0);
  assert.throws(() => chunkText('x', { size: 10, overlap: 10 }), RangeError);
  assert.deepEqual(chunkText('   '), []);
  const sentences = chunkText('أول جملة هنا. ثاني جملة أطول قليلا من الأولى. ثالث جملة أخيرة تماما.', { size: 6, overlap: 2 });
  assert.ok(sentences[0].text.endsWith('.'));
  const chars = chunkText('abcdefghij', { size: 4, overlap: 1, unit: 'chars' });
  assert.deepEqual(chars.map(c => c.text), ['abcd', 'defg', 'ghij']);
});

const SOURCES = [
  { id: 'coffee', text: 'تحضر القهوة المختصة بماء حرارته 92 درجة مئوية، وتسكب على دفعات بطيئة.' },
  { id: 'tea', text: 'الشاي الأخضر غني بمضادات الأكسدة ويشرب عادة دون سكر.' },
];

test('groundedness: supported, unsupported, and miscited claims', () => {
  const r = scoreGroundedness(
    'تحضر القهوة المختصة بماء حرارته 92 درجة [coffee]. ' +
    'الشاي الأخضر غني بمضادات الأكسدة [tea]. ' +
    'القهوة تعالج الصداع فورا [coffee]. ' +
    'معلومة بلا مصدر حقيقي [ghost].',
    SOURCES);
  assert.equal(r.claims, 4);
  assert.equal(r.supportedClaims, 2);
  assert.equal(r.groundedness, 0.5);
  assert.equal(r.citationCoverage, 0.75);   // ghost is not a real source
  assert.equal(r.citationPrecision, 0.75);
  assert.deepEqual(r.invalidCitations, ['ghost']);
  assert.equal(r.unsupported.length, 2);
  assert.equal(r.perClaim[0].bestSourceId, 'coffee');
  assert.equal(r.perClaim[0].support, 1);
});

test('groundedness: a wrong number is unsupported however many words match', () => {
  // Arabic-Indic digits fold: ٩٢ in the answer matches 92 in the source.
  const ok = scoreGroundedness('تحضر القهوة المختصة بماء حرارته ٩٢ درجة مئوية [coffee].', SOURCES);
  assert.equal(ok.groundedness, 1);
  const wrong = scoreGroundedness('تحضر القهوة المختصة بماء حرارته 85 درجة مئوية [coffee].', SOURCES);
  assert.equal(wrong.groundedness, 0);
  assert.deepEqual(wrong.perClaim[0].missingNumbers, ['85']);
  assert.ok(wrong.perClaim[0].support >= 0.5); // words matched; the number did not
});

test('groundedness: citing the wrong source does not count as support', () => {
  // The fact is in tea, but the claim cites coffee.
  const r = scoreGroundedness('الشاي الأخضر غني بمضادات الأكسدة [coffee].', SOURCES);
  assert.equal(r.groundedness, 0);
  assert.equal(r.perClaim[0].bestSourceId, 'coffee');
  // Uncited, the same claim is supported by whichever source states it…
  const uncited = scoreGroundedness('الشاي الأخضر غني بمضادات الأكسدة.', SOURCES);
  assert.equal(uncited.groundedness, 1);
  assert.equal(uncited.citationCoverage, 0);
  assert.equal(uncited.citationPrecision, null); // no citations at all
  // …unless citations are required.
  const strict = scoreGroundedness('الشاي الأخضر غني بمضادات الأكسدة.', SOURCES,
    { requireCitations: true });
  assert.equal(strict.groundedness, 0);
});

test('groundedness: empty answer, map sources, threshold validation, batch means', () => {
  const empty = scoreGroundedness('', SOURCES);
  assert.equal(empty.claims, 0);
  assert.equal(empty.groundedness, null);
  const map = scoreGroundedness('الشاي الأخضر غني بمضادات الأكسدة [tea].',
    { tea: SOURCES[1].text });
  assert.equal(map.groundedness, 1);
  assert.throws(() => scoreGroundedness('x', SOURCES, { threshold: 2 }), RangeError);
  const batch = evaluateGroundedness([
    { id: 'a', answer: 'الشاي الأخضر غني بمضادات الأكسدة [tea].', sources: SOURCES },
    { id: 'b', answer: 'القهوة تعالج الصداع فورا [coffee].', sources: SOURCES },
  ]);
  assert.equal(batch.cases, 2);
  assert.equal(batch.mean.groundedness, 0.5);
  assert.equal(batch.mean.citationPrecision, 1);
  assert.equal(batch.perCase.a.groundedness, 1);
});
