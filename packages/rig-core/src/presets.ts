/**
 * The Sakugra cast: nine RigPresets at the shared metres_per_texel (0.026), each a
 * BodyShape plus texel-budgeted attire. `CAST_PRESETS[id]()` returns the contract RigPreset;
 * `castExtras(id)` returns the shell, attachment and glow geometry the contract's
 * AttireLayer cannot carry yet (see PROPOSED_CONTRACT_DELTA.md).
 */
import {
  DEG2RAD,
  OCCLUSION_GROUP,
  PART_CLASS,
  RAMP_SPECS,
  RigPreset,
  Xoshiro128,
  assertValid,
  cos,
  materialId,
  sin,
  type AttireLayer,
  type Quat,
  type RampSpec,
  type TubeSpec,
  type Vec3,
} from '@sakugra/contracts';
import { uAt, type AttachmentSpec, type RigExtras, type ShellParams } from './attire.ts';
import { FRAME_B_PLUS, PART, buildHumanoid, humanoidDims, type BodyShape } from './humanoid.ts';
import { QI, qChain, rx, ry, rz } from './mathx.ts';

export const CAST_IDS = ['hero_vagabond', 'hero_child', 'hero_youth', 'sage_human', 'hero_cloak', 'scout', 'smith', 'water_wraith', 'plate_armor_set'] as const;
export type CastId = (typeof CAST_IDS)[number];

/** A point light a body carries in its own right (drowned eyes), exported to the `_e` sheet. */
export interface GlowSpec {
  id: string;
  bone: string;
  pos: Vec3;
  radius_px: number;
  intensity: number;
  material: number;
}

export interface CastExtras extends RigExtras {
  glows: GlowSpec[];
  shape: BodyShape;
}

export interface CastRig {
  preset: RigPreset;
  extras: CastExtras;
}

type At = [bone: string, s: number];

