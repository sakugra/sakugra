/** Browser-safe Standard MIDI Files and conversion to integer Sakugra score time. */
import {
  PPQ,
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  sha256Hex,
  tickToSample,
  type AutomationLane,
  type MeterSeg,
  type MsegPoint,
  type NoteEvent,
  type Score,
  type ScoreKey,
  type TempoSeg,
  type Track,
} from '@sakugra/contracts';

export type SmfEvent =
  | { readonly kind: 'channel'; readonly tick: number; readonly status: number; readonly data: Uint8Array }
  | { readonly kind: 'meta'; readonly tick: number; readonly type: number; readonly data: Uint8Array }
  | { readonly kind: 'sysex'; readonly tick: number; readonly status: 0xf0 | 0xf7; readonly data: Uint8Array };

export interface SmfFile {
  readonly format: 0 | 1;
  readonly division: number;
  readonly tracks: readonly (readonly SmfEvent[])[];
}

const HEADER = 0x4d546864; // MThd
const TRACK = 0x4d54726b; // MTrk
const MAX_VLQ = 0x0fffffff;
const textDecoder = new TextDecoder();

function pushUint16(out: number[], value: number): void {
  out.push((value >>> 8) & 255, value & 255);
}

function pushUint32(out: number[], value: number): void {
  pushUint16(out, value >>> 16);
  pushUint16(out, value & 0xffff);
}

function pushVlq(out: number[], value: number): void {
  if (!Number.isInteger(value) || value < 0 || value > MAX_VLQ) throw new Error('SMF: invalid VLQ value');
  if (value >= 0x200000) out.push((value >>> 21) | 128);
  if (value >= 0x4000) out.push(((value >>> 14) & 127) | 128);
  if (value >= 0x80) out.push(((value >>> 7) & 127) | 128);
  out.push(value & 127);
}

function checkHeader(format: number, division: number, trackCount: number): asserts format is 0 | 1 {
  if (format !== 0 && format !== 1) throw new Error('SMF: only Type 0 and Type 1 are supported');
  if (!Number.isInteger(division) || division <= 0 || division >= 0x8000) throw new Error('SMF: expected PPQ time division');
  if (!trackCount || trackCount > 0xffff || (format === 0 && trackCount !== 1)) throw new Error('SMF: invalid track count');
}

function channelDataLength(status: number): number {
  const family = status & 0xf0;
  return family === 0xc0 || family === 0xd0 ? 1 : 2;
}

function decodeTrack(bytes: Uint8Array): SmfEvent[] {
  const events: SmfEvent[] = [];
  let pos = 0;
  let tick = 0;
  let runningStatus = 0;
  const readByte = (): number => {
    if (pos >= bytes.length) throw new Error('SMF: truncated track event');
    return bytes[pos++];
  };
  const readVlq = (): number => {
    let value = 0;
    for (let i = 0; i < 4; i++) {
      const byte = readByte();
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
    throw new Error('SMF: VLQ exceeds four bytes');
  };
  const readData = (length: number): Uint8Array => {
    if (pos + length > bytes.length) throw new Error('SMF: truncated event data');
    const data = new Uint8Array(bytes.subarray(pos, pos + length));
    pos += length;
    return data;
  };
  while (pos < bytes.length) {
    tick += readVlq();
    const next = bytes[pos];
    const status = next >= 128 ? readByte() : runningStatus;
    if (status >= 0x80 && status < 0xf0) {
      runningStatus = status;
      const data = readData(channelDataLength(status));
      if (data.some((byte) => byte >= 128)) throw new Error('SMF: invalid channel data byte');
      events.push({ kind: 'channel', tick, status, data });
      continue;
    }
    runningStatus = 0;
    if (status === 0xff) {
      const type = readByte();
      const data = readData(readVlq());
      events.push({ kind: 'meta', tick, type, data });
      if (type === 0x2f) {
        if (data.length || pos !== bytes.length) throw new Error('SMF: invalid end-of-track event');
        return events;
      }
    } else if (status === 0xf0 || status === 0xf7) {
      events.push({ kind: 'sysex', tick, status, data: readData(readVlq()) });
    } else {
      throw new Error('SMF: invalid or missing event status');
    }
  }
  throw new Error('SMF: missing end-of-track event');
}

/** Decode absolute ticks in the file's original PPQ, retaining channel, meta and SysEx data. */
export function decodeSmf(bytes: Uint8Array): SmfFile {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 14 || view.getUint32(0) !== HEADER) throw new Error('SMF: missing MThd header');
  const headerSize = view.getUint32(4);
  if (headerSize < 6 || 8 + headerSize > bytes.length) throw new Error('SMF: invalid MThd length');
  const format = view.getUint16(8);
  const trackCount = view.getUint16(10);
  const division = view.getUint16(12);
  checkHeader(format, division, trackCount);
  const tracks: SmfEvent[][] = [];
  for (let pos = 8 + headerSize; pos < bytes.length;) {
    if (pos + 8 > bytes.length) throw new Error('SMF: truncated chunk header');
    const type = view.getUint32(pos);
    const end = pos + 8 + view.getUint32(pos + 4);
    if (end > bytes.length) throw new Error('SMF: truncated chunk');
    if (type === TRACK) tracks.push(decodeTrack(bytes.subarray(pos + 8, end)));
    pos = end;
  }
  if (tracks.length !== trackCount) throw new Error('SMF: MTrk count does not match MThd');
  return { format, division, tracks };
}

