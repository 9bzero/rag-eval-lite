#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { evaluateRetrieval, buildIndex, search, chunkText, chunkStats, formatReport, scoreGroundedness, evaluateGroundedness, compareRuns, parseGate, checkGate } from './index.js';

const HELP = `rag-eval-lite — local RAG retrieval evaluation (no embeddings API)

Usage:
  rag-eval-lite eval --run run.json --qrels qrels.json [--ks 1,3,5,10] [--json]
  rag-eval-lite eval --docs docs.json --queries queries.json --qrels qrels.json [--k 10]
  rag-eval-lite search --docs docs.json --query "القهوة المختصة" [--k 5] [--json]
  rag-eval-lite chunk <file> [--size 200] [--overlap 40] [--unit words|chars] [--json]
  rag-eval-lite ground --file answer.json [--threshold 0.5] [--require-citations] [--json]
  rag-eval-lite diff --baseline run.json --candidate run.json --qrels qrels.json [--metric ndcg@10] [--tolerance 0.01] [--json]
  rag-eval-lite benchmark [--json]   published synthetic corpus in benchmark/

Gates (exit 1 when missed): eval/ground accept --fail-under metric=value[,…]
  e.g. --fail-under ndcg@3=0.8,mrr=0.7   diff exits 1 on any regression.

Formats:
  run.json      { "q1": ["docA", "docB"] }  or  { "q1": [{"id": "docA", "score": 0.9}] }
  qrels.json    { "q1": ["docA"] }          or  { "q1": {"docA": 2, "docB": 1} }  (graded)
  docs.json     [{ "id": "docA", "text": "..." }]
  queries.json  [{ "id": "q1", "text": "..." }]  or  { "q1": "..." }
  answer.json   { "answer": "... [docA]", "sources": [{ "id": "docA", "text": "..." }] }
                or an array of such cases (each with an optional "id")

With --docs/--queries, ranking is the built-in Arabic-aware BM25 baseline.
Exit codes: 0 ok · 1 gate/regression missed · 2 usage or file error`;

function fail(msg) { console.error(msg); process.exit(2); }
function loadJson(p) {
  try { return JSON.parse(readFileSync(p, 'utf8')); }
  catch (e) { fail(`Cannot load ${p}: ${e.message}`); }
}

const [cmd, ...args] = process.argv.slice(2);
if (!cmd || cmd === '--help' || cmd === '-h') { console.log(HELP); process.exit(cmd ? 0 : 2); }
const opts = {}; let positional = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--json') opts.json = true;
  else if (a === '--require-citations') opts.requireCitations = true;
  else if (a.startsWith('--')) { const v = args[++i]; if (v === undefined) fail(`${a} needs a value`); opts[a.slice(2)] = v; }
  else if (!positional) positional = a;
  else fail(`Unexpected argument: ${a}`);
}
const print = (obj, human) => console.log(opts.json ? JSON.stringify(obj, null, 2) : human);

