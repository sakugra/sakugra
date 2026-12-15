/**
 * Law S0 lint: Feeling-First Sound Brief.
 *
 * Checks:
 *  - `brief.arc` is non-empty and <= 7 words
 *  - `brief.heroes` has 1..3 non-empty hero asset identifiers
 *  - `brief.climaxTick` maps to a sample within 60%..85% of total duration
 */
import { SAMPLES_PER_FRAME, tickToSampleFromMap, type Score } from '@sakugra/contracts';

export interface LintIssue {
  readonly code: string;
  readonly law: 'S0' | 'S1' | 'S2' | 'S3' | 'VAULT';
  readonly severity: 'error' | 'warn';
  readonly message: string;
  readonly target?: string;
}

const SEPARATOR_TOKENS = new Set(['->', '=>', '→', '|', '/', '-', '—', '–', '+']);

/** Count lexical words in an arc brief, ignoring standalone arrow/divider tokens. */
export function countArcWords(arc: string): number {
  const tokens = arc.trim().split(/\s+/).filter((t) => t.length > 0 && !SEPARATOR_TOKENS.has(t));
  return tokens.length;
}

/** Validate S0 brief rules on `score`. */
export function lintS0(score: Score): LintIssue[] {
  const issues: LintIssue[] = [];
  const arc = score.brief.arc.trim();
  const wordCount = countArcWords(arc);

  if (arc.length === 0 || wordCount === 0) {
    issues.push({
      code: 'S0_ARC_EMPTY',
      law: 'S0',
      severity: 'error',
      message: 'S0 violation: brief.arc must be non-empty.',
      target: 'brief.arc',
    });
  } else if (wordCount > 7) {
    issues.push({
      code: 'S0_ARC_TOO_LONG',
      law: 'S0',
      severity: 'error',
      message: `S0 violation: brief.arc has ${wordCount} words (maximum 7).`,
      target: 'brief.arc',
    });
  }

  const validHeroes = score.brief.heroes.filter((h) => typeof h === 'string' && h.trim().length > 0);
  if (validHeroes.length < 1 || validHeroes.length > 3) {
    issues.push({
      code: 'S0_HERO_COUNT',
      law: 'S0',
      severity: 'error',
      message: `S0 violation: brief.heroes must name 1..3 hero sounds (got ${validHeroes.length}).`,
      target: 'brief.heroes',
    });
  }

  const totalSamples = score.clock.totalFrames * SAMPLES_PER_FRAME;
  if (totalSamples > 0 && score.tempo.length > 0) {
    const climaxSample = tickToSampleFromMap(score.tempo, score.brief.climaxTick);
    const minClimax = Math.floor(totalSamples * 0.6);
    const maxClimax = Math.ceil(totalSamples * 0.85);
    if (climaxSample < minClimax || climaxSample > maxClimax) {
      const pct = Math.round((climaxSample / totalSamples) * 1000) / 10;
      issues.push({
        code: 'S0_CLIMAX_WINDOW',
        law: 'S0',
        severity: 'error',
        message: `S0 violation: climax lands at ${pct}% (${climaxSample}/${totalSamples} samples), outside 60%..85%.`,
        target: 'brief.climaxTick',
      });
    }
  }

  return issues;
}
