/**
 * Movement and reaction states: idle_breath, run_dash, wall_cling_jump, aerial_kunai_volley,
 * hit_stagger, defeat_kneel. Each evaluator is a pure function of the rig: it returns the
 * posed keys and what each key means in play. detMath only; no camera, no direction.
 */
import { TAU, cos, qRotate, sin, vAdd, type Vec3 } from '@sakugra/contracts';
import { Poser, lerp, qChain, rx, ry, rz, smooth, type Side } from '@sakugra/rig-core';
import { airLeg, armFK, at, finish, gripAt, handOnSheath, head, holdKatana, holdKunai, kneel, plantFoot, socketWorld, stand, tex, torso, type FootSpec, type Kit } from './poseKit.ts';
import type { KeyMeta, StateKey } from './stateTypes.ts';

/** The draw stance: right foot leading, left foot turned out behind. */
export const READY_L: FootSpec = { z: -0.17, x: 0.05, yaw: 30 };
export const READY_R: FootSpec = { z: 0.17, x: 0.03, yaw: -4 };

const meta = (phase: KeyMeta['phase'], note: string, o: Partial<KeyMeta> = {}): KeyMeta => ({ phase, katana: 'sheathed', kunai: false, hold: 1, note, ...o });

/** Right hand hovering over the sheathed hilt, `gap` metres off it. */
export function hoverHilt(p: Poser, kit: Kit, gap: Vec3): void {
  const w = socketWorld(p, kit.rest);
  gripAt(p, 'Right', kit.handR, vAdd(w.pos, gap), qRotate(w.rot, [0, 1, 0]), qRotate(w.rot, [0, 0, 1]), [-0.7, -0.6, 0.1]);
}

/** Sheathed ready arms: left hand on the scabbard, right hand over the hilt. */
export function readyArms(p: Poser, kit: Kit, breath = 0): void {
  handOnSheath(p, kit);
  hoverHilt(p, kit, [-0.1, 0.07 + 0.012 * breath, 0.07]);
}

// ------------------------------------------------------------------ idle_breath

export function idleBreath(kit: Kit): StateKey[] {
  const out: StateKey[] = [];
  // The pelvis sinks a texel on the exhale; chest, shoulders and the hovering hand lead it by a key.
  const bob = [0, 0, -1, -1];
  const breath = [0, 1, 0.6, -0.4];
  for (let k = 0; k < 4; k++) {
    const p = new Poser(kit.preset);
    const b = breath[k];
    p.set('Hips', qChain(ry(10), rx(4)));
    torso(p, 8 - 2.5 * b, 12, 0);
    head(p, -4 + 1.5 * b, -18);
    stand(p, kit.d, -tex(kit.d, 0.07) + bob[k], READY_L, READY_R);
    out.push({ key: finish(p, () => readyArms(p, kit, b), { contact_l: true, contact_r: true }), meta: meta('loop', ['inhale', 'full', 'exhale', 'empty'][k]) });
  }
  return out;
}

// ------------------------------------------------------------------ run_dash

interface Gait {
  stride: number;
  lift: number;
  stance: number;
  drop: number;
  bob: number[];
  lean: number;
  hipYaw: number;
  hipRoll: number;
  spineYaw: number;
  push: number;
  headPitch: number;
}

/** The low dash: long flight phase, trunk thrown forward, both arms trailing behind the body. */
export const DASH: Gait = { stride: 0.4, lift: 0.2, stance: 0.34, drop: 0.1, bob: [-1, -2, 0, 1], lean: 27, hipYaw: 9, hipRoll: 4, spineYaw: 10, push: 42, headPitch: -5 };

function gaitFoot(g: Gait, ph: number): FootSpec & { contact: boolean } {
  if (ph < g.stance) {
    const u = ph / g.stance;
    const pitch = u < 0.15 ? -12 * (1 - u / 0.15) : u > 0.7 ? (g.push * (u - 0.7)) / 0.3 : 0;
    return { z: g.stride * (1 - 2 * u), x: -0.01, pitch, contact: true };
  }
  const u = (ph - g.stance) / (1 - g.stance);
  return { z: -g.stride * cos(Math.PI * u), x: -0.01, lift: g.lift * sin(Math.PI * u), pitch: lerp(g.push + 5, -12, smooth(u)), free: true, contact: false };
}

