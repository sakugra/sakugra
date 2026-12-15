/**
 * Shared deterministic contracts for Sakugra's mechanical teardown kit and the 20 s
 * Cordless Drill Pixel-Art Teardown (`sakugra.film/1`). Browser-clean, zero runtime deps.
 *
 * Coordinate frame:
 *   - 1 world unit = 10 cm (so the ~26 cm drill spans ~2.6 units, matching Sakugra stage cameras)
 *   - +x = forward toward the chuck and drill bit; -x = rear toward the DC motor tail
 *   - +y = up; handle & 18V battery pack extend toward -y
 *   - +z = near side facing the viewer (cutaway removes +z shell half cleanly)
 */
import type { Rgb } from '../p5/raster.ts';

/** Semantic per-triangle part IDs for the cordless drill assembly (index into `DRILL_PALETTE`). */
export const DRILL_PART = {
  HOUSING: 1,       // Outer clamshell body (cutaway / C15 X-ray peel target)
  GRIP_RUBBER: 2,   // Textured handle overmold
  STATOR_MAGNET: 3, // Curved permanent stator magnets (N/S poles)
  COPPER_COIL: 4,   // Part 4 reserved accent slot: energized copper armature windings
  ROTOR_STEEL: 5,   // Slotted steel rotor core, drive shaft, commutator bars
  SUN_GEAR: 6,      // Central high-speed sun gears (Stage 1 & Stage 2)
  PLANET_GEAR: 7,   // 3x planet gears per carrier (Stage 1 & Stage 2)
  RING_GEAR: 8,     // Stationary internal-tooth ring gear housing
  CLUTCH_SPRING: 9, // Helical compression spring + hardened steel detent balls/cam
  TORQUE_COLLAR: 10,// Numbered torque-limit collar ring
  CHUCK_JAW: 11,    // 3 converging steel jaws, chuck body & hex drill bit shank
  BATTERY_CELL: 12, // 18V 5-cell Li-ion battery pack, variable trigger & control PCB
} as const;

export type DrillPartId = (typeof DRILL_PART)[keyof typeof DRILL_PART];

/**
 * High-contrast industrial Copperplate/Risograph palette indexed by `DRILL_PART` (0 = unused).
 * Strictly zero `#FFE845`. Cobalt housing, vermilion-copper windings, cool machined steel, warm brass gears.
 */
export const DRILL_PALETTE: readonly Rgb[] = [
  [0, 0, 0],        // 0: background
  [38, 76, 138],    // 1: HOUSING (deep atelier cobalt)
  [36, 40, 48],     // 2: GRIP_RUBBER (charcoal elastomer)
  [172, 54, 48],    // 3: STATOR_MAGNET (oxide crimson N/S magnet)
  [214, 92, 38],    // 4: COPPER_COIL (vermilion-copper energized windings)
  [174, 186, 202],  // 5: ROTOR_STEEL (bright turned steel)
  [226, 178, 86],   // 6: SUN_GEAR (machined brass sun gear)
  [208, 218, 232],  // 7: PLANET_GEAR (hardened silver steel planets)
  [104, 118, 138],  // 8: RING_GEAR (blued steel stationary ring)
  [234, 224, 204],  // 9: CLUTCH_SPRING (bright spring steel)
  [54, 62, 74],     // 10: TORQUE_COLLAR (anodized slate dial)
  [192, 202, 216],  // 11: CHUCK_JAW (polished chrome-steel jaws & bit)
  [48, 148, 118],   // 12: BATTERY_CELL (emerald-teal Li-ion cells & PCB)
];

export type DrillSubsystem = 'all' | 'motor' | 'planetary' | 'clutch' | 'chuck' | 'power';

/** Axial layout constants along the drill spindle (y = 0, z = 0) in world units (1 unit = 10 cm). */
export const DRILL_GEOM = {
  spindleY: 0,
  motorX0: -1.12,
  motorX1: -0.44,
  motorRadius: 0.25,
  /** Two stacked 4:1 planetary stages (Z_s=12, Z_p=12, Z_r=36 -> 1 + 36/12 = 4x each, 16x total). */
  gearModule: 0.014,
  sunTeeth: 12,
  planetTeeth: 12,
  ringTeeth: 36,
  planetsPerStage: 3,
  stage1X: -0.32,
  stage2X: -0.10,
  gearWidth: 0.16,
  clutchX0: 0.04,
  clutchX1: 0.44,
  clutchRadius: 0.22,
  chuckX0: 0.48,
  chuckX1: 0.96,
  bitTipX: 1.46,
  handleTopX: -0.52,
  handleBottomX: -0.68,
  handleBottomY: -1.36,
  batteryX0: -1.06,
  batteryX1: -0.16,
  batteryY0: -1.84,
  batteryY1: -1.36,
} as const;

/** Canonical 20.0 s (1,200 frames at 60 fps) shot and beat schedule for the cordless drill teardown. */
export const DRILL_TIMELINE = {
  fps: 60,
  durationFrames: 1200,
  gearRatio: 16,
  stage1Ratio: 4,
  stage2Ratio: 4,
  maxMotorRpm: 15360,
  f1RedlineRpm: 15000,
  shots: {
    hook: { id: 'hook-15360rpm', from: 0, to: 149 },
    motor: { id: 'sys1-motor', from: 150, to: 359 },
    planetary: { id: 'sys2-planetary-16x', from: 360, to: 599 },
    clutch: { id: 'sys3-clutch-slip', from: 600, to: 859 },
    chuck: { id: 'sys4-chuck-jaws', from: 860, to: 999 },
    power: { id: 'sys5-power-18v', from: 1000, to: 1139 },
    settle: { id: 'hero-settle', from: 1140, to: 1199 },
  },
  /** Single climax window (62.5%..70.0% of 1,200 frames, inside S0 60..85% rule). */
  climaxSlipStartFrame: 750,
  climaxSlipEndFrame: 840,
} as const;

export interface DrillKinematicsState {
  readonly frame: number;
  readonly timeSec: number;
  readonly simTimeSec: number;
  readonly speedScale: number;
  readonly motorRpm: number;
  readonly outputRpm: number;
  readonly rotorRad: number;
  readonly stage1CarrierRad: number;
  readonly stage1PlanetRad: number;
  readonly stage2CarrierRad: number;
  readonly stage2PlanetRad: number;
  readonly chuckSpinRad: number;
  readonly clutchSetting01: number;
  readonly springCompression01: number;
  readonly clutchSlipping: boolean;
  readonly clutchDetentPhase01: number;
  readonly chuckClamp01: number;
  readonly triggerTravel01: number;
  readonly housingPeel01: number;
  readonly activeSubsystem: DrillSubsystem;
  readonly coilPulse01: number;
}

export interface DrillTelemetryReadout {
  readonly rpmLabel: string;
  readonly outputRpmLabel: string;
  readonly torqueLabel: string;
  readonly speedLabel: string;
  readonly statusLabel: string;
}
