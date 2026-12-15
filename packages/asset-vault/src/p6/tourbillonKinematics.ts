/**
 * Calibre I (Swiss Lever Tourbillon Escapement) deterministic 5-subsystem kinematics and exact
 * sample-aligned 3-phase Swiss Lever impulse emitter (`unlock`, `impulse`, `drop_lock`, `master_lock`).
 * Browser-clean: detMath only (no Math.sin/cos).
 */
import { PI, TAU, clamp01, cos, exp, sin, smoothstep } from '@sakugra/contracts';
import {
  TOURBILLON_GEOM,
  TOURBILLON_TIMELINE,
  type TourbillonContactPoint,
  type TourbillonKinematicsState,
  type TourbillonPhase,
  type TourbillonPhaseEvent,
  type TourbillonTransportMode,
} from './tourbillonTypes.ts';

const T = TOURBILLON_TIMELINE;
const G = TOURBILLON_GEOM;
const DECAY_END = exp(-5);

/** Smooth exponential deceleration curve (matches mechanismBeatClock.ts). */
function expRamp(from: number, to: number, start: number, end: number, frame: number): number {
  if (frame <= start) return from;
  if (frame >= end) return to;
  const u = smoothstep(start, end, frame);
  return to + (from - to) * (exp(-5 * u) - DECAY_END) / (1 - DECAY_END);
}

/** Mechanical time-scale curve across the 1,440-frame (24.0 s, 150 BPM) four-act timeline. */
export function tourbillonSpeedScaleAt(frame: number): number {
  if (frame < T.shots.macroLoupe.from) return 1;
  if (frame < 540) return expRamp(1, T.slowMoMinScale, T.shots.macroLoupe.from, 540, frame);
  if (frame < T.riserStartFrame) return T.slowMoMinScale;
  if (frame < T.vacuumStartFrame) {
    const u = smoothstep(T.riserStartFrame, T.vacuumStartFrame - 1, frame);
    return T.slowMoMinScale + (0.45 - T.slowMoMinScale) * u * u;
  }
  if (frame <= T.vacuumEndFrame) return 0;
  if (frame < T.climaxFrame + 24) return expRamp(0.45, 1, T.climaxFrame, T.climaxFrame + 24, frame);
  if (frame < 1380) return 1;
  return expRamp(1, 0.30, 1380, T.durationFrames - 1, frame);
}

/**
 * 3-phase Swiss Lever offsets inside one half-oscillation [0..1):
 * 0.000 = unlock (impulse pin hits fork horn, ruby unlocks)
 * 0.0833 (1/12) = impulse (escape club-tooth kicks angled ruby plane)
 * 0.1667 (2/12) = drop_lock (tooth drops free and locks onto opposite ruby)
 * At 1x speed (12 frames/beat): 0, 1, 2 frames -> crisp luxury triple tick.
 * At 1/12x slow-mo (144 frames/beat): 0, 12, 24 frames -> exact musical 1/3-beat triplets!
 */
const PHASE_OFFSETS: readonly { readonly phase: Exclude<TourbillonPhase, 'free_arc'>; readonly offset: number; readonly accent: number }[] = [
  { phase: 'unlock', offset: 0, accent: 0.72 },
  { phase: 'impulse', offset: 1 / 12, accent: 1.0 },
  { phase: 'drop_lock', offset: 2 / 12, accent: 0.82 },
];

const MAX_BALANCE_DEG = 280;
const MAX_BALANCE_RAD = (MAX_BALANCE_DEG * PI) / 180;
const FORK_THROW_RAD = (11.5 * PI) / 180;
const ESCAPE_STEP_RAD = TAU / (G.escapeTeeth * 2); // 12 deg per beat (30 beats/rev)

