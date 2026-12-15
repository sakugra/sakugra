/**
 * Shinobi weapons. Each one is a contract WeaponSpec hung from exactly one 3D bone socket and
 * drawn by rig-core's `appendWeaponEx`: the engine multiplies `bone world transform x socket`
 * once per frame and projects the result for all 8 cameras. Nothing here knows a direction.
 *
 *   katana          RightHand  (CF_Weapon_R)     blade, cross guard, wrapped grip, smear trail
 *   katana, at rest Hips       (CF_Katana_Rest)  the same spec re-socketed into the sheath: hilt only
 *   sheath fittings Hips       (CF_Scabbard)     mouth ring, cord, end cap (the lacquer body is a rig attachment)
 *   kunai           LeftHand   (CF_Weapon_L)     leaf dagger + ring pommel, held for the throw
 *   kunai fan       flight bones                 the same spec on three ballistic 3D transforms
 */
import { OCCLUSION_GROUP, WeaponSpec, assertValid, cos, qRotate, sin, vAdd, vAddScaled, vNormalize, vScale, DEG2RAD, type PosedRigTrack, type Quat, type RigPreset, type Vec3 } from '@sakugra/contracts';
import { QI, qAim, weaponXf, type BoneXf } from '@sakugra/rig-core';
import { M } from './palette.ts';
import { KATANA, SCABBARD, SOCKET, socketOf } from './rig.ts';

/** Part ids of the shinobi's props (the engine's own stop at weapon_b = 101 and smear = 110). */
export const SHINOBI_PART = { katana: 100, kunai: 101, sheath: 102, projectile: 103, smear: 110, smoke: 120, cloth: 200 } as const;
/** Mesh/stroke switch groups: 4 per weapon from the engine base 16, so no two props share one. */
export const SWITCH = { katana: 16, kunai: 20, sheath: 24, projectile: 28, smear: 48, cloth: 96 } as const;

export const KUNAI_COUNT = 3;
/** Fan half-angle of the volley, degrees, in the throw plane. */
export const KUNAI_FAN_DEG = 12;
/**
 * Sprite-space flight speed, m/s. A real throw leaves a 160 cell inside one key; the sheet shows
 * the release and the first stretch of flight, and the game spawns the travelling projectile at
 * the `weapon_tip` anchor of the release key.
 */
export const KUNAI_SPEED = 4.4;
/** A thrown dagger is drawn on the fighter's own cell this far from the release point (m); past it, it is a game entity. */
export const KUNAI_RANGE = 1.25;

export interface ShinobiArsenal {
  katana: WeaponSpec;
  /** The katana in its sheath: same grip and guard, no blade geometry, no light. */
  katanaSheathed: WeaponSpec;
  sheath: WeaponSpec;
  kunai: WeaponSpec;
  /** One spec per flight bone `Kunai_0..2`. */
  projectiles: WeaponSpec[];
}

function katana(preset: RigPreset): WeaponSpec {
  const s = socketOf(preset, SOCKET.weapon_r);
  const g = KATANA.guard_y;
  const w: WeaponSpec = {
    id: 'shinobi_katana',
    socket: { bone: s.bone, pos: s.pos, rot: s.rot },
    crystals: [{ id: 'blade', kind: 'blade', a: [0, g + 0.005, 0], b: [0, KATANA.tip_y, 0], half_width_m: KATANA.half_width, half_depth_m: KATANA.half_depth, sides: 4, material: M('moon_steel') }],
    shafts: [
      // The blade's ridge line. The engine picks mesh or stroke for a blade once per (clip, camera), so in a clip
      // where the blade is mostly broadside its edge-on keys would thin to nothing; this 1 px stroke is always drawn.
      { id: 'spine', a: [0, g + 0.005, 0], b: [0, KATANA.tip_y - 0.01, 0], width_px: 1, material: M('moon_steel'), layer_priority: 5, depth_test: true },
      { id: 'grip', a: [0, KATANA.pommel_y, 0], b: [0, g, 0], width_px: 2, material: M('shadow_wrap'), layer_priority: 6, depth_test: true },
      { id: 'pommel', a: [0, KATANA.pommel_y - 0.012, 0], b: [0, KATANA.pommel_y + 0.012, 0], width_px: 2, material: M('brass'), layer_priority: 6, depth_test: true },
      // A square guard as two crossed bars: it reads as a plate from every camera, never as a line.
      { id: 'guard_x', a: [-0.05, g, 0], b: [0.05, g, 0], width_px: 2, material: M('brass'), layer_priority: 7, depth_test: true },
      { id: 'guard_z', a: [0, g, -0.05], b: [0, g, 0.05], width_px: 2, material: M('brass'), layer_priority: 7, depth_test: true },
    ],
    emission: [{ id: 'edge', kind: 'core_segment', a: [0, g + 0.06, 0], b: [0, KATANA.tip_y - 0.03, 0], core_width_px: 1, halo_radius_px: 2, intensity: 0.7, material: M('moon_steel') }],
    smear: { subframes: 8, trail: [[0, g + 0.14, 0], [0, KATANA.tip_y, 0]], arc_bias_px: 1.5, max_width_px: 15, material: M('moon_steel') },
    tip: [0, KATANA.tip_y, 0],
    occlusion_group: OCCLUSION_GROUP.weapon,
  };
  assertValid(WeaponSpec, w, w.id);
  return w;
}