/** Dresses a bare humanoid: every helper appends a contract layer and, where needed, its extra geometry. */
class Tailor {
  readonly preset: RigPreset;
  readonly ramps: RampSpec;
  readonly extras: CastExtras;
  constructor(preset: RigPreset, shape: BodyShape) {
    this.preset = preset;
    this.ramps = RAMP_SPECS[preset.ramp_spec];
    this.extras = { shells: [], attachments: [], glows: [], shape };
  }
  mat(name: string): number {
    return materialId(this.ramps, name);
  }
  tube(id: string): TubeSpec {
    const t = this.preset.tubes.find((x) => x.id === id);
    if (!t) throw new Error(`no tube ${id}`);
    return t;
  }
  private bone(tubeId: string, generic: string): string {
    if (tubeId === 'trunk') return generic;
    return (tubeId.endsWith('_l') ? 'Left' : 'Right') + generic;
  }
  /** Paint a band between two (bone, s) stations on one or more tubes. Limb bones are given without the side. */
  paint(id: string, tubes: string[], from: At, to: At, material: string, priority: number, theta?: [number, number]): this {
    for (const tid of tubes) {
      const t = this.tube(tid);
      const layer: AttireLayer = {
        id: tubes.length > 1 ? `${id}_${tid}` : id,
        kind: 'paint',
        tube: tid,
        material: this.mat(material),
        u_range: [uAt(this.preset, t, this.bone(tid, from[0]), from[1]), uAt(this.preset, t, this.bone(tid, to[0]), to[1])],
        ...(theta ? { theta_range_deg: theta } : {}),
        layer_priority: priority,
      };
      this.preset.layers.push(layer);
    }
    return this;
  }
  /** A shell on the trunk from `skirt_m` below the pelvis up to `top`. */
  shell(id: string, top: At, material: string, o: { skirt_m: number; flare: number; offset_texels?: number; hem_px?: number; seed?: number; drape?: string[]; rings?: number; part_id?: number; priority?: number }): this {
    const t = this.tube('trunk');
    const len = this.preset.skeleton.bones.reduce((a, b) => (['Hips', 'Spine', 'Chest', 'UpperChest', 'Neck', 'Head'].includes(b.name) ? a + b.length : a), 0);
    this.preset.layers.push({
      id,
      kind: 'shell',
      tube: 'trunk',
      material: this.mat(material),
      u_range: [-o.skirt_m / len, uAt(this.preset, t, top[0], top[1])],
      offset_texels: o.offset_texels ?? 0.8,
      hem_noise_px: o.hem_px ?? 0,
      layer_priority: o.priority ?? 2,
      part_class: PART_CLASS.attire,
      seed: o.seed ?? 7,
    });
    const p: ShellParams = { id, skirt_m: o.skirt_m, skirt_flare: o.flare, skirt_rings: o.rings ?? 3, drape_over: o.drape ?? ['thigh_l', 'thigh_r'], part_id: o.part_id ?? PART.shell };
    this.extras.shells.push(p);
    return this;
  }
  attach(a: Omit<AttachmentSpec, 'material' | 'rot' | 'cut_y' | 'occlusion_group' | 'part_class' | 'part_id' | 'layer_priority'> & { material: string; rot?: Quat; cut_y?: number; occlusion_group?: number; part_class?: number; part_id?: number; layer_priority?: number }): this {
    this.preset.layers.push({ id: a.id, kind: 'attachment', bone: a.bone, material: this.mat(a.material), layer_priority: a.layer_priority ?? 4, part_class: a.part_class ?? PART_CLASS.hair });
    this.extras.attachments.push({
      id: a.id,
      bone: a.bone,
      shape: a.shape,
      pos: a.pos,
      rot: a.rot ?? QI,
      size: a.size,
      cut_y: a.cut_y ?? -1,
      material: this.mat(a.material),
      occlusion_group: a.occlusion_group ?? OCCLUSION_GROUP.hair,
      part_class: a.part_class ?? PART_CLASS.hair,
      part_id: a.part_id ?? PART.hair,
      layer_priority: a.layer_priority ?? 4,
    });
    return this;
  }
  /** Anatomy line on the trunk between loft stations, theta in degrees (90 = front). */
  stroke(id: string, pts: [At, number][], material: string, width = 1): this {
    const t = this.tube('trunk');
    this.preset.strokes.push({ id, tube: 'trunk', points: pts.map(([at, th]) => ({ u: uAt(this.preset, t, at[0], at[1]), theta_deg: th })), width_px: width, material: this.mat(material), layer_priority: 5 });
    return this;
  }
  done(): CastRig {
    assertValid(RigPreset, this.preset, this.preset.id);
    return { preset: this.preset, extras: this.extras };
  }
}

/**
 * Hair B: a tousled crop. A scalp dome tilted back so the hairline sits high on the brow
 * and low on the nape, plus short clumps thrown off it in seeded directions.
 */
function hairB(t: Tailor, shape: BodyShape, material: string, o: { seed: number; length?: number; clumps?: number; nape?: number } = { seed: 11 }): void {
  const h = shape.scale * shape.head;
  const len = o.length ?? 1;
  t.attach({ id: 'hair_scalp', bone: 'Head', shape: 'ellipsoid', pos: [0, 0.16 * h, -0.012 * h], rot: rx(-18), size: [0.118 * h, 0.142 * h, 0.132 * h], cut_y: -0.05, material });
  const rng = new Xoshiro128(o.seed);
  // [azimuth deg (0 = front, 90 = left), elevation of the base on the scalp, lean of the clump off the scalp normal]
  const layout: [number, number, number][] = [
    [-28, 38, 55], [22, 44, 60], [-70, 30, 35], [78, 26, 40], [0, 78, 20], [-125, 40, 30], [140, 46, 28], [180, 18, 50], [-160, 62, 15], [110, 70, 22],
  ];
  const n = Math.min(layout.length, o.clumps ?? layout.length);
  for (let i = 0; i < n; i++) {
    const [az0, el0, lean0] = layout[i];
    const az = az0 + rng.range(-9, 9);
    const el = el0 + rng.range(-6, 6);
    const lean = lean0 + rng.range(-10, 10);
    const front = Math.abs(az0) < 40;
    // Base frame on the scalp: +Y along the scalp normal, then leaned down the head (fringe forward, nape back).
    const rot = qChain(ry(az), rx(90 - el), rx(front ? lean : lean * 0.6), rz(rng.range(-14, 14)));
    const r = 0.097 * h;
    // detMath trig, so a preset hashes the same on every runtime.
    const ce = cos(el * DEG2RAD), se = sin(el * DEG2RAD), ca = cos(az * DEG2RAD), sa = sin(az * DEG2RAD);
    const pos: Vec3 = [1.1 * r * ce * sa, 0.16 * h + 0.125 * h * se, -0.012 * h + r * 1.22 * ce * ca];
    const big = rng.range(0.85, 1.15);
    // Clumps on the crown lie short, so the hair stays a cap and never a crest.
    const crown = el0 >= 60 ? 0.4 : 1;
    t.attach({ id: `hair_clump_${i}`, bone: 'Head', shape: 'cone', pos, rot, size: [0.034 * h * big, (front ? 0.075 : 0.09) * h * len * big * crown, 0.03 * h * big], material });
  }
  if (o.nape) t.attach({ id: 'hair_nape', bone: 'Head', shape: 'ellipsoid', pos: [0, 0.07 * h, -0.075 * h], size: [0.075 * h, 0.09 * h * o.nape, 0.05 * h], material });
}

