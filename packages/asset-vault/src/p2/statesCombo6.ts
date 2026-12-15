/**
 * Six-state shinobi action combo baked as one continuous 8-direction atlas. All states chain into ONE
 * clip, so cloth is simulated once across every boundary (no reset pop); cloth sees a travelling root
 * (run trails the scarf flat), then travel is subtracted so cells stay in place. Boxes come from part ids,
 * so they are bit-identical under every Style Cartridge.
 */
import { DIRS_8, FrameSceneBuilder, MotionClip, PI, TAU, assertValid, cameraBasis, cos, paletteRgb, projectPoint, qRotate, sin, vNormalize, type CameraSpec, type FrameScene, type Quat, type Vec3 } from '@sakugra/contracts';
import { appendClothPiece, simulateClothSet } from '@sakugra/cloth-sim';
import { DEFAULT_OPTIONS, LOOKS, PART_ACCENT, TRANSPARENT, decideStrokeModes, renderCellWith, type CartridgeGbuffer, type StrokeModes } from '@sakugra/pixel-renderer';
import { Poser, appendCharacter, appendWeaponEx, assembleClip, boneXf, lerp, poseTrack, presetScale, qChain, rx, ry, rz, smearSubframes, smooth, toWorld, weaponXf, type PosedKey, type Side } from '@sakugra/rig-core';
import { clothGeometry, shinobiWardrobe, type WindSpec } from './cloth.ts';
import { SHINOBI_PALETTE, SHINOBI_RAMPS } from './palette.ts';
import { airLeg, arc, armFK, finish, gripAt, handOnHilt, handOnSheath, head, holdKatana, kneel, makeKit, plantFoot, stand, tex, torso, type FootSpec, type Grip, type Kit } from './poseKit.ts';
import { SHINOBI_CELL, shinobiRig } from './rig.ts';
import { DASH, GUARD, READY_L, READY_R, idleBreath, readyArms, runDash } from './statesMove.ts';
import type { KeyMeta, StateKey } from './stateTypes.ts';
import { SHINOBI_PART, SWITCH, shinobiArsenal } from './weapons.ts';

export const ACTION_COMBO_STATES = ['idle', 'walk', 'run', 'attack', 'jump_attack', 'dodge_roll'] as const;
export type ActionComboStateId = (typeof ACTION_COMBO_STATES)[number];

const meta = (phase: KeyMeta['phase'], note: string, o: Partial<KeyMeta> = {}): KeyMeta => ({ phase, katana: 'sheathed', kunai: false, hold: 1, note, ...o });
const drawn = (phase: KeyMeta['phase'], note: string, o: Partial<KeyMeta> = {}): KeyMeta => meta(phase, note, { katana: 'drawn', ...o });
const UP: Vec3 = [0, 1, 0];
const F: Vec3 = [0, 0, 1];
const X: Vec3 = [1, 0, 0];
const FIGHT_L: FootSpec = { z: -0.2, x: 0.05, yaw: 26 };
const FIGHT_R: FootSpec = { z: 0.2, x: 0.04, yaw: -8 };
const LUNGE_L: FootSpec = { z: -0.32, x: 0.06, yaw: 34, pitch: 18 };
const LUNGE_R: FootSpec = { z: 0.34, x: 0.03, yaw: -2 };
const CROUCH_L: FootSpec = { z: -0.14, x: 0.06, yaw: 26, pitch: 20 };
const CROUCH_R: FootSpec = { z: 0.16, x: 0.04, yaw: -4 };

// --- walk (stalk)

/** Purposeful stalk: duty factor 0.6, short stride, crisp heel strike and toe-off. */
export const WALK = { stride: 0.24, stance: 0.6, lift: 0.08, push: 30, heel: -14 } as const;