if (cmd === 'eval') {
  if (!opts.qrels) fail('eval needs --qrels');
  const qrels = loadJson(opts.qrels);
  let run;
  if (opts.run) run = loadJson(opts.run);
  else if (opts.docs && opts.queries) {
    const index = buildIndex(loadJson(opts.docs));
    const raw = loadJson(opts.queries);
    const queries = Array.isArray(raw) ? raw : Object.entries(raw).map(([id, text]) => ({ id, text }));
    run = Object.fromEntries(queries.map(q => [String(q.id), search(index, q.text, { k: Number(opts.k ?? 10) })]));
  } else fail('eval needs --run, or --docs + --queries');
  const ks = opts.ks ? opts.ks.split(',').map(Number) : undefined;
  if (ks && ks.some(k => !Number.isInteger(k) || k < 1)) fail('--ks needs positive integers, e.g. 1,3,5');
  const result = evaluateRetrieval(run, qrels, { ks });
  print(result, formatReport(result));
  if (opts['fail-under']) {
    let gate; try { gate = checkGate(result.mean, parseGate(opts['fail-under'])); }
    catch (e) { fail(e.message); }
    for (const g of gate) console.error(`gate ${g.metric}: ${g.actual} ${g.pass ? '>=' : '<'} ${g.min} ${g.pass ? 'pass' : 'FAIL'}`);
    if (gate.some(g => !g.pass)) process.exit(1);
  }
} else if (cmd === 'search') {
  if (!opts.docs || !opts.query) fail('search needs --docs and --query');
  const results = search(buildIndex(loadJson(opts.docs)), opts.query, { k: Number(opts.k ?? 5) });
  print(results, results.map(r => `${r.score}\t${r.id}`).join('\n') || '(no matches)');
} else if (cmd === 'chunk') {
  if (!positional) fail('chunk needs a file');
  let text; try { text = readFileSync(positional, 'utf8'); } catch (e) { fail(`Cannot read ${positional}: ${e.message}`); }
  let chunks;
  try {
    chunks = chunkText(text, {
      size: opts.size ? Number(opts.size) : undefined,
      overlap: opts.overlap ? Number(opts.overlap) : undefined,
      unit: opts.unit ?? 'words',
    });
  } catch (e) { fail(e.message); }
  const stats = chunkStats(chunks);
  print({ stats, chunks }, `${stats.chunks} chunks, avg ${stats.avgLength} ${opts.unit ?? 'words'}, overlap ratio ${stats.overlapRatio}, coverage ${stats.coverage}, duplicates ${stats.duplicates}`);
} else if (cmd === 'ground') {
  if (!opts.file) fail('ground needs --file answer.json');
  const data = loadJson(opts.file);
  const threshold = opts.threshold !== undefined ? Number(opts.threshold) : undefined;
  if (threshold !== undefined && (Number.isNaN(threshold) || threshold < 0 || threshold > 1))
    fail('--threshold must be a number between 0 and 1');
  const options = { threshold, requireCitations: Boolean(opts.requireCitations) };
  let result, human;
  try {
    if (Array.isArray(data)) {
      result = evaluateGroundedness(data, options);
      human = Object.entries(result.perCase)
        .map(([id, r]) => `${id}: groundedness ${r.groundedness} (${r.supportedClaims}/${r.claims} claims), citation coverage ${r.citationCoverage}, precision ${r.citationPrecision}`)
        .join('\n') + `\nmean groundedness: ${result.mean.groundedness}`;
    } else {
      result = scoreGroundedness(data.answer, data.sources, options);
      human = `groundedness: ${result.groundedness} (${result.supportedClaims}/${result.claims} claims supported)\n` +
        `mean support: ${result.meanSupport}\ncitation coverage: ${result.citationCoverage}\ncitation precision: ${result.citationPrecision}` +
        (result.unsupported.length ? `\nunsupported:\n${result.unsupported.map(c => `  - ${c.text} (support ${c.support}${c.missingNumbers.length ? `, missing numbers: ${c.missingNumbers.join(', ')}` : ''})`).join('\n')}` : '') +
        (result.invalidCitations.length ? `\ninvalid citations: ${result.invalidCitations.join(', ')}` : '');
    }
  } catch (e) { fail(e.message); }
  print(result, human);
} else if (cmd === 'diff') {
  if (!opts.baseline || !opts.candidate || !opts.qrels) fail('diff needs --baseline, --candidate and --qrels');
  const ks = opts.ks ? opts.ks.split(',').map(Number) : undefined;
  let result;
  try {
    result = compareRuns(loadJson(opts.baseline), loadJson(opts.candidate), loadJson(opts.qrels),
      { ks, metric: opts.metric, tolerance: opts.tolerance !== undefined ? Number(opts.tolerance) : undefined });
  } catch (e) { fail(e.message); }
  const human = [
    `metric: ${result.metric} (tolerance ${result.tolerance})`,
    ...Object.entries(result.delta).map(([k, v]) => `${k}: ${result.baseline.mean[k]} -> ${result.candidate.mean[k]} (${v >= 0 ? '+' : ''}${v})`),
    `regressed queries: ${result.regressedQueries}, improved: ${result.improvedQueries}`,
    ...result.regressions.map(r => `  regression ${r.qid}: ${r.baseline} -> ${r.candidate} (${r.delta})`),
    `verdict: ${result.verdict}`,
  ].join('\n');
  print(result, human);
  if (result.verdict === 'regression') process.exit(1);
} else if (cmd === 'benchmark') {
  const { runBenchmark } = await import('../benchmark/run.mjs');
  const cases = loadJson(new URL('../benchmark/cases.json', import.meta.url).pathname);
  const r = runBenchmark(cases);
  print(r, [`${r.docs} docs, ${r.queries} queries (synthetic published corpus)`,
    ...Object.entries(r.mean).map(([k, v]) => `${k}: ${v}`),
    `groundedness labels exact: ${r.groundedExact}/${r.groundedCases}`].join('\n'));
} else fail(`Unknown command: ${cmd}\n\n${HELP}`);
