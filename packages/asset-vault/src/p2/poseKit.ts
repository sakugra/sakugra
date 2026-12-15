/**
 * Pose authoring kit for the shinobi states: thin helpers over rig-core's `Poser` (forward
 * kinematics, analytic two-bone IK, weapon aiming through a socket). Distances are metres at
 * adult scale against the standing body and are scaled by the preset's leg length; the root
 * moves in whole texels. All trigonometry is detMath (`sin`, `cos`) so a pose hashes the same
 * on every runtime. Nothing here knows about a camera or a direction.
 */
import { DEG2RAD, cos, qConj, qMul, qRotate, sin, vAdd, vNormalize, vSub, type Quat, type RigPreset, type Vec3 } from '@sakugra/contracts';
import { FOOT_PITCH_DEG, Poser, qAim, qChain, rx, ry, rz, type KeyFlags, type PosedKey, type Side } from '@sakugra/rig-core';
import { SOCKET, socketOf, type SocketXf } from './rig.ts';

export interface Dims {
  /** Size against the engine's adult base (leg length ratio). */
  k: number;
  mpt: number;
  hipX: number;
  ankleY: number;
  footLen: number;
  hipY: number;
  shoulderY: number;
  shoulderX: number;
}

/** Everything a pose needs to know about the rig's sockets. */
export interface Kit {
  preset: RigPreset;
  d: Dims;
  handR: SocketXf;
  handL: SocketXf;
  scabbard: SocketXf;
  rest: SocketXf;
}

export function makeKit(preset: RigPreset): Kit {
  const p = new Poser(preset);
  const len = (n: string): number => preset.skeleton.bones.find((b) => b.name === n)!.length;
  const ank = p.wpos('LeftFoot');
  const sh = p.wpos('LeftUpperArm');
  const d: Dims = { k: (len('LeftUpperLeg') + len('LeftLowerLeg')) / 0.86, mpt: preset.metres_per_texel, hipX: ank[0], ankleY: ank[1], footLen: len('LeftFoot'), hipY: p.wpos('Hips')[1], shoulderY: sh[1], shoulderX: sh[0] };
  return { preset, d, handR: socketOf(preset, SOCKET.weapon_r), handL: socketOf(preset, SOCKET.weapon_l), scabbard: socketOf(preset, SOCKET.scabbard), rest: socketOf(preset, SOCKET.katana_rest) };
}

export const sgn = (s: Side): number => (s === 'Left' ? 1 : -1);

export interface FootSpec {
  /** Ankle forward offset for a flat foot. */
  z: number;
  /** Extra stance width (outward). */
  x?: number;
  lift?: number;
  /** > 0 raises the heel about the ball of the foot; < 0 lifts the toes about the heel. */
  pitch?: number;
  yaw?: number;
  pole?: Vec3;
  /** The foot is in the air: an out-of-reach target does not pull the pelvis down. */
  free?: boolean;
}

export function plantFoot(p: Poser, d: Dims, side: Side, f: FootSpec): boolean {
  const pitch = f.pitch ?? 0;
  let ankle: Vec3 = [sgn(side) * (d.hipX + (f.x ?? 0) * d.k) + p.root[0], d.ankleY + (f.lift ?? 0) * d.k, f.z * d.k + p.root[2]];
  if (pitch > 0) {
    const a0 = FOOT_PITCH_DEG * DEG2RAD;
    const a1 = (FOOT_PITCH_DEG - pitch) * DEG2RAD;
    ankle = [ankle[0], ankle[1] + d.footLen * (cos(a1) - cos(a0)), ankle[2] + d.footLen * (sin(a0) - sin(a1))];
  }
  const r = p.legIK(side, ankle, { pitch_deg: pitch, yaw_deg: f.yaw ?? sgn(side) * 7, pole: f.pole });
  return !r.clamped;
}

/** Put the pelvis at `y` texels (or lower, until both planted legs reach) and plant the feet. */
export function stand(p: Poser, d: Dims, y: number, l: FootSpec, r: FootSpec, x = 0, z = 0): void {
  for (let yy = y; yy > y - 16; yy--) {
    p.setRootTexels([x, yy, z]);
    const a = plantFoot(p, d, 'Left', l);
    const b = plantFoot(p, d, 'Right', r);
    if ((a || l.free) && (b || r.free)) return;
  }
}

/** Texels for a drop given in metres at adult scale (at least one texel when non-zero). */
export const tex = (d: Dims, m: number): number => (m === 0 ? 0 : Math.sign(m) * Math.max(1, Math.floor((Math.abs(m) * d.k) / d.mpt + 0.5)));

export function torso(p: Poser, pitch: number, yaw = 0, roll = 0): void {
  const q = qChain(ry(yaw / 3), rx(pitch / 3), rz(roll / 3));
  p.set('Spine', q).set('Chest', q).set('UpperChest', q);
}

export function head(p: Poser, pitch: number, yaw = 0, roll = 0): void {
  const q = qChain(ry(yaw * 0.5), rx(pitch * 0.5), rz(roll * 0.5));
  p.set('Neck', q).set('Head', q);
}

/** Forward-kinematic arm: swing forward (+) or back (-), abduct out, bend the elbow. */
export function armFK(p: Poser, s: Side, swing: number, abduct: number, bend: number, twist = 0, pronate = 0): void {
  p.set(`${s}UpperArm`, qChain(rz(sgn(s) * abduct), rx(swing), ry(sgn(s) * twist)));
  p.set(`${s}LowerArm`, qChain(rx(bend), ry(pronate)));
  p.set(`${s}Hand`, rx(8));
}

/** A point given in adult-scale metres against the standing body, following the root. */
export const at = (p: Poser, d: Dims, v: Vec3): Vec3 => [v[0] * d.k + p.root[0], v[1] * d.k + p.root[1], v[2] * d.k + p.root[2]];

