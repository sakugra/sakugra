import { clamp01, exp, smoothstep, TAU } from '@sakugra/contracts';
import {
  FREEHUB_GEOM,
  FREEHUB_TIMELINE,
  type EngineeringHudFrameState,
  type FreehubKinematicsState,
  type MechanismBeatSpec,
  type MechanismClockState,
  type MechanismImpulseEvent,
} from './mechanismBeatTypes.ts';

const stepCount = 8;
const decayEnd = exp(-5);

function exponentialRamp(from: number, to: number, start: number, end: number, frame: number): number {
  if (frame <= start) return from;
  if (frame >= end) return to;
  const ease = smoothstep(start, end, frame);
  return to + (from - to) * (exp(-5 * ease) - decayEnd) / (1 - decayEnd);
}

function targetRate(spec: MechanismBeatSpec): number {
  return spec.targetBpm / 60 * spec.targetSubdivision;
}

/** Pose samples sit at frame starts. Between them, rate is linear and phase is quadratic. */
function integratedRate(start: number, end: number, fraction: number, fps: number): number {
  return (start + (end - start) * fraction / 2) * fraction / fps;
}

function buildTimeline(
  spec: MechanismBeatSpec,
  speedAt: (frame: number) => number,
  coastRateAt: (frame: number, speedScale: number) => number,
): { states: readonly MechanismClockState[]; events: readonly MechanismImpulseEvent[] } {
  const { fps, durationFrames, sampleRate = 48_000, realSpeedEndFrame, slowMoLockFrame } = spec;
  const groove = spec.groovePattern ?? [1];
  const totalWeight = groove.reduce((sum, weight) => sum + weight, 0);
  if (!Number.isFinite(totalWeight) || groove.length === 0 || groove.some(weight => !(weight > 0))) {
    throw new RangeError('Groove weights must be finite and positive');
  }

  let weightBefore = 0;
  const stepOffsets = groove.map(weight => {
    const offset = weightBefore / totalWeight * groove.length;
    weightBefore += weight;
    return offset;
  });
  const thresholdAt = (index: number) =>
    index - index % groove.length + stepOffsets[index % groove.length];
  const engagedAt = (frame: number) =>
    frame >= (spec.engagedFromFrame ?? Infinity) && frame <= (spec.engagedToFrame ?? Infinity);

  const states: MechanismClockState[] = [];
  const events: MechanismImpulseEvent[] = [];
  let simTimeSec = 0;
  let phase = 0;
  let phaseError = 0;
  let nextImpulse = 0;

  for (let frame = 0; frame < durationFrames; frame++) {
    const speedScale = speedAt(frame);
    const nextSpeed = frame === realSpeedEndFrame ? speedScale : speedAt(frame + 1);
    const engaged = engagedAt(frame);
    const rate = engaged ? 0 : coastRateAt(frame, speedScale);
    const endRate = engaged ? 0 : coastRateAt(frame + 1, nextSpeed);
    // Compensated summation keeps constant-rate crossings on their sample grid.
    const delta = integratedRate(rate, endRate, 1, fps) - phaseError;
    const endPhase = engaged ? phase : phase + delta;
    const tolerance = 8 * Number.EPSILON * (1 + endPhase);
    const atStart = thresholdAt(nextImpulse) <= phase + tolerance;
    const impulseIndex = atStart ? nextImpulse : nextImpulse - 1;
    const stepStart = thresholdAt(impulseIndex);
    const phaseInStep01 = atStart ? 0 :
      clamp01((phase - stepStart) / (thresholdAt(impulseIndex + 1) - stepStart));
    const stepIndex = impulseIndex % stepCount;

    states.push({
      frame,
      timeSec: frame / fps,
      simTimeSec,
      speedScale,
      speedRatioDenom: speedScale === 0 ? Infinity : Math.round(1 / speedScale),
      impulsesPerSec: rate,
      cumulativeImpulses: impulseIndex + phaseInStep01,
      impulseIndex,
      stepIndex,
      phaseInStep01,
      engaged,
      transportMode: engaged ? 'torque_locked' : frame <= realSpeedEndFrame ? 'real_speed' :
        frame < slowMoLockFrame ? 'slowing' : 'slow_mo',
    });

    if (frame === spec.engagedFromFrame) {
      events.push({
        sampleIndex: Math.ceil(frame * sampleRate / fps), frame, impulseIndex, stepIndex,
        rateHz: 0, speedScale, accent01: 1, kind: 'torque_lock',
      });
      // The lock owns an onset that coincides with engagement.
      if (atStart) nextImpulse++;
    }

    while (!engaged && rate + endRate > 0 &&
        (thresholdAt(nextImpulse) <= phase + tolerance ||
         thresholdAt(nextImpulse) < endPhase - tolerance)) {
      const distance = thresholdAt(nextImpulse) - phase;
      let lower = 0;
      let upper = 1;
      // Find the crossing within the quadratic phase interval before quantizing to samples.
      if (distance > tolerance) {
        for (let iteration = 0; iteration < 48; iteration++) {
          const middle = (lower + upper) / 2;
          if (integratedRate(rate, endRate, middle, fps) < distance) lower = middle;
          else upper = middle;
        }
      }
      const fraction = distance <= tolerance ? 0 : (lower + upper) / 2;
      const sample = (frame + fraction) * sampleRate / fps;
      const phaseSampleError = distance <= tolerance ? 0 :
        tolerance * sampleRate / (rate + (endRate - rate) * fraction);
      const sampleTolerance = 8 * Number.EPSILON * (1 + sample) + Math.min(1e-6, phaseSampleError);
      const step = nextImpulse % stepCount;
      events.push({
        sampleIndex: Math.floor(sample + sampleTolerance),
        frame,
        impulseIndex: nextImpulse,
        stepIndex: step,
        rateHz: rate + (endRate - rate) * fraction,
        speedScale: speedScale + (nextSpeed - speedScale) * fraction,
        accent01: step === 0 ? 1 : step === 4 ? 0.85 : 0.65,
        kind: 'ratchet_click',
      });
      nextImpulse++;
    }

    if (!engaged) phaseError = (endPhase - phase) - delta;
    phase = endPhase;
    simTimeSec += integratedRate(speedScale, nextSpeed, 1, fps);
  }

  return { states, events };
}