export function runDash(kit: Kit): StateKey[] {
  const g = DASH;
  const n = 8;
  const out: StateKey[] = [];
  for (let k = 0; k < n; k++) {
    const ph = k / n;
    const c = cos(TAU * ph);
    const s = sin(TAU * ph);
    const p = new Poser(kit.preset);
    p.set('Hips', qChain(ry(-g.hipYaw * c), rz(g.hipRoll * s), rx(g.lean * 0.35)));
    torso(p, g.lean * 0.65, g.hipYaw * c + g.spineYaw * c, -g.hipRoll * s * 0.8);
    head(p, g.headPitch - g.lean * 0.8, -g.spineYaw * c * 0.8);
    const l = gaitFoot(g, ph);
    const r = gaitFoot(g, (ph + 0.5) % 1);
    stand(p, kit.d, -tex(kit.d, g.drop) + g.bob[k % g.bob.length], l, r);
    const arms = (): void => {
      // Arms swept back along the line of the trunk; they counter the hips by a few degrees only.
      armFK(p, 'Left', -40 - 7 * c, 15, 12 + 5 * s, -12);
      armFK(p, 'Right', -36 + 7 * c, 17, 14 - 5 * s, -12);
    };
    out.push({ key: finish(p, arms, { contact_l: l.contact, contact_r: r.contact }), meta: meta('loop', l.contact ? 'left stance' : r.contact ? 'right stance' : 'flight') });
  }
  return out;
}

/** Travel speed the dash cycle stands for, m/s (a planted foot covers one stride per stance phase). */
export const dashSpeed = (kit: Kit, frame_ms: number): number => (2 * DASH.stride * kit.d.k * 1000) / (DASH.stance * frame_ms * 8);

// ------------------------------------------------------------------ wall_cling_jump

/** A leg posed in the pelvis's yawed frame (the cling faces the wall, the jump turns away from it). */
function yawLeg(p: Poser, kit: Kit, side: Side, yaw: number, rel: Vec3, pole: Vec3, pitch: number): void {
  const q = ry(yaw);
  const s = side === 'Left' ? 1 : -1;
  const w = qRotate(q, [s * rel[0], rel[1], rel[2]]);
  const hip = p.wpos(`${side}UpperLeg`);
  const k = kit.d.k;
  p.legIK(side, [hip[0] + w[0] * k, hip[1] + w[1] * k, hip[2] + w[2] * k], { pole: qRotate(q, [s * pole[0], pole[1], pole[2]]), pitch_deg: pitch, yaw_deg: yaw + s * 8, toes_flat: false });
}

/** A body-frame point (adult metres, standing body) turned by the pelvis yaw and carried by the root. */
const yawAt = (p: Poser, kit: Kit, yaw: number, v: Vec3): Vec3 => at(p, kit.d, qRotate(ry(yaw), v));

