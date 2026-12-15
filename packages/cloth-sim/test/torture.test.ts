/**
 * Adversarial torture, 25,000 ticks per scene: violent bone motion, capsule sweeps, wind
 * gusts, near-degenerate quads, and the real wardrobe on the walk in a gale. Every substep of
 * every scene is checked: nothing non-finite, no explosion, the tether never exceeded, no
 * particle left inside a capsule unless its tether put it there, no path through a capsule,
 * and the twist limit held wherever tether and capsule did not overrule it. After each run
 * the scene is frozen and the cloth must come to rest.
 *
 * Then the Nyquist flutter measure, with the negative test: a strip made to flutter above the
 * key rate is rejected.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RAMP_SPECS, Xoshiro128, materialId, standardCamera, type ClothSpec, type PosedRigTrack, type Quat, type Vec3 } from '@sakugra/contracts';
import { denseToClip, pickKeysUniform, synthWalkDense } from '../../mocap-bridge/src/index.ts';
import { CAPSULE_LEG, capsuleManPreset, poseTrack } from '../../rig-core/src/index.ts';
import { NYQUIST_MAX_RATIO, buildWorld, cloak, flutterGate, frameToLocal, hairTufts, nyquistRatio, segmentDistance, simulateClothSet, throatScarf, withCapsules, type ClothPiece, type ClothWorld } from '../src/index.ts';
import { MPT, TAU, boneTrack, chain, grid, ladder } from './helpers.ts';

import { TICKS, TORSO, chaosTrack, gale, torture, trio, type Report } from './torture-kit.ts';

/** With CF_TORTURE_LOG=1 every scene's report is appended to out/torture.log (git-ignored). */
function log(name: string, r: Report): void {
  if (!process.env.CF_TORTURE_LOG) return;
  const dir = fileURLToPath(new URL('../out/', import.meta.url));
  mkdirSync(dir, { recursive: true });
  appendFileSync(dir + 'torture.log', JSON.stringify({ scene: name, ...r }) + '\n');
}

interface Limits {
  /** No explosion: top speed of any particle in any substep, m/s. */
  speed: number;
  /** Deepest a free particle may sit in a capsule while pinched between two of them, metres. */
  pinch?: number;
  /** How far a rung end may sit past the twist limit where the clamps settled, metres. */
  arc?: number;
  /** Top speed left after 3 seconds of stillness, m/s, and the stretch left. */
  restSpeed?: number;
  restStretch?: number;
}

function expectSound(name: string, r: Report, lim: Limits): void {
  log(name, r);
  expect(r.ticks).toBe(TICKS);
  expect(r.nonfinite).toBe(0);
  // the tether is never exceeded
  expect(r.tetherExcess).toBeLessThanOrEqual(1e-12);
  // nothing rests inside a capsule unless its tether holds it there, and nothing passes through one
  expect(r.freeInside).toBeLessThan(1e-9);
  expect(r.freeInsideUnsettled).toBeLessThan(lim.pinch ?? 1e-9);
  expect(r.tunnelsBy).toEqual({});
  expect(r.tunnels).toBe(0);
  // the twist limit holds wherever tether and capsule did not overrule it
  expect(r.twistExcess).toBeLessThan(1e-6);
  expect(r.twistExcessArc).toBeLessThan(lim.arc ?? 1e-9);
  // no explosion: nothing ever moves faster than the scene can throw it, and when the scene
  // stops, the cloth comes to rest unstretched
  expect(r.maxSpeed).toBeLessThan(lim.speed);
  expect(r.restSpeed).toBeLessThan(lim.restSpeed ?? 0.05);
  expect(r.restStretch).toBeLessThan(lim.restStretch ?? 1.2);
}

// ---------------------------------------------------------------- the scenes

