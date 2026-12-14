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
