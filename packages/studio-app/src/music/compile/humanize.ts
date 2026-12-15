/**
 * Identity-keyed deterministic humanization for Sakugra Music.
 *
 * Applies `swingPct` (fixed odd-16th delay `(pct - 50) / 100 * 480` ticks), `pocketUs`,
 * and `sigmaUs` (plus optional v2 band-correlated jitter `pocket + shared(bar, tick) +
 * own(track, bar, step)`, zeroed on drop downbeat and capped `<= 15 ms`) strictly using
 * `deriveMusicSeed` and `Xoshiro128` so editing one bar never shifts another bar.
 */
import {
  PPQ,
  SAMPLE_RATE,
  Xoshiro128,
  clamp,
  deriveMusicSeed,
  type CompiledNote,
  type TempoSeg,
  type Track,
} from '@sakugra/contracts';
import type { RawExpandedNote } from './expandPatterns.ts';

const MAX_CORRELATED_OFFSET_US = 15_000;
const DEFAULT_SHARED_SIGMA_US = 3_000;
const MAX_OWN_KICK_BASS_US = 1_000;
const MAX_OWN_OTHER_US = 2_000;

export interface HumanizeTrackOptions {
  readonly seed: number;
  readonly salt: string;
  readonly tempo: readonly TempoSeg[];
  readonly totalSamples: number;
  /** Enable v2 correlated band jitter (`offset = pocket + shared(bar, tick) + own(track, bar, step)`). Default `false` (v1 byte-exact). */
  readonly correlatedJitter?: boolean;
  /** Exact drop downbeat tick where both `shared` and `own` jitter are forced to `0`. */
  readonly dropDownbeatTick?: number;
  /** Shared band value-noise sigma in microseconds (default `3000` = 3 ms). */
  readonly sharedSigmaUs?: number;
}

function lookupSpqSamples(tempo: readonly TempoSeg[], tick: number): number {
  let seg = tempo[0];
  for (let i = 1; i < tempo.length; i++) {
    if (tempo[i].tick <= tick) seg = tempo[i];
    else break;
  }
  return Math.round(seg.spq[0] / seg.spq[1]);
}

/**
 * Compute 16th-note swing delay in ticks (§4.1 #9):
 * delays ONLY odd 16ths by `(pct - 50) / 100 * 480` ticks.
 * `swingPct === 0` (straight/off) and `swingPct === 50` (50% straight) return `0`.
 */
export function computeSwingShiftTicks(tickInBar: number, swingPct: number): number {
  if (swingPct === 0 || swingPct === 50) return 0;
  const sixteenthTicks = PPQ / 4; // 240 ticks
  const sixteenthPos = Math.round(tickInBar / sixteenthTicks);
  const isExactSixteenth = tickInBar === sixteenthPos * sixteenthTicks;
  const isOddSixteenth = isExactSixteenth && sixteenthPos % 2 === 1;
  if (!isOddSixteenth) return 0;

  const pct = clamp(swingPct, 0, 100);
  return ((pct - 50) / 100) * (PPQ / 2); // (pct - 50) / 100 * 480 ticks
}

function computeSwingShiftSamples(note: RawExpandedNote, track: Track, tempo: readonly TempoSeg[]): number {
  const shiftTicks = computeSwingShiftTicks(note.tickInBar, track.swingPct);
  if (shiftTicks === 0) return 0;
  const spqSamples = lookupSpqSamples(tempo, note.startTick);
  return Math.round((shiftTicks * spqSamples) / PPQ);
}

/** Smooth bar-local shared value noise across `(bar, tickInBar)` with sigma `sharedSigmaUs`. */
function sampleSharedBandJitterUs(
  salt: string,
  seed: number,
  bar: number,
  tickInBar: number,
  sharedSigmaUs: number,
): number {
  if (sharedSigmaUs <= 0) return 0;
  const knot0 = Math.floor(tickInBar / PPQ);
  const knot1 = knot0 + 1;
  const frac = (tickInBar - knot0 * PPQ) / PPQ;

  const drawKnot = (k: number): number => {
    const s = deriveMusicSeed({
      salt,
      seed,
      trackId: '__band__',
      bar,
      step: k,
      purpose: 'band_timing',
    });
    const rng = new Xoshiro128(s);
    // Bounded 3-uniform sum: mean 0, std 1, range [-3, +3]
    return (rng.nextFloat() + rng.nextFloat() + rng.nextFloat() - 1.5) * 2;
  };

  const z0 = drawKnot(knot0);
  const z = frac === 0 ? z0 : z0 + (drawKnot(knot1) - z0) * frac;
  return clamp(z * sharedSigmaUs, -9_000, 9_000);
}

