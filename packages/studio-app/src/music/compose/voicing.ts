/**
 * Minimal-Motion Chord Voicing & Pad Accompaniment Builder (`compose/voicing.ts`).
 *
 * Voices every `ChordEvent` in the warm chamber register (MIDI 48..74) by minimizing
 * L1 semitone voice-leading motion between consecutive chords while avoiding parallel
 * outer fifths/octaves and preserving common tones.
 */
import {
  tickToSample,
  type ChordEvent,
  type NoteEvent,
  type Pattern,
  type Sample,
  type SectionOrderEntry,
  type TempoSeg,
  type Tick,
} from '@sakugra/contracts';
import type { PlannedSection } from './form.ts';
import { chordIntervalsForQuality } from './harmony.ts';

const MIN_VOICE_MIDI = 48; // C3
const MAX_VOICE_MIDI = 74; // D5
const MAX_VOICING_SPAN = 19; // Octave + fifth

/** Generate candidate sorted 4-note (or N-note) voicings of a chord inside `MIN..MAX_VOICE_MIDI`. */
function enumerateChordVoicings(rootPc: number, quality: string): readonly (readonly number[])[] {
  const rawIntervals = chordIntervalsForQuality(quality);
  // Keep up to 4 distinct pitch classes (root, 3rd/sus, 5th, 7th/9th) for clean chamber voicing.
  const pcs: number[] = [];
  for (let i = 0; i < rawIntervals.length; i++) {
    const pc = ((rootPc + rawIntervals[i]) % 12 + 12) % 12;
    if (!pcs.includes(pc)) {
      pcs.push(pc);
    }
    if (pcs.length === 4) break;
  }
  while (pcs.length < 3) {
    pcs.push((rootPc + 7) % 12);
  }

  // Collect all concrete MIDI pitches for these pitch classes inside [MIN_VOICE_MIDI, MAX_VOICE_MIDI].
  const pool: number[] = [];
  for (let m = MIN_VOICE_MIDI; m <= MAX_VOICE_MIDI; m++) {
    if (pcs.includes(m % 12)) {
      pool.push(m);
    }
  }

  const targetCount = pcs.length;
  const out: number[][] = [];
  const chosen: number[] = [];

  const search = (startIdx: number, usedMask: number): void => {
    if (chosen.length === targetCount) {
      const span = chosen[chosen.length - 1] - chosen[0];
      if (span >= 7 && span <= MAX_VOICING_SPAN) {
        out.push(chosen.slice());
      }
      return;
    }
    for (let i = startIdx; i < pool.length; i++) {
      const midi = pool[i];
      if (chosen.length > 0 && midi - chosen[0] > MAX_VOICING_SPAN) {
        break;
      }
      // Avoid muddy minor-second/major-second cluster at the bottom of the voicing.
      if (chosen.length === 1 && midi - chosen[0] < 3) {
        continue;
      }
      const pcIdx = pcs.indexOf(midi % 12);
      if (pcIdx < 0) continue;
      const bit = 1 << pcIdx;
      if ((usedMask & bit) !== 0) continue;
      chosen.push(midi);
      search(i + 1, usedMask | bit);
      chosen.pop();
    }
  };

  search(0, 0);

  if (out.length === 0) {
    // Deterministic fallback close-position voicing anchored near C3..C5.
    const base = 48 + rootPc;
    const fallback = rawIntervals.slice(0, 4).map((iv) => base + iv);
    return [fallback];
  }
  return out;
}

/** Voice-leading cost between `prev` and `cand` (lower is smoother). */
function voiceLeadingCost(prev: readonly number[], cand: readonly number[]): number {
  const n = Math.min(prev.length, cand.length);
  let cost = 0;

  for (let i = 0; i < n; i++) {
    const d = Math.abs(cand[i] - prev[i]);
    if (d === 0) {
      // Reward held common tones slightly.
      cost -= 1;
    } else {
      cost += d * 2;
    }
  }

  // Penalize parallel fifths or octaves between outer voices.
  if (n >= 2) {
    const prevOuter = ((prev[n - 1] - prev[0]) % 12 + 12) % 12;
    const candOuter = ((cand[n - 1] - cand[0]) % 12 + 12) % 12;
    const movedUp = cand[0] > prev[0] && cand[n - 1] > prev[n - 1];
    const movedDown = cand[0] < prev[0] && cand[n - 1] < prev[n - 1];
    if ((movedUp || movedDown) && prevOuter === candOuter && (candOuter === 0 || candOuter === 7)) {
      cost += 12;
    }
  }

  // Gently keep voicing centroid near MIDI 59 (B3) so pads do not drift too high or muddy.
  let sum = 0;
  for (let i = 0; i < cand.length; i++) sum += cand[i];
  const centroidDist = Math.abs(sum / cand.length - 59);
  cost += Math.round(centroidDist);

  return cost;
}

/** Score initial voicing balance (root preference in bass, warm centroid near MIDI 58). */
function initialVoicingCost(rootPc: number, cand: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < cand.length; i++) sum += cand[i];
  const centroid = sum / cand.length;
  const rootBonus = cand[0] % 12 === rootPc ? -8 : 0;
  const spanPenalty = Math.abs(cand[cand.length - 1] - cand[0] - 14);
  return Math.round(Math.abs(centroid - 58) * 2) + spanPenalty + rootBonus;
}

export interface VoicingResult {
  readonly voicedChords: readonly ChordEvent[];
  readonly patterns: readonly Pattern[];
  readonly sectionOrders: Readonly<Record<string, readonly SectionOrderEntry[]>>;
}

