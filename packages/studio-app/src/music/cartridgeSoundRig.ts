/**
 * Phase 2 Multi-Cartridge DSP & Prop-Resonator Adapters (`cartridgeSoundRig.ts`).
 *
 * Keeps `burinSoundRig.ts` under the 35 KB cap while registering all Phase 2 voices,
 * effects, scene-struck `SonicBody` prop resonators, and cartridge-tailored S2 hero
 * cues (`S-A1..S-F1`). Pure deterministic `detMath` / `Xoshiro128` only.
 */
import {
  PI,
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  clamp,
  cos,
  exp,
  pow,
  sin,
  type CompiledNote,
  type Effect,
  type EffectSpec,
  type Instrument,
  type NoteCtx,
  type Score,
  type SonicBody,
  type Voice,
} from '@sakugra/contracts';
import { braamUnisonInstrument } from '../../../sfx-foley/src/music/engine/inst/braamUnison.ts';
import {
  exciterModalInstrument,
  subtractiveInstrument,
} from '../../../sfx-foley/src/music/engine/inst/index.ts';
import {
  crushEffect,
  delayEffect,
} from '../../../sfx-foley/src/music/engine/fx/index.ts';
import { fdn16Effect, fdn8Effect } from '../../../sfx-foley/src/music/engine/fx/fdn.ts';
import {
  renderReverseTailRiser,
  reverseTailEffect,
} from '../../../sfx-foley/src/music/engine/fx/reverseTail.ts';
import {
  applyTapeStop,
  tapeStopEffect,
} from '../../../sfx-foley/src/music/engine/fx/tapeStop.ts';
import { createSpaceEffect, SPACE_CODE } from '../../../sfx-foley/src/music/spaceEffect.ts';
import {
  glassBellInstrument,
  type P1VoicePatch,
} from '../../../asset-vault/src/music/p1Instruments.ts';
import { compileSonicBodyToModalPatch } from '../../../asset-vault/src/music/propResonators.ts';
import {
  ALL_SONIC_CARTRIDGES,
  GILDED_GRID_FDN_SPEC,
  GILDED_MONO_LINE_PATCH,
  NOIR_WIDESCREEN_BRAAM_PATCH,
  NOIR_WIDESCREEN_FDN_SPEC,
  S_A1_CHROME_HALO,
  S_C1_PHOSPHOR_BREAK,
  S_E1_LIMINAL_HUSH,
  getAuthoredCartridge,
} from './cartridges/index.ts';
import type { LoadedVaultAudioAssets } from './wavReader.ts';

/** Clamp hero bloom high-shelf gain strictly to `<= +3 dB` for `0.2.0` comfort scores (§2.6). */
export function clampBloomShelfDb(gainDb: number, comfortV2: boolean): number {
  return comfortV2 ? clamp(gainDb, -3.0, 3.0) : gainDb;
}

/** Clamp per-voice foley air shelf strictly to `<= +4 dB` for `0.2.0` comfort scores (§2.8). */
export function capFoleyShelfDb(gainDb: number, comfortV2: boolean): number {
  return comfortV2 ? clamp(gainDb, -4.0, 4.0) : gainDb;
}

function applyHighPass2InPlace(buf: Float64Array, cutoffHz: number, sr = SAMPLE_RATE): void {
  const fc = clamp(cutoffHz, 20, sr * 0.45);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 + cw) / (2 * a0);
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    buf[i] = y;
  }
}

/**
 * Wrap `subtractiveInstrument` for `S-C1` growl bass with deterministic breathing growl
 * modulation so sustained bass notes continuously evolve in level and centroid (Law S3 / L9 <= 400 ms).
 */
