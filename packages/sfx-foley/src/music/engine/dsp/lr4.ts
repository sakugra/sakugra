/**
 * 4th-order Linkwitz-Riley (LR4) phase-coherent crossovers in Float64 (`lr4.ts`).
 *
 * Built from cascaded 2nd-order Butterworth LP/HP biquads (`Q = sqrt(2)/2`) using `detMath`
 * `sin`/`cos` only. `low + high` sums to an all-pass flat magnitude response (`0 dB` ripple),
 * making it ideal for multiband `planDuck` and 3-band `multibandOtt`.
 */
import { PI, SAMPLE_RATE, SQRT1_2, clamp, cos, sin } from '@sakugra/contracts';

export interface BiquadCoeffs {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

export interface BiquadSection {
  z1: number;
  z2: number;
}

/** 2nd-order Butterworth LP/HP biquad (`Q = sqrt(2)/2`, cutoff clamped to `[20, 0.45 * sr]`). */
export function designButterworth2(mode: 'lp' | 'hp', hz: number, sr: number): BiquadCoeffs {
  const fc = clamp(hz, 20, sr * 0.45);
  const w0 = (2 * PI * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = mode === 'lp' ? (1 - cw) / (2 * a0) : (1 + cw) / (2 * a0);
  const b1 = mode === 'lp' ? (1 - cw) / a0 : -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;
  return { b0, b1, b2, a1, a2 };
}

/** Transposed direct-form II biquad step (zero allocations). */
export function stepBiquad(s: BiquadSection, c: BiquadCoeffs, x: number): number {
  const y = c.b0 * x + s.z1;
  s.z1 = c.b1 * x - c.a1 * y + s.z2;
  s.z2 = c.b2 * x - c.a2 * y;
  return y;
}

/** Single-channel 2-band LR4 crossover state (`low + high` = all-pass flat sum). */
export interface Lr4SplitState {
  readonly lpCoeffs: BiquadCoeffs;
  readonly hpCoeffs: BiquadCoeffs;
  readonly lp1: BiquadSection;
  readonly lp2: BiquadSection;
  readonly hp1: BiquadSection;
  readonly hp2: BiquadSection;
  low: number;
  high: number;
}

export function createLr4SplitState(splitHz: number, sr = SAMPLE_RATE): Lr4SplitState {
  return {
    lpCoeffs: designButterworth2('lp', splitHz, sr),
    hpCoeffs: designButterworth2('hp', splitHz, sr),
    lp1: { z1: 0, z2: 0 },
    lp2: { z1: 0, z2: 0 },
    hp1: { z1: 0, z2: 0 },
    hp2: { z1: 0, z2: 0 },
    low: 0,
    high: 0,
  };
}

/** Advance a 2-band LR4 crossover by one sample; writes `st.low` and `st.high` (zero allocations). */
export function stepLr4Split(st: Lr4SplitState, x: number): void {
  const l1 = stepBiquad(st.lp1, st.lpCoeffs, x);
  st.low = stepBiquad(st.lp2, st.lpCoeffs, l1);
  const h1 = stepBiquad(st.hp1, st.hpCoeffs, x);
  st.high = stepBiquad(st.hp2, st.hpCoeffs, h1);
}

/** Split a stereo Float64 buffer into phase-coherent low and high bands via LR4 crossover. */
export function splitLr4Stereo(
  l: Float64Array,
  r: Float64Array,
  splitHz: number,
  sr = SAMPLE_RATE,
): {
  readonly lowL: Float64Array;
  readonly lowR: Float64Array;
  readonly highL: Float64Array;
  readonly highR: Float64Array;
} {
  const n = Math.min(l.length, r.length);
  const lowL = new Float64Array(n);
  const lowR = new Float64Array(n);
  const highL = new Float64Array(n);
  const highR = new Float64Array(n);
  const stL = createLr4SplitState(splitHz, sr);
  const stR = createLr4SplitState(splitHz, sr);
  for (let i = 0; i < n; i++) {
    stepLr4Split(stL, l[i]);
    stepLr4Split(stR, r[i]);
    lowL[i] = stL.low;
    highL[i] = stL.high;
    lowR[i] = stR.low;
    highR[i] = stR.high;
  }
  return { lowL, lowR, highL, highR };
}

/**
 * Single-channel 3-band phase-coherent LR4 crossover (`low`, `mid`, `high`).
 * Applies an all-pass alignment filter (LP2+HP2 at `hiHz`) to the low band so `low + mid + high`
 * remains phase-coherent and magnitude-flat across the entire spectrum.
 */
export interface Lr4ThreeBandState {
  readonly loSplit: Lr4SplitState;
  readonly hiSplit: Lr4SplitState;
  readonly loAlign: Lr4SplitState;
  low: number;
  mid: number;
  high: number;
}

export function createLr4ThreeBandState(
  lowMidHz = 200,
  midHighHz = 2500,
  sr = SAMPLE_RATE,
): Lr4ThreeBandState {
  const loHz = clamp(lowMidHz, 30, sr * 0.25);
  const hiHz = clamp(Math.max(midHighHz, loHz * 1.5), loHz * 1.5, sr * 0.42);
  return {
    loSplit: createLr4SplitState(loHz, sr),
    hiSplit: createLr4SplitState(hiHz, sr),
    loAlign: createLr4SplitState(hiHz, sr),
    low: 0,
    mid: 0,
    high: 0,
  };
}

/** Advance a 3-band phase-coherent LR4 crossover by one sample; writes `st.low`, `st.mid`, `st.high`. */
export function stepLr4ThreeBand(st: Lr4ThreeBandState, x: number): void {
  stepLr4Split(st.loSplit, x);
  stepLr4Split(st.hiSplit, st.loSplit.high);
  // Phase-align the low band with the high crossover's all-pass phase response
  stepLr4Split(st.loAlign, st.loSplit.low);
  st.low = st.loAlign.low + st.loAlign.high;
  st.mid = st.hiSplit.low;
  st.high = st.hiSplit.high;
}
