import { TAU } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildFreehubHudState,
  buildMechanismBeatTimeline,
  evalFreehubKinematics,
  FREEHUB_BEAT_SPEC,
  FREEHUB_CLICK_FRAMES,
  FREEHUB_IMPULSE_EVENTS,
} from '../src/p6/mechanismBeatClock.ts';
import type { MechanismBeatSpec } from '../src/p6/mechanismBeatTypes.ts';

const spec: MechanismBeatSpec = {
  fps: 60,
  durationFrames: 180,
  realImpulsesPerSec: 4,
  targetBpm: 120,
  targetSubdivision: 2,
  realSpeedEndFrame: 0,
  slowMoLockFrame: 30,
  settleStartFrame: 170,
};

describe('mechanism beat timeline', () => {
  it('places all high-frequency crossings at the exact 48 kHz samples', () => {
    const { events } = buildMechanismBeatTimeline({
      ...spec, durationFrames: 6, realImpulsesPerSec: 256, realSpeedEndFrame: 5,
    });
    expect(events).toHaveLength(26);
    for (const [index, event] of events.entries()) {
      expect(event).toMatchObject({
        sampleIndex: Math.floor(index * 48_000 / 256),
        frame: Math.floor(index * 60 / 256),
        impulseIndex: index,
        stepIndex: index % 8,
        rateHz: 256,
        speedScale: 1,
        kind: 'ratchet_click',
      });
    }
  });

  it('normalizes relative groove weights while preserving the average tempo', () => {
    const { events, states } = buildMechanismBeatTimeline({ ...spec, groovePattern: [2, 6] });
    expect(events.slice(0, 5).map(event => event.sampleIndex)).toEqual([0, 6000, 24000, 30000, 48000]);
    expect(states[15].phaseInStep01).toBeCloseTo(1 / 3, 12);
    expect(states[30].cumulativeImpulses).toBe(2);
    expect(() => buildMechanismBeatTimeline({ ...spec, groovePattern: [0, 1] })).toThrow(RangeError);
  });

  it('lands on the target speed and resumes the remaining tooth phase after lock', () => {
    const { states, events } = buildMechanismBeatTimeline({
      ...spec, realImpulsesPerSec: 16, realSpeedEndFrame: 10, engagedFromFrame: 70, engagedToFrame: 89,
    });
    expect(states[10].speedScale).toBe(1);
    expect(states[30].speedScale).toBe(0.25);
    for (let frame = 1; frame < states.length; frame++) {
      expect(states[frame].cumulativeImpulses).toBeGreaterThanOrEqual(states[frame - 1].cumulativeImpulses);
      expect(states[frame].speedScale).toBeLessThanOrEqual(states[frame - 1].speedScale);
    }
    expect(states.slice(70, 90).every(state => state.engaged && state.impulsesPerSec === 0 &&
      state.cumulativeImpulses === states[70].cumulativeImpulses)).toBe(true);
    expect(events.filter(event => event.frame >= 70 && event.frame <= 89)).toEqual([
      expect.objectContaining({ kind: 'torque_lock', frame: 70, sampleIndex: 56000 }),
    ]);
    expect(states[90].cumulativeImpulses).toBe(states[70].cumulativeImpulses);
    expect(states[90]).toMatchObject({ engaged: false, impulsesPerSec: 4 });
    const firstAfter = events.find(event => event.frame >= 90)!;
    expect(firstAfter.sampleIndex).toBe(Math.floor(90 * 800 + (1 - states[90].phaseInStep01) * 12000));
  });
});