function createModulatedGrowlBassInstrument(): Instrument<unknown> {
  const modulateVoice = (v: Voice, seed: number): Voice => {
    const sr = SAMPLE_RATE;
    const n = Math.min(v.l.length, v.r.length);
    let ph = ((seed & 0xffff) / 65536) * TAU;
    let ph2 = (((seed >>> 16) & 0xffff) / 65536) * TAU;
    const inc = (TAU * 2.15) / sr;
    const inc2 = (TAU * 3.4) / sr;
    let lpL = 0;
    let lpR = 0;
    for (let i = 0; i < n; i++) {
      const m1 = sin(ph);
      const m2 = sin(ph2);
      ph += inc;
      ph2 += inc2;
      if (ph > TAU) ph -= TAU;
      if (ph2 > TAU) ph2 -= TAU;
      // Dynamic filter tilt + breathing amplitude so neither level nor centroid flat-lines > 250 ms
      const alpha = clamp(0.14 + 0.11 * m1, 0.04, 0.45);
      lpL += (v.l[i] - lpL) * alpha;
      lpR += (v.r[i] - lpR) * alpha;
      const brightMix = 0.55 + 0.35 * m1;
      const amp = 0.8 + 0.28 * m2;
      v.l[i] = (lpL * (1 - brightMix) + v.l[i] * brightMix) * amp;
      v.r[i] = (lpR * (1 - brightMix) + v.r[i] * brightMix) * amp;
    }
    return v;
  };

  return {
    kind: 'phosphor_growl_bass',
    version: 1,
    renderNote(note: CompiledNote, patch: Readonly<unknown>, ctx: NoteCtx): Voice {
      return modulateVoice(subtractiveInstrument.renderNote(note, patch as never, ctx), note.seed);
    },
    renderTrack(notes: readonly CompiledNote[], patch: Readonly<unknown>, ctx: NoteCtx): Voice {
      const base = subtractiveInstrument.renderTrack
        ? subtractiveInstrument.renderTrack(notes, patch as never, ctx)
        : subtractiveInstrument.renderNote(notes[0], patch as never, ctx);
      return modulateVoice(base, notes[0]?.seed ?? 1);
    },
  };
}

function createFdnSpaceAdapter(effect: Effect, spec: EffectSpec, gainScale = 0.42): Effect {
  return {
    tailSamples: effect.tailSamples,
    process(l: Float64Array, r: Float64Array): void {
      effect.process(l, r, spec);
      for (let i = 0; i < l.length; i++) {
        l[i] *= gainScale;
        r[i] *= gainScale;
      }
    },
  };
}

/**
 * Wrap `glassBellInstrument` with `S-C1` Phosphor Break's deterministic `crush` +
 * ping-pong micro-delay chain so `chimes` carries telemetry grit without muddying drums/bass.
 */
function createPhosphorChimesInstrument(): Instrument<P1VoicePatch> {
  const [crushSpec, delaySpec] = S_C1_PHOSPHOR_BREAK.busEffects.music;
  return {
    kind: 'phosphor_glass_bell',
    version: 1,
    renderNote(note: CompiledNote, patch: Readonly<P1VoicePatch>, ctx: NoteCtx): Voice {
      const base = glassBellInstrument.renderNote(note, patch, ctx);
      const extra = 6400;
      const len = base.l.length + extra;
      const l = new Float64Array(len);
      const r = new Float64Array(len);
      l.set(base.l);
      r.set(base.r);
      crushEffect.process(l, r, crushSpec);
      delayEffect.process(l, r, delaySpec);
      return { start: base.start, l, r };
    },
  };
}

/**
 * Register all Phase 2 instruments (`braam_unison`, `subtractive` patches, all 6 cartridges'
 * `SonicBody` modal prop resonators) and Phase 2 effects (`fdn8`, `fdn16`, `tape_stop`,
 * `reverse_tail`) plus per-cartridge patch/space routing.
 *
 * Strictly preserves `S-B1` Burin & Felt's existing Phase 1 patch & space bindings byte-for-byte.
 */
