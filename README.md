# rag-eval-lite

[![CI](https://github.com/9bzero/rag-eval-lite/actions/workflows/ci.yml/badge.svg)](https://github.com/9bzero/rag-eval-lite/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/9bzero/rag-eval-lite)](https://github.com/9bzero/rag-eval-lite/releases) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![Node >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)


Evaluate RAG retrieval **locally**: exact ranking metrics, chunk-overlap
statistics, and an Arabic-aware BM25 baseline — so you can measure a
pipeline end-to-end (and know the lexical baseline your embeddings must
beat) before paying for an embeddings API.

Zero dependencies, Node ≥ 18, **no API key and no network**. Bring your own
run/qrels from any retriever, or use the built-in BM25 over your docs.

```bash
node src/cli.js eval --run examples/run.json --qrels examples/qrels.json
node src/cli.js eval --docs examples/docs.json --queries examples/queries.json \
                     --qrels examples/qrels.json --ks 1,3   # BM25 baseline
```

```text
3 queries evaluated, 0 skipped (no relevant docs).
mrr: 0.8333
map: 0.8333
precision@1: 0.6667
recall@1: 0.5
f1@1: 0.5556
hitRate@1: 0.6667
ndcg@1: 0.6667
precision@3: 0.4444
recall@3: 1
…
ndcg@3: 0.877
```

(These numbers are from the files in [`examples/`](examples/) and are
asserted, hand-computed, in the test suite.)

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
```

Exit codes: **0** ok · **2** usage/file error.

## Library

```js
import { evaluateRetrieval, buildIndex, search, chunkText, chunkStats } from 'rag-eval-lite';

const index = buildIndex(docs);
const run = Object.fromEntries(queries.map(q => [q.id, search(index, q.text, { k: 10 })]));
const { mean } = evaluateRetrieval(run, qrels, { ks: [1, 3, 5, 10] });
```

`normalizeArabic`, `tokenize` and `formatReport` are also exported, with
TypeScript declarations included.

## Honest limits

- Metrics are exact **given your qrels**; they say nothing about whether
  the qrels are complete or unbiased. Unjudged documents count as
  non-relevant, as in standard IR evaluation.
- BM25 here is a baseline, not a production search engine: in-memory,
  no stemming beyond the normalization folds above, no phrase queries.
- Chunking is word/character based with sentence backoff — no semantic or
  structure-aware (headings/tables) splitting.

## Development

```bash
node --test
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


## Try it in your browser

Open the [live playground](https://9bzero.github.io/rag-eval-lite/) — the same library code runs locally in your browser, with no API key and no data sent anywhere.
