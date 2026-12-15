/**
 * Tone-Pitched v2 Voice Rig (`warmVoiceRig.ts`).
 *
 * Registers the §3.1–§3.5 Float64 v2 pitched instruments (`warmFeltPiano`, `warmPad`,
 * `warmUnison`, `warmBass`) and §3.3 / §3.4 post-conditioner wrappers for P1 `glass_bell`
 * and `subtractive` lead without modifying P1 golden sources or `burinSoundRig.ts`.
 *
 * Pure deterministic `detMath` only.
 */
import {
  SAMPLE_RATE,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Score,
  type Voice,
} from '@sakugra/contracts';
import {
  glassBellInstrument,
  type P1VoicePatch,
} from '../../../asset-vault/src/music/p1Instruments.ts';
import { applyAdaaTanhInPlace } from '../../../sfx-foley/src/music/engine/fx/adaa.ts';
import { delayEffect } from '../../../sfx-foley/src/music/engine/fx/delay.ts';
import {
  applyButterworth2InPlace,
  applyCosineTailFadeInPlace,
  applyDcBlockInPlace,
  applyTriChorusSideInPlace,
} from '../../../sfx-foley/src/music/engine/fx/triChorus.ts';
import {
  subtractiveInstrument,
  type SubtractivePatch,
} from '../../../sfx-foley/src/music/engine/inst/subtractive.ts';
import {
  warmBassInstrument,
  type WarmBassPatch,
} from '../../../sfx-foley/src/music/engine/inst/warmBass.ts';
import {
  warmFeltPianoInstrument,
  type WarmFeltPianoPatch,
} from '../../../sfx-foley/src/music/engine/inst/warmFeltPiano.ts';
import {
  warmPadInstrument,
  type WarmPadPatch,
} from '../../../sfx-foley/src/music/engine/inst/warmPad.ts';
import {
  warmUnisonInstrument,
  type WarmUnisonPatch,
} from '../../../sfx-foley/src/music/engine/inst/warmUnison.ts';
import { SRAVE_PATCH_IDS, SRAVE_VAULT_PATCHES } from '../../../sfx-foley/src/music/engine/inst/sravePatches.ts';
import { supersawV2Instrument, type SupersawV2Patch } from '../../../sfx-foley/src/music/engine/inst/supersawV2.ts';
import { wavetableInstrument, type WavetablePatch } from '../../../sfx-foley/src/music/engine/inst/wavetable.ts';
import { GILDED_MONO_LINE_PATCH } from './cartridges/gildedGrid.ts';
import { S_C1_PHOSPHOR_BREAK } from './cartridges/phosphorBreak.ts';

function getFeltPianoPatchForCartridge(cartridgeId: string): WarmFeltPianoPatch {
  if (cartridgeId === 'S-E1') {
    return {
      velocityScale: 0.78,
      fcMax: 2800,
      thumpDb: -24,
      minAttackMs: 12,
      gain: 0.78,
    };
  }
  if (cartridgeId === 'S-B1') {
    return {
      velocityScale: 0.8,
      fcMax: 3200,
      thumpDb: -26,
      gain: 0.50,
    };
  }
  return {
    velocityScale: 0.85,
    fcMax: 3200,
    thumpDb: -26,
    gain: 0.55,
  };
}

function getWarmPadPatchForCartridge(cartridgeId: string): WarmPadPatch {
  if (cartridgeId === 'S-E1') {
    return {
      variant: 'tape',
      gain: 0.16,
      adaaG: 1.1,
      adaaB: 0.06,
      chorusK: 0.25,
      attackSec: 0.45,
      releaseSec: 1.0,
    };
  }
  if (cartridgeId === 'S-B1') {
    return {
      variant: 'bowed',
      vibrato: true,
      gain: 0.24,
      adaaG: 1.15,
      adaaB: 0.08,
      chorusK: 0.3,
      attackSec: 0.55,
      releaseSec: 0.85,
    };
  }
  if (cartridgeId === 'S-D1') {
    return {
      variant: 'bowed',
      mudCutDb: -3.5,
      gain: 0.30,
      adaaG: 1.15,
      adaaB: 0.08,
      chorusK: 0.3,
      attackSec: 0.55,
      releaseSec: 0.85,
    };
  }
  return {
    variant: 'bowed',
    gain: 0.26,
    adaaG: 1.15,
    adaaB: 0.08,
    chorusK: 0.3,
    attackSec: 0.55,
    releaseSec: 0.85,
  };
}

