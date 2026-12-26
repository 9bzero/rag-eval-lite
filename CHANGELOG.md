# Changelog

## [0.2.0] - 2026-12-26

### Added
- `compareRuns()` + CLI `diff`: per-query regression/improvement diff
  between two runs, exit 1 on regression.
- CI gates: `eval --fail-under metric=value[,…]`, `parseGate`/`checkGate`.
- Published synthetic benchmark corpus (`benchmark/`, 24 docs/queries,
  Arabic + English) with `benchmark` CLI command and recorded metrics.
- README first-screen rewrite, FAQ, honest limits, `docs/COMPARISON.md`.


## 0.1.0

- Initial release: `evaluateRetrieval`, `chunkText`, `chunkStats`, Arabic-aware `buildIndex`/`search` (BM25) and a CI-friendly CLI.
- No embeddings API and no network: lexical baseline plus exact metric math, zero dependencies.

## [Unreleased]

### Added

- Community and package metadata: contribution and security guides, issue and pull-request templates, README badges, related-tool links, and npm-ready repository metadata.
- Citation/groundedness scoring: `scoreGroundedness(answer, sources)` splits a
  generated answer into claims and checks each against the sources it cites
  (`[doc-id]` markers), with Arabic-folded content-token overlap, a strict
  numbers-must-match rule, `citationCoverage`/`citationPrecision`,
  unsupported-claim and invalid-citation reporting, and a
  `requireCitations` mode. `evaluateGroundedness(cases)` batches it with
  means; CLI `ground --file answer.json` (single case or array) and
  `examples/answer.json` included. Lexical and deterministic — no judge
  model, no network.
