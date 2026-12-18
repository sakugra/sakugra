/**
 * Builtin Float64 instruments & registry (`inst/index.ts`).
 */
import type { Instrument } from '@sakugra/contracts';
import { analogDriftLeadInstrument } from './analogDriftLead.ts';
import { drumSynthInstrument } from './drumSynth.ts';
import { exciterModalInstrument } from './exciterModal.ts';
import { fmCinemaInstrument } from './fmCinema.ts';
import { gatedCinemaDrumsInstrument } from './gatedCinemaDrums.ts';
import { hyperSynthInstrument } from './hyperSynth.ts';
import { ironMonolithInstrument } from './ironMonolith.ts';
import { velvetCloudInstrument } from './velvetCloudSuite.ts';
import { modalInstrument } from './modal.ts';
import { pluckInstrument } from './pluck.ts';
import { reeseNeuroBassInstrument } from './reeseNeuroBass.ts';
import { subtractiveInstrument } from './subtractive.ts';
import { supersawV2Instrument } from './supersawV2.ts';
import { warmUnisonInstrument } from './warmUnison.ts';
import { wavetableInstrument } from './wavetable.ts';

export * from './modal.ts';
export * from './exciterModal.ts';
export * from './drumSynth.ts';
export * from './subtractive.ts';
export * from './pluck.ts';
export * from './synthV2Common.ts';
export * from './supersawV2.ts';
export * from './warmUnison.ts';
export * from './wavetableBank.ts';
export * from './wavetableRecipes.ts';
export * from './aggressiveWavetableRecipes.ts';
export * from './wavetable.ts';
export * from './hyperSynth.ts';
export * from './sravePatches.ts';
export * from './fmCinema.ts';
export * from './analogDriftLead.ts';
export * from './reeseNeuroBass.ts';
export * from './gatedCinemaDrums.ts';
export * from './ironMonolith.ts';
export * from './velvetCloudSuite.ts';

export function createBuiltinInstrumentRegistry(): Map<string, Instrument<unknown>> {
  const reg = new Map<string, Instrument<unknown>>();
  const list: readonly Instrument<unknown>[] = [
    modalInstrument as Instrument<unknown>,
    exciterModalInstrument as Instrument<unknown>,
    drumSynthInstrument as Instrument<unknown>,
    subtractiveInstrument as Instrument<unknown>,
    pluckInstrument as Instrument<unknown>,
    supersawV2Instrument as Instrument<unknown>,
    warmUnisonInstrument as Instrument<unknown>,
    wavetableInstrument as Instrument<unknown>,
  ];
  for (const inst of list) {
    reg.set(inst.kind, inst);
  }
  return reg;
}

/** Register Wave 4 cinematic synthwave & darksynth instruments into a registry (tree-shakeable opt-in). */
export function registerWave4CinemaInstruments(reg: Map<string, Instrument<unknown>>): Map<string, Instrument<unknown>> {
  const list: readonly Instrument<unknown>[] = [
    fmCinemaInstrument as Instrument<unknown>,
    analogDriftLeadInstrument as Instrument<unknown>,
    reeseNeuroBassInstrument as Instrument<unknown>,
    gatedCinemaDrumsInstrument as Instrument<unknown>,
    hyperSynthInstrument as Instrument<unknown>,
  ];
  for (const inst of list) {
    reg.set(inst.kind, inst);
  }
  return reg;
}

/** Builtin registry plus all Wave 4 cinematic synthwave, Eclipse Iron Monolith & Velvet Cloud instruments. */
export function createFullInstrumentRegistry(): Map<string, Instrument<unknown>> {
  const reg = registerWave4CinemaInstruments(createBuiltinInstrumentRegistry());
  reg.set(ironMonolithInstrument.kind, ironMonolithInstrument as Instrument<unknown>);
  reg.set(velvetCloudInstrument.kind, velvetCloudInstrument as Instrument<unknown>);
  return reg;
}
