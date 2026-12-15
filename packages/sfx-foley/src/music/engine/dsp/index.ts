/**
 * Shared deterministic Float64 DSP kernels (`dsp/index.ts`).
 *
 * Pure `detMath` primitives shared across instruments (`inst/`), effects (`fx/`),
 * and canonical Faust `.dsp` parity specifications (`faust/`).
 */
export * from './combFormantFilter.ts';
export * from './ladderZdf.ts';
export * from './lfo.ts';
export * from './lr4.ts';
export * from './oversample.ts';
export * from './wasmKernel.ts';
export * from './wavefolder.ts';
