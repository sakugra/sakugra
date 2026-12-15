/**
 * Builtin Float64 bus/insert effects & registry (`fx/index.ts`).
 */
import type { Effect } from '@sakugra/contracts';
import { barberpolePhaserEffect } from './barberpolePhaser.ts';
import { compEffect } from './comp.ts';
import { crushEffect } from './crush.ts';
import { delayEffect } from './delay.ts';
import { disperserEffect } from './disperser.ts';
import { granularFreezeEffect } from './granularFreeze.ts';
import { hyperDimensionEffect } from './hyperDimension.ts';
import { microwaveFryEffect } from './microwaveFry.ts';
import { msBassEffect } from './msBass.ts';
import { multibandOttEffect } from './multibandOtt.ts';
import { ottEffect } from './ott.ts';
import { pingPongTapeDelayEffect } from './pingPongTapeDelay.ts';
import { planDuckEffect } from './planDuck.ts';
import { psychoacousticVoiceEffect } from './psychoacousticVoice.ts';
import { saturateEffect } from './saturate.ts';
import { shimmerFdnEffect } from './shimmerFdn.ts';
import { wavefolderEffect } from './wavefolderFx.ts';

export * from './comp.ts';
export * from './planDuck.ts';
export * from './msBass.ts';
export * from './delay.ts';
export * from './disperser.ts';
export * from './crush.ts';
export * from './multibandOtt.ts';
export * from './ott.ts';
export * from './saturate.ts';
export * from './hyperDimension.ts';
export * from './wavefolderFx.ts';
export * from './shimmerFdn.ts';
export * from './pingPongTapeDelay.ts';
export * from './barberpolePhaser.ts';
export * from './granularFreeze.ts';
export * from './microwaveFry.ts';
export * from './psychoacousticVoice.ts';

export function createBuiltinEffectRegistry(): Map<string, Effect> {
  const reg = new Map<string, Effect>();
  reg.set('comp', compEffect);
  reg.set('plan_duck', planDuckEffect);
  reg.set('ms_bass', msBassEffect);
  reg.set('delay', delayEffect);
  reg.set('crush', crushEffect);
  reg.set('multiband_ott', multibandOttEffect);
  reg.set('ott', ottEffect);
  reg.set('saturate', saturateEffect);
  reg.set('hyper_dimension', hyperDimensionEffect);
  reg.set('wavefolder', wavefolderEffect);
  reg.set('disperser', disperserEffect);
  return reg;
}

/** Register Wave 4 trippy psychoacoustic & stereo-width effects into a registry (tree-shakeable opt-in). */
export function registerWave4TrippyEffects(reg: Map<string, Effect>): Map<string, Effect> {
  reg.set('shimmer_fdn', shimmerFdnEffect);
  reg.set('ping_pong_tape_delay', pingPongTapeDelayEffect);
  reg.set('barberpole_phaser', barberpolePhaserEffect);
  reg.set('granular_freeze', granularFreezeEffect);
  reg.set('microwave_fry', microwaveFryEffect);
  reg.set('psychoacoustic_voice', psychoacousticVoiceEffect);
  return reg;
}

/** Builtin registry plus all Wave 4 trippy psychoacoustic effects. */
export function createFullEffectRegistry(): Map<string, Effect> {
  return registerWave4TrippyEffects(createBuiltinEffectRegistry());
}
