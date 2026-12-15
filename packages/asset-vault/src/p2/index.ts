/** P2 shadow shinobi: welded rig/attire, katana + hip scabbard + kunai, diagonal Verlet scarf/obi, 9 state clips. */
export * from './palette.ts';
export * from './rig.ts';
export * from './poseKit.ts';
export * from './stateTypes.ts';
export * from './statesMove.ts';
export * from './statesAttack.ts';
export * from './states.ts';
export * from './cloth.ts';
export * from './weapons.ts';
export * from './statesCombo6.ts';
// Promoted P2 QA + mastering primitives now live in the engine; the vault re-exports them.
export { auditSpriteSheetSeamAndClip } from '@sakugra/pixel-renderer';
export { measureTruePeakDbTp, truePeakLimit } from '@sakugra/sfx-foley/browser';
