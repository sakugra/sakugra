import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ClothBake, ClothSpec, FrameSceneBuilder, OCCLUSION_GROUP, PART_CLASS, assertValid, sha256Hex, validate, validateFrameScene, type PosedRigTrack } from '@sakugra/contracts';
import { appendCloth, simulateCloth } from '../src/index.ts';

const MPT = 0.026;

function spec(over: Partial<ClothSpec> = {}): ClothSpec {
  const s: ClothSpec = {
    id: 'test_streamer',
    topology: 'ladder',
    rows: 5,
    cols: 2,
    anchor: { bone: 'Spine', points: [[-0.035, 0, 0], [0.035, 0, 0]] },
    seg_len_m: 0.07,
    particle_mass: 0.02,
    stretch_k: 300,
    bend_k: 30,
    damping: 4,
    twist_limit_deg: 35,
    tether_ratio: 1.08,
    gravity: [0, -9.81, 0],
    rest_hang: { dir: [0, -1, 0], k: 0.2 },
    aero: { drag: 0.12, lift: 0 },
    wind: { base: [0, 0, 0], curl_amp: 0, curl_scale: 1, rho: 0, seed: 1 },
    collision: { margin_texels: 0.5, friction: 0.2 },
    render: { material_front: 4, material_back: 4, occlusion_group: OCCLUSION_GROUP.cloth, part_class: PART_CLASS.scarf, layer_priority: 5, stroke_width_px: 1, switch_group: 1 },
    ...over,
  };
  assertValid(ClothSpec, s, 'test spec');
  return s;
}

/** One bone moving on a periodic path: sway in X and bob in Y (amplitudes in metres). */
function track(swayX: number, bobY: number, velocityZ = 0): PosedRigTrack {
  const n = 120;
  const pos = new Float64Array(n * 3);
  const rot = new Float64Array(n * 4);
  for (let t = 0; t < n; t++) {
    const a = (2 * Math.PI * t) / n;
    pos[t * 3] = swayX * Math.sin(a);
    pos[t * 3 + 1] = 1.3 + bobY * Math.cos(2 * a);
    rot[t * 4 + 3] = 1;
  }
  return { clip_id: 'sway', preset_id: 'one_bone', periodic: true, period_ms: 600, tick_ms: 5, n_ticks: n, bones: ['Spine'], pos, rot, key_ticks: [0, 30, 60, 90], nominal_velocity: [0, 0, velocityZ], capsules: [] };
}
const dist = (p: Float64Array, a: number, b: number): number => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);

