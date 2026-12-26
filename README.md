# Did retrieval actually get better — or did it just feel better?

[![CI](https://github.com/9bzero/rag-eval-lite/actions/workflows/ci.yml/badge.svg)](https://github.com/9bzero/rag-eval-lite/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/9bzero/rag-eval-lite)](https://github.com/9bzero/rag-eval-lite/releases) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Node >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)

**Measure a RAG pipeline locally, with numbers you can reproduce.**
`rag-eval-lite` scores retrieval (precision/recall/F1/hit-rate@k, MRR, MAP,
graded nDCG), diffs two runs query-by-query so a chunking or embedding
change has to prove itself, gates CI on metric floors, and checks whether
generated answers actually stick to the sources they cite. An Arabic-aware
BM25 baseline is built in, so you know the lexical bar your embeddings
must beat before paying for an API.

- **No judge model, no API key, no network:** zero dependencies, Node ≥ 18.
- **Arabic-aware:** diacritics/tatweel stripped, إأآ→ا, ى→ي, ة→ه, digits folded.
- **Regression-first:** `diff` names the queries that got worse; `--fail-under` fails CI.
- **Honest groundedness:** lexical claim/citation checks, invented numbers caught — not a truth oracle.

**[Try it in your browser](https://9bzero.github.io/rag-eval-lite/)** — BM25 search and groundedness over sample Arabic docs, nothing uploaded.

## 10-second demo

```bash
git clone https://github.com/9bzero/rag-eval-lite.git && cd rag-eval-lite
node src/cli.js eval --run examples/run.json --qrels examples/qrels.json --ks 1,3
node src/cli.js ground --file examples/answer.json
node src/cli.js benchmark
```

Requires Node.js 18+. Not on the npm registry yet; clone-and-run is the
supported install path.

## Evidence, not adjectives

| Check | Published result |
| --- | ---: |
| Benchmark corpus | 24 docs / 24 judged queries (12 Arabic, 12 English) |
| BM25 baseline MRR / nDCG@3 | 1.000 / 0.9566 |
| BM25 recall@3 | 0.875 (grade-1 relatives share no terms — the lexical ceiling, on purpose) |
| Groundedness labels exact | 6 / 6 |
| Tests | 20 passing |

Reproduce it: `node src/cli.js benchmark`. The corpus is synthetic and
published in [`benchmark/`](benchmark/), so treat this as regression
evidence, not a claim about your corpus. Where the big frameworks are
still stronger: [`docs/COMPARISON.md`](docs/COMPARISON.md).

## Metrics

`evaluateRetrieval(run, qrels, { ks })` returns per-query and mean:

- **precision@k / recall@k / F1@k / hitRate@k** — F1 is the mean of
  per-query F1, not F1 of the means.
- **MRR** and **MAP** (mean average precision) over the full run.
- **nDCG@k** with graded gains (`2^grade − 1`), so a grade-2 document
  outranking a grade-1 one actually matters.

Input shapes are forgiving: a run is `{ qid: [docId] }` or
`{ qid: [{ id, score }] }` (score-sorted when scores are present);
qrels are `{ qid: [docId] }` (binary) or `{ qid: { docId: grade } }`.
Duplicate doc ids in a run are removed (best occurrence wins) and counted
in `duplicates`; queries missing from the run are listed in
`missingFromRun` and score 0; queries with no relevant documents are
excluded from the means and reported in `skipped` instead of silently
dragging every metric toward zero.

## Arabic-aware BM25 baseline

`buildIndex(docs)` + `search(index, query, { k })` — classic BM25
(k1 = 1.5, b = 0.75, both configurable) over normalized tokens:
diacritics and tatweel stripped, إأآ→ا, ى→ي, ة→ه (each fold can be
disabled), Arabic-Indic digits folded to Latin, lowercased. So a query
typed «القهوه» matches a document containing «الْقَهْوَةُ». Ties break by
document id, so results are deterministic across runs and input order.

This is a **lexical** baseline: it rewards exact term overlap, it does not
understand synonyms or semantics. That is the point — if your embedding
retriever cannot beat BM25 on your own qrels, the embeddings are not the
bottleneck yet.

## Citation / groundedness scoring

Retrieval metrics say the right chunks were found; they say nothing about
whether the generated answer actually stuck to them.
`scoreGroundedness(answer, sources)` splits the answer into claims
(sentences) and checks each claim's content tokens — stopwords removed,
Arabic folded exactly as in search — against the sources it cites with
`[doc-id]` markers (or against every source when it cites none):

```js
import { scoreGroundedness } from 'rag-eval-lite';

const r = scoreGroundedness(
  'تحضر القهوة المختصة بماء حرارته 92 درجة [coffee]. القهوة تعالج الصداع فورا [coffee].',
  [{ id: 'coffee', text: 'تحضر القهوة المختصة بماء حرارته 92 درجة مئوية.' }],
);
r.groundedness;       // 0.5 — one of two claims is supported
r.citationCoverage;   // 1   — every claim cites a real source
r.citationPrecision;  // 1   — every citation points at a real source
r.unsupported;        // the headache claim, with its support score
```

A claim is supported when at least `threshold` (default 0.5) of its content
tokens appear in one source **and every number in the claim appears in that
same source** — numbers get no partial credit, so «85 درجة» against a source
saying 92 is unsupported however many other words match (Arabic-Indic digits
fold, so ٩٢ matches 92). Citing doc A for a fact only doc B states counts as
unsupported, citations to documents that were never retrieved land in
`invalidCitations`, and `requireCitations: true` makes uncited claims fail
outright. `evaluateGroundedness(cases)` is the batch form with means, and
the CLI reads one case or an array from JSON:

```bash
node src/cli.js ground --file examples/answer.json [--threshold 0.6] [--require-citations] [--json]
```

This is a lexical check, not a judge model: it catches invented numbers,
claims with no overlap with any source, and broken citations, but not a
fluent paraphrase that reverses a source's meaning while reusing its words.
A high score means "no lexical red flags", not proof of truth.

## Chunking

`chunkText(text, { size, overlap, unit })` splits by words (default) or
characters, preferring to break at a sentence end (`. ! ؟ ? ؛ :`) in the
back two-thirds of the window. Chunks carry `start`/`end` offsets, and
`chunkStats(chunks)` reports count, average/min/max length, overlap ratio,
coverage, duplicate and empty chunks — the numbers that tell you whether
your overlap setting is buying context or just buying duplicate tokens.

```bash
node src/cli.js chunk corpus.txt --size 200 --overlap 40
```

## CLI

```text
rag-eval-lite eval --run run.json --qrels qrels.json [--ks 1,3,5,10] [--json]
rag-eval-lite eval --docs docs.json --queries queries.json --qrels qrels.json [--k 10]
rag-eval-lite search --docs docs.json --query "القهوة المختصة" [--k 5] [--json]
rag-eval-lite chunk <file> [--size 200] [--overlap 40] [--unit words|chars] [--json]
rag-eval-lite ground --file answer.json [--threshold 0.5] [--require-citations] [--json]
rag-eval-lite diff --baseline run.json --candidate run.json --qrels qrels.json [--metric ndcg@10] [--json]
rag-eval-lite benchmark [--json]
```

`eval` also accepts `--fail-under metric=value[,…]` (e.g. `ndcg@3=0.8,mrr=0.7`).

Exit codes: **0** ok · **1** gate missed / regression found · **2** usage/file error.

## Library

```js
import { evaluateRetrieval, buildIndex, search, chunkText, chunkStats, scoreGroundedness } from 'rag-eval-lite';

const index = buildIndex(docs);
const run = Object.fromEntries(queries.map(q => [q.id, search(index, q.text, { k: 10 })]));
const { mean } = evaluateRetrieval(run, qrels, { ks: [1, 3, 5, 10] });
```

`normalizeArabic`, `tokenize`, `evaluateGroundedness`, `compareRuns`,
`parseGate`, `checkGate` and `formatReport`
are also exported, with TypeScript declarations included.

## Honest limits

- Metrics are exact **given your qrels**; they say nothing about whether
  the qrels are complete or unbiased. Unjudged documents count as
  non-relevant, as in standard IR evaluation.
- BM25 here is a baseline, not a production search engine: in-memory,
  no stemming beyond the normalization folds above, no phrase queries.
- Groundedness is lexical token overlap, not entailment: no stemming, so
  «حرارة» does not match «حرارته», and meaning-reversing paraphrases pass.
  Tune `threshold` on your own labelled answers before gating on it.
- No semantic relevance, answer relevancy, synthetic data generation or tracing.
- Chunking is word/character based with sentence backoff — no semantic or
  structure-aware (headings/tables) splitting.


## Regression diff and CI gates

```bash
# Did the new chunking help? Exit 1 if any query regressed.
node src/cli.js diff --baseline old-run.json --candidate new-run.json --qrels qrels.json
# Fail CI when a metric drops under its floor.
node src/cli.js eval --run run.json --qrels qrels.json --fail-under ndcg@3=0.8,mrr=0.7
```

`compareRuns(baseline, candidate, qrels)` returns both evaluations, mean
deltas, and the regressed/improved queries on the chosen metric
(default nDCG at the largest k, tolerance 0.01).

## FAQ

**Is this a Ragas/DeepEval replacement?** No. Those bring LLM judges,
synthetic test generation and broad metric libraries. This is the
deterministic, zero-dependency layer underneath: exact ranking maths,
an Arabic BM25 baseline, run diffs and lexical groundedness that run
anywhere Node runs, with no key and no bill. See
[`docs/COMPARISON.md`](docs/COMPARISON.md).

**Does a high groundedness score mean the answer is true?** No. It means
the claims lexically overlap the cited sources and their numbers match.
A fluent paraphrase that reverses a source while reusing its words can
still pass — that needs a judge or a human.

**Why BM25?** Because it is the honest baseline. If an embedding
retriever cannot beat Arabic-aware BM25 on your own qrels, embeddings
are not your bottleneck yet.

**What do I need to bring?** A run (`{qid: [docId]}`) and qrels
(`{qid: [docId]}` or graded `{qid: {docId: grade}}`) from any retriever,
or just docs + queries to use the built-in baseline.


## Development

```bash
npm test
node src/cli.js benchmark
```

## License

MIT

## Related tools

Part of a small local-first toolkit for Arabic AI workflows:

- [arabic-prompt-check](https://github.com/9bzero/arabic-prompt-check) — lint Arabic prompts before they reach a model.
- [ai-output-validator](https://github.com/9bzero/ai-output-validator) — validate structured model output and flag leaks.
- [rag-eval-lite](https://github.com/9bzero/rag-eval-lite) — measure retrieval quality locally.
- [rtl-check](https://github.com/9bzero/rtl-check) — catch Arabic/BiDi and RTL CSS problems.
- [env-check](https://github.com/9bzero/env-check) — validate environment and LLM configuration safely.


