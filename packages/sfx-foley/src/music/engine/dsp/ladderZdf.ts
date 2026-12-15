/**
 * Zero-Delay Feedback (ZDF) 4-pole nonlinear transistor ladder filter in Float64 (`ladderZdf.ts`).
 *
 * Pure deterministic `detMath` kernel shared by `dsp/` and flagship instruments (`supersawV2.ts`,
 * `wavetable.ts`) to guarantee bit-exact parity across DSP unit tests, instruments, and Faust
 * reference (`faust/ladderZdf.dsp`).
 *
 * Closure-free scalar stepping; supports LP24, LP12, BP12, and HP24 modes, resonant feedback
 * up to self-oscillation (`k <= 3.98`), per-stage `tanh` saturation, and optional 2x oversampling.
 */
import { PI, SAMPLE_RATE, clamp, tan } from '@sakugra/contracts';
import { detTanh } from '../fx/adaa.ts';

export type LadderFilterMode = 'lp24' | 'lp12' | 'bp12' | 'hp24';

export interface LadderZdfState {
  s1: number;
  s2: number;
  s3: number;
  s4: number;
  /** Previous sample for linear 2x oversampling midpoint interpolation. */
  xPrev: number;
}

export function createLadderZdfState(): LadderZdfState {
  return { s1: 0, s2: 0, s3: 0, s4: 0, xPrev: 0 };
}

export function resetLadderZdfState(st: LadderZdfState): void {
  st.s1 = 0;
  st.s2 = 0;
  st.s3 = 0;
  st.s4 = 0;
  st.xPrev = 0;
}

function stepLadderSingleRate(
  st: LadderZdfState,
  x: number,
  g: number,
  k: number,
  drive: number,
  mode: LadderFilterMode,
): number {
  const G = g / (1 + g);
  const G2 = G * G;
  const G3 = G2 * G;
  const G4 = G2 * G2;

  // Zero-delay feedback sum of integrator states
  const S = G3 * st.s1 + G2 * st.s2 + G * st.s3 + st.s4;
  // Resonance compensation keeps passband gain steady as k rises
  const comp = 1 + 0.5 * k;
  const u = (x * comp - k * S) / (1 + k * G4);
  const uSat = drive > 1e-6 ? detTanh(u * (1 + drive * 2.0)) / (1 + drive * 0.65) : u;

  // Stage 1 (TPT trapezoidal integrator)
  const v1 = (uSat - st.s1) * G;
  const y1 = v1 + st.s1;
  st.s1 = y1 + v1;

  // Stage 2
  const v2 = (y1 - st.s2) * G;
  const y2 = v2 + st.s2;
  st.s2 = y2 + v2;

  // Stage 3
  const v3 = (y2 - st.s3) * G;
  const y3 = v3 + st.s3;
  st.s3 = y3 + v3;

  // Stage 4
  const v4 = (y3 - st.s4) * G;
  const y4 = v4 + st.s4;
  st.s4 = y4 + v4;

  // Soft clamp internal integrator states to guard against extreme resonance blowup
  if (st.s1 > 8) st.s1 = 8;
  else if (st.s1 < -8) st.s1 = -8;
  if (st.s2 > 8) st.s2 = 8;
  else if (st.s2 < -8) st.s2 = -8;
  if (st.s3 > 8) st.s3 = 8;
  else if (st.s3 < -8) st.s3 = -8;
  if (st.s4 > 8) st.s4 = 8;
  else if (st.s4 < -8) st.s4 = -8;

  if (mode === 'lp24') return y4;
  if (mode === 'lp12') return y2;
  if (mode === 'bp12') return 2 * (y1 - y2);
  // hp24: (1 - H)^4 = uSat - 4*y1 + 6*y2 - 4*y3 + y4
  return uSat - 4 * y1 + 6 * y2 - 4 * y3 + y4;
}

/**
 * Advance the ZDF 4-pole ladder filter by one sample in Float64.
 *
 * @param st Mutable filter state (`createLadderZdfState`)
 * @param x Input sample
 * @param cutoffHz Filter cutoff in Hz (clamped safely below Nyquist)
 * @param resonance Normalized resonance in `[0..1]` (maps to feedback `k` in `[0..3.92]`)
 * @param drive Input saturation drive in `[0..4]` (default `0`)
 * @param sr Sample rate in Hz (default `48000`)
 * @param mode Filter topology (`'lp24' | 'lp12' | 'bp12' | 'hp24'`, default `'lp24'`)
 * @param oversample2x Run two internal half-steps with midpoint linear interpolation (default `false`)
 */
export function stepLadderZdf(
  st: LadderZdfState,
  x: number,
  cutoffHz: number,
  resonance: number,
  drive = 0,
  sr = SAMPLE_RATE,
  mode: LadderFilterMode = 'lp24',
  oversample2x = false,
): number {
  const k = clamp(resonance, 0, 1) * 3.92;
  const drv = clamp(drive, 0, 4);
  if (!oversample2x) {
    const fc = clamp(cutoffHz, 18, sr * 0.45);
    const g = tan((PI * fc) / sr);
    st.xPrev = x;
    return stepLadderSingleRate(st, x, g, k, drv, mode);
  }
  const sr2 = sr * 2;
  const fc = clamp(cutoffHz, 18, sr * 0.48);
  const g = tan((PI * fc) / sr2);
  const mid = 0.5 * (st.xPrev + x);
  st.xPrev = x;
  const y0 = stepLadderSingleRate(st, mid, g, k, drv, mode);
  const y1 = stepLadderSingleRate(st, x, g, k, drv, mode);
  return 0.5 * (y0 + y1);
}

/** Process a mono Float64 buffer in place through the ZDF 4-pole ladder filter. */
export function processLadderZdfInPlace(
  buf: Float64Array,
  cutoffHz: number,
  resonance: number,
  drive = 0,
  sr = SAMPLE_RATE,
  mode: LadderFilterMode = 'lp24',
  oversample2x = false,
): void {
  const st = createLadderZdfState();
  for (let i = 0; i < buf.length; i++) {
    buf[i] = stepLadderZdf(st, buf[i], cutoffHz, resonance, drive, sr, mode, oversample2x);
  }
}
