// rag-eval-lite — local retrieval evaluation for RAG pipelines.
// No embeddings API, no network, no API key, zero dependencies.
//   * exact ranking metrics (precision/recall/F1/hit-rate@k, MRR, MAP, nDCG)
//   * text chunking with overlap + chunk-set statistics
//   * an Arabic-aware BM25 lexical baseline, so you can evaluate a pipeline
//     end-to-end (and have an honest baseline) before paying for embeddings
//   * citation/groundedness scoring for generated answers: are the claims
//     (and their numbers) actually supported by the sources they cite?

const round = (n, d = 4) => (n == null ? null : +n.toFixed(d));

/** Normalize Arabic for lexical matching: strip diacritics/tatweel, fold
 *  إأآ→ا, ى→ي, ة→ه (configurable), Arabic-Indic digits→Latin, lowercase. */
export function normalizeArabic(text, options = {}) {
  let s = String(text ?? '');
  s = s.replace(/[\u064B-\u0652\u0670\u0640]/g, ''); // harakat + tatweel
  s = s.replace(/[إأآٱ]/g, 'ا');
  if (options.foldYa !== false) s = s.replace(/ى/g, 'ي');
  if (options.foldTaMarbuta !== false) s = s.replace(/ة/g, 'ه');
  s = s.replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660));
  s = s.replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06F0));
  return s.toLowerCase();
}

