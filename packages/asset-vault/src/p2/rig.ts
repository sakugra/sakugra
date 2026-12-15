/**
 * The Shadow Shinobi rig: one RigPreset on rig-core's welded 5-tube superellipse humanoid
 * (a single trunk loft from pelvis to crown, four limb lofts), dressed with paint layers, one
 * jacket shell and three rigid attachments, plus the project's own 3D sockets.
 *
 * There is no 2D part stacking anywhere: the torso is one tube, so no camera can show a waist
 * or chest cut line, and every limb is welded to a joint ring sweep. The 8 directions are 8
 * orthographic projections of the same 3D scene; nothing is mirrored.
 *
 * Socket law: a socket is `{ bone, pos, rot }` in the bone's frame, declared once here. Weapons
 * and cloth pins read these and nothing else. No per-direction angle table exists in this project.
 */
import { OCCLUSION_GROUP, PART_CLASS, RigPreset, assertValid, qRotate, vAdd, vNormalize, vScale, type AttireLayer, type Quat, type Vec3 } from '@sakugra/contracts';
import { FRAME_B_PLUS, PART, QI, buildHumanoid, qAim, rx, uAt, type AttachmentSpec, type BodyShape, type CastExtras } from '@sakugra/rig-core';
import { M, SHINOBI_RAMP_ID, registerShinobiRamps } from './palette.ts';

export const SHINOBI_ID = 'shadow_shinobi';
/** Every state bakes on the engine's locked 160 cell: one pivot for the whole move set. */
export const SHINOBI_CELL: [number, number] = [160, 160];

/** Lean and long-limbed against the engine's adult base: narrow waist, light arms, long legs. */
export const SHINOBI_SHAPE: BodyShape = {
  ...FRAME_B_PLUS,
  scale: 0.96,
  head: 1.08,
  shoulder: 0.95,
  chest: 0.9,
  waist: 0.86,
  hip: 0.92,
  depth: 1.0,
  arm: 0.88,
  leg: 0.94,
  arm_len: 1.04,
  leg_len: 1.04,
  torso_len: 0.97,
  extremity: 1.04,
  chest_exponent: 2.8,
};

/** Blade and sheath measures, metres at the shinobi's scale. Shared by rig.ts and weapons.ts. */
export const KATANA = {
  /** Guard plane above the grip centre. */
  guard_y: 0.11,
  /** Blade tip above the grip centre. */
  tip_y: 0.83,
  /** Pommel end below the grip centre. */
  pommel_y: -0.15,
  half_width: 0.027,
  half_depth: 0.008,
} as const;

/** Sheath: a cut ellipsoid whose flat mouth sits on `CF_Scabbard` and whose +Y runs to the end cap. */
export const SCABBARD = {
  length: 0.78,
  /** Half extents across the sheath: [edge-to-spine, flat-to-flat]. Both exceed the blade's. */
  radii: [0.036, 0.021] as [number, number],
  /** Ellipsoid cut plane, as a fraction of its half length (see `scabbardAttachment`). */
  cut: -0.6,
} as const;

export const SOCKET = {
  weapon_r: 'CF_Weapon_R',
  weapon_l: 'CF_Weapon_L',
  scarf: 'CF_Scarf',
  scabbard: 'CF_Scabbard',
  katana_rest: 'CF_Katana_Rest',
  obi_knot: 'CF_Obi_Knot',
} as const;

export interface SocketXf {
  bone: string;
  pos: Vec3;
  rot: Quat;
}

export interface ShinobiRig {
  preset: RigPreset;
  extras: CastExtras;
  shape: BodyShape;
}

type At = [bone: string, s: number];
const LEGS = ['leg_l', 'leg_r'];
const ARMS = ['arm_l', 'arm_r'];

/** A named socket of the preset, as plain data. Throws when the rig does not declare it. */
export function socketOf(preset: RigPreset, name: string): SocketXf {
  const s = preset.skeleton.sockets.find((x) => x.name === name);
  if (!s) throw new Error(`${preset.id} has no socket ${name}`);
  return { bone: s.bone, pos: [s.pos[0], s.pos[1], s.pos[2]], rot: [s.rot[0], s.rot[1], s.rot[2], s.rot[3]] };
}