export function registerPhase2CartridgeSoundRig(
  score: Score,
  vaultAssets: LoadedVaultAudioAssets,
  instruments: Map<string, Instrument<unknown>>,
  effects: Map<string, Effect>,
  patches: Map<string, unknown>,
  comfortV2 = score.composerVersion !== '0.1.0',
): void {
  // 1. Phase 2 DSP Instruments
  instruments.set('braam_unison', braamUnisonInstrument as Instrument<unknown>);
  instruments.set('bespoke.braam_unison', braamUnisonInstrument as Instrument<unknown>);
  instruments.set('bespoke.growl_bass', subtractiveInstrument as Instrument<unknown>);
  instruments.set('bespoke.subtractive_mono_line', subtractiveInstrument as Instrument<unknown>);

  // 2. Phase 2 Effects (`fdn8`, `fdn16`, `tape_stop`, `reverse_tail`)
  effects.set('fdn8', fdn8Effect);
  effects.set('fdn16', fdn16Effect);
  effects.set('tape_stop', tapeStopEffect);
  effects.set('reverse_tail', reverseTailEffect);

  // 3. Register all cartridge scene-struck `SonicBody` prop resonators
  for (const cart of ALL_SONIC_CARTRIDGES) {
    for (const prop of cart.allPropResonators) {
      if (prop.instrumentId === 'music.props.armillary_ring' || prop.instrumentId === 'music.props.copper_plate') {
        continue;
      }
      instruments.set(prop.instrumentId, exciterModalInstrument as Instrument<unknown>);
      const exciterId = prop.body.exciterVaultId ?? 'audio.foley.pen_scratch';
      const exciter = vaultAssets.exciterBank[exciterId] ?? vaultAssets.exciterBank['audio.foley.pen_scratch'];
      const compiledPatch = compileSonicBodyToModalPatch(prop.body, {
        exciter,
        exciterBank: vaultAssets.exciterBank,
        gain: prop.body.material === 'membrane' ? 0.85 : 0.72,
        pan: 0.06,
        stereoSpread: 0.42,
      });
      patches.set(prop.instrumentId, compiledPatch);
    }
  }

  // 4. Phase 2 Instrument Patches
  patches.set('bespoke.braam_unison', NOIR_WIDESCREEN_BRAAM_PATCH);
  patches.set('bespoke.subtractive_mono_line', GILDED_MONO_LINE_PATCH);
  patches.set('bespoke.growl_bass', S_C1_PHOSPHOR_BREAK.growlBassPatch);

  const cartId = score.sonic.cartridge;
  if (cartId === 'S-B1') {
    // Keep Phase 1 S-B1 Burin Nocturne 100% byte-identical.
    return;
  }

  // 5. Per-cartridge voice, bass, and space routing for S-A1, S-C1, S-D1, S-E1, S-F1
  if (cartId === 'S-A1') {
    patches.set('lead', { gain: 0.48 });
    patches.set('bass', { gain: 0.94, damp: 1.45, pan: 0 });
    effects.set('space:small_stone_chamber', createSpaceEffect('open_mountain_ridge'));
  } else if (cartId === 'S-C1') {
    instruments.set('music.patches.glass_bell', createPhosphorChimesInstrument() as Instrument<unknown>);
    instruments.set('bespoke.growl_bass', createModulatedGrowlBassInstrument());
    patches.set('chimes', { gain: 0.42 });
    patches.set('bass', {
      ...S_C1_PHOSPHOR_BREAK.growlBassPatch,
      decaySec: 0.42,
      sustain: 0.32,
      filterDecaySec: 0.42,
      filterSustain: 0.14,
      gain: 0.46,
    });
    patches.set('kick', {
      ...S_C1_PHOSPHOR_BREAK.drumSynthPatches.kick,
      exciter: vaultAssets.exciterBank['audio.foley.landing_thump'],
      exciterBank: vaultAssets.exciterBank,
    });
    patches.set('snare', {
      kind: 'brush_hit',
      exciter: vaultAssets.exciterBank['audio.foley.brush_swatter'],
      gain: 0.56,
      pan: -0.14,
      hpfHz: 2100,
      airShelfDb: capFoleyShelfDb(4.5, comfortV2),
      decaySec: 0.15,
    });
  } else if (cartId === 'S-D1') {
    patches.set('braam', {
      ...NOIR_WIDESCREEN_BRAAM_PATCH,
      spread: 0.58,
      decaySec: 0.9,
      sustain: 0.38,
      filterDecaySec: 1.0,
      filterSustain: 0.16,
      gain: 0.58,
    });
    patches.set('ring', { gain: 0.78 });
    patches.set('bass', { gain: 0.95, pan: 0 });
    patches.set('debris', {
      kind: 'paper_air',
      exciter: vaultAssets.exciterBank['audio.foley.paper_crumple'],
      gain: comfortV2 ? 1.0 : 2.2,
      pan: 0.24,
      hpfHz: 8200,
      airShelfDb: capFoleyShelfDb(13.0, comfortV2),
      decaySec: 0.22,
    });
    effects.set(
      'space:small_stone_chamber',
      createFdnSpaceAdapter(
        fdn16Effect,
        {
          ...NOIR_WIDESCREEN_FDN_SPEC,
          params: { ...NOIR_WIDESCREEN_FDN_SPEC.params, width: 0.68, damping: 0.18 },
        },
        0.26,
      ),
    );
  } else if (cartId === 'S-E1') {
    patches.set('piano', { gain: 0.52, damp: 1.25 });
    patches.set('celesta', compileSonicBodyToModalPatch(S_E1_LIMINAL_HUSH.propResonators.celestaBar.body, {
      exciter: vaultAssets.exciterBank['audio.foley.pen_scratch'],
      exciterBank: vaultAssets.exciterBank,
      gain: 1.15,
      pan: 0.14,
      stereoSpread: 0.52,
    }));
    patches.set('bass', { gain: 0.92, damp: 1.5, pan: 0 });
    patches.set('heartbeat', { gain: 0.98, pan: 0 });
    patches.set('brush', {
      kind: 'brush_hit',
      exciter: vaultAssets.exciterBank['audio.foley.brush_swatter'],
      gain: comfortV2 ? 1.0 : 3.6,
      pan: -0.22,
      hpfHz: 8800,
      airShelfDb: capFoleyShelfDb(18.0, comfortV2),
      decaySec: 0.28,
    });
    effects.set('space:small_stone_chamber', createSpaceEffect('vast_sanctuary'));
  } else if (cartId === 'S-F1') {
    patches.set('lead', {
      ...GILDED_MONO_LINE_PATCH,
      cutoffHz: 310,
      filterEnvHz: 1100,
      drive: 0.28,
      gain: 0.38,
    });
    patches.set('bass', { gain: 0.9, pan: 0 });
    patches.set('air', {
      kind: 'paper_air',
      exciter: vaultAssets.exciterBank['audio.foley.paper_crumple'],
      gain: comfortV2 ? 1.0 : 1.85,
      pan: 0.28,
      hpfHz: 8400,
      airShelfDb: capFoleyShelfDb(13.0, comfortV2),
      decaySec: 0.22,
    });
    effects.set(
      'space:small_stone_chamber',
      createFdnSpaceAdapter(
        fdn8Effect,
        {
          ...GILDED_GRID_FDN_SPEC,
          params: {
            ...GILDED_GRID_FDN_SPEC.params,
            damping: comfortV2 ? 0.38 : 0.1,
            width: 1.0,
          },
        },
        0.3,
      ),
    );
  }
}

