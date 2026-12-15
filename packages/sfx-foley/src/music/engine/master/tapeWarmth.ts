/**
 * First-order ADAA asymmetric tape-warmth saturator with DC blocker and gentle high shelf
 * (`tapeWarmth.ts`).
 *
 * Pure deterministic Float64 DSP using `detMath` only (zero engine transcendentals,
 * zero `**`, zero `Math.random`, zero `Date`/`Intl`/`localeCompare`).
 *
 * Processing order per Musicality Overhaul Plan §2.4:
 *  1. First-order ADAA asymmetric unity-small-signal `tanh(g(x + b))` via `applyAdaaTanhInPlace`
 *  2. 20 Hz 2nd-order Butterworth DC-blocking high-pass filter
 *  3. 11 kHz gentle high shelf (`-1.0 dB` for A/C/F, `-1.5 dB` for B/D/E)
 */
import {
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  clamp,
  cos,
  pow,
  sin,
  type SonicComfortTargets,
} from '@sakugra/contracts';
import { applyAdaaTanhInPlace } from '../fx/adaa.ts';

export interface TapeWarmthOptions {
  /** Sample rate in Hz (default `48000`). */
  readonly sampleRate?: number;
  /** ADAA asymmetric tanh drive `g` (`0.60` A/C/F, `0.50` B/D, `0.40` E). */
  readonly g: number;
  /** ADAA asymmetric tanh bias `b` (`0.12` A/C/F, `0.10` B/D, `0.08` E). */
  readonly b: number;
  /** Post-saturation 11 kHz high shelf gain in dB (`-1.0` A/C/F, `-1.5` B/D/E). */
  readonly shelfDb: number;
  /** DC-blocking Butterworth HPF cutoff in Hz (default `20`). */
  readonly dcBlockHz?: number;
  /** High-shelf corner frequency in Hz (default `11000`). */
  readonly shelfHz?: number;
}

/** Derive `TapeWarmthOptions` directly from a pack's `SonicComfortTargets`. */
export function tapeWarmthOptionsFromTargets(
  targets: SonicComfortTargets,
  sampleRate: number = SAMPLE_RATE,
): TapeWarmthOptions {
  return {
    sampleRate,
    g: targets.tapeG,
    b: targets.tapeB,
    shelfDb: targets.tapeShelfDb,
    dcBlockHz: 20,
    shelfHz: 11_000,
  };
}

function applyButterworthHp2InPlace(buf: Float64Array, cutoffHz: number, sr: number): void {
  if (buf.length === 0) return;
  const fc = clamp(cutoffHz, 5, sr * 0.45);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 + cw) / (2 * a0);
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    buf[i] = y;
  }
}

function applyHighShelfInPlace(
  buf: Float64Array,
  shelfHz: number,
  gainDb: number,
  sr: number,
): void {
  if (buf.length === 0 || Math.abs(gainDb) < 0.01) return;
  const fc = clamp(shelfHz, 100, sr * 0.45);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const sw = sin(w0);
  const A = pow(10, gainDb / 40);
  const sqrtA = Math.sqrt(A);
  const alpha = (sw / 2) * Math.sqrt(2); // S = 1

  const a0 = A + 1 - (A - 1) * cw + 2 * sqrtA * alpha;
  const b0 = (A * (A + 1 + (A - 1) * cw + 2 * sqrtA * alpha)) / a0;
  const b1 = (-2 * A * (A - 1 + (A + 1) * cw)) / a0;
  const b2 = (A * (A + 1 + (A - 1) * cw - 2 * sqrtA * alpha)) / a0;
  const a1 = (2 * (A - 1 - (A + 1) * cw)) / a0;
  const a2 = (A + 1 - (A - 1) * cw - 2 * sqrtA * alpha) / a0;

  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    buf[i] = y;
  }
}

/**
 * Apply ADAA asymmetric tape warmth, 20 Hz DC-blocking HPF, and 11 kHz gentle high shelf
 * in-place to Float64 stereo buffers (`l`, `r`).
 */
export function applyTapeWarmthInPlace(
  l: Float64Array,
  r: Float64Array,
  options: TapeWarmthOptions,
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  const sr = options.sampleRate ?? SAMPLE_RATE;
  const dcBlockHz = options.dcBlockHz ?? 20;
  const shelfHz = options.shelfHz ?? 11_000;

  // 1. First-order ADAA asymmetric tanh saturation
  applyAdaaTanhInPlace(l, options.g, options.b);
  applyAdaaTanhInPlace(r, options.g, options.b);

  // 2. 20 Hz Butterworth DC block (removes subtle even-harmonic DC offset from bias `b`)
  if (dcBlockHz > 0) {
    applyButterworthHp2InPlace(l, dcBlockHz, sr);
    applyButterworthHp2InPlace(r, dcBlockHz, sr);
  }

  // 3. Gentle 11 kHz high shelf rolloff
  applyHighShelfInPlace(l, shelfHz, options.shelfDb, sr);
  applyHighShelfInPlace(r, shelfHz, options.shelfDb, sr);
}
