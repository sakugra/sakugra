/**
 * S2 4-layer hero impact instrument & cue adapter in Float64 (`heroImpactInstrument.ts`).
 *
 * Adapts `renderHeroImpactChain` (riser -> vacuum silence -> 4-layer crisp hit -> pre-delayed
 * true-stereo bloom) into a whole-note `Instrument` returning Float64 stereo `Voice`s.
 */
import {
  NOTE_ART_CODE,
  SAMPLE_RATE,
  clamp,
  pow,
  type AcousticSpace,
  type CompiledNote,
  type Instrument,
  type MusicCue,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { renderHeroImpactChain, type HeroImpactChain, type HeroImpactOpts, type OscShape } from '../musicality.ts';

export interface HeroImpactPatch {
  readonly riserSec?: number;
  readonly vacuumMs?: number;
  readonly tailSec?: number;
  readonly space?: AcousticSpace;
  readonly preDelayMs?: number;
  readonly riserStartHz?: number;
  readonly riserSemitones?: number;
  readonly riserShape?: OscShape;
  readonly airDb?: number;
  readonly gain?: number;
  /** `'impact'` aligns `chain.impactIndex` to `note.start`; `'riser_start'` aligns index 0 to `note.start`. */
  readonly align?: 'impact' | 'riser_start';
}

export interface HeroImpactTiming {
  readonly vacuumStartOffset: number;
  readonly impactOffset: number;
  readonly totalLength: number;
}

function buildChain(note: CompiledNote, patch: Readonly<HeroImpactPatch>, ctx: NoteCtx): HeroImpactChain {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const riserStartHz =
    patch.riserStartHz ??
    (note.midiCents > 0 ? clamp(440 * pow(2, (note.midiCents - 6900) / 1200), 55, 880) : 220);
  const opts: HeroImpactOpts = {
    sampleRate: sr,
    riserSec: patch.riserSec ?? 1.2,
    vacuumMs: patch.vacuumMs ?? 120,
    tailSec: patch.tailSec ?? 2.5,
    space: patch.space ?? 'vast_sanctuary',
    preDelayMs: patch.preDelayMs ?? 35,
    riserStartHz,
    riserSemitones: patch.riserSemitones ?? 12,
    riserShape: patch.riserShape ?? 'saw',
    airDb: patch.airDb ?? 0,
    seed: note.seed || 8191,
  };
  return renderHeroImpactChain(opts);
}

function renderHeroImpactNote(note: CompiledNote, patch: Readonly<HeroImpactPatch>, ctx: NoteCtx): Voice {
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const chain = buildChain(note, patch, ctx);
  const artScale =
    note.art === NOTE_ART_CODE.accent ? 1.2
    : note.art === NOTE_ART_CODE.ghost ? 0.5
    : 1.0;
  const gain = (patch.gain ?? 0.85) * vel01 * artScale;

  const align = patch.align ?? 'impact';
  const rawStart = align === 'riser_start' ? note.start : note.start - chain.impactIndex;
  const trim = rawStart < 0 ? -rawStart : 0;
  const voiceStart = Math.max(0, rawStart);
  const outLen = Math.max(1, chain.left.length - trim);

  const l = new Float64Array(outLen);
  const r = new Float64Array(outLen);
  for (let i = 0; i < outLen; i++) {
    l[i] = chain.left[trim + i] * gain;
    r[i] = chain.right[trim + i] * gain;
  }

  return { start: voiceStart, l, r };
}

/** Render an explicit S2 `impact` `MusicCue` into a Float64 `Voice`. */
export function renderHeroImpactCue(
  cue: Extract<MusicCue, { readonly kind: 'impact' }>,
  opts: {
    readonly riserSamples: number;
    readonly vacuumSamples: number;
    readonly seed?: number;
    readonly space?: AcousticSpace;
    readonly airDb?: number;
    readonly gain?: number;
  },
): Voice {
  const sr = SAMPLE_RATE;
  const chain = renderHeroImpactChain({
    sampleRate: sr,
    riserSec: opts.riserSamples / sr,
    vacuumMs: (opts.vacuumSamples * 1000) / sr,
    tailSec: cue.bloomSamples / sr,
    preDelayMs: (cue.preDelaySamples * 1000) / sr,
    space: opts.space ?? 'vast_sanctuary',
    airDb: opts.airDb ?? 0,
    seed: opts.seed ?? 8191,
  });
  const gain = opts.gain ?? 0.85;
  const rawStart = cue.atSample - chain.impactIndex;
  const trim = rawStart < 0 ? -rawStart : 0;
  const voiceStart = Math.max(0, rawStart);
  const outLen = Math.max(1, chain.left.length - trim);
  const l = new Float64Array(outLen);
  const r = new Float64Array(outLen);
  for (let i = 0; i < outLen; i++) {
    l[i] = chain.left[trim + i] * gain;
    r[i] = chain.right[trim + i] * gain;
  }
  return { start: voiceStart, l, r };
}

export const heroImpactInstrument: Instrument<HeroImpactPatch> = {
  kind: 'hero_impact',
  version: 1,
  renderNote: renderHeroImpactNote,
};
