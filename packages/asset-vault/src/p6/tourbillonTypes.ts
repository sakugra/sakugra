/**
 * Calibre I (Swiss Lever Tourbillon Escapement) geometry, part IDs, palette, and 4-act timeline.
 * Frame: 1 unit = 20 mm, movement centered at [0, 0, 0] in the XY plane facing +z viewer.
 * Zero-AI deterministic contracts; browser-clean (detMath only).
 */
import type { Vec3 } from '@sakugra/contracts';

export const TOURBILLON_PART = {
  MAINPLATE: 1,
  BRIDGE_COQ: 2,
  SAPPHIRE_BEZEL: 3,
  BARREL: 4,
  MAINSPRING: 5,
  GOING_TRAIN_BRASS: 6,
  STEEL_PINIONS: 7,
  TOURBILLON_CAGE: 8,
  BLUED_SCREWS: 9,
  ESCAPE_WHEEL: 10,
  PALLET_FORK: 11,
  ENTRY_RUBY: 12,
  EXIT_RUBY: 13,
  IMPULSE_PIN: 14,
  BALANCE_WHEEL: 15,
  HAIRSPRING: 16,
} as const;
export type TourbillonPartId = (typeof TOURBILLON_PART)[keyof typeof TOURBILLON_PART];

/** Base RGB albedo palette indexed by part ID `0..16` (used by rasterizeKit and refined by shadeTourbillonMaterials). */
export const TOURBILLON_PALETTE: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],           // 0: empty background
  [126, 132, 144],     // 1: MAINPLATE
  [156, 162, 174],     // 2: BRIDGE_COQ
  [172, 198, 224],     // 3: SAPPHIRE_BEZEL
  [206, 162, 74],      // 4: BARREL
  [46, 84, 152],       // 5: MAINSPRING
  [216, 174, 82],      // 6: GOING_TRAIN_BRASS
  [198, 206, 218],     // 7: STEEL_PINIONS
  [214, 220, 230],     // 8: TOURBILLON_CAGE
  [44, 98, 188],       // 9: BLUED_SCREWS
  [224, 178, 72],      // 10: ESCAPE_WHEEL
  [208, 214, 224],     // 11: PALLET_FORK
  [198, 26, 62],       // 12: ENTRY_RUBY
  [212, 32, 68],       // 13: EXIT_RUBY
  [232, 46, 84],       // 14: IMPULSE_PIN
  [226, 186, 94],      // 15: BALANCE_WHEEL
  [54, 114, 208],      // 16: HAIRSPRING
];

/** Exact calibre dimensions in world units (1 unit = 20 mm; outer bezel = 42 mm diameter). */
export const TOURBILLON_GEOM = {
  bezelOuterR: 1.05,
  bezelInnerR: 0.94,
  mainplateR: 0.95,
  apertureR: 0.54,
  cageCenter: [0, -0.05] as readonly [number, number],
  cageOuterR: 0.50,
  balanceR: 0.44,
  hairspringInnerR: 0.065,
  hairspringOuterR: 0.27,
  hairspringTurns: 6.5,
  barrelCenter: [-0.43, 0.45] as readonly [number, number],
  barrelR: 0.36,
  barrelTeeth: 72,
  centerWheelCenter: [0.06, 0.48] as readonly [number, number],
  centerWheelR: 0.25,
  centerWheelTeeth: 52,
  thirdWheelCenter: [0.49, 0.26] as readonly [number, number],
  thirdWheelR: 0.24,
  thirdWheelTeeth: 48,
  fourthWheelCenter: [0.51, -0.22] as readonly [number, number],
  fourthWheelR: 0.22,
  fourthWheelTeeth: 44,
  escapeLocalOffset: [0.22, -0.15] as readonly [number, number],
  escapeWheelR: 0.165,
  escapeTeeth: 15,
  palletPivotLocal: [0.04, -0.21] as readonly [number, number],
  rollerR: 0.085,
  /** Base Z coordinates of the 5 strata at rest (explode01 = 0). */
  strataZ: {
    mainplate: -0.32,
    barrel: -0.16,
    goingTrain: -0.06,
    tourbillonCage: 0.06,
    balanceHairspring: 0.18,
    bridgeShell: 0.29,
  },
  /** Additional Z offsets applied linearly as explode01 goes 0 -> 1 in Act II. */
  explodeDeltaZ: {
    mainplate: -0.46,
    barrel: -0.22,
    goingTrain: -0.02,
    tourbillonCage: 0.24,
    balanceHairspring: 0.50,
    bridgeShell: 0.78,
  },
} as const;

