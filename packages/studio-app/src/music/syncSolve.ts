/**
 * Rational Picture-Lock Sync Solver (`syncSolve.ts`).
 *
 * Solves exact rational samples-per-quarter `spq = [num, den]` and integer `dropBar`
 * so picture anchors (hitstops, cuts, keyposes, settles) lock cleanly to musical beats
 * and downbeats without floating-point drift.
 *
 * Pure integer arithmetic only: zero engine transcendentals, zero randomness.
 */
import {
  PPQ,
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  frameToSample,
  sampleToFrame,
  spqToBpmMilli,
  tickToSample,
  type Frame,
  type PictureAnchor,
  type Sample,
  type SonicCartridgeTempoRange,
  type TempoSeg,
  type Tick,
} from '@sakugra/contracts';

/** Canonical frame-locked tempos at 48 kHz / 60 fps (`spq` is an exact multiple of 800 samples). */
export const FRAME_LOCKED_TEMPOS: readonly {
  readonly bpm: number;
  readonly spq: readonly [num: number, den: number];
}[] = [
  { bpm: 180, spq: [16000, 1] },
  { bpm: 150, spq: [19200, 1] },
  { bpm: 144, spq: [20000, 1] },
  { bpm: 120, spq: [24000, 1] },
  { bpm: 100, spq: [28800, 1] },
  { bpm: 90, spq: [32000, 1] },
  { bpm: 80, spq: [36000, 1] },
  { bpm: 75, spq: [38400, 1] },
  { bpm: 60, spq: [48000, 1] },
];

export interface SyncAnchorError {
  readonly frame: Frame;
  readonly kind: PictureAnchor['kind'];
  readonly want: PictureAnchor['want'];
  readonly errorFrames: number;
}

export interface SyncSolveInput {
  readonly totalFrames: number;
  readonly anchors: readonly PictureAnchor[];
  readonly tempoRange: SonicCartridgeTempoRange;
  readonly preferredBpm?: number;
  readonly meterNum?: number;
  readonly meterDen?: number;
}

export interface SyncSolveResult {
  readonly spq: readonly [num: number, den: number];
  readonly bpmMilli: number;
  readonly totalBars: number;
  readonly dropBar: number;
  readonly dropTick: Tick;
  readonly dropSample: Sample;
  readonly dropFrame: Frame;
  readonly anchorErrors: readonly SyncAnchorError[];
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0 ? 1 : x;
}

/** Reduce a positive rational pair `[num, den]` to lowest integer terms. */
export function reduceSpq(num: number, den: number): readonly [num: number, den: number] {
  const n = Math.trunc(num);
  const d = Math.trunc(den);
  if (n <= 0 || d <= 0) {
    throw new Error(`reduceSpq: expected positive integers, got [${num}, ${den}]`);
  }
  const g = gcdInt(n, d);
  return [n / g, d / g];
}

/** Convert an integer BPM to exact rational `spq = [num, den]` at 48 kHz. */
export function bpmToSpq(bpm: number): readonly [num: number, den: number] {
  const b = Math.round(bpm);
  if (b <= 0) {
    throw new Error(`bpmToSpq: bpm must be positive, got ${bpm}`);
  }
  return reduceSpq(SAMPLE_RATE * 60, b);
}

function spqKey(spq: readonly [number, number]): string {
  return `${spq[0]}/${spq[1]}`;
}

function computeBarTicks(meterNum: number, meterDen: number): Tick {
  const ticks = Math.floor((meterNum * PPQ * 4) / meterDen);
  if (ticks <= 0) {
    throw new Error(`solvePictureSync: invalid meter ${meterNum}/${meterDen}`);
  }
  return ticks;
}

function computeBeatTicks(meterDen: number): Tick {
  const ticks = Math.floor((PPQ * 4) / meterDen);
  if (ticks <= 0) {
    throw new Error(`solvePictureSync: invalid meterDen ${meterDen}`);
  }
  return ticks;
}

function computeTotalBars(seg: TempoSeg, totalSamples: Sample, barTicks: Tick): number {
  let bars = 1;
  while (tickToSample(seg, bars * barTicks) < totalSamples) {
    bars += 1;
    if (bars > 4096) {
      throw new Error('solvePictureSync: totalBars exceeded safety limit 4096');
    }
  }
  return bars;
}