describe('classical Verlet streamer with the periodic-orbit solver', () => {
  const s = spec();
  const moving = track(0.08, 0.02, 1.2);
  const r = simulateCloth(s, moving, MPT);

  it('returns a valid ClothBake that has converged below 1e-5 texels', () => {
    expect(validate(ClothBake, r.bake)).toEqual([]);
    expect(r.bake.telemetry.residual_texels).toBeLessThan(1e-5);
    expect(r.bake.telemetry.cycles).toBeLessThanOrEqual(96);
    expect(r.bake.positions.length).toBe(4 * 5 * 2 * 3);
  });

  it('closes the loop: the state after +T and after +2T is the start state (no period doubling)', () => {
    const maxDiff = (a: Float64Array, b: Float64Array): number => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0) / MPT;
    expect(maxDiff(r.loop.start, r.loop.afterT)).toBeLessThan(1e-5);
    expect(maxDiff(r.loop.start, r.loop.after2T)).toBeLessThan(1e-5);
    expect(r.loop.residual_2T_texels).toBeLessThan(1e-5);
    // key 0 of the bake is that start state
    expect(maxDiff(r.loop.start, r.bake.positions.subarray(0, 30))).toBe(0);
  });

  it('is deterministic bit for bit', () => {
    const again = simulateCloth(spec(), track(0.08, 0.02, 1.2), MPT);
    expect(sha256Hex(new Uint8Array(again.bake.positions.buffer))).toBe(sha256Hex(new Uint8Array(r.bake.positions.buffer)));
    expect(again.bake.telemetry).toEqual(r.bake.telemetry);
  });

  it('actually moves, trails behind the travel direction, and keeps tip flutter under 5% above Nyquist', () => {
    const tipX = [0, 1, 2, 3].map((k) => r.bake.positions[(k * 10 + 8) * 3]);
    expect(Math.max(...tipX) - Math.min(...tipX)).toBeGreaterThan(MPT);
    // walking toward +Z means apparent wind toward -Z: the tip sits behind the anchor
    for (let k = 0; k < 4; k++) expect(r.bake.positions[(k * 10 + 8) * 3 + 2]).toBeLessThan(-0.01);
    expect(r.bake.telemetry.tip_nyquist_ratio).toBeLessThan(0.05);
  });

  it('respects the hard tether, the pinned anchors and near-rest segment lengths at every key', () => {
    for (let k = 0; k < 4; k++) {
      const p = r.bake.positions.subarray(k * 30, (k + 1) * 30);
      const tick = moving.key_ticks[k];
      for (let c = 0; c < 2; c++) {
        expect(p[c * 3]).toBeCloseTo(moving.pos[tick * 3] + s.anchor.points[c][0], 9);
        expect(p[c * 3 + 1]).toBeCloseTo(moving.pos[tick * 3 + 1], 9);
        for (let row = 1; row < 5; row++) {
          expect(dist(p, c, row * 2 + c)).toBeLessThanOrEqual(row * s.seg_len_m * s.tether_ratio + 1e-9);
          const seg = dist(p, (row - 1) * 2 + c, row * 2 + c);
          expect(seg).toBeGreaterThan(s.seg_len_m * 0.8);
          expect(seg).toBeLessThan(s.seg_len_m * 1.25);
        }
      }
    }
  });

  it('hangs straight down and still when nothing moves', () => {
    const still = simulateCloth(spec(), track(0, 0, 0), MPT);
    expect(still.bake.telemetry.residual_texels).toBeLessThan(1e-5);
    for (let k = 0; k < 4; k++) {
      for (let i = 0; i < 10; i++) {
        const o = (k * 10 + i) * 3;
        // the stretched shear springs draw the rails in by a fraction of a millimetre, symmetrically
        expect(Math.abs(still.bake.positions[o] - (i % 2 ? 0.035 : -0.035))).toBeLessThan(1e-3);
        expect(still.bake.positions[o]).toBeCloseTo(-still.bake.positions[(k * 10 + (i ^ 1)) * 3], 12);
        expect(Math.abs(still.bake.positions[o + 2])).toBeLessThan(1e-6);
        expect(Math.abs(still.bake.positions[o] - still.bake.positions[i * 3])).toBeLessThan(1e-9);
      }
    }
    const tipY = still.bake.positions[8 * 3 + 1];
    expect(tipY).toBeLessThan(1.3 - 4 * 0.07 * 0.98);
    expect(tipY).toBeGreaterThan(1.3 - 4 * 0.07 * 1.08 - 1e-9);
  });

  it('a stronger travel wind pushes the tip further back', () => {
    const slow = simulateCloth(spec(), track(0.02, 0, 0.6), MPT);
    const fast = simulateCloth(spec(), track(0.02, 0, 2.4), MPT);
    expect(fast.bake.positions[8 * 3 + 2]).toBeLessThan(slow.bake.positions[8 * 3 + 2] - 0.01);
  });
});

describe('cloth geometry and licence hygiene', () => {
  it('emits a double-sided ribbon and a centre-line stroke twin sharing one switch group', () => {
    const s = spec();
    const r = simulateCloth(s, track(0.05, 0, 1), MPT);
    const b = new FrameSceneBuilder(0, 0);
    appendCloth(b, s, r.bake.positions.subarray(0, 30), 200);
    const sc = b.finish();
    expect(validateFrameScene(sc)).toEqual([]);
    expect(sc.indices.length / 3).toBe(4 * 2);
    expect(sc.strokeWidthPx.length).toBe(4);
    expect(new Set(sc.triSwitchGroup)).toEqual(new Set([1]));
    expect(new Set(sc.strokeSwitchGroup)).toEqual(new Set([1]));
    expect(new Set(sc.triPartId)).toEqual(new Set([200]));
  });

  it('the solver source uses no position-based-dynamics constraint projection (classical Verlet + springs only)', () => {
    const src = readFileSync(fileURLToPath(new URL('../src/index.ts', import.meta.url)), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/xpbd|compliance|lagrange|lambda/i);
  });
});
