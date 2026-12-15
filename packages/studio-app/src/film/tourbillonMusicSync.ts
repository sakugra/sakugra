/**
 * Music-locked visual kinematics & silky cinema camera choreography for Calibre I (150 BPM v4 soundtrack).
 *
 * Design laws:
 *   1. ZERO CAMERA JITTER: heavy-rail quintic (`smootherstep`) macro glides only. Zero per-kick camera shake,
 *      zero per-snare tilt jerk, zero Bar 9 tremor, zero 5 Hz focus teleportation between rubies.
 *   2. 100% VISUAL-TO-MUSIC LOCK: every physical watch subsystem directly performs a voice of the locked v4 score:
 *        - Coiled Mainspring & Brass Going Train -> ratchet crisply forward on every `0, 3, 6, 10` kick + bass step.
 *        - Escape Wheel & Crimson Ruby Pallet Fork -> snap & spark on every `4, 12` snare (and Act III step-8 snare).
 *        - Breathing Royal-Blue Hairspring & Golden Balance Wheel -> expand & sweep with the long 6..16-step singing
 *          supersaw chords and breathe inward on the `-6.5 dB` sidechain kick pump.
 *        - Frames 952..959 (exact 8-frame vacuum) -> 100% frozen stillness before explosive release on Bar 10 Frame 960.
 *   3. Audio safety: leaves `TOURBILLON_PHASE_EVENTS` & `master_48k24.wav` 100% untouched and bit-exact.
 */
import { PI, TAU, clamp01, exp, sin, smoothstep, type Vec3 } from '@sakugra/contracts';
import { p6 } from '@sakugra/asset-vault';

const T = p6.TOURBILLON_TIMELINE;
const G = p6.TOURBILLON_GEOM;
const TOTAL_FRAMES = T.durationFrames; // 1,440

/** Exact v4 150 BPM kick steps per bar (96 frames/bar, 6 frames/16th step). */
const V4_BAR_KICKS: readonly (readonly number[])[] = [
  [0, 6, 10],                      // Bar 0: intro_a
  [0, 3, 6, 10, 14],               // Bar 1: intro_b
  [0, 3, 6, 10],                   // Bar 2: spine_a
  [0, 3, 6, 10, 14],               // Bar 3: spine_a1
  [0, 3, 6, 10, 13, 14],           // Bar 4: spine_a2
  [0, 6, 10],                      // Bar 5: half_b (Act III slow-mo)
  [0, 6, 10, 14],                  // Bar 6: half_b1 (Act III slow-mo)
  [0, 6, 10, 14],                  // Bar 7: half_b1 (Act III slow-mo)
  [0, 3, 6, 8, 10, 12, 14],        // Bar 8: build_a
  [0, 3, 6, 8, 10, 11, 12, 13],    // Bar 9: tension roll -> 8-frame vacuum (952..959)
  [0, 3, 6, 10],                   // Bar 10: DROP 1 spine_a
  [0, 3, 6, 10, 14],               // Bar 11: DROP 2 spine_a1
  [0, 3, 6, 10, 13, 14],           // Bar 12: DROP 3 PEAK spine_a2
  [0, 3, 6, 8, 10, 14, 15],        // Bar 13: DROP 4 LIFT spine_a3
  [0],                             // Bar 14: colophon settle
];

/** Exact v4 150 BPM backbeat / snare steps per bar. */
const V4_BAR_SNARES: readonly (readonly number[])[] = [
  [4, 12], [4, 12], [4, 12], [4, 12], [4, 12],
  [8], [8], [8],
  [4, 12], [0, 3, 6, 8, 10, 11, 12, 13],
  [4, 12], [4, 12], [4, 12], [4, 12],
  [0],
];

const V4_BAR_ENERGY: readonly number[] = [
  0.55, 0.72, 0.90, 0.96, 0.92,
  0.66, 0.72, 0.78, 0.96, 1.05,
  1.20, 1.18, 1.24, 1.16, 0.36,
];

export interface TourbillonMusicPulse {
  readonly kick01: number;
  readonly snare01: number;
  readonly barDrop01: number;
  readonly synthSwell01: number;
  readonly energy01: number;
}

