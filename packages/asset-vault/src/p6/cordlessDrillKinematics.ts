import { cos, exp, smoothstep, TAU } from '@sakugra/contracts';
import {
  DRILL_GEOM,
  DRILL_TIMELINE,
  type DrillKinematicsState,
  type DrillSubsystem,
  type DrillTelemetryReadout,
} from './mechanicalTypes.ts';

const { fps, durationFrames, maxMotorRpm, shots, climaxSlipStartFrame, climaxSlipEndFrame } = DRILL_TIMELINE;
const stageRatio = 1 + DRILL_GEOM.ringTeeth / DRILL_GEOM.sunTeeth;
const planetSpinRatio = -(DRILL_GEOM.sunTeeth / DRILL_GEOM.planetTeeth) * (1 - 1 / stageRatio);
const gearRatio = stageRatio * stageRatio;
const hookSlowScale = 0.008;
const hookDecayEnd = exp(-5);
const detentPeriodFrames = 18;

export const DRILL_CLUTCH_CLICK_FRAMES: readonly number[] = Object.freeze(
  Array.from({ length: 1 + Math.floor((climaxSlipEndFrame - climaxSlipStartFrame) / detentPeriodFrames) },
    (_, index) => climaxSlipStartFrame + index * detentPeriodFrames),
);
export const DRILL_CHUCK_CLICK_FRAMES: readonly number[] = Object.freeze([895, 925, 955]);

function speedScaleAt(frame: number): number {
  if (frame <= 44) return 1;
  if (frame < shots.hook.to) {
    const ease = smoothstep(44, shots.hook.to, frame);
    const decay = (exp(-5 * ease) - hookDecayEnd) / (1 - hookDecayEnd);
    return hookSlowScale + (1 - hookSlowScale) * decay;
  }
  return frame < shots.planetary.from ? hookSlowScale : 0.012;
}

function activeSubsystemAt(frame: number): DrillSubsystem {
  if (frame < shots.motor.from || frame >= shots.settle.from) return 'all';
  if (frame < shots.planetary.from) return 'motor';
  if (frame < shots.clutch.from) return 'planetary';
  if (frame < shots.chuck.from) return 'clutch';
  if (frame < shots.power.from) return 'chuck';
  return 'power';
}

function triggerTravelAt(frame: number): number {
  if (frame < shots.power.from) return 1;
  if (frame >= shots.settle.from) return 1 - smoothstep(shots.settle.from, 1187, frame);
  if (frame <= 1070) return 0.15 + (0.55 - 0.15) * smoothstep(shots.power.from, 1070, frame);
  return 0.55 + (1 - 0.55) * smoothstep(1070, shots.power.to, frame);
}

function buildFrameStates(): DrillKinematicsState[] {
  const states: DrillKinematicsState[] = [];
  let simTimeSec = 0;
  let rotorRad = 0;
  let chuckSpinRad = 0;

  for (let frame = 0; frame < durationFrames; frame++) {
    const speedScale = speedScaleAt(frame);
    const triggerTravel01 = triggerTravelAt(frame);
    const motorRpm = maxMotorRpm * triggerTravel01;
    const clutchSlipping = frame >= climaxSlipStartFrame && frame <= climaxSlipEndFrame;
    const outputRpm = clutchSlipping ? 0 : motorRpm / gearRatio;
    const stage1CarrierRad = rotorRad / stageRatio;
    const clutchDial = smoothstep(shots.clutch.from, 740, frame);
    const clutchSetting01 = 0.2 * (1 - clutchDial) + 0.85 * clutchDial;
    const detentCycle = (frame - climaxSlipStartFrame) % detentPeriodFrames / detentPeriodFrames;
    const detentLift = clutchSlipping ? (1 + cos(TAU * detentCycle)) / 2 : 0;

    states.push({
      frame,
      timeSec: frame / fps,
      simTimeSec,
      speedScale,
      motorRpm,
      outputRpm,
      rotorRad,
      stage1CarrierRad,
      stage1PlanetRad: planetSpinRatio * rotorRad,
      stage2CarrierRad: rotorRad / gearRatio,
      stage2PlanetRad: planetSpinRatio * stage1CarrierRad,
      chuckSpinRad,
      clutchSetting01,
      springCompression01: clutchSetting01,
      clutchSlipping,
      // Narrow the lift around each click while keeping the cycle smooth.
      clutchDetentPhase01: detentLift * detentLift * detentLift * detentLift,
      chuckClamp01: smoothstep(885, 965, frame),
      triggerTravel01,
      housingPeel01: smoothstep(75, 145, frame) * (1 - smoothstep(shots.settle.from, 1180, frame)),
      activeSubsystem: activeSubsystemAt(frame),
      coilPulse01: triggerTravel01 * (1 + cos(rotorRad)) / 2,
    });

    // The pose is sampled at the start of each frame. A stalled frame
    // contributes zero chuck rotation over its full display interval.
    const dt = speedScale / fps;
    simTimeSec += dt;
    rotorRad += motorRpm / 60 * TAU * dt;
    chuckSpinRad += outputRpm / 60 * TAU * dt;
  }

  return states;
}

const frameStates = buildFrameStates();

/** Evaluate an integer frame, truncating fractional inputs and mapping NaN to frame zero. */
export function evalDrillKinematics(frame: number): DrillKinematicsState {
  if (!(frame > 0)) return { ...frameStates[0] };
  if (frame >= durationFrames - 1) return { ...frameStates[durationFrames - 1] };
  return { ...frameStates[Math.floor(frame)] };
}

export function formatDrillTelemetryHud(state: DrillKinematicsState): DrillTelemetryReadout {
  return {
    rpmLabel: `${state.motorRpm.toFixed(0)} RPM`,
    outputRpmLabel: `${state.outputRpm.toFixed(0)} RPM`,
    torqueLabel: `${(state.clutchSetting01 * 100).toFixed(0)}%`,
    speedLabel: `${state.speedScale.toFixed(3)}×`,
    statusLabel: state.clutchSlipping ? 'CLUTCH SLIP' : state.activeSubsystem.toUpperCase(),
  };
}
