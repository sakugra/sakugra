/**
 * Deterministic Tap-Tempo Extractor (`music/takes/tapTempo.ts`).
 *
 * Extracts a stable, frame-locked tempo proposal from human tap timestamps:
 *  - Requires >= 4 taps (emits advisory warning when < 8; 8+ ideal)
 *  - Computes inter-tap intervals and median interval
 *  - Drops outlier intervals deviating > 15% from median
 *  - Runs deterministic ordinary least-squares (OLS) fit on cumulative surviving timestamps
 *  - Folds BPM by powers of 2 into `[minBpm, maxBpm]`
 *  - Offers nearest frame-locked tempo (`180, 150, 144, 120, 100, 90, 80, 75, 60` or `picksBpm`)
 *  - Computes canonical `ScoreTakeRef` (`kind: 'tap'`, `sha256` over input taps)
 */
import {
  canonicalJson,
  sha256Hex,
  utf8,
  type ScoreTakeRef,
} from '@sakugra/contracts';
import { FRAME_LOCKED_TEMPOS, bpmToSpq } from '../syncSolve.ts';

export const MIN_TAP_COUNT = 4 as const;
export const IDEAL_TAP_COUNT = 8 as const;
export const OUTLIER_DEVIATION_LIMIT = 0.15 as const;

export interface ExtractTapTempoOptions {
  readonly minBpm?: number;
  readonly maxBpm?: number;
  readonly picksBpm?: readonly number[];
}

export interface TapTempoResult {
  readonly rawBpmMilli: number;
  readonly foldedBpmMilli: number;
  readonly suggestedBpm: number;
  readonly suggestedSpq: readonly [num: number, den: number];
  readonly keptIntervals: readonly number[];
  readonly droppedOutliers: readonly number[];
  readonly warnings: readonly string[];
  readonly tapCount: number;
  readonly takeRef: ScoreTakeRef;
}

function computeMedian(sortedAsc: readonly number[]): number {
  const n = sortedAsc.length;
  if (n === 0) return 0;
  const mid = (n - 1) >> 1;
  if ((n & 1) === 1) {
    return sortedAsc[mid];
  }
  return (sortedAsc[mid] + sortedAsc[mid + 1]) * 0.5;
}

function foldBpmMilliIntoRange(rawBpmMilli: number, minBpm: number, maxBpm: number): number {
  const minMilli = Math.round(minBpm * 1000);
  const maxMilli = Math.round(maxBpm * 1000);
  let bpm = rawBpmMilli;

  for (let i = 0; i < 16 && bpm < minMilli; i++) {
    const doubled = bpm * 2;
    if (doubled > maxMilli && Math.abs(doubled - maxMilli) > Math.abs(minMilli - bpm)) {
      break;
    }
    bpm = doubled;
  }

  for (let i = 0; i < 16 && bpm > maxMilli; i++) {
    const halved = Math.round(bpm * 0.5);
    if (halved < minMilli && Math.abs(minMilli - halved) > Math.abs(bpm - maxMilli)) {
      break;
    }
    bpm = halved;
  }

  if (bpm < minMilli) return minMilli;
  if (bpm > maxMilli) return maxMilli;
  return bpm;
}

function spqForBpm(bpm: number): readonly [num: number, den: number] {
  const rounded = Math.round(bpm);
  for (let i = 0; i < FRAME_LOCKED_TEMPOS.length; i++) {
    if (FRAME_LOCKED_TEMPOS[i].bpm === rounded) {
      return FRAME_LOCKED_TEMPOS[i].spq;
    }
  }
  return bpmToSpq(rounded);
}

/**
 * Deterministically extract BPM, rational `spq`, kept/dropped intervals, and provenance
 * `ScoreTakeRef` from monotonically increasing tap timestamps in milliseconds.
 */