/** True iff `dropSample / totalSamples` sits strictly inside the S0/L1 `[60%, 85%]` climax window. */
function isWithinClimaxWindow(dropSample: Sample, totalSamples: Sample): boolean {
  return dropSample * 100 >= totalSamples * 60 && dropSample * 100 <= totalSamples * 85;
}

function nearestBarError(seg: TempoSeg, totalBars: number, barTicks: Tick, targetFrame: Frame): number {
  let bestErr = Number.MAX_SAFE_INTEGER;
  for (let b = 0; b <= totalBars; b++) {
    const f = sampleToFrame(tickToSample(seg, b * barTicks));
    const err = f - targetFrame;
    if (Math.abs(err) < Math.abs(bestErr)) {
      bestErr = err;
    }
  }
  return bestErr;
}

function nearestBeatError(seg: TempoSeg, totalBeats: number, beatTicks: Tick, targetFrame: Frame): number {
  let bestErr = Number.MAX_SAFE_INTEGER;
  for (let k = 0; k <= totalBeats; k++) {
    const f = sampleToFrame(tickToSample(seg, k * beatTicks));
    const err = f - targetFrame;
    if (Math.abs(err) < Math.abs(bestErr)) {
      bestErr = err;
    }
  }
  return bestErr;
}

function buildSpqCandidates(
  input: SyncSolveInput,
  barTicks: Tick,
): readonly (readonly [number, number])[] {
  const seen = new Set<string>();
  const out: (readonly [number, number])[] = [];
  const pushUnique = (spq: readonly [number, number]): void => {
    const reduced = reduceSpq(spq[0], spq[1]);
    const k = spqKey(reduced);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(reduced);
    }
  };

  const { minBpm, maxBpm, picksBpm } = input.tempoRange;
  const pickSet = new Set<number>(picksBpm);

  // Tier 0: explicit preferredBpm if provided.
  if (input.preferredBpm !== undefined && input.preferredBpm > 0) {
    const exactLocked = FRAME_LOCKED_TEMPOS.find((t) => t.bpm === Math.round(input.preferredBpm!));
    if (exactLocked) {
      pushUnique(exactLocked.spq);
    } else {
      pushUnique(bpmToSpq(input.preferredBpm));
    }
  }

  // Tier 1: frame-locked tempos matching the cartridge's picksBpm (descending canonical order).
  for (const entry of FRAME_LOCKED_TEMPOS) {
    if (entry.bpm >= minBpm && entry.bpm <= maxBpm && pickSet.has(entry.bpm)) {
      pushUnique(entry.spq);
    }
  }

  // Tier 2: remaining frame-locked tempos within [minBpm, maxBpm].
  for (const entry of FRAME_LOCKED_TEMPOS) {
    if (entry.bpm >= minBpm && entry.bpm <= maxBpm) {
      pushUnique(entry.spq);
    }
  }

  // Tier 3: non-frame-locked cartridge picks within [minBpm, maxBpm].
  for (const bpm of picksBpm) {
    if (bpm >= minBpm && bpm <= maxBpm) {
      pushUnique(bpmToSpq(bpm));
    }
  }

  // Tier 4: exact rational spq candidates derived directly from `want === 'impact'` anchors
  // so arbitrary frame targets can still solve to errorFrames === 0 inside tempoRange.
  const impactAnchors = input.anchors.filter((a) => a.want === 'impact');
  if (impactAnchors.length > 0) {
    const primary = impactAnchors[0];
    const targetSample = frameToSample(primary.frame);
    if (targetSample > 0) {
      for (let dropBar = 2; dropBar <= 64; dropBar++) {
        const dropTick = dropBar * barTicks;
        const cand = reduceSpq(targetSample * PPQ, dropTick);
        const bpmMilli = spqToBpmMilli(cand);
        if (bpmMilli >= minBpm * 1000 && bpmMilli <= maxBpm * 1000) {
          pushUnique(cand);
        }
      }
    }
  }

  return out;
}

/**
 * Enumerate candidate rational `spq` values (frame-locked tempos first) and integer `dropBar`
 * offsets, enforcing exact `errorFrames === 0` on `impact` anchors and `[60%, 85%]` climax bounds.
 */