function getWarmBassPatchForCartridge(cartridgeId: string): WarmBassPatch {
  if (cartridgeId === 'S-A1') return { preset: 'chrome_bass', gain: 1.05, sustain: 0.72 };
  if (cartridgeId === 'S-D1') return { preset: 'noir_bass', gain: 0.42 };
  if (cartridgeId === 'S-F1') return { preset: 'gilded_bass', gain: 0.76, filterQ: 1.0 };
  if (cartridgeId === 'S-C1') return { preset: 'phosphor_growl', gain: 0.74 };
  return { preset: 'noir_bass', gain: 0.48 };
}

/**
 * §3.3 Post-conditioner for pinned P1 `glass_bell`:
 * takes the left channel as mid, low-passes at 7 kHz, applies clean stereo ping-pong echo
 * on S-C1 (no harsh aliasing downsample crush that makes chimes sound out of key),
 * adds side-only width via `triChorus`, and fades the last 30 ms cleanly to 0.
 */
export function createConditionedGlassBellInstrument(
  applyPhosphorDelay = false,
): Instrument<P1VoicePatch> {
  const delaySpec = S_C1_PHOSPHOR_BREAK.busEffects.music[1];

  return {
    kind: applyPhosphorDelay ? 'phosphor_glass_bell_v2' : 'p1_glass_bell_conditioned',
    version: 1,
    renderNote(note: CompiledNote, patch: Readonly<P1VoicePatch>, ctx: NoteCtx): Voice {
      const sr = ctx.sampleRate || SAMPLE_RATE;
      const base = glassBellInstrument.renderNote(note, patch, ctx);
      const baseLen = base.l.length;
      if (baseLen <= 1) return base;

      const extra = applyPhosphorDelay ? 6400 : 0;
      const len = baseLen + extra;
      const mid = new Float64Array(len);
      for (let i = 0; i < baseLen; i++) {
        mid[i] = base.l[i];
      }

      // 7 kHz LPF before optional stereo delay
      applyButterworth2InPlace(mid, 'lp', 7000, sr);

      const l = mid.slice();
      const r = mid;

      if (applyPhosphorDelay) {
        delayEffect.process(l, r, delaySpec);
      }

      applyTriChorusSideInPlace(l, r, {
        k: 0.28,
        seed: (note.seed ^ 0x4711b311) >>> 0,
        sampleRate: sr,
      });

      // Fade the last 30 ms cleanly to exact 0
      applyCosineTailFadeInPlace(l, r, Math.round(0.03 * sr));
      return { start: base.start, l, r };
    },
  };
}

function conditionSubtractiveLeadVoice(voice: Voice, sr: number): Voice {
  const n = Math.min(voice.l.length, voice.r.length);
  if (n <= 1) return voice;

  const mid = new Float64Array(n);
  const side = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mid[i] = 0.5 * (voice.l[i] + voice.r[i]);
    side[i] = 0.5 * (voice.l[i] - voice.r[i]);
  }

  // ADAA tanh at g = 1.3 -> 20 Hz DC block -> 5 kHz 2-pole LPF
  applyAdaaTanhInPlace(mid, 1.3, 0.08);
  applyDcBlockInPlace(mid, 20, sr);
  applyButterworth2InPlace(mid, 'lp', 5000, sr);
  applyButterworth2InPlace(side, 'lp', 5000, sr);

  const l = new Float64Array(n);
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    l[i] = mid[i] + side[i];
    r[i] = mid[i] - side[i];
  }

  applyCosineTailFadeInPlace(l, r, Math.round(0.01 * sr));
  return { start: voice.start, l, r };
}

/**
 * §3.4 Post-conditioner for `subtractive` mono-legato lead (S-F1):
 * pins `filterQ: 2.6`, disables legacy algebraic `softClip` (`drive: 0`), and applies
 * ADAA (`g = 1.3`) + 20 Hz DC block + 5 kHz LPF.
 */
export function createConditionedSubtractiveLeadInstrument(): Instrument<SubtractivePatch> {
  return {
    kind: 'subtractive_lead_v2',
    version: 1,
    renderNote(note: CompiledNote, patch: Readonly<SubtractivePatch>, ctx: NoteCtx): Voice {
      const sr = ctx.sampleRate || SAMPLE_RATE;
      const conditionedPatch: SubtractivePatch = {
        ...patch,
        filterQ: 1.15,
        drive: 0,
      };
      return conditionSubtractiveLeadVoice(
        subtractiveInstrument.renderNote(note, conditionedPatch, ctx),
        sr,
      );
    },
    renderTrack(
      notes: readonly CompiledNote[],
      patch: Readonly<SubtractivePatch>,
      ctx: NoteCtx,
    ): Voice {
      const sr = ctx.sampleRate || SAMPLE_RATE;
      const conditionedPatch: SubtractivePatch = {
        ...patch,
        filterQ: 1.15,
        drive: 0,
      };
      const base = subtractiveInstrument.renderTrack
        ? subtractiveInstrument.renderTrack(notes, conditionedPatch, ctx)
        : subtractiveInstrument.renderNote(notes[0], conditionedPatch, ctx);
      return conditionSubtractiveLeadVoice(base, sr);
    },
  };
}