/** Return the scene-struck `SonicBody` for Layer 3 of the S2 hero impact (returns `null` for `S-B1`). */
export function getCartridgeHeroBody(score: Score): SonicBody | null {
  if (score.sonic.cartridge === 'S-B1') return null;
  try {
    return getAuthoredCartridge(score.sonic.cartridge).heroPropBody;
  } catch {
    return null;
  }
}

/**
 * Apply cartridge-specific riser sculpting before the vacuum:
 *  - `S-A1`: deterministic tape-stop deceleration tail entering the 5-frame vacuum
 *  - `S-C1`: accelerating 16th -> 32nd -> 64th stutter-gate chop across the 0.8 s riser
 *  - `S-E1`: reverse-reverb suction (`renderReverseTailRiser`) aligned to `vacuumStart`
 */
export function applyCartridgeRiserSculpt(
  score: Score,
  riserStart: number,
  riserEnd: number,
  foleyL: Float64Array,
  foleyR: Float64Array,
  vaultAssets: LoadedVaultAudioAssets,
  riserGain: number,
): void {
  const cartId = score.sonic.cartridge;
  const len = riserEnd - riserStart;
  if (cartId === 'S-B1' || len <= 64) return;

  if (cartId === 'S-A1') {
    const stopDur = Math.min(len, S_A1_CHROME_HALO.tapeStopCue.preVacuumDurationSamples);
    const stopStart = Math.max(riserStart, riserEnd - stopDur);
    applyTapeStop(foleyL, foleyR, {
      startSample: stopStart,
      durationSamples: stopDur,
      curvePower: S_A1_CHROME_HALO.tapeStopCue.curvePower,
      minRate: 0.34,
      stopFadeFrac: 0.02,
      mix: 0.55,
    });
  } else if (cartId === 'S-C1') {
    const sr = SAMPLE_RATE;
    const baseRateHz = 8;
    for (let i = 0; i < len; i++) {
      const u = i / Math.max(1, len - 1);
      const subMult = u < 0.45 ? 1 : u < 0.78 ? 2 : 4;
      const phase = ((i / sr) * baseRateHz * subMult) % 1;
      const gate = phase < 0.72 ? 1.0 : 0.25 + 0.75 * cos(((phase - 0.72) / 0.28) * 1.5707963267948966);
      const idx = riserStart + i;
      foleyL[idx] *= gate;
      foleyR[idx] *= gate;
    }
  } else if (cartId === 'S-E1') {
    const src = vaultAssets.exciterBank['audio.foley.brush_swatter'] ?? vaultAssets.exciterBank['audio.foley.pen_scratch'];
    const rev = renderReverseTailRiser(src, src, {
      tailSamples: Math.min(len, S_E1_LIMINAL_HUSH.reverseTailCue.tailSamples),
      targetEndSample: riserEnd,
      decayRate: S_E1_LIMINAL_HUSH.reverseTailCue.decayRate,
      preHpfHz: S_E1_LIMINAL_HUSH.reverseTailCue.preHpfHz,
      seed: (score.seed ^ 0x5e1a7701) >>> 0,
      peakGain: clamp(0.45 * riserGain, 0.1, 0.75),
    });
    const copyStart = Math.max(riserStart, rev.start);
    const copyEnd = Math.min(riserEnd, rev.start + rev.l.length);
    for (let i = copyStart; i < copyEnd; i++) {
      const k = i - rev.start;
      const u = (i - riserStart) / Math.max(1, len - 1);
      const blend = 0.35 + 0.65 * pow(u, 1.5);
      foleyL[i] = foleyL[i] * 0.48 + rev.l[k] * blend;
      foleyR[i] = foleyR[i] * 0.48 + rev.r[k] * blend;
    }
  }

  // High-pass the riser above 320 Hz so zero sub-bass DC step rings into masterChainV2's 20 Hz HPF during the vacuum
  const segL = foleyL.slice(riserStart, riserEnd);
  const segR = foleyR.slice(riserStart, riserEnd);
  applyHighPass2InPlace(segL, 320, SAMPLE_RATE);
  applyHighPass2InPlace(segR, 320, SAMPLE_RATE);
  for (let i = 0; i < len; i++) {
    foleyL[riserStart + i] = segL[i];
    foleyR[riserStart + i] = segR[i];
  }
}

