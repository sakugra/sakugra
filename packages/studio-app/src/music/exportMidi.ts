/** Deterministic Score export and SMF summary. Type 1 remains the default DAW interchange format. */
import { PPQ, SAMPLE_RATE, clamp, utf8, type MsegPoint, type Score, type TempoSeg, type Track } from '@sakugra/contracts';
import { barToTick, expandScorePatterns } from './compile/expandPatterns.ts';
import {
  decodeSmf,
  encodeSmf,
  readMidiTempo,
  readMidiText,
  type MidiImportedScore,
  type MidiTrack,
  type SmfEvent,
} from './midi/smfCodec.ts';

export interface MidiTempoEventSummary {
  readonly tick: number;
  readonly usPerQuarter: number;
  readonly bpmMilli: number;
}

export interface MidiTimeSignatureSummary {
  readonly tick: number;
  readonly num: number;
  readonly den: number;
}

export interface MidiSummary {
  readonly format: number;
  readonly trackCount: number;
  readonly division: number;
  readonly tempos: readonly MidiTempoEventSummary[];
  readonly timeSignatures: readonly MidiTimeSignatureSummary[];
  readonly trackNames: readonly string[];
  readonly noteCount: number;
  readonly channelsUsed: readonly number[];
}

export interface MidiExportOptions {
  readonly format?: 0 | 1;
}

interface OrderedEvent {
  readonly event: SmfEvent;
  readonly order: number;
  readonly sortKey: number;
  readonly port: number;
}

const MELODIC_CHANNELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15] as const;
const meta = (tick: number, type: number, data: Uint8Array): SmfEvent => ({ kind: 'meta', tick, type, data });
const metaText = (tick: number, type: number, value: string): SmfEvent => meta(tick, type, utf8(value));
const channelEvent = (tick: number, status: number, data: number[]): SmfEvent =>
  ({ kind: 'channel', tick, status, data: Uint8Array.from(data) });

function spqToUsPerQuarter(seg: TempoSeg): number {
  return clamp(Math.round((seg.spq[0] * 1_000_000) / (SAMPLE_RATE * seg.spq[1])), 1, 0xffffff);
}

function isPercussionTrack(track: Track): boolean {
  return track.role === 'perc' || track.bus === 'drums' ||
    track.mixRole === 'kick' || track.mixRole === 'snare' || track.mixRole === 'hats';
}

function keySignature(score: Score): Uint8Array {
  const minor = ['aeolian', 'dorian', 'phrygian', 'locrian', 'harmonic_minor', 'melodic_minor'].includes(score.key.mode);
  const majorSharps = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
  const minorSharps = [-3, 4, -1, 6, 1, -4, 3, -2, 5, 0, -5, 2];
  const pc = ((score.key.tonicPc % 12) + 12) % 12;
  return Uint8Array.of((minor ? minorSharps[pc] : majorSharps[pc]) & 255, minor ? 1 : 0);
}

function conductorEvents(score: Score): OrderedEvent[] {
  const imported = (score as Partial<MidiImportedScore>).midi;
  const order = (event: SmfEvent, priority: number, sortKey = 0): OrderedEvent =>
    ({ event, order: priority, sortKey, port: 0 });
  return [
    order(metaText(0, 3, imported?.name || `${score.id} [${score.sonic.cartridge}]`), -20),
    order(meta(0, 0x59, keySignature(score)), -19),
    ...score.tempo.map((seg, i) => {
      const us = spqToUsPerQuarter(seg);
      return order(meta(Math.max(0, Math.floor(seg.tick)), 0x51, Uint8Array.of(us >>> 16, us >>> 8, us)), -18, i);
    }),
    ...score.meter.map((seg, i) => {
      const exponent = 31 - Math.clz32(Math.max(1, seg.den));
      return order(meta(Math.max(0, Math.floor(seg.tick)), 0x58, Uint8Array.of(clamp(seg.num, 1, 255), exponent, 24, 8)), -17, i);
    }),
    ...score.song.sections.map((seg, i) =>
      order(metaText(barToTick(score.meter, seg.startBar), 6, `${seg.id}:${seg.role}`), -16, i)),
  ];
}

function rpnEvents(tick: number, channel: number, parameter: number, msb: number, lsb?: number): SmfEvent[] {
  const cc = (control: number, value: number): SmfEvent => channelEvent(tick, 0xb0 | channel, [control, value]);
  const events = [cc(101, 0), cc(100, parameter), cc(6, msb)];
  if (lsb !== undefined) events.push(cc(38, lsb));
  events.push(cc(101, 127), cc(100, 127));
  return events;
}

function pitchBend(tick: number, channel: number, value: number): SmfEvent {
  const bend = clamp(Math.round(value), 0, 16383);
  return channelEvent(tick, 0xe0 | channel, [bend & 127, bend >>> 7]);
}

