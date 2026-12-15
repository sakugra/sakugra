/**
 * Serum-style Comb+/- Resonant Filter & 3-Band Vowel Formant Filter in Float64 (`combFormantFilter.ts`).
 *
 * Pure `@sakugra/contracts` `detMath`; closure-free hot sample loops; zero Node built-in imports.
 * Designed for aggressive modern hyperpop, neuro/reese, and complextro sound design:
 *  - `CombFilterState` / `stepCombFilter`: fractional-delay Comb+ (harmonic) and Comb- (hollow odd)
 *    with in-loop 1-pole HF damping and soft `tanh` stability limiting so resonance up to `0.94`
 *    produces snarling metallic scrapes without runaway blowup.
 *  - `FormantFilterState` / `stepFormantFilter`: 3 parallel resonant SVF bandpass formants morphing
 *    smoothly across `OO -> OH -> AH -> EH -> EE` (`morph` in `[0..1]`) with octave formant shift.
 */
import { PI, SAMPLE_RATE, TAU, clamp, clamp01, exp, pow, tan } from '@sakugra/contracts';
import { detTanh as tanh } from '../fx/adaa.ts';

// ---------------------------------------------------------------- Comb+ / Comb- Filter

export type CombFilterMode = 'comb_pos' | 'comb_neg';

const COMB_BUF_LEN = 2048; // supports down to ~23.5 Hz at 48 kHz
const COMB_BUF_MASK = COMB_BUF_LEN - 1;

export interface CombFilterState {
  readonly buf: Float64Array;
  writeIdx: number;
  dampZ: number;
}

export function createCombFilterState(): CombFilterState {
  return {
    buf: new Float64Array(COMB_BUF_LEN),
    writeIdx: 0,
    dampZ: 0,
  };
}

/**
 * Step one sample through a fractional-delay resonant Comb+ or Comb- filter.
 *
 * @param st       Mutable per-channel comb state.
 * @param x        Input sample.
 * @param freqHz   Fundamental comb pitch in Hz (`30..4500`).
 * @param res      Feedback resonance `[0..0.94]` (negative sign applied automatically for `comb_neg`).
 * @param dampHz   In-loop HF damping low-pass cutoff in Hz (`800..20000`).
 * @param mode     `'comb_pos'` (harmonic metallic scrape) or `'comb_neg'` (hollow odd neuro snarl).
 * @param mix      Wet/dry blend `[0..1]`.
 * @param sr       Sample rate (default `48000`).
 */
export function stepCombFilter(
  st: CombFilterState,
  x: number,
  freqHz: number,
  res: number,
  dampHz: number,
  mode: CombFilterMode,
  mix: number,
  sr: number = SAMPLE_RATE,
): number {
  const f = clamp(freqHz, 28, Math.min(5000, sr * 0.22));
  const delaySamples = clamp(sr / f, 2.0, COMB_BUF_LEN - 3);
  const rIdxF = st.writeIdx - delaySamples;
  const rFloor = Math.floor(rIdxF);
  const frac = rIdxF - rFloor;
  const i0 = rFloor & COMB_BUF_MASK;
  const i1 = (rFloor + 1) & COMB_BUF_MASK;
  const delayed = st.buf[i0] + (st.buf[i1] - st.buf[i0]) * frac;

  // 1-pole in-loop HF damping keeps high resonance snarling without Nyquist ringing
  const dCut = clamp(dampHz, 600, sr * 0.45);
  const gDamp = 1 - exp((-TAU * dCut) / sr);
  st.dampZ += gDamp * (delayed - st.dampZ);

  const fbSign = mode === 'comb_neg' ? -1.0 : 1.0;
  const fb = clamp(res, 0, 0.94) * fbSign;
  // Soft tanh inside feedback loop emulates analog/Serum comb saturation at high resonance
  const loopIn = tanh(x + fb * st.dampZ);
  st.buf[st.writeIdx] = loopIn;
  st.writeIdx = (st.writeIdx + 1) & COMB_BUF_MASK;

  // Blend dry + comb output (normalized so comb_pos doesn't blow out headroom)
  const wet = loopIn * (1.0 - 0.35 * Math.abs(fb));
  const m = clamp01(mix);
  return x + (wet - x) * m;
}

// ---------------------------------------------------------------- 3-Band Vowel Formant Filter

interface FormantSvf {
  ic1: number;
  ic2: number;
}

