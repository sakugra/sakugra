/**
 * Aggressive 4x/8x Kaiser-polyphase oversampled Float64 distortion (`saturate.ts`).
 *
 * Modes (all unity small-signal slope except `sine_fold` = pi/2 and `rectify`):
 *  - `'soft_adaa2'`: algebraic sigmoid `z / sqrt(1 + z^2)` with 2nd-order antiderivative
 *    anti-aliasing (1 high-rate sample of delay, matched on the dry path)
 *  - `'hard_clip'`: `clamp(z, -1, 1)`
 *  - `'asym_diode'`: `1 - e^-z` (z >= 0) / `-0.5 (1 - e^2z)` (z < 0), even harmonics + DC blocker
 *  - `'wavefold'`: triangle fold into `[-1, 1]` (period 4)
 *  - `'sine_fold'`: `sin(pi/2 * z)`
 *  - `'rectify'`: full-wave rectified sigmoid `|z / sqrt(1 + z^2)|` (octave-up) + DC blocker
 *
 * Parallel `mix` happens at the high rate against the identically interpolated dry signal, so the
 * dry and wet paths share the same linear-phase filters and group delay (comb-free). The fixed
 * round-trip latency (`OVERSAMPLE_TAPS_PER_PHASE` base samples) is removed by flushing, so the
 * output stays sample-aligned with the input timeline. Optional `dampHz` applies a 2nd-order
 * Butterworth LPF to the wet path after clipping (at the high rate) to tame fizz.
 */
