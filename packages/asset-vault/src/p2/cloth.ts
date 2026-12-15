/**
 * Shinobi cloth: a trailing neck scarf and two obi tails, each a pair of multi-link Verlet
 * ladders simulated by @sakugra/cloth-sim against the posed 3D track.
 *
 * Pin topology (row 0 of every ladder is hard-pinned, bone-local, re-solved every substep):
 *   scarf_l / scarf_r   2 pins each on `Neck`  around CF_Scarf     9 and 10 rungs, 18 + 20 particles
 *   obi_l   / obi_r     2 pins each on `Hips`  around CF_Obi_Knot  6 and 7 rungs,  12 + 14 particles
 * The pins ride the bone, so they follow every root hop, pelvis twist and head turn in 3D.
 * Each ladder's two pins sit on a diagonal (one rail higher than the other): a knot twists the
 * cloth, so a streamer shows its face to the side cameras when it trails and to the back
 * cameras when it hangs. Wind is the spec's world-space base flow plus T-periodic curl noise;
 * the solver adds the clip's nominal travel velocity as apparent wind, and bone acceleration
 * supplies inertia.
 */
import { ClothSpec, OCCLUSION_GROUP, PART_CLASS, assertValid, qConj, qRotate, type PosedRigTrack, type Quat, type RigPreset, type Vec3 } from '@sakugra/contracts';
import type { ClothGeometryOptions, ClothPiece } from '@sakugra/cloth-sim';
import { poseTrack } from '@sakugra/rig-core';
import { M } from './palette.ts';
import { SOCKET, socketOf } from './rig.ts';
import { evalAllStates } from './states.ts';
import { SWITCH } from './weapons.ts';

export interface WindSpec {
  /** World-space ambient flow, m/s (+Z is the way the shinobi faces). */
  base: Vec3;
  curl_amp: number;
}

/** The cycle budget this project asks of the periodic-orbit solver (the engine default is 12..16). */
export const POINCARE_CYCLES = { min: 14, max: 16 } as const;

/** Tail ends taper to a point: a streamer, not a plank. */
export const clothGeometry = (id: string): ClothGeometryOptions => (id.includes('scarf') ? { tip_taper: 0.4 } : { tip_taper: 0.55 });

interface Streamer {
  /** Id prefix and the separation group the twin shares. */
  group: string;
  side: 1 | -1;
  idx: number;
  rows: number;
  anchor: { bone: string; pos: Vec3 };
  /** Bone-local shift of both pins off the socket (metres). Keeps the hard pins outside every body capsule. */
  offset: Vec3;
  /** Ribbon width, the gap to its twin, and how much higher the inner pin sits than the outer one (adult metres). */
  width: number;
  gap: number;
  rise: number;
  seg: number;
  mass: number;
  hang: Vec3;
  front: number;
  back: number;
  switch_group: number;
  seed: number;
}

/** One pinned ladder. The engine's `throatScarf` builder stops at 7 rungs and pins level, so the shinobi builds its own specs. */
function streamer(o: Streamer, scale: number, wind: WindSpec): ClothPiece {
  const across = Math.sqrt(o.width * o.width - o.rise * o.rise) * scale;
  const [px, py, pz] = [o.anchor.pos[0] + o.offset[0], o.anchor.pos[1] + o.offset[1], o.anchor.pos[2] + o.offset[2]];
  const inner: Vec3 = [px + o.side * (o.gap / 2) * scale, py + (o.rise / 2) * scale, pz];
  const outer: Vec3 = [inner[0] + o.side * across, py - (o.rise / 2) * scale, pz];
  const spec: ClothSpec = {
    id: `${o.group}_${o.side > 0 ? 'l' : 'r'}`,
    topology: 'ladder',
    rows: o.rows,
    cols: 2,
    // Column 0 is always the character's right rail (-X), so both streamers face the same way.
    anchor: { bone: o.anchor.bone, points: o.side > 0 ? [inner, outer] : [outer, inner] },
    seg_len_m: o.seg * scale,
    particle_mass: o.mass * scale * scale,
    stretch_k: 620,
    bend_k: 24,
    damping: 5.4,
    twist_limit_deg: 35,
    tether_ratio: 1.08,
    gravity: [0, -9.81, 0],
    rest_hang: { dir: [o.side * o.hang[0], o.hang[1], o.hang[2]], k: 0.28 },
    aero: { drag: 0.2 * scale * scale, lift: 0.21 * scale * scale },
    wind: { base: wind.base, curl_amp: wind.curl_amp, curl_scale: 0.6, rho: 0.6, seed: o.seed + o.idx },
    collision: { margin_texels: 0.6, friction: 0.25 },
    render: {
      material_front: o.front,
      material_back: o.back,
      occlusion_group: o.idx === 0 ? OCCLUSION_GROUP.cloth : OCCLUSION_GROUP.cloth_b,
      part_class: PART_CLASS.scarf,
      layer_priority: 5,
      stroke_width_px: 1,
      switch_group: o.switch_group + o.idx,
    },
  };
  assertValid(ClothSpec, spec, spec.id);
  // The twin's inner rails are pinned exactly the separation distance apart.
  return { spec, ext: { spring_zeta: 0.14, separation: { group: o.group, distance_m: o.gap * scale, k: 60 } } };
}

const LIMB = /Arm|Leg/;
const stateTracks = new WeakMap<RigPreset, PosedRigTrack[]>();

/** Bone `b`'s world position and rotation at tick k. */
function boneAt(t: PosedRigTrack, k: number, b: number): [Vec3, Quat] {
  const i = k * t.bones.length + b;
  return [[t.pos[i * 3], t.pos[i * 3 + 1], t.pos[i * 3 + 2]], [t.rot[i * 4], t.rot[i * 4 + 1], t.rot[i * 4 + 2], t.rot[i * 4 + 3]]];
}