/** Compile an onset at phase zero and one at each subsequent weighted step boundary. */
export function buildMechanismBeatTimeline(spec: MechanismBeatSpec): {
  states: readonly MechanismClockState[];
  events: readonly MechanismImpulseEvent[];
} {
  const rate = targetRate(spec);
  if (![spec.fps, spec.sampleRate ?? 48_000, spec.realImpulsesPerSec, rate]
    .every(value => Number.isFinite(value) && value > 0) ||
    !Number.isInteger(spec.durationFrames) || spec.durationFrames < 0) {
    throw new RangeError('Clock rates must be finite and positive and duration must be a nonnegative integer');
  }
  const targetScale = rate / spec.realImpulsesPerSec;
  return buildTimeline(
    spec,
    frame => exponentialRamp(1, targetScale, spec.realSpeedEndFrame, spec.slowMoLockFrame, frame),
    (_frame, scale) => spec.realImpulsesPerSec * scale,
  );
}

const { fps, durationFrames, bpm, realClicksPerSec, shots, vacuumStartFrame, vacuumEndFrame,
  climaxLockStartFrame, climaxLockEndFrame, slowMo32Denom, slowMo64Denom } = FREEHUB_TIMELINE;
const settleStartFrame = 1188;
const closeStartFrame = 1140;
const sixteenthNoteFrame = 195;
const slowScale = 1 / slowMo64Denom;

export const FREEHUB_BEAT_SPEC: MechanismBeatSpec = Object.freeze({
  fps,
  durationFrames,
  realImpulsesPerSec: realClicksPerSec,
  targetBpm: bpm,
  targetSubdivision: 2,
  realSpeedEndFrame: shots.hook.to,
  slowMoLockFrame: shots.groove.from,
  engagedFromFrame: climaxLockStartFrame,
  engagedToFrame: climaxLockEndFrame,
  settleStartFrame,
});

function freehubSpeedAt(frame: number): number {
  if (frame <= sixteenthNoteFrame) {
    return exponentialRamp(1, 1 / slowMo32Denom, shots.slowdown.from, sixteenthNoteFrame, frame);
  }
  if (frame < shots.groove.from) {
    return exponentialRamp(1 / slowMo32Denom, slowScale, sixteenthNoteFrame, shots.groove.from, frame);
  }
  return slowScale * (1 - smoothstep(closeStartFrame, settleStartFrame, frame));
}

const catchUpStart = shots.climax.from;
const catchUpFrames = climaxLockStartFrame - catchUpStart;
const grooveRate = targetRate(FREEHUB_BEAT_SPEC);
let coastPhase = 0;
let coastPhaseError = 0;
for (let frame = 0; frame < catchUpStart; frame++) {
  const delta = integratedRate(realClicksPerSec * freehubSpeedAt(frame),
    realClicksPerSec * freehubSpeedAt(frame + 1), 1, fps) - coastPhaseError;
  const nextPhase = coastPhase + delta;
  coastPhaseError = (nextPhase - coastPhase) - delta;
  coastPhase = nextPhase;
}
// Adjust the catch-up curve to land on a tooth wall while preserving both endpoint speeds.
// The sampled smoothstep averages 1/2, and the sum of t*(1-t) is (N*N-1)/(6*N).
const naturalLockPhase = coastPhase + grooveRate * catchUpFrames / (2 * fps);
const correctionArea = (catchUpFrames * catchUpFrames - 1) / (6 * catchUpFrames);
const catchUpCorrection = (Math.round(naturalLockPhase) - naturalLockPhase) * fps / correctionArea;