function trackEvents(
  track: Track,
  notes: ReturnType<typeof expandScorePatterns>[number],
  lanes: Score['song']['automation'],
  port: number,
  channel: number,
  allocateMembers: boolean,
): OrderedEvent[] {
  const events: OrderedEvent[] = [];
  const add = (event: SmfEvent, order: number, sortKey = 0): void => {
    events.push({ event, order, sortKey, port });
  };
  const midi = (track as Partial<MidiTrack>).midi;
  add(metaText(0, 3, midi?.name ?? track.id), -15);
  add(metaText(0, 4, midi?.instrumentName ?? track.instrument), -14);
  if (port) add(meta(0, 0x21, Uint8Array.of(port)), -13);

  const ranges = lanes.find((lane) => lane.param === 'pitchBendRange')?.points;
  const authoredRange = notes.reduce((max, note) =>
    (note.pitchBend ?? []).reduce((n, point) => Math.max(n, Math.ceil((Math.abs(point.v) * 8192) / 8191 / 100) * 100), max), 4800);
  if (allocateMembers && authoredRange > 12799) throw new Error('SMF: per-note pitch bend exceeds MIDI pitch bend range');

  const availableAt = new Array<number>(16).fill(0);
  const usedMembers = new Set<number>();
  const channelBend = new Map<number, number>();
  const channelTimbre = new Map<number, number>();
  for (const note of notes) {
    const noteNum = clamp(Math.round(note.midiCents / 100), 0, 127);
    const velocity = clamp(Math.round(note.velocity), 1, 127);
    const on = Math.max(0, Math.floor(note.startTick));
    const off = Math.max(on + 1, Math.floor(note.endTick));
    let member = channel;
    if (allocateMembers) {
      member = availableAt.findIndex((tick, i) => i > 0 && tick <= on);
      if (member < 0) throw new Error('SMF: MPE supports up to 15 simultaneous notes per port');
      availableAt[member] = off;
      usedMembers.add(member);
    }
    add(channelEvent(off, 0x80 | member, [noteNum, 0]), 2, noteNum);
    add(channelEvent(on, 0x90 | member, [noteNum, velocity]), 3, noteNum);

    const expression = (points: readonly MsegPoint[] | undefined, neutral: number, last: Map<number, number>,
      eventForValue: (tick: number, value: number) => SmfEvent): void => {
      if (allocateMembers && (!points?.length || points[0].t > 0) && (last.get(member) ?? neutral) !== neutral) {
        add(eventForValue(on, neutral), 4, member);
        last.set(member, neutral);
      }
      for (const point of points ?? []) {
        const tick = on + Math.round(clamp(point.t, 0, 1) * (off - on));
        // At note end the expression belongs to the finishing note; at onset it belongs to the new note.
        add(eventForValue(tick, point.v), tick === off ? 0 : 4, member);
        last.set(member, point.v);
      }
    };
    expression(note.pitchBend, 0, channelBend, (tick, cents) => {
      const range = ranges?.reduce((current, [at, next]) => at <= tick ? next : current, 4800) ?? authoredRange;
      return pitchBend(tick, member, range > 0 ? 8192 + cents * 8192 / range : 8192);
    });
    expression(note.timbre, 0, channelTimbre, (tick, value) =>
      channelEvent(tick, 0xb0 | member, [74, clamp(Math.round(value * 127), 0, 127)]));
  }

  if (usedMembers.size > 0) {
    for (const event of rpnEvents(0, 0, 6, Math.max(...usedMembers))) add(event, -12);
    if (authoredRange !== 4800) {
      for (const member of usedMembers) {
        for (const event of rpnEvents(0, member, 0, Math.floor(authoredRange / 100), authoredRange % 100)) add(event, -11);
      }
    }
  }
  for (const lane of lanes) {
    for (const [tick, value] of lane.points) {
      const value7 = clamp(Math.round(lane.unit === 'midi7' ? value : value * 127 / 1000), 0, 127);
      switch (lane.param) {
        case 'cc1':
        case 'cc74':
          add(channelEvent(tick, 0xb0 | channel, [lane.param === 'cc1' ? 1 : 74, value7]), 1);
          break;
        case 'channelPressure':
          add(channelEvent(tick, 0xd0 | channel, [value7]), 1);
          break;
        case 'pitchBend':
          add(pitchBend(tick, channel, lane.unit === 'midi14' ? value : value * 16383 / 1000), 1);
          break;
        case 'pitchBendRange': {
          const cents = clamp(Math.round(value), 0, 12799);
          for (const event of rpnEvents(tick, channel, 0, Math.floor(cents / 100), cents % 100)) add(event, -10);
          break;
        }
        case 'mpeZone':
          for (const event of rpnEvents(tick, channel, 6, clamp(Math.round(value), 0, 15))) add(event, -11);
          break;
      }
    }
  }
  return events;
}

function sortEvents(events: OrderedEvent[]): OrderedEvent[] {
  return events.sort((a, b) => a.event.tick - b.event.tick || a.order - b.order || a.sortKey - b.sortKey);
}