const TRUNK = ['trunk'];
const ARMS = ['arm_l', 'arm_r'];
const LEGS = ['leg_l', 'leg_r'];

function heroBody(id: string, shape: BodyShape, cell: [number, number]): Tailor {
  return new Tailor(buildHumanoid({ id, shape, ramp_spec: 'hero', materials: { skin: 'skin' }, cell }), shape);
}

function face(t: Tailor, brow: string): void {
  // Brow/eye socket shadow wrapped around the outer orbital ridge (42..72 and 108..138 deg) so
  // east/west profiles show a crisp 3-texel brow/eye socket while even 64x64 / 80x80 front views keep a clean nasal bridge gap between the two eyes!
  t.stroke('eye_l', [[['Head', 0.53], 42], [['Head', 0.5], 58], [['Head', 0.5], 72]], brow)
    .stroke('eye_r', [[['Head', 0.5], 108], [['Head', 0.5], 122], [['Head', 0.53], 138]], brow);
}

function heroVagabond(): CastRig {
  const shape = FRAME_B_PLUS;
  const t = heroBody('hero_vagabond', shape, [96, 96]);
  t.paint('trousers', LEGS, ['UpperLeg', 0], ['LowerLeg', 0.34], 'leather', 1)
    .paint('shin_wraps', LEGS, ['LowerLeg', 0.34], ['LowerLeg', 0.52], 'leather', 2)
    .paint('ankle_tie', LEGS, ['LowerLeg', 0.52], ['LowerLeg', 0.76], 'cloth_ash', 2)
    .paint('boots', LEGS, ['LowerLeg', 0.76], ['Toes', 0.95], 'boot_dark', 3)
    .paint('forearm_wraps', ARMS, ['LowerArm', 0.32], ['LowerArm', 0.96], 'leather', 2)
    .paint('bicep_tie', ARMS, ['UpperArm', 0.46], ['UpperArm', 0.6], 'scarf_crimson', 2)
    // Option A: the torn charcoal tunic, fitted snugly at the hip (`flare: 0.89`, `skirt_m: 0.092`) so Frame B+ V-taper reads clearly.
    .shell('tunic', ['Neck', 0.12], 'tunic_charcoal', { skirt_m: 0.092, flare: 0.89, offset_texels: 0.8, hem_px: 3, seed: 41 });
  hairB(t, shape, 'hair', { seed: 11 });
  face(t, 'hair');
  // The throat wrap of the crimson scarf reaches up to the jaw base so it clears the deltoids in all 8 directions.
  t.paint('scarf_wrap', TRUNK, ['Neck', 0.12], ['Head', 0.04], 'scarf_crimson', 3);
  // A rope belt: one line right round the waist over the tunic. Without it the tunic reads as a dress.
  // (Stations every 15 degrees: a chord between coarser stations cuts inside the body and is depth-tested away.)
  t.stroke('belt', Array.from({ length: 25 }, (_, i): [At, number] => [['Spine', 0.55], i * 15]), 'leather', 2);
  // Clavicle creases in the open neck, and the pectoral shelf read through the tunic.
  t.stroke('clavicle_l', [[['Neck', 0.02], 58], [['Neck', 0.02], 82]], 'leather')
    .stroke('clavicle_r', [[['Neck', 0.02], 98], [['Neck', 0.02], 122]], 'leather')
    .stroke('pec_l', [[['Chest', 0.86], 50], [['Chest', 0.74], 70], [['Chest', 0.8], 88]], 'boot_dark')
    .stroke('pec_r', [[['Chest', 0.8], 92], [['Chest', 0.74], 110], [['Chest', 0.86], 130]], 'boot_dark');
  return t.done();
}