export interface VoicingV2SectionOptions {
  /** Emit soft V pedal pad through alive `hush`, stopping cleanly before `vacuumStartSample`. */
  readonly aliveHush?: boolean;
  readonly tempoSeg?: TempoSeg;
  readonly vacuumStartSample?: Sample;
  /** Optional velocity cap (e.g. `94` for `S-E1`). */
  readonly velocityCap?: number;
}

/**
 * Compute voice-led MIDI pitches for every `ChordEvent` and build per-section `pad` patterns.
 * Leaves `hush` silent in v1 (`v2Opts` omitted); emits tick-aligned half-bar chords and
 * alive-hush V pedal when `v2Opts.aliveHush` is enabled.
 */
export function voiceChords(
  chords: readonly ChordEvent[],
  sections: readonly PlannedSection[],
  barTicks: Tick,
  v2Opts?: VoicingV2SectionOptions,
): VoicingResult {
  const voicedChords: ChordEvent[] = [];
  let prevVoicing: readonly number[] | null = null;

  for (let i = 0; i < chords.length; i++) {
    const ch = chords[i];
    const candidates = enumerateChordVoicings(ch.rootPc, ch.quality);
    let best = candidates[0];
    let bestCost = Number.MAX_SAFE_INTEGER;

    for (let c = 0; c < candidates.length; c++) {
      const cand = candidates[c];
      const cost =
        prevVoicing === null ? initialVoicingCost(ch.rootPc, cand) : voiceLeadingCost(prevVoicing, cand);
      if (cost < bestCost) {
        bestCost = cost;
        best = cand;
      }
    }

    // Add 9th color tone on drop/m9 chords if room permits.
    const midiOut = best.slice();
    if (ch.quality === 'm9' && midiOut.length === 4) {
      const ninthPc = (ch.rootPc + 2) % 12;
      if (!midiOut.some((m) => m % 12 === ninthPc)) {
        let ninthMidi = midiOut[midiOut.length - 1] + 2;
        while (ninthMidi % 12 !== ninthPc) ninthMidi += 1;
        if (ninthMidi <= 78) {
          midiOut.push(ninthMidi);
        }
      }
    }

    prevVoicing = best;
    voicedChords.push({
      ...ch,
      midi: midiOut,
    });
  }

  const patterns: Pattern[] = [];
  const sectionOrders: Record<string, SectionOrderEntry[]> = {};
  const aliveHush = v2Opts?.aliveHush === true;
  const velCap = v2Opts?.velocityCap ?? 110;

  for (const sec of sections) {
    // Keep `hush` completely free of pad note triggers in v1; in v2 emit V pedal up to vacuum.
    if (sec.role === 'hush' && !aliveHush) {
      sectionOrders[sec.id] = [];
      continue;
    }

    const notes: NoteEvent[] = [];
    const baseVel =
      sec.role === 'drop'
        ? 82
        : sec.role === 'build'
          ? 74
          : sec.role === 'theme'
            ? 66
            : sec.role === 'hush'
              ? 54
              : sec.role === 'intro'
                ? 56
                : 52;

    if (aliveHush) {
      const secStartTick = sec.startBar * barTicks;
      const secEndTick = (sec.startBar + sec.bars) * barTicks;
      const secChords = voicedChords.filter((c) => c.tick >= secStartTick && c.tick < secEndTick);
      for (let i = 0; i < secChords.length; i++) {
        const chord = secChords[i];
        if (!chord.midi) continue;
        const startTick = chord.tick - secStartTick;
        let dur = Math.min(chord.durationTicks, secEndTick - chord.tick);
        if (sec.role === 'hush' && v2Opts?.tempoSeg && v2Opts.vacuumStartSample !== undefined) {
          if (tickToSample(v2Opts.tempoSeg, chord.tick) >= v2Opts.vacuumStartSample) continue;
          while (dur > 120 && tickToSample(v2Opts.tempoSeg, chord.tick + dur) > v2Opts.vacuumStartSample) {
            dur = Math.max(120, dur - 120);
          }
        }
        const pitches = sec.role === 'intro' || sec.role === 'hush' ? chord.midi.slice(0, 3) : chord.midi;
        for (let k = 0; k < pitches.length; k++) {
          notes.push({
            t: startTick,
            d: dur,
            p: { midi: pitches[k] },
            v: Math.max(36, Math.min(velCap, baseVel - k * 3)),
            art: 'legato',
          });
        }
      }
    } else {
      for (let relBar = 0; relBar < sec.bars; relBar++) {
        const absBar = sec.startBar + relBar;
        const chord = voicedChords[absBar];
        if (!chord || !chord.midi) continue;
        // Leave a gentle 1/8-note breath before the hush bar so tails taper cleanly.
        const isLastBuildBar = sec.role === 'build' && relBar === sec.bars - 1;
        const dur = isLastBuildBar ? Math.max(barTicks - Math.floor(barTicks / 8), Math.floor(barTicks / 2)) : barTicks;
        const startTick = relBar * barTicks;
        const pitches = sec.role === 'intro' ? chord.midi.slice(0, 3) : chord.midi;

        for (let k = 0; k < pitches.length; k++) {
          notes.push({
            t: startTick,
            d: dur,
            p: { midi: pitches[k] },
            v: Math.max(36, Math.min(110, baseVel - k * 3)),
            art: 'legato',
          });
        }
      }
    }

    if (notes.length === 0) {
      sectionOrders[sec.id] = [];
      continue;
    }

    const patternId = `p_pad_${sec.id}`;
    patterns.push({
      id: patternId,
      lengthTicks: sec.bars * barTicks,
      notes,
    });
    sectionOrders[sec.id] = [{ trackId: 'pad', patternId, atBar: 0, repeat: 1 }];
  }

  return { voicedChords, patterns, sectionOrders };
}