export function solvePictureSync(input: SyncSolveInput): SyncSolveResult {
  if (!Number.isInteger(input.totalFrames) || input.totalFrames <= 0) {
    throw new Error(`solvePictureSync: totalFrames must be a positive integer, got ${input.totalFrames}`);
  }
  const meterNum = input.meterNum ?? 4;
  const meterDen = input.meterDen ?? 4;
  const barTicks = computeBarTicks(meterNum, meterDen);
  const beatTicks = computeBeatTicks(meterDen);
  const totalSamples = frameToSample(input.totalFrames);
  const candidates = buildSpqCandidates(input, barTicks);

  if (candidates.length === 0) {
    throw new Error(
      `solvePictureSync: no candidate tempos available for range ${input.tempoRange.minBpm}..${input.tempoRange.maxBpm}`,
    );
  }

  const impactAnchors = input.anchors.filter((a) => a.want === 'impact');
  for (const imp of impactAnchors) {
    const impSample = frameToSample(imp.frame);
    if (!isWithinClimaxWindow(impSample, totalSamples)) {
      throw new Error(
        `solvePictureSync: impact anchor at frame ${imp.frame} (${Math.round((imp.frame * 1000) / input.totalFrames) / 10}%) lies outside the 60%..85% climax window`,
      );
    }
  }

  // Target 2/3 position (~66.7%) for dropBar tie-breaking when no impact anchor pins it.
  const idealClimaxSample = Math.floor((totalSamples * 2) / 3);

  let best:
    | {
        readonly cost: number;
        readonly candIdx: number;
        readonly climaxDist: number;
        readonly result: SyncSolveResult;
      }
    | null = null;

  for (let candIdx = 0; candIdx < candidates.length; candIdx++) {
    const spq = candidates[candIdx];
    const seg: TempoSeg = { tick: 0, sample: 0, spq };
    const totalBars = computeTotalBars(seg, totalSamples, barTicks);
    const totalBeats = totalBars * meterNum;

    // Enumerate valid integer dropBar offsets within 60%..85% of totalFrames.
    const minDropBar = totalBars >= 3 ? 2 : 1;
    const maxDropBar = Math.max(minDropBar, totalBars - 1);

    for (let dropBar = minDropBar; dropBar <= maxDropBar; dropBar++) {
      const dropTick = dropBar * barTicks;
      const dropSample = tickToSample(seg, dropTick);
      if (!isWithinClimaxWindow(dropSample, totalSamples)) {
        continue;
      }
      const dropFrame = sampleToFrame(dropSample);

      // Evaluate all anchors and enforce hard impact constraint.
      let impactFailed = false;
      let cost = 0;
      const anchorErrors: SyncAnchorError[] = [];

      for (let i = 0; i < input.anchors.length; i++) {
        const a = input.anchors[i];
        let errorFrames: number;
        if (a.want === 'impact') {
          errorFrames = dropFrame - a.frame;
          if (errorFrames !== 0) {
            // If multiple distinct impact frames exist, check if secondary falls on a downbeat.
            if (impactAnchors.length > 1 && i > 0) {
              errorFrames = nearestBarError(seg, totalBars, barTicks, a.frame);
            }
            if (errorFrames !== 0) {
              impactFailed = true;
              break;
            }
          }
        } else if (a.want === 'downbeat') {
          errorFrames = nearestBarError(seg, totalBars, barTicks, a.frame);
        } else {
          errorFrames = nearestBeatError(seg, totalBeats, beatTicks, a.frame);
        }
        cost += a.weight * Math.abs(errorFrames);
        anchorErrors.push({
          frame: a.frame,
          kind: a.kind,
          want: a.want,
          errorFrames,
        });
      }

      if (impactFailed) {
        continue;
      }

      const climaxDist = Math.abs(dropSample - idealClimaxSample);
      const isBetter =
        best === null ||
        cost < best.cost ||
        (cost === best.cost && candIdx < best.candIdx) ||
        (cost === best.cost && candIdx === best.candIdx && climaxDist < best.climaxDist);

      if (isBetter) {
        best = {
          cost,
          candIdx,
          climaxDist,
          result: {
            spq,
            bpmMilli: spqToBpmMilli(spq),
            totalBars,
            dropBar,
            dropTick,
            dropSample,
            dropFrame,
            anchorErrors,
          },
        };
      }
    }
  }

  if (best === null) {
    throw new Error(
      `solvePictureSync: no tempo in ${input.tempoRange.minBpm}..${input.tempoRange.maxBpm} BPM could satisfy hard sync constraints for totalFrames=${input.totalFrames}`,
    );
  }

  return best.result;
}
