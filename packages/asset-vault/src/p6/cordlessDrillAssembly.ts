/**
 * Wave 2A cordless drill cutaway assembly: places the Wave 1A primitives (motor core, two planetary
 * stages, clutch spring + detent balls, chuck + bit, 18V power system) at the Wave 1C kinematic pose and
 * rasterizes the internals and/or the peelable clamshell as a two-sided ortho kit G-buffer.
 * Frame: `DRILL_GEOM` (1 unit = 10 cm), spindle along +x, +y up, +z viewer cutaway side. Browser-clean; detMath only.
 */
import { TAU, cos, sin } from '@sakugra/contracts';
import { ellipsoid, transformed, type Mesh } from '../p1/mesh.ts';
import { orbitCamera, rasterizeKit, type KitGbuffer } from '../p5/raster.ts';
import {
  buildChuckJawsMeshes,
  buildDrillHousingClamshellMesh,
  buildHelicalSpringMesh,
  buildInternalRingGearMesh,
  buildMotorCoreMeshes,
  buildPowerSystemMeshes,
  buildSpurGearMesh,
} from './mechanicalPrimitives.ts';
import { DRILL_GEOM, DRILL_PALETTE, DRILL_PART, type DrillKinematicsState, type DrillSubsystem } from './mechanicalTypes.ts';

const G = DRILL_GEOM;
/** Planet orbit radius about the spindle: (Z_s + Z_p) * module / 2. */
const ORBIT_R = ((G.sunTeeth + G.planetTeeth) * G.gearModule) / 2;
const RING_OUTER = 0.28;
const DETENT_BALLS = 6;
const DETENT_R = 0.19;
const DETENT_TRAVEL = 0.025;

/** Spin `m` about the spindle (+x) by `spinRad`, then translate it to `orbitR` at spindle angle `orbitRad` (0 = +y, PI/2 = +z). */
export function placeAboutX(m: Mesh, spinRad: number, orbitR = 0, orbitRad = 0): Mesh {
  const placed = transformed(m, { pitch: spinRad, t: [0, orbitR * cos(orbitRad), orbitR * sin(orbitRad)] });
  // Clone tone buffer so spotlight scaling never mutates a shared primitive mesh multiple times.
  return { ...placed, tone: new Float32Array(placed.tone) };
}

function planetaryStage(axisX: number, sunRad: number, carrierRad: number, planetRelRad: number): Mesh[] {
  const gear = { moduleM: G.gearModule, widthM: G.gearWidth, axisX };
  const out: Mesh[] = [
    placeAboutX(buildSpurGearMesh({ ...gear, teeth: G.sunTeeth, boreRadiusM: 0.03, part: DRILL_PART.SUN_GEAR, tone: 0.9 }), sunRad),
  ];
  const planet = buildSpurGearMesh({ ...gear, teeth: G.planetTeeth, boreRadiusM: 0.02, part: DRILL_PART.PLANET_GEAR, tone: 0.88 });
  // World-space planet angle = carrier angle + spin relative to carrier (rolls true against fixed ring).
  const worldPlanetRad = carrierRad + planetRelRad;
  for (let k = 0; k < G.planetsPerStage; k++) out.push(placeAboutX(planet, worldPlanetRad, ORBIT_R, carrierRad + (k / G.planetsPerStage) * TAU));
  out.push(buildInternalRingGearMesh({ teeth: G.ringTeeth, moduleM: G.gearModule, outerRadiusM: RING_OUTER, widthM: G.gearWidth, part: DRILL_PART.RING_GEAR, tone: 0.7, axisX }));
  return out;
}

