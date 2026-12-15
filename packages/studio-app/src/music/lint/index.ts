/**
 * Combined compile-time Sound Law & Vault Pull-Sheet linter (`lintScore`).
 */
import type { Score } from '@sakugra/contracts';
import { expandScorePatterns, type RawExpandedNote } from '../compile/expandPatterns.ts';
import { lintPullSheet, type MusicPullSheetReport, type PullSheetOptions } from './pullSheet.ts';
import { lintS0, type LintIssue } from './s0.ts';
import { lintS1 } from './s1.ts';
import { lintS2 } from './s2.ts';
import { lintS3 } from './s3.ts';

export * from './s0.ts';
export * from './s1.ts';
export * from './s2.ts';
export * from './s3.ts';
export * from './pullSheet.ts';

export interface LintScoreOptions {
  readonly pullSheet?: PullSheetOptions;
  readonly expandedNotes?: readonly (readonly RawExpandedNote[])[];
}

export interface ScoreLintReport {
  readonly ok: boolean;
  readonly issues: readonly LintIssue[];
  readonly byLaw: {
    readonly s0: readonly LintIssue[];
    readonly s1: readonly LintIssue[];
    readonly s2: readonly LintIssue[];
    readonly s3: readonly LintIssue[];
    readonly vault: readonly LintIssue[];
  };
  readonly pullSheet: MusicPullSheetReport;
}

/** Run S0, S1, S2, S3, and 80/20 pull-sheet checks on `score`. */
export function lintScore(score: Score, opts: LintScoreOptions = {}): ScoreLintReport {
  const expanded = opts.expandedNotes ?? expandScorePatterns(score);
  const s0 = lintS0(score);
  const s1 = lintS1(score, expanded);
  const s2 = lintS2(score);
  const s3 = lintS3(score, expanded);
  const pullSheet = lintPullSheet(score, opts.pullSheet);

  const issues: LintIssue[] = [...s0, ...s1, ...s2, ...s3, ...pullSheet.issues];
  const hasError = issues.some((i) => i.severity === 'error');
  return {
    ok: !hasError && pullSheet.ok,
    issues,
    byLaw: {
      s0,
      s1,
      s2,
      s3,
      vault: pullSheet.issues,
    },
    pullSheet,
  };
}