/** Write either SMF type. Equal-tick events retain the caller's order. */
export function encodeSmf(file: SmfFile): Uint8Array {
  checkHeader(file.format, file.division, file.tracks.length);
  const header: number[] = [];
  pushUint32(header, HEADER);
  pushUint32(header, 6);
  pushUint16(header, file.format);
  pushUint16(header, file.tracks.length);
  pushUint16(header, file.division);
  const chunks: Uint8Array[] = [Uint8Array.from(header)];
  let totalLength = header.length;
  for (const track of file.tracks) {
    const body: number[] = [];
    let tick = 0;
    let ended = false;
    for (const event of track) {
      if (ended) throw new Error('SMF: events after end-of-track');
      pushVlq(body, event.tick - tick);
      tick = event.tick;
      if (event.kind === 'channel') {
        if (!Number.isInteger(event.status) || event.status < 0x80 || event.status >= 0xf0 ||
            event.data.length !== channelDataLength(event.status) || event.data.some((byte) => byte >= 128)) {
          throw new Error('SMF: invalid channel event');
        }
        body.push(event.status);
      } else {
        if (event.kind === 'meta') {
          body.push(0xff, event.type);
          ended = event.type === 0x2f;
          if (ended && event.data.length) throw new Error('SMF: invalid end-of-track event');
        } else {
          body.push(event.status);
        }
        pushVlq(body, event.data.length);
      }
      for (const byte of event.data) body.push(byte);
    }
    if (!ended) body.push(0, 0xff, 0x2f, 0);
    const chunkHeader: number[] = [];
    pushUint32(chunkHeader, TRACK);
    pushUint32(chunkHeader, body.length);
    chunks.push(Uint8Array.from(chunkHeader), Uint8Array.from(body));
    totalLength += 8 + body.length;
  }
  const bytes = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export const readMidiTempo = (data: Uint8Array): number => data[0] * 65536 + data[1] * 256 + data[2];
export const readMidiText = (data: Uint8Array): string => textDecoder.decode(data);

export const MIDI_AUTOMATION_PARAMS = ['cc1', 'cc74', 'channelPressure', 'pitchBend', 'pitchBendRange', 'mpeZone'] as const;
export type MidiAutomationParam = (typeof MIDI_AUTOMATION_PARAMS)[number];

/** Preserve the port and channel address of imported Score tracks, including MPE members. */
export interface MidiTrack extends Track {
  readonly midi: {
    readonly port: number;
    readonly channel: number;
    readonly name: string;
    readonly instrumentName?: string;
  };
}

export interface MidiImportedScore extends Score {
  readonly midi: { readonly name: string; readonly endTick: number };
}

export interface MidiImportOptions {
  readonly authorship?: 'human' | 'midi_import';
  readonly cartridgeId?: Score['sonic']['cartridge'];
}

type TimedValue = readonly [tick: number, value: number];
interface ActiveNote {
  readonly track: ImportedTrack;
  readonly tick: number;
  readonly pitch: number;
  readonly velocity: number;
  readonly initialBend: number;
  readonly initialTimbre: number;
  readonly bends: TimedValue[];
  readonly timbres: TimedValue[];
}
interface ImportedTrack {
  readonly track: MidiTrack;
  readonly notes: NoteEvent[];
  readonly automation: Map<MidiAutomationParam, TimedValue[]>;
}
interface ChannelState {
  rpnMsb: number;
  rpnLsb: number;
  rangeCents?: number;
  bend: number;
  timbre: number;
  readonly active: Map<number, ActiveNote[]>;
}

function rescaleTick(tick: number, division: number): number {
  // Split before multiplication to keep this exact even with many large deltas.
  return Math.floor(tick / division) * PPQ + Math.floor(((tick % division) * PPQ * 2 + division) / (2 * division));
}

function noteCurve(points: TimedValue[], initial: number, start: number, duration: number): MsegPoint[] | undefined {
  if (points.length === 0 && initial === 0) return undefined;
  if (points[0]?.[0] !== start) points.unshift([start, initial]);
  return points.map(([tick, value]) => ({ t: (tick - start) / duration, v: value }));
}

function finishNote(note: ActiveNote, endTick: number): void {
  const duration = Math.max(1, endTick - note.tick);
  const pitchBend = noteCurve(note.bends, note.initialBend, note.tick, duration);
  const timbre = noteCurve(note.timbres, note.initialTimbre, note.tick, duration);
  note.track.notes.push({
    t: note.tick, d: duration, p: { midi: note.pitch }, v: note.velocity,
    ...(pitchBend ? { pitchBend } : {}), ...(timbre ? { timbre } : {}),
  });
}

function addPoint(points: TimedValue[], tick: number, value: number): void {
  if (points.at(-1)?.[0] === tick) points[points.length - 1] = [tick, value];
  else points.push([tick, value]);
}

function instrumentForMidi(name: string, percussion: boolean): string {
  if (percussion) return 'drum_synth';
  // Sakugra instrument meta events can be restored directly. DAW patch labels use the piano fallback.
  return /^music\.patches\.[a-z0-9_]+$/.test(name) ? name : 'music.patches.felt_piano';
}

/** Convert a take to a score with one track per source track/port/channel and one linear arrangement. */
export function importMidiToScore(bytes: Uint8Array, options: MidiImportOptions = {}): MidiImportedScore {
  const smf = decodeSmf(bytes);
  const hash = sha256Hex(bytes);
  const imported = new Map<string, ImportedTrack>();
  const trackIds = new Set<string>();
  const channelStates = new Map<number, ChannelState>();
  const zones = new Map<number, { lower: number; upper: number }>();
  const tempoMap = new Map([[0, 500_000]]);
  const meterMap = new Map<number, MeterSeg>([[0, { tick: 0, num: 4, den: 4 }]]);
  let key: ScoreKey = { tonicPc: 0, mode: 'ionian' };
  let hasKey = false;
  let endTick = 0;

  const sources = smf.tracks.map((events) => ({
    name: readMidiText(events.find((event) => event.kind === 'meta' && event.type === 3)?.data ?? new Uint8Array()),
    instrument: readMidiText(events.find((event) => event.kind === 'meta' && event.type === 4)?.data ?? new Uint8Array()),
    port: 0,
  }));
  // Channel state is shared by tracks on the same MIDI port.
  const timeline = smf.tracks.flatMap((events, trackIndex) => events.map((event) => ({ event, trackIndex })));
  timeline.sort((a, b) => a.event.tick - b.event.tick || a.trackIndex - b.trackIndex);

  for (const { event, trackIndex } of timeline) {
    const tick = rescaleTick(event.tick, smf.division);
    if (!Number.isSafeInteger(tick)) throw new Error('SMF: score tick exceeds integer precision');
    endTick = tick;
    const source = sources[trackIndex];
    const data = event.data;
    if (event.kind === 'meta') {
      if (event.type === 0x51 && data.length === 3 && readMidiTempo(data) > 0) tempoMap.set(tick, readMidiTempo(data));
      if (event.type === 0x58 && data.length >= 2 && data[0] > 0 && data[1] <= 12) {
        meterMap.set(tick, { tick, num: data[0], den: 1 << data[1] });
      }
      if (event.type === 0x21 && data.length === 1) source.port = data[0];
      if (event.type === 0x59 && data.length === 2 && !hasKey) {
        const fifths = data[0] > 127 ? data[0] - 256 : data[0];
        const minor = data[1] === 1;
        key = { tonicPc: ((fifths * 7 + (minor ? 9 : 0)) % 12 + 12) % 12, mode: minor ? 'aeolian' : 'ionian' };
        hasKey = true;
      }
      continue;
    }
    if (event.kind !== 'channel') continue;

    const channel = event.status & 15;
    const address = source.port * 16 + channel;
    const family = event.status & 0xf0;
    let zone = zones.get(source.port);
    const isMember = !!zone && ((channel > 0 && channel <= zone.lower) || (channel < 15 && channel >= 15 - zone.upper));
    const percussion = channel === 9 && !isMember;
    const sourceKey = `${trackIndex}:${address}`;
    let track = imported.get(sourceKey);
    if (!track) {
      const name = source.name || `MIDI track ${trackIndex + 1}`;
      let id = name;
      // Source names can be repeated, or one source can carry several MIDI channels.
      const suffix = `${trackIndex + 1}.${source.port + 1}.${channel + 1}`;
      while (trackIds.has(id)) id += ` (${suffix})`;
      trackIds.add(id);
      track = {
        track: {
          id, role: percussion ? 'perc' : 'bed', mixRole: percussion ? 'kick' : 'pad',
          instrument: instrumentForMidi(source.instrument, percussion),
          bus: percussion ? 'drums' : 'music', gainCdB: 0, swingPct: 0, pocketUs: 0, sigmaUs: 0,
          midi: {
            port: source.port, channel, name,
            ...(source.instrument ? { instrumentName: source.instrument } : {}),
          },
        },
        notes: [],
        automation: new Map(),
      };
      imported.set(sourceKey, track);
    }
    let state = channelStates.get(address);
    if (!state) {
      state = { rpnMsb: 127, rpnLsb: 127, bend: 8192, timbre: 0, active: new Map() };
      channelStates.set(address, state);
    }
    const addAutomation = (param: MidiAutomationParam, value: number): void => {
      let points = track.automation.get(param);
      if (!points) track.automation.set(param, points = []);
      addPoint(points, tick, value);
    };
    const bendCents = (): number => (state.bend - 8192) * (state.rangeCents ?? (isMember ? 4800 : 200)) / 8192;
    const applyExpression = (lane: 'bends' | 'timbres', value: number): boolean => {
      let attached = false;
      if (isMember) {
        for (const notes of state.active.values()) {
          for (const note of notes) {
            addPoint(note[lane], tick, value);
            attached = true;
          }
        }
      }
      return attached;
    };
    const [a, b] = data;
    if (family === 0x90 && b > 0) {
      let notes = state.active.get(a);
      if (!notes) state.active.set(a, notes = []);
      notes.push({
        track, tick, pitch: a, velocity: b,
        initialBend: isMember ? bendCents() : 0, initialTimbre: isMember ? state.timbre / 127 : 0,
        bends: [], timbres: [],
      });
    } else if (family === 0x80 || (family === 0x90 && b === 0)) {
      const notes = state.active.get(a);
      const note = notes?.shift();
      if (note) finishNote(note, tick);
      if (notes?.length === 0) state.active.delete(a);
    } else if (family === 0xe0) {
      state.bend = a | (b << 7);
      if (!applyExpression('bends', bendCents())) addAutomation('pitchBend', state.bend);
    } else if (family === 0xd0) {
      addAutomation('channelPressure', a);
    } else if (family === 0xb0) {
      if (a === 1) addAutomation('cc1', b);
      if (a === 74) {
        state.timbre = b;
        if (!applyExpression('timbres', b / 127)) addAutomation('cc74', b);
      }
      if (a === 101) state.rpnMsb = b;
      if (a === 100) state.rpnLsb = b;
      if (a === 99 || a === 98) {
        state.rpnMsb = 127;
        state.rpnLsb = 127;
      }
      if (state.rpnMsb === 0 && state.rpnLsb === 0 && (a === 6 || a === 38)) {
        const range = state.rangeCents ?? (isMember ? 4800 : 200);
        state.rangeCents = a === 6 ? b * 100 + range % 100 : Math.floor(range / 100) * 100 + Math.min(99, b);
        addAutomation('pitchBendRange', state.rangeCents);
        if (state.bend !== 8192) applyExpression('bends', bendCents());
      }
      if (state.rpnMsb === 0 && state.rpnLsb === 6 && a === 6 && (channel === 0 || channel === 15)) {
        if (!zone) zones.set(source.port, zone = { lower: 0, upper: 0 });
        const count = Math.min(15, b);
        if (channel === 0) {
          zone.lower = count;
          zone.upper = Math.min(zone.upper, Math.max(0, 14 - count));
        } else {
          zone.upper = count;
          zone.lower = Math.min(zone.lower, Math.max(0, 14 - count));
        }
        addAutomation('mpeZone', count);
      }
    }
  }

  for (const state of channelStates.values()) {
    for (const notes of state.active.values()) for (const note of notes) finishNote(note, endTick);
  }

  const tempo: TempoSeg[] = [];
  for (const [tick, us] of [...tempoMap].sort(([a], [b]) => a - b)) {
    const previous = tempo.at(-1);
    // At 48 kHz, one microsecond is exactly 6 / 125 samples.
    tempo.push({ tick, sample: previous ? tickToSample(previous, tick) : 0, spq: [us * 6, 125] });
  }
  const meter = [...meterMap.values()].sort((a, b) => a.tick - b.tick);
  const tracks = [...imported.values()];
  for (const track of tracks) {
    track.notes.sort((a, b) => a.t - b.t);
    for (const note of track.notes) endTick = Math.max(endTick, note.t + note.d);
  }
  // Imported patterns store absolute ticks relative to the beginning of the performance.
  const lastMeter = meter[meter.length - 1];
  const barsBefore = meter.slice(0, -1).reduce((count, seg, i) =>
    count + Math.floor((meter[i + 1].tick - seg.tick) / Math.round(PPQ * 4 * seg.num / seg.den)), 0);
  const bars = Math.max(1, barsBefore + Math.ceil((endTick - lastMeter.tick) / Math.round(PPQ * 4 * lastMeter.num / lastMeter.den)));
  const automation: AutomationLane[] = tracks.flatMap(({ track, automation: lanes }) =>
    [...lanes].map(([param, points]) => ({
      id: `${track.id}:${param}`, target: track.id, param,
      unit: param === 'pitchBend' ? 'midi14' : param === 'pitchBendRange' ? 'cents' : 'midi7',
      points,
    })));
  return {
    schema: 'sakugra.score/1',
    midi: { name: sources[0].name, endTick },
    id: `midi_${hash.slice(0, 16)}`,
    seed: Number.parseInt(hash.slice(0, 8), 16),
    salt: hash,
    composerVersion: '0.1.0',
    clock: {
      sampleRate: SAMPLE_RATE, fps: 60, ppq: PPQ,
      totalFrames: Math.max(1, Math.ceil(tickToSample(tempo[tempo.length - 1], endTick) / SAMPLES_PER_FRAME)),
    },
    tempo, meter, key,
    brief: { arc: 'Imported MIDI performance', heroes: tracks.filter((t) => t.notes.length).slice(0, 3).map((t) => t.track.id), climaxTick: 0 },
    sonic: { cartridge: options.cartridgeId ?? 'S-B1', visual: [] },
    tension: [], anchors: [], locks: [],
    song: {
      tracks: tracks.map((t) => t.track),
      patterns: tracks.map((t, i) => ({ id: `midi_pattern_${i}`, lengthTicks: Math.max(1, endTick), notes: t.notes })),
      sections: [{
        id: 'midi_take', role: 'theme', startBar: 0, bars, energy: 800,
        order: tracks.map((t, i) => ({ trackId: t.track.id, patternId: `midi_pattern_${i}`, atBar: 0, repeat: 1 })),
      }],
      chords: [], automation, cues: [],
    },
    takes: [{ kind: 'midi', sha256: hash }],
    authorship: options.authorship ?? 'midi_import',
  };
}