function heroYoung(id: 'hero_child' | 'hero_youth'): CastRig {
  const child = id === 'hero_child';
  const shape: BodyShape = child
    ? { ...FRAME_B_PLUS, scale: 0.6, head: 1.42, shoulder: 0.8, chest: 0.84, waist: 1.08, hip: 0.98, depth: 1.02, arm: 0.84, leg: 0.92, arm_len: 0.94, leg_len: 0.92, torso_len: 1.02, extremity: 1.2, chest_exponent: 2.4 }
    : { ...FRAME_B_PLUS, scale: 0.735, head: 1.2, shoulder: 0.86, chest: 0.86, waist: 1, hip: 0.96, depth: 0.96, arm: 0.8, leg: 0.9, arm_len: 0.98, leg_len: 1, torso_len: 0.98, extremity: 1.1, chest_exponent: 2.6 };
  const t = heroBody(id, shape, [64, 64]);
  // At this size the tunic is a paint layer: a 0.75 texel shell would be a fifth of the torso.
  t.paint('tunic', TRUNK, ['Hips', -0.42], ['UpperChest', 0.86], child ? 'cloth_ash' : 'tunic_charcoal', 1)
    .paint('breeches', LEGS, ['UpperLeg', 0], ['LowerLeg', 0.08], 'leather', 1);
  if (!child) t.paint('boots', LEGS, ['LowerLeg', 0.7], ['Toes', 0.95], 'boot_dark', 3).paint('wrist_wraps', ARMS, ['LowerArm', 0.7], ['LowerArm', 0.96], 'leather', 2);
  hairB(t, shape, 'hair', { seed: child ? 23 : 17, length: child ? 0.9 : 1 });
  face(t, 'hair');
  return t.done();
}

function sage(): CastRig {
  const shape: BodyShape = { ...FRAME_B_PLUS, scale: 0.92, head: 1.02, shoulder: 0.88, chest: 0.86, waist: 0.96, hip: 0.94, depth: 0.92, arm: 0.78, leg: 0.84, arm_len: 1.02, leg_len: 1, torso_len: 1, extremity: 1, chest_exponent: 2.5 };
  const t = new Tailor(buildHumanoid({ id: 'sage_human', shape, ramp_spec: 'sage', materials: { skin: 'skin' }, cell: [80, 80] }), shape);
  const d = humanoidDims(shape);
  t.paint('sleeves', ARMS, ['UpperArm', 0], ['LowerArm', 0.7], 'robe_violet', 1)
    .paint('cuffs', ARMS, ['LowerArm', 0.7], ['LowerArm', 0.96], 'trim_gold', 2)
    .paint('hose', LEGS, ['UpperLeg', 0], ['LowerLeg', 0.7], 'leather', 1)
    .paint('boots', LEGS, ['LowerLeg', 0.7], ['Toes', 0.95], 'boot_dark', 3)
    // A full-length robe: the skirt hangs to the shins and drapes over thigh and shin.
    .shell('robe', ['Neck', 0.12], 'robe_violet', { skirt_m: d.upper_leg + d.lower_leg * 0.55, flare: 1.28, offset_texels: 0.8, hem_px: 2, seed: 5, drape: ['thigh_l', 'thigh_r', 'shin_l', 'shin_r'], rings: 5 })
    .paint('collar', TRUNK, ['Neck', 0.12], ['Neck', 0.6], 'trim_gold', 2)
    .stroke('robe_stole', [[['UpperChest', 0.85], 90], [['Chest', 0.25], 90], [['Spine', 0.35], 90]], 'trim_gold', 1);
  const hz = shape.scale * shape.head;
  hairB(t, shape, 'hair_silver', { seed: 31, length: 0.92, clumps: 6, nape: 1.75 });
  // Flowing shoulder-length silver locks framing Sage's jaw instead of horizontal side spikes
  t.attach({ id: 'sage_lock_l', bone: 'Head', shape: 'cone', pos: [0.096 * hz, 0.075 * hz, 0.018 * hz], rot: rx(176), size: [0.028 * hz, 0.145 * hz, 0.032 * hz], material: 'hair_silver' })
    .attach({ id: 'sage_lock_r', bone: 'Head', shape: 'cone', pos: [-0.096 * hz, 0.075 * hz, 0.018 * hz], rot: rx(176), size: [0.028 * hz, 0.145 * hz, 0.032 * hz], material: 'hair_silver' });
  face(t, 'leather');
  return t.done();
}

