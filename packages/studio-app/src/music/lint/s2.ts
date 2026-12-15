/**
 * Law S2 lint: Mandatory 4-Stage Hero Impact Chain.
 *
 * Checks every `impact` cue for:
 *  - preceding `vacuum` cue ending at `impact.atSample` with duration 60..200 ms (3..12 frames at 60 fps)
 *  - preceding `riser` cue ending at `vacuumStart` with positive duration
 *  - non-empty `communicates` justification (not a literal action-only placeholder)
 *  - `bloomSamples > 0`
 */
import { SAMPLES_PER_FRAME, type MusicCue, type Score } from '@sakugra/contracts';
import type { LintIssue } from './s0.ts';

export const MIN_VACUUM_FRAMES = 3;
export const MAX_VACUUM_FRAMES = 12;
export const MIN_VACUUM_SAMPLES = MIN_VACUUM_FRAMES * SAMPLES_PER_FRAME; // 2400
export const MAX_VACUUM_SAMPLES = MAX_VACUUM_FRAMES * SAMPLES_PER_FRAME; // 9600

/** Validate S2 riser -> vacuum -> 4-layer impact -> bloom chain invariants. */
export function lintS2(score: Score): LintIssue[] {
  const issues: LintIssue[] = [];
  const cues = score.song.cues;

  const risers: Extract<MusicCue, { readonly kind: 'riser' }>[] = [];
  const vacuums: Extract<MusicCue, { readonly kind: 'vacuum' }>[] = [];
  const impacts: Extract<MusicCue, { readonly kind: 'impact' }>[] = [];

  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (c.kind === 'riser') risers.push(c);
    else if (c.kind === 'vacuum') vacuums.push(c);
    else impacts.push(c);
  }

  for (let i = 0; i < vacuums.length; i++) {
    const v = vacuums[i];
    const samples = v.frames * SAMPLES_PER_FRAME;
    if (v.frames < MIN_VACUUM_FRAMES || v.frames > MAX_VACUUM_FRAMES || samples < MIN_VACUUM_SAMPLES || samples > MAX_VACUUM_SAMPLES) {
      issues.push({
        code: 'S2_VACUUM_DURATION',
        law: 'S2',
        severity: 'error',
        message: `S2 violation: vacuum ending at ${v.endSample} has ${v.frames} frames (${samples} samples); must be ${MIN_VACUUM_FRAMES}..${MAX_VACUUM_FRAMES} frames (60..200 ms).`,
        target: `vacuum@${v.endSample}`,
      });
    }
  }

  for (let i = 0; i < impacts.length; i++) {
    const imp = impacts[i];
    const vac = vacuums.find((v) => v.endSample === imp.atSample);
    if (!vac) {
      issues.push({
        code: 'S2_MISSING_VACUUM',
        law: 'S2',
        severity: 'error',
        message: `S2 violation: impact at sample ${imp.atSample} lacks a preceding vacuum ending at ${imp.atSample}.`,
        target: `impact@${imp.atSample}`,
      });
    } else {
      const vacuumStart = vac.endSample - vac.frames * SAMPLES_PER_FRAME;
      const ris = risers.find((r) => r.endSample === vacuumStart && r.samples > 0);
      if (!ris) {
        issues.push({
          code: 'S2_MISSING_RISER',
          law: 'S2',
          severity: 'error',
          message: `S2 violation: impact at sample ${imp.atSample} lacks a riser ending at vacuum start (${vacuumStart}).`,
          target: `impact@${imp.atSample}`,
        });
      }
    }

    if (imp.communicates.trim().length === 0 || imp.communicates.trim().toLowerCase() === 'object moved') {
      issues.push({
        code: 'S2_MISSING_COMMUNICATES',
        law: 'S2',
        severity: 'error',
        message: `S2 violation: impact at sample ${imp.atSample} requires a meaningful "communicates" statement.`,
        target: `impact@${imp.atSample}`,
      });
    }

    if (imp.bloomSamples <= 0) {
      issues.push({
        code: 'S2_MISSING_BLOOM',
        law: 'S2',
        severity: 'error',
        message: `S2 violation: impact at sample ${imp.atSample} requires bloomSamples > 0.`,
        target: `impact@${imp.atSample}`,
      });
    }
  }

  return issues;
}