function walkFoot(ph: number): FootSpec & { contact: boolean } {
  if (ph < WALK.stance) {
    const u = ph / WALK.stance;
    const pitch = u < 0.15 ? WALK.heel * (1 - u / 0.15) : u > 0.75 ? (WALK.push * (u - 0.75)) / 0.25 : 0;
    return { z: WALK.stride * (1 - 2 * u), x: 0.01, pitch, contact: true };
  }
  const u = (ph - WALK.stance) / (1 - WALK.stance);
  return { z: -WALK.stride * cos(PI * u), x: 0.01, lift: WALK.lift * sin(PI * u), pitch: lerp(WALK.push + 5, WALK.heel, smooth(u)), free: true, contact: false };
}

export function walkStalk(kit: Kit): StateKey[] {
  const bob = [-1, 0, 1, 0, -1, 0, 1, 0];
  const out: StateKey[] = [];
  for (let k = 0; k < 8; k++) {
    const ph = k / 8, c = cos(TAU * ph), s = sin(TAU * ph);
    const p = new Poser(kit.preset);
    // Counter-twist: pelvis yaws with the leading leg, shoulders against it.
    p.set('Hips', qChain(ry(6 - 7 * c), rz(2.5 * s), rx(5)));
    torso(p, 7, 10 + 9 * c, -2 * s);
    head(p, -3, -16 - 8 * c);
    const l = walkFoot(ph), r = walkFoot((ph + 0.5) % 1);
    stand(p, kit.d, -tex(kit.d, 0.06) + bob[k], l, r);
    const note = l.contact && r.contact ? 'double support' : l.contact ? (k < 2 ? 'left heel-strike' : 'left stance') : r.contact ? 'right stance' : 'flight';
    out.push({ key: finish(p, () => readyArms(p, kit, 0.3 * s), { contact_l: l.contact, contact_r: r.contact }), meta: meta('loop', note) });
  }
  return out;
}

// --- attack (8-key draw strike)

/** A drawn-blade key: trunk [pitch, yaw], pelvis drop (m), root z (texels), feet, free left arm [swing, abduct, bend]. */
interface Cut extends Grip { t: [number, number]; drop: number; z: number; feet?: [FootSpec, FootSpec]; off?: [number, number, number]; smear?: boolean; hit?: boolean; m: KeyMeta }

function cutKey(kit: Kit, c: Cut): StateKey {
  const p = new Poser(kit.preset);
  p.set('Hips', qChain(ry(c.t[1] * 0.35), rx(c.t[0] * 0.3)));
  torso(p, c.t[0] * 0.7, c.t[1] * 0.65, 0);
  head(p, -c.t[0] * 0.55, -c.t[1] * 0.62);
  const [l, r] = c.feet ?? [FIGHT_L, FIGHT_R];
  stand(p, kit.d, -tex(kit.d, c.drop), l, r, 0, c.z);
  const off = c.off ?? [-12, 16, 46];
  const arms = (): void => {
    if (!c.two) armFK(p, 'Left', off[0], off[1], off[2], -8);
    holdKatana(p, kit, c);
  };
  return { key: finish(p, arms, { contact_l: true, contact_r: true, smear: !!c.smear, hit: !!c.hit }), meta: c.m };
}

/** Right hand closed on (or drawing along) the sheath, left hand turning the scabbard. */
function sheathKey(kit: Kit, drop: number, t: [number, number], slide: number, m: KeyMeta, smear = false): StateKey {
  const p = new Poser(kit.preset);
  p.set('Hips', qChain(ry(10 + t[1] * 0.4), rx(4 + t[0] * 0.3)));
  torso(p, t[0] * 0.7, t[1] * 0.6, 0);
  head(p, -t[0] * 0.6, -18 - t[1] * 0.5);
  stand(p, kit.d, -tex(kit.d, drop), READY_L, READY_R);
  return { key: finish(p, () => { handOnSheath(p, kit); handOnHilt(p, kit, slide); }, { contact_l: true, contact_r: true, smear }), meta: m };
}

