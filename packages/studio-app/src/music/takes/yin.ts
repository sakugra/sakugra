/**
 * Pure `detMath` Time-Domain YIN Pitch Detector (`music/takes/yin.ts`).
 *
 * Implements de Cheveigne & Kawahara (2002) YIN in pure deterministic IEEE-754 arithmetic:
 *  - RMS voicing gate
 *  - Difference function `d(tau)`
 *  - Cumulative mean normalized difference `d'(tau)`
 *  - First dip below `threshold` (`0.15` default)
 *  - Parabolic interpolation around the local minimum for sub-sample lag precision
 *  - Deterministic 5-frame median smoothing over voiced `f0Hz` values
 */
import { SAMPLE_RATE, clamp, clamp01 } from '@sakugra/contracts';

export interface YinOptions {
  readonly sampleRate?: number;
  readonly windowSize?: number;
  readonly hopSize?: number;
  readonly threshold?: number;
  readonly minHz?: number;
  readonly maxHz?: number;
  readonly rmsGate?: number;
}

export interface YinFrame {
  readonly frameIndex: number;
  readonly startSample: number;
  readonly timeMs: number;
  readonly rms: number;
  readonly voiced: boolean;
  readonly rawF0Hz: number;
  readonly f0Hz: number;
  readonly confidence: number;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = (sorted.length - 1) >> 1;
  if ((sorted.length & 1) === 1) {
    return sorted[mid];
  }
  return (sorted[mid] + sorted[mid + 1]) * 0.5;
}

function parabolicRefine(cmnd: Float64Array, tau: number, tauMax: number): number {
  if (tau <= 1 || tau >= tauMax) return tau;
  const s0 = cmnd[tau - 1];
  const s1 = cmnd[tau];
  const s2 = cmnd[tau + 1];
  const denom = 2 * (s0 + s2 - 2 * s1);
  if (Math.abs(denom) <= 1e-12) return tau;
  const shift = clamp((s0 - s2) / denom, -0.5, 0.5);
  return tau + shift;
}

/**
 * Detect fundamental frequency `f0Hz` across mono PCM samples using time-domain YIN
 * plus 5-frame median smoothing over voiced frames.
 */
export function detectF0Yin(
  monoPcm: Float32Array | Float64Array,
  opts: YinOptions = {},
): YinFrame[] {
  const sampleRate = opts.sampleRate ?? SAMPLE_RATE;
  const windowSize = opts.windowSize ?? 2048;
  const hopSize = opts.hopSize ?? 480;
  const threshold = opts.threshold ?? 0.15;
  const minHz = opts.minHz ?? 70;
  const maxHz = opts.maxHz ?? 1100;
  const rmsGate = opts.rmsGate ?? 0.005;

  if (windowSize < 64 || hopSize <= 0 || sampleRate <= 0) {
    throw new Error(`detectF0Yin: invalid windowSize=${windowSize}, hopSize=${hopSize}, sampleRate=${sampleRate}`);
  }
  if (monoPcm.length < windowSize) {
    return [];
  }

  const halfW = Math.floor(windowSize / 2);
  const tauMin = Math.max(2, Math.floor(sampleRate / maxHz));
  const tauMax = Math.min(halfW - 2, Math.ceil(sampleRate / minHz));
  if (tauMax <= tauMin) {
    throw new Error(`detectF0Yin: invalid frequency range [${minHz}, ${maxHz}] for windowSize=${windowSize}`);
  }

  const diffBuf = new Float64Array(tauMax + 2);
  const cmndBuf = new Float64Array(tauMax + 2);

  const rawFrames: {
    readonly frameIndex: number;
    readonly startSample: number;
    readonly timeMs: number;
    readonly rms: number;
    readonly voiced: boolean;
    readonly rawF0Hz: number;
    readonly confidence: number;
  }[] = [];

  let frameIndex = 0;
  for (let start = 0; start + windowSize <= monoPcm.length; start += hopSize) {
    let energy = 0;
    for (let j = 0; j < halfW; j++) {
      const s = monoPcm[start + j];
      energy += s * s;
    }
    const rms = Math.sqrt(energy / halfW);

    if (rms < rmsGate) {
      rawFrames.push({
        frameIndex,
        startSample: start,
        timeMs: (start * 1000) / sampleRate,
        rms,
        voiced: false,
        rawF0Hz: 0,
        confidence: 0,
      });
      frameIndex++;
      continue;
    }

    // Difference function d(tau) and cumulative mean normalized difference d'(tau).
    diffBuf[0] = 0;
    cmndBuf[0] = 1;
    let runningSum = 0;

    for (let tau = 1; tau <= tauMax + 1; tau++) {
      let sum = 0;
      for (let j = 0; j < halfW; j++) {
        const delta = monoPcm[start + j] - monoPcm[start + j + tau];
        sum += delta * delta;
      }
      diffBuf[tau] = sum;
      runningSum += sum;
      cmndBuf[tau] = runningSum > 0 ? (sum * tau) / runningSum : 1;
    }

    // First dip below absolute threshold, walking to local minimum.
    let chosenTau = -1;
    let minCmnd = 1;
    for (let tau = tauMin; tau <= tauMax; tau++) {
      if (cmndBuf[tau] < threshold) {
        let localTau = tau;
        while (localTau + 1 <= tauMax && cmndBuf[localTau + 1] < cmndBuf[localTau]) {
          localTau++;
        }
        chosenTau = localTau;
        minCmnd = cmndBuf[localTau];
        break;
      }
      if (cmndBuf[tau] < minCmnd) {
        minCmnd = cmndBuf[tau];
      }
    }

    if (chosenTau < 0) {
      rawFrames.push({
        frameIndex,
        startSample: start,
        timeMs: (start * 1000) / sampleRate,
        rms,
        voiced: false,
        rawF0Hz: 0,
        confidence: 0,
      });
      frameIndex++;
      continue;
    }

    const betterTau = parabolicRefine(cmndBuf, chosenTau, tauMax);
    const rawF0Hz = betterTau > 0 ? sampleRate / betterTau : 0;
    const validPitch = rawF0Hz >= minHz && rawF0Hz <= maxHz;

    rawFrames.push({
      frameIndex,
      startSample: start,
      timeMs: (start * 1000) / sampleRate,
      rms,
      voiced: validPitch,
      rawF0Hz: validPitch ? rawF0Hz : 0,
      confidence: validPitch ? clamp01(1 - minCmnd) : 0,
    });
    frameIndex++;
  }

  // Deterministic 5-frame median smoothing over voiced F0 values.
  const out: YinFrame[] = [];
  for (let i = 0; i < rawFrames.length; i++) {
    const cur = rawFrames[i];
    if (!cur.voiced) {
      out.push({ ...cur, f0Hz: 0 });
      continue;
    }
    const windowVals: number[] = [];
    const lo = Math.max(0, i - 2);
    const hi = Math.min(rawFrames.length - 1, i + 2);
    for (let k = lo; k <= hi; k++) {
      if (rawFrames[k].voiced && rawFrames[k].rawF0Hz > 0) {
        windowVals.push(rawFrames[k].rawF0Hz);
      }
    }
    out.push({
      ...cur,
      f0Hz: medianOf(windowVals),
    });
  }

  return out;
}