function janeCloak(): CastRig {
  const shape: BodyShape = { ...FRAME_B_PLUS, scale: 0.7, head: 1.24, shoulder: 0.84, chest: 0.82, waist: 0.88, hip: 0.98, depth: 0.94, arm: 0.74, leg: 0.84, arm_len: 0.98, leg_len: 1, torso_len: 0.98, extremity: 1.08, chest_exponent: 2.3 };
  const t = new Tailor(buildHumanoid({ id: 'hero_cloak', shape, ramp_spec: 'jane', materials: { skin: 'skin' }, cell: [64, 64] }), shape);
  const d = humanoidDims(shape);
  const h = shape.scale * shape.head;
  t.paint('hose', LEGS, ['UpperLeg', 0], ['LowerLeg', 0.7], 'leather', 1)
    .paint('boots', LEGS, ['LowerLeg', 0.7], ['Toes', 0.95], 'boot_dark', 3)
    .paint('sleeves', ARMS, ['UpperArm', 0], ['LowerArm', 0.42], 'cloak_green', 1)
    // Hooded ranger cloak: tailored knee-length mantle + waist clasp + sculpted green cowl hood over auburn locks.
    .shell('mantle', ['Neck', 0.18], 'cloak_green', { skirt_m: d.upper_leg * 0.72, flare: 1.15, offset_texels: 0.8, hem_px: 3, seed: 3, rings: 4 })
    .stroke('cloak_belt', Array.from({ length: 25 }, (_, i): [At, number] => [['Spine', 0.55], i * 15]), 'leather', 1)
    .attach({
      id: 'jane_hood',
      bone: 'Head',
      shape: 'ellipsoid',
      pos: [0, 0.155 * h, -0.026 * h],
      rot: rx(-20),
      size: [0.142 * h, 0.158 * h, 0.154 * h],
      cut_y: -0.44,
      material: 'cloak_green',
      occlusion_group: OCCLUSION_GROUP.attachment,
      part_class: PART_CLASS.attire,
      part_id: PART.plate,
    })
    .attach({
      id: 'jane_hood_drape',
      bone: 'Head',
      shape: 'cone',
      pos: [0, 0.065 * h, -0.078 * h],
      rot: rx(162),
      size: [0.118 * h, 0.165 * h, 0.088 * h],
      material: 'cloak_green',
      occlusion_group: OCCLUSION_GROUP.attachment,
      part_class: PART_CLASS.attire,
      part_id: PART.plate + 1,
    });
  hairB(t, shape, 'hair_auburn', { seed: 47, length: 0.95, clumps: 4 });
  face(t, 'leather');
  return t.done();
}

