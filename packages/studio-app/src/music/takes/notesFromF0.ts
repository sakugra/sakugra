/**
 * Scale/Grid Note Quantizer & Octave Fixer (`music/takes/notesFromF0.ts`).
 *
 * Converts YIN F0 frames into discrete, integer-tick `NoteEvent[]` on the 8th-note grid
 * (`480` ticks at `PPQ = 960`):
 *  - Computes median global tuning offset in cents and removes it before quantization
 *  - Bridges 1-frame glitches and drops `< 60 ms` blips
 *  - Snaps pitches to `(tonicPc, mode)` and timing to `480`-tick grid
 *  - Provides `shiftNotesOctave` for one-click piano-roll octave correction (`-1 | 1`)
 *  - Provides `buildClickedNotesTake` for the 3..8 clicked-note fallback
 */
import {
  PPQ,
  SAMPLE_RATE,
  canonicalJson,
  clamp,
  log as detLog,
  sha256Hex,
  utf8,
  type ModeName,
  type NoteEvent,
  type ScoreTakeRef,
  type Tick,
} from '@sakugra/contracts';
import { snapMidiToScale } from '../compose/harmony.ts';
import type { YinFrame } from './yin.ts';

export const EIGHTH_NOTE_TICKS = (PPQ / 2) as 480;
export const MIN_NOTE_DURATION_MS = 60 as const;

const LN2 = 0.6931471805599453;

export interface ExtractNotesOptions {
  readonly spq: readonly [num: number, den: number];
  readonly tonicPc: number;
  readonly mode: ModeName;
  readonly bars?: number;
  readonly octaveShift?: number;
}

export interface ExtractNotesFromF0Result {
  readonly notes: NoteEvent[];
  readonly tuningOffsetCents: number;
  readonly takeRef: ScoreTakeRef;
}

export interface ClickedNoteInput {
  readonly step8th: number;
  readonly midi: number;
  readonly durSteps?: number;
}

export interface ClickedNotesTakeResult {
  readonly notes: NoteEvent[];
  readonly takeRef: ScoreTakeRef;
}

function hzToMidiFloat(hz: number): number {
  return 69 + (12 * detLog(hz / 440)) / LN2;
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = (sorted.length - 1) >> 1;
  if ((sorted.length & 1) === 1) {
    return sorted[mid];
  }
  return (sorted[mid] + sorted[mid + 1]) * 0.5;
}

function sampleToTickFloat(sample: number, spq: readonly [number, number]): number {
  return (sample * PPQ * spq[1]) / spq[0];
}

/**
 * Segment smoothed YIN frames into scale-snapped, 8th-note-quantized `NoteEvent[]`,
 * removing global median tuning offset before quantization.
 */
