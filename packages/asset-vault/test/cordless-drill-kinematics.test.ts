import { describe, expect, it } from 'vitest';
import {
  DRILL_CHUCK_CLICK_FRAMES,
  DRILL_CLUTCH_CLICK_FRAMES,
  evalDrillKinematics,
  formatDrillTelemetryHud,
} from '../src/p6/cordlessDrillKinematics.ts';
import { DRILL_TIMELINE } from '../src/p6/mechanicalTypes.ts';

const { fps, durationFrames, climaxSlipStartFrame, climaxSlipEndFrame } = DRILL_TIMELINE;

describe('cordless drill kinematics', () => {
  it('models the fixed-ring planetary stages and exact 16:1 reduction before slip', () => {
    for (let frame = 0; frame < climaxSlipStartFrame; frame++) {
      const state = evalDrillKinematics(frame);
      expect(Math.abs(state.motorRpm / state.outputRpm - 16)).toBeLessThan(1e-9);
      expect(state.stage1CarrierRad).toBe(state.rotorRad / 4);
      expect(state.stage1PlanetRad).toBe(-0.75 * state.rotorRad);
      expect(state.stage2CarrierRad).toBe(state.rotorRad / 16);
      expect(state.stage2PlanetRad).toBe(-0.75 * state.stage1CarrierRad);
    }
  });

  it('stalls the chuck through both slip endpoints and resumes without a phase jump', () => {
    const before = evalDrillKinematics(climaxSlipStartFrame - 1);
    const first = evalDrillKinematics(climaxSlipStartFrame);
    expect(before.clutchSlipping).toBe(false);
    let previous = before;
    for (let frame = climaxSlipStartFrame; frame <= climaxSlipEndFrame; frame++) {
      const state = evalDrillKinematics(frame);
      expect(state.clutchSlipping).toBe(true);
      expect(state.outputRpm).toBe(0);
      expect(state.chuckSpinRad).toBe(first.chuckSpinRad);
      expect(state.motorRpm).toBeGreaterThan(0);
      expect(state.rotorRad).toBeGreaterThan(previous.rotorRad);
      previous = state;
    }
    const resumed = evalDrillKinematics(climaxSlipEndFrame + 1);
    expect(resumed.clutchSlipping).toBe(false);
    expect(resumed.chuckSpinRad).toBe(first.chuckSpinRad);
    expect(resumed.outputRpm).toBe(resumed.motorRpm / 16);
    expect(evalDrillKinematics(resumed.frame + 1).chuckSpinRad).toBeGreaterThan(resumed.chuckSpinRad);
  });

  it('aligns detent peaks to clicks and caps them in every rolling second', () => {
    expect(DRILL_CLUTCH_CLICK_FRAMES[0]).toBe(climaxSlipStartFrame);
    for (const frame of DRILL_CLUTCH_CLICK_FRAMES) {
      expect(frame).toBeGreaterThanOrEqual(climaxSlipStartFrame);
      expect(frame).toBeLessThanOrEqual(climaxSlipEndFrame);
      expect(evalDrillKinematics(frame).clutchDetentPhase01).toBe(1);
      expect(evalDrillKinematics(frame + 1).clutchDetentPhase01).toBeLessThan(1);
      expect(DRILL_CLUTCH_CLICK_FRAMES.filter(click => click >= frame && click < frame + fps).length)
        .toBeLessThanOrEqual(4);
    }
    expect(DRILL_CHUCK_CLICK_FRAMES).toHaveLength(3);
    expect(new Set(DRILL_CHUCK_CLICK_FRAMES).size).toBe(3);
    for (const frame of DRILL_CHUCK_CLICK_FRAMES) {
      expect(frame).toBeGreaterThanOrEqual(895);
      expect(frame).toBeLessThanOrEqual(955);
    }
  });

  it('follows the shot, control, and settle schedule', () => {
    const at = evalDrillKinematics;
    expect(at(0).motorRpm).toBe(15360);
    expect(at(44).speedScale).toBe(1);
    for (let frame = 45; frame <= 149; frame++) {
      expect(at(frame).speedScale).toBeLessThan(at(frame - 1).speedScale);
    }
    expect(at(149).speedScale).toBe(0.008);
    expect(at(75).housingPeel01).toBe(0);
    expect(at(145).housingPeel01).toBe(1);
    expect(at(150)).toMatchObject({ activeSubsystem: 'motor', speedScale: 0.008, housingPeel01: 1 });
    expect(at(359).coilPulse01).not.toBe(at(150).coilPulse01);
    expect(at(360)).toMatchObject({ activeSubsystem: 'planetary', speedScale: 0.012, housingPeel01: 1 });
    expect(at(600)).toMatchObject({ activeSubsystem: 'clutch', clutchSetting01: 0.2 });
    expect(at(740).clutchSetting01).toBe(0.85);
    expect(at(740).springCompression01).toBeGreaterThan(at(600).springCompression01);
    expect(at(860)).toMatchObject({ activeSubsystem: 'chuck', clutchSlipping: false });
    expect(at(885).chuckClamp01).toBe(0);
    expect(at(925).chuckClamp01).toBe(0.5);
    expect(at(965).chuckClamp01).toBe(1);
    expect(at(1000)).toMatchObject({ activeSubsystem: 'power', triggerTravel01: 0.15 });
    expect(at(1070).triggerTravel01).toBe(0.55);
    expect(at(1139).triggerTravel01).toBe(1);
    for (let frame = 1000; frame < 1140; frame++) {
      expect(at(frame).motorRpm).toBe(15360 * at(frame).triggerTravel01);
    }
    expect(at(1140)).toMatchObject({ activeSubsystem: 'all', housingPeel01: 1 });
    expect(at(1180).housingPeel01).toBe(0);
    const settled = at(1188);
    for (let frame = 1189; frame < durationFrames; frame++) {
      const state = at(frame);
      expect(state).toStrictEqual({ ...settled, frame, timeSec: state.timeSec, simTimeSec: state.simTimeSec });
    }
  });

  it('advances simulation time monotonically and safely clamps frame inputs', () => {
    for (let frame = 1; frame < durationFrames; frame++) {
      expect(evalDrillKinematics(frame).simTimeSec).toBeGreaterThan(evalDrillKinematics(frame - 1).simTimeSec);
    }
    for (const frame of [NaN, -Infinity, -10]) {
      expect(evalDrillKinematics(frame)).toStrictEqual(evalDrillKinematics(0));
    }
    for (const frame of [Infinity, durationFrames, Number.MAX_VALUE]) {
      expect(evalDrillKinematics(frame)).toStrictEqual(evalDrillKinematics(durationFrames - 1));
    }
    expect(evalDrillKinematics(750.9)).toStrictEqual(evalDrillKinematics(750));
  });

  it('reproduces every floating-point value bit for bit when seeking backward', () => {
    const forward = Array.from({ length: durationFrames }, (_, frame) => evalDrillKinematics(frame));
    for (let frame = durationFrames - 1; frame >= 0; frame--) {
      const state = evalDrillKinematics(frame);
      for (const key of Object.keys(state) as (keyof typeof state)[]) {
        // Object.is compares finite IEEE-754 values exactly, including signed zero.
        expect(Object.is(state[key], forward[frame][key])).toBe(true);
      }
    }
  });

  it('formats physical RPM, clutch setting, time scale, and slip status', () => {
    expect(formatDrillTelemetryHud(evalDrillKinematics(climaxSlipStartFrame))).toStrictEqual({
      rpmLabel: '15360 RPM',
      outputRpmLabel: '0 RPM',
      torqueLabel: '85%',
      speedLabel: '0.012×',
      statusLabel: 'CLUTCH SLIP',
    });
  });
});