function scout(): CastRig {
  const shape: BodyShape = { ...FRAME_B_PLUS, scale: 0.89, head: 1.04, shoulder: 0.8, chest: 0.84, waist: 0.92, hip: 1.06, depth: 0.96, arm: 0.72, leg: 0.86, arm_len: 0.98, leg_len: 1, torso_len: 1, extremity: 0.96, chest_exponent: 2.4 };
  const t = new Tailor(buildHumanoid({ id: 'scout', shape, ramp_spec: 'scout', materials: { skin: 'skin' }, cell: [80, 80] }), shape);
  const d = humanoidDims(shape);
  t.paint('sleeves', ARMS, ['UpperArm', 0], ['LowerArm', 0.32], 'dress_ochre', 1)
    .paint('shoes', LEGS, ['LowerLeg', 0.95], ['Toes', 0.95], 'leather', 3)
    .shell('dress', ['Chest', 0.55], 'dress_ochre', { skirt_m: d.upper_leg + d.lower_leg * 0.45, flare: 1.45, offset_texels: 0.8, hem_px: 2, seed: 9, drape: ['thigh_l', 'thigh_r', 'shin_l', 'shin_r'], rings: 5 })
    // The ash shawl over the shoulders and upper arms: the dress stops under it, cinched at the waist by an apron sash.
    .paint('shawl', TRUNK, ['Chest', 0.1], ['Neck', 0.12], 'shawl_ash', 4)
    .paint('shawl_arms', ARMS, ['UpperArm', 0], ['UpperArm', 0.6], 'shawl_ash', 4)
    .stroke('apron_sash', Array.from({ length: 25 }, (_, i): [At, number] => [['Spine', 0.56], i * 15]), 'leather', 1);
  hairB(t, shape, 'hair_dark', { seed: 53, length: 0.78, clumps: 6 });
  // Hair bun at the back of the head (proud enough to read clearly in side silhouettes).
  t.attach({ id: 'hair_bun', bone: 'Head', shape: 'ellipsoid', pos: [0, 0.165 * shape.scale * shape.head, -0.132 * shape.scale * shape.head], size: [0.058 * shape.scale, 0.058 * shape.scale, 0.054 * shape.scale], material: 'hair_dark' });
  face(t, 'hair_dark');
  return t.done();
}

function smith(): CastRig {
  const shape: BodyShape = { ...FRAME_B_PLUS, scale: 1.01, head: 0.98, shoulder: 1.06, chest: 1.1, waist: 1.3, hip: 1.14, depth: 1.24, arm: 1.12, leg: 1.12, arm_len: 1, leg_len: 0.97, torso_len: 1.02, extremity: 1.08, chest_exponent: 3 };
  const t = new Tailor(buildHumanoid({ id: 'smith', shape, ramp_spec: 'smith', materials: { skin: 'skin' }, cell: [96, 96] }), shape);
  const d = humanoidDims(shape);
  const h = shape.scale * shape.head;
  t.paint('hose', LEGS, ['UpperLeg', 0], ['LowerLeg', 0.34], 'leather', 1)
    .paint('greaves', LEGS, ['LowerLeg', 0.08], ['LowerLeg', 0.7], 'iron', 2)
    .paint('boots', LEGS, ['LowerLeg', 0.7], ['Toes', 0.95], 'boot_dark', 3)
    .paint('sleeves', ARMS, ['UpperArm', 0], ['LowerArm', 0.32], 'gambeson_rust', 1)
    .paint('vambraces', ARMS, ['LowerArm', 0.32], ['LowerArm', 0.96], 'iron', 2)
    .shell('gambeson', ['Neck', 0.12], 'gambeson_rust', { skirt_m: d.upper_leg * 0.62, flare: 1.14, offset_texels: 0.9, hem_px: 2, seed: 13, rings: 3 })
    // The smith hat: an iron crown and a wide brim.
    // The crown is tall enough to clear the skull cap, so no camera sees scalp through the hat.
    .attach({ id: 'smith_crown', bone: 'Head', shape: 'ellipsoid', pos: [0, 0.17 * h, -0.004 * h], size: [0.115 * h, 0.14 * h, 0.128 * h], cut_y: 0.0, material: 'iron', occlusion_group: OCCLUSION_GROUP.attachment, part_class: PART_CLASS.attire, part_id: PART.plate })
    .attach({ id: 'smith_brim', bone: 'Head', shape: 'ellipsoid', pos: [0, 0.17 * h, -0.004 * h], size: [0.165 * h, 0.03 * h, 0.175 * h], cut_y: -1, material: 'iron', occlusion_group: OCCLUSION_GROUP.attachment, part_class: PART_CLASS.attire, part_id: PART.plate + 1 });
  face(t, 'hair_dark');
  return t.done();
}

