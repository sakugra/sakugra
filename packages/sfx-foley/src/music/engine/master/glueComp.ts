/**
 * Stereo-linked RMS bus glue compressor with a 100 Hz 2nd-order Butterworth side-chain
 * high-pass filter (`glueComp.ts`).
 *
 * Pure deterministic Float64 DSP using `detMath` only (zero engine transcendentals,
 * zero `**`, zero `Math.random`, zero `Date`/`Intl`/`localeCompare`).
 *
 * Defaults per Musicality Overhaul Plan §2.4:
 *  - Ratio: 1.6:1 (1.3:1 for `S-E1`)
 *  - Soft knee: 6 dB
 *  - Attack: 30 ms
 *  - Release: 150 ms (100 ms at >= 144 BPM, 250 ms at <= 85 BPM)
 *  - Detector: 12 ms stereo-linked RMS with 100 Hz Butterworth side-chain HPF
 *  - Threshold: `integratedNominalLufs - 1.5` dBFS
 *  - Makeup gain: 0 dB (none)
 */
import {
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  clamp,
  cos,
  exp,
  log,
  pow,
  sin,
} from '@sakugra/contracts';

const LN10 = 2.302585092994046;
const log10 = (x: number): number => log(x) / LN10;

export interface GlueCompOptions {
  /** Sample rate in Hz (default `48000`). */
  readonly sampleRate?: number;
  /** RMS threshold in dBFS (typically `targets.integratedNominalLufs - 1.5`). */
  readonly thresholdDb: number;
  /** Compression ratio `>= 1` (default `1.6`; `1.3` for `S-E1`). */
  readonly ratio?: number;
  /** Soft-knee width in dB (default `6.0`). */
  readonly kneeDb?: number;
  /** Attack time constant in ms (default `30`). */
  readonly attackMs?: number;
  /** Explicit release time constant in ms; when omitted, derived from `bpm`. */
  readonly releaseMs?: number;
  /** Tempo in BPM used to select release time when `releaseMs` is omitted (default `120`). */
  readonly bpm?: number;
  /** Linked RMS detector window constant in ms (default `12`). */
  readonly rmsMs?: number;
  /** Side-chain 2nd-order Butterworth HPF cutoff in Hz (default `100`). */
  readonly sidechainHpHz?: number;
}

export interface GlueCompResult {
  /** Mean gain reduction across the buffer in positive dB. */
  readonly meanGrDb: number;
  /** Peak gain reduction across the buffer in positive dB. */
  readonly maxGrDb: number;
  /** Per-sample linear gain envelope in `(0, 1]`. */
  readonly gainEnvelope: Float64Array;
}

/** Resolve tempo-adaptive glue release time per Plan §2.4. */
export function resolveGlueReleaseMs(bpm: number): number {
  if (bpm >= 144) return 100;
  if (bpm <= 85) return 250;
  return 150;
}

/**
 * Apply stereo-linked RMS bus glue compression with a 100 Hz Butterworth side-chain HPF
 * in-place on Float64 stereo buffers (`l`, `r`). Zero makeup gain is applied.
 */
export function applyGlueCompInPlace(
  l: Float64Array,
  r: Float64Array,
  options: GlueCompOptions,
): GlueCompResult {
  const n = Math.min(l.length, r.length);
  const gainEnvelope = new Float64Array(n);
  if (n === 0) {
    return { meanGrDb: 0, maxGrDb: 0, gainEnvelope };
  }

  const sr = options.sampleRate ?? SAMPLE_RATE;
  const thresholdDb = options.thresholdDb;
  const ratio = Math.max(1.0, options.ratio ?? 1.6);
  const kneeDb = Math.max(0, options.kneeDb ?? 6.0);
  const attackMs = Math.max(0.5, options.attackMs ?? 30);
  const releaseMs = Math.max(
    5,
    options.releaseMs ?? resolveGlueReleaseMs(options.bpm ?? 120),
  );
  const rmsMs = Math.max(1, options.rmsMs ?? 12);
  const sidechainHpHz = clamp(options.sidechainHpHz ?? 100, 15, sr * 0.45);

  if (ratio <= 1.0001) {
    gainEnvelope.fill(1.0);
    return { meanGrDb: 0, maxGrDb: 0, gainEnvelope };
  }

  // 2nd-order Butterworth HPF coefficients for side-chain detector (Direct Form II transposed)
  const w0 = (TAU * sidechainHpHz) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 + cw) / (2 * a0);
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;

  const rmsCoeff = exp(-1000 / (rmsMs * sr));
  const oneMinusRms = 1 - rmsCoeff;
  const atkCoeff = exp(-1000 / (attackMs * sr));
  const relCoeff = exp(-1000 / (releaseMs * sr));
  const slope = 1 - 1 / ratio;
  const halfKnee = 0.5 * kneeDb;
  const invTwoKnee = kneeDb > 1e-6 ? 1 / (2 * kneeDb) : 0;

  let z1L = 0;
  let z2L = 0;
  let z1R = 0;
  let z2R = 0;
  let rmsSq = 0;
  let envGrDb = 0;
  let sumGrDb = 0;
  let maxGrDb = 0;

  for (let i = 0; i < n; i++) {
    const xL = l[i];
    const xR = r[i];

    // 100 Hz 2nd-order Butterworth side-chain HPF
    const scL = b0 * xL + z1L;
    z1L = b1 * xL - a1 * scL + z2L;
    z2L = b2 * xL - a2 * scL;

    const scR = b0 * xR + z1R;
    z1R = b1 * xR - a1 * scR + z2R;
    z2R = b2 * xR - a2 * scR;

    // 12 ms stereo-linked RMS detector
    const instPow = 0.5 * (scL * scL + scR * scR);
    rmsSq = rmsCoeff * rmsSq + oneMinusRms * instPow;
    const levelDb = rmsSq > 1e-18 ? 10 * log10(rmsSq) : -180;

    // Soft-knee gain computer (positive GR in dB)
    const over = levelDb - thresholdDb;
    let targetGrDb: number;
    if (kneeDb <= 1e-6) {
      targetGrDb = over > 0 ? over * slope : 0;
    } else if (over <= -halfKnee) {
      targetGrDb = 0;
    } else if (over >= halfKnee) {
      targetGrDb = over * slope;
    } else {
      const u = over + halfKnee;
      targetGrDb = slope * u * u * invTwoKnee;
    }

    // Smooth dB-domain attack / release envelope
    if (targetGrDb > envGrDb) {
      envGrDb = targetGrDb + atkCoeff * (envGrDb - targetGrDb);
    } else {
      envGrDb = targetGrDb + relCoeff * (envGrDb - targetGrDb);
    }

    const linGain = envGrDb > 1e-6 ? pow(10, -envGrDb / 20) : 1.0;
    l[i] = xL * linGain;
    r[i] = xR * linGain;
    gainEnvelope[i] = linGain;

    sumGrDb += envGrDb;
    if (envGrDb > maxGrDb) maxGrDb = envGrDb;
  }

  return {
    meanGrDb: sumGrDb / n,
    maxGrDb,
    gainEnvelope,
  };
}