/** The sheath body: a rigid ellipsoid on the pelvis, placed by composing with the scabbard socket in 3D. */
function scabbardAttachment(sock: SocketXf): AttachmentSpec {
  // The ellipsoid keeps local y >= cut * half: the cut plane is the mouth, the far pole the end cap.
  const half = SCABBARD.length / (1 - SCABBARD.cut);
  const centre = vAdd(sock.pos, qRotate(sock.rot, [0, -SCABBARD.cut * half, 0]));
  return {
    id: 'scabbard',
    bone: sock.bone,
    shape: 'ellipsoid',
    pos: centre,
    rot: sock.rot,
    size: [SCABBARD.radii[0], half, SCABBARD.radii[1]],
    cut_y: SCABBARD.cut,
    material: M('lacquer'),
    occlusion_group: OCCLUSION_GROUP.attachment,
    part_class: PART_CLASS.prop,
    part_id: PART.plate,
    layer_priority: 5,
  };
}

function build(): ShinobiRig {
  registerShinobiRamps();
  const shape = SHINOBI_SHAPE;
  const preset = buildHumanoid({ id: SHINOBI_ID, shape, ramp_spec: SHINOBI_RAMP_ID, materials: { skin: 'shadow_wrap', hand: 'skin', foot: 'tabi' }, cell: SHINOBI_CELL });
  const k = shape.scale;
  const t = k * shape.torso_len;
  const hd = k * shape.head;
  const tube = (id: string) => preset.tubes.find((x) => x.id === id)!;
  const side = (tid: string, generic: string): string => (tid === 'trunk' ? generic : (tid.endsWith('_l') ? 'Left' : 'Right') + generic);
  const paint = (id: string, tubes: string[], from: At, to: At, material: string, priority: number, theta?: [number, number]): void => {
    for (const tid of tubes) {
      const layer: AttireLayer = {
        id: tubes.length > 1 ? `${id}_${tid}` : id,
        kind: 'paint',
        tube: tid,
        material: M(material),
        u_range: [uAt(preset, tube(tid), side(tid, from[0]), from[1]), uAt(preset, tube(tid), side(tid, to[0]), to[1])],
        ...(theta ? { theta_range_deg: theta } : {}),
        layer_priority: priority,
      };
      preset.layers.push(layer);
    }
  };
  const stroke = (id: string, pts: [At, number][], material: string, width = 1): void => {
    preset.strokes.push({ id, tube: 'trunk', points: pts.map(([at, th]) => ({ u: uAt(preset, tube('trunk'), at[0], at[1]), theta_deg: th })), width_px: width, material: M(material), layer_priority: 5 });
  };

  // Limbs: indigo sleeves and trousers over the dark under-suit; the wraps are the bare under-suit.
  paint('sleeves', ARMS, ['UpperArm', 0], ['LowerArm', 0.3], 'gi_indigo', 1);
  paint('trousers', LEGS, ['UpperLeg', 0], ['LowerLeg', 0.3], 'gi_indigo', 1);
  paint('wrist_tie', ARMS, ['LowerArm', 0.84], ['LowerArm', 0.96], 'scarf_crimson', 2);
  paint('shin_tie', LEGS, ['LowerLeg', 0.3], ['LowerLeg', 0.4], 'obi_ember', 2);
  // Head: the hood is the under-suit; a flesh band across the eyes (theta 90 = front) and a crimson forehead band.
  paint('eye_band', ['trunk'], ['Head', 0.4], ['Head', 0.6], 'skin', 3, [38, 142]);
  paint('forehead_band', ['trunk'], ['Head', 0.62], ['Head', 0.74], 'scarf_crimson', 3);
  paint('forehead_plate', ['trunk'], ['Head', 0.62], ['Head', 0.74], 'dagger_iron', 4, [62, 118]);
  // The scarf's throat wrap: the cloth streamers are pinned just behind it.
  paint('scarf_wrap', ['trunk'], ['Neck', 0.12], ['Head', 0.06], 'scarf_crimson', 3);

  // The gi jacket: one shell over the single trunk tube, hem flared at the hip and draped over the thighs.
  const trunkLen = preset.skeleton.bones.reduce((a, b) => (['Hips', 'Spine', 'Chest', 'UpperChest', 'Neck', 'Head'].includes(b.name) ? a + b.length : a), 0);
  const skirt = 0.085;
  preset.layers.push({ id: 'gi_jacket', kind: 'shell', tube: 'trunk', material: M('gi_indigo'), u_range: [-skirt / trunkLen, uAt(preset, tube('trunk'), 'Neck', 0.12)], offset_texels: 0.8, hem_noise_px: 2, layer_priority: 2, part_class: PART_CLASS.attire, seed: 29 });

  // Face and sash lines ride the surface. Stations every 15 degrees keep the sash on the body.
  stroke('eye_l', [[['Head', 0.53], 44], [['Head', 0.5], 58], [['Head', 0.5], 72]], 'shadow_wrap');
  stroke('eye_r', [[['Head', 0.5], 108], [['Head', 0.5], 122], [['Head', 0.53], 136]], 'shadow_wrap');
  const ring = (s: number): [At, number][] => Array.from({ length: 25 }, (_, i): [At, number] => [['Spine', s], i * 15]);
  stroke('obi_low', ring(0.3), 'obi_ember', 2);
  stroke('obi_high', ring(0.72), 'obi_ember', 2);
  stroke('lapel_l', [[['UpperChest', 0.8], 70], [['Chest', 0.5], 84], [['Spine', 0.85], 92]], 'shadow_wrap');
  stroke('lapel_r', [[['UpperChest', 0.8], 110], [['Chest', 0.5], 98], [['Spine', 0.85], 92]], 'shadow_wrap');

  // ---- project sockets (bone-local, declared once) ----
  // Scabbard: on the pelvis at the left hip, mouth forward of the hip bone, running back, down and a little out.
  const hipX = 0.142 * k * shape.hip + 0.03;
  const sheathDir = vNormalize([0.1, -0.36, -0.93] as Vec3);
  // +Y = sheath axis; +Z (the blade's flat normal) points out from the hip, so the edge faces up.
  const scabbard: SocketXf = { bone: 'Hips', pos: [hipX, 0.07 * t, 0.07 * k], rot: qAim(sheathDir, [1, 0, 0]) };
  // The sheathed katana: same frame, slid back so its guard closes the mouth.
  const rest: SocketXf = { bone: 'Hips', pos: vAdd(scabbard.pos, vScale(qRotate(scabbard.rot, [0, 1, 0]), -KATANA.guard_y)), rot: scabbard.rot };
  // Obi knot: the small of the back, just clear of the pelvis capsule.
  const knot: SocketXf = { bone: 'Hips', pos: [0, 0.085 * t, -(0.108 * k * shape.depth + 0.022)], rot: QI };
  for (const [name, s] of [[SOCKET.scabbard, scabbard], [SOCKET.katana_rest, rest], [SOCKET.obi_knot, knot]] as const) preset.skeleton.sockets.push({ name, bone: s.bone, pos: s.pos, rot: s.rot });

  const plate = { occlusion_group: OCCLUSION_GROUP.attachment, part_class: PART_CLASS.attire, layer_priority: 4 };
  const extras: CastExtras = {
    shells: [{ id: 'gi_jacket', skirt_m: skirt, skirt_flare: 1.02, skirt_rings: 3, drape_over: ['thigh_l', 'thigh_r'], part_id: PART.shell }],
    attachments: [
      scabbardAttachment(scabbard),
      // The obi knot at the back: the lump the two tails are tied off from.
      { id: 'obi_knot', bone: 'Hips', shape: 'ellipsoid', pos: [knot.pos[0], knot.pos[1], knot.pos[2] + 0.012], rot: QI, size: [0.05 * k, 0.03 * k, 0.026 * k], cut_y: -1, material: M('obi_ember'), ...plate, part_id: PART.plate + 1 },
      // The hood's swept-back peak: breaks the round skull so the head reads in profile.
      { id: 'hood_peak', bone: 'Head', shape: 'cone', pos: [0, 0.2 * hd, -0.07 * hd], rot: rx(-112), size: [0.05 * hd, 0.1 * hd, 0.04 * hd], cut_y: -1, material: M('shadow_wrap'), ...plate, part_id: PART.plate + 2 },
    ],
    glows: [],
    shape,
  };
  assertValid(RigPreset, preset, SHINOBI_ID);
  return { preset, extras, shape };
}

let cached: ShinobiRig | null = null;

/** The rig, built once. The preset is shared: treat it as read-only. */
export function shinobiRig(): ShinobiRig {
  cached ??= build();
  return cached;
}

/** Bone hierarchy as `[bone, parent, length_m]` rows, for the brief and the telemetry notes. */
export function boneTable(preset: RigPreset): [string, string | null, number][] {
  return preset.skeleton.bones.map((b) => [b.name, b.parent, b.length]);
}