function buildTourbillonTimeline(): {
  readonly states: readonly TourbillonKinematicsState[];
  readonly events: readonly TourbillonPhaseEvent[];
} {
  const states: TourbillonKinematicsState[] = [];
  const events: TourbillonPhaseEvent[] = [];

  let simTime = 0;
  let beatAccum = 0;
  let nextBeat = 0;
  let nextSub = 0;
  const spf = T.sampleRate / T.fps;

  for (let frame = 0; frame < T.durationFrames; frame++) {
    const speed = tourbillonSpeedScaleAt(frame);
    const nextSpeed = frame + 1 < T.durationFrames ? tourbillonSpeedScaleAt(frame + 1) : speed;
    const vacuum = frame >= T.vacuumStartFrame && frame <= T.vacuumEndFrame;
    const rate = vacuum ? 0 : T.baseRateHz * speed;
    const endRate = vacuum || frame === T.vacuumStartFrame - 1 ? 0 : T.baseRateHz * nextSpeed;

    const startBeat = beatAccum;
    const deltaBeat = vacuum ? 0 : ((rate + endRate) * 0.5) / T.fps;
    const endBeat = startBeat + deltaBeat;

    if (frame === T.climaxFrame) {
      events.push({
        sampleIndex: Math.round(frame * spf),
        frame,
        beatIndex: Math.floor(startBeat),
        phase: 'master_lock',
        rateHz: rate,
        speedScale: speed,
        accent01: 1,
        activePallet: Math.floor(startBeat) % 2 === 0 ? 'entry' : 'exit',
      });
    }

    // Emit sample-accurate unlock / impulse / drop_lock crossings inside [startBeat, endBeat).
    const tol = 1e-9;
    while (!vacuum && deltaBeat > 0) {
      const sub = PHASE_OFFSETS[nextSub];
      const threshold = nextBeat + sub.offset;
      if (threshold >= endBeat - tol) break;
      if (threshold >= startBeat - tol) {
        const frac = clamp01((threshold - startBeat) / deltaBeat);
        const sampleIndex = Math.min(T.durationFrames * spf - 1, Math.max(0, Math.round((frame + frac) * spf)));
        const isClimaxCoincident = frame === T.climaxFrame && frac < 0.05;
        if (!isClimaxCoincident) {
          events.push({
            sampleIndex,
            frame,
            beatIndex: nextBeat,
            phase: sub.phase,
            rateHz: rate + (endRate - rate) * frac,
            speedScale: speed + (nextSpeed - speed) * frac,
            accent01: sub.accent,
            activePallet: nextBeat % 2 === 0 ? 'entry' : 'exit',
          });
        }
      }
      nextSub++;
      if (nextSub >= PHASE_OFFSETS.length) {
        nextSub = 0;
        nextBeat++;
      }
    }

    const beatIndex = Math.floor(startBeat + 1e-9);
    const beatPhase01 = clamp01(startBeat - beatIndex);
    const activePallet: 'entry' | 'exit' = beatIndex % 2 === 0 ? 'entry' : 'exit';
    const sign = activePallet === 'entry' ? 1 : -1;

    let escapementPhase: TourbillonPhase = 'free_arc';
    if (beatPhase01 < 1 / 12) escapementPhase = 'unlock';
    else if (beatPhase01 < 2 / 12) escapementPhase = 'impulse';
    else if (beatPhase01 < 3 / 12) escapementPhase = 'drop_lock';

    // Balance wheel oscillates sinusoidally: zero crossing at unlock/impulse center (phase = 0.0833),
    // reaching top dead center (+-280 deg) at phase = 0.5833 (and held poised at TDC during vacuum!).
    const oscAngle = PI * (startBeat - 1 / 12);
    const vacuumFreezeBlend = vacuum ? 1 : 0;
    const balanceRad = vacuumFreezeBlend
      ? MAX_BALANCE_RAD
      : sin(oscAngle) * MAX_BALANCE_RAD;
    const hairspringBreath = vacuumFreezeBlend ? 1 : sin(oscAngle);

    // Pallet fork snaps cleanly between -FORK_THROW_RAD and +FORK_THROW_RAD during the impulse arc,
    // holding crisply against the banking pins during free_arc.
    const forkSwing = smoothstep(0.02, 0.17, beatPhase01);
    const palletForkRad = sign * (-FORK_THROW_RAD + 2 * FORK_THROW_RAD * forkSwing);

    // Club-tooth escape wheel advances cleanly by 12 deg during impulse, with slight crisp recoil on drop_lock.
    const toothStep = smoothstep(0.06, 0.18, beatPhase01);
    const recoil = beatPhase01 > 0.16 && beatPhase01 < 0.26
      ? -0.04 * sin(((beatPhase01 - 0.16) / 0.10) * PI)
      : 0;
    const escapeWheelRad = (beatIndex + toothStep + recoil) * ESCAPE_STEP_RAD;

    // 60-second tourbillon cage revolves continuously at 1 rev / 60 sim-sec (boosted slightly visually
    // to 1 rev / 18 sim-sec so the carriage orbits visibly across the 24 s film while remaining locked to the train).
    const cageRad = (simTime / 18) * TAU;
    const fourthWheelRad = -cageRad * (G.escapeTeeth / G.fourthWheelTeeth) * 3.2;
    const thirdWheelRad = -fourthWheelRad * (G.fourthWheelTeeth / G.thirdWheelTeeth);
    const centerWheelRad = -thirdWheelRad * (G.thirdWheelTeeth / G.centerWheelTeeth);
    const barrelRad = -centerWheelRad * (G.centerWheelTeeth / G.barrelTeeth);

    // Staging envelopes across the 4 acts.
    const bridgePeel01 =
      frame < 24 ? 0
        : frame < 156 ? smoothstep(24, 156, frame)
          : frame < T.colophonStartFrame ? 1
            : 1 - 0.35 * smoothstep(T.colophonStartFrame, T.durationFrames - 1, frame);

    const explode01 =
      frame < T.shots.explodedTrain.from ? 0
        : frame < 264 ? smoothstep(T.shots.explodedTrain.from, 264, frame)
          : frame < 444 ? 1
            : frame < 504 ? 1 - smoothstep(444, 504, frame)
              : 0;

    const loupeOpacity01 =
      frame < 528 ? 0
        : frame < 564 ? smoothstep(528, 564, frame)
          : frame < 840 ? 1
            : frame < 872 ? 1 - smoothstep(840, 872, frame)
              : 0;

    const mainspringWind01 =
      frame < T.riserStartFrame ? 0.35 + 0.15 * smoothstep(0, T.shots.explodedTrain.to, frame)
        : frame < T.climaxFrame ? 0.50 + 0.50 * smoothstep(T.riserStartFrame, T.vacuumStartFrame, frame)
          : 1.0 - 0.45 * smoothstep(T.climaxFrame, T.durationFrames - 1, frame);

    // Ruby contact flare strictly tied to actual mechanical impulse/drop or the frame-1008 master lock.
    const impulseDecay = escapementPhase === 'impulse'
      ? 1 - smoothstep(1 / 12, 2 / 12, beatPhase01) * 0.25
      : escapementPhase === 'unlock'
        ? 0.55
        : escapementPhase === 'drop_lock'
          ? 0.45 * (1 - (beatPhase01 - 2 / 12) * 12)
          : 0;
    const climaxFlare = frame >= T.climaxFrame && frame < T.climaxFrame + 24
      ? exp(-(frame - T.climaxFrame) / 7)
      : 0;
    const rubyFlash01 = vacuum ? 0.08 : clamp01(Math.max(impulseDecay * (loupeOpacity01 > 0.2 ? 1.0 : 0.72), climaxFlare));
    const impulseFlash01 = climaxFlare;

    let transportMode: TourbillonTransportMode = 'real_speed';
    let activeZone: TourbillonKinematicsState['activeZone'] = 'all';
    if (frame >= T.shots.explodedTrain.from && frame <= T.shots.explodedTrain.to) {
      transportMode = 'exploded';
      activeZone = frame < 430 ? 'barrel' : 'train';
    } else if (frame >= T.shots.macroLoupe.from && frame <= T.shots.macroLoupe.to) {
      transportMode = 'slow_mo_loupe';
      activeZone = 'escapement';
    } else if (frame >= T.riserStartFrame && frame < T.vacuumStartFrame) {
      transportMode = 'tension_wind';
      activeZone = 'barrel';
    } else if (vacuum) {
      transportMode = 'vacuum_freeze';
      activeZone = 'balance';
    } else if (frame >= T.climaxFrame && frame < T.colophonStartFrame) {
      transportMode = 'climax_lock';
      activeZone = 'all';
    } else if (frame >= T.colophonStartFrame) {
      transportMode = 'settle';
      activeZone = 'all';
    }

    const torqueFlow01 = clamp01(explode01 * 0.9 + (transportMode === 'tension_wind' ? 0.85 : 0) + climaxFlare);

    states.push({
      frame,
      timeSec: frame / T.fps,
      simTimeSec: simTime,
      speedScale: speed,
      vphEffective: Math.round(T.baseVph * speed),
      rateHz: rate,
      beatIndex,
      beatPhase01,
      escapementPhase,
      activePallet,
      transportMode,
      barrelRad,
      mainspringWind01,
      centerWheelRad,
      thirdWheelRad,
      fourthWheelRad,
      cageRad,
      escapeWheelRad,
      palletForkRad,
      balanceRad,
      balanceAmplitudeDeg: MAX_BALANCE_DEG,
      hairspringBreath,
      bridgePeel01,
      explode01,
      loupeOpacity01,
      rubyFlash01,
      impulseFlash01,
      vacuumActive: vacuum,
      torqueFlow01,
      activeZone,
    });

    if (!vacuum) {
      simTime += ((speed + nextSpeed) * 0.5) / T.fps;
      beatAccum = endBeat;
    }
  }

  return { states, events };
}