export interface FormantFilterState {
  readonly b1: FormantSvf;
  readonly b2: FormantSvf;
  readonly b3: FormantSvf;
}

export function createFormantFilterState(): FormantFilterState {
  return {
    b1: { ic1: 0, ic2: 0 },
    b2: { ic1: 0, ic2: 0 },
    b3: { ic1: 0, ic2: 0 },
  };
}

/**
 * 5 vowel formant tables `[F1_Hz, F2_Hz, F3_Hz, G1, G2, G3]`:
 *   0: OO ("u"), 1: OH ("o"), 2: AH ("a"), 3: EH ("e"), 4: EE ("i")
 */
const VOWEL_TABLE: readonly (readonly [number, number, number, number, number, number])[] = [
  [300, 820, 2250, 1.0, 0.65, 0.32],   // OO (deep dark throat)
  [480, 960, 2480, 1.0, 0.78, 0.38],   // OH (warm growl)
  [730, 1180, 2640, 1.0, 0.92, 0.48],  // AH (wide open monster roar)
  [540, 1840, 2580, 0.92, 0.96, 0.56], // EH (biting neuro midrange)
  [310, 2280, 3050, 0.85, 1.0, 0.68],  // EE (sharp hyperpop metallic scream)
];

function stepSvfBandpass(st: FormantSvf, x: number, fc: number, q: number, sr: number): number {
  const f = clamp(fc, 60, sr * 0.42);
  const g = tan((PI * f) / sr);
  const k = 1.0 / clamp(q, 0.7, 18.0);
  const a1 = 1.0 / (1.0 + g * (g + k));
  const a2 = g * a1;
  const a3 = g * a2;
  const v3 = x - st.ic2;
  const v1 = a1 * st.ic1 + a2 * v3;
  const v2 = st.ic2 + a2 * st.ic1 + a3 * v3;
  st.ic1 = 2.0 * v1 - st.ic1;
  st.ic2 = 2.0 * v2 - st.ic2;
  // Unity peak gain at center frequency (multiply bandpass v1 by k)
  return v1 * k;
}

/**
 * Step one sample through the 3-band parallel Vowel Formant filter.
 *
 * @param st         Mutable per-channel formant state.
 * @param x          Input sample.
 * @param morph01    Vowel position `[0..1]` (`0 = OO`, `0.25 = OH`, `0.5 = AH`, `0.75 = EH`, `1 = EE`).
 * @param shiftOct   Octave formant frequency shift `[-1.2..+1.5]` (negative = huge monster throat).
 * @param resonance  Formant sharpness `[0..1]` (maps to `Q = 2.8..12.0`).
 * @param mix        Wet/dry blend `[0..1]`.
 * @param sr         Sample rate (default `48000`).
 */
export function stepFormantFilter(
  st: FormantFilterState,
  x: number,
  morph01: number,
  shiftOct: number,
  resonance: number,
  mix: number,
  sr: number = SAMPLE_RATE,
): number {
  const pos = clamp01(morph01) * (VOWEL_TABLE.length - 1);
  const i0 = Math.floor(pos);
  const i1 = Math.min(VOWEL_TABLE.length - 1, i0 + 1);
  const frac = pos - i0;
  const v0 = VOWEL_TABLE[i0];
  const v1 = VOWEL_TABLE[i1];

  const shift = pow(2.0, clamp(shiftOct, -1.2, 1.5));
  // Log-frequency interpolation sounds smooth and vocal across vowel transitions
  const f1 = v0[0] * pow(v1[0] / v0[0], frac) * shift;
  const f2 = v0[1] * pow(v1[1] / v0[1], frac) * shift;
  const f3 = v0[2] * pow(v1[2] / v0[2], frac) * shift;
  const g1 = v0[3] + (v1[3] - v0[3]) * frac;
  const g2 = v0[4] + (v1[4] - v0[4]) * frac;
  const g3 = v0[5] + (v1[5] - v0[5]) * frac;

  const q = 2.8 + clamp01(resonance) * 9.2;
  const y1 = stepSvfBandpass(st.b1, x, f1, q * 0.82, sr) * g1;
  const y2 = stepSvfBandpass(st.b2, x, f2, q, sr) * g2;
  const y3 = stepSvfBandpass(st.b3, x, f3, q * 1.15, sr) * g3;

  // Mild drive keeps vowel peaks thick and present
  const wet = tanh((y1 + y2 + y3) * 1.15);
  const m = clamp01(mix);
  return x + (wet - x) * m;
}