function clutchStack(s: DrillKinematicsState): Mesh[] {
  const span = G.clutchX1 - G.clutchX0;
  const spring = buildHelicalSpringMesh({
    coilRadiusM: 0.15, wireRadiusM: 0.014, turns: 8, freeLengthM: span - 0.12, compression01: s.springCompression01,
    part: DRILL_PART.CLUTCH_SPRING, tone: 0.9, startX: G.clutchX0 + 0.02,
  });
  const camX = G.clutchX1 - 0.04;
  const cam = buildInternalRingGearMesh({ teeth: 48, moduleM: 0.008, outerRadiusM: 0.21, widthM: 0.03, part: DRILL_PART.CLUTCH_SPRING, tone: 0.6, axisX: camX });
  const lift = s.clutchSlipping ? s.clutchDetentPhase01 : 0;
  const out = [spring, cam];
  for (let k = 0; k < DETENT_BALLS; k++) {
    const a = (k / DETENT_BALLS) * TAU;
    out.push(ellipsoid([camX - 0.03 - DETENT_TRAVEL * lift, DETENT_R * cos(a), DETENT_R * sin(a)], [0.02, 0.02, 0.02], DRILL_PART.CLUTCH_SPRING, 0.95, 6));
  }
  return out;
}

function scaleTones(meshes: readonly Mesh[], k: number): void {
  for (const m of meshes) for (let i = 0; i < m.tone.length; i++) m.tone[i] = Math.min(1, m.tone[i] * k);
}

/** Every internal drill mechanism at `state`; the active subsystem is lifted (x1.15) and the rest dimmed (x0.72). */
export function buildCordlessDrillInternalMeshes(state: DrillKinematicsState): Mesh[] {
  const groups: [DrillSubsystem, Mesh[]][] = [
    ['motor', buildMotorCoreMeshes({ rotorRad: state.rotorRad, coilPulse01: state.coilPulse01 })],
    ['planetary', [
      ...planetaryStage(G.stage1X, state.rotorRad, state.stage1CarrierRad, state.stage1PlanetRad),
      ...planetaryStage(G.stage2X, state.stage1CarrierRad, state.stage2CarrierRad, state.stage2PlanetRad),
    ]],
    ['clutch', clutchStack(state)],
    ['chuck', buildChuckJawsMeshes({ clamp01: state.chuckClamp01, spinRad: state.chuckSpinRad })],
    ['power', buildPowerSystemMeshes({ triggerTravel01: state.triggerTravel01, coilPulse01: state.coilPulse01 })],
  ];
  if (state.activeSubsystem !== 'all') for (const [id, meshes] of groups) scaleTones(meshes, id === state.activeSubsystem ? 1.15 : 0.72);
  return groups.flatMap(([, meshes]) => meshes);
}

/** Clamshell housing, grip overmold and torque collar; the +z window opens with `housingPeel01`. */
export function buildCordlessDrillShellMeshes(state: DrillKinematicsState): Mesh[] {
  return buildDrillHousingClamshellMesh({ cutawayFraction: state.housingPeel01, torqueCollarRad: state.clutchSetting01 * 2.4 });
}

/**
 * Two-sided ortho G-buffer of the drill (`DRILL_PALETTE`). `yawRad` 0 = viewer on +z, `pitchRad` > 0 looks down;
 * the default orbit centre and 3.4-unit frame width keep the whole drill inside with >= 22% negative space.
 */
export function rasterizeCordlessDrillGbuffer(
  width: number, height: number, state: DrillKinematicsState,
  opts: { layer?: 'internals' | 'shell' | 'both'; yawRad?: number; pitchRad?: number; cameraWidth?: number; targetOffset?: readonly [number, number, number] } = {},
): KitGbuffer {
  const layer = opts.layer ?? 'both', [ox, oy, oz] = opts.targetOffset ?? [0, 0, 0];
  const meshes = [
    ...(layer === 'shell' ? [] : buildCordlessDrillInternalMeshes(state)),
    ...(layer === 'internals' ? [] : buildCordlessDrillShellMeshes(state)),
  ];
  const cam = orbitCamera([0.05 + ox, -0.42 + oy, oz], opts.yawRad ?? 0, opts.pitchRad ?? 0.05, opts.cameraWidth ?? 3.4, 8);
  return rasterizeKit(meshes, DRILL_PALETTE, cam, width, height);
}