export function katanaStrike(kit: Kit): StateKey[] {
  const FLAT: Vec3 = vNormalize([0.15, 0.97, -0.15]);
  const lunge: [FootSpec, FootSpec] = [LUNGE_L, LUNGE_R];
  return [
    sheathKey(kit, 0.2, [18, 28], 0, meta('anticipation', 'coil: hand closes on the hilt, weight sinks', { hold: 2 })),
    sheathKey(kit, 0.21, [16, 34], 0.4, drawn('active', 'draw: 1-frame socket crescent smear'), true),
    cutKey(kit, { hand: [-0.2, 1.2, 0.52], dir: [-0.25, 0.14, 0.96], flat: FLAT, t: [16, -8], drop: 0.21, z: 4, feet: lunge, off: [-50, 24, 28], smear: true, hit: true, m: drawn('impact', 'impact: 2-frame hit-stop', { hold: 2 }) }),
    cutKey(kit, { hand: [-0.46, 1.34, 0.26], dir: [-0.72, 0.5, 0.48], flat: FLAT, t: [10, -34], drop: 0.19, z: 4, feet: lunge, off: [-62, 26, 22], m: drawn('active', 'follow-through, tip rising') }),
    cutKey(kit, { hand: [-0.48, 1.36, 0.22], dir: [-0.74, 0.56, 0.37], flat: FLAT, t: [8, -38], drop: 0.18, z: 3, feet: lunge, off: [-64, 26, 22], m: drawn('hold', 'held finish', { hold: 2 }) }),
    cutKey(kit, { hand: [-0.36, 0.98, 0.24], dir: [-0.4, -0.62, 0.68], flat: [0.8, 0.2, 0.56], t: [8, -16], drop: 0.12, z: 2, off: [-20, 14, 60], m: drawn('recovery', 'flick the blade clean') }),
    cutKey(kit, { hand: [-0.1, 1.2, 0.32], dir: [0.3, 0.6, 0.74], flat: X, t: [6, 14], drop: 0.09, z: 1, m: drawn('recovery', 'gather') }),
    cutKey(kit, { hand: GUARD.hand, dir: GUARD.dir, flat: X, t: [8, 12], drop: 0.07, z: 0, m: drawn('recovery', 'guard') }),
  ];
}

// --- jump_attack (aerial cleave)

interface AirKey { root: [number, number]; hips: number; t: number; h: number; legs: [Vec3, Vec3]; g: Grip; flags?: { smear?: boolean; hit?: boolean }; m: KeyMeta }

export function jumpCleave(kit: Kit): StateKey[] {
  const d = kit.d;
  const CUT_FLAT: Vec3 = vNormalize([0.95, 0.05, 0.3]);
  const out = [cutKey(kit, { hand: [-0.24, 0.88, 0.1], dir: [-0.15, 0.25, -0.95], t: [34, 12], drop: 0.26, z: 0, feet: [CROUCH_L, CROUCH_R], off: [30, 20, 40], m: drawn('anticipation', 'crouch coil, blade trailing low', { hold: 2 }) })];
  const air: AirKey[] = [
    { root: [14, 2], hips: -4, t: 4, h: 4, legs: [[0.04, -0.5, 0.18], [0.04, -0.62, -0.08]], g: { hand: [-0.05, 1.32, 0.18], dir: arc(UP, F, -20), flat: X, two: true }, m: drawn('air', 'rising tuck, both hands lift the blade') },
    { root: [22, 3], hips: -8, t: -8, h: 6, legs: [[0.04, -0.42, 0.24], [0.04, -0.5, 0.1]], g: { hand: [-0.04, 1.56, -0.02], dir: arc(UP, F, -62), flat: X, two: true }, m: drawn('anticipation', 'apex hang, katana overhead', { hold: 2 }) },
    { root: [12, 5], hips: 14, t: 22, h: -10, legs: [[0.04, -0.7, 0.14], [0.04, -0.66, -0.12]], g: { hand: [-0.03, 1.22, 0.5], dir: [-0.3, -0.25, 0.92], flat: CUT_FLAT, two: true }, flags: { smear: true, hit: true }, m: drawn('impact', 'diagonal downward cleave: 1-frame crescent') },
  ];
  for (const a of air) {
    const p = new Poser(kit.preset).setRootTexels([0, a.root[0], a.root[1]]);
    p.set('Hips', rx(a.hips));
    torso(p, a.t, 0);
    head(p, a.h, 0);
    airLeg(p, d, 'Left', a.legs[0], { pitch: 30 });
    airLeg(p, d, 'Right', a.legs[1], { pitch: 44 });
    out.push({ key: finish(p, () => holdKatana(p, kit, a.g), a.flags), meta: a.m });
  }
  out.push(cutKey(kit, { hand: [-0.03, 0.92, 0.5], dir: [-0.35, -0.6, 0.72], flat: CUT_FLAT, two: true, t: [30, 0], drop: 0.3, z: 6, feet: [LUNGE_L, LUNGE_R], smear: true, hit: true, m: drawn('impact', 'landing compression, 2-frame hit-stop', { hold: 2 }) }));
  out.push(cutKey(kit, { hand: [-0.1, 0.96, 0.4], dir: [-0.3, -0.3, 0.9], flat: X, two: true, t: [20, 0], drop: 0.2, z: 5, feet: [LUNGE_L, LUNGE_R], m: drawn('recovery', 'follow-through, tip low') }));
  out.push(cutKey(kit, { hand: [-0.1, 1.1, 0.34], dir: [0.2, 0.5, 0.84], flat: X, t: [10, 8], drop: 0.12, z: 3, m: drawn('recovery', 'rise') }));
  out.push(cutKey(kit, { hand: GUARD.hand, dir: GUARD.dir, flat: X, t: [8, 12], drop: 0.07, z: 1, m: drawn('recovery', 'ready', { hold: 2 }) }));
  return out;
}