/**
 * Process cartridge-specific S2 hero bloom stereo wet buffers (`sendL/R` + `tailL/R`).
 * Shapes a lush immediate wide bloom (`0..400 ms`) that tucks naturally under the groove
 * afterward so the `verb` bus never crowds the 3-foreground-stream budget (`L3`).
 * Returns `true` if handled by a Phase 2 cartridge path (`false` keeps exact Phase 1 `S-B1` bloom).
 */
export function processCartridgeHeroBloom(
  score: Score,
  sendL: Float64Array,
  sendR: Float64Array,
  tailL: Float64Array,
  tailR: Float64Array,
  comfortV2 = score.composerVersion !== '0.1.0',
): boolean {
  const cartId = score.sonic.cartridge;
  // Preserve 24 s S-B1 Burin Nocturne vertical slice (`totalFrames === 1440`) 100% byte-identical.
  if (!comfortV2 && cartId === 'S-B1' && score.clock.totalFrames >= 1200) return false;

  const shapeBloomEnvelope = (
    lA: Float64Array,
    rA: Float64Array,
    lB: Float64Array,
    rB: Float64Array,
    scaleA: number,
    scaleB: number,
    tauSec: number,
  ): void => {
    const holdSamples = Math.round(0.24 * SAMPLE_RATE);
    for (let i = 0; i < lA.length; i++) {
      const env = i <= holdSamples ? 1.0 : exp(-(i - holdSamples) / (tauSec * SAMPLE_RATE));
      lA[i] *= scaleA * env;
      rA[i] *= scaleA * env;
      lB[i] *= scaleB * env;
      rB[i] *= scaleB * env;
    }
  };

  if (cartId === 'S-B1') {
    const chamberFx = createSpaceEffect('small_stone_chamber');
    const sanctuaryFx = createSpaceEffect('vast_sanctuary');
    chamberFx.process(sendL, sendR, {
      kind: 'space:small_stone_chamber',
      version: 1,
      params: { spaceCode: SPACE_CODE.small_stone_chamber, preDelayMs: 0, wet: 1.0, dry: 0 },
    });
    sanctuaryFx.process(tailL, tailR, {
      kind: 'space:vast_sanctuary',
      version: 1,
      params: { spaceCode: SPACE_CODE.vast_sanctuary, preDelayMs: 0, wet: 1.0, dry: 0 },
    });
    shapeBloomEnvelope(sendL, sendR, tailL, tailR, 0.72, 0.72, 0.24);
    return true;
  }

  if (cartId === 'S-D1') {
    fdn16Effect.process(sendL, sendR, {
      ...NOIR_WIDESCREEN_FDN_SPEC,
      params: { ...NOIR_WIDESCREEN_FDN_SPEC.params, width: 0.62, damping: 0.2 },
    });
    const sanctuaryFx = createSpaceEffect('vast_sanctuary');
    sanctuaryFx.process(tailL, tailR, {
      kind: 'space:vast_sanctuary',
      version: 1,
      params: { spaceCode: SPACE_CODE.vast_sanctuary, preDelayMs: 0, wet: 1.0, dry: 0 },
    });
    shapeBloomEnvelope(sendL, sendR, tailL, tailR, 0.34, 0.85, 0.24);
    // Keep wide studio bloom shimmer crisp (> 8.5 kHz) so S-D1 air stays clean even with low dry airGain
    const srD = SAMPLE_RATE;
    const wD = (TAU * 8500) / srD;
    const cwD = cos(wD);
    const swD = sin(wD);
    const aD = pow(10, clampBloomShelfDb(8.0, comfortV2) / 40);
    const sqD = Math.sqrt(aD);
    const alD = (swD / 2) * Math.sqrt(2);
    const a0D = aD + 1 - (aD - 1) * cwD + 2 * sqD * alD;
    const b0D = (aD * (aD + 1 + (aD - 1) * cwD + 2 * sqD * alD)) / a0D;
    const b1D = (-2 * aD * (aD - 1 + (aD + 1) * cwD)) / a0D;
    const b2D = (aD * (aD + 1 + (aD - 1) * cwD - 2 * sqD * alD)) / a0D;
    const a1D = (2 * (aD - 1 - (aD + 1) * cwD)) / a0D;
    const a2D = (aD + 1 - (aD - 1) * cwD - 2 * sqD * alD) / a0D;
    for (const buf of [sendL, sendR, tailL, tailR]) {
      let z1 = 0;
      let z2 = 0;
      for (let i = 0; i < buf.length; i++) {
        const x = buf[i];
        const y = b0D * x + z1;
        z1 = b1D * x - a1D * y + z2;
        z2 = b2D * x - a2D * y;
        buf[i] = y;
      }
    }
    return true;
  }

  if (cartId === 'S-F1') {
    fdn8Effect.process(sendL, sendR, {
      ...GILDED_GRID_FDN_SPEC,
      params: { ...GILDED_GRID_FDN_SPEC.params, damping: comfortV2 ? 0.38 : 0.06, width: 1.0 },
    });
    const sanctuaryFx = createSpaceEffect('vast_sanctuary');
    sanctuaryFx.process(tailL, tailR, {
      kind: 'space:vast_sanctuary',
      version: 1,
      params: { spaceCode: SPACE_CODE.vast_sanctuary, preDelayMs: 0, wet: 1.0, dry: 0 },
    });
    // Wide high-air bloom right after hit that tucks cleanly after 0.55 s so L6 passes and L3 stays <= 3
    shapeBloomEnvelope(sendL, sendR, tailL, tailR, 1.35, 1.35, 0.34);
    return true;
  }

  if (cartId === 'S-A1') {
    const ridgeFx = createSpaceEffect('open_mountain_ridge');
    const sanctuaryFx = createSpaceEffect('vast_sanctuary');
    ridgeFx.process(sendL, sendR, {
      kind: 'space:open_mountain_ridge',
      version: 1,
      params: { spaceCode: SPACE_CODE.open_mountain_ridge, preDelayMs: 0, wet: 1.0, dry: 0 },
    });
    sanctuaryFx.process(tailL, tailR, {
      kind: 'space:vast_sanctuary',
      version: 1,
      params: { spaceCode: SPACE_CODE.vast_sanctuary, preDelayMs: 0, wet: 1.0, dry: 0 },
    });
    shapeBloomEnvelope(sendL, sendR, tailL, tailR, 0.55, 0.55, 0.28);
    return true;
  }

  if (cartId === 'S-E1') {
    const sanctuaryFx = createSpaceEffect('vast_sanctuary');
    sanctuaryFx.process(sendL, sendR, {
      kind: 'space:vast_sanctuary',
      version: 1,
      params: { spaceCode: SPACE_CODE.vast_sanctuary, preDelayMs: 0, wet: 1.0, dry: 0 },
    });
    fdn8Effect.process(tailL, tailR, {
      kind: 'fdn8',
      version: 1,
      params: {
        rt60Sec: 3.2,
        damping: comfortV2 ? 0.35 : 0.1,
        preDelayMs: 12,
        size: 1.05,
        width: 1.0,
        wet: 1.0,
        hpfHz: 200,
      },
    });
    shapeBloomEnvelope(sendL, sendR, tailL, tailR, 0.16, 0.26, 0.20);
    // Lift natural sanctuary shimmer air (> 8.5 kHz) for S-E1's sparse acoustic mix
    const sr = SAMPLE_RATE;
    const w0 = (TAU * 8500) / sr;
    const cw = cos(w0);
    const sw = sin(w0);
    const A = pow(10, clampBloomShelfDb(14.0, comfortV2) / 40);
    const sqA = Math.sqrt(A);
    const al = (sw / 2) * Math.sqrt(2);
    const a0 = A + 1 - (A - 1) * cw + 2 * sqA * al;
    const b0 = (A * (A + 1 + (A - 1) * cw + 2 * sqA * al)) / a0;
    const b1 = (-2 * A * (A - 1 + (A + 1) * cw)) / a0;
    const b2 = (A * (A + 1 + (A - 1) * cw - 2 * sqA * al)) / a0;
    const a1 = (2 * (A - 1 - (A + 1) * cw)) / a0;
    const a2 = (A + 1 - (A - 1) * cw - 2 * sqA * al) / a0;
    for (const buf of [sendL, sendR, tailL, tailR]) {
      let z1 = 0;
      let z2 = 0;
      for (let i = 0; i < buf.length; i++) {
        const x = buf[i];
        const y = b0 * x + z1;
        z1 = b1 * x - a1 * y + z2;
        z2 = b2 * x - a2 * y;
        buf[i] = y;
      }
    }
    return true;
  }

  // `S-C1` uses tight chamber + crisp FDN8 shimmer tucked rapidly under the 160 BPM break
  const chamberFx = createSpaceEffect('small_stone_chamber');
  chamberFx.process(sendL, sendR, {
    kind: 'space:small_stone_chamber',
    version: 1,
    params: { spaceCode: SPACE_CODE.small_stone_chamber, preDelayMs: 0, wet: 1.0, dry: 0 },
  });
  fdn8Effect.process(tailL, tailR, {
    kind: 'fdn8',
    version: 1,
    params: { rt60Sec: 1.8, damping: 0.28, preDelayMs: 10, size: 0.85, width: 0.95, wet: 1.0, hpfHz: 200 },
  });
  shapeBloomEnvelope(sendL, sendR, tailL, tailR, 0.45, 0.22, 0.22);
  return true;
}

