/**
 * Law S3 lint: Sweeping Musicality & Dynamic Structure.
 *
 * Checks:
 *  - No static sustained note > 400 ms (19,200 samples) on an unmodulated bed/drone track
 *  - Valid ascending tempo and meter maps starting at tick 0
 *  - Contiguous non-overlapping section bar coverage aligned to `totalFrames * 800`
 */
import { SAMPLES_PER_FRAME, tickToSampleFromMap, type AutomationLane, type Score, type Track } from '@sakugra/contracts';
import { barToTick, expandScorePatterns, type RawExpandedNote } from '../compile/expandPatterns.ts';
import type { LintIssue } from './s0.ts';

const MAX_STATIC_BED_SAMPLES = 19_200; // 400 ms at 48 kHz

function hasDynamicModulation(lane: AutomationLane): boolean {
  if (lane.points.length < 2) return false;
  let minVal = lane.points[0][1];
  let maxVal = lane.points[0][1];
  for (let i = 1; i < lane.points.length; i++) {
    const v = lane.points[i][1];
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
  }
  return maxVal > minVal;
}

function isBedOrDroneTrack(track: Track): boolean {
  return track.role === 'bed' || track.mixRole === 'pad' || track.mixRole === 'room';
}

/** Validate S3 modulation and structural tempo/meter/section invariants on `score`. */
export function lintS3(score: Score, preExpanded?: readonly (readonly RawExpandedNote[])[]): LintIssue[] {
  const issues: LintIssue[] = [];

  // 1. Tempo map validation
  if (score.tempo.length === 0) {
    issues.push({
      code: 'S3_EMPTY_TEMPO',
      law: 'S3',
      severity: 'error',
      message: 'S3 violation: tempo map must not be empty.',
      target: 'tempo',
    });
  } else {
    if (score.tempo[0].tick !== 0 || score.tempo[0].sample !== 0) {
      issues.push({
        code: 'S3_TEMPO_ORIGIN',
        law: 'S3',
        severity: 'error',
        message: 'S3 violation: tempo[0] must start at tick 0, sample 0.',
        target: 'tempo[0]',
      });
    }
    for (let i = 0; i < score.tempo.length; i++) {
      const seg = score.tempo[i];
      if (seg.spq[0] <= 0 || seg.spq[1] <= 0) {
        issues.push({
          code: 'S3_TEMPO_INVALID_SPQ',
          law: 'S3',
          severity: 'error',
          message: `S3 violation: tempo[${i}].spq must have positive integers.`,
          target: `tempo[${i}]`,
        });
      }
      if (i > 0 && (seg.tick <= score.tempo[i - 1].tick || seg.sample <= score.tempo[i - 1].sample)) {
        issues.push({
          code: 'S3_TEMPO_ORDER',
          law: 'S3',
          severity: 'error',
          message: `S3 violation: tempo[${i}] must strictly advance in tick and sample.`,
          target: `tempo[${i}]`,
        });
      }
    }
  }

  // 2. Meter map validation
  if (score.meter.length === 0) {
    issues.push({
      code: 'S3_EMPTY_METER',
      law: 'S3',
      severity: 'error',
      message: 'S3 violation: meter map must not be empty.',
      target: 'meter',
    });
  } else {
    if (score.meter[0].tick !== 0) {
      issues.push({
        code: 'S3_METER_ORIGIN',
        law: 'S3',
        severity: 'error',
        message: 'S3 violation: meter[0] must start at tick 0.',
        target: 'meter[0]',
      });
    }
    for (let i = 0; i < score.meter.length; i++) {
      const m = score.meter[i];
      if (m.num <= 0 || m.den <= 0) {
        issues.push({
          code: 'S3_METER_INVALID',
          law: 'S3',
          severity: 'error',
          message: `S3 violation: meter[${i}] must have positive num and den.`,
          target: `meter[${i}]`,
        });
      }
      if (i > 0 && m.tick <= score.meter[i - 1].tick) {
        issues.push({
          code: 'S3_METER_ORDER',
          law: 'S3',
          severity: 'error',
          message: `S3 violation: meter[${i}] must strictly advance in tick.`,
          target: `meter[${i}]`,
        });
      }
    }
  }

  // 3. Section coverage validation
  const sections = score.song.sections;
  if (sections.length === 0) {
    issues.push({
      code: 'S3_EMPTY_SECTIONS',
      law: 'S3',
      severity: 'error',
      message: 'S3 violation: song.sections must not be empty.',
      target: 'song.sections',
    });
  } else {
    if (sections[0].startBar !== 0) {
      issues.push({
        code: 'S3_SECTIONS_START',
        law: 'S3',
        severity: 'error',
        message: `S3 violation: first section "${sections[0].id}" must start at bar 0.`,
        target: sections[0].id,
      });
    }
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      if (sec.bars <= 0) {
        issues.push({
          code: 'S3_SECTION_BARS',
          law: 'S3',
          severity: 'error',
          message: `S3 violation: section "${sec.id}" must span at least 1 bar.`,
          target: sec.id,
        });
      }
      if (i > 0) {
        const expectedBar = sections[i - 1].startBar + sections[i - 1].bars;
        if (sec.startBar !== expectedBar) {
          issues.push({
            code: 'S3_SECTION_CONTIGUITY',
            law: 'S3',
            severity: 'error',
            message: `S3 violation: section "${sec.id}" starts at bar ${sec.startBar}, expected ${expectedBar}.`,
            target: sec.id,
          });
        }
      }
    }

    if (score.tempo.length > 0 && score.meter.length > 0) {
      const lastSec = sections[sections.length - 1];
      const endTick = barToTick(score.meter, lastSec.startBar + lastSec.bars);
      const endSample = tickToSampleFromMap(score.tempo, endTick);
      const totalSamples = score.clock.totalFrames * SAMPLES_PER_FRAME;
      if (endSample !== totalSamples) {
        issues.push({
          code: 'S3_SECTION_TOTAL_LENGTH',
          law: 'S3',
          severity: 'error',
          message: `S3 violation: sections end at sample ${endSample}, expected totalSamples ${totalSamples}.`,
          target: 'song.sections',
        });
      }
    }
  }

  // 4. Static sustained bed/drone check (> 400 ms without dynamic automation lane)
  if (score.tempo.length > 0 && score.meter.length > 0) {
    const expanded = preExpanded ?? expandScorePatterns(score);
    for (let t = 0; t < score.song.tracks.length; t++) {
      const track = score.song.tracks[t];
      if (!isBedOrDroneTrack(track)) continue;

      const hasMod = score.song.automation.some(
        (lane) => (lane.target === track.id || lane.target === track.mixRole) && hasDynamicModulation(lane),
      );
      if (hasMod) continue;

      const notes = expanded[t] ?? [];
      const staticLong = notes.find((n) => n.endSample - n.startSample > MAX_STATIC_BED_SAMPLES);
      if (staticLong) {
        issues.push({
          code: 'S3_STATIC_BED_NOTE',
          law: 'S3',
          severity: 'error',
          message: `S3 violation: bed/drone track "${track.id}" has sustained note (${staticLong.endSample - staticLong.startSample} samples > 400 ms) without dynamic automation.`,
          target: track.id,
        });
      }
    }
  }

  return issues;
}