export function wallClingJump(kit: Kit): StateKey[] {
  const out: StateKey[] = [];
  const add = (p: Poser, arms: () => void, m: KeyMeta): void => void out.push({ key: finish(p, arms), meta: m });
  // The wall stands 0.34 m behind the origin. Keys 0-1 face it (pelvis yawed 172), then the body unwinds.
  {
    const p = new Poser(kit.preset).setRootTexels([0, 10, -2]);
    p.set('Hips', qChain(ry(172), rx(-4)));
    torso(p, 14, 0);
    head(p, -6, -56);
    yawLeg(p, kit, 'Left', 172, [0.06, -0.5, 0.22], [1, 0, 0.3], -24);
    yawLeg(p, kit, 'Right', 172, [0.06, -0.3, 0.26], [1, 0, 0.3], -24);
    add(p, () => { p.armIK('Left', yawAt(p, kit, 172, [0.2, 1.56, 0.33]), [1, -0.4, -0.6]); p.armIK('Right', yawAt(p, kit, 172, [-0.22, 1.24, 0.33]), [-1, -0.4, -0.6]); p.set('LeftHand', rx(-50)).set('RightHand', rx(-50)); }, meta('hold', 'cling: hands and feet on the wall', { hold: 2 }));
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 7, -3]);
    p.set('Hips', qChain(ry(170), rx(6)));
    torso(p, 26, -10);
    head(p, -12, -70);
    yawLeg(p, kit, 'Left', 170, [0.07, -0.38, 0.24], [1, 0, 0.2], -28);
    yawLeg(p, kit, 'Right', 170, [0.07, -0.24, 0.28], [1, 0, 0.2], -28);
    add(p, () => { p.armIK('Left', yawAt(p, kit, 170, [0.2, 1.42, 0.34]), [1, -0.4, -0.6]); p.armIK('Right', yawAt(p, kit, 170, [-0.22, 1.12, 0.34]), [-1, -0.4, -0.6]); p.set('LeftHand', rx(-50)).set('RightHand', rx(-50)); }, meta('anticipation', 'coil against the wall'));
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 14, 4]);
    p.set('Hips', qChain(ry(118), rx(10)));
    torso(p, 18, -30);
    head(p, -4, -50);
    yawLeg(p, kit, 'Left', 172, [0.03, -0.6, 0.46], [1, 0.2, 0], 50);
    yawLeg(p, kit, 'Right', 118, [0.05, -0.36, 0.1], [0.3, 0, 1], 30);
    add(p, () => { armFK(p, 'Left', -30, 30, 30); armFK(p, 'Right', 70, 24, 50); }, meta('active', 'kick off: the wall leg fires straight'));
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 25, 13]);
    p.set('Hips', qChain(ry(52), rx(-6)));
    torso(p, 4, -22);
    head(p, 0, -24);
    yawLeg(p, kit, 'Left', 52, [0.04, -0.44, 0.2], [0.2, 0, 1], 36);
    yawLeg(p, kit, 'Right', 52, [0.04, -0.54, -0.1], [0.2, 0, 1], 44);
    add(p, () => { armFK(p, 'Left', 96, 22, 38); armFK(p, 'Right', -38, 22, 28); }, meta('air', 'rise, tucked, unwinding'));
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 31, 22]);
    p.set('Hips', qChain(ry(4), rx(-10)));
    torso(p, -8, -6);
    head(p, 6, 0);
    yawLeg(p, kit, 'Left', 0, [0.04, -0.46, 0.26], [0.2, 0, 1], 30);
    yawLeg(p, kit, 'Right', 0, [0.03, -0.72, -0.26], [0.2, 0, 1], 56);
    add(p, () => { armFK(p, 'Left', 58, 42, 20); armFK(p, 'Right', -52, 36, 14); }, meta('air', 'apex: open, facing out', { hold: 2 }));
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 19, 30]);
    p.set('Hips', rx(4));
    torso(p, 12, 0);
    head(p, 10, 0);
    airLeg(p, kit.d, 'Left', [0.04, -0.78, 0.16], { pitch: 20 });
    airLeg(p, kit.d, 'Right', [0.04, -0.62, -0.14], { pitch: 44 });
    add(p, () => { armFK(p, 'Left', 128, 26, 30); armFK(p, 'Right', 108, 30, 42); }, meta('recovery', 'fall: legs reach for the ground'));
  }
  return out;
}

// ------------------------------------------------------------------ aerial_kunai_volley

/** Aim of the volley (forward and down) and the axis the fan opens about (the daggers spread in the vertical plane). */
export const VOLLEY_AIM: Vec3 = [0.02, -0.34, 0.94];
export const VOLLEY_AXIS: Vec3 = [1, 0, 0];

