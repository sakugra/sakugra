/**
 * Aggressive Modern Serum-Grade Wavetable Recipes (`aggressiveWavetableRecipes.ts`).
 *
 * Kept in a dedicated module sibling to `wavetableRecipes.ts` so existing vaulted `module_sha256`
 * receipts stay 100% immutable while adding 4 aggressive modern hyperpop / neuro / complextro banks:
 *   1. `spectral_monster_growl`: throat-formant teeth -> phase-scrambled odd monster growl
 *   2. `metallic_comb_scrape`: hollow odd core -> harmonic comb teeth -> metallic scrape cluster
 *   3. `pwm_acid_tear`: razor narrow PWM -> resonant acid squelch -> golden-angle shredded wall
 *   4. `fm_hyper_shard`: bright FM sideband clusters engineered for cutting hyperpop leads & chords
 *
 * 100% Zero-AI hand-authored deterministic spectra (`<= 16 KB` each). Zero Node built-in imports.
 */
import type { WavetableRecipe } from './wavetableBank.ts';

export const AGGRESSIVE_WAVETABLE_RECIPE_IDS = [
  'spectral_monster_growl',
  'metallic_comb_scrape',
  'pwm_acid_tear',
  'fm_hyper_shard',
] as const;
export type AggressiveWavetableRecipeId = (typeof AGGRESSIVE_WAVETABLE_RECIPE_IDS)[number];

export const AGGRESSIVE_WAVETABLE_RECIPES: Readonly<Record<AggressiveWavetableRecipeId, WavetableRecipe>> = {
  /** Deep growling core -> double vocal throat formants -> brutal odd-heavy phase-scrambled monster teeth. */
  spectral_monster_growl: {
    schema: 'sakugra.wavetable_recipe/1',
    id: 'spectral_monster_growl',
    frames: 32,
    keyframes: [
      { base: 0.9, tilt: 0.95, even: 0.15, formants: [[4, 1.1, 0.85], [11, 2.0, 0.45]] },
      { base: 0.85, tilt: 0.82, even: 0.65, phaseStep: 0.62, formants: [[6, 1.4, 0.95], [16, 2.6, 0.62], [29, 4.0, 0.30]] },
      { base: 0.95, tilt: 0.72, even: 0.20, phaseStep: 1.41, formants: [[9, 1.8, 1.0], [21, 3.2, 0.72], [37, 5.5, 0.36]] },
      { base: 1.0, tilt: 0.66, even: 0.08, phaseStep: 2.17, formants: [[5, 1.0, 0.82], [14, 2.2, 0.94], [27, 4.0, 0.64], [45, 7.0, 0.34]] },
    ],
  },

  /** Hollow square core -> harmonic comb peaks -> nasty metallic scrape & neuro upper cluster. */
  metallic_comb_scrape: {
    schema: 'sakugra.wavetable_recipe/1',
    id: 'metallic_comb_scrape',
    frames: 32,
    keyframes: [
      { base: 0.65, tilt: 0.95, even: 0.0, partials: [[1, 1.0, 0], [3, 0.55, 0.4], [7, 0.62, 1.1], [14, 0.44, 2.2]] },
      { base: 0.55, tilt: 0.85, even: 0.35, phaseStep: 0.88, formants: [[7, 1.0, 0.90], [14, 1.2, 0.78], [21, 1.5, 0.66], [28, 1.8, 0.52]] },
      { base: 0.60, tilt: 0.76, even: 0.50, phaseStep: 1.65, formants: [[5, 0.9, 0.82], [11, 1.3, 0.88], [18, 1.8, 0.74], [27, 2.2, 0.62], [39, 3.0, 0.44]] },
      { base: 0.72, tilt: 0.68, even: 0.25, phaseStep: 2.39, formants: [[8, 1.2, 0.92], [17, 1.8, 0.86], [26, 2.4, 0.72], [38, 3.5, 0.52]] },
    ],
  },

  /** Narrow razor PWM -> squelching resonant acid -> golden-angle phase-dispersed shredded wall. */
  pwm_acid_tear: {
    schema: 'sakugra.wavetable_recipe/1',
    id: 'pwm_acid_tear',
    frames: 32,
    keyframes: [
      { base: 1.0, tilt: 0.74, even: 0.92, phaseStep: 0.28, formants: [[3, 0.9, 0.50]] },
      { base: 1.0, tilt: 0.68, even: 0.75, phaseStep: 0.95, formants: [[6, 1.2, 0.95], [15, 2.4, 0.65]] },
      { base: 1.0, tilt: 0.64, even: 0.45, phaseStep: 1.72, formants: [[10, 1.6, 0.92], [22, 3.0, 0.68], [36, 4.5, 0.38]] },
      { base: 1.0, tilt: 0.58, even: 0.85, phaseStep: 2.39996, formants: [[8, 1.4, 0.76], [19, 2.8, 0.74], [34, 4.8, 0.48], [52, 7.0, 0.30]] },
    ],
  },

  /** Hyperpop FM sideband shards: glass snap -> cutting metallic FM saw -> aggressive hyper-bright shard. */
  fm_hyper_shard: {
    schema: 'sakugra.wavetable_recipe/1',
    id: 'fm_hyper_shard',
    frames: 32,
    keyframes: [
      { base: 0.75, tilt: 0.92, even: 0.60, partials: [[1, 1.0, 0], [2, 0.62, 0.2], [5, 0.58, 1.0], [9, 0.38, 2.1]] },
      { base: 0.85, tilt: 0.80, even: 0.85, phaseStep: 0.55, formants: [[8, 1.5, 0.82], [16, 2.4, 0.62], [28, 3.6, 0.38]] },
      { base: 0.95, tilt: 0.72, even: 1.00, phaseStep: 1.18, formants: [[12, 2.0, 0.88], [24, 3.5, 0.68], [40, 5.5, 0.42]] },
      { base: 1.00, tilt: 0.65, even: 0.90, phaseStep: 1.92, formants: [[16, 2.4, 0.92], [30, 4.2, 0.74], [48, 6.5, 0.46]] },
    ],
  },
};