function sheath(preset: RigPreset): WeaponSpec {
  const s = socketOf(preset, SOCKET.scabbard);
  const L = SCABBARD.length;
  const r = SCABBARD.radii[0];
  const w: WeaponSpec = {
    id: 'shinobi_sheath',
    socket: { bone: s.bone, pos: s.pos, rot: s.rot },
    crystals: [],
    shafts: [
      { id: 'mouth', a: [-r * 0.9, 0.006, 0], b: [r * 0.9, 0.006, 0], width_px: 2, material: M('brass'), layer_priority: 7, depth_test: true },
      { id: 'cord', a: [-r, L * 0.22, 0], b: [r, L * 0.22, 0], width_px: 1, material: M('scarf_crimson'), layer_priority: 7, depth_test: true },
      { id: 'end_cap', a: [0, L * 0.93, 0], b: [0, L, 0], width_px: 2, material: M('brass'), layer_priority: 7, depth_test: true },
    ],
    emission: [],
    tip: [0, L, 0],
    occlusion_group: OCCLUSION_GROUP.attachment,
  };
  assertValid(WeaponSpec, w, w.id);
  return w;
}

function kunai(id: string, socket: WeaponSpec['socket']): WeaponSpec {
  const w: WeaponSpec = {
    id,
    socket,
    crystals: [
      { id: 'leaf', kind: 'blade', a: [0, 0.035, 0], b: [0, 0.235, 0], half_width_m: 0.036, half_depth_m: 0.009, sides: 4, material: M('dagger_iron') },
      { id: 'ring', kind: 'sphere', a: [0, -0.085, 0], b: [0, -0.085, 0], half_width_m: 0.024, half_depth_m: 0.024, sides: 6, material: M('dagger_iron') },
    ],
    shafts: [{ id: 'handle', a: [0, -0.065, 0], b: [0, 0.04, 0], width_px: 1, material: M('scarf_crimson'), layer_priority: 6, depth_test: true }],
    emission: [{ id: 'glint', kind: 'core_segment', a: [0, 0.06, 0], b: [0, 0.22, 0], core_width_px: 1, halo_radius_px: 1.5, intensity: 0.55, material: M('dagger_iron') }],
    tip: [0, 0.235, 0],
    occlusion_group: OCCLUSION_GROUP.weapon_b,
  };
  assertValid(WeaponSpec, w, id);
  return w;
}

export function shinobiArsenal(preset: RigPreset): ShinobiArsenal {
  const k = katana(preset);
  const rest = socketOf(preset, SOCKET.katana_rest);
  // Re-socketed, not redrawn: the blade is inside the lacquer, so the resting spec carries only the hilt.
  const { smear: _smear, ...hilt } = k;
  const katanaSheathed: WeaponSpec = { ...hilt, id: 'shinobi_katana_sheathed', socket: { bone: rest.bone, pos: rest.pos, rot: rest.rot }, crystals: [], shafts: k.shafts.filter((x) => x.id !== 'spine'), emission: [] };
  assertValid(WeaponSpec, katanaSheathed, katanaSheathed.id);
  const l = socketOf(preset, SOCKET.weapon_l);
  const projectiles: WeaponSpec[] = [];
  for (let i = 0; i < KUNAI_COUNT; i++) projectiles.push(kunai(`shinobi_kunai_flight_${i}`, { bone: `Kunai_${i}`, pos: [0, 0, 0], rot: QI }));
  return { katana: k, katanaSheathed, sheath: sheath(preset), kunai: kunai('shinobi_kunai', { bone: l.bone, pos: l.pos, rot: l.rot }), projectiles };
}