// --- dodge_roll (forward shadow-tumble)

/** Standing-body metres turned about the hip by pelvis pitch `R`. */
function bodyPt(p: Poser, kit: Kit, R: Quat, v: Vec3): Vec3 {
  const hip = p.wpos('Hips');
  const k = kit.d.k;
  const w = qRotate(R, [v[0] * k, v[1] * k - kit.d.hipY, v[2] * k]);
  return [hip[0] + w[0], hip[1] + w[1], hip[2] + w[2]];
}

function rollPose(kit: Kit, deg: number, rootY: number, z: number): { p: Poser; arms: () => void } {
  const p = new Poser(kit.preset).setRootTexels([0, rootY, z]);
  const R = rx(deg);
  p.set('Hips', R);
  torso(p, 42, 0);
  head(p, 30, 0);
  // Knees pulled to the chest in the pelvis frame.
  for (const [side, rel] of [['Left', [0.05, -0.2, 0.3]], ['Right', [0.05, -0.26, 0.22]]] as [Side, Vec3][]) {
    const s = side === 'Left' ? 1 : -1;
    const hip = p.wpos(`${side}UpperLeg`);
    const w = qRotate(R, [s * rel[0] * kit.d.k, rel[1] * kit.d.k, rel[2] * kit.d.k]);
    p.legIK(side, [hip[0] + w[0], hip[1] + w[1], hip[2] + w[2]], { pole: qRotate(R, [s * 0.1, 0.2, 1]), pitch_deg: 40, toes_flat: false });
  }
  const arms = (): void => {
    gripAt(p, 'Right', kit.handR, bodyPt(p, kit, R, [-0.16, 1.02, 0.26]), qRotate(R, vNormalize([0.1, -0.3, -0.95])), qRotate(R, X), qRotate(R, [-0.6, -0.6, -0.2]));
    armFK(p, 'Left', 70, 18, 100);
  };
  return { p, arms };
}