import {
  HALF_PI,
  PI,
  SAMPLE_RATE,
  clamp,
  clamp01,
  exp,
  log,
  pow,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';
import { designButterworth2, stepBiquad } from '../dsp/lr4.ts';
import { createPolyphaseOversampler, oversampleDown, oversampleUp } from '../dsp/oversample.ts';

export const SATURATE_MODES = ['soft_adaa2', 'hard_clip', 'asym_diode', 'wavefold', 'sine_fold', 'rectify'] as const;
export type SaturateMode = (typeof SATURATE_MODES)[number];

export interface SaturateParams {
  /** Shaper (default `'soft_adaa2'`). */
  readonly mode?: SaturateMode;
  /** Pre-shaper drive in dB `[-24..48]` (default `12`). */
  readonly driveDb?: number;
  /** Oversampling factor `4 | 8` (default `4`). */
  readonly oversample?: 4 | 8;
  /** Parallel wet/dry blend `[0..1]` (default `1`). */
  readonly mix?: number;
  /** Output trim in dB `[-48..24]` (default `0`). */
  readonly outGainDb?: number;
  /** Post-clip HF damping LPF in Hz on the wet path (`0`/omitted = off). */
  readonly dampHz?: number;
}

const ADAA_EPS = 1e-4;

function sigmoid(z: number): number {
  return z / Math.sqrt(1 + z * z);
}
function sigmoidF1(z: number): number {
  return Math.sqrt(1 + z * z);
}
function sigmoidF2(z: number): number {
  const r = Math.sqrt(1 + z * z);
  const a = Math.abs(z);
  const asinh = log(a + r);
  return 0.5 * (z * r + (z < 0 ? -asinh : asinh));
}

/** Memoryless shaper `f(z)` for every mode (`soft_adaa2` returns the raw sigmoid). */
export function evalSaturateShape(mode: SaturateMode, z: number): number {
  switch (mode) {
    case 'hard_clip':
      return z > 1 ? 1 : z < -1 ? -1 : z;
    case 'asym_diode':
      return z >= 0 ? 1 - exp(-z) : -0.5 * (1 - exp(2 * z));
    case 'wavefold': {
      const t = (z + 1) * 0.25;
      return 4 * Math.abs(t - Math.floor(t + 0.5)) - 1;
    }
    case 'sine_fold':
      return sin(HALF_PI * z);
    case 'rectify':
      return Math.abs(sigmoid(z));
    default:
      return sigmoid(z);
  }
}

interface Adaa2State {
  z1: number;
  z2: number;
  f2z1: number;
  dPrev: number;
}

function d1(a: number, b: number, f2a: number, f2b: number): number {
  const dx = a - b;
  return Math.abs(dx) > ADAA_EPS ? (f2a - f2b) / dx : sigmoidF1(0.5 * (a + b));
}

/** 2nd-order ADAA of the algebraic sigmoid (Bilbao/Esqueda/Parker/Valimaki 2017). */
function stepAdaa2(st: Adaa2State, z0: number): number {
  const f2z0 = sigmoidF2(z0);
  const d0 = d1(z0, st.z1, f2z0, st.f2z1);
  const dz = z0 - st.z2;
  let y: number;
  if (Math.abs(dz) > ADAA_EPS) {
    y = (2 * (d0 - st.dPrev)) / dz;
  } else {
    const xbar = 0.5 * (z0 + st.z2);
    const delta = xbar - st.z1;
    y = Math.abs(delta) > ADAA_EPS
      ? (2 / delta) * (sigmoidF1(xbar) + (st.f2z1 - sigmoidF2(xbar)) / delta)
      : sigmoid(0.5 * (xbar + st.z1));
  }
  st.z2 = st.z1;
  st.z1 = z0;
  st.f2z1 = f2z0;
  st.dPrev = d0;
  return y;
}

function saturateChannel(
  buf: Float64Array,
  mode: SaturateMode,
  g: number,
  factor: number,
  mix: number,
  outLin: number,
  dampHz: number,
  sr: number,
): void {
  const n = buf.length;
  const os = createPolyphaseOversampler(factor);
  const L = os.factor;
  const lat = os.latency;
  const up = new Float64Array(L);
  const blk = new Float64Array(L);
  const dry = 1 - mix;
  const soft = mode === 'soft_adaa2';
  const adaa: Adaa2State = { z1: 0, z2: 0, f2z1: 0, dPrev: sigmoidF1(0) };
  let dryHold = 0;
  const dampC = dampHz > 0 ? designButterworth2('lp', dampHz, sr * L) : null;
  const dampS = { z1: 0, z2: 0 };
  const dcBlock = mode === 'asym_diode' || mode === 'rectify';
  const dcR = 1 - (2 * PI * 5) / sr;
  let dcX = 0;
  let dcY = 0;

  for (let i = 0; i < n + lat; i++) {
    oversampleUp(os, i < n ? buf[i] : 0, up);
    for (let p = 0; p < L; p++) {
      let d = up[p];
      const z = d * g;
      let w: number;
      if (soft) {
        w = stepAdaa2(adaa, z);
        const prev = dryHold;
        dryHold = d;
        d = prev;
      } else {
        w = evalSaturateShape(mode, z);
      }
      if (dampC !== null) w = stepBiquad(dampS, dampC, w);
      blk[p] = d * dry + w * mix;
    }
    let y = oversampleDown(os, blk) * outLin;
    if (dcBlock) {
      const hp = y - dcX + dcR * dcY;
      dcX = y;
      dcY = hp;
      y = hp;
    }
    if (i >= lat) buf[i - lat] = y;
  }
}

/** Apply oversampled distortion in place to stereo Float64 buffers (latency-compensated). */
export function applySaturateInPlace(
  l: Float64Array,
  r: Float64Array,
  params: SaturateParams = {},
  sr = SAMPLE_RATE,
): void {
  const mix = clamp01(params.mix ?? 1);
  if (mix <= 0) return;
  const mode: SaturateMode = SATURATE_MODES.includes(params.mode as SaturateMode) ? (params.mode as SaturateMode) : 'soft_adaa2';
  const g = pow(10, clamp(params.driveDb ?? 12, -24, 48) / 20);
  const factor = params.oversample === 8 ? 8 : 4;
  const outLin = pow(10, clamp(params.outGainDb ?? 0, -48, 24) / 20);
  const dampHz = params.dampHz !== undefined && params.dampHz > 0 ? params.dampHz : 0;
  if (l.length > 0) saturateChannel(l, mode, g, factor, mix, outLin, dampHz, sr);
  if (r.length > 0) saturateChannel(r, mode, g, factor, mix, outLin, dampHz, sr);
}

/** Registry adapter (`'saturate'`): numeric `mode` indexes `SATURATE_MODES`; `oversample >= 8` selects 8x. */
export const saturateEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    const idx = clamp(Math.round(p.mode ?? 0), 0, SATURATE_MODES.length - 1);
    applySaturateInPlace(l, r, {
      mode: SATURATE_MODES[idx],
      driveDb: p.driveDb,
      oversample: (p.oversample ?? 4) >= 8 ? 8 : 4,
      mix: p.mix,
      outGainDb: p.outGainDb,
      dampHz: p.dampHz,
    });
  },
};
