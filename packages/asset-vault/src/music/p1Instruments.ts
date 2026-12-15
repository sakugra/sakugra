/**
 * P1 voice Instrument adapters in Float64 (`p1Instruments.ts`).
 *
 * Wraps `feltPiano`, `glassPad`, `glassBell`, and `heartbeat` from `../p1/voices.ts`
 * without modifying `p1/voices.ts` so all P0.1 golden pins remain byte-identical.
 */
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  clamp,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { feltPiano, glassBell, glassPad, heartbeat, type StereoBus } from '../p1/voices.ts';

export interface P1VoicePatch {
  readonly gain?: number;
  readonly pan?: number;
  readonly damp?: number;
  readonly durSec?: number;
}

function toFloat64Voice(start: number, bus: StereoBus): Voice {
  const n = bus.l.length;
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    l[i] = bus.l[i];
    r[i] = bus.r[i];
  }
  return { start, l, r };
}

function artGainScale(art: number): number {
  if (art === NOTE_ART_CODE.accent) return 1.25;
  if (art === NOTE_ART_CODE.ghost) return 0.45;
  return 1.0;
}

export const feltPianoInstrument: Instrument<P1VoicePatch> = {
  kind: 'p1_felt_piano',
  version: 1,
  renderNote(note: CompiledNote, patch: Readonly<P1VoicePatch>, ctx: NoteCtx): Voice {
    const sr = ctx.sampleRate || SAMPLE_RATE;
    const vel01 = clamp(note.velocity, 0, 127) / 127;
    if (vel01 <= 0) {
      return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
    }
    const midi = Math.floor(note.midiCents / 100);
    const cents = note.midiCents - midi * 100;
    const noteDurSec = Math.max(0.05, (note.end - note.start) / sr);
    const durSec = clamp(
      patch.durSec ?? (note.art === NOTE_ART_CODE.staccato ? Math.min(1.1, noteDurSec + 0.4) : Math.max(3.2, noteDurSec + 0.6)),
      0.1,
      8.0,
    );
    const damp = (patch.damp ?? 1.1) * (note.art === NOTE_ART_CODE.staccato ? 2.2 : 1.0);
    const gain = (patch.gain ?? 0.55) * vel01 * artGainScale(note.art);
    const len = Math.max(1, Math.round(durSec * sr));
    const bus: StereoBus = { l: new Float32Array(len), r: new Float32Array(len), sr };
    feltPiano(bus, 0, midi, gain, { cents, dur: durSec, pan: patch.pan ?? 0, damp });
    return toFloat64Voice(note.start, bus);
  },
};

export const glassPadInstrument: Instrument<P1VoicePatch> = {
  kind: 'p1_glass_pad',
  version: 1,
  renderNote(note: CompiledNote, patch: Readonly<P1VoicePatch>, ctx: NoteCtx): Voice {
    const sr = ctx.sampleRate || SAMPLE_RATE;
    const vel01 = clamp(note.velocity, 0, 127) / 127;
    if (vel01 <= 0) {
      return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
    }
    const noteDurSec = Math.max(0.5, (note.end - note.start) / sr);
    const t1 = patch.durSec ?? noteDurSec;
    const gain = (patch.gain ?? 0.45) * vel01 * artGainScale(note.art);
    const len = Math.max(1, Math.round(t1 * sr));
    const bus: StereoBus = { l: new Float32Array(len), r: new Float32Array(len), sr };
    glassPad(bus, 0, t1, note.midiCents / 100, gain, patch.pan ?? 0);
    return toFloat64Voice(note.start, bus);
  },
};

export const glassBellInstrument: Instrument<P1VoicePatch> = {
  kind: 'p1_glass_bell',
  version: 1,
  renderNote(note: CompiledNote, patch: Readonly<P1VoicePatch>, ctx: NoteCtx): Voice {
    const sr = ctx.sampleRate || SAMPLE_RATE;
    const vel01 = clamp(note.velocity, 0, 127) / 127;
    if (vel01 <= 0) {
      return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
    }
    const durSec = 3.2;
    const gain = (patch.gain ?? 0.42) * vel01 * artGainScale(note.art);
    const len = Math.max(1, Math.round(durSec * sr));
    const bus: StereoBus = { l: new Float32Array(len), r: new Float32Array(len), sr };
    glassBell(bus, 0, note.midiCents / 100, gain, patch.pan ?? 0);
    return toFloat64Voice(note.start, bus);
  },
};

export const heartbeatInstrument: Instrument<P1VoicePatch> = {
  kind: 'p1_heartbeat',
  version: 1,
  renderNote(note: CompiledNote, patch: Readonly<P1VoicePatch>, ctx: NoteCtx): Voice {
    const sr = ctx.sampleRate || SAMPLE_RATE;
    const vel01 = clamp(note.velocity, 0, 127) / 127;
    if (vel01 <= 0) {
      return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
    }
    const durSec = 0.52;
    const gain = (patch.gain ?? 0.8) * vel01 * artGainScale(note.art);
    const len = Math.max(1, Math.round(durSec * sr));
    const bus: StereoBus = { l: new Float32Array(len), r: new Float32Array(len), sr };
    heartbeat(bus, 0, gain);
    return toFloat64Voice(note.start, bus);
  },
};

export function createP1InstrumentRegistry(): Map<string, Instrument<unknown>> {
  const reg = new Map<string, Instrument<unknown>>();
  const pairs: readonly [string, Instrument<unknown>][] = [
    ['p1_felt_piano', feltPianoInstrument as Instrument<unknown>],
    ['felt_piano', feltPianoInstrument as Instrument<unknown>],
    ['music.patches.felt_piano', feltPianoInstrument as Instrument<unknown>],
    ['p1_glass_pad', glassPadInstrument as Instrument<unknown>],
    ['glass_pad', glassPadInstrument as Instrument<unknown>],
    ['music.patches.glass_pad', glassPadInstrument as Instrument<unknown>],
    ['p1_glass_bell', glassBellInstrument as Instrument<unknown>],
    ['glass_bell', glassBellInstrument as Instrument<unknown>],
    ['music.patches.glass_bell', glassBellInstrument as Instrument<unknown>],
    ['p1_heartbeat', heartbeatInstrument as Instrument<unknown>],
    ['heartbeat', heartbeatInstrument as Instrument<unknown>],
    ['music.patches.heartbeat', heartbeatInstrument as Instrument<unknown>],
  ];
  for (const [key, inst] of pairs) {
    reg.set(key, inst);
  }
  return reg;
}
