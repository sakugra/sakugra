/**
 * Legacy-default 3-band upward + downward multiband OTT (`multibandOtt.ts`, `'multiband_ott'`).
 *
 * Thin wrapper over the shared `ott.ts` core (phase-coherent LR4 split, all-pass-aligned dry path,
 * gated upward lift) keeping the original Wave M1 draft defaults: `200 Hz` / `2.5 kHz` crossovers,
 * `depth 0.45`, `-66 dB` floor and `1.5 / 0.5 / 2.0 dB` band makeup.
 * Mirrors the canonical Faust reference `faust/ott3band.dsp`.
 */
import { SAMPLE_RATE, type Effect, type EffectSpec } from '@sakugra/contracts';
import { applyOttInPlace } from './ott.ts';

export interface MultibandOttParams {
  /** Wet/dry blend `[0..1]` (default `0.45`). */
  readonly depth?: number;
  /** Low/Mid LR4 crossover frequency in Hz (default `200`). */
  readonly lowMidHz?: number;
  /** Mid/High LR4 crossover frequency in Hz (default `2500`). */
  readonly midHighHz?: number;
  /** Downward compression threshold in dBFS (default `-18`). */
  readonly downThreshDb?: number;
  /** Downward ratio `>= 1` (default `4.0`). */
  readonly downRatio?: number;
  /** Upward compression threshold in dBFS (default `-34`). */
  readonly upThreshDb?: number;
  /** Upward ratio `>= 1` (default `3.0`). */
  readonly upRatio?: number;
  /** Maximum upward boost cap in dB (default `12`). */
  readonly maxUpBoostDb?: number;
  /** Noise floor gate in dBFS below which upward lift fades out (default `-66`). */
  readonly floorDb?: number;
  /** Envelope time scale `[0.25..4]` (default `1.0`). */
  readonly timeScale?: number;
  /** Per-band makeup gains in dB (`lowGainDb`, `midGainDb`, `highGainDb`). */
  readonly lowGainDb?: number;
  readonly midGainDb?: number;
  readonly highGainDb?: number;
  /** Output trim in dB (default `0`). */
  readonly outGainDb?: number;
}

/** Apply deterministic 3-band OTT multiband dynamics in place to stereo Float64 buffers. */
export function applyMultibandOttInPlace(
  l: Float64Array,
  r: Float64Array,
  params: MultibandOttParams = {},
  sr = SAMPLE_RATE,
): void {
  applyOttInPlace(
    l,
    r,
    {
      depth: params.depth ?? 0.45,
      lowMidHz: params.lowMidHz ?? 200,
      midHighHz: params.midHighHz,
      downThreshDb: params.downThreshDb,
      downRatio: params.downRatio,
      upThreshDb: params.upThreshDb,
      upRatio: params.upRatio,
      maxUpBoostDb: params.maxUpBoostDb,
      floorDb: params.floorDb ?? -66,
      timeScale: params.timeScale,
      outGainDb: params.outGainDb,
    },
    sr,
    { low: params.lowGainDb ?? 1.5, mid: params.midGainDb ?? 0.5, high: params.highGainDb ?? 2.0 },
  );
}

export const multibandOttEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    applyMultibandOttInPlace(l, r, {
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
      lowGainDb: p.lowGainDb,
      midGainDb: p.midGainDb,
      highGainDb: p.highGainDb,
      outGainDb: p.outGainDb,
    });
  },
};