export interface TourbillonStemDrive {
  readonly drums01: number;
  readonly bass01: number;
  readonly music01: number;
}

export interface TourbillonCameraPose {
  readonly yaw: number;
  readonly pitch: number;
  readonly zoom: number;
  readonly focus: Vec3;
  readonly pulse: TourbillonMusicPulse;
}

interface HitEvent {
  readonly frame: number;
  readonly bar: number;
  readonly weight: number;
}

const KICK_HITS: readonly HitEvent[] = V4_BAR_KICKS.flatMap((steps, bar) =>
  steps.map((s, idx) => ({
    frame: bar * 96 + s * 6,
    bar,
    weight: idx === 0 ? 1.15 : bar >= 5 && bar <= 7 ? 0.55 : bar >= 10 && bar <= 13 ? 1.15 : 0.92,
  })),
);

const SNARE_HITS: readonly HitEvent[] = V4_BAR_SNARES.flatMap((steps, bar) =>
  steps.map((s) => ({
    frame: bar * 96 + s * 6,
    bar,
    weight: bar >= 5 && bar <= 7 ? 1.25 : bar >= 10 && bar <= 13 ? 1.15 : 0.95,
  })),
);

/** Quintic C2-continuous S-curve: zero velocity AND zero acceleration kink at start & end (silky heavy-rail cinema glide). */
export function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

const easeOutCubic = (t: number): number => {
  const x = 1 - clamp01(t);
  return 1 - x * x * x;
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

function elapsedFramesSince(frame: number, hits: readonly HitEvent[]): number {
  let best = 999;
  for (let i = hits.length - 1; i >= 0; i--) {
    if (hits[i].frame <= frame) {
      best = frame - hits[i].frame;
      break;
    }
  }
  return best;
}

/** Smooth musical pulse derived strictly from the locked v4 150 BPM score grid. */
export function evalTourbillonMusicPulse(frame: number): TourbillonMusicPulse {
  const f = Math.max(0, Math.min(TOTAL_FRAMES - 1, Math.round(frame)));
  if (f >= T.vacuumStartFrame && f <= T.vacuumEndFrame) {
    return { kick01: 0, snare01: 0, barDrop01: 0, synthSwell01: 0, energy01: 0 };
  }
  const bar = Math.min(14, Math.floor(f / 96));
  const dtKick = elapsedFramesSince(f, KICK_HITS);
  const dtSnare = elapsedFramesSince(f, SNARE_HITS);
  const dtBar = f - bar * 96;
  const kick01 = exp(-dtKick / 4.2);
  const snare01 = exp(-dtSnare / 5.0);
  const barDrop01 = exp(-dtBar / 9.0);
  // Long singing synth chord envelope: blooms smoothly across the bar and ducks gently on each kick (-6.5 dB pump!).
  const barCurve = bar === 14
    ? 1 - smoothstep(0, 82, dtBar)
    : 0.55 + 0.45 * sin((dtBar / 96) * PI);
  const synthSwell01 = clamp01(barCurve * (1 - 0.42 * kick01) * (V4_BAR_ENERGY[bar] / 1.15));
  return {
    kick01,
    snare01,
    barDrop01,
    synthSwell01,
    energy01: V4_BAR_ENERGY[bar],
  };
}

/**
 * Smooth, weighted mechanical ratchet step integrator:
 * Every hit advances the cumulative angle cleanly over `stepDur` frames with a subtle spring-damped settle
 * (zero jitter, 100% locked to the exact frame of every v4 kick / snare!).
 */
function buildRatchetTimeline(hits: readonly HitEvent[], stepDur: number, frozenStart: number, frozenEnd: number): Float64Array {
  const out = new Float64Array(TOTAL_FRAMES);
  let lastVal = 0;
  for (let f = 0; f < TOTAL_FRAMES; f++) {
    if (f >= frozenStart && f <= frozenEnd) {
      out[f] = lastVal;
      continue;
    }
    let acc = 0;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      if (h.frame > f) break;
      if (h.frame >= frozenStart && h.frame <= frozenEnd) continue;
      const dt = f - h.frame;
      if (dt >= stepDur) {
        acc += h.weight;
      } else {
        const u = dt / stepDur;
        // Crisp weighted ratchet with tiny 3% mechanical overshoot settle.
        const curve = easeOutCubic(u) + 0.03 * sin(u * PI) * (1 - u);
        acc += h.weight * curve;
      }
    }
    out[f] = acc;
    lastVal = acc;
  }
  return out;
}