/**
 * A leg in the air: the ankle is given relative to its own hip joint (adult-scale metres,
 * x outward), so the pose is independent of the root height. `pitch` > 0 points the toes.
 */
export function airLeg(p: Poser, d: Dims, side: Side, rel: Vec3, o: { pole?: Vec3; pitch?: number; yaw?: number } = {}): void {
  const hip = p.wpos(`${side}UpperLeg`);
  p.legIK(side, [hip[0] + sgn(side) * rel[0] * d.k, hip[1] + rel[1] * d.k, hip[2] + rel[2] * d.k], { pole: o.pole ?? [sgn(side) * 0.1, 0, 1], pitch_deg: o.pitch ?? 30, yaw_deg: o.yaw ?? sgn(side) * 6, toes_flat: false });
}

/** A knee on the ground under the hip, shin laid back along the floor. */
export function kneel(p: Poser, d: Dims, side: Side, back = 0.46, out = 0): void {
  const hip = p.wpos(`${side}UpperLeg`);
  p.legIK(side, [hip[0] + sgn(side) * out * d.k, d.ankleY * 0.7, hip[2] - back * d.k], { pole: [0, -1, 0.25], pitch_deg: 140, toes_flat: false });
}

/**
 * Put a hand so that its weapon socket sits exactly on `grip` (world) with the socket's +Y
 * along `dir` and its +Z toward `flat`. Solving the hand's world rotation first and backing
 * the wrist off by the rotated socket offset makes the contact exact, so a weapon that
 * changes socket between two keys (sheath to hand) does not jump.
 */
export function gripAt(p: Poser, side: Side, sock: SocketXf, grip: Vec3, dir: Vec3, flat: Vec3, pole?: Vec3): void {
  const handWorld: Quat = qMul(qAim(vNormalize(dir), flat), qConj(sock.rot));
  const wrist = vSub(grip, qRotate(handWorld, sock.pos));
  p.armIK(side, wrist, pole);
  p.setWorldRot(`${side}Hand`, handWorld);
}

export interface Grip {
  /** Grip centre (the socket origin), adult-scale metres against the standing body. */
  hand: Vec3;
  /** Blade direction and the normal of its flat, world. */
  dir: Vec3;
  flat?: Vec3;
  /** The left hand closes on the pommel end of the grip. */
  two?: boolean;
  pole?: Vec3;
}

/** The drawn katana in the right hand (optionally two-handed). */
export function holdKatana(p: Poser, kit: Kit, g: Grip): void {
  const dir = vNormalize(g.dir);
  const flat = g.flat ?? [1, 0, 0];
  gripAt(p, 'Right', kit.handR, at(p, kit.d, g.hand), dir, flat, g.pole);
  if (g.two) {
    const hand = p.point('RightHand', kit.handR.pos);
    gripAt(p, 'Left', kit.handL, [hand[0] - dir[0] * 0.115 * kit.d.k, hand[1] - dir[1] * 0.115 * kit.d.k, hand[2] - dir[2] * 0.115 * kit.d.k], dir, flat, [0.6, -0.7, -0.4]);
  }
}

/** World frame of a pelvis socket in the current pose. */
export function socketWorld(p: Poser, s: SocketXf): { pos: Vec3; rot: Quat } {
  return { pos: p.point(s.bone, s.pos), rot: qMul(p.wrot(s.bone), s.rot) };
}

/** Right hand closed on the hilt of the sheathed katana (`slide` metres drawn out along the sheath). */
export function handOnHilt(p: Poser, kit: Kit, slide = 0): void {
  const w = socketWorld(p, kit.rest);
  const axis = qRotate(w.rot, [0, 1, 0]);
  gripAt(p, 'Right', kit.handR, vAdd(w.pos, [-axis[0] * slide, -axis[1] * slide, -axis[2] * slide]), axis, qRotate(w.rot, [0, 0, 1]), [-0.7, -0.6, 0.1]);
}

/** Left hand cupping the scabbard just behind its mouth, thumb on the guard. */
export function handOnSheath(p: Poser, kit: Kit): void {
  const w = socketWorld(p, kit.scabbard);
  const axis = qRotate(w.rot, [0, 1, 0]);
  const out = qRotate(w.rot, [0, 0, 1]);
  const hold = vAdd(w.pos, [axis[0] * 0.07 + out[0] * 0.03, axis[1] * 0.07 + out[1] * 0.03, axis[2] * 0.07 + out[2] * 0.03]);
  // The fist wraps the sheath: its socket axis lies along the sheath, pointing at the mouth.
  gripAt(p, 'Left', kit.handL, hold, [-axis[0], -axis[1], -axis[2]], out, [0.8, -0.4, -0.5]);
}

/** A throwing dagger in the left hand. */
export function holdKunai(p: Poser, kit: Kit, hand: Vec3, dir: Vec3, flat: Vec3 = [1, 0, 0], pole?: Vec3): void {
  gripAt(p, 'Left', kit.handL, at(p, kit.d, hand), dir, flat, pole);
}

/** Close a key: solve the arms, couple the clavicles to the arm elevation, then re-solve the contacts. */
export function finish(p: Poser, arms: () => void, flags: Partial<KeyFlags> = {}): PosedKey {
  arms();
  p.coupleClavicles();
  arms();
  return p.key(flags);
}

/** A blade direction in the plane spanned by `v` (angle 0) and `f` (angle 90), degrees. */
export function arc(v: Vec3, f: Vec3, deg: number): Vec3 {
  const a = deg * DEG2RAD;
  return [v[0] * cos(a) + f[0] * sin(a), v[1] * cos(a) + f[1] * sin(a), v[2] * cos(a) + f[2] * sin(a)];
}
