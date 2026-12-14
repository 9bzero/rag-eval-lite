#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { evaluateRetrieval, buildIndex, search, chunkText, chunkStats, formatReport } from './index.js';

const HELP = `rag-eval-lite — local RAG retrieval evaluation (no embeddings API)

Usage:
  rag-eval-lite eval --run run.json --qrels qrels.json [--ks 1,3,5,10] [--json]
  rag-eval-lite eval --docs docs.json --queries queries.json --qrels qrels.json [--k 10]
  rag-eval-lite search --docs docs.json --query "القهوة المختصة" [--k 5] [--json]
  rag-eval-lite chunk <file> [--size 200] [--overlap 40] [--unit words|chars] [--json]

Formats:
  run.json      { "q1": ["docA", "docB"] }  or  { "q1": [{"id": "docA", "score": 0.9}] }
  qrels.json    { "q1": ["docA"] }          or  { "q1": {"docA": 2, "docB": 1} }  (graded)
  docs.json     [{ "id": "docA", "text": "..." }]
  queries.json  [{ "id": "q1", "text": "..." }]  or  { "q1": "..." }

With --docs/--queries, ranking is the built-in Arabic-aware BM25 baseline.
Exit codes: 0 ok · 2 usage or file error`;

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
} else fail(`Unknown command: ${cmd}\n\n${HELP}`);