describe('25,000-tick adversarial torture', () => {
  it('violent bone motion: runs at 6 m/s, 15 cm jumps and 20 rad/s spins against the body capsule', { timeout: 180_000 }, () => {
    const track = chaosTrack(101, { Spine: { vmax: 6, jerk: 0.15, wmax: 20, box: 1.5, centre: [0, 1.3, 0] } }, [TORSO]);
    const r = torture(trio({}, 1, 2), track);
    // the scene was violent: the clamps and the contact code were busy
    expect(r.substeps).toBeGreaterThan(4);
    expect(r.contacts).toBeGreaterThan(10_000);
    expect(r.swept).toBeGreaterThan(10);
    expect(r.tetherClamps).toBeGreaterThan(10_000);
    expect(r.twistClamps).toBeGreaterThan(100);
    // speed: four times what the bone can do (a 15 cm jump inside one tick, plus its run)
    expectSound('violent', r, { speed: 4 * (0.15 / 0.005 + 6) });
    expect(r.maxStretch).toBeLessThan(3);
    // the three clamps came to rest together in more than 9 substeps out of 10
    expect(r.unsettled / r.pieceSubsteps).toBeLessThan(0.1);
  });

  it('capsule sweeps: a thin and a thick capsule on their own bone thrown through the cloth at 8 m/s', { timeout: 180_000 }, () => {
    const track = chaosTrack(
      202,
      { Spine: { vmax: 0.5, jerk: 0, wmax: 1, box: 0.2, centre: [0, 1.3, 0] }, Arm: { vmax: 8, jerk: 0.1, wmax: 15, box: 0.45, centre: [0, 1.15, 0] } },
      [TORSO, { id: 'thin', bone: 'Arm', a: [0, -0.3, 0], b: [0, 0.3, 0], radius: 0.02 }, { id: 'thick', bone: 'Arm', a: [0.25, -0.1, 0], b: [0.25, 0.1, 0], radius: 0.09 }],
    );
    const r = torture(trio({}, 5, 1), track);
    expect(r.substeps).toBeGreaterThan(4);
    expect(r.contacts).toBeGreaterThan(10_000);
    expect(r.swept).toBeGreaterThan(100);
    // The thick arm capsule passes through the torso capsule, and cloth caught between the two
    // has nowhere to go: a pinched particle may sit a hair inside one of them (measured: 11
    // micrometres at worst; the bound is a tenth of a millimetre).
    expectSound('sweeps', r, { speed: 4 * (0.1 / 0.005 + 8 + 15 * 0.4), pinch: 1e-4 });
    expect(r.maxStretch).toBeLessThan(5);
    expect(r.unsettled / r.pieceSubsteps).toBeLessThan(0.05);
  });

  it('wind gusts: a 15 m/s wind with 25 m/s curl-noise gusts on cloth a fifth of the usual weight', { timeout: 180_000 }, () => {
    const track = chaosTrack(303, { Spine: { vmax: 1, jerk: 0, wmax: 2, box: 0.5, centre: [0, 1.3, 0] } }, [TORSO]);
    const light = { particle_mass: 0.004 };
    const pieces = trio(light, 9, 25).map((s) => ({ ...s, aero: { drag: 0.6, lift: 0.8 }, wind: { ...s.wind, base: [0, 0, -15] as Vec3 } }));
    const r = torture(pieces, track);
    expect(r.tetherClamps).toBeGreaterThan(10_000);
    // The frozen wind field still blows at up to 40 m/s on 4 gram particles: the cloth keeps
    // flapping in it (measured 6.2 m/s, stretched 1.56), bounded, and is not asked to rest.
    expectSound('gusts', r, { speed: 4 * (15 + 3 * 25), restSpeed: 20, restStretch: 2.5 });
    expect(r.maxStretch).toBeLessThan(5);
  });

  it('near-degenerate quads: zero-width ribbons, a collapsed grid column, millimetre links, no slack in the tether', { timeout: 180_000 }, () => {
    const track = chaosTrack(404, { Spine: { vmax: 4, jerk: 0.1, wmax: 15, box: 1, centre: [0, 1.3, 0] } }, [TORSO]);
    const pieces: (ClothSpec | ClothPiece)[] = [
      // rails 0.1 micrometre apart: every quad is a sliver with no usable normal
      ladder({ id: 'sliver', rows: 6, anchor: { bone: 'Spine', points: [[0, 0.05, -0.13], [1e-7, 0.05, -0.13]] }, aero: { drag: 0.2, lift: 0.4 }, wind: gale(3, 3), twist_limit_deg: 1, tether_ratio: 1 }),
      // rails pinned on the same point: rungs of zero length
      ladder({ id: 'point', rows: 5, anchor: { bone: 'Spine', points: [[0.13, 0.05, 0], [0.13, 0.05, 0]] }, aero: { drag: 0.2, lift: 0.4 }, wind: gale(4, 3) }),
      // a grid whose middle column sits on its neighbour, and whose hem is pinched to a tenth
      { spec: grid(4, 3, { id: 'pinched', anchor: { bone: 'Spine', points: [[-0.05, 0.05, 0.13], [-0.05, 0.05, 0.13], [0.05, 0.05, 0.13]] }, aero: { drag: 0.2, lift: 0.4 }, wind: gale(5, 3), tether_ratio: 1 }), ext: { hem_flare: -0.9 } },
      // millimetre links
      chain(8, { id: 'hairline', seg_len_m: 0.001, particle_mass: 0.0005, anchor: { bone: 'Spine', points: [[-0.13, 0.05, 0]] }, aero: { drag: 0.001, lift: 0.001 }, wind: gale(6, 3) }),
    ];
    const r = torture(pieces, track);
    expect(r.contacts).toBeGreaterThan(1000);
    expect(r.tetherClamps).toBeGreaterThan(10_000);
    // A rung 0.1 micrometre wide has no direction to speak of: its twist is held to a hundredth
    // of a micrometre of arc (measured 6e-9 m), not to an angle.
    expectSound('degenerate', r, { speed: 4 * (0.1 / 0.005 + 4 + 3 * 3), arc: 1e-7 });
  });

  it('the real wardrobe on the Capsule-Man walk, 209 loops in a gale ten times the default wind', { timeout: 180_000 }, () => {
    const cam = standardCamera(96);
    const dense = synthWalkDense(600);
    const clip = denseToClip(dense, pickKeysUniform(dense, 4), { id: 'walk', cell: [96, 96], metres_per_texel: cam.metres_per_texel, nominal_velocity: [0, 0, 1.2], leg: CAPSULE_LEG });
    const walk = poseTrack(capsuleManPreset(), clip);
    const legs = (['Left', 'Right'] as const).map((side) => ({ id: `thigh_${side}`, bone: `${side}UpperLeg`, a: [0, 0.03, 0] as Vec3, b: [0, CAPSULE_LEG.upper, 0] as Vec3, radius: 0.075 }));
    const M = (n: string): number => materialId(RAMP_SPECS.hero, n);
    const wind = { base: [2, 0, -3] as Vec3, curl_amp: 3.5, curl_scale: 0.5, rho: 1.2 };
    const pieces = [...cloak({ material_front: M('cloth_ash'), wind }), ...throatScarf({ material_front: M('scarf_crimson'), wind }), ...hairTufts({ material_front: M('hair'), wind })];
    const r = torture(pieces, withCapsules(walk, legs));
    expect(r.contacts).toBeGreaterThan(1000);
    expectSound('wardrobe', r, { speed: 60 });
    expect(r.maxStretch).toBeLessThan(1.5);
    expect(r.unsettled / r.pieceSubsteps).toBeLessThan(0.05);
  });
});

