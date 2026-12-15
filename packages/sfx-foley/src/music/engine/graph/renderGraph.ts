/**
 * Deterministic offline RenderGraph renderer in Float64 (`renderGraph.ts`).
 *
 * Renders all tracks in sorted `track.id` order (canonical string `<` / `>`, never `localeCompare`),
 * accumulates whole-note stereo voices into per-track stems, applies stem conditioning,
 * mixes buses with `MixPlan` inserts/ducks/sends/silences, and returns exact-length Float64 buffers.
 */
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  type BusId,
  type Instrument,
  type MixPlan,
  type MixPlanStem,
  type NoteCtx,
  type RenderGraph,
  type RenderTrack,
  type Voice,
} from '@sakugra/contracts';
import { createBuiltinEffectRegistry } from '../fx/index.ts';
import {
  applyStemConditioning,
  compareIds,
  createEmptyBusMap,
  lookupRegistry,
  mixBuses,
  type EffectRegistry,
  type MixBusesOptions,
  type StereoFloat64Buffer,
} from './mixBuses.ts';

export type InstrumentRegistry = ReadonlyMap<string, Instrument<unknown>> | Readonly<Record<string, Instrument<unknown>>>;
export type PatchRegistry = ReadonlyMap<string, unknown> | Readonly<Record<string, unknown>>;

export interface RenderGraphOptions {
  readonly instruments: InstrumentRegistry;
  readonly effects?: EffectRegistry;
  readonly patches?: PatchRegistry;
  readonly mixPlan?: MixPlan;
  readonly noteCtx?: NoteCtx;
  readonly preferRenderTrack?: boolean;
  /** Optional post-bus injections (e.g. hero cues) summed before section contour and vacuum gate. */
  readonly postBusInjects?: Partial<Record<BusId, StereoFloat64Buffer>>;
  /** Optional section gain ramp in ms (default `5` ms for v1 byte parity; `150` ms for v2 comfort). */
  readonly sectionRampMs?: number;
  /** Optional ADAA rational soft clipping per bus after `postBusInjects` and before section contour. */
  readonly busSoftClip?: MixBusesOptions['busSoftClip'];
}

export interface RenderGraphResult {
  readonly length: number;
  readonly premaster: StereoFloat64Buffer;
  readonly buses: Record<BusId, StereoFloat64Buffer>;
  readonly stems: Record<string, StereoFloat64Buffer>;
}

function addVoiceToBuffer(buf: StereoFloat64Buffer, voice: Voice, graphLength: number): void {
  const voiceLen = Math.min(voice.l.length, voice.r.length);
  const start = voice.start;
  const srcStart = start < 0 ? -start : 0;
  const dstStart = start < 0 ? 0 : start;
  const copyLen = Math.min(voiceLen - srcStart, graphLength - dstStart);
  if (copyLen <= 0) return;

  const { l, r } = buf;
  const vl = voice.l;
  const vr = voice.r;
  for (let i = 0; i < copyLen; i++) {
    l[dstStart + i] += vl[srcStart + i];
    r[dstStart + i] += vr[srcStart + i];
  }
}

function shouldUseRenderTrack(
  inst: Instrument<unknown>,
  track: RenderTrack,
  preferRenderTrack: boolean,
): boolean {
  if (!inst.renderTrack || track.notes.length === 0) return false;
  if (!preferRenderTrack) return false;
  if (inst.kind === 'drum_synth') return true;
  for (let i = 0; i < track.notes.length; i++) {
    const art = track.notes[i].art;
    if (art === NOTE_ART_CODE.slide || art === NOTE_ART_CODE.legato) {
      return true;
    }
  }
  return false;
}