const MAX_BALANCE_RAD = (275 * PI) / 180;
const FORK_THROW_RAD = (11.5 * PI) / 180;
const ESCAPE_TOOTH_RAD = TAU / G.escapeTeeth; // 24 deg per full tooth

function buildMusicLockedStates(): readonly p6.TourbillonKinematicsState[] {
  const kickRatchet = buildRatchetTimeline(KICK_HITS, 9, T.vacuumStartFrame, T.vacuumEndFrame);
  const snareRatchet = buildRatchetTimeline(SNARE_HITS, 7, T.vacuumStartFrame, T.vacuumEndFrame);
  const states: p6.TourbillonKinematicsState[] = [];

  // Smooth continuous phase accumulators for the sweeping balance wheel & orbiting tourbillon cage.
  let balPhase = 0;
  let cageAccum = 0;
  let frozenBalRad = MAX_BALANCE_RAD;
  let frozenBreath = -0.85;

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const base = p6.evalTourbillonKinematics(f);
    const bar = Math.min(14, Math.floor(f / 96));
    const barF = f - bar * 96;
    const vacuum = f >= T.vacuumStartFrame && f <= T.vacuumEndFrame;
    const pulse = evalTourbillonMusicPulse(f);

    // 1) Coiled Mainspring Barrel & 3-Wheel Going Train -> STEP VISIBLY ON EVERY `0, 3, 6, 10` KICK!
    // Barrel advances ~13 deg per kick; Third Wheel steps a crisp ~28 deg (~5 teeth!) per kick!
    const kSteps = kickRatchet[f];
    const barrelRad = kSteps * 0.22;
    const centerWheelRad = -barrelRad * 1.45;
    const thirdWheelRad = -centerWheelRad * 1.38;
    const fourthWheelRad = -thirdWheelRad * 1.24;

    // 2) Tourbillon Carriage -> smooth hypnotic continuous orbit boosted subtly by kick energy, frozen in vacuum!
    if (!vacuum) {
      const cageSpeed =
        bar >= 5 && bar <= 7 ? 0.0028 // Act III dreamy slow-mo
          : bar === 14 ? 0.0055 * (1 - smoothstep(0, 95, barF) * 0.72)
            : (0.0095 + 0.0085 * pulse.kick01) * pulse.energy01;
      cageAccum += cageSpeed;
    }
    const cageRad = cageAccum;

    // 3) Escape Wheel, Ruby Pallet Fork & 3-Step Phase Indicator -> LOCKED 1:1 TO SNARES & HALF-TIME ACT III!
    let escapeWheelRad = (kickRatchet[f] * 0.5 + snareRatchet[f] * 0.75) * (ESCAPE_TOOTH_RAD * 0.5);
    let palletForkRad = 0;
    let escapementPhase: p6.TourbillonPhase = 'free_arc';
    let activePallet: 'entry' | 'exit' = Math.floor(snareRatchet[f]) % 2 === 0 ? 'entry' : 'exit';
    let rubyFlash01 = 0;

    if (vacuum) {
      // Exact 8-frame vacuum freeze: hold dead still right before the drop!
      escapementPhase = 'free_arc';
      palletForkRad = FORK_THROW_RAD;
      rubyFlash01 = 0.06;
    } else if (bar >= 5 && bar <= 7) {
      // ACT III (Bars 5..7 — 1/12x Slow-Mo Half-Time):
      // Each 96-frame bar choreographs ONE crystal-clear 3-step Swiss Lever cycle locked to the half-time beat!
      //   0..35  (downbeat kick)      -> 1. RUBY UNLOCKS
      //   36..59 (Step 8 snare @ 48!) -> 2. GENTLE KICK (escape tooth kicks crimson ruby!)
      //   60..75 (Step 10 kick @ 60!) -> 3. CRISP LOCK
      //   76..95                      -> FREE SWING
      const barIdx = bar - 5;
      activePallet = barIdx % 2 === 0 ? 'entry' : 'exit';
      const sign = activePallet === 'entry' ? 1 : -1;
      const baseTooth = (kickRatchet[479] * 0.5 + snareRatchet[479] * 0.75) * 0.5 + barIdx;
      if (barF < 36) {
        escapementPhase = 'unlock';
        const u = smootherstep(4, 34, barF);
        palletForkRad = sign * (-FORK_THROW_RAD + 0.25 * FORK_THROW_RAD * u);
        escapeWheelRad = baseTooth * ESCAPE_TOOTH_RAD;
        rubyFlash01 = 0.35 + 0.25 * u;
      } else if (barF < 60) {
        escapementPhase = 'impulse';
        const u = smootherstep(36, 58, barF);
        palletForkRad = sign * (-0.75 * FORK_THROW_RAD + 1.75 * FORK_THROW_RAD * u);
        escapeWheelRad = (baseTooth + u) * ESCAPE_TOOTH_RAD;
        // Peak cherry ruby flash RIGHT ON Step 8 half-time snare (barF = 48)!
        rubyFlash01 = clamp01(0.65 + 0.35 * exp(-Math.abs(barF - 48) / 5.5));
      } else if (barF < 76) {
        escapementPhase = 'drop_lock';
        const u = clamp01((barF - 60) / 16);
        const recoil = -0.05 * sin(u * PI);
        palletForkRad = sign * FORK_THROW_RAD;
        escapeWheelRad = (baseTooth + 1 + recoil) * ESCAPE_TOOTH_RAD;
        rubyFlash01 = 0.55 * (1 - u);
      } else {
        escapementPhase = 'free_arc';
        palletForkRad = sign * FORK_THROW_RAD;
        escapeWheelRad = (baseTooth + 1) * ESCAPE_TOOTH_RAD;
        rubyFlash01 = 0.12 * pulse.kick01;
      }
    } else {
      // Full-time musical groove (Bars 0..4, 8..14):
      // Pallet fork flips smoothly on every backbeat snare (`4, 12`), lighting up UNL -> KICK -> LOCK with the groove!
      const sCount = snareRatchet[f];
      const sFloor = Math.floor(sCount);
      const sFrac = sCount - sFloor;
      const dir = sFloor % 2 === 0 ? 1 : -1;
      palletForkRad = dir * (-FORK_THROW_RAD + 2 * FORK_THROW_RAD * smootherstep(0, 1, sFrac));

      if (pulse.snare01 > 0.42 || (f >= T.climaxFrame && f < T.climaxFrame + 10)) {
        escapementPhase = 'impulse';
      } else if (pulse.kick01 > 0.48) {
        escapementPhase = 'unlock';
      } else if (pulse.snare01 > 0.16) {
        escapementPhase = 'drop_lock';
      } else {
        escapementPhase = 'free_arc';
      }
      const climaxFlash = f >= T.climaxFrame && f < T.climaxFrame + 22 ? exp(-(f - T.climaxFrame) / 6.5) : 0;
      rubyFlash01 = clamp01(Math.max(pulse.snare01 * 0.88, pulse.kick01 * 0.52, climaxFlash));
    }

    // 4) Golden Balance Wheel & Breathing Royal-Blue Hairspring -> SINGING SYNTH CHORDS + SIDECHAIN PUMP!
    let balanceRad = 0;
    let hairspringBreath = 0;
    if (bar === 9 && f < T.vacuumStartFrame) {
      // Bar 9 Rising Siren -> coils monotonically tight up to top dead center (+275 deg) right into Frame 952!
      const coil01 = smootherstep(864, T.vacuumStartFrame - 1, f);
      balanceRad = lerp(sin(balPhase) * MAX_BALANCE_RAD * 0.6, MAX_BALANCE_RAD, coil01);
      hairspringBreath = lerp(0.15, -0.92, coil01); // spirals coil tightly inward!
      frozenBalRad = balanceRad;
      frozenBreath = hairspringBreath;
    } else if (vacuum) {
      // Exact 8-frame vacuum freeze -> dead still at maximum wound tension!
      balanceRad = frozenBalRad;
      hairspringBreath = frozenBreath;
    } else {
      // Smooth musical oscillation: 1 half-swing per beat (24 frames) in full-time, dreamy 1 half-swing per bar in Act III!
      if (f === T.climaxFrame) balPhase = PI * 0.5; // launch cleanly right from TDC on Bar 10 Beat 1 drop!
      const dPhase =
        bar >= 5 && bar <= 7 ? PI / 96 // ultra-smooth slow-motion swing synced to 1/2 bar
          : bar === 14 ? (PI / 24) * (1 - smoothstep(0, 95, barF) * 0.75)
            : PI / 24; // exact 150 BPM quarter-note balance swing!
      balPhase += dPhase;
      const amp = bar === 14 ? 1 - smoothstep(0, 95, barF) * 0.55 : (0.72 + 0.28 * Math.min(1.15, pulse.energy01));
      balanceRad = sin(balPhase) * MAX_BALANCE_RAD * amp;
      // Hairspring breathes WIDE with the long singing supersaw chords and pumps INWARD on kicks (`-6.5 dB` sidechain)!
      const chordExpand = 0.65 * pulse.synthSwell01 - 0.58 * pulse.kick01;
      hairspringBreath = Math.max(-1, Math.min(1, sin(balPhase) * 0.58 + chordExpand * 0.65));
    }

    // 5) Mainspring Wind level visibly coils tight on Bar 9 and unwinds dynamically on kicks.
    const mainspringWind01 =
      bar < 8 ? clamp01(0.42 + 0.14 * pulse.synthSwell01 + 0.08 * pulse.kick01)
        : bar === 8 ? clamp01(0.50 + 0.18 * smoothstep(768, 863, f))
          : f < T.vacuumStartFrame ? clamp01(0.68 + 0.32 * smootherstep(864, T.vacuumStartFrame - 1, f))
            : vacuum ? 1.0
              : clamp01(0.95 - 0.45 * smoothstep(T.climaxFrame, TOTAL_FRAMES - 1, f) + 0.08 * pulse.kick01);

    // 6) Smooth Act III loupe opacity cleanly covering Bars 5..7 (`f488..768`) without overlapping Bar 8 pull-out!
    const loupeOpacity01 =
      f < 496 ? 0
        : f < 536 ? smootherstep(496, 536, f)
          : f < 744 ? 1
            : f < 774 ? 1 - smootherstep(744, 774, f)
              : 0;

    states.push({
      ...base,
      escapementPhase,
      activePallet,
      barrelRad,
      mainspringWind01,
      centerWheelRad,
      thirdWheelRad,
      fourthWheelRad,
      cageRad,
      escapeWheelRad,
      palletForkRad,
      balanceRad,
      hairspringBreath,
      loupeOpacity01,
      rubyFlash01,
      vacuumActive: vacuum,
    });
  }
  return states;
}

