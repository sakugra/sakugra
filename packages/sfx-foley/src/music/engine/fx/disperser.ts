/**
 * Kilohearts / Serum-style Allpass Disperser in Deterministic Float64 (`disperser.ts`).
 *
 * Stacks `stages` (`2..32`, default `16`) of identical 2nd-order RBJ allpass filters around
 * `freqHz` with controllable `pinch` (`Q` in `[0.4..4.0]`). Magnitude response stays flat (`0 dB`),
 * while high-energy transients experience sharp frequency-dependent phase/group delay around
 * `freqHz`, creating that signature liquid, laser-tight modern bass, hyperpop lead, and kick zap.
 *
 * Pure `@sakugra/contracts` `detMath`; zero Node built-in imports.
 */
import {
  SAMPLE_RATE,
  TAU,
  clamp,
  clamp01,
  cos,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';

export interface DisperserParams {
  /** Center dispersion frequency in Hz (`45..4000`, default `240`). */
  readonly freqHz?: number;
  /** Number of cascaded 2nd-order allpass stages (`2..32`, default `16`). */
  readonly stages?: number;
  /** Phase-delay sharpness / Q (`0.4..4.0`, default `1.25`). */
  readonly pinch?: number;
  /** Wet/dry blend `[0..1]` (default `1`). */
  readonly mix?: number;
  /** Slight stereo frequency spread in percent `[0..15]` (default `0` = mono-phase-locked). */
  readonly stereoSpreadPct?: number;
}

interface AllpassCoefs {
  readonly b0: number;
  readonly b1: number;
  readonly b2: number;
  readonly a1: number;
  readonly a2: number;
}

function designAllpass2(freqHz: number, q: number, sr: number): AllpassCoefs {
  const fc = clamp(freqHz, 35, sr * 0.42);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2.0 * clamp(q, 0.35, 6.0));
  const invA0 = 1.0 / (1.0 + alpha);
  const b0 = (1.0 - alpha) * invA0;
  const b1 = (-2.0 * cw) * invA0;
  const b2 = 1.0; // (1 + alpha) / (1 + alpha)
  return { b0, b1, b2, a1: b1, a2: b0 };
}

function applyAllpassCascadeMono(buf: Float64Array, coefs: AllpassCoefs, stages: number, mix: number): void {
  const n = buf.length;
  if (n === 0 || stages <= 0 || mix <= 1e-6) return;
  const z1 = new Float64Array(stages);
  const z2 = new Float64Array(stages);
  const { b0, b1, b2, a1, a2 } = coefs;

  if (mix >= 0.9999) {
    for (let i = 0; i < n; i++) {
      let x = buf[i];
      for (let s = 0; s < stages; s++) {
        const y = b0 * x + z1[s];
        z1[s] = b1 * x - a1 * y + z2[s];
        z2[s] = b2 * x - a2 * y;
        x = y;
      }
      buf[i] = x;
    }
    return;
  }

  const dry = 1.0 - mix;
  for (let i = 0; i < n; i++) {
    const x0 = buf[i];
    let x = x0;
    for (let s = 0; s < stages; s++) {
      const y = b0 * x + z1[s];
      z1[s] = b1 * x - a1 * y + z2[s];
      z2[s] = b2 * x - a2 * y;
      x = y;
    }
    buf[i] = x0 * dry + x * mix;
  }
}

/** Apply a deterministic multi-stage Allpass Disperser in-place to stereo Float64 buffers. */
export function applyDisperserInPlace(
  l: Float64Array,
  r: Float64Array,
  params: Readonly<DisperserParams> = {},
  sr: number = SAMPLE_RATE,
): void {
  const freqHz = clamp(params.freqHz ?? 240, 45, 4000);
  const stages = clamp(Math.round(params.stages ?? 16), 2, 32);
  const pinch = clamp(params.pinch ?? 1.25, 0.4, 4.0);
  const mix = clamp01(params.mix ?? 1.0);
  const spread = clamp(params.stereoSpreadPct ?? 0, 0, 15) * 0.01;

  const cL = designAllpass2(freqHz * (1.0 - spread), pinch, sr);
  const cR = spread > 1e-6 ? designAllpass2(freqHz * (1.0 + spread), pinch, sr) : cL;

  applyAllpassCascadeMono(l, cL, stages, mix);
  applyAllpassCascadeMono(r, cR, stages, mix);
}

/** Builtin Effect adapter (`kind: 'disperser'`). */
export const disperserEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec, sr: number = SAMPLE_RATE): void {
    const p = spec.params;
    applyDisperserInPlace(
      l,
      r,
      {
        freqHz: p.freqHz ?? 240,
        stages: p.stages ?? 16,
        pinch: p.pinch ?? 1.25,
        mix: p.mix ?? 1.0,
        stereoSpreadPct: p.stereoSpreadPct ?? 0,
      },
      sr,
    );
  },
};