export function extractTapTempo(
  tapTimesMs: readonly number[],
  opts: ExtractTapTempoOptions = {},
): TapTempoResult {
  if (tapTimesMs.length < MIN_TAP_COUNT) {
    throw new Error(`extractTapTempo: requires at least ${MIN_TAP_COUNT} taps (got ${tapTimesMs.length})`);
  }

  const minBpm = opts.minBpm ?? 55;
  const maxBpm = opts.maxBpm ?? 180;
  if (!(minBpm > 0 && maxBpm >= minBpm)) {
    throw new Error(`extractTapTempo: invalid BPM bounds [${minBpm}, ${maxBpm}]`);
  }

  const intervals: number[] = [];
  for (let i = 0; i < tapTimesMs.length; i++) {
    const t = tapTimesMs[i];
    if (!Number.isFinite(t)) {
      throw new Error(`extractTapTempo: tapTimesMs[${i}] is not finite`);
    }
    if (i > 0) {
      const dt = t - tapTimesMs[i - 1];
      if (dt <= 0) {
        throw new Error(`extractTapTempo: tapTimesMs must be strictly increasing (index ${i})`);
      }
      intervals.push(dt);
    }
  }

  const warnings: string[] = [];
  if (tapTimesMs.length < IDEAL_TAP_COUNT) {
    warnings.push(
      `Tap count ${tapTimesMs.length} is below ideal ${IDEAL_TAP_COUNT}+ taps; pulse estimate may be wider.`,
    );
  }

  const sortedIntervals = [...intervals].sort((a, b) => a - b);
  const medianIntervalMs = computeMedian(sortedIntervals);

  const keptIntervals: number[] = [];
  const droppedOutliers: number[] = [];
  for (let i = 0; i < intervals.length; i++) {
    const dt = intervals[i];
    const relDev = Math.abs(dt - medianIntervalMs) / medianIntervalMs;
    if (relDev > OUTLIER_DEVIATION_LIMIT) {
      droppedOutliers.push(dt);
    } else {
      keptIntervals.push(dt);
    }
  }

  const fitIntervals = keptIntervals.length > 0 ? keptIntervals : intervals;
  const nPoints = fitIntervals.length + 1;
  const cumMs = new Float64Array(nPoints);
  cumMs[0] = 0;
  for (let i = 0; i < fitIntervals.length; i++) {
    cumMs[i + 1] = cumMs[i] + fitIntervals[i];
  }

  // Ordinary least squares slope on (beatIndex, cumulativeMs) cancels interior jitter.
  const meanX = (nPoints - 1) * 0.5;
  let sumY = 0;
  for (let i = 0; i < nPoints; i++) {
    sumY += cumMs[i];
  }
  const meanY = sumY / nPoints;

  let num = 0;
  let den = 0;
  for (let i = 0; i < nPoints; i++) {
    const dx = i - meanX;
    num += dx * (cumMs[i] - meanY);
    den += dx * dx;
  }

  const beatMs = den > 0 ? num / den : medianIntervalMs;
  if (!(beatMs > 0 && Number.isFinite(beatMs))) {
    throw new Error('extractTapTempo: derived non-positive beat interval');
  }

  const rawBpmMilli = Math.round(60_000_000 / beatMs);
  const foldedBpmMilli = foldBpmMilliIntoRange(rawBpmMilli, minBpm, maxBpm);

  const defaultCandidates = FRAME_LOCKED_TEMPOS.map((t) => t.bpm).filter(
    (b) => b >= minBpm && b <= maxBpm,
  );
  const rawPicks = opts.picksBpm && opts.picksBpm.length > 0
    ? opts.picksBpm
    : defaultCandidates.length > 0
      ? defaultCandidates
      : FRAME_LOCKED_TEMPOS.map((t) => t.bpm);

  let suggestedBpm = Math.round(rawPicks[0]);
  let bestDist = Infinity;
  for (let i = 0; i < rawPicks.length; i++) {
    const cand = Math.round(rawPicks[i]);
    const dist = Math.abs(cand * 1000 - foldedBpmMilli);
    if (dist < bestDist) {
      bestDist = dist;
      suggestedBpm = cand;
    }
  }

  const suggestedSpq = spqForBpm(suggestedBpm);
  const sha256 = sha256Hex(utf8(canonicalJson({ kind: 'tap', tapTimesMs })));

  return {
    rawBpmMilli,
    foldedBpmMilli,
    suggestedBpm,
    suggestedSpq,
    keptIntervals,
    droppedOutliers,
    warnings,
    tapCount: tapTimesMs.length,
    takeRef: { kind: 'tap', sha256 },
  };
}