/** Where each dagger of the fan is at a tick: null before the release. */
export interface KunaiFlight {
  /** A PosedRigTrack-shaped carrier whose bones are the daggers (`Kunai_i`), one transform per tick. */
  track: PosedRigTrack;
  release_tick: number;
  /** World path start of each dagger (the off-hand socket at the release). */
  origin: Vec3;
  dirs: Vec3[];
  /** Dagger tip positions per tick (n_ticks * count * 3), for trails and hitboxes. */
  tips: Float64Array;
}

/**
 * The projectile fan. At the release tick the daggers leave the off-hand socket's world
 * transform; each then flies a straight 3D ray (plus gravity) spread in a fan about `aim`
 * around the fan axis. Their per-tick transforms are written into a PosedRigTrack-shaped
 * carrier, so `appendWeaponEx` draws a flying dagger through the same single-socket path as a
 * held one. Before the release the daggers sit at the hand (and are not drawn).
 */
export function kunaiFlight(body: PosedRigTrack, hand: WeaponSpec, release_tick: number, aim: Vec3, fanAxis: Vec3, speed = KUNAI_SPEED): KunaiFlight {
  const n = body.n_ticks;
  const bones: string[] = [];
  for (let i = 0; i < KUNAI_COUNT; i++) bones.push(`Kunai_${i}`);
  const pos = new Float64Array(n * KUNAI_COUNT * 3);
  const rot = new Float64Array(n * KUNAI_COUNT * 4);
  const tips = new Float64Array(n * KUNAI_COUNT * 3);
  const at: BoneXf = weaponXf(hand, body, release_tick);
  const a = vNormalize(aim);
  const axis = vNormalize(fanAxis);
  // In-plane perpendicular of the aim: rotating `a` about `axis` by theta is a cos + (axis x a) sin.
  const perp: Vec3 = [axis[1] * a[2] - axis[2] * a[1], axis[2] * a[0] - axis[0] * a[2], axis[0] * a[1] - axis[1] * a[0]];
  const dirs: Vec3[] = [];
  for (let i = 0; i < KUNAI_COUNT; i++) {
    const th = (i - (KUNAI_COUNT - 1) / 2) * KUNAI_FAN_DEG * DEG2RAD;
    dirs.push(vNormalize(vAdd(vScale(a, cos(th)), vScale(perp, sin(th)))));
  }
  const g = -9.81;
  const tip = hand.tip as Vec3;
  for (let t = 0; t < n; t++) {
    const dt = t <= release_tick ? 0 : ((t - release_tick) * body.tick_ms) / 1000;
    for (let i = 0; i < KUNAI_COUNT; i++) {
      const p = vAddScaled(at.pos, dirs[i], speed * dt);
      p[1] += 0.5 * g * dt * dt * 0.35;
      // Point along the velocity; the flat of the leaf faces the fan axis so the fan reads from the side.
      const v: Vec3 = [dirs[i][0] * speed, dirs[i][1] * speed + g * dt * 0.35, dirs[i][2] * speed];
      const q: Quat = qAim(v, axis);
      const o = t * KUNAI_COUNT + i;
      pos.set(p, o * 3);
      rot.set(q, o * 4);
      tips.set(vAdd(p, qRotate(q, tip)), o * 3);
    }
  }
  const track: PosedRigTrack = { clip_id: body.clip_id, preset_id: body.preset_id, periodic: false, period_ms: body.period_ms, tick_ms: body.tick_ms, n_ticks: n, bones, pos, rot, key_ticks: [...body.key_ticks], nominal_velocity: [0, 0, 0], capsules: [] };
  return { track, release_tick, origin: at.pos, dirs, tips };
}
