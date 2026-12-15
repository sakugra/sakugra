/**
 * Vaulted S-rave patch payloads (`sravePatches.ts`).
 *
 * Source of truth for the `instrument` + `patch` fields of `vault/music/patches/rave_*.json`.
 * Each patch renders through a registered builtin instrument (`createBuiltinInstrumentRegistry`).
 */
import type { SubtractivePatch } from './subtractive.ts';
import type { SupersawV2Patch } from './supersawV2.ts';
import type { WavetablePatch } from './wavetable.ts';

export type SraveVaultPatch =
  | { readonly instrument: 'supersaw_v2'; readonly patch: SupersawV2Patch }
  | { readonly instrument: 'wavetable'; readonly patch: WavetablePatch }
  | { readonly instrument: 'subtractive'; readonly patch: SubtractivePatch };

export const SRAVE_PATCH_IDS = ['rave_supersaw', 'rave_wt_lead', 'rave_arp_pluck'] as const;
export type SravePatchId = (typeof SRAVE_PATCH_IDS)[number];

export const SRAVE_VAULT_PATCHES: Readonly<Record<SravePatchId, SraveVaultPatch>> = {
  /** 16-voice JP-8000 anthem stack: wide side, mono sub, ladder sweep breathing on a 1-bar LFO. */
  rave_supersaw: {
    instrument: 'supersaw_v2',
    patch: {
      preset: 'rave_anthem',
      voices: 16,
      detuneCents: 32,
      detuneCurve: 'jp8k',
      phaseMode: 'random',
      sideScale: 0.7,
      subMix: 0.3,
      filterTopology: 'ladder4',
      cutoffHz: 1200,
      lfos: [{ id: 'lfo1', shape: 'triangle', syncBeats: 4 }],
      modRoutes: [
        { source: 'lfo1', target: 'cutoff', amount: 0.35 },
        { source: 'timbre', target: 'detune', amount: 0.5 },
        { source: 'macro1', target: 'spread', amount: 0.2 },
      ],
    },
  },
  /** Hyper-saw wavetable lead: env-swept morph, light bend warp, 5-voice super_exp unison. */
  rave_wt_lead: {
    instrument: 'wavetable',
    patch: {
      bank: 'hyper_saw_morph',
      wtPos: 0.3,
      wtEnvAmount: 0.5,
      warpMode: 'bend',
      warpAmount: 0.2,
      voices: 5,
      detuneCents: 16,
      detuneCurve: 'super_exp',
      sideScale: 0.55,
      subMix: 0.15,
      filterTopology: 'ladder4',
      cutoffHz: 1800,
      filterEnvHz: 6500,
      resonance: 0.3,
      drive: 0.4,
      lfos: [{ id: 'lfo1', shape: 'sine', syncBeats: 0.5 }],
      modRoutes: [
        { source: 'lfo1', target: 'pitch', amount: 8, via: 'macro2' },
        { source: 'timbre', target: 'wt_pos', amount: 0.4 },
      ],
      gain: 0.46,
    },
  },
  /** Glass formant arp pluck: subtractive v2 pulse-morph through the SVF with a sharp MSEG pluck. */
  rave_arp_pluck: {
    instrument: 'subtractive',
    patch: {
      patchVersion: 2,
      shape: 'morph',
      morph: 0.35,
      pulseWidth: 0.3,
      voices: 3,
      detuneCents: 9,
      detuneCurve: 'linear',
      phaseMode: 'retrig_spread',
      sideScale: 0.4,
      filterTopology: 'svf2',
      filterMode: 'lp',
      cutoffHz: 700,
      filterEnvHz: 5200,
      filterQ: 2.2,
      attackSec: 0.002,
      decaySec: 0.14,
      sustain: 0.18,
      releaseSec: 0.12,
      filterAttackSec: 0.001,
      filterDecaySec: 0.11,
      filterSustain: 0.08,
      ampMseg: [{ t: 0, v: 0 }, { t: 0.02, v: 1, curve: 1.5 }, { t: 0.4, v: 0.3 }, { t: 1, v: 0.18 }],
      keyTrack: 0.6,
      lfos: [{ id: 'lfo1', shape: 's_and_h', syncBeats: 0.25, smoothMs: 4 }],
      modRoutes: [{ source: 'lfo1', target: 'cutoff', amount: 0.4, via: 'tension' }],
      gain: 0.4,
    },
  },
};