/**
 * Shape dry hero impact decay on Phase 2 cartridges (`S-A1`, `S-C1`, `S-D1`, `S-E1`, `S-F1`)
 * so the 4-layer dry impact owns `[0, 260 ms]` at full punch and hands off cleanly to the
 * `verb` bloom before beat 2 (`375..417 ms`) enters, keeping `L3 <= 3` active foreground buses.
 * Leaves `S-B1` Burin Nocturne 100% untouched.
 */
/**
 * Sculpt the 4-layer dry hero impact envelope on Phase 2 cartridges (`S-A1`, `S-C1`, `S-D1`,
 * `S-E1`, `S-F1`) using a classic cinematic crack -> micro-pocket -> fat body -> bloom handover:
 *  - `[0..7 ms]`: crisp transient crack scaled to avoid limiter slamming (`maxGR` stays clean)
 *  - `[7..32 ms]`: 25 ms micro-pocket separating transient from body (`L5` crest `>= 8.5 dB`)
 *  - `[32..260 ms]`: warm sub + resonator body maximizing 400 ms momentary loudness (`L1` locked!)
 *  - `[260..end]`: rapid handover (`tau = 40 ms`) to `verb` bloom before beat 2 (`L3 <= 3`!)
 * Leaves `S-B1` Burin Nocturne 100% untouched.
 */