export function aerialKunaiVolley(kit: Kit): StateKey[] {
  const out: StateKey[] = [];
  const d = kit.d;
  const add = (p: Poser, arms: () => void, m: KeyMeta, flags = {}): void => void out.push({ key: finish(p, arms, flags), meta: m });
  {
    const p = new Poser(kit.preset);
    p.set('Hips', rx(14));
    torso(p, 24, -10);
    head(p, -16, 6);
    stand(p, d, -tex(d, 0.25), READY_L, READY_R);
    add(p, () => { holdKunai(p, kit, [0.27, 0.86, 0.12], [0.2, -0.5, 0.85]); armFK(p, 'Right', -28, 14, 44); }, meta('anticipation', 'crouch, dagger palmed', { kunai: true }), { contact_l: true, contact_r: true });
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 14, 1]);
    p.set('Hips', rx(-6));
    torso(p, 2, -20);
    head(p, 2, 14);
    airLeg(p, d, 'Left', [0.04, -0.5, 0.16], { pitch: 30 });
    airLeg(p, d, 'Right', [0.04, -0.64, -0.1], { pitch: 46 });
    add(p, () => { holdKunai(p, kit, [0.06, 1.34, 0.24], [-0.5, 0.6, 0.6]); armFK(p, 'Right', 30, 26, 52); }, meta('air', 'rise', { kunai: true }));
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 29, 2]);
    p.set('Hips', qChain(ry(-14), rx(-4)));
    torso(p, -6, -38);
    head(p, 10, 34);
    airLeg(p, d, 'Left', [0.05, -0.44, 0.24], { pitch: 30 });
    airLeg(p, d, 'Right', [0.04, -0.68, -0.2], { pitch: 54 });
    add(p, () => { holdKunai(p, kit, [-0.2, 1.5, 0.14], [-0.7, 0.5, 0.5], [0.3, 0.2, 0.93], [0.8, -0.5, 0.2]); armFK(p, 'Right', -50, 30, 30); }, meta('anticipation', 'apex wind-up: dagger across to the far shoulder', { kunai: true, hold: 2 }));
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 31, 3]);
    p.set('Hips', qChain(ry(10), rx(6)));
    torso(p, 16, 26);
    head(p, 12, -18);
    airLeg(p, d, 'Left', [0.04, -0.68, -0.18], { pitch: 54 });
    airLeg(p, d, 'Right', [0.05, -0.42, 0.26], { pitch: 30 });
    add(p, () => { holdKunai(p, kit, [0.2, 1.2, 0.56], VOLLEY_AIM); armFK(p, 'Right', -72, 26, 20); }, meta('impact', 'release: three daggers leave the off-hand socket'), { hit: true });
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 27, 4]);
    p.set('Hips', qChain(ry(16), rx(10)));
    torso(p, 24, 34);
    head(p, 8, -26);
    airLeg(p, d, 'Left', [0.04, -0.72, -0.1], { pitch: 50 });
    airLeg(p, d, 'Right', [0.04, -0.5, 0.2], { pitch: 30 });
    add(p, () => { holdKunai(p, kit, [0.3, 1.04, 0.5], [0.2, -0.6, 0.75]); armFK(p, 'Right', -60, 30, 24); }, meta('active', 'follow-through: the fan is in flight'));
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, 13, 4]);
    p.set('Hips', rx(4));
    torso(p, 8, 10);
    head(p, 8, -6);
    airLeg(p, d, 'Left', [0.04, -0.8, 0.08], { pitch: 20 });
    airLeg(p, d, 'Right', [0.04, -0.72, -0.06], { pitch: 30 });
    add(p, () => { armFK(p, 'Left', 50, 30, 30); armFK(p, 'Right', 24, 30, 40); }, meta('recovery', 'fall'));
  }
  {
    const p = new Poser(kit.preset);
    p.set('Hips', rx(18));
    torso(p, 30, 0);
    head(p, -22, 0);
    stand(p, d, -tex(d, 0.3), { z: -0.12, x: 0.07, yaw: 26, pitch: 24 }, { z: 0.16, x: 0.05, yaw: -6 }, 0, 4);
    add(p, () => { armFK(p, 'Left', 8, 30, 54); armFK(p, 'Right', 30, 22, 62); }, meta('recovery', 'land: deep crouch absorbs the drop'), { contact_l: true, contact_r: true });
  }
  {
    const p = new Poser(kit.preset);
    p.set('Hips', qChain(ry(10), rx(5)));
    torso(p, 10, 12);
    head(p, -4, -16);
    stand(p, d, -tex(d, 0.09), READY_L, READY_R, 0, 4);
    add(p, () => readyArms(p, kit), meta('recovery', 'rise to the draw stance'), { contact_l: true, contact_r: true });
  }
  return out;
}