let cachedMusicStates: readonly p6.TourbillonKinematicsState[] | undefined;

/** Deterministic music-locked 16-part horological kinematics state for any frame `0..1439`. */
export function evalMusicLockedTourbillonState(frame: number): p6.TourbillonKinematicsState {
  const table = cachedMusicStates ??= buildMusicLockedStates();
  return table[Math.max(0, Math.min(table.length - 1, Math.round(frame)))];
}

/**
 * Silky, zero-jitter heavy-rail cinema camera choreography for Calibre I (150 BPM):
 * Only 5 deliberate, C2-smooth quintic glides across 24 seconds. Zero camera shake, zero tilt jerk,
 * zero Bar 9 tremor, zero 5 Hz focus teleporting — every close-up holds rock-steady so you can
 * actually watch the gears, hairspring, and crimson rubies perform the music in crystal clarity!
 */
export function evalTourbillonCamera(frame: number): TourbillonCameraPose {
  const f = Math.max(0, Math.min(TOTAL_FRAMES - 1, Math.round(frame)));
  const pulse = evalTourbillonMusicPulse(f);

  const ORIGIN: Vec3 = [0, 0, 0];
  // Rock-solid fixed macro targets (NEVER jumping between rubies!).
  const BARREL_AND_TRAIN: Vec3 = [-0.08, 0.24, -0.04]; // frames both coiled mainspring barrel AND meshing brass gears!
  const ESCAPE_LOUPE_STAGE: Vec3 = [0.02, -0.14, 0.08]; // rock-steady macro view of escape wheel + balance above lower-right loupe
  const CAGE_HEART: Vec3 = [0.0, G.cageCenter[1] + 0.01, 0.14]; // dead-center on breathing royal-blue hairspring & balance wheel

  let yaw = 0;
  let pitch = 0.07;
  let zoom = 1.0;
  let focus: Vec3 = ORIGIN;

  if (f < 192) {
    // Act I (Bars 0..1, 0.0..3.2 s): Stately smooth reveal as bridge peels away (`f120` clean wide audit!).
    const u = smootherstep(0, 191, f);
    yaw = lerp(-0.10, 0.06, u);
    pitch = lerp(0.05, 0.11, u);
    zoom = lerp(0.98, 1.14, u);
    focus = ORIGIN;
  } else if (f < 276) {
    // Bar 2 (3.2..4.6 s): Smooth 3/4 oblique Exploded 5-Stratum overview (callouts 01..04 domino in cleanly!).
    const u = smootherstep(192, 236, f);
    const drift = smootherstep(236, 276, f);
    yaw = lerp(0.06, 0.36, u) + drift * 0.04;
    pitch = lerp(0.11, 0.30, u);
    zoom = lerp(1.14, 1.04, u);
    focus = ORIGIN;
  } else if (f < 376) {
    // Bar 3 (4.6..6.3 s): MACRO CLOSE-UP 1 -> silky 42-frame glide into Coiled Mainspring & Meshing Brass Gears!
    // Holds rock-steady so you watch the giant gears visibly ratchet forward on every `0, 3, 6, 10, 14` kick!
    const u = smootherstep(276, 318, f);
    const drift = smootherstep(318, 376, f);
    yaw = lerp(0.40, 0.20, u) - drift * 0.05;
    pitch = lerp(0.30, 0.20, u);
    zoom = lerp(1.04, 2.02, u) + drift * 0.06;
    focus = lerp3(ORIGIN, BARREL_AND_TRAIN, u);
  } else if (f < 480) {
    // Bar 4 (6.3..8.0 s): Silky pull-out back to clean full calibre (`f420` clean wide audit!) as strata re-seat.
    const u = smootherstep(376, 420, f);
    const settle = smootherstep(420, 480, f);
    yaw = lerp(0.15, -0.14, u) + settle * 0.10;
    pitch = lerp(0.20, 0.16, u) - settle * 0.06;
    zoom = lerp(2.08, 1.04, u) + settle * 0.08;
    focus = lerp3(BARREL_AND_TRAIN, ORIGIN, u);
  } else if (f < 760) {
    // Bars 5..7 (8.0..12.7 s — Act III 1/12x Slow-Mo): MACRO CLOSE-UP 2 -> silky 48-frame glide into Escape Wheel & Rubies!
    // Holds rock-steady for 4.7 full seconds while half-time 3-step ruby kicks fire right on every snare!
    const u = smootherstep(480, 528, f);
    const crawl = smootherstep(528, 760, f);
    yaw = lerp(-0.04, 0.06, crawl);
    pitch = lerp(0.10, 0.08, crawl);
    zoom = lerp(1.12, 2.24, u) + crawl * 0.12;
    focus = lerp3(ORIGIN, ESCAPE_LOUPE_STAGE, u);
  } else if (f < 864) {
    // Bar 8 (12.7..14.4 s): Silky pull-out as driving build awakens the entire movement.
    const u = smootherstep(760, 818, f);
    yaw = lerp(0.06, -0.06, u);
    pitch = lerp(0.08, 0.11, u);
    zoom = lerp(2.36, 1.12, u);
    focus = lerp3(ESCAPE_LOUPE_STAGE, ORIGIN, u);
  } else if (f < 952) {
    // Bar 9 (14.4..15.87 s): Silky, heavy dolly push-in (ZERO tremor!) into Balance & Hairspring coiling tight!
    const u = smootherstep(864, 951, f);
    yaw = lerp(-0.06, 0.0, u);
    pitch = lerp(0.11, 0.10, u);
    zoom = lerp(1.12, 1.76, u);
    focus = lerp3(ORIGIN, CAGE_HEART, u);
  } else if (f < 960) {
    // Frames 952..959: EXACT 8-FRAME VACUUM FREEZE -> 100% locked motionless!
    yaw = 0.0;
    pitch = 0.10;
    zoom = 1.76;
    focus = CAGE_HEART;
  } else if (f < 1152) {
    // Bars 10..11 (16.0..19.2 s — DROP 1 & 2): Silky 32-frame release pull-out into rock-steady Full-Calibre Power Shot!
    const u = smootherstep(960, 992, f);
    const drift = smootherstep(992, 1152, f);
    yaw = lerp(0.0, -0.08, u) + drift * 0.14;
    pitch = lerp(0.10, 0.09, u);
    zoom = lerp(1.76, 1.06, u) + drift * 0.04;
    focus = lerp3(CAGE_HEART, ORIGIN, u);
  } else if (f < 1284) {
    // Bar 12 + early Bar 13 (19.2..21.4 s — DROP 3 PEAK): MACRO CLOSE-UP 3 -> silky 42-frame push into Hairspring & Rubies!
    const u = smootherstep(1152, 1194, f);
    const drift = smootherstep(1194, 1284, f);
    yaw = lerp(0.06, -0.10, u) + drift * 0.14;
    pitch = lerp(0.09, 0.16, u);
    zoom = lerp(1.10, 2.24, u) + drift * 0.06;
    focus = lerp3(ORIGIN, CAGE_HEART, u);
  } else {
    // Late Bar 13 + Bar 14 (21.4..24.0 s — Colophon Settle): Serene 68-frame glide home to centered showcase.
    const u = smootherstep(1284, 1368, f);
    yaw = lerp(0.04, 0.0, u);
    pitch = lerp(0.16, 0.05, u);
    zoom = lerp(2.30, 0.98, u);
    focus = lerp3(CAGE_HEART, ORIGIN, u);
  }

  return { yaw, pitch, zoom, focus, pulse };
}

