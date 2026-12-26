# Benchmark

Published synthetic corpus (`cases.json`): 24 documents (12 Arabic,
12 English), one judged query per document with graded qrels (target
grade 2; six queries also mark a related document grade 1), and 6
labeled groundedness cases.

Run it:

```bash
node src/cli.js benchmark          # or: node benchmark/run.mjs
node src/cli.js benchmark --json
```

Current snapshot: BM25 MRR 1.000, nDCG@3 0.9566, recall@3 0.875,
groundedness labels exact 6/6.

Recall is capped below 1 on purpose: the grade-1 relatives share no
terms with their queries, which is exactly the lexical ceiling a BM25
baseline should show. This corpus is regression evidence for the metric
maths and the Arabic folding — not a claim about real-world corpora.
Cases that break it (a query the baseline ranks wrong, a groundedness
label it misses) are the most useful contributions; add them to
`cases.json` with the expected result.