// ---------------------------------------------------------------- Nyquist flutter

describe('Nyquist flutter measure', () => {
  const wave = (n: number, harmonics: [number, number][]): Float64Array => {
    const s = new Float64Array(n * 3);
    for (let t = 0; t < n; t++) for (const [h, amp] of harmonics) s[t * 3] += amp * Math.sin((TAU * h * t) / n + 0.3 * h);
    return s;
  };

  it('is the share of motion energy above half the key rate', () => {
    // 120 ticks, 4 keys: the keys can carry harmonics 1 and 2
    const at = (h: [number, number][], keyMs = 150): number => nyquistRatio(wave(120, h), 120, 3, 5, keyMs, true);
    expect(at([[1, 1]])).toBeLessThan(1e-12);
    expect(at([[2, 1]])).toBeLessThan(1e-12);
    expect(at([[3, 1]])).toBeCloseTo(1, 9);
    expect(at([[1, 1], [7, 1]])).toBeCloseTo(0.5, 9);
    expect(at([[1, 1], [7, 0.2]])).toBeCloseTo(0.04 / 1.04, 9);
    // the same motion drawn with 16 keys is no longer above the key rate
    expect(at([[1, 1], [7, 1]], 600 / 16)).toBeLessThan(1e-12);
    expect(nyquistRatio(new Float64Array(360), 120, 3, 5, 150, true)).toBe(0);
  });

  it('one-shot tracks: a drift from start to end is not flutter, a ripple on top of it is', () => {
    const n = 120;
    const drift = new Float64Array(n * 3);
    const ripple = new Float64Array(n * 3);
    for (let t = 0; t < n; t++) {
      drift[t * 3] = 0.01 * t;
      ripple[t * 3] = 0.01 * t + 0.2 * Math.sin((TAU * 20 * t) / n);
    }
    expect(nyquistRatio(drift, n, 3, 5, 150, false)).toBeLessThan(0.01);
    expect(nyquistRatio(ripple, n, 3, 5, 150, false)).toBeGreaterThan(0.8);
  });

  it('the gate passes below 5% and names the pieces at or above it', () => {
    expect(NYQUIST_MAX_RATIO).toBe(0.05);
    expect(flutterGate([{ id: 'a', ratio: 0.01 }, { id: 'b', ratio: 0.049 }])).toEqual({ pass: true, worst_ratio: 0.049, failures: [] });
    const bad = flutterGate([{ id: 'a', ratio: 0.01 }, { id: 'b', ratio: 0.05 }, { id: 'c', ratio: 0.4 }]);
    expect(bad.pass).toBe(false);
    expect(bad.worst_ratio).toBe(0.4);
    expect(bad.failures.length).toBe(2);
    expect(bad.failures[0]).toMatch(/^b: .*5\.0%/);
    expect(bad.failures[1]).toMatch(/^c: .*40\.0%/);
    expect(flutterGate([{ id: 'n', ratio: NaN }]).pass).toBe(false);
  });

  // A strip whose anchor shivers 5 times per period: the orbit closes, but its tip carries
  // motion the 4 keys cannot draw.
  const shiver = (amp: number): PosedRigTrack => boneTrack({ pos: (ph) => [0.06 * Math.sin(TAU * ph) + amp * Math.sin(5 * TAU * ph), 1.3, 0] });
  const strip = ladder({ damping: 5, aero: { drag: 0.1, lift: 0.1 } });

  it('negative: a deliberately fluttering strip is rejected; the same strip on a calm anchor passes', () => {
    const calm = simulateClothSet([strip], shiver(0), MPT);
    const flutter = simulateClothSet([strip], shiver(0.06), MPT);
    expect(calm.converged).toBe(true);
    expect(flutter.converged).toBe(true);
    const verdict = (set: typeof calm) => flutterGate(set.pieces.map((p) => ({ id: p.spec.id, ratio: p.bake.telemetry.tip_nyquist_ratio })));
    expect(calm.pieces[0].bake.telemetry.tip_nyquist_ratio).toBeLessThan(0.05);
    expect(verdict(calm).pass).toBe(true);
    expect(flutter.pieces[0].bake.telemetry.tip_nyquist_ratio).toBeGreaterThan(0.05);
    expect(verdict(flutter).pass).toBe(false);
    expect(verdict(flutter).failures[0]).toMatch(/^ladder: /);
    // the telemetry number is the measure applied to the baked tip tracks: the worst of each tip particle and their mean
    const p = flutter.pieces[0];
    expect(p.telemetry.tip_nyquist_ratio_per_particle.length).toBe(2);
    expect(p.bake.telemetry.tip_nyquist_ratio).toBeGreaterThanOrEqual(Math.max(...p.telemetry.tip_nyquist_ratio_per_particle));
    const tip = new Float64Array(120 * 3);
    for (let t = 0; t < 120; t++) for (let d = 0; d < 3; d++) tip[t * 3 + d] = p.dense[(t * 10 + 8) * 3 + d];
    expect(p.telemetry.tip_nyquist_ratio_per_particle[0]).toBe(nyquistRatio(tip, 120, 3, 5, 150, true));
  });

  it('the measure is relative to the key rate: the fluttering strip drawn with 40 keys is within it', () => {
    const keys = Array.from({ length: 40 }, (_, i) => i * 3);
    const many = simulateClothSet([strip], { ...shiver(0.06), key_ticks: keys }, MPT);
    expect(many.pieces[0].bake.telemetry.tip_nyquist_ratio).toBeLessThan(0.05);
  });
});