/**
 * Register all Slice 2 (`TONE-PITCHED`) v2 pitched instruments and cartridge-matched
 * patches into `instruments` and `patches`.
 */
export function registerWarmPitchedVoices(
  instruments: Map<string, Instrument<unknown>>,
  patches: Map<string, unknown>,
  cartridgeId: string,
): void {
  // 1. Warm Felt Piano v2
  const feltPatch = getFeltPianoPatchForCartridge(cartridgeId);
  instruments.set('music.patches.felt_piano', warmFeltPianoInstrument as Instrument<unknown>);
  instruments.set('felt_piano', warmFeltPianoInstrument as Instrument<unknown>);
  instruments.set('p1_felt_piano', warmFeltPianoInstrument as Instrument<unknown>);
  instruments.set('warm_felt_piano', warmFeltPianoInstrument as Instrument<unknown>);
  patches.set('music.patches.felt_piano', feltPatch);

  if (cartridgeId === 'S-E1') {
    patches.set('piano', { ...feltPatch, gain: 0.92, damp: 1.1 });
    patches.set('bass', {
      ...feltPatch,
      gain: 0.72,
      damp: 1.35,
      pan: 0,
      subDb: -15,
    });
  } else if (cartridgeId === 'S-B1') {
    patches.set('bass', {
      ...feltPatch,
      gain: 0.78,
      damp: 1.4,
      pan: 0,
    });
  }

  // 2. Warm Pad v2
  const padPatch = getWarmPadPatchForCartridge(cartridgeId);
  instruments.set('music.patches.glass_pad', warmPadInstrument as Instrument<unknown>);
  instruments.set('glass_pad', warmPadInstrument as Instrument<unknown>);
  instruments.set('p1_glass_pad', warmPadInstrument as Instrument<unknown>);
  instruments.set('warm_pad', warmPadInstrument as Instrument<unknown>);
  patches.set('music.patches.glass_pad', padPatch);
  patches.set('pad', padPatch);

  // 3. Warm Bass v2 & Phosphor Growl v2
  const bassPatch = getWarmBassPatchForCartridge(cartridgeId);
  instruments.set('music.patches.warm_bass', warmBassInstrument as Instrument<unknown>);
  instruments.set('warm_bass', warmBassInstrument as Instrument<unknown>);
  instruments.set('bespoke.growl_bass', warmBassInstrument as Instrument<unknown>);
  instruments.set('growl_bass', warmBassInstrument as Instrument<unknown>);
  patches.set('music.patches.warm_bass', bassPatch);
  patches.set('bespoke.growl_bass', { preset: 'phosphor_growl', gain: 0.74 } satisfies WarmBassPatch);
  if (cartridgeId === 'S-A1' || cartridgeId === 'S-C1' || cartridgeId === 'S-D1' || cartridgeId === 'S-F1') {
    patches.set('bass', bassPatch);
  }

  // 4. Warm Unison v2 (`chrome_lead`, `chrome_arp`, `noir_braam`)
  const unisonPatch: WarmUnisonPatch =
    cartridgeId === 'S-D1'
      ? { preset: 'noir_braam', gain: 0.74 }
      : { preset: 'chrome_lead', gain: 0.68 };
  instruments.set('music.patches.unison_pulse', warmUnisonInstrument as Instrument<unknown>);
  instruments.set('unison_pulse', warmUnisonInstrument as Instrument<unknown>);
  instruments.set('warm_unison', warmUnisonInstrument as Instrument<unknown>);
  instruments.set('bespoke.braam_unison', warmUnisonInstrument as Instrument<unknown>);
  instruments.set('braam_unison', warmUnisonInstrument as Instrument<unknown>);
  patches.set('music.patches.unison_pulse', unisonPatch);
  patches.set('bespoke.braam_unison', { preset: 'noir_braam', gain: 0.74 } satisfies WarmUnisonPatch);
  if (cartridgeId === 'S-A1') {
    patches.set('lead', unisonPatch);
    patches.set('arp', { preset: 'chrome_arp', gain: 0.58 } satisfies WarmUnisonPatch);
  } else if (cartridgeId === 'S-D1') {
    patches.set('braam', { preset: 'noir_braam', gain: 0.88, attackSec: 0.075 } satisfies WarmUnisonPatch);
  }

  // 5. Post-conditioned P1 `glass_bell` (§3.3)
  const conditionedBell = createConditionedGlassBellInstrument(cartridgeId === 'S-C1');
  instruments.set('music.patches.glass_bell', conditionedBell as Instrument<unknown>);
  instruments.set('glass_bell', conditionedBell as Instrument<unknown>);
  instruments.set('p1_glass_bell', conditionedBell as Instrument<unknown>);
  if (cartridgeId === 'S-C1') {
    patches.set('chimes', { gain: 0.62 });
  }

  // 6. Post-conditioned `subtractive` mono-legato lead (§3.4)
  const conditionedLead = createConditionedSubtractiveLeadInstrument();
  instruments.set('bespoke.subtractive_mono_line', conditionedLead as Instrument<unknown>);
  patches.set('bespoke.subtractive_mono_line', {
    ...GILDED_MONO_LINE_PATCH,
    cutoffHz: 720,
    filterEnvHz: 1500,
    filterQ: 1.15,
    sustain: 0.68,
    slideMs: 24,
    drive: 0,
  });
  if (cartridgeId === 'S-F1') {
    patches.set('lead', {
      ...GILDED_MONO_LINE_PATCH,
      cutoffHz: 720,
      filterEnvHz: 1500,
      filterQ: 1.15,
      sustain: 0.68,
      slideMs: 24,
      drive: 0,
      gain: 0.56,
    });
  }
}

