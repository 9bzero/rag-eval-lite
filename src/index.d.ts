export declare function normalizeArabic(text: string, options?: { foldYa?: boolean; foldTaMarbuta?: boolean }): string;
export declare function tokenize(text: string, options?: { foldYa?: boolean; foldTaMarbuta?: boolean }): string[];
export interface Doc { id: string; text: string; }
export interface Index { size: number; avgLength: number; [key: string]: unknown; }
export declare function buildIndex(docs: Doc[] | Record<string, string>, options?: { k1?: number; b?: number; foldYa?: boolean; foldTaMarbuta?: boolean }): Index;
export declare function search(index: Index, query: string, options?: { k?: number }): { id: string; score: number }[];
export interface Chunk { index: number; text: string; start: number; end: number; }
export declare function chunkText(text: string, options?: { size?: number; overlap?: number; unit?: 'words' | 'chars' }): Chunk[];
export declare function chunkStats(chunks: Chunk[], sourceLength?: number): {
  chunks: number; avgLength: number; minLength: number; maxLength: number;
  overlapRatio: number; coverage: number; duplicates: number; empty: number;
};
export type Run = Record<string, (string | { id: string; score?: number })[]>;
export type Qrels = Record<string, string[] | Record<string, number>>;
export interface EvalResult {
  ks: number[]; queries: number; evaluated: number; skipped: number;
  missingFromRun: string[]; duplicates: Record<string, number>;
  mean: Record<string, number | null>;
  perQuery: Record<string, Record<string, number | boolean>>;
}
export declare function evaluateRetrieval(run: Run, qrels: Qrels, options?: { ks?: number[] }): EvalResult;
export declare function formatReport(result: EvalResult): string;
export interface GroundednessOptions {
  /** Minimum fraction of a claim's content tokens that must appear in one source. Default 0.5. */
  threshold?: number;
  /** Uncited claims never count as supported. Default false. */
  requireCitations?: boolean;
  foldYa?: boolean;
  foldTaMarbuta?: boolean;
}
export interface ClaimScore {
  index: number;
  text: string;
  citations: string[];
  validCitations: string[];
  support: number;
  bestSourceId: string | null;
  missingNumbers: string[];
  supported: boolean;
}
export interface GroundednessResult {
  claims: number;
  supportedClaims: number;
  /** Fraction of supported claims; null when the answer has no claims. */
  groundedness: number | null;
  meanSupport: number | null;
  /** Fraction of claims citing a real source. */
  citationCoverage: number | null;
  /** Fraction of citations pointing at a real source; null when none. */
  citationPrecision: number | null;
  threshold: number;
  unsupported: ClaimScore[];
  invalidCitations: string[];
  perClaim: ClaimScore[];
}
export declare function scoreGroundedness(
  answer: string,
  sources: Doc[] | Record<string, string>,
  options?: GroundednessOptions,
): GroundednessResult;
export declare function evaluateGroundedness(
  cases: { id?: string; answer: string; sources: Doc[] | Record<string, string> }[],
  options?: GroundednessOptions,
): {
  cases: number;
  mean: Record<'groundedness' | 'meanSupport' | 'citationCoverage' | 'citationPrecision', number | null>;
  perCase: Record<string, GroundednessResult>;
};
export interface CompareResult {
  metric: string; tolerance: number;
  baseline: EvalResult; candidate: EvalResult;
  delta: Record<string, number | null>;
  regressions: { qid: string; metric: string; baseline: number; candidate: number; delta: number }[];
  improvements: { qid: string; metric: string; baseline: number; candidate: number; delta: number }[];
  regressedQueries: number; improvedQueries: number;
  verdict: 'pass' | 'regression';
}
export declare function compareRuns(baselineRun: Run, candidateRun: Run, qrels: Qrels, options?: { ks?: number[]; metric?: string; tolerance?: number }): CompareResult;
export declare function parseGate(spec: string): { metric: string; min: number }[];
export declare function checkGate(mean: Record<string, number | null>, gate: { metric: string; min: number }[]): { metric: string; min: number; actual: number | null; pass: boolean }[];