function drownedHusk(): CastRig {
  const shape: BodyShape = { ...FRAME_B_PLUS, scale: 0.93, head: 1.02, shoulder: 0.9, chest: 0.84, waist: 0.86, hip: 0.9, depth: 0.9, arm: 0.72, leg: 0.76, arm_len: 1.14, leg_len: 0.98, torso_len: 1.02, extremity: 1.15, chest_exponent: 2.3 };
  // The husk never stands straight: a hunch baked into the rest pose.
  const rest: Record<string, Quat> = { Spine: rx(12), Chest: rx(10), UpperChest: rx(8), Neck: rx(-6), Head: rx(-10) };
  const t = new Tailor(buildHumanoid({ id: 'water_wraith', shape, ramp_spec: 'drowned', materials: { skin: 'husk_pallor' }, cell: [80, 80], rest_pose: rest }), shape);
  const d = humanoidDims(shape);
  const h = shape.scale * shape.head;
  t.shell('rags', ['Chest', 0.9], 'husk_rot', { skirt_m: d.upper_leg * 0.7, flare: 1.1, offset_texels: 0.8, hem_px: 5, seed: 67, rings: 3 })
    .paint('rot_legs', LEGS, ['LowerLeg', 0.34], ['Toes', 0.95], 'husk_rot', 1)
    .paint('rot_arms', ARMS, ['LowerArm', 0.7], ['Hand', 0.95], 'husk_rot', 1);
  // Lank, drowned hair: a few long strands and a wet mat down the nape, not a tousled crop.
  hairB(t, shape, 'husk_rot', { seed: 71, length: 1.5, clumps: 3, nape: 2.2 });
  // The drowned light behind the eyes, chest cavity, and spine.
  t.extras.glows.push(
    { id: 'eye_l', bone: 'Head', pos: [0.034 * h, 0.125 * h, 0.106 * h], radius_px: 2.4, intensity: 0.95, material: t.mat('drown_glow') },
    { id: 'eye_r', bone: 'Head', pos: [-0.034 * h, 0.125 * h, 0.106 * h], radius_px: 2.4, intensity: 0.95, material: t.mat('drown_glow') },
    { id: 'heart', bone: 'UpperChest', pos: [0.02 * shape.scale, 0.05 * shape.scale, 0.095 * shape.scale], radius_px: 3.4, intensity: 0.88, material: t.mat('drown_glow') },
  );
  // The same light leaks out between the shoulder blades, so the husk is lit from behind too
  // (the gate needs light in every cell of the emission sheet, and eyes face only forward).
  const back = Math.max(...t.tube('trunk').rings.filter((r) => r.bone === 'UpperChest').map((r) => r.rz));
  t.extras.glows.push({ id: 'spine', bone: 'UpperChest', pos: [0, 0.07 * shape.scale, -(back + 0.016)], radius_px: 2.8, intensity: 0.88, material: t.mat('drown_glow') });
  return t.done();
}

