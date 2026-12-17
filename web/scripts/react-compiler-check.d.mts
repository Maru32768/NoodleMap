export interface PrunedScopeEntry {
  file: string;
  fnName: string;
  fnLine: number;
  pass: string;
  startLine: number;
  endLine: number;
  firstLine: string;
  key: string;
}

export interface SkippedEntry {
  file: string;
  line: number;
  reason: string;
  firstLine: string;
  key: string;
}

export interface FileAnalysis {
  file: string;
  compiled: number;
  skipped: SkippedEntry[];
  prunedScopes: PrunedScopeEntry[];
  unexplainedPruned: string[];
}

export interface CountAllowlistDiff<T extends { key: string }> {
  unexpected: T[];
  stale: { key: string; allowed: number; actual: number }[];
  matchedCount: number;
}

export const HARMFUL_PRUNE_PASSES: Set<string>;
export function analyzeFile(file: string, src: string): FileAnalysis;
export function diffCountAllowlist<T extends { key: string }>(
  entries: T[],
  allowlist: ReadonlyMap<string, number>,
): CountAllowlistDiff<T>;