/**
 * 2A.2 radial surface clamp. Pins are hard clamps that nothing pushes out of a capsule, so each bone-local pin is
 * pushed straight out from the nearest capsule axis point to radius + collision margin + `clear_m`: against every
 * body capsule at tick 0 (what `strictPins` checks) and against the trunk (not arm/leg) capsules at every tick, in
 * every given track. Pins already clear stay bit-identical. Deterministic: fixed track, capsule and pass order.
 */
export function clampPinsToCapsules(pieces: ClothPiece[], tracks: PosedRigTrack[], metres_per_texel: number, clear_m = 0.005): ClothPiece[] {
  return pieces.map(({ spec, ext }) => {
    const points = spec.anchor.points.map((p0) => {
      const p: Vec3 = [p0[0], p0[1], p0[2]];
      for (let pass = 0, moved = true; moved && pass < 8; pass++) {
        moved = false;
        for (const t of tracks) {
          for (let k = 0; k < t.n_ticks; k++) {
            const [bp, bq] = boneAt(t, k, t.bones.indexOf(spec.anchor.bone));
            for (const c of t.capsules) {
              if (k > 0 && LIMB.test(c.bone)) continue;
              const r = qRotate(bq, p), w = [bp[0] + r[0], bp[1] + r[1], bp[2] + r[2]];
              const [cp, cq] = boneAt(t, k, t.bones.indexOf(c.bone));
              const a = qRotate(cq, c.a), b = qRotate(cq, c.b);
              const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ee = e[0] * e[0] + e[1] * e[1] + e[2] * e[2];
              const s = ee > 0 ? Math.min(1, Math.max(0, ((w[0] - cp[0] - a[0]) * e[0] + (w[1] - cp[1] - a[1]) * e[1] + (w[2] - cp[2] - a[2]) * e[2]) / ee)) : 0;
              const q = [cp[0] + a[0] + s * e[0], cp[1] + a[1] + s * e[1], cp[2] + a[2] + s * e[2]];
              const d = [w[0] - q[0], w[1] - q[1], w[2] - q[2]], len = Math.hypot(d[0], d[1], d[2]);
              const R = c.radius + spec.collision.margin_texels * metres_per_texel + clear_m;
              if (len >= R || len < 1e-9) continue;
              const l = qRotate(qConj(bq), [q[0] + (d[0] * R) / len - bp[0], q[1] + (d[1] * R) / len - bp[1], q[2] + (d[2] * R) / len - bp[2]]);
              [p[0], p[1], p[2]] = l;
              moved = true;
            }
          }
        }
      }
      return p;
    });
    const out: ClothSpec = { ...spec, anchor: { ...spec.anchor, points } };
    assertValid(ClothSpec, out, out.id);
    return { spec: out, ext };
  });
}

/** Everything the shinobi wears that hangs free: [scarf_l, scarf_r, obi_l, obi_r]. */
export function shinobiWardrobe(preset: RigPreset, scale: number, wind: WindSpec): ClothPiece[] {
  // Opus fix (wall-jump stretch 2.98x): the scarf's outer pins sat 1-6.5 cm inside the `shoulders` capsule in
  // every state, so the capsule shoved row 1 out while the tether dragged it back. Lifted 3 cm, moved 5 cm back
  // and a shallower diagonal, the pins clear the trunk; the worst stretch over all nine states is now under 1.7x.
  const scarf = { group: 'shinobi_scarf', anchor: socketOf(preset, SOCKET.scarf), offset: [0, 0.03, -0.05] as Vec3, width: 0.09, gap: 0.04, rise: 0.0275, seg: 0.07, mass: 0.02, hang: [0.18, -1, -0.34] as Vec3, front: M('scarf_crimson'), back: M('scarf_shade'), switch_group: SWITCH.cloth, seed: 17 };
  const obi = { group: 'shinobi_obi', anchor: socketOf(preset, SOCKET.obi_knot), offset: [0, 0, 0] as Vec3, width: 0.075, gap: 0.036, rise: 0.04, seg: 0.064, mass: 0.024, hang: [0.22, -1, -0.42] as Vec3, front: M('obi_ember'), back: M('obi_shade'), switch_group: SWITCH.cloth + 2, seed: 53 };
  // 2A.2: wall_cling_jump still put 2 scarf pins 1.06 cm inside `shoulders` at t=0, so clamp every pin clear of
  // the posed capsules of all 9 state clips (one pin set for every state, so the wardrobe never pops between clips).
  let tracks = stateTracks.get(preset);
  if (!tracks) stateTracks.set(preset, (tracks = evalAllStates(preset).map((e) => poseTrack(preset, e.clip))));
  return clampPinsToCapsules([
    streamer({ ...scarf, side: 1, idx: 0, rows: 9 }, scale, wind),
    streamer({ ...scarf, side: -1, idx: 1, rows: 10 }, scale, wind),
    streamer({ ...obi, side: 1, idx: 0, rows: 6 }, scale, wind),
    streamer({ ...obi, side: -1, idx: 1, rows: 7 }, scale, wind),
  ], tracks, preset.metres_per_texel);
}

/** The pin table the design brief and the telemetry notes print. */
export function pinTable(pieces: ClothPiece[]): { id: string; bone: string; pins: Vec3[]; rungs: number; particles: number; seg_len_m: number }[] {
  return pieces.map((p) => ({ id: p.spec.id, bone: p.spec.anchor.bone, pins: p.spec.anchor.points as Vec3[], rungs: p.spec.rows, particles: p.spec.rows * p.spec.cols, seg_len_m: p.spec.seg_len_m }));
}
