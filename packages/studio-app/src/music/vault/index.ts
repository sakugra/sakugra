/**
 * Phase 4 Vault Tools Barrel (`music/vault/index.ts`).
 *
 * Exports Atelier Sessions ingest + 48 kHz windowed-sinc resampler, content-addressed local
 * blob store, and the SFZ-subset compiler with strict +-300 cents anti-impersonation enforcement.
 */
export * from './atelierIngest.ts';
export * from './blobStore.ts';
export * from './sfzCompiler.ts';
