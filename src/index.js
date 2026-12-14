// rag-eval-lite — local retrieval evaluation for RAG pipelines.
// No embeddings API, no network, no API key, zero dependencies.
//   * exact ranking metrics (precision/recall/F1/hit-rate@k, MRR, MAP, nDCG)
//   * text chunking with overlap + chunk-set statistics
//   * an Arabic-aware BM25 lexical baseline, so you can evaluate a pipeline
//     end-to-end (and have an honest baseline) before paying for embeddings.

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

export function formatReport(result) {
  const lines = [`${result.evaluated} queries evaluated, ${result.skipped} skipped (no relevant docs).`];
  for (const [k, v] of Object.entries(result.mean)) lines.push(`${k}: ${v}`);
  if (result.missingFromRun.length) lines.push(`warning: no results returned for: ${result.missingFromRun.join(', ')}`);
  const dup = Object.entries(result.duplicates);
  if (dup.length) lines.push(`warning: duplicate doc ids removed: ${dup.map(([q, n]) => `${q}×${n}`).join(', ')}`);
  return lines.join('\n');
}