// ------------------------------------------------------------------ hit_stagger

/** Low guard with the blade drawn: tip forward and up, one hand. */
export const GUARD = { hand: [-0.2, 1.02, 0.28] as Vec3, dir: [0.12, 0.5, 0.86] as Vec3 };

export function hitStagger(kit: Kit): StateKey[] {
  const out: StateKey[] = [];
  const d = kit.d;
  const drawn = (phase: KeyMeta['phase'], note: string, o: Partial<KeyMeta> = {}): KeyMeta => meta(phase, note, { katana: 'drawn', ...o });
  const plan: { root: number; drop: number; hips: number; t: [number, number, number]; h: [number, number]; l: FootSpec; r: FootSpec; hand: Vec3; dir: Vec3; arm: [number, number, number]; m: KeyMeta; cl: boolean }[] = [
    { root: -2, drop: 0.02, hips: -6, t: [-18, -8, 4], h: [-22, 10], l: READY_L, r: READY_R, hand: [-0.34, 1.02, 0.1], dir: [-0.3, -0.2, 0.93], arm: [30, 40, 50], m: drawn('impact', 'struck: chest thrown back, head snaps'), cl: true },
    { root: -5, drop: 0.07, hips: -10, t: [-26, -16, 6], h: [-6, 16], l: { z: -0.26, x: 0.06, yaw: 30, lift: 0.05, free: true }, r: { z: 0.2, x: 0.03, yaw: -4, pitch: -10 }, hand: [-0.42, 1.1, -0.04], dir: [-0.5, 0.3, 0.8], arm: [62, 50, 40], m: drawn('active', 'full recoil: back foot leaves the ground', { hold: 2 }), cl: false },
    { root: -8, drop: 0.11, hips: 8, t: [12, -6, 0], h: [14, 0], l: { z: -0.2, x: 0.06, yaw: 30 }, r: { z: 0.14, x: 0.03, yaw: -4 }, hand: [-0.26, 0.92, 0.22], dir: [0.1, -0.35, 0.93], arm: [20, 20, 60], m: drawn('recovery', 'catch: weight drops over the back foot'), cl: true },
    { root: -8, drop: 0.05, hips: 4, t: [6, 6, 0], h: [2, -8], l: READY_L, r: READY_R, hand: [-0.22, 0.98, 0.26], dir: [0.12, 0.2, 0.97], arm: [10, 12, 50], m: drawn('recovery', 'gather'), cl: true },
    { root: -8, drop: 0.07, hips: 4, t: [8, 12, 0], h: [-4, -16], l: READY_L, r: READY_R, hand: GUARD.hand, dir: GUARD.dir, arm: [-4, 8, 40], m: drawn('recovery', 'back to guard'), cl: true },
  ];
  for (const s of plan) {
    const p = new Poser(kit.preset);
    p.set('Hips', rx(s.hips));
    torso(p, s.t[0], s.t[1], s.t[2]);
    head(p, s.h[0], s.h[1]);
    stand(p, d, -tex(d, s.drop), s.l, s.r, 0, s.root);
    out.push({ key: finish(p, () => { holdKatana(p, kit, { hand: s.hand, dir: s.dir }); armFK(p, 'Left', s.arm[0], s.arm[1], s.arm[2]); }, { contact_l: s.cl, contact_r: true }), meta: s.m });
  }
  return out;
}

