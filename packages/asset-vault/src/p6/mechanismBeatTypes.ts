/** Shared contracts for Sakugra's Mechanism-as-Beat kit and Bicycle Freehub Ratchet short. */
import type { Rgb } from '../p5/raster.ts';

export interface MechanismBeatSpec {
  readonly fps: number;
  readonly durationFrames: number;
  readonly sampleRate?: number;
  readonly realImpulsesPerSec: number;
  readonly targetBpm: number;
  readonly targetSubdivision: number;
  readonly groovePattern?: readonly number[];
  readonly realSpeedEndFrame: number;
  readonly slowMoLockFrame: number;
  readonly engagedFromFrame?: number;
  readonly engagedToFrame?: number;
  readonly settleStartFrame: number;
}

export interface MechanismImpulseEvent {
  readonly sampleIndex: number;
  readonly frame: number;
  readonly impulseIndex: number;
  readonly stepIndex: number;
  readonly rateHz: number;
  readonly speedScale: number;
  readonly accent01: number;
  readonly kind: 'ratchet_click' | 'torque_lock';
}

export interface MechanismClockState {
  readonly frame: number;
  readonly timeSec: number;
  readonly simTimeSec: number;
  readonly speedScale: number;
  readonly speedRatioDenom: number;
  readonly impulsesPerSec: number;
  readonly cumulativeImpulses: number;
  readonly impulseIndex: number;
  readonly stepIndex: number;
  readonly phaseInStep01: number;
  readonly engaged: boolean;
  readonly transportMode: 'real_speed' | 'slowing' | 'slow_mo' | 'torque_locked';
}

/** Semantic per-triangle part IDs, used as indices into FREEHUB_PALETTE. */
export const FREEHUB_PART = {
  HUB_SHELL: 1,
  SPOKE_FLANGE: 2,
  RATCHET_RING: 3,
  PAWL_STEEL: 4, // Reserved accent slot.
  PAWL_SPRING: 5,
  DRIVER_BODY: 6,
  CASSETTE_SPROCKET: 7,
  BEARING_BALL: 8,
  THRU_AXLE: 9,
  LOCK_RING: 10,
} as const;

/** High-contrast industrial Copperplate palette with slot 0 reserved for the background. */
export const FREEHUB_PALETTE: readonly Rgb[] = [
  [0, 0, 0],       // 0: Background
  [30, 63, 115],   // 1: Deep anodized cobalt hub shell
  [69, 104, 155],  // 2: Anodized cobalt spoke flange
  [47, 52, 61],    // 3: Machined dark steel ratchet ring
  [244, 98, 35],   // 4: Bright vermilion-amber pawls
  [159, 173, 188], // 5: Tempered spring steel
  [94, 108, 124],  // 6: Satin steel driver body
  [179, 151, 116], // 7: Warm titanium cassette
  [228, 237, 246], // 8: Polished chrome bearings
  [124, 135, 147], // 9: Brushed steel thru-axle
  [83, 70, 61],    // 10: Oxide-finished lock ring
];

/**
 * One world unit equals 10 cm. The axle points along +z toward the viewer.
 * The face-on ratchet ring and pawls rotate in the XY plane, with the cassette behind them along -z.
 */
export const FREEHUB_GEOM = {
  ratchetTeeth: 36,
  pawlCount: 3,
  ratchetInnerR: 0.52,
  ratchetOuterR: 0.66,
  hubShellOuterR: 0.78,
  driverOuterR: 0.44,
  axleR: 0.14,
  cassetteDepthZ: -0.38,
  ratchetZ: 0.05,
} as const;

/** The 20-second flagship timeline uses zero-based frames and inclusive ranges. */
export const FREEHUB_TIMELINE = {
  fps: 60,
  durationFrames: 1200,
  bpm: 120,
  realClicksPerSec: 256,
  slowMo32Denom: 32,
  slowMo64Denom: 64,
  climaxLockStartFrame: 750,
  climaxLockEndFrame: 899,
  vacuumStartFrame: 742,
  vacuumEndFrame: 749,
  shots: {
    hook: { id: 'hook-256hz', from: 0, to: 119 },
    slowdown: { id: 'slowdown-to-beat', from: 120, to: 239 },
    groove: { id: 'ratchet-groove-64x', from: 240, to: 599 },
    climax: { id: 'pedal-torque-lock', from: 600, to: 899 },
    outro: { id: 'coast-settle', from: 900, to: 1199 },
  },
} as const;

export interface FreehubKinematicsState extends MechanismClockState {
  readonly hubShellRad: number;
  readonly driverBodyRad: number;
  readonly pawlLiftAnglesRad: readonly [number, number, number];
  readonly torqueLoad01: number;
  readonly housingPeel01: number;
  readonly activeZone: 'all' | 'ratchet' | 'pawls' | 'cassette' | 'lock';
  readonly sparkIntensity01: number;
}

export type CutawayParticleKind = 'spark_snap' | 'torque_flow' | 'intake_cool' | 'combustion_flash';

export interface CutawayParticleTrigger {
  readonly frame: number;
  readonly originX01: number;
  readonly originY01: number;
  readonly angleRad: number;
  readonly kind: CutawayParticleKind;
  readonly intensity01: number;
  readonly count?: number;
  readonly seed?: number;
}

export interface EngineeringHudFrameState {
  readonly transportLabel: string;
  readonly transportAccentHex: string;
  readonly titleLines: readonly string[];
  readonly subtitleBar: string;
  readonly bottomCaption?: string;
  readonly gaugeValue: number;
  readonly gaugeMax: number;
  readonly gaugeValueLabel: string;
  readonly gaugeUnitLabel: string;
  readonly stepCount: number;
  readonly activeStep: number;
  readonly litSteps?: readonly boolean[];
  readonly stepPulse01: number;
  readonly locked?: boolean;
}
