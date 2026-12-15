/**
 * Vaulted S-rave harmonic wavetable recipes (`wavetableRecipes.ts`).
 *
 * Source of truth for `vault/music/wavetables/*.json` (each serialized under `recipe`, `<= 16 KB`).
 * Hand-authored spectra only: harmonic series + Gaussian formants + explicit partials, zero samples.
 */
import type { WavetableRecipe } from './wavetableBank.ts';

export const WAVETABLE_RECIPE_IDS = ['hyper_saw_morph', 'acid_reese_fold', 'glass_formant_arp', 'digital_bell_sync'] as const;
export type WavetableRecipeId = (typeof WAVETABLE_RECIPE_IDS)[number];

export const WAVETABLE_RECIPES: Readonly<Record<string, WavetableRecipe>> = {
  /** Soft rounded saw -> full saw -> presence-boosted, phase-scattered hyper saw. */
  hyper_saw_morph: {
    schema: 'sakugra.wavetable_recipe/1',
    id: 'hyper_saw_morph',
    frames: 32,
    keyframes: [
      { tilt: 1.7, even: 0.35 },
      { tilt: 1.0, even: 1 },
      { tilt: 0.9, even: 1, phaseStep: 0.37, formants: [[12, 4, 0.06], [28, 8, 0.03]] },
      { tilt: 0.78, even: 1, phaseStep: 1.1, formants: [[24, 10, 0.05], [56, 18, 0.025]] },
    ],
  },
  /** Hollow square -> acid squelch with a climbing resonant bump -> odd-heavy folded reese grit. */
  acid_reese_fold: {
    schema: 'sakugra.wavetable_recipe/1',
    id: 'acid_reese_fold',
    frames: 32,
    keyframes: [
      { tilt: 1.0, even: 0 },
      { tilt: 1.0, even: 0.5, formants: [[5, 1.5, 0.55]] },
      { tilt: 0.92, even: 1, formants: [[11, 2.5, 0.45]] },
      { tilt: 0.85, even: 0.25, phaseStep: 0.5, formants: [[19, 3, 0.4], [33, 5, 0.18]] },
    ],
  },
  /** Glassy vowel arp: oo -> ah -> ee formant sweep over a thin series with glass partials. */
  glass_formant_arp: {
    schema: 'sakugra.wavetable_recipe/1',
    id: 'glass_formant_arp',
    frames: 24,
    keyframes: [
      { base: 0.3, tilt: 1.3, formants: [[3, 1, 0.9], [8, 2, 0.45], [16, 3, 0.2]], partials: [[2, 0.25, 0], [5, 0.12, 1.2]] },
      { base: 0.3, tilt: 1.25, formants: [[4, 1.2, 0.9], [12, 2.5, 0.55], [22, 4, 0.28]], partials: [[2, 0.2, 0], [7, 0.12, 0.6]] },
      { base: 0.28, tilt: 1.2, formants: [[6, 1.4, 0.8], [18, 3, 0.55], [30, 4, 0.32]], partials: [[3, 0.18, 0.4], [9, 0.1, 2.1]] },
    ],
  },
  /** Bell-like narrow peak marching up the series, the spectral signature of a swept hard sync. */
  digital_bell_sync: {
    schema: 'sakugra.wavetable_recipe/1',
    id: 'digital_bell_sync',
    frames: 32,
    keyframes: [
      { tilt: 1.5, formants: [[2, 0.8, 0.7]], partials: [[3, 0.2, 0]] },
      { tilt: 1.3, formants: [[5, 1.5, 0.6], [9, 1, 0.2]] },
      { tilt: 1.2, formants: [[9, 2, 0.55], [17, 2, 0.25]] },
      { tilt: 1.1, phaseStep: 0.21, formants: [[15, 3, 0.5], [31, 4, 0.25]] },
    ],
  },
};
