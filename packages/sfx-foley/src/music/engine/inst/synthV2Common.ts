/**
 * Shared Flagship Synth v2 kernels (`synthV2Common.ts`): ADSR/MSEG envelopes, the `LfoSpec` +
 * `ModRoute[]` + MPE modulation matrix, the switchable `'svf2' | 'ladder4'` filter, and 1st-order
 * TPT high-pass helpers. Used by `supersawV2.ts` (and through it `subtractive.ts` / `warmUnison.ts`
 * `patchVersion: 2`) and `wavetable.ts`.
 *
 * Browser-safe: `detMath` only, zero `node:*` imports, closure-free per-sample helpers.
 */
import {
  PI,
  clamp,
  clamp01,
  evalMseg,
  pow,
  tan,
  type CompiledNote,
  type LfoSpec,
  type ModRoute,
  type MsegPoint,
  type NoteCtx,
} from '@sakugra/contracts';
import { createLadderZdfState, stepLadderZdf, type LadderFilterMode, type LadderZdfState } from '../dsp/ladderZdf.ts';
import { createLfoState, isTempoSyncedLfo, stepLfo, type LfoState } from '../dsp/lfo.ts';

/** Engine sample rate literal (`NoteCtx.sampleRate` is `48000`). */
export type SampleRate = NoteCtx['sampleRate'];
export type FilterTopology = 'svf2' | 'ladder4';
/** Ladder modes plus `'notch'` (svf2 only; the ladder renders `'notch'` as `'lp24'`). */
export type SynthV2FilterMode = LadderFilterMode | 'notch';

/** Linear-attack, linear-decay ADSR with a linear release from the gate-end level. */
export function evalAdsr(i: number, noteSamples: number, atk: number, dec: number, sus: number, rel: number): number {
  if (i < noteSamples) {
    if (i < atk) return i / atk;
    const d = i - atk;
    if (d < dec) return 1 - (1 - sus) * (d / dec);
    return sus;
  }
  const r = i - noteSamples;
  if (r >= rel) return 0;
  const endVal =
    noteSamples < atk ? noteSamples / atk
    : noteSamples - atk < dec ? 1 - (1 - sus) * ((noteSamples - atk) / dec)
    : sus;
  return endVal * (1 - r / rel);
}

/** Envelope spec in samples; `mseg` (if set) replaces the A/D/S stages over the gate (`t` in `[0..1]`). */
export interface EnvV2 {
  readonly atk: number;
  readonly dec: number;
  readonly sus: number;
  readonly rel: number;
  readonly mseg?: readonly MsegPoint[];
}

export function evalEnvV2(env: EnvV2, i: number, noteSamples: number): number {
  const m = env.mseg;
  if (!m || m.length === 0) return evalAdsr(i, noteSamples, env.atk, env.dec, env.sus, env.rel);
  if (i < noteSamples) return clamp01(evalMseg(m, i / noteSamples));
  const r = i - noteSamples;
  if (r >= env.rel) return 0;
  return clamp01(evalMseg(m, 1)) * (1 - r / env.rel);
}

export interface EnvSecs {
  readonly attackSec?: number;
  readonly decaySec?: number;
  readonly sustain?: number;
  readonly releaseSec?: number;
}

export function envFromSecs(s: EnvSecs, sr: number, d: Required<EnvSecs>, mseg?: readonly MsegPoint[]): EnvV2 {
  return {
    atk: Math.max(1, Math.round(Math.max(0.0005, s.attackSec ?? d.attackSec) * sr)),
    dec: Math.max(1, Math.round(Math.max(0.002, s.decaySec ?? d.decaySec) * sr)),
    sus: clamp01(s.sustain ?? d.sustain),
    rel: Math.max(1, Math.round(Math.max(0.004, s.releaseSec ?? d.releaseSec) * sr)),
    mseg,
  };
}

/** Per-sample modulation inputs shared by every route in one sample. */
export interface ModFrame {
  envAmp: number;
  envFilt: number;
  vel01: number;
  keyTrack01: number;
  tension: number;
  bendNorm: number;
  timbre: number;
  absSample: number;
}

/** Resolved modulation matrix: LFO states keyed by route-source slot. */
export interface ModMatrix {
  readonly routes: readonly ModRoute[];
  readonly lfoStates: readonly LfoState[];
  readonly lfoIds: readonly string[];
  readonly lfoVals: Float64Array;
  readonly macros: readonly [number, number, number, number];
  readonly ctx: NoteCtx;
}

export function createModMatrix(
  lfos: readonly LfoSpec[] | undefined,
  routes: readonly ModRoute[] | undefined,
  macros: readonly [number, number, number, number] | undefined,
  seed: number,
  salt: number,
  sr: SampleRate,
  ctx: NoteCtx,
): ModMatrix {
  const specs = lfos ?? [];
  const n = Math.min(4, specs.length);
  const lfoStates: LfoState[] = [];
  const lfoIds: string[] = [];
  for (let k = 0; k < n; k++) {
    lfoStates.push(createLfoState(specs[k], (seed ^ Math.imul(k + 1, salt)) >>> 0, sr));
    lfoIds.push(specs[k].id ?? `lfo${k + 1}`);
  }
  return { routes: routes ?? [], lfoStates, lfoIds, lfoVals: new Float64Array(4), macros: macros ?? [0, 0, 0, 0], ctx };
}