/** Bind the Wave M1 vault presets and apply score-scoped synth overrides after the legacy rig. */
export function registerFlagshipPitchedVoices(
  instruments: Map<string, Instrument<unknown>>,
  patches: Map<string, unknown>,
  score: Score,
): void {
  for (const id of SRAVE_PATCH_IDS) {
    const entry = SRAVE_VAULT_PATCHES[id];
    const instrument = instruments.get(entry.instrument)!;
    instruments.set(`music.patches.${id}`, instrument);
    patches.set(`music.patches.${id}`, entry.patch);
  }
  instruments.set('music.patches.supersaw_v2', supersawV2Instrument as Instrument<unknown>);
  instruments.set('music.patches.wavetable_synth', wavetableInstrument as Instrument<unknown>);
  patches.set('music.patches.supersaw_v2', { preset: 'rave_anthem' } satisfies SupersawV2Patch);
  patches.set('music.patches.wavetable_synth', { bank: 'chrome_glass' } satisfies WavetablePatch);

  for (const track of score.song.tracks) {
    let patch = patches.get(track.instrument);
    const rave = score.sonic.cartridge === 'S-rave';
    if (rave && track.instrument === 'music.patches.rave_supersaw') {
      const base = SRAVE_VAULT_PATCHES.rave_supersaw.patch as SupersawV2Patch;
      patch = {
        ...base, voices: 12, cutoffHz: 3250, filterEnvHz: 8700, subMix: 0.08,
        modRoutes: [
          ...(base.modRoutes ?? []),
          { source: 'rave.width', target: 'spread', amount: 0.25 },
        ],
      } satisfies SupersawV2Patch;
    } else if (rave && track.instrument === 'music.patches.rave_wt_lead') {
      const base = SRAVE_VAULT_PATCHES.rave_wt_lead.patch as WavetablePatch;
      patch = {
        ...base, cutoffHz: 4200, filterEnvHz: 8200, subMix: 0.03,
        modRoutes: [
          { source: 'lfo1', target: 'pitch', amount: 8, via: 'rave.vibrato' },
          { source: 'timbre', target: 'wt_pos', amount: 0.4 },
        ],
      } satisfies WavetablePatch;
    } else if (rave && track.id === 'glass_arp' && track.instrument === 'music.patches.wavetable_synth') {
      // GLASS SAINT intro: vaulted `glass_formant_arp` wavetable through the stock wavetable voice, high-passed and opening.
      patch = {
        bank: 'glass_formant_arp', wtPos: 0.15, wtEnvAmount: 0.6, voices: 3, detuneCents: 7, sideScale: 0.5,
        filterTopology: 'ladder4', filterMode: 'hp24', cutoffHz: 1400, filterEnvHz: 2600, resonance: 0.2,
        attackSec: 0.004, decaySec: 0.16, sustain: 0.1, releaseSec: 0.22, gain: 0.5,
      } satisfies WavetablePatch;
    } else if (rave && track.instrument === 'music.patches.warm_bass') {
      patch = { preset: 'noir_bass', gain: 0.68 } satisfies WarmBassPatch;
    } else if (!track.unison && !track.instrument.startsWith('music.patches.rave_') &&
      track.instrument !== 'music.patches.supersaw_v2' && track.instrument !== 'music.patches.wavetable_synth') {
      continue;
    }

    patches.set(track.id, { ...(patch as object | undefined), ...track.unison });
  }
}