export function dodgeRoll(kit: Kit): StateKey[] {
  const d = kit.d;
  const dive: [FootSpec, FootSpec] = [{ z: -0.18, x: 0.05, yaw: 20, pitch: 30 }, { z: 0.22, x: 0.04, yaw: -4 }];
  const out = [cutKey(kit, { hand: [-0.2, 0.86, 0.3], dir: [0.12, -0.25, -0.96], t: [44, 0], drop: 0.3, z: 0, feet: dive, off: [70, 16, 20], m: drawn('anticipation', 'low dive crouch, blade laid back along the forearm') })];
  for (const [deg, z, note] of [[90, 5, 'dive: hips pitched 90'], [180, 9, 'tumble: inverted, tucked tight'], [270, 13, 'roll through: back to the floor']] as const) {
    // Pose at root 0, then drop so the lowest joint grazes the floor.
    const probe = rollPose(kit, deg, 0, z);
    probe.arms();
    let low = Infinity;
    for (const b of kit.preset.skeleton.bones) low = Math.min(low, probe.p.wpos(b.name)[1]);
    low = Math.min(low, probe.p.point('Head', [0, 0.2 * d.k, 0])[1]);
    const y = -Math.floor((low - 0.06 * d.k) / d.mpt + 0.5);
    const { p, arms } = rollPose(kit, deg, y, z);
    out.push({ key: finish(p, arms, { contact_l: false, contact_r: false }), meta: drawn('active', note) });
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, -Math.floor((d.hipY - 0.5 * d.k) / d.mpt + 0.5), 15]);
    p.set('Hips', qChain(ry(-6), rx(8)));
    torso(p, 12, 4);
    head(p, -6, 0);
    plantFoot(p, d, 'Left', { z: 0.3, x: 0.03, yaw: 8 });
    kneel(p, d, 'Right');
    out.push({ key: finish(p, () => { holdKatana(p, kit, { hand: [-0.26, 0.86, 0.36], dir: [0.1, 0.2, 0.97] }); armFK(p, 'Left', -20, 30, 40); }, { contact_l: true, contact_r: false }), meta: drawn('recovery', 'one-knee slide') });
  }
  out.push(cutKey(kit, { hand: [-0.22, 0.98, 0.3], dir: [0.12, 0.4, 0.9], flat: X, t: [14, 10], drop: 0.16, z: 10, m: drawn('recovery', 'spring back') }));
  out.push(cutKey(kit, { hand: GUARD.hand, dir: GUARD.dir, flat: X, t: [10, 12], drop: 0.09, z: 5, m: drawn('recovery', 'land in guard') }));
  out.push(cutKey(kit, { hand: GUARD.hand, dir: GUARD.dir, flat: X, t: [8, 12], drop: 0.07, z: 2, m: drawn('recovery', 'guard', { hold: 2 }) }));
  return out;
}

// --- the chained combo clip

/** Per-state key time (ms per hold unit) and the forward travel each key stands for (adult metres). */
export const ACTION_COMBO_TABLE: Record<ActionComboStateId, { build: (kit: Kit) => StateKey[]; key_ms: number; travel_m: number; climax: number }> = {
  idle: { build: idleBreath, key_ms: 160, travel_m: 0, climax: 1 },
  walk: { build: walkStalk, key_ms: 110, travel_m: (2 * WALK.stride) / (WALK.stance * 8), climax: 2 },
  run: { build: runDash, key_ms: 55, travel_m: (2 * DASH.stride) / (DASH.stance * 8), climax: 2 },
  attack: { build: katanaStrike, key_ms: 45, travel_m: 0, climax: 2 },
  jump_attack: { build: jumpCleave, key_ms: 60, travel_m: 0, climax: 3 },
  dodge_roll: { build: dodgeRoll, key_ms: 55, travel_m: 0, climax: 2 },
};

/** Ambient wind of the whole combo, world m/s (+Z is the way the shinobi faces). */
export const COMBO_WIND: WindSpec = { base: [-0.4, 0, -1.0], curl_amp: 0.5 };

/**
 * One combo key: `key` within its state, `index` in the combo; `travel_texels` is the root travel the cloth
 * saw. Joints (one per bone), katana grip/tip and cloth particles (rows * cols * 3) are in-place world metres.
 */
export interface ComboKey { state: ActionComboStateId; key: number; index: number; meta: KeyMeta; flags: PosedKey['flags']; t_ms: number; hold_ms: number; travel_texels: number; joints: Vec3[]; katana: { grip: Vec3; tip: Vec3 }; cloth: Float64Array[] }