export function tokenize(text, options = {}) {
  return normalizeArabic(text, options).match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Build a BM25 index over docs: [{ id, text }] (or { id: text } map). */
export function buildIndex(docs, options = {}) {
  const list = Array.isArray(docs) ? docs : Object.entries(docs ?? {}).map(([id, text]) => ({ id, text }));
  const k1 = options.k1 ?? 1.5, b = options.b ?? 0.75;
  const entries = list.map(d => {
    const tokens = tokenize(d.text ?? '', options);
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    return { id: String(d.id), length: tokens.length, tf };
  });
  const df = new Map();
  for (const e of entries) for (const t of e.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const avgLength = entries.length ? entries.reduce((a, e) => a + e.length, 0) / entries.length : 0;
  return { entries, df, avgLength, k1, b, size: entries.length, options };
}

export function search(index, query, options = {}) {
  const k = options.k ?? 10;
  const terms = [...new Set(tokenize(query, index.options))];
  const N = index.size;
  const scored = [];
  for (const e of index.entries) {
    let score = 0;
    for (const t of terms) {
      const tf = e.tf.get(t);
      if (!tf) continue;
      const df = index.df.get(t) ?? 0;
      const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
      const denom = tf + index.k1 * (1 - index.b + index.b * (index.avgLength ? e.length / index.avgLength : 1));
      score += idf * (tf * (index.k1 + 1)) / denom;
    }
    if (score > 0) scored.push({ id: e.id, score: round(score, 6) });
  }
  // Deterministic: score desc, then id asc — ties never depend on input order.
  scored.sort((a, b2) => b2.score - a.score || (a.id < b2.id ? -1 : 1));
  return scored.slice(0, k);
}

/** Split text into overlapping chunks (by words by default, or chars).
 *  Prefers breaking at sentence/paragraph boundaries near the size limit
 *  when unit is words. Returns [{ index, text, start, end }] where
 *  start/end are word (or char) offsets in the source. */
export function chunkText(text, options = {}) {
  const size = options.size ?? 200;
  const overlap = options.overlap ?? 40;
  const unit = options.unit ?? 'words';
  if (!Number.isInteger(size) || size < 1) throw new RangeError('size must be a positive integer');
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= size)
    throw new RangeError('overlap must be an integer with 0 <= overlap < size');
  const s = String(text ?? '');
  if (unit === 'chars') {
    const chunks = [];
    for (let start = 0; start < s.length; start += size - overlap) {
      const end = Math.min(s.length, start + size);
      chunks.push({ index: chunks.length, text: s.slice(start, end), start, end });
      if (end === s.length) break;
    }
    return chunks.filter(c => c.text.length);
  }
  const words = s.split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const chunks = [];
  let start = 0;
  while (start < words.length) {
    let end = Math.min(words.length, start + size);
    if (end < words.length) {
      // Back off to the last sentence end in the back two-thirds of the window.
      for (let i = end - 1; i >= start + Math.floor(size / 3); i--) {
        if (/[.!؟?؛:]$/.test(words[i])) { end = i + 1; break; }
      }
    }
    chunks.push({ index: chunks.length, text: words.slice(start, end).join(' '), start, end });
    if (end === words.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

/** Overlap/coverage statistics for a chunk set from chunkText(). */
export function chunkStats(chunks, sourceLength) {
  const list = chunks ?? [];
  if (!list.length) return { chunks: 0, avgLength: 0, minLength: 0, maxLength: 0, overlapRatio: 0, coverage: 0, duplicates: 0, empty: 0 };
  const lengths = list.map(c => c.end - c.start);
  const covered = new Set();
  let overlappedUnits = 0, totalUnits = 0;
  for (const c of list) for (let i = c.start; i < c.end; i++) {
    totalUnits++;
    if (covered.has(i)) overlappedUnits++; else covered.add(i);
  }
  const seen = new Set(); let duplicates = 0;
  for (const c of list) { if (seen.has(c.text)) duplicates++; seen.add(c.text); }
  const total = sourceLength ?? Math.max(...list.map(c => c.end));
  return {
    chunks: list.length,
    avgLength: round(lengths.reduce((a, b) => a + b, 0) / lengths.length, 2),
    minLength: Math.min(...lengths), maxLength: Math.max(...lengths),
    overlapRatio: totalUnits ? round(overlappedUnits / totalUnits) : 0,
    coverage: total ? round(covered.size / total) : 0,
    duplicates,
    empty: list.filter(c => !c.text.trim()).length,
  };
}

function normalizeRun(run) {
  // { qid: [docId | {id, score}] } — score-sorted when scores are present,
  // duplicates removed (first/best occurrence wins) and counted.
  const out = {}, duplicates = {};
  for (const [qid, docs] of Object.entries(run ?? {})) {
    let items = (docs ?? []).map(d => (typeof d === 'object' && d !== null)
      ? { id: String(d.id ?? d.docId), score: d.score } : { id: String(d) });
    if (items.some(d => typeof d.score === 'number'))
      items = [...items].sort((a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity));
    const seen = new Set(), ids = [];
    let dup = 0;
    for (const d of items) { if (seen.has(d.id)) dup++; else { seen.add(d.id); ids.push(d.id); } }
    out[qid] = ids; if (dup) duplicates[qid] = dup;
  }
  return { run: out, duplicates };
}

function normalizeQrels(qrels) {
  // { qid: [docId] } (binary) or { qid: { docId: grade } } (graded, >0 relevant)
  const out = {};
  for (const [qid, rel] of Object.entries(qrels ?? {})) {
    out[qid] = Array.isArray(rel)
      ? Object.fromEntries(rel.map(id => [String(id), 1]))
      : Object.fromEntries(Object.entries(rel ?? {}).map(([id, g]) => [String(id), Number(g) || 0]));
  }
  return out;
}

/**
 * Evaluate a retrieval run against relevance judgements.
 * run:   { qid: [docId | {id, score}] }
 * qrels: { qid: [docId] | { docId: grade } }
 * Queries with no relevant documents are excluded from recall/MAP/nDCG/MRR
 * means (they would divide by zero) and reported in `skipped`.
 */
export function evaluateRetrieval(run, qrels, options = {}) {
  const ks = [...new Set(options.ks ?? [1, 3, 5, 10])].sort((a, b) => a - b);
  const { run: ranked, duplicates } = normalizeRun(run);
  const rel = normalizeQrels(qrels);
  const perQuery = {};
  const sums = { mrr: 0, map: 0 };
  for (const k of ks) Object.assign(sums, {
    [`precision@${k}`]: 0, [`recall@${k}`]: 0, [`f1@${k}`]: 0,
    [`hitRate@${k}`]: 0, [`ndcg@${k}`]: 0,
  });
  let evaluated = 0, skipped = 0;

  for (const qid of Object.keys(rel)) {
    const grades = rel[qid];
    const relevant = Object.entries(grades).filter(([, g]) => g > 0);
    const docs = ranked[qid] ?? [];
    if (!relevant.length) { skipped++; perQuery[qid] = { skipped: true, retrieved: docs.length }; continue; }
    evaluated++;
    const isRel = docs.map(id => (grades[id] ?? 0) > 0);
    const totalRel = relevant.length;
    const q = { retrieved: docs.length, relevant: totalRel };
    const firstRel = isRel.indexOf(true);
    q.mrr = firstRel >= 0 ? round(1 / (firstRel + 1)) : 0;
    let hits = 0, precSum = 0;
    isRel.forEach((r, i) => { if (r) { hits++; precSum += hits / (i + 1); } });
    q.ap = round(precSum / totalRel);
    const ideal = relevant.map(([, g]) => g).sort((a, b) => b - a);
    for (const k of ks) {
      const top = isRel.slice(0, k);
      const hitCount = top.filter(Boolean).length;
      const p = hitCount / k;                       // precision@k penalises short runs
      const r = hitCount / totalRel;
      q[`precision@${k}`] = round(p);
      q[`recall@${k}`] = round(r);
      q[`f1@${k}`] = round(p + r ? (2 * p * r) / (p + r) : 0);
      q[`hitRate@${k}`] = hitCount ? 1 : 0;
      let dcg = 0, idcg = 0;
      docs.slice(0, k).forEach((id, i) => { dcg += ((2 ** (grades[id] ?? 0)) - 1) / Math.log2(i + 2); });
      ideal.slice(0, k).forEach((g, i) => { idcg += ((2 ** g) - 1) / Math.log2(i + 2); });
      q[`ndcg@${k}`] = round(idcg ? dcg / idcg : 0);
      for (const m of ['precision', 'recall', 'f1', 'hitRate', 'ndcg']) sums[`${m}@${k}`] += q[`${m}@${k}`];
    }
    sums.mrr += q.mrr; sums.map += q.ap;
    perQuery[qid] = q;
  }

  const mean = {};
  for (const [key, v] of Object.entries(sums)) mean[key] = evaluated ? round(v / evaluated) : null;
  const missingFromRun = Object.keys(rel).filter(qid => !(qid in ranked));
  return { ks, queries: Object.keys(rel).length, evaluated, skipped, missingFromRun, duplicates, mean, perQuery };
}


// ---------------------------------------------------------------------------
// Citation / groundedness scoring for generated answers.
//
// Deterministic and lexical, like the rest of this package: no judge model,
// no embeddings, no network. An answer is split into claims (sentences);
// each claim's content tokens are checked against the sources it cites
// ([doc-id] markers), or against every source when it cites none. This
// catches the failures lexical checks can catch — invented numbers, claims
// with no overlap with any source, citations to documents that were never
// retrieved, and citations that do not support the sentence carrying them.
// It cannot catch a fluent paraphrase that reverses a source's meaning
// while reusing its words; treat a high score as "no lexical red flags",
// not as proof of truth.
// ---------------------------------------------------------------------------

// Stopwords in normalized form (tokenize() folds ة→ه, ى→ي, إأآ→ا first).
const STOPWORDS = new Set([
  'في', 'من', 'الي', 'على', 'ان', 'ما', 'لا', 'لم', 'لن', 'هو', 'هي', 'كان',
  'كانت', 'يكون', 'هذا', 'هذه', 'ذلك', 'تلك', 'مع', 'عن', 'بعد', 'قبل', 'عند',
  'لدي', 'بين', 'غير', 'كل', 'اي', 'ايضا', 'قد', 'لقد', 'يتم', 'تم', 'ذات',
  'نفس', 'او', 'ثم', 'اذا', 'لكن', 'بل', 'حتي', 'لدى', 'ذو', 'ذات', 'نحو',
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'is', 'are', 'was', 'were',
  'for', 'on', 'with', 'as', 'by', 'at', 'from', 'that', 'this', 'it', 'be',
  'has', 'have', 'had', 'not', 'but', 'its', 'their', 'they', 'than', 'then',
]);

const CITATION = /\[\^?([^\s\]]+)\]/g;

function contentTokens(text, options) {
  return tokenize(text, options).filter(t => !STOPWORDS.has(t));
}

function splitClaims(answer) {
  // Sentences on Arabic/Latin terminators and line breaks; a trailing
  // fragment without punctuation is still a claim.
  return String(answer ?? '')
    .split(/(?<=[.!؟?…])\s+|\n+/)
    .map(s => s.trim())
    .filter(Boolean);
}

function normalizeSources(sources) {
  const list = Array.isArray(sources)
    ? sources
    : Object.entries(sources ?? {}).map(([id, text]) => ({ id, text }));
  return list.map(s => ({ id: String(s.id), text: String(s.text ?? '') }));
}

/**
 * Score how well a generated answer is grounded in its sources.
 *
 * answer:  string, optionally carrying [doc-id] citation markers.
 * sources: [{ id, text }] or { id: text } — typically the retrieved chunks.
 * options: { threshold = 0.5, requireCitations = false, foldYa, foldTaMarbuta }
 *
 * A claim is supported when at least `threshold` of its content tokens
 * (stopwords removed, Arabic folded as in search) appear in one source —
 * a cited source when the claim cites, any source otherwise — and every
 * number in the claim appears in that same source. Numbers get no partial
 * credit: "92 درجة" against a source saying 85 is unsupported however many
 * other words match.
 *
 * Returns groundedness (fraction of supported claims), meanSupport,
 * citationCoverage (claims citing a real source), citationPrecision
 * (citations pointing at a real source; null when there are none),
 * per-claim detail, and the unsupported claims / invalid citations to fix.
 */
export function scoreGroundedness(answer, sources, options = {}) {
  const threshold = options.threshold ?? 0.5;
  if (typeof threshold !== 'number' || threshold < 0 || threshold > 1)
    throw new RangeError('threshold must be a number between 0 and 1');
  const docs = normalizeSources(sources).map(d => ({
    id: d.id,
    tokens: new Set(contentTokens(d.text, options)),
  }));
  const byId = new Map(docs.map(d => [d.id, d]));

  const claims = splitClaims(answer)
    // A bare citation marker is not a claim.
    .filter(raw => /[\p{L}\p{N}]/u.test(raw.replace(CITATION, '')))
    .map((raw, index) => {
      const citations = [...raw.matchAll(CITATION)].map(m => m[1]);
      const text = raw.replace(CITATION, '').replace(/\s+/g, ' ').replace(/\s+([.!؟?…])/g, '$1').trim();
      const tokens = [...new Set(contentTokens(text, options))];
      const numbers = tokens.filter(t => /^\p{N}+$/u.test(t));
      const validCitations = citations.filter(id => byId.has(id));
      // Cited claims are judged against what they cite — citing doc A for a
      // fact that only doc B states is a citation error, not support.
      const pool = validCitations.length ? validCitations.map(id => byId.get(id)) : docs;
      let best = null;
      for (const doc of pool) {
        const matched = tokens.filter(t => doc.tokens.has(t));
        const missingNumbers = numbers.filter(n => !doc.tokens.has(n));
        const support = tokens.length ? matched.length / tokens.length : 0;
        if (!best || support > best.support ||
            (support === best.support && missingNumbers.length < best.missingNumbers.length)) {
          best = { sourceId: doc.id, support, missingNumbers };
        }
      }
      const supported = Boolean(best) && tokens.length > 0 &&
        best.support >= threshold && best.missingNumbers.length === 0 &&
        (!options.requireCitations || validCitations.length > 0);
      return {
        index,
        text,
        citations,
        validCitations,
        support: round(best?.support ?? 0),
        bestSourceId: best?.sourceId ?? null,
        missingNumbers: best?.missingNumbers ?? numbers,
        supported,
      };
    });

  const totalCitations = claims.reduce((n, c) => n + c.citations.length, 0);
  const validCitations = claims.reduce((n, c) => n + c.validCitations.length, 0);
  const citedClaims = claims.filter(c => c.validCitations.length > 0).length;
  const supportedClaims = claims.filter(c => c.supported).length;
  return {
    claims: claims.length,
    supportedClaims,
    groundedness: claims.length ? round(supportedClaims / claims.length) : null,
    meanSupport: claims.length
      ? round(claims.reduce((n, c) => n + c.support, 0) / claims.length) : null,
    citationCoverage: claims.length ? round(citedClaims / claims.length) : null,
    citationPrecision: totalCitations ? round(validCitations / totalCitations) : null,
    threshold,
    unsupported: claims.filter(c => !c.supported),
    invalidCitations: [...new Set(
      claims.flatMap(c => c.citations.filter(id => !byId.has(id))))],
    perClaim: claims,
  };
}

/**
 * Batch form: cases = [{ id?, answer, sources }]. Returns the mean
 * groundedness / citationCoverage / citationPrecision over cases that have
 * claims (precision over cases that cite at all), plus per-case results.
 */
export function evaluateGroundedness(cases, options = {}) {
  if (!Array.isArray(cases)) throw new TypeError('evaluateGroundedness: cases must be an array');
  const perCase = {};
  cases.forEach((c, i) => {
    perCase[String(c.id ?? i)] = scoreGroundedness(c.answer, c.sources, options);
  });
  const meanOf = (key) => {
    const values = Object.values(perCase).map(r => r[key]).filter(v => v !== null);
    return values.length ? round(values.reduce((a, b) => a + b, 0) / values.length) : null;
  };
  return {
    cases: cases.length,
    mean: {
      groundedness: meanOf('groundedness'),
      meanSupport: meanOf('meanSupport'),
      citationCoverage: meanOf('citationCoverage'),
      citationPrecision: meanOf('citationPrecision'),
    },
    perCase,
  };
}

export function formatReport(result) {
  const lines = [`${result.evaluated} queries evaluated, ${result.skipped} skipped (no relevant docs).`];
  for (const [k, v] of Object.entries(result.mean)) lines.push(`${k}: ${v}`);
  if (result.missingFromRun.length) lines.push(`warning: no results returned for: ${result.missingFromRun.join(', ')}`);
  const dup = Object.entries(result.duplicates);
  if (dup.length) lines.push(`warning: duplicate doc ids removed: ${dup.map(([q, n]) => `${q}×${n}`).join(', ')}`);
  return lines.join('\n');
}

/**
 * Compare two retrieval runs against the same qrels — the regression gate
 * for a chunking / embedding / reranker change. Returns both evaluations,
 * mean deltas, and the queries that moved on `metric` (default: nDCG at
 * the largest k) by more than `tolerance` (default 0.01).
 */
export function compareRuns(baselineRun, candidateRun, qrels, options = {}) {
  const ks = options.ks ?? [1, 3, 5, 10];
  const tolerance = options.tolerance ?? 0.01;
  if (typeof tolerance !== 'number' || tolerance < 0)
    throw new RangeError('tolerance must be a non-negative number');
  const baseline = evaluateRetrieval(baselineRun, qrels, { ks });
  const candidate = evaluateRetrieval(candidateRun, qrels, { ks });
  const metric = options.metric ?? `ndcg@${Math.max(...baseline.ks)}`;
  if (!(metric in baseline.mean)) throw new RangeError(`unknown metric: ${metric}`);
  const delta = {};
  for (const key of Object.keys(baseline.mean))
    delta[key] = baseline.mean[key] == null || candidate.mean[key] == null
      ? null : round(candidate.mean[key] - baseline.mean[key]);
  const regressions = [], improvements = [];
  for (const qid of Object.keys(baseline.perQuery)) {
    const b = baseline.perQuery[qid], c = candidate.perQuery[qid];
    if (b.skipped || c.skipped) continue;
    const d = round((c[metric] ?? 0) - (b[metric] ?? 0));
    const row = { qid, metric, baseline: b[metric] ?? 0, candidate: c[metric] ?? 0, delta: d };
    if (d < -tolerance) regressions.push(row);
    else if (d > tolerance) improvements.push(row);
  }
  regressions.sort((a, b) => a.delta - b.delta);
  improvements.sort((a, b) => b.delta - a.delta);
  return {
    metric, tolerance, baseline, candidate, delta,
    regressions, improvements,
    regressedQueries: regressions.length, improvedQueries: improvements.length,
    verdict: regressions.length ? 'regression' : 'pass',
  };
}

/** Parse "ndcg@3=0.8,mrr=0.7" gate specs. Returns [{metric, min}]. */
export function parseGate(spec) {
  return String(spec ?? '').split(',').map(s => s.trim()).filter(Boolean).map(part => {
    const m = part.match(/^([a-zA-Z]+(?:@\d+)?)=([\d.]+)$/);
    if (!m) throw new RangeError(`bad gate "${part}" — expected metric=value, e.g. ndcg@3=0.8`);
    const min = Number(m[2]);
    if (!(min >= 0 && min <= 1)) throw new RangeError(`gate value for ${m[1]} must be between 0 and 1`);
    return { metric: m[1], min };
  });
}

/** Check mean metrics against a gate. Returns [{metric,min,actual,pass}]. */
export function checkGate(mean, gate) {
  return gate.map(({ metric, min }) => {
    if (!(metric in (mean ?? {}))) throw new RangeError(`unknown metric: ${metric}`);
    const actual = mean[metric];
    return { metric, min, actual, pass: actual != null && actual >= min };
  });
}
