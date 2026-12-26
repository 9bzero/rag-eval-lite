import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compareRuns, parseGate, checkGate } from '../src/index.js';
import { runBenchmark } from '../benchmark/run.mjs';

const qrels = { q1: { a: 2, b: 1 }, q2: ['c'] };
test('compareRuns flags per-query regressions and improvements', () => {
  const r = compareRuns({ q1: ['a', 'b'], q2: ['x', 'c'] }, { q1: ['b', 'a'], q2: ['c'] }, qrels, { ks: [1, 3] });
  assert.equal(r.metric, 'ndcg@3');
  assert.equal(r.verdict, 'regression');
  assert.deepEqual(r.regressions.map(x => x.qid), ['q1']);
  assert.deepEqual(r.improvements.map(x => x.qid), ['q2']);
  assert.ok(r.delta.mrr > 0);
  const same = compareRuns({ q1: ['a'] }, { q1: ['a'] }, qrels, { ks: [1] });
  assert.equal(same.verdict, 'pass');
  assert.throws(() => compareRuns({}, {}, qrels, { metric: 'nope' }), RangeError);
  assert.throws(() => compareRuns({}, {}, qrels, { tolerance: -1 }), RangeError);
});

test('parseGate/checkGate validate and evaluate', () => {
  assert.deepEqual(parseGate('ndcg@3=0.8, mrr=0.7'), [{ metric: 'ndcg@3', min: 0.8 }, { metric: 'mrr', min: 0.7 }]);
  assert.deepEqual(checkGate({ mrr: 0.9 }, parseGate('mrr=0.7')), [{ metric: 'mrr', min: 0.7, actual: 0.9, pass: true }]);
  assert.throws(() => parseGate('mrr'), RangeError);
  assert.throws(() => parseGate('mrr=2'), RangeError);
  assert.throws(() => checkGate({}, parseGate('mrr=0.5')), RangeError);
});

test('published benchmark corpus reproduces its recorded metrics', () => {
  const cases = JSON.parse(readFileSync(new URL('../benchmark/cases.json', import.meta.url), 'utf8'));
  const r = runBenchmark(cases);
  assert.equal(r.docs, 24); assert.equal(r.queries, 24);
  assert.equal(r.mean.mrr, 1);
  assert.equal(r.mean['ndcg@3'], 0.9566);
  assert.equal(r.mean['recall@3'], 0.875); // grade-1 relatives share no terms: lexical ceiling, on purpose
  assert.equal(r.groundedExact, 6); assert.equal(r.groundedCases, 6);
});

test('CLI diff exits 1 on regression; benchmark and gate run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rag-'));
  const w = (n, v) => { const p = join(dir, n); writeFileSync(p, JSON.stringify(v)); return p; };
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const run = a => spawnSync(process.execPath, [cli, ...a], { encoding: 'utf8' });
  const d = run(['diff', '--baseline', w('b.json', { q1: ['a', 'b'] }), '--candidate', w('c.json', { q1: ['b', 'a'] }),
    '--qrels', w('q.json', { q1: { a: 2, b: 1 } }), '--ks', '1,3']);
  assert.equal(d.status, 1); assert.match(d.stdout, /verdict: regression/);
  const bench = run(['benchmark', '--json']);
  assert.equal(bench.status, 0); assert.equal(JSON.parse(bench.stdout).mean.mrr, 1);
  const ex = f => fileURLToPath(new URL(`../examples/${f}`, import.meta.url));
  assert.equal(run(['eval', '--run', ex('run.json'), '--qrels', ex('qrels.json'), '--ks', '1,3', '--fail-under', 'ndcg@3=0.99']).status, 1);
  assert.equal(run(['eval', '--run', ex('run.json'), '--qrels', ex('qrels.json'), '--ks', '1,3', '--fail-under', 'ndcg@3=0.8']).status, 0);
});