export function extractNotesFromF0(
  frames: readonly YinFrame[],
  opts: ExtractNotesOptions,
): ExtractNotesFromF0Result {
  if (opts.spq[0] <= 0 || opts.spq[1] <= 0) {
    throw new Error(`extractNotesFromF0: invalid spq [${opts.spq[0]}, ${opts.spq[1]}]`);
  }

  const sha256 = sha256Hex(
    utf8(
      canonicalJson({
        kind: 'hum',
        f0s: frames.map((f) => [f.startSample, f.voiced ? Math.round(f.f0Hz * 100) : 0]),
        tonicPc: opts.tonicPc,
        mode: opts.mode,
      }),
    ),
  );
  const takeRef: ScoreTakeRef = { kind: 'hum', sha256 };

  if (frames.length === 0) {
    return { notes: [], tuningOffsetCents: 0, takeRef };
  }

  const midiFloats = new Float64Array(frames.length);
  const voicedFlags = new Uint8Array(frames.length);
  const centsOffsets: number[] = [];

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.voiced && f.f0Hz > 0) {
      const mf = hzToMidiFloat(f.f0Hz);
      midiFloats[i] = mf;
      voicedFlags[i] = 1;
      centsOffsets.push((mf - Math.round(mf)) * 100);
    }
  }

  if (centsOffsets.length === 0) {
    return { notes: [], tuningOffsetCents: 0, takeRef };
  }

  const medianCents = medianOf(centsOffsets);
  const tuningOffsetCents = Math.round(medianCents);

  const quantizedMidi = new Int32Array(frames.length);
  for (let i = 0; i < frames.length; i++) {
    if (voicedFlags[i] === 1) {
      quantizedMidi[i] = Math.round(midiFloats[i] - medianCents / 100);
    }
  }

  // Bridge 1-frame unvoiced gaps inside sustained notes of matching/adjacent pitch.
  for (let i = 1; i < frames.length - 1; i++) {
    if (
      voicedFlags[i] === 0 &&
      voicedFlags[i - 1] === 1 &&
      voicedFlags[i + 1] === 1 &&
      Math.abs(quantizedMidi[i - 1] - quantizedMidi[i + 1]) <= 1
    ) {
      voicedFlags[i] = 1;
      quantizedMidi[i] = quantizedMidi[i - 1];
    }
  }

  // Smooth isolated 1-frame pitch glitches inside sustained notes.
  for (let i = 1; i < frames.length - 1; i++) {
    if (
      voicedFlags[i] === 1 &&
      voicedFlags[i - 1] === 1 &&
      voicedFlags[i + 1] === 1 &&
      quantizedMidi[i - 1] === quantizedMidi[i + 1] &&
      quantizedMidi[i] !== quantizedMidi[i - 1]
    ) {
      quantizedMidi[i] = quantizedMidi[i - 1];
    }
  }

  const dtMs = frames.length >= 2 ? Math.max(1, frames[1].timeMs - frames[0].timeMs) : 10;
  const dtSamples = Math.round((dtMs / 1000) * SAMPLE_RATE);

  interface Region {
    readonly startIdx: number;
    readonly endIdx: number;
    readonly midi: number;
    readonly avgRms: number;
  }

  const regions: Region[] = [];
  let i = 0;
  while (i < frames.length) {
    if (voicedFlags[i] === 0) {
      i++;
      continue;
    }
    const startIdx = i;
    const baseMidi = quantizedMidi[i];
    let rmsSum = frames[i].rms;
    let count = 1;
    i++;
    while (i < frames.length && voicedFlags[i] === 1 && quantizedMidi[i] === baseMidi) {
      rmsSum += frames[i].rms;
      count++;
      i++;
    }
    const endIdx = i - 1;
    const durMs = count * dtMs;
    if (durMs >= MIN_NOTE_DURATION_MS) {
      regions.push({
        startIdx,
        endIdx,
        midi: baseMidi,
        avgRms: rmsSum / count,
      });
    }
  }

  const octaveSemis = Math.trunc(opts.octaveShift ?? 0) * 12;
  const maxTicks: Tick | undefined =
    opts.bars !== undefined && opts.bars > 0 ? Math.round(opts.bars * 4 * PPQ) : undefined;

  const quantized: NoteEvent[] = [];
  for (let r = 0; r < regions.length; r++) {
    const reg = regions[r];
    const startSample = frames[reg.startIdx].startSample;
    const endSample =
      reg.endIdx + 1 < frames.length
        ? frames[reg.endIdx + 1].startSample
        : frames[reg.endIdx].startSample + dtSamples;

    const startTickRaw = sampleToTickFloat(startSample, opts.spq);
    const endTickRaw = sampleToTickFloat(endSample, opts.spq);

    const t = Math.max(0, Math.round(startTickRaw / EIGHTH_NOTE_TICKS) * EIGHTH_NOTE_TICKS);
    if (maxTicks !== undefined && t >= maxTicks) {
      continue;
    }
    const endT = Math.round(endTickRaw / EIGHTH_NOTE_TICKS) * EIGHTH_NOTE_TICKS;
    let d = Math.max(EIGHTH_NOTE_TICKS, endT - t);
    if (maxTicks !== undefined) {
      d = Math.min(d, Math.max(EIGHTH_NOTE_TICKS, maxTicks - t));
    }

    const shifted = clamp(reg.midi + octaveSemis, 24, 108);
    const snapped = snapMidiToScale(shifted, opts.tonicPc, opts.mode);
    const velocity = clamp(Math.round(64 + reg.avgRms * 160), 48, 120);

    // Keep monophonic hum output clean by preventing overlaps or duplicate-tick collisions.
    if (quantized.length > 0) {
      const prev = quantized[quantized.length - 1];
      if (t === prev.t) {
        if (d > prev.d) {
          quantized[quantized.length - 1] = { t, d, p: { midi: snapped }, v: velocity };
        }
        continue;
      }
      if (prev.t + prev.d > t) {
        quantized[quantized.length - 1] = {
          ...prev,
          d: Math.max(EIGHTH_NOTE_TICKS, t - prev.t),
        };
      }
    }

    quantized.push({
      t,
      d,
      p: { midi: snapped },
      v: velocity,
    });
  }

  return {
    notes: quantized,
    tuningOffsetCents,
    takeRef,
  };
}

/**
 * One-click piano-roll octave shift (`-1 | 1` octaves = `-12 | +12` semitones).
 * Returns a fresh immutable `NoteEvent[]`.
 */
export function shiftNotesOctave(
  notes: readonly NoteEvent[],
  deltaOctaves: -1 | 1,
): NoteEvent[] {
  const deltaSemis = deltaOctaves * 12;
  return notes.map((n): NoteEvent => {
    if ('midi' in n.p) {
      return {
        ...n,
        p: { midi: clamp(n.p.midi + deltaSemis, 0, 127) },
      };
    }
    return {
      ...n,
      p: { ...n.p, octave: clamp(n.p.octave + deltaOctaves, 0, 9) },
    };
  });
}

/**
 * Build a quantized, scale-snapped hook from 3..8 clicked piano-roll steps
 * (non-musician fallback for Cue 4).
 */
export function buildClickedNotesTake(
  clicks: readonly ClickedNoteInput[],
  tonicPc: number,
  mode: ModeName,
): ClickedNotesTakeResult {
  if (clicks.length === 0) {
    throw new Error('buildClickedNotesTake: requires at least 1 clicked note');
  }

  const sorted = [...clicks].sort((a, b) => a.step8th - b.step8th);
  const notes: NoteEvent[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const c = sorted[i];
    const t = Math.max(0, Math.round(c.step8th)) * EIGHTH_NOTE_TICKS;
    const d = Math.max(1, Math.round(c.durSteps ?? 1)) * EIGHTH_NOTE_TICKS;
    const snapped = snapMidiToScale(clamp(Math.round(c.midi), 24, 108), tonicPc, mode);

    if (notes.length > 0 && notes[notes.length - 1].t === t) {
      notes[notes.length - 1] = { t, d, p: { midi: snapped }, v: 96 };
    } else {
      if (notes.length > 0 && notes[notes.length - 1].t + notes[notes.length - 1].d > t) {
        const prev = notes[notes.length - 1];
        notes[notes.length - 1] = { ...prev, d: Math.max(EIGHTH_NOTE_TICKS, t - prev.t) };
      }
      notes.push({ t, d, p: { midi: snapped }, v: 96 });
    }
  }

  const sha256 = sha256Hex(
    utf8(canonicalJson({ kind: 'midi', clicks: sorted, tonicPc, mode })),
  );

  return {
    notes,
    takeRef: { kind: 'midi', sha256 },
  };
}
