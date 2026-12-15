/**
 * Deterministic Shepard / Barberpole All-Pass Phaser (`barberpolePhaser.ts`).
 *
 * Runs 3 overlapping Hann-windowed quadrature sweep voices spaced 120 deg apart
 * through 4-stage 1st-order all-pass cascades (creating an endlessly rising or
 * falling Shepard sweep illusion) with opposite stereo phase offset and a
 * >= 220 Hz 2nd-order Butterworth Side HPF for lush stereo width above 220 Hz
 * while keeping sub-bass mono.
 *
 * Pure Float64 `detMath` only, closure-free hot loop.
 */
import {
  PI,
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  clamp,
  clamp01,
  cos,
  exp,
  log,
  mod,
  sin,
  tan,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';

export const BARBERPOLE_PHASER_KIND = 'barberpole_phaser' as const;

const VOICES = 3;
const STAGES = 4;
const INV_HANN3_SUM = 1 / 1.5; // sum of 3 Hann windows 120 deg apart is identically 1.5
const MIN_SIDE_HPF_HZ = 220;

export interface BarberpolePhaserOptions {
  /** Sweep cycle rate in Hz (default `0.35`). */
  readonly rateHz?: number;
  /** Sweep direction: `1` for rising, `-1` for falling (default `1`). */
  readonly direction?: number;
  /** Minimum all-pass corner frequency in Hz (default `240`). */
  readonly minHz?: number;
  /** Maximum all-pass corner frequency in Hz (default `4800`). */
  readonly maxHz?: number;
  /** All-pass resonance feedback in `[-0.85, 0.85]` (default `0.55`). */
  readonly feedback?: number;
  /** Phaser wet/notch depth in `[0, 1]` (default `0.85`). */
  readonly depth?: number;
  /** Stereo sweep phase offset in `[0, 1]` (`0.5` = opposite 180 deg offset; default `0.5`). */
  readonly stereoOffset?: number;
  /** Side high-pass cutoff in Hz (enforced `>= 220 Hz`, default `220`). */
  readonly hpfHz?: number;
  /** Initial sweep phase in `[0, 1)` (default `0`). */
  readonly initialPhase?: number;
  /** Sample rate in Hz (default `48000`). */
  readonly sampleRate?: number;
}

/**
 * Apply deterministic Shepard / barberpole all-pass phaser in-place on stereo `(l, r)`.
 */
export function applyBarberpolePhaser(
  l: Float64Array,
  r: Float64Array,
  opts: BarberpolePhaserOptions = {},
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  const sr = opts.sampleRate ?? SAMPLE_RATE;
  const rateHz = clamp(opts.rateHz ?? 0.35, 0.02, 8.0);
  const direction = (opts.direction ?? 1) >= 0 ? 1 : -1;
  const minHz = clamp(opts.minHz ?? 240, MIN_SIDE_HPF_HZ, sr * 0.3);
  const maxHz = clamp(opts.maxHz ?? 4800, minHz + 120, sr * 0.42);
  const feedback = clamp(opts.feedback ?? 0.55, -0.85, 0.85);
  const depth = clamp01(opts.depth ?? 0.85);
  if (depth <= 0) return;

  const stereoOffset = clamp01(opts.stereoOffset ?? 0.5);
  const hpfHz = clamp(Math.max(MIN_SIDE_HPF_HZ, opts.hpfHz ?? MIN_SIDE_HPF_HZ), MIN_SIDE_HPF_HZ, 2000);

  const logSpan = log(maxHz / minHz);
  const halfStereo = 0.5 * stereoOffset;
  const dryScale = 1 - 0.5 * depth;
  const wetScale = 0.5 * depth;
  const piOverSr = PI / sr;

  // 3 voices x 4 all-pass stages per channel
  const stateL = new Float64Array(VOICES * STAGES);
  const stateR = new Float64Array(VOICES * STAGES);
  const fbL = new Float64Array(VOICES);
  const fbR = new Float64Array(VOICES);

  // >= 220 Hz 2nd-order Butterworth HPF on injected Side difference
  const w0 = (TAU * hpfHz) / sr;
  const cw = cos(w0);
  const alphaHp = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alphaHp;
  const b0 = (1 + cw) / (2 * a0);
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alphaHp) / a0;
  let hpZ1 = 0;
  let hpZ2 = 0;

  let basePhase = mod(opts.initialPhase ?? 0, 1);
  const phaseInc = (direction * rateHz) / sr;

  for (let i = 0; i < n; i++) {
    const inL = l[i];
    const inR = r[i];

    let sumL = 0;
    let sumR = 0;

    for (let v = 0; v < VOICES; v++) {
      const voiceOff = v / VOICES;
      const pL = mod(basePhase + halfStereo + voiceOff, 1);
      const pR = mod(basePhase - halfStereo + voiceOff, 1);

      const hannL = 0.5 * (1 - cos(TAU * pL));
      const hannR = 0.5 * (1 - cos(TAU * pR));

      const fcL = minHz * exp(logSpan * pL);
      const fcR = minHz * exp(logSpan * pR);

      const tL = tan(piOverSr * fcL);
      const tR = tan(piOverSr * fcR);
      const apCoeffL = clamp((1 - tL) / (1 + tL), -0.995, 0.995);
      const apCoeffR = clamp((1 - tR) / (1 + tR), -0.995, 0.995);

      const base = v * STAGES;

      let yL = inL + feedback * fbL[v];
      for (let s = 0; s < STAGES; s++) {
        const z = stateL[base + s];
        const out = -apCoeffL * yL + z;
        stateL[base + s] = yL + apCoeffL * out;
        yL = out;
      }
      fbL[v] = yL;
      sumL += yL * hannL * INV_HANN3_SUM;

      let yR = inR + feedback * fbR[v];
      for (let s = 0; s < STAGES; s++) {
        const z = stateR[base + s];
        const out = -apCoeffR * yR + z;
        stateR[base + s] = yR + apCoeffR * out;
        yR = out;
      }
      fbR[v] = yR;
      sumR += yR * hannR * INV_HANN3_SUM;
    }

    const phasedL = inL * dryScale + sumL * wetScale;
    const phasedR = inR * dryScale + sumR * wetScale;

    const midOut = 0.5 * (phasedL + phasedR);
    const sideIn = 0.5 * (inL - inR);
    const sideDelta = 0.5 * (phasedL - phasedR) - sideIn;

    const hpSide = b0 * sideDelta + hpZ1;
    hpZ1 = b1 * sideDelta - a1 * hpSide + hpZ2;
    hpZ2 = b2 * sideDelta - a2 * hpSide;

    const totalSide = sideIn + hpSide;
    l[i] = midOut + totalSide;
    r[i] = midOut - totalSide;

    basePhase += phaseInc;
    if (basePhase >= 1) basePhase -= 1;
    else if (basePhase < 0) basePhase += 1;
  }
}

export const barberpolePhaserEffect: Effect & { readonly kind: typeof BARBERPOLE_PHASER_KIND } = {
  kind: BARBERPOLE_PHASER_KIND,
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    applyBarberpolePhaser(l, r, {
      rateHz: p.rateHz,
      direction: p.direction,
      minHz: p.minHz,
      maxHz: p.maxHz,
      feedback: p.feedback,
      depth: p.depth ?? p.mix,
      stereoOffset: p.stereoOffset,
      hpfHz: p.hpfHz,
      initialPhase: p.initialPhase,
    });
  },
};