export type PxBox = [number, number, number, number];
export type ComboAnchorId = 'CF_Hand_R' | 'CF_Foot_L' | 'CF_Foot_R';

/**
 * One rendered cell. `gbuffer`: cartridge-ready palette diffuse, camera normals, emission, accent-mapped parts and
 * linear depth (larger = farther); `part`: raw part ids; masks are 255 on cloth/katana/smear and on silhouette/ink.
 */
export interface ComboCell {
  width: number;
  height: number;
  gbuffer: CartridgeGbuffer & { readonly depth: Float32Array; readonly partIds: Uint8Array; readonly normalRgba: Uint8Array; readonly emissionRgba: Uint8Array };
  part: Uint8Array;
  clothSmearMask: Uint8Array;
  contourMask: Uint8Array;
  hurtbox: PxBox;
  hitbox: PxBox | null;
  anchors: Record<ComboAnchorId, [number, number]>;
}

/** `parents[i]` = parent bone (-1 root); `camRays[d]` = unit vector toward camera d; `cell` is memoized per (state, key, dirRow). */
export interface ActionComboAtlas {
  cam: CameraSpec;
  dirs: typeof DIRS_8;
  states: { id: ActionComboStateId; start: number; count: number; climax: number }[];
  keys: ComboKey[];
  bones: string[];
  parents: number[];
  camRays: Vec3[];
  clothPieces: { id: string; rows: number; cols: number }[];
  rgb: Uint8Array;
  keyIndex(state: ActionComboStateId, key: number): number;
  cell(state: ActionComboStateId, key: number, dir: number): ComboCell;
}

const SP = SHINOBI_PART;
/** Hurtbox parts: body, shell, plates (not cloth, sheath, katana, smear). */
const isBody = (p: number): boolean => p > 0 && p < 100;
const isBlade = (p: number): boolean => p === SP.katana || p === SP.smear;

function bbox(part: Uint8Array, w: number, h: number, pick: (p: number) => boolean): PxBox | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let k = 0; k < w * h; k++) {
    if (!pick(part[k])) continue;
    const x = k % w, y = (k - x) / w;
    [x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x), Math.min(y0, y), Math.max(y1, y)];
  }
  return x1 < 0 ? null : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

/** Hurtbox and hitbox measured on a part-id buffer (cartridge-independent by construction). */
export function comboBoxes(part: Uint8Array, w: number, h: number, flags: { hit: boolean; smear: boolean }): { hurtbox: PxBox | null; hitbox: PxBox | null } {
  return { hurtbox: bbox(part, w, h, isBody), hitbox: flags.hit || flags.smear ? bbox(part, w, h, isBlade) : null };
}

/** The bake's 128-texel cell: ground low in the cell so the apex cleave keeps its blade. */
export const COMBO_CAM: CameraSpec = { cell_w: 128, cell_h: 128, origin_px: [64, 104], ground_y_px: 104, metres_per_texel: 0.026, phi_deg: 0 };

let memo: ActionComboAtlas | null = null;