/** Export MIDI notes, tempo/meter and expression using ordinary MIDI channel messages and MPE RPNs. */
export function exportScoreToMidi(score: Score, options: MidiExportOptions = {}): Uint8Array {
  const format = options.format ?? 1;
  const imported = (score as Partial<MidiImportedScore>).midi;
  const linear = score.song.sections.length === 1 && score.song.sections[0].id === 'midi_take' &&
    score.song.sections[0].order.every((entry) => entry.atBar === 0 && entry.repeat === 1);
  const expanded = expandScorePatterns(imported && linear && barToTick(score.meter, 0) > 0 ? {
    // A meter change before the first complete bar can move bar zero. The imported
    // pattern is linear, so expand its notes from tick zero while exporting the actual meter.
    ...score, meter: [{ tick: 0, num: 4, den: 4 }],
    song: { ...score.song, sections: [{ ...score.song.sections[0], bars: Math.max(1, Math.ceil(imported.endTick / (PPQ * 4))) }] },
  } : score);
  const conductor = conductorEvents(score);
  const importedPorts = new Set(score.song.tracks.flatMap((track) => {
    const port = (track as Partial<MidiTrack>).midi?.port;
    return port === undefined ? [] : [port];
  }));
  const mpeTracks = score.song.tracks.map((track, i) => !(track as Partial<MidiTrack>).midi &&
    expanded[i].some((note) => note.pitchBend?.length || note.timbre?.length));
  const hasPlainTrack = score.song.tracks.some((track, i) => !(track as Partial<MidiTrack>).midi && !mpeTracks[i]);
  const usedPorts = new Set(importedPorts);
  if (hasPlainTrack) usedPorts.add(0);
  const newPort = (): number => {
    for (let i = 0; i < 128; i++) {
      if (usedPorts.has(i)) continue;
      usedPorts.add(i);
      return i;
    }
    throw new Error('SMF: no MIDI port available for another track');
  };

  let melodicCursor = 0;
  let percussionCount = 0;
  const tracks = score.song.tracks.map((track, i) => {
    const midi = (track as Partial<MidiTrack>).midi;
    const mpe = mpeTracks[i];
    const percussion = isPercussionTrack(track);
    const channel = midi?.channel ?? (mpe ? 0 : percussion ? 9 : MELODIC_CHANNELS[melodicCursor++ % MELODIC_CHANNELS.length]);
    const needsPort = mpe || importedPorts.has(0) ||
      (format === 0 && (percussion ? percussionCount++ > 0 : melodicCursor > MELODIC_CHANNELS.length));
    const port = midi?.port ?? (needsPort ? newPort() : 0);
    return trackEvents(track, expanded[i], score.song.automation.filter((lane) => lane.target === track.id), port, channel, mpe);
  });

  const preserveEnd = (events: SmfEvent[]): SmfEvent[] => {
    if (imported && imported.endTick > (events.at(-1)?.tick ?? 0)) {
      events.push(meta(imported.endTick, 0x2f, new Uint8Array()));
    }
    return events;
  };
  if (format === 0) {
    const merged = sortEvents([...conductor, ...tracks.flat().filter(({ event }) => event.kind !== 'meta')]);
    const events: SmfEvent[] = [];
    let port = 0;
    for (const entry of merged) {
      if (entry.event.kind === 'channel' && entry.port !== port) {
        port = entry.port;
        events.push(meta(entry.event.tick, 0x21, Uint8Array.of(port)));
      }
      events.push(entry.event);
    }
    return encodeSmf({ format, division: score.clock.ppq || PPQ, tracks: [preserveEnd(events)] });
  }
  return encodeSmf({
    format, division: score.clock.ppq || PPQ,
    tracks: [preserveEnd(sortEvents(conductor).map(({ event }) => event)),
      ...tracks.map((events) => sortEvents(events).map(({ event }) => event))],
  });
}

/** Backward-compatible Type 1 export entry point. */
export const encodeScoreToMidi = exportScoreToMidi;

/** Summarize a binary SMF for inspection without expanding it into a Score. */
export function parseMidiSummary(bytes: Uint8Array): MidiSummary {
  const smf = decodeSmf(bytes);
  const tempos: MidiTempoEventSummary[] = [];
  const timeSignatures: MidiTimeSignatureSummary[] = [];
  const trackNames: string[] = [];
  const channels = new Set<number>();
  let noteCount = 0;
  for (const track of smf.tracks) {
    let name = '';
    for (const event of track) {
      const { data, tick } = event;
      if (event.kind === 'channel') {
        channels.add(event.status & 15);
        if ((event.status & 0xf0) === 0x90 && data[1] > 0) noteCount++;
      } else if (event.kind === 'meta') {
        if (event.type === 3 && !name) name = readMidiText(data);
        if (event.type === 0x51 && data.length === 3) {
          const usPerQuarter = readMidiTempo(data);
          tempos.push({ tick, usPerQuarter, bpmMilli: usPerQuarter ? Math.round(60_000_000_000 / usPerQuarter) : 0 });
        }
        if (event.type === 0x58 && data.length >= 2 && data[1] <= 30) {
          timeSignatures.push({ tick, num: data[0], den: 1 << data[1] });
        }
      }
    }
    trackNames.push(name);
  }
  return { format: smf.format, trackCount: smf.tracks.length, division: smf.division, tempos, timeSignatures, trackNames, noteCount, channelsUsed: [...channels].sort((a, b) => a - b) };
}