function resolvePatch(patches: PatchRegistry | undefined, track: RenderTrack): Record<string, unknown> {
  if (!patches) return {};
  const byTrack = lookupRegistry(patches, track.id);
  if (byTrack !== undefined && typeof byTrack === 'object' && byTrack !== null) {
    return byTrack as Record<string, unknown>;
  }
  const bySha = lookupRegistry(patches, track.patchSha256);
  if (bySha !== undefined && typeof bySha === 'object' && bySha !== null) {
    return bySha as Record<string, unknown>;
  }
  const byInst = lookupRegistry(patches, track.instrument);
  if (byInst !== undefined && typeof byInst === 'object' && byInst !== null) {
    return byInst as Record<string, unknown>;
  }
  return {};
}

const DEFAULT_NOTE_CTX: NoteCtx = {
  sampleRate: SAMPLE_RATE,
  keyTonicPc: 0,
  tension: () => 0.5,
};

/** Render a `RenderGraph` + optional `MixPlan` deterministically into Float64 premaster, buses, and stems. */
export function renderRenderGraph(graph: RenderGraph, options: RenderGraphOptions): RenderGraphResult {
  const length = Math.max(0, Math.round(graph.length));
  const ctx = options.noteCtx ?? DEFAULT_NOTE_CTX;
  const effects = options.effects ?? createBuiltinEffectRegistry();
  const preferRenderTrack = options.preferRenderTrack ?? true;

  const buses = createEmptyBusMap(length);
  const stems: Record<string, StereoFloat64Buffer> = {};

  const stemPlanMap = new Map<string, MixPlanStem>();
  if (options.mixPlan) {
    for (let i = 0; i < options.mixPlan.stems.length; i++) {
      const s = options.mixPlan.stems[i];
      stemPlanMap.set(s.trackId, s);
    }
  }

  // Always process tracks strictly in canonical sorted `track.id` order
  const sortedTracks = [...graph.tracks].sort((a, b) => compareIds(a.id, b.id));

  for (let t = 0; t < sortedTracks.length; t++) {
    const track = sortedTracks[t];
    const inst = lookupRegistry(options.instruments, track.instrument);
    if (!inst) {
      throw new Error(`renderRenderGraph: unknown instrument "${track.instrument}" on track "${track.id}"`);
    }
    const patch = resolvePatch(options.patches, track);
    const stemBuf: StereoFloat64Buffer = {
      l: new Float64Array(length),
      r: new Float64Array(length),
    };

    if (shouldUseRenderTrack(inst, track, preferRenderTrack) && inst.renderTrack) {
      const voice = inst.renderTrack(track.notes, patch, ctx);
      addVoiceToBuffer(stemBuf, voice, length);
    } else {
      const sortedNotes = [...track.notes].sort((a, b) =>
        a.start !== b.start ? a.start - b.start : compareIds(a.id, b.id),
      );
      for (let n = 0; n < sortedNotes.length; n++) {
        const voice = inst.renderNote(sortedNotes[n], patch, ctx);
        addVoiceToBuffer(stemBuf, voice, length);
      }
    }

    for (const spec of track.inserts ?? []) {
      const effect = lookupRegistry(effects, spec.kind);
      if (effect) effect.process(stemBuf.l, stemBuf.r, spec);
    }
    applyStemConditioning(stemBuf, stemPlanMap.get(track.id), ctx.sampleRate);
    stems[track.id] = stemBuf;

    const targetBus = buses[track.bus];
    for (let i = 0; i < length; i++) {
      targetBus.l[i] += stemBuf.l[i];
      targetBus.r[i] += stemBuf.r[i];
    }
  }

  const mixExtra: MixBusesOptions | undefined =
    options.postBusInjects || options.sectionRampMs !== undefined || options.busSoftClip
      ? {
          postBusInjects: options.postBusInjects,
          sectionRampMs: options.sectionRampMs,
          busSoftClip: options.busSoftClip,
        }
      : undefined;

  const premaster = mixBuses(
    length,
    buses,
    graph.buses,
    effects,
    options.mixPlan,
    ctx.sampleRate,
    mixExtra,
  );
  return { length, premaster, buses, stems };
}
