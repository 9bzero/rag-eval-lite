import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const ex = f => fileURLToPath(new URL(`../examples/${f}`, import.meta.url));
const run = args => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });

test('CLI eval from a run file, and from docs+queries via BM25', () => {
  const r = run(['eval', '--run', ex('run.json'), '--qrels', ex('qrels.json'), '--json']);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).mean.mrr, 0.8333);
  const bm25 = run(['eval', '--docs', ex('docs.json'), '--queries', ex('queries.json'), '--qrels', ex('qrels.json')]);
  assert.equal(bm25.status, 0);
  assert.match(bm25.stdout, /hitRate@1: 1/);
});

test('CLI search and chunk; usage errors exit 2', () => {
  const s = run(['search', '--docs', ex('docs.json'), '--query', 'القهوة المختصة', '--json']);
  assert.equal(JSON.parse(s.stdout)[0].id, 'coffee');
  const c = run(['chunk', ex('docs.json'), '--size', '10', '--overlap', '2']);
  assert.equal(c.status, 0); assert.match(c.stdout, /chunks/);
  assert.equal(run(['eval', '--qrels', ex('qrels.json')]).status, 2);
  assert.equal(run(['nope']).status, 2);
});
