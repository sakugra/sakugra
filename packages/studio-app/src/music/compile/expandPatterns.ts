/**
 * Pattern expansion, meter/bar-to-tick mapping, and PitchRef resolution for Sakugra Music.
 *
 * Pure deterministic integer tick/sample math and mode/chord pitch resolution.
 * Editing one bar never shifts note IDs or coordinates in any other bar.
 */
import {
  MODE_NAMES,
  NOTE_ART_CODE,
  PPQ,
  tickToSampleFromMap,
  type ChordEvent,
  type MeterSeg,
  type ModeName,
  type MsegPoint,
  type NoteArticulation,
  type NoteEvent,
  type Pattern,
  type PitchRef,
  type Sample,
  type Score,
  type ScoreKey,
  type Section,
  type SectionFill,
  type TempoSeg,
  type Tick,
  type Track,
} from '@sakugra/contracts';

/** Semitone intervals above tonic for each supported modal scale. */
export const MODE_INTERVALS: Readonly<Record<ModeName, readonly number[]>> = {
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  melodic_minor: [0, 2, 3, 5, 7, 9, 11],
};

/** Semitone offsets above root for common chord qualities. */
const CHORD_QUALITY_INTERVALS: Readonly<Record<string, readonly number[]>> = {
  maj: [0, 4, 7],
  '': [0, 4, 7],
  m: [0, 3, 7],
  min: [0, 3, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  '5': [0, 7],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  min7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  m9: [0, 3, 7, 10, 14],
  maj9: [0, 4, 7, 11, 14],
  '9': [0, 4, 7, 10, 14],
  add9: [0, 4, 7, 14],
  madd9: [0, 3, 7, 14],
};

/** Pre-humanized compiled event in integer tick and sample coordinates. */
export interface RawExpandedNote {
  readonly id: string;
  readonly trackIndex: number;
  readonly trackId: string;
  readonly sectionId: string;
  readonly bar: number;
  readonly step: number;
  readonly tickInBar: Tick;
  readonly startTick: Tick;
  readonly endTick: Tick;
  readonly startSample: Sample;
  readonly endSample: Sample;
  readonly midiCents: number;
  readonly velocity: number;
  readonly art: number;
  readonly pitchBend?: readonly MsegPoint[];
  readonly timbre?: readonly MsegPoint[];
}

/** Exact length of one bar in ticks under meter `m`. */
export function meterBarTicks(m: MeterSeg): Tick {
  return Math.round((m.num * 4 * PPQ) / m.den);
}

/** Resolve integer `bar` (0-based) to its starting `Tick` along an ascending `meter` map. */
export function barToTick(meter: readonly MeterSeg[], bar: number): Tick {
  if (meter.length === 0) {
    throw new Error('barToTick: meter map must not be empty');
  }
  const targetBar = Math.max(0, Math.floor(bar));
  let currentBar = 0;
  let currentTick = meter[0].tick;

  for (let i = 0; i < meter.length; i++) {
    const seg = meter[i];
    const barTicks = meterBarTicks(seg);
    if (i + 1 < meter.length) {
      const nextTick = meter[i + 1].tick;
      const barsInSeg = Math.max(0, Math.floor((nextTick - currentTick) / barTicks));
      if (currentBar + barsInSeg > targetBar) {
        return currentTick + (targetBar - currentBar) * barTicks;
      }
      currentBar += barsInSeg;
      currentTick = nextTick;
    } else {
      return currentTick + (targetBar - currentBar) * barTicks;
    }
  }
  return currentTick;
}

/** Locate the 0-based bar index and tick offset within that bar for an absolute `tick`. */
export function tickToBarInfo(
  meter: readonly MeterSeg[],
  tick: Tick,
): { readonly bar: number; readonly tickInBar: Tick; readonly barTicks: Tick } {
  if (meter.length === 0) {
    throw new Error('tickToBarInfo: meter map must not be empty');
  }
  let currentBar = 0;
  let currentTick = meter[0].tick;

  for (let i = 0; i < meter.length; i++) {
    const seg = meter[i];
    const barTicks = meterBarTicks(seg);
    if (i + 1 < meter.length) {
      const nextTick = meter[i + 1].tick;
      if (tick < nextTick) {
        const rel = Math.max(0, tick - currentTick);
        const barOffset = Math.floor(rel / barTicks);
        return {
          bar: currentBar + barOffset,
          tickInBar: rel - barOffset * barTicks,
          barTicks,
        };
      }
      const barsInSeg = Math.max(0, Math.floor((nextTick - currentTick) / barTicks));
      currentBar += barsInSeg;
      currentTick = nextTick;
    } else {
      const rel = Math.max(0, tick - currentTick);
      const barOffset = Math.floor(rel / barTicks);
      return {
        bar: currentBar + barOffset,
        tickInBar: rel - barOffset * barTicks,
        barTicks,
      };
    }
  }
  const fallbackTicks = meterBarTicks(meter[meter.length - 1]);
  return { bar: currentBar, tickInBar: 0, barTicks: fallbackTicks };
}

/** Find the active `ChordEvent` covering `tick` (or the latest preceding chord / first chord). */
export function findChordAtTick(chords: readonly ChordEvent[], tick: Tick): ChordEvent | null {
  if (chords.length === 0) return null;
  let candidate: ChordEvent | null = null;
  for (let i = 0; i < chords.length; i++) {
    const c = chords[i];
    if (c.tick <= tick && tick < c.tick + c.durationTicks) {
      return c;
    }
    if (c.tick <= tick) {
      candidate = c;
    }
  }
  return candidate ?? chords[0];
}

function getChordIntervals(chord: ChordEvent): readonly number[] {
  const known = CHORD_QUALITY_INTERVALS[chord.quality];
  if (known) return known;
  if (chord.midi && chord.midi.length > 0) {
    const intervals: number[] = [];
    for (let i = 0; i < chord.midi.length; i++) {
      const semi = ((chord.midi[i] - chord.rootPc) % 12 + 12) % 12;
      if (!intervals.includes(semi)) {
        intervals.push(semi);
      }
    }
    if (intervals.length > 0) return intervals;
  }
  return [0, 4, 7];
}

/** Resolve a `PitchRef` against `key`, `chords`, `tick`, and `transpose` into integer `midiCents`. */
export function resolvePitchRefToMidiCents(
  p: PitchRef,
  key: ScoreKey,
  chords: readonly ChordEvent[],
  tick: Tick,
  transpose = 0,
): number {
  if ('midi' in p) {
    return Math.round((p.midi + transpose) * 100);
  }
  if ('degree' in p) {
    const mode: ModeName = (MODE_NAMES as readonly string[]).includes(key.mode) ? key.mode : 'ionian';
    const scale = MODE_INTERVALS[mode];
    const len = scale.length;
    const octDelta = Math.floor(p.degree / len);
    const degIdx = ((p.degree % len) + len) % len;
    const midi = (p.octave + octDelta + 1) * 12 + key.tonicPc + scale[degIdx] + transpose;
    return Math.round(midi * 100);
  }
  const activeChord = findChordAtTick(chords, tick);
  if (activeChord) {
    const intervals = getChordIntervals(activeChord);
    const len = intervals.length;
    const octDelta = Math.floor(p.chordTone / len);
    const idx = ((p.chordTone % len) + len) % len;
    const midi = (p.octave + octDelta + 1) * 12 + activeChord.rootPc + intervals[idx] + transpose;
    return Math.round(midi * 100);
  }
  // Fallback when score has no ChordEvent list: resolve against key triad
  const scale = MODE_INTERVALS[key.mode];
  const triad = [scale[0], scale[2], scale[4]];
  const octDelta = Math.floor(p.chordTone / triad.length);
  const idx = ((p.chordTone % triad.length) + triad.length) % triad.length;
  const midi = (p.octave + octDelta + 1) * 12 + key.tonicPc + triad[idx] + transpose;
  return Math.round(midi * 100);
}

interface PatternStepEvent {
  readonly t: Tick;
  readonly d: Tick;
  readonly p: PitchRef;
  readonly v: number;
  readonly art: NoteArticulation | 'none';
  readonly step: number;
  readonly pitchBend?: readonly MsegPoint[];
  readonly timbre?: readonly MsegPoint[];
}

/** Parse a `grid` step-sequencer string (`X..x..x.X..x..x.`, `.` rest, `~` tie/ghost) into pattern events. */
export function parseGridPattern(pattern: Pattern, track: Track): PatternStepEvent[] {
  const grid = pattern.grid;
  if (!grid || grid.length === 0 || pattern.lengthTicks <= 0) return [];
  const chars = Array.from(grid);
  const n = chars.length;
  const defaultPitch: PitchRef = track.drumKey !== undefined ? { midi: track.drumKey } : { degree: 0, octave: 4 };
  const events: PatternStepEvent[] = [];

  for (let i = 0; i < n; i++) {
    const ch = chars[i];
    if (ch === '.' || ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '_' || ch === '-') {
      continue;
    }
    const t0 = Math.floor((i * pattern.lengthTicks) / n);
    const t1 = Math.floor(((i + 1) * pattern.lengthTicks) / n);
    const stepDur = Math.max(1, t1 - t0);

    if (ch === '~') {
      const prev = events.length > 0 ? events[events.length - 1] : null;
      const prevAdjacent = prev !== null && prev.step === i - 1;
      if (prevAdjacent && track.role !== 'perc') {
        events[events.length - 1] = {
          ...prev,
          d: prev.d + stepDur,
        };
      } else {
        events.push({
          t: t0,
          d: stepDur,
          p: defaultPitch,
          v: 42,
          art: 'ghost',
          step: i,
        });
      }
      continue;
    }

    const isUpper = ch >= 'A' && ch <= 'Z';
    events.push({
      t: t0,
      d: stepDur,
      p: defaultPitch,
      v: isUpper ? 115 : 84,
      art: isUpper ? 'accent' : 'none',
      step: i,
    });
  }
  return events;
}

function patternToStepEvents(pattern: Pattern, track: Track): PatternStepEvent[] {
  const out: PatternStepEvent[] = [];
  if (pattern.notes && pattern.notes.length > 0) {
    for (let i = 0; i < pattern.notes.length; i++) {
      const n: NoteEvent = pattern.notes[i];
      out.push({
        t: n.t,
        d: n.d,
        p: n.p,
        v: Math.max(1, Math.min(127, Math.round(n.v))),
        art: n.art ?? 'none',
        step: i,
        ...(n.pitchBend !== undefined ? { pitchBend: n.pitchBend } : {}),
        ...(n.timbre !== undefined ? { timbre: n.timbre } : {}),
      });
    }
  }
  if (pattern.grid && pattern.grid.length > 0) {
    out.push(...parseGridPattern(pattern, track));
  }
  return out;
}

function applySectionFill(
  events: readonly PatternStepEvent[],
  patternLength: Tick,
  fill: SectionFill | undefined,
): PatternStepEvent[] {
  if (!fill || events.length === 0) return [...events];
  if (fill === 'dropout') {
    const cutoff = Math.floor((patternLength * 3) / 4);
    return events.filter((ev) => ev.t < cutoff);
  }
  if (fill === 'pickup') {
    const start = Math.floor((patternLength * 3) / 4);
    return events.filter((ev) => ev.t >= start);
  }
  // fill === 'roll': subdivide last event into 4 rapid hits
  const copy = [...events];
  const last = copy[copy.length - 1];
  const subCount = 4;
  if (last.d >= subCount) {
    copy.pop();
    const subDur = Math.max(1, Math.floor(last.d / subCount));
    for (let k = 0; k < subCount; k++) {
      copy.push({
        ...last,
        t: last.t + k * subDur,
        d: subDur,
        v: Math.max(1, Math.min(127, Math.round(last.v * (0.7 + 0.1 * k)))),
        step: last.step * subCount + k,
      });
    }
  }
  return copy;
}

/** Expand all sections and pattern references in `score` into per-track `RawExpandedNote[][]`. */
export function expandScorePatterns(score: Score): RawExpandedNote[][] {
  const trackMap = new Map<string, { index: number; track: Track }>();
  const result: RawExpandedNote[][] = [];
  for (let i = 0; i < score.song.tracks.length; i++) {
    const t = score.song.tracks[i];
    trackMap.set(t.id, { index: i, track: t });
    result.push([]);
  }

  const patternMap = new Map<string, Pattern>();
  for (let i = 0; i < score.song.patterns.length; i++) {
    patternMap.set(score.song.patterns[i].id, score.song.patterns[i]);
  }

  const tempo: readonly TempoSeg[] = score.tempo;
  const meter: readonly MeterSeg[] = score.meter;

  for (let sIdx = 0; sIdx < score.song.sections.length; sIdx++) {
    const section: Section = score.song.sections[sIdx];
    const sectionStartTick = barToTick(meter, section.startBar);
    const sectionEndTick = barToTick(meter, section.startBar + section.bars);

    for (let oIdx = 0; oIdx < section.order.length; oIdx++) {
      const entry = section.order[oIdx];
      const trackInfo = trackMap.get(entry.trackId);
      const pattern = patternMap.get(entry.patternId);
      if (!trackInfo || !pattern || pattern.lengthTicks <= 0) continue;

      const entryOriginTick = barToTick(meter, section.startBar + entry.atBar);
      const baseEvents = patternToStepEvents(pattern, trackInfo.track);
      const transpose = entry.transpose ?? 0;
      const repeats = Math.max(0, Math.floor(entry.repeat));

      for (let rep = 0; rep < repeats; rep++) {
        const repOriginTick = entryOriginTick + rep * pattern.lengthTicks;
        const applyFill = rep === repeats - 1 ? entry.fill : undefined;
        const stepEvents = applySectionFill(baseEvents, pattern.lengthTicks, applyFill);

        for (let eIdx = 0; eIdx < stepEvents.length; eIdx++) {
          const ev = stepEvents[eIdx];
          const rawStartTick = repOriginTick + ev.t;
          if (rawStartTick < sectionStartTick || rawStartTick >= sectionEndTick) {
            continue;
          }
          const rawEndTick = Math.min(sectionEndTick, rawStartTick + Math.max(1, ev.d));
          if (rawEndTick <= rawStartTick) continue;

          const barInfo = tickToBarInfo(meter, rawStartTick);
          const startSample = tickToSampleFromMap(tempo, rawStartTick);
          const endSample = Math.max(startSample + 1, tickToSampleFromMap(tempo, rawEndTick));
          const midiCents = resolvePitchRefToMidiCents(
            ev.p,
            score.key,
            score.song.chords,
            rawStartTick,
            transpose,
          );
          const id = `${trackInfo.track.id}:b${barInfo.bar}:t${barInfo.tickInBar}:s${ev.step}`;
          result[trackInfo.index].push({
            id,
            trackIndex: trackInfo.index,
            trackId: trackInfo.track.id,
            sectionId: section.id,
            bar: barInfo.bar,
            step: ev.step,
            tickInBar: barInfo.tickInBar,
            startTick: rawStartTick,
            endTick: rawEndTick,
            startSample,
            endSample,
            midiCents,
            velocity: ev.v,
            art: NOTE_ART_CODE[ev.art],
            ...(ev.pitchBend !== undefined ? { pitchBend: ev.pitchBend } : {}),
            ...(ev.timbre !== undefined ? { timbre: ev.timbre } : {}),
          });
        }
      }
    }
  }

  for (let i = 0; i < result.length; i++) {
    result[i].sort((a, b) => {
      if (a.startSample !== b.startSample) return a.startSample - b.startSample;
      if (a.midiCents !== b.midiCents) return a.midiCents - b.midiCents;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }

  return result;
}