export type TourbillonPhase = 'unlock' | 'impulse' | 'drop_lock' | 'free_arc';
export type TourbillonTransportMode = 'real_speed' | 'exploded' | 'slow_mo_loupe' | 'tension_wind' | 'vacuum_freeze' | 'climax_lock' | 'settle';

export interface TourbillonPhaseEvent {
  readonly sampleIndex: number;
  readonly frame: number;
  readonly beatIndex: number;
  readonly phase: Exclude<TourbillonPhase, 'free_arc'> | 'master_lock';
  readonly rateHz: number;
  readonly speedScale: number;
  readonly accent01: number;
  readonly activePallet: 'entry' | 'exit';
}

export interface TourbillonKinematicsState {
  readonly frame: number;
  readonly timeSec: number;
  readonly simTimeSec: number;
  readonly speedScale: number;
  readonly vphEffective: number;
  readonly rateHz: number;
  readonly beatIndex: number;
  readonly beatPhase01: number;
  readonly escapementPhase: TourbillonPhase;
  readonly activePallet: 'entry' | 'exit';
  readonly transportMode: TourbillonTransportMode;
  /** Subsystem angles (radians). */
  readonly barrelRad: number;
  readonly mainspringWind01: number;
  readonly centerWheelRad: number;
  readonly thirdWheelRad: number;
  readonly fourthWheelRad: number;
  readonly cageRad: number;
  readonly escapeWheelRad: number;
  readonly palletForkRad: number;
  readonly balanceRad: number;
  readonly balanceAmplitudeDeg: number;
  readonly hairspringBreath: number;
  /** Staging & look-dev envelope controls. */
  readonly bridgePeel01: number;
  readonly explode01: number;
  readonly loupeOpacity01: number;
  readonly rubyFlash01: number;
  readonly impulseFlash01: number;
  readonly vacuumActive: boolean;
  readonly torqueFlow01: number;
  readonly activeZone: 'all' | 'barrel' | 'train' | 'escapement' | 'balance';
}

export interface TourbillonShotSpan {
  readonly id: string;
  readonly from: number;
  readonly to: number;
}

/**
 * Exact integer horology banger clock:
 * 150 BPM = 24 frames/beat = 96 frames/bar -> 15 exact bars = 1,440 frames = 24.000 s at 60 fps.
 * 18,000 vph = 5.0 ticks/sec = 12 frames/tick = exact 8th-note hi-hat grid at 150 BPM.
 * Climax drop at Bar 10 Beat 1 = frame 960 (16.000 s = 66.7% of runtime) after an 8-frame vacuum (952..959).
 */
export const TOURBILLON_TIMELINE = {
  fps: 60,
  bpm: 150,
  sampleRate: 48_000,
  baseVph: 18_000,
  baseRateHz: 5,
  durationFrames: 1440,
  slowMoMinScale: 1 / 12,
  riserStartFrame: 880,
  vacuumStartFrame: 952,
  vacuumEndFrame: 959,
  climaxFrame: 960,
  colophonStartFrame: 1344,
  shots: {
    closedReveal: { id: 'closed-reveal', from: 0, to: 191 } as TourbillonShotSpan,
    explodedTrain: { id: 'exploded-train', from: 192, to: 479 } as TourbillonShotSpan,
    macroLoupe: { id: 'macro-loupe', from: 480, to: 863 } as TourbillonShotSpan,
    tensionVacuum: { id: 'tension-vacuum', from: 864, to: 959 } as TourbillonShotSpan,
    impulseClimax: { id: 'impulse-climax', from: 960, to: 1343 } as TourbillonShotSpan,
    colophonSettle: { id: 'colophon-settle', from: 1344, to: 1439 } as TourbillonShotSpan,
  },
} as const;

export interface TourbillonContactPoint {
  readonly world: Vec3;
  readonly palletPivotWorld: Vec3;
  readonly escapeCenterWorld: Vec3;
}