/** Extract smooth, flicker-free real audio stem drive (`drums`, `bass`, `music`) at `frame` from rendered envelopes. */
export function sampleTourbillonStemDrive(
  frame: number,
  envelopes?: Readonly<Record<string, { readonly frameRms?: ArrayLike<number>; readonly frameTransient?: ArrayLike<number> }>>,
): TourbillonStemDrive {
  const f = Math.max(0, Math.min(TOTAL_FRAMES - 1, Math.round(frame)));
  if (f >= T.vacuumStartFrame && f <= T.vacuumEndFrame) {
    return { drums01: 0, bass01: 0, music01: 0 };
  }
  const smoothRead = (arr: ArrayLike<number> | undefined, fallback: number): number => {
    if (!arr || f >= arr.length) return fallback;
    // Fast attack, smooth 4-frame trailing average so PBR lighting never flickers harshly.
    let acc = arr[f] * 0.50;
    let w = 0.50;
    for (let k = 1; k <= 3; k++) {
      if (f - k >= 0) {
        const wk = 0.50 * Math.pow(0.5, k);
        acc += arr[f - k] * wk;
        w += wk;
      }
    }
    return clamp01(acc / w);
  };
  const pulse = evalTourbillonMusicPulse(f);
  return {
    drums01: smoothRead(envelopes?.drums?.frameRms, Math.max(pulse.kick01, pulse.snare01)),
    bass01: smoothRead(envelopes?.bass?.frameRms, pulse.kick01 * 0.85),
    music01: smoothRead(envelopes?.music?.frameRms, pulse.synthSwell01),
  };
}

/** Beat-aligned Act III + drop spark frames synced directly to the music-locked ruby kicks! */
export const MUSIC_LOCKED_RUBY_SPARK_FRAMES: readonly number[] = [
  // Act III slow-mo exact Step-8 half-time snare ruby kicks (Bars 5, 6, 7)!
  5 * 96 + 48,
  6 * 96 + 48,
  7 * 96 + 48,
  // Bar 10..13 drop backbeat snare ruby kicks (`steps 4, 12`) + Frame 960 Master Lock!
  960,
  ...([10, 11, 12, 13] as const).flatMap((bar) => [bar * 96 + 24, bar * 96 + 72]),
];