/**
 * Humanize raw expanded notes for a single track into sorted `CompiledNote[]`.
 * Uses zero call-order-dependent randomness; every note's timing jitter and voice seed
 * depend solely on its own musical identity coordinates.
 */
export function humanizeTrackNotes(
  notes: readonly RawExpandedNote[],
  track: Track,
  opts: HumanizeTrackOptions,
): CompiledNote[] {
  const out: CompiledNote[] = [];
  const pocketSamples = track.pocketUs !== 0 ? Math.round((track.pocketUs * SAMPLE_RATE) / 1_000_000) : 0;
  const useCorrelated = opts.correlatedJitter === true;
  const sharedSigmaUs = opts.sharedSigmaUs ?? DEFAULT_SHARED_SIGMA_US;
  const isKickOrBass = track.mixRole === 'kick' || track.mixRole === 'bass';
  const maxOwnUs = isKickOrBass ? MAX_OWN_KICK_BASS_US : MAX_OWN_OTHER_US;

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const swingSamples = computeSwingShiftSamples(n, track, opts.tempo);

    let timingOffsetSamples = 0;
    if (useCorrelated) {
      const isDropDownbeat =
        opts.dropDownbeatTick !== undefined && n.startTick === opts.dropDownbeatTick;
      let sharedUs = 0;
      let ownUs = 0;
      if (!isDropDownbeat) {
        sharedUs = sampleSharedBandJitterUs(opts.salt, opts.seed, n.bar, n.tickInBar, sharedSigmaUs);
        if (track.sigmaUs > 0) {
          const timingSeed = deriveMusicSeed({
            salt: opts.salt,
            seed: opts.seed,
            trackId: track.id,
            bar: n.bar,
            step: n.step,
            purpose: 'timing',
          });
          const rng = new Xoshiro128(timingSeed);
          const z = (rng.nextFloat() + rng.nextFloat() + rng.nextFloat() - 1.5) * 2;
          const effSigma = Math.min(track.sigmaUs, maxOwnUs / 2);
          ownUs = clamp(z * effSigma, -maxOwnUs, maxOwnUs);
        }
      }
      const totalUs = clamp(
        track.pocketUs + sharedUs + ownUs,
        -MAX_CORRELATED_OFFSET_US,
        MAX_CORRELATED_OFFSET_US,
      );
      timingOffsetSamples = Math.round((totalUs * SAMPLE_RATE) / 1_000_000);
    } else {
      let jitterSamples = 0;
      if (track.sigmaUs > 0) {
        const timingSeed = deriveMusicSeed({
          salt: opts.salt,
          seed: opts.seed,
          trackId: track.id,
          bar: n.bar,
          step: n.step,
          purpose: 'timing',
        });
        const rng = new Xoshiro128(timingSeed);
        // Bounded 3-uniform sum: mean 0, variance 1, range [-3, +3] sigma
        const z = (rng.nextFloat() + rng.nextFloat() + rng.nextFloat() - 1.5) * 2;
        jitterSamples = Math.round((z * track.sigmaUs * SAMPLE_RATE) / 1_000_000);
      }
      timingOffsetSamples = pocketSamples + jitterSamples;
    }

    const voiceSeed = deriveMusicSeed({
      salt: opts.salt,
      seed: opts.seed,
      trackId: track.id,
      bar: n.bar,
      step: n.step,
      purpose: 'voice',
    });

    const dur = Math.max(1, n.endSample - n.startSample);
    const shiftedStart = n.startSample + swingSamples + timingOffsetSamples;
    const start = Math.max(0, Math.min(Math.max(0, opts.totalSamples - 1), shiftedStart));
    const end = Math.max(start + 1, Math.min(opts.totalSamples, start + dur));

    out.push({
      id: n.id,
      track: n.trackIndex,
      start,
      end,
      midiCents: n.midiCents,
      velocity: n.velocity,
      seed: voiceSeed,
      art: n.art,
      ...(n.pitchBend !== undefined ? { pitchBend: n.pitchBend } : {}),
      ...(n.timbre !== undefined ? { timbre: n.timbre } : {}),
    });
  }

  out.sort((a, b) => {
    if (a.start !== b.start) return a.start - b.start;
    if (a.midiCents !== b.midiCents) return a.midiCents - b.midiCents;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return out;
}