export function stepModLfos(mm: ModMatrix, sr: SampleRate, spq: number, absSample: number): void {
  for (let k = 0; k < mm.lfoStates.length; k++) {
    const state = mm.lfoStates[k];
    if (isTempoSyncedLfo(state.spec)) {
      const quarters = state.spec.retrigger === false ? mm.ctx.quartersAt?.(absSample) : undefined;
      mm.lfoVals[k] = stepLfo(state, sr, mm.ctx.spqAt?.(absSample) ?? spq, absSample, quarters);
    } else {
      mm.lfoVals[k] = stepLfo(state, sr, spq, absSample);
    }
  }
}

function lfoSlot(mm: ModMatrix, source: string): number {
  for (let k = 0; k < mm.lfoIds.length; k++) if (mm.lfoIds[k] === source) return k;
  if (source === 'lfo1' || source === 'mseg1') return 0;
  if (source === 'lfo2' || source === 'mseg2') return 1;
  if (source === 'lfo3') return 2;
  return -1;
}

export function readModSource(mm: ModMatrix, source: string, f: ModFrame): number {
  if (source === 'env_amp') return f.envAmp;
  if (source === 'env_filt' || source === 'env_mod') return f.envFilt;
  if (source === 'velocity') return f.vel01;
  if (source === 'keytrack') return f.keyTrack01;
  if (source === 'tension') return f.tension;
  if (source === 'pitch_bend') return f.bendNorm;
  if (source === 'timbre') return f.timbre;
  if (source === 'macro1') return mm.macros[0];
  if (source === 'macro2') return mm.macros[1];
  if (source === 'macro3') return mm.macros[2];
  if (source === 'macro4') return mm.macros[3];
  const slot = lfoSlot(mm, source);
  if (slot >= 0) return slot < mm.lfoStates.length ? mm.lfoVals[slot] : 0;
  return mm.ctx.modAt ? mm.ctx.modAt(source, f.absSample) : 0;
}

/** Route value `amount * shape(source) * via` with optional `curve` and `bipolar` polarity override. */
export function evalRoute(mm: ModMatrix, rt: ModRoute, f: ModFrame): number {
  let s = readModSource(mm, rt.source, f);
  if (rt.bipolar === true) s = clamp(s, -1, 1);
  else if (rt.bipolar === false) s = clamp01(s);
  const c = rt.curve ?? 0;
  if (c !== 0 && s !== 0) {
    const a = pow(Math.min(1, Math.abs(s)), c > 0 ? 1 + c : 1 / (1 - c));
    s = s < 0 ? -a : a;
  }
  if (rt.via) s *= readModSource(mm, rt.via, f);
  return s * rt.amount;
}

/** Build the per-sample frame inputs that don't change within a note. */
export function noteModInputs(note: CompiledNote, ctx: NoteCtx): { vel01: number; keyTrack01: number; tension: number } {
  return {
    vel01: clamp(note.velocity, 0, 127) / 127,
    keyTrack01: clamp((note.midiCents / 100 - 36) / 60, 0, 1),
    tension: clamp01(ctx.tension(note.start)),
  };
}

/** Cytomic ZDF state-variable filter state. */
export interface Svf2State {
  ic1: number;
  ic2: number;
}

/** Stereo-agnostic filter channel: SVF2 or ZDF ladder. */
export interface FilterV2State {
  readonly svf: Svf2State;
  readonly ladder: LadderZdfState;
}

export function createFilterV2State(): FilterV2State {
  return { svf: { ic1: 0, ic2: 0 }, ladder: createLadderZdfState() };
}

/** Cytomic 2-pole ZDF SVF step (`q` = 0.5..12). */
export function stepSvf2(st: Svf2State, x: number, fc: number, q: number, sr: number, mode: SynthV2FilterMode): number {
  const g = tan((PI * clamp(fc, 18, sr * 0.46)) / sr);
  const k = 1 / q;
  const a1 = 1 / (1 + g * (g + k));
  const a2 = g * a1;
  const a3 = g * a2;
  const v3 = x - st.ic2;
  const v1 = a1 * st.ic1 + a2 * v3;
  const v2 = st.ic2 + a2 * st.ic1 + a3 * v3;
  st.ic1 = 2 * v1 - st.ic1;
  st.ic2 = 2 * v2 - st.ic2;
  if (mode === 'lp24' || mode === 'lp12') return v2;
  if (mode === 'bp12') return k * v1;
  if (mode === 'hp24') return x - k * v1 - v2;
  return x - k * v1;
}

/** One filter step on either topology; `res` in `[0..1]` maps to SVF `Q = 0.5 .. 12` or ladder `k`. */
export function stepFilterV2(
  st: FilterV2State,
  x: number,
  fc: number,
  res: number,
  drive: number,
  sr: SampleRate,
  topology: FilterTopology,
  mode: SynthV2FilterMode,
  oversample2x: boolean,
): number {
  if (topology === 'svf2') {
    const y = stepSvf2(st.svf, x, fc, 0.5 + res * res * 11.5, sr, mode);
    if (drive <= 1e-6) return y;
    const d = y * (1 + drive * 2.5);
    return d / (1 + Math.abs(d));
  }
  return stepLadderZdf(st.ladder, x, fc, res, drive, sr, mode === 'notch' ? 'lp24' : mode, oversample2x);
}

/** 1st-order TPT high-pass coefficient `G = g / (1 + g)` for cutoff `fc`. */
export function onePoleHpG(fc: number, sr: number): number {
  const g = tan((PI * clamp(fc, 5, sr * 0.45)) / sr);
  return g / (1 + g);
}
