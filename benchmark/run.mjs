#!/usr/bin/env node
// Reproducible benchmark over the published synthetic corpus in cases.json.
// BM25 baseline retrieval metrics + groundedness label agreement.
import { readFileSync } from 'node:fs';
import { buildIndex, search, evaluateRetrieval, scoreGroundedness } from '../src/index.js';

export function runBenchmark(cases) {
  const index = buildIndex(cases.docs);
  const run = Object.fromEntries(cases.queries.map(q => [q.id, search(index, q.text, { k: 10 })]));
  const retrieval = evaluateRetrieval(run, cases.qrels, { ks: [1, 3, 5, 10] });
  const grounded = cases.groundedCases.map(c => ({
    id: c.id, expected: c.expectedGroundedness,
    actual: scoreGroundedness(c.answer, c.sources).groundedness,
  }));
  const exact = grounded.filter(g => g.actual === g.expected).length;
  return {
    docs: cases.docs.length, queries: cases.queries.length,
    mean: retrieval.mean, evaluated: retrieval.evaluated, skipped: retrieval.skipped,
    groundedCases: grounded.length, groundedExact: exact,
    groundedAgreement: grounded.length ? exact / grounded.length : null, grounded,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const cases = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
  const r = runBenchmark(cases);
  if (process.argv.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`${r.docs} docs, ${r.queries} queries (synthetic published corpus)`);
    for (const [k, v] of Object.entries(r.mean)) console.log(`${k}: ${v}`);
    console.log(`groundedness labels exact: ${r.groundedExact}/${r.groundedCases}`);
  }
}