describe('bicycle freehub', () => {
  it('runs at 256 Hz, passes through the sixteenths and plays a sample-exact eighth-note grid', () => {
    expect(FREEHUB_BEAT_SPEC.durationFrames).toBe(1200);
    const first = evalFreehubKinematics(0);
    const next = evalFreehubKinematics(1);
    expect((next.hubShellRad - first.hubShellRad) * 60 / TAU).toBeCloseTo(256 / 36, 12);
    expect(evalFreehubKinematics(55).housingPeel01).toBe(0);
    expect(evalFreehubKinematics(85).housingPeel01).toBeCloseTo(0.5);
    expect(evalFreehubKinematics(115).housingPeel01).toBe(1);
    expect(evalFreehubKinematics(119)).toMatchObject({ speedScale: 1, activeZone: 'all' });
    expect(evalFreehubKinematics(120).activeZone).toBe('ratchet');
    expect(evalFreehubKinematics(195)).toMatchObject({ speedScale: 1 / 32, impulsesPerSec: 8 });
    expect(evalFreehubKinematics(240)).toMatchObject({ speedScale: 1 / 64, impulsesPerSec: 4, activeZone: 'pawls' });
    const groove = FREEHUB_IMPULSE_EVENTS.filter(event => event.frame >= 240 && event.frame <= 599);
    expect(groove).toHaveLength(24);
    expect(FREEHUB_IMPULSE_EVENTS.every(event => Math.floor(event.sampleIndex / 800) === event.frame)).toBe(true);
    for (const [index, event] of groove.entries()) {
      expect(event.sampleIndex).toBe(groove[0].sampleIndex + index * 12000);
      expect(event.frame).toBe(groove[0].frame + index * 15);
      expect(event.rateHz).toBe(4);
      expect(FREEHUB_CLICK_FRAMES).toContain(event.frame);
    }
    const tooth = evalFreehubKinematics(groove[0].frame + 1);
    const ramp = evalFreehubKinematics(tooth.frame + 11);
    const drop = evalFreehubKinematics(tooth.frame + 15);
    expect(ramp.pawlLiftAnglesRad[0]).toBeGreaterThan(tooth.pawlLiftAnglesRad[0] + 0.1);
    expect(drop.pawlLiftAnglesRad[0]).toBeCloseTo(tooth.pawlLiftAnglesRad[0], 12);
    expect(drop.pawlLiftAnglesRad[0]).toBeLessThan(ramp.pawlLiftAnglesRad[0] - 0.1);
  });

  it('closes on a tooth wall, leaves eight silent frames and resumes coasting before a steady hold', () => {
    const catchUp = evalFreehubKinematics(690);
    const locked = evalFreehubKinematics(750);
    const lastLocked = evalFreehubKinematics(899);
    const coast = evalFreehubKinematics(900);
    expect(catchUp.driverBodyRad).toBeGreaterThan(evalFreehubKinematics(600).driverBodyRad);
    expect(locked).toMatchObject({
      engaged: true, transportMode: 'torque_locked', activeZone: 'lock', pawlLiftAnglesRad: [0, 0, 0],
      phaseInStep01: 0,
    });
    expect((locked.hubShellRad - locked.driverBodyRad) / (TAU / 36)).toBeCloseTo(locked.impulseIndex, 10);
    expect(lastLocked.hubShellRad - locked.hubShellRad).toBeCloseTo(lastLocked.driverBodyRad - locked.driverBodyRad, 12);
    expect(evalFreehubKinematics(756).torqueLoad01).toBe(1);
    expect(FREEHUB_IMPULSE_EVENTS.filter(event => event.frame >= 742 && event.frame <= 899)).toEqual([
      expect.objectContaining({ frame: 750, sampleIndex: 600000, kind: 'torque_lock' }),
    ]);
    expect(FREEHUB_CLICK_FRAMES.some(frame => frame >= 742 && frame <= 899)).toBe(false);
    expect(coast).toMatchObject({ engaged: false, impulsesPerSec: 4, activeZone: 'cassette' });
    expect(coast.cumulativeImpulses).toBe(lastLocked.cumulativeImpulses);
    expect(FREEHUB_CLICK_FRAMES.find(frame => frame >= 900)).toBe(915);
    expect(evalFreehubKinematics(1049).activeZone).toBe('cassette');
    expect(evalFreehubKinematics(1050).activeZone).toBe('all');
    expect(evalFreehubKinematics(1139).speedScale).toBe(1 / 64);
    expect(evalFreehubKinematics(1140).housingPeel01).toBe(1);
    expect(evalFreehubKinematics(1160).housingPeel01).toBeCloseTo(0.5);
    expect(evalFreehubKinematics(1180).housingPeel01).toBe(0);
    const hold = evalFreehubKinematics(1188);
    const end = evalFreehubKinematics(1199);
    expect(end.hubShellRad).toBe(hold.hubShellRad);
    expect(end.driverBodyRad).toBe(hold.driverBodyRad);
    expect(evalFreehubKinematics(Infinity)).toEqual(end);
    expect(evalFreehubKinematics(NaN).frame).toBe(0);
  });

  it('reports live tempo and lights the active pawl step', () => {
    expect(buildFreehubHudState(0).transportLabel).toBe('> REAL SPEED');
    expect(buildFreehubHudState(120).transportLabel).toBe('|| SLOWING...');
    const hud = buildFreehubHudState(300);
    expect(hud).toMatchObject({
      transportLabel: '|| SLOW-MO 1/64', gaugeValueLabel: '4 HZ / 120 BPM', transportAccentHex: '#58B4E8', stepCount: 8,
    });
    expect(buildFreehubHudState(0)).toMatchObject({ gaugeValueLabel: '256 HZ', transportAccentHex: '#E89238' });
    expect(buildFreehubHudState(750)).toMatchObject({ gaugeValueLabel: 'LOCKED', transportAccentHex: '#D6361F' });
    expect(hud.litSteps?.map((lit, i) => lit ? i : -1).filter(i => i >= 0)).toEqual([hud.activeStep]);
    expect(buildFreehubHudState(742).litSteps?.every(lit => !lit)).toBe(true);
    expect(buildFreehubHudState(750)).toMatchObject({
      transportLabel: '> TORQUE LOCKED', locked: true, gaugeValue: 0, activeStep: -1,
    });
    for (const frame of [0, 120, 240, 742, 750, 1199]) {
      expect(JSON.stringify(buildFreehubHudState(frame))).not.toMatch(/[\u2013\u2014]/u);
    }
  });
});