/** The plate unlock: adult Hero in the full steel set (cuirass and fauld, pauldrons, helm, vambraces, cuisses, greaves). */
function plateArmorSet(): CastRig {
  const shape = FRAME_B_PLUS;
  const t = heroBody('plate_armor_set', shape, [96, 96]);
  const h = shape.scale * shape.head;
  const plate = { occlusion_group: OCCLUSION_GROUP.attachment, part_class: PART_CLASS.attire };
  t.paint('mail', LEGS, ['UpperLeg', 0], ['LowerLeg', 0.08], 'tunic_charcoal', 1)
    .paint('cuisses', LEGS, ['UpperLeg', 0.3], ['UpperLeg', 0.93], 'steel', 2)
    .paint('greaves', LEGS, ['LowerLeg', 0.08], ['LowerLeg', 0.95], 'steel', 2)
    .paint('sabatons', LEGS, ['LowerLeg', 0.95], ['Toes', 0.95], 'steel', 3)
    .paint('mail_arms', ARMS, ['UpperArm', 0], ['LowerArm', 0.1], 'tunic_charcoal', 1)
    .paint('vambraces', ARMS, ['LowerArm', 0.1], ['LowerArm', 0.96], 'steel', 2)
    .paint('gauntlets', ARMS, ['LowerArm', 0.96], ['Hand', 0.95], 'steel', 3)
    .paint('gorget', TRUNK, ['Neck', 0.12], ['Head', 0.05], 'steel', 2)
    .shell('cuirass', ['Neck', 0.12], 'steel', { skirt_m: 0.13, flare: 1.16, offset_texels: 1, hem_px: 0, seed: 1, rings: 2, part_id: PART.plate })
    .attach({ id: 'pauldron_l', bone: 'LeftUpperArm', shape: 'ellipsoid', pos: [0, 0.03, 0], size: [0.085, 0.085, 0.09], cut_y: -0.35, rot: rz(-170), material: 'steel', ...plate, part_id: PART.plate + 1 })
    .attach({ id: 'pauldron_r', bone: 'RightUpperArm', shape: 'ellipsoid', pos: [0, 0.03, 0], size: [0.085, 0.085, 0.09], cut_y: -0.35, rot: rz(170), material: 'steel', ...plate, part_id: PART.plate + 2 })
    // The helm closes over the whole skull (the cap of the head loft tops out near 0.3 h).
    .attach({ id: 'helm', bone: 'Head', shape: 'ellipsoid', pos: [0, 0.155 * h, 0.002 * h], size: [0.116 * h, 0.152 * h, 0.13 * h], cut_y: -0.88, material: 'steel', ...plate, part_id: PART.plate + 3 })
    // A low crimson crest swept back, kept under the top of the 96 cell.
    .attach({ id: 'helm_crest', bone: 'Head', shape: 'cone', pos: [0, 0.285 * h, -0.03 * h], rot: rx(-60), size: [0.02 * h, 0.08 * h, 0.055 * h], material: 'scarf_crimson', ...plate, part_id: PART.plate + 4 })
    // The visor slit: a dark sliver proud of the helm's face (a surface stroke would be buried under the helm).
    .attach({ id: 'helm_visor', bone: 'Head', shape: 'ellipsoid', pos: [0, 0.145 * h, 0.118 * h], size: [0.078 * h, 0.013 * h, 0.022 * h], material: 'boot_dark', ...plate, part_id: PART.plate + 5 });
  return t.done();
}

const BUILDERS: Record<CastId, () => CastRig> = {
  hero_vagabond: heroVagabond,
  hero_child: () => heroYoung('hero_child'),
  hero_youth: () => heroYoung('hero_youth'),
  sage_human: sage,
  hero_cloak: janeCloak,
  scout,
  smith,
  water_wraith: drownedHusk,
  plate_armor_set: plateArmorSet,
};

const built = new Map<string, CastRig>();

/** A cast member's RigPreset together with its extra attire geometry (built once, then shared). */
export function castRig(id: CastId): CastRig {
  let r = built.get(id);
  if (!r) {
    const make = BUILDERS[id];
    if (!make) throw new Error(`unknown cast preset ${id}`);
    r = make();
    built.set(id, r);
  }
  return r;
}

/** The nine cast presets by id; each call returns a fresh, valid contract RigPreset. */
export const CAST_PRESETS: Record<CastId, () => RigPreset> = Object.fromEntries(CAST_IDS.map((id) => [id, (): RigPreset => structuredClone(castRig(id).preset)])) as Record<CastId, () => RigPreset>;

const EMPTY: CastExtras = { shells: [], attachments: [], glows: [], shape: FRAME_B_PLUS };

/**
 * Extra attire geometry for a preset id (empty for presets that are not cast members, e.g. Capsule-Man).
 * `onMissingExtras`, when given, is told the id that could not be resolved; the result is the same empty set.
 */
export function castExtras(presetId: string, onMissingExtras?: (missing: string[]) => void): CastExtras {
  if ((CAST_IDS as readonly string[]).includes(presetId)) return castRig(presetId as CastId).extras;
  onMissingExtras?.([presetId]);
  return EMPTY;
}