const TIMELINE_DATA = buildTourbillonTimeline();

export const TOURBILLON_STATES: readonly TourbillonKinematicsState[] = TIMELINE_DATA.states;
export const TOURBILLON_PHASE_EVENTS: readonly TourbillonPhaseEvent[] = TIMELINE_DATA.events;

/** Evaluate the exact deterministic kinematics state at `frame` (clamped to [0, durationFrames - 1]). */
export function evalTourbillonKinematics(frame: number): TourbillonKinematicsState {
  const idx = Math.max(0, Math.min(T.durationFrames - 1, Math.round(frame)));
  return TOURBILLON_STATES[idx];
}

/**
 * Exact 3D world position of the active ruby pallet stone, pallet pivot, and escape wheel center
 * inside the orbiting tourbillon carriage at `state`. Shared by sparks and the Act III optical loupe.
 */
export function tourbillonEscapementContactPoint(state: TourbillonKinematicsState): TourbillonContactPoint {
  const [cx, cy] = G.cageCenter;
  const c = cos(state.cageRad);
  const s = sin(state.cageRad);
  const zCage = G.strataZ.tourbillonCage + G.explodeDeltaZ.tourbillonCage * state.explode01;
  const toWorld = (lx: number, ly: number, lz: number): [number, number, number] => [
    cx + lx * c - ly * s,
    cy + lx * s + ly * c,
    zCage + lz,
  ];
  const [px, py] = G.palletPivotLocal;
  const [ex, ey] = G.escapeLocalOffset;
  const armSign = state.activePallet === 'entry' ? 1 : -1;
  const rubyAngle = state.palletForkRad + armSign * 0.52;
  const rubyLocalX = px + 0.14 * cos(rubyAngle) + 0.04;
  const rubyLocalY = py + 0.14 * sin(rubyAngle) + 0.04;
  return {
    world: toWorld(rubyLocalX, rubyLocalY, 0.045),
    palletPivotWorld: toWorld(px, py, 0.04),
    escapeCenterWorld: toWorld(ex, ey, 0.03),
  };
}
