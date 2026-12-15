/**
 * 3-band Linkwitz-Riley LR4 upward + downward "OTT" multiband compressor in Float64 (`ott.ts`).
 *
 * - Phase-coherent 3-band LR4 split (default `88 Hz` / `2.5 kHz`, `dsp/lr4.ts`).
 * - Wet/dry `depth` blends against the *all-pass band sum* (`low + mid + high`), not the raw
 *   input, so partial depth never comb-filters around the crossovers.
 * - Per-band independent downward/upward thresholds & ratios (fall back to the shared values).
 * - `-55 dB` upward noise-gate floor: below `floorDb` all lift (upward boost + makeup) is gated
 *   out over a 12 dB ramp, so silent tails stay exactly unity instead of being pumped up.
 * - Stereo-linked peak detection, `timeScale`-scaled attack/release per band.
 *
 * `multibandOtt.ts` (`'multiband_ott'`) delegates to the same core with its legacy defaults.
 * Mirrors the canonical Faust reference `faust/ott3band.dsp`.
 */
import {
  SAMPLE_RATE,
  clamp,
  clamp01,
  exp,
  log,
  pow,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';
import { createLr4ThreeBandState, stepLr4ThreeBand } from '../dsp/lr4.ts';

const DB_PER_LN = 20 / 2.302585092994046;

export interface OttBandParams {
  readonly downThreshDb?: number;
  readonly downRatio?: number;
  readonly upThreshDb?: number;
  readonly upRatio?: number;
  /** Band makeup gain in dB (gated with the upward lift below `floorDb`). */
  readonly gainDb?: number;
}

export interface OttParams {
  /** Wet/dry blend `[0..1]` against the all-pass band sum (default `1`). */
  readonly depth?: number;
  /** Low/Mid LR4 crossover in Hz (default `88`). */
  readonly lowMidHz?: number;
  /** Mid/High LR4 crossover in Hz (default `2500`). */
  readonly midHighHz?: number;
  /** Shared downward threshold dBFS (default `-18`). */
  readonly downThreshDb?: number;
  /** Shared downward ratio `>= 1` (default `4`). */
  readonly downRatio?: number;
  /** Shared upward threshold dBFS (default `-34`). */
  readonly upThreshDb?: number;
  /** Shared upward ratio `>= 1` (default `3`). */
  readonly upRatio?: number;
  /** Upward boost cap in dB (default `12`). */
  readonly maxUpBoostDb?: number;
  /** Upward noise-gate floor in dBFS (default `-55`). */
  readonly floorDb?: number;
  /** Envelope time scale `[0.25..4]` (default `1`). */
  readonly timeScale?: number;
  readonly low?: OttBandParams;
  readonly mid?: OttBandParams;
  readonly high?: OttBandParams;
  /** Output trim in dB on the wet path (default `0`). */
  readonly outGainDb?: number;
}

interface BandCore {
  env: number;
  readonly atk: number;
  readonly rel: number;
  readonly downThreshDb: number;
  readonly downSlope: number;
  readonly upThreshDb: number;
  readonly upSlope: number;
  readonly makeupDb: number;
}

function makeBand(
  b: OttBandParams | undefined,
  shared: OttParams,
  atkMs: number,
  relMs: number,
  defaultGainDb: number,
  sr: number,
): BandCore {
  const downThreshDb = clamp(b?.downThreshDb ?? shared.downThreshDb ?? -18, -60, 0);
  const downRatio = clamp(b?.downRatio ?? shared.downRatio ?? 4, 1, 20);
  const upThreshDb = clamp(b?.upThreshDb ?? shared.upThreshDb ?? -34, -72, downThreshDb);
  const upRatio = clamp(b?.upRatio ?? shared.upRatio ?? 3, 1, 16);
  return {
    env: 0,
    atk: 1 - exp(-1 / Math.max(1, atkMs * 0.001 * sr)),
    rel: 1 - exp(-1 / Math.max(1, relMs * 0.001 * sr)),
    downThreshDb,
    downSlope: 1 - 1 / downRatio,
    upThreshDb,
    upSlope: 1 - 1 / upRatio,
    makeupDb: clamp(b?.gainDb ?? defaultGainDb, -24, 24),
  };
}

function bandGain(b: BandCore, level: number, maxUpDb: number, floorDb: number): number {
  b.env += (level - b.env) * (level > b.env ? b.atk : b.rel);
  const lvlDb = b.env > 1e-9 ? log(b.env) * DB_PER_LN : -180;
  const gate = clamp01((lvlDb - floorDb) / 12);
  let gDb: number;
  if (lvlDb > b.downThreshDb) {
    gDb = -(lvlDb - b.downThreshDb) * b.downSlope + b.makeupDb * gate;
  } else if (lvlDb < b.upThreshDb) {
    gDb = (Math.min(maxUpDb, (b.upThreshDb - lvlDb) * b.upSlope) + b.makeupDb) * gate;
  } else {
    gDb = b.makeupDb * gate;
  }
  return gDb === 0 ? 1 : pow(10, gDb / 20);
}

/** Per-band makeup defaults; `multibandOtt.ts` passes its legacy `1.5 / 0.5 / 2.0` here. */
export interface OttMakeupDefaults {
  readonly low: number;
  readonly mid: number;
  readonly high: number;
}

/** Apply the 3-band OTT core in place to stereo Float64 buffers. */
export function applyOttInPlace(
  l: Float64Array,
  r: Float64Array,
  params: OttParams = {},
  sr = SAMPLE_RATE,
  makeup: OttMakeupDefaults = { low: 0, mid: 0, high: 0 },
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;
  const depth = clamp01(params.depth ?? 1);
  if (depth <= 1e-6) return;
  const dry = 1 - depth;

  const lowMidHz = clamp(params.lowMidHz ?? 88, 40, 800);
  const midHighHz = clamp(params.midHighHz ?? 2500, 1000, 12000);
  const maxUpDb = clamp(params.maxUpBoostDb ?? 12, 0, 24);
  const floorDb = clamp(params.floorDb ?? -55, -96, -24);
  const ts = clamp(params.timeScale ?? 1, 0.25, 4);
  const outLin = pow(10, clamp(params.outGainDb ?? 0, -24, 24) / 20);

  const xL = createLr4ThreeBandState(lowMidHz, midHighHz, sr);
  const xR = createLr4ThreeBandState(lowMidHz, midHighHz, sr);
  const bLo = makeBand(params.low, params, 14 * ts, 120 * ts, makeup.low, sr);
  const bMi = makeBand(params.mid, params, 8 * ts, 80 * ts, makeup.mid, sr);
  const bHi = makeBand(params.high, params, 4 * ts, 55 * ts, makeup.high, sr);

  for (let i = 0; i < n; i++) {
    stepLr4ThreeBand(xL, l[i]);
    stepLr4ThreeBand(xR, r[i]);
    const gLo = bandGain(bLo, Math.max(Math.abs(xL.low), Math.abs(xR.low)), maxUpDb, floorDb);
    const gMi = bandGain(bMi, Math.max(Math.abs(xL.mid), Math.abs(xR.mid)), maxUpDb, floorDb);
    const gHi = bandGain(bHi, Math.max(Math.abs(xL.high), Math.abs(xR.high)), maxUpDb, floorDb);
    // Per-band blend == dry * (lo + mid + hi) + depth * wet: phase-aligned all-pass dry path.
    const kLo = dry + depth * gLo * outLin;
    const kMi = dry + depth * gMi * outLin;
    const kHi = dry + depth * gHi * outLin;
    l[i] = xL.low * kLo + xL.mid * kMi + xL.high * kHi;
    r[i] = xR.low * kLo + xR.mid * kMi + xR.high * kHi;
  }
}

function bandFrom(p: Readonly<Record<string, number>>, prefix: 'low' | 'mid' | 'high'): OttBandParams {
  return {
    downThreshDb: p[`${prefix}DownThreshDb`],
    downRatio: p[`${prefix}DownRatio`],
    upThreshDb: p[`${prefix}UpThreshDb`],
    upRatio: p[`${prefix}UpRatio`],
    gainDb: p[`${prefix}GainDb`],
  };
}

/** Registry adapter (`'ott'`): flat params, per-band keys like `lowDownThreshDb`, `highUpRatio`, `midGainDb`. */
export const ottEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    applyOttInPlace(l, r, {
      depth: p.depth,
      lowMidHz: p.lowMidHz,
      midHighHz: p.midHighHz,
      downThreshDb: p.downThreshDb,
      downRatio: p.downRatio,
      upThreshDb: p.upThreshDb,
      upRatio: p.upRatio,
      maxUpBoostDb: p.maxUpBoostDb,
      floorDb: p.floorDb,
      timeScale: p.timeScale,
      outGainDb: p.outGainDb,
      low: bandFrom(p, 'low'),
      mid: bandFrom(p, 'mid'),
      high: bandFrom(p, 'high'),
    });
  },
};