// ------------------------------------------------------------------ defeat_kneel

export function defeatKneel(kit: Kit): StateKey[] {
  const out: StateKey[] = [];
  const d = kit.d;
  const k = d.k;
  const drawn = (phase: KeyMeta['phase'], note: string, hold = 1): KeyMeta => meta(phase, note, { katana: 'drawn', hold });
  const hipDown = (h: number): number => -Math.floor((d.hipY - h * k) / d.mpt + 0.5);
  /** Grip at an absolute height: the planted blade does not follow the sinking pelvis. */
  const planted = (p: Poser, hand: Vec3, dir: Vec3): void => holdKatana(p, kit, { hand: [hand[0], hand[1] - p.root[1] / k, hand[2]], dir, pole: [-1, 0.2, -0.5] });
  {
    const p = new Poser(kit.preset);
    p.set('Hips', rx(-8));
    torso(p, -14, -10, 4);
    head(p, -10, 12);
    stand(p, d, -tex(d, 0.05), READY_L, READY_R, 0, -3);
    out.push({ key: finish(p, () => { planted(p, [-0.36, 1.0, 0.02], [-0.3, -0.5, 0.8]); armFK(p, 'Left', 40, 36, 44); }, { contact_l: true, contact_r: true }), meta: drawn('impact', 'the last blow lands') });
  }
  {
    const p = new Poser(kit.preset);
    p.set('Hips', rx(12));
    torso(p, 22, -4);
    head(p, 18, 0);
    stand(p, d, -tex(d, 0.27), { z: -0.14, x: 0.06, yaw: 26, pitch: 20 }, { z: 0.16, x: 0.04, yaw: -4 }, 0, -3);
    out.push({ key: finish(p, () => { planted(p, [-0.3, 0.93, 0.28], [0.05, -0.95, 0.3]); armFK(p, 'Left', 16, 18, 40); }, { contact_l: true, contact_r: true }), meta: drawn('active', 'knees buckle, the tip drops') });
  }
  {
    const p = new Poser(kit.preset).setRootTexels([0, hipDown(0.52), -3]);
    p.set('Hips', qChain(ry(-8), rx(14)));
    torso(p, 18, 6);
    head(p, 12, 0);
    plantFoot(p, d, 'Left', { z: 0.3, x: 0.03, yaw: 8 });
    kneel(p, d, 'Right');
    out.push({ key: finish(p, () => { planted(p, [-0.3, 0.87, 0.3], [0.04, -0.995, 0.08]); p.armIK('Left', vAdd(p.wpos('LeftLowerLeg'), [0.02 * k, 0.07 * k, 0.03 * k]), [1, -0.3, -0.5]); }, { contact_l: true, contact_r: false }), meta: drawn('active', 'one knee down, blade planted as a crutch') });
  }
  const both: [number, number, number, number, string, number][] = [
    [0.5, 16, 14, 0, 'both knees', 1],
    [0.48, 22, 24, 4, 'the trunk slumps onto the hilt', 2],
    [0.46, 26, 34, 6, 'head falls', 2],
    [0.46, 27, 36, 6, 'still (held: the scarf and tails settle)', 4],
  ];
  for (const [h, tp, hp, ty, note, hold] of both) {
    const p = new Poser(kit.preset).setRootTexels([0, hipDown(h), -3]);
    p.set('Hips', rx(10));
    torso(p, tp, ty);
    head(p, hp, 0);
    kneel(p, d, 'Left', 0.44, 0.04);
    kneel(p, d, 'Right', 0.44, 0.04);
    out.push({ key: finish(p, () => { planted(p, [-0.26, 0.85, 0.3], [0.02, -0.995, 0.1]); armFK(p, 'Left', 10 - ty, 8, 16); }), meta: drawn(hold > 1 ? 'hold' : 'recovery', note, hold) });
  }
  return out;
}