/** Bake (once per process) the continuous 6-state, 8-direction atlas; cells render lazily and are memoized. */
export function bakeActionCombo6Atlas(): ActionComboAtlas {
  if (memo) return memo;
  const rig = shinobiRig(), { preset } = rig, kit = makeKit(preset), arsenal = shinobiArsenal(preset), mpt = preset.metres_per_texel;
  const cam: CameraSpec = { ...COMBO_CAM, metres_per_texel: mpt };
  const states: ActionComboAtlas['states'] = [];
  const all: { state: ActionComboStateId; key: number; sk: StateKey; ms: number; travel: number }[] = [];
  let travel = 0;
  for (const id of ACTION_COMBO_STATES) {
    const spec = ACTION_COMBO_TABLE[id];
    const keys = spec.build(kit);
    states.push({ id, start: all.length, count: keys.length, climax: spec.climax });
    keys.forEach((sk, key) => {
      all.push({ state: id, key, sk, ms: spec.key_ms * sk.meta.hold, travel });
      travel += Math.floor((spec.travel_m * kit.d.k) / mpt + 0.5);
    });
  }
  let t = 0;
  const times = all.map((a) => ((t += a.ms), t - a.ms));
  const mk = (id: string, shift: boolean): MotionClip => {
    const posed = all.map((a) => (shift ? { ...a.sk.key, root_texels: [a.sk.key.root_texels[0], a.sk.key.root_texels[1], a.sk.key.root_texels[2] + a.travel] as [number, number, number] } : a.sk.key));
    const clip = assembleClip(preset, { id, fps: 20, periodic: false, cell: SHINOBI_CELL, rel_durations: all.map((a) => a.sk.meta.hold) }, posed);
    clip.keys.forEach((k, i) => (k.t_ms = times[i]));
    clip.period_ms = t;
    assertValid(MotionClip, clip, id);
    return clip;
  };
  const clip = mk('action_combo6', false);
  const track = poseTrack(preset, clip);
  // Cloth runs once over the travelling track: momentum crosses every boundary.
  const cloth = simulateClothSet(shinobiWardrobe(preset, presetScale(preset), COMBO_WIND), poseTrack(preset, mk('action_combo6_travel', true)), mpt, { settle_ms: 900 });
  const bones = preset.skeleton.bones.map((b) => b.name);
  const parents = preset.skeleton.bones.map((b) => (b.parent === null ? -1 : bones.indexOf(b.parent)));
  const keys: ComboKey[] = all.map((a, i) => {
    const tick = track.key_ticks[i];
    const dz = a.travel * mpt;
    const wx = weaponXf(a.sk.meta.katana === 'drawn' ? arsenal.katana : arsenal.katanaSheathed, track, tick);
    return {
      state: a.state, key: a.key, index: i, meta: a.sk.meta, flags: { ...a.sk.key.flags }, t_ms: times[i], hold_ms: a.ms, travel_texels: a.travel,
      joints: bones.map((b) => boneXf(track, tick, b).pos),
      katana: { grip: wx.pos, tip: toWorld(wx, arsenal.katana.tip as Vec3) },
      cloth: cloth.pieces.map((pc) => {
        const n = pc.spec.rows * pc.spec.cols * 3;
        const out = Float64Array.from(pc.bake.positions.subarray(i * n, (i + 1) * n));
        for (let j = 2; j < n; j += 3) out[j] -= dz;
        return out;
      }),
    };
  });
  const scenes: FrameScene[] = keys.map((k, i) => {
    const tick = track.key_ticks[i];
    const b = new FrameSceneBuilder(i, k.t_ms);
    const drawnBlade = k.meta.katana === 'drawn';
    appendCharacter(b, preset, track, tick, { extras: rig.extras, weapons: [drawnBlade ? arsenal.katana : arsenal.katanaSheathed], smears: k.flags.smear && drawnBlade ? smearSubframes(preset, clip, [arsenal.katana], i) : undefined, t_ms: k.t_ms, noAnchors: true });
    appendWeaponEx(b, arsenal.sheath, track, tick, { partId: SP.sheath, switchBase: SWITCH.sheath, noAnchor: true });
    cloth.pieces.forEach((pc, pi) => appendClothPiece(b, pc.spec, k.cloth[pi], SP.cloth + pi, clothGeometry(pc.spec.id)));
    return b.finish();
  });
  const rgb = paletteRgb(SHINOBI_PALETTE);
  const modes = new Map<number, StrokeModes>();
  const cells = new Map<number, ComboCell>();
  const keyIndex = (state: ActionComboStateId, key: number): number => {
    const s = states.find((x) => x.id === state);
    if (!s || key < 0 || key >= s.count) throw new Error(`no combo key ${state}[${key}]`);
    return s.start + key;
  };
  const render = (i: number, dir: number): ComboCell => {
    if (!modes.has(dir)) modes.set(dir, decideStrokeModes(scenes, cam, dir));
    const c = renderCellWith(scenes[i], cam, dir, LOOKS.sakugra_pixel, SHINOBI_RAMPS, modes.get(dir)!, DEFAULT_OPTIONS);
    const W = cam.cell_w, H = cam.cell_h, N = W * H;
    const g = { width: W, height: H, diffuseRgba: new Uint8Array(N * 4), normalRgba: new Uint8Array(N * 4), emissionRgba: new Uint8Array(N * 4), partIds: new Uint8Array(N), depth: new Float32Array(N) };
    const part = new Uint8Array(N), clothSmearMask = new Uint8Array(N), contourMask = new Uint8Array(N);
    for (let k = 0; k < N; k++) {
      const ix = c.index[k];
      if (ix !== TRANSPARENT) {
        g.diffuseRgba.set([rgb[ix * 3], rgb[ix * 3 + 1], rgb[ix * 3 + 2], 255], k * 4);
        g.normalRgba.set([c.normal[k * 3], c.normal[k * 3 + 1], c.normal[k * 3 + 2], 255], k * 4);
        const p = Math.min(255, Math.max(1, c.part[k]));
        part[k] = p;
        g.partIds[k] = p >= SP.cloth ? PART_ACCENT : p === PART_ACCENT ? 3 : p;
        g.depth[k] = Number.isFinite(c.depth[k]) ? 200 - c.depth[k] : 200;
        if (p >= SP.cloth || isBlade(p)) clothSmearMask[k] = 255;
        const ink = c.kind[k] === 3 || c.kind[k] === 4 || ((c.rule?.[k] ?? 0) & 5) !== 0;
        const x = k % W, y = (k - x) / W;
        const edge = x === 0 || y === 0 || x === W - 1 || y === H - 1 || [-1, 1, -W, W].some((o) => c.index[k + o] === TRANSPARENT);
        if (ink || edge) contourMask[k] = 255;
      }
      const e = c.emission[k];
      if (e !== TRANSPARENT) g.emissionRgba.set([rgb[e * 3], rgb[e * 3 + 1], rgb[e * 3 + 2], 255], k * 4);
    }
    const key = keys[i];
    const boxes = comboBoxes(part, W, H, key.flags);
    const basis = cameraBasis(cam, dir);
    const px = (p: Vec3): [number, number] => {
      const q = projectPoint(cam, basis, p);
      return [Math.floor(q[0]), Math.floor(q[1])];
    };
    const tick = track.key_ticks[i];
    const hand = toWorld(boneXf(track, tick, kit.handR.bone), kit.handR.pos);
    let hitbox = boxes.hitbox;
    if (!hitbox && (key.flags.hit || key.flags.smear)) {
      // Blade hidden behind the body from this camera: use its projected 3D segment.
      const a = px(key.katana.grip), b = px(key.katana.tip);
      hitbox = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]) + 1, Math.abs(a[1] - b[1]) + 1];
    }
    return {
      width: W, height: H, gbuffer: g, part, clothSmearMask, contourMask,
      hurtbox: boxes.hurtbox ?? [0, 0, 0, 0],
      hitbox,
      anchors: { CF_Hand_R: px(hand), CF_Foot_L: px(boneXf(track, tick, 'LeftFoot').pos), CF_Foot_R: px(boneXf(track, tick, 'RightFoot').pos) },
    };
  };
  memo = {
    cam, dirs: DIRS_8, states, keys, bones, parents,
    camRays: DIRS_8.map((_, d) => cameraBasis(cam, d).toward),
    clothPieces: cloth.pieces.map((pc) => ({ id: pc.spec.id, rows: pc.spec.rows, cols: pc.spec.cols })),
    rgb,
    keyIndex,
    cell(state, key, dir) {
      if (!Number.isInteger(dir) || dir < 0 || dir > 7) throw new Error(`dir row ${dir} outside 0..7`);
      const i = keyIndex(state, key);
      const id = i * 8 + dir;
      let c = cells.get(id);
      if (!c) cells.set(id, (c = render(i, dir)));
      return c;
    },
  };
  return memo;
}
