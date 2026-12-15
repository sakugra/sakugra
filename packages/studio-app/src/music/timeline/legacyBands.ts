/**
 * Legacy 5-band per-frame adapter (`toLegacyBands`) derived cleanly from compiled `Timeline`
 * signals and events so older visual scripts remain functional without re-analyzing audio.
 */
import { clamp01, exp, type Timeline } from '@sakugra/contracts';
import { createTimelineQuery } from './query.ts';

export interface LegacyFrameBand {
  readonly frame: number;
  readonly sub: number;
  readonly low: number;
  readonly mid: number;
  readonly high: number;
  readonly energy: number;
}

/**
 * Derive a deterministic per-frame 5-band array (`sub`, `low`, `mid`, `high`, `energy` in `0..1`)
 * of length `tl.clock.totalFrames` from `Timeline` signals and events.
 */
export function toLegacyBands(tl: Timeline): LegacyFrameBand[] {
  const totalFrames = Math.max(0, tl.clock.totalFrames);
  const q = createTimelineQuery(tl);

  const subEvt = new Float64Array(totalFrames);
  const lowEvt = new Float64Array(totalFrames);
  const midEvt = new Float64Array(totalFrames);
  const highEvt = new Float64Array(totalFrames);
  const vacuumMask = new Uint8Array(totalFrames);

  for (let i = 0; i < tl.events.length; i++) {
    const ev = tl.events[i];
    const startF = Math.max(0, ev.frame);
    if (startF >= totalFrames) continue;
    const durFrames = Math.max(1, Math.ceil(ev.dur / tl.clock.samplesPerFrame));
    const endF = Math.min(totalFrames, startF + durFrames);
    const velNorm = clamp01(ev.vel / 127);

    if (ev.type === 'vacuum') {
      for (let f = startF; f < endF; f++) vacuumMask[f] = 1;
      continue;
    }

    if (ev.type === 'impact') {
      const span = Math.min(totalFrames, startF + Math.max(durFrames, 24));
      for (let f = startF; f < span; f++) {
        const dt = f - startF;
        const decay = exp(-dt / 8);
        subEvt[f] = Math.max(subEvt[f], velNorm * decay);
        lowEvt[f] = Math.max(lowEvt[f], velNorm * decay * 0.9);
        midEvt[f] = Math.max(midEvt[f], velNorm * exp(-dt / 5) * 0.85);
        highEvt[f] = Math.max(highEvt[f], velNorm * exp(-dt / 4));
      }
      continue;
    }

    if (ev.type === 'riser') {
      const len = Math.max(1, endF - startF);
      for (let f = startF; f < endF; f++) {
        const u = (f - startF) / len;
        midEvt[f] = Math.max(midEvt[f], velNorm * u * 0.5);
        highEvt[f] = Math.max(highEvt[f], velNorm * u * 0.85);
      }
      continue;
    }

    if (ev.type === 'kick' || ev.type === 'bass') {
      const span = Math.min(totalFrames, startF + Math.max(4, Math.min(durFrames, 12)));
      for (let f = startF; f < span; f++) {
        const decay = exp(-(f - startF) / 4);
        subEvt[f] = Math.max(subEvt[f], velNorm * decay);
        lowEvt[f] = Math.max(lowEvt[f], velNorm * decay * 0.85);
      }
      continue;
    }

    if (ev.type === 'snare' || ev.type === 'hats') {
      const span = Math.min(totalFrames, startF + Math.max(2, Math.min(durFrames, 6)));
      for (let f = startF; f < span; f++) {
        const decay = exp(-(f - startF) / 2.5);
        highEvt[f] = Math.max(highEvt[f], velNorm * decay);
        if (ev.type === 'snare') midEvt[f] = Math.max(midEvt[f], velNorm * decay * 0.7);
      }
      continue;
    }

    // Melodic / harmonic events (`lead`, `support`, `chord`, `pad`, etc.)
    for (let f = startF; f < endF; f++) {
      const decay = exp(-(f - startF) / Math.max(6, durFrames * 0.6));
      lowEvt[f] = Math.max(lowEvt[f], velNorm * decay * 0.35);
      midEvt[f] = Math.max(midEvt[f], velNorm * decay * 0.75);
      highEvt[f] = Math.max(highEvt[f], velNorm * decay * 0.4);
    }
  }

  const out = new Array<LegacyFrameBand>(totalFrames);
  const hasDuck = Boolean(tl.signals.channels.duck);

  for (let f = 0; f < totalFrames; f++) {
    if (vacuumMask[f] === 1) {
      out[f] = { frame: f, sub: 0, low: 0, mid: 0, high: 0, energy: 0 };
      continue;
    }
    const tension = q.sig('tension', f);
    const duck = hasDuck ? q.sig('duck', f) : 1;
    const drumsRms = q.sig('drums.rms', f);
    const bassRms = q.sig('bass.rms', f);
    const musicRms = q.sig('music.rms', f);
    const foleyRms = q.sig('foley.rms', f);

    const sub = clamp01(Math.max(subEvt[f], bassRms * 0.9, drumsRms * 0.8) * duck);
    const low = clamp01(Math.max(lowEvt[f], bassRms * 0.8 + musicRms * 0.25, drumsRms * 0.7) * duck);
    const mid = clamp01(Math.max(midEvt[f], musicRms * 0.85 + tension * 0.15) * duck);
    const high = clamp01(Math.max(highEvt[f], foleyRms * 0.85 + musicRms * 0.3) * duck);
    const energy = clamp01((sub * 0.25 + low * 0.25 + mid * 0.3 + high * 0.2) * (0.65 + 0.35 * tension));

    out[f] = { frame: f, sub, low, mid, high, energy };
  }

  return out;
}