const freehub = buildTimeline(FREEHUB_BEAT_SPEC, freehubSpeedAt, (frame, scale) => {
  if (frame < catchUpStart || frame > climaxLockEndFrame) return realClicksPerSec * scale;
  const t = clamp01((frame - catchUpStart) / catchUpFrames);
  return grooveRate * (1 - smoothstep(0, 1, t)) + catchUpCorrection * t * (1 - t) * (2 * (1 - t));
});

export const FREEHUB_IMPULSE_EVENTS: readonly MechanismImpulseEvent[] = Object.freeze(
  freehub.events.filter(event => event.frame < vacuumStartFrame || event.frame > vacuumEndFrame),
);
export const FREEHUB_CLICK_FRAMES: readonly number[] = Object.freeze(
  FREEHUB_IMPULSE_EVENTS.filter(event => event.kind === 'ratchet_click' && event.rateHz <= 8.5)
    .map(event => event.frame),
);

const toothAngle = TAU / FREEHUB_GEOM.ratchetTeeth;
const lockTooth = freehub.states[climaxLockStartFrame].impulseIndex;
const clickFrameSet = new Set(FREEHUB_CLICK_FRAMES);

function activeZoneAt(frame: number): FreehubKinematicsState['activeZone'] {
  if (frame < shots.slowdown.from || frame >= 1050) return 'all';
  if (frame < shots.groove.from) return 'ratchet';
  if (frame < shots.climax.from) return 'pawls';
  if (frame < shots.outro.from) return 'lock';
  return 'cassette';
}

/** Clamp to the authored shot range and sample the pose at the start of the frame. */
export function evalFreehubKinematics(frame: number): FreehubKinematicsState {
  const clock = freehub.states[frame > 0 ? Math.min(Math.floor(frame), durationFrames - 1) : 0];
  const f = clock.frame;
  const hubShellRad = clock.simTimeSec * realClicksPerSec * toothAngle;
  const relativeTeeth = clock.engaged ? lockTooth : clock.cumulativeImpulses;
  // Three equally spaced pawls share tooth phase on a 36-tooth ring.
  const lift = clock.engaged ? 0 : 0.22 * smoothstep(0, 0.90, clock.phaseInStep01) *
    (1 - smoothstep(0.90, 1, clock.phaseInStep01));
  return {
    ...clock,
    hubShellRad,
    driverBodyRad: hubShellRad - relativeTeeth * toothAngle,
    pawlLiftAnglesRad: [lift, lift, lift],
    torqueLoad01: clock.engaged ? smoothstep(climaxLockStartFrame, climaxLockStartFrame + 6, f) : 0,
    housingPeel01: smoothstep(55, 115, f) * (1 - smoothstep(closeStartFrame, 1180, f)),
    activeZone: activeZoneAt(f),
    sparkIntensity01: f === climaxLockStartFrame ? 1 : clickFrameSet.has(f) ? 0.65 : 0,
  };
}

const transportLabels = {
  real_speed: '> REAL SPEED',
  slowing: '|| SLOWING...',
  slow_mo: '|| SLOW-MO 1/64',
  torque_locked: '> TORQUE LOCKED',
} as const;

// High-contrast accents for the dark transport pill (no #FFE845).
const transportAccentHex = {
  real_speed: '#E89238',
  slowing: '#58B4E8',
  slow_mo: '#58B4E8',
  torque_locked: '#D6361F',
} as const;

export function buildFreehubHudState(frame: number): EngineeringHudFrameState {
  const clock = evalFreehubKinematics(frame);
  const rate = clock.impulsesPerSec;
  // Short readout so it never crowds the tach hub.
  const hz = `${Math.round(rate)} HZ`;
  const gaugeValueLabel = clock.engaged ? 'LOCKED' :
    clock.transportMode === 'slow_mo' ? `${hz} / ${Math.round(rate * 60 / FREEHUB_BEAT_SPEC.targetSubdivision)} BPM` : hz;
  const vacuum = clock.frame >= vacuumStartFrame && clock.frame <= vacuumEndFrame;
  const activeStep = clock.engaged || vacuum ? -1 : clock.stepIndex;
  return {
    transportLabel: transportLabels[clock.transportMode],
    transportAccentHex: transportAccentHex[clock.transportMode],
    titleLines: ['[ BICYCLE FREEHUB ]', '[ 36-TOOTH RATCHET ]'],
    subtitleBar: 'PAWL SEQUENCER',
    gaugeValue: rate,
    gaugeMax: realClicksPerSec,
    gaugeValueLabel,
    gaugeUnitLabel: 'CLICKS / SEC',
    stepCount,
    activeStep,
    litSteps: Array.from({ length: stepCount }, (_, step) => step === activeStep),
    stepPulse01: activeStep < 0 ? 0 : 1 - clock.phaseInStep01,
    locked: clock.engaged,
  };
}