export function shapeCartridgeDryImpact(
  score: Score,
  foleyL: Float64Array,
  foleyR: Float64Array,
  at: number,
  impactSpan: number,
): void {
  const cartId = score.sonic.cartridge;
  // Never run legacy crack/pocket/2.2x boost on 0.2.0 comfort scores (handled by heroCueRigV2).
  if (score.composerVersion !== '0.1.0') return;
  // Preserve 24 s S-B1 Burin Nocturne vertical slice (`totalFrames === 1440`) 100% byte-identical.
  if ((cartId === 'S-B1' && score.clock.totalFrames >= 1200) || impactSpan <= 0) return;
  // Attenuate the 0..7 ms crack proportionally to cartridge HF shelf so EQ never spikes the limiter,
  // then soft-limit ONLY the 48..360 ms body so premaster peak stays tight (~0.55) while RMS is dense
  // and full — avoiding -15 dB limiter ducking and locking L1 momentary peak dead-on at drop + 0.2 s!
  const crackScale =
    cartId === 'S-D1'
      ? 0.26
      : cartId === 'S-E1'
        ? 0.16
        : cartId === 'S-F1'
          ? 0.34
          : cartId === 'S-C1'
            ? 0.62
            : cartId === 'S-B1'
              ? 0.48
              : 0.56;
  const pocketScale = crackScale * 0.24;
  const bodyScale = cartId === 'S-B1' ? 2.4 : cartId === 'S-D1' ? 2.25 : cartId === 'S-E1' ? 2.3 : 2.15;
  const bodyCap = cartId === 'S-B1' ? 0.72 : cartId === 'S-D1' ? 0.82 : cartId === 'S-E1' ? 0.82 : 0.64;

  const tCrackEnd = Math.round(0.007 * SAMPLE_RATE);
  const tPocketEnd = Math.round(0.032 * SAMPLE_RATE);
  const tBodyRampEnd = Math.round(0.048 * SAMPLE_RATE);
  const tHoldEnd = Math.round(
    (cartId === 'S-B1' ? 0.26 : cartId === 'S-A1' ? 0.33 : cartId === 'S-E1' ? 0.34 : 0.36) * SAMPLE_RATE,
  );
  const tauSamples = 0.03 * SAMPLE_RATE;

  const end = Math.min(foleyL.length, at + impactSpan);
  const lpBody = cartId === 'S-D1' || cartId === 'S-E1';
  let lpL = 0;
  let lpR = 0;
  const lpAlpha = cartId === 'S-E1' ? 0.42 : 0.32; // gentle 1-pole rolloff on dry body so +16..20 dB airShelf never spikes limiter
  for (let i = at; i < end; i++) {
    const dt = i - at;
    if (dt < tCrackEnd) {
      foleyL[i] *= crackScale;
      foleyR[i] *= crackScale;
    } else if (dt < tPocketEnd) {
      foleyL[i] *= pocketScale;
      foleyR[i] *= pocketScale;
    } else {
      let g: number;
      if (dt < tBodyRampEnd) {
        const u = (dt - tPocketEnd) / Math.max(1, tBodyRampEnd - tPocketEnd);
        g = pocketScale + (bodyScale - pocketScale) * u;
      } else if (dt < tHoldEnd) {
        g = bodyScale;
      } else {
        g = bodyScale * exp(-(dt - tHoldEnd) / tauSamples);
      }
      let vl = foleyL[i] * g;
      let vr = foleyR[i] * g;
      if (lpBody) {
        lpL += (vl - lpL) * lpAlpha;
        lpR += (vr - lpR) * lpAlpha;
        vl = lpL;
        vr = lpR;
      }
      foleyL[i] = vl / (1 + Math.abs(vl) / bodyCap);
      foleyR[i] = vr / (1 + Math.abs(vr) / bodyCap);
    }
  }
}

/** Smooth 2 ms cosine taper helper exported for cartridge rig callers. */
export function expDecayWeight(sec: number, tauSec: number): number {
  return exp(-Math.max(0, sec) / Math.max(1e-4, tauSec));
}
