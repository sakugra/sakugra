/**
 * Timeline signal encoding and post-render measured RMS attachment (`attachMeasuredSignals`).
 *
 * Uses fixed-reference RMS encoding `clamp(round(((20 * log10(max(rms, 1e-12)) + 48) / 48) * 65535), 0, 65535)`
 * computed strictly with `detMath.log` so loud edits never rescale quiet frames and outputs remain bit-identical.
 */
import {
  clamp,
  log as detLog,
  validateTimeline,
  type Timeline,
  type TimelineMerkle,
  type TimelineProvenanceAsset,
  type TimelineRenders,
  type TimelineSignalChannel,
} from '@sakugra/contracts';

const LN10 = 2.302585092994046;

/** Encode a normalized `0..1` value into `u16` (`0..65535`). */
export function encodeNormU16(v: number): number {
  const safe = v === v ? v : 0;
  return clamp(Math.round(clamp(safe, 0, 1) * 65535), 0, 65535);
}

/**
 * Encode linear RMS (`>= 0`) into `u16` (`0..65535`) on a fixed `-48..0 dBFS` reference scale
 * using `detMath.log` only.
 */
export function encodeRmsU16(rms: number): number {
  const safe = rms === rms && rms > 0 ? rms : 0;
  const clamped = Math.max(safe, 1e-12);
  const log10Val = detLog(clamped) / LN10;
  return clamp(Math.round(((20 * log10Val + 48) / 48) * 65535), 0, 65535);
}

/** Attach measured per-frame stem RMS channels, render metadata, and bar Merkle root to a draft `Timeline`. */
export function attachMeasuredSignals(
  tl: Timeline,
  measuredChannels: Readonly<Record<string, Float64Array | Float32Array | readonly number[]>>,
  renders: TimelineRenders,
  merkle: TimelineMerkle,
  provenanceAssets?: readonly TimelineProvenanceAsset[],
): Timeline {
  const totalFrames = tl.clock.totalFrames;
  const nextChannels: Record<string, TimelineSignalChannel> = { ...tl.signals.channels };

  const names = Object.keys(measuredChannels).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (let i = 0; i < names.length; i++) {
    const key = names[i];
    const src = measuredChannels[key];
    const data = new Array<number>(totalFrames);
    for (let f = 0; f < totalFrames; f++) {
      data[f] = f < src.length ? encodeRmsU16(src[f]) : 0;
    }
    nextChannels[key] = { source: 'measured', data };
  }

  const finalized: Timeline = {
    ...tl,
    signals: {
      encoding: 'u16',
      channels: nextChannels,
    },
    renders,
    merkle,
    provenance: provenanceAssets
      ? {
          ...tl.provenance,
          assets: [...provenanceAssets],
        }
      : tl.provenance,
  };

  const errors = validateTimeline(finalized);
  if (errors.length > 0) {
    throw new Error(`attachMeasuredSignals: invalid timeline: ${errors.join('; ')}`);
  }
  return finalized;
}
