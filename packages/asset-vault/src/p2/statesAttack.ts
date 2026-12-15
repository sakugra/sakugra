/**
 * Blade states: light_3hit_combo, iaijutsu_unsheathe_slash, smoke_parry_counter.
 *
 * Every cut is authored as anticipation -> active (smear) -> impact (smear + hit) -> recovery.
 * A smear-flagged key asks the engine for a 3D crescent swept by the katana's socket transform
 * over 8 sub-frames of the C1 pose spline leading into the key; a hit-flagged key exports the
 * swept blade box as the hitbox. The blade is never drawn from a direction table: its pose is
 * the right hand's world transform times the socket, and the cameras only project it.
 */
import { vAdd, vNormalize, vScale, type Vec3 } from '@sakugra/contracts';
import { Poser, qChain, rx, ry } from '@sakugra/rig-core';
import { arc, armFK, finish, handOnHilt, handOnSheath, head, holdKatana, stand, tex, torso, type FootSpec, type Kit } from './poseKit.ts';
import { GUARD, READY_L, READY_R, readyArms } from './statesMove.ts';
import { STYLE_HOOK, type KeyMeta, type StateKey } from './stateTypes.ts';

const drawn = (phase: KeyMeta['phase'], note: string, o: Partial<KeyMeta> = {}): KeyMeta => ({ phase, katana: 'drawn', kunai: false, hold: 1, note, ...o });
const sheathed = (phase: KeyMeta['phase'], note: string, o: Partial<KeyMeta> = {}): KeyMeta => ({ phase, katana: 'sheathed', kunai: false, hold: 1, note, ...o });

const FIGHT_L: FootSpec = { z: -0.2, x: 0.05, yaw: 26 };
const FIGHT_R: FootSpec = { z: 0.2, x: 0.04, yaw: -8 };
const LUNGE_L: FootSpec = { z: -0.32, x: 0.06, yaw: 34, pitch: 18 };
const LUNGE_R: FootSpec = { z: 0.34, x: 0.03, yaw: -2 };

interface Cut {
  hand: Vec3;
  dir: Vec3;
  flat: Vec3;
  two?: boolean;
  /** Trunk [pitch, yaw], pelvis drop in metres, root z in texels. */
  t: [number, number];
  drop: number;
  z: number;
  lunge?: boolean;
  /** Free left arm [swing, abduct, bend] when the cut is one-handed. */
  off?: [number, number, number];
  smear?: boolean;
  hit?: boolean;
  m: KeyMeta;
}

function cutKey(kit: Kit, c: Cut): StateKey {
  const p = new Poser(kit.preset);
  p.set('Hips', qChain(ry(c.t[1] * 0.35), rx(c.t[0] * 0.3)));
  torso(p, c.t[0] * 0.7, c.t[1] * 0.65, 0);
  head(p, -c.t[0] * 0.55, -c.t[1] * 0.62);
  stand(p, kit.d, -tex(kit.d, c.drop), c.lunge ? LUNGE_L : FIGHT_L, c.lunge ? LUNGE_R : FIGHT_R, 0, c.z);
  const off = c.off ?? [-12, 16, 46];
  const arms = (): void => {
    if (!c.two) armFK(p, 'Left', off[0], off[1], off[2], -8);
    holdKatana(p, kit, { hand: c.hand, dir: c.dir, flat: c.flat, two: c.two });
  };
  return { key: finish(p, arms, { contact_l: true, contact_r: true, smear: !!c.smear, hit: !!c.hit }), meta: c.m };
}

// ------------------------------------------------------------------ light_3hit_combo

export function light3HitCombo(kit: Kit): StateKey[] {
  const UP: Vec3 = [0, 1, 0];
  const F: Vec3 = [0, 0, 1];
  // Hit 1: a level cut from the right hip across to the left. The blade turns about the vertical.
  const level = (phi: number): Vec3 => vNormalize(vAdd(arc(F, [-1, 0, 0], phi), [0, 0.1, 0]));
  // Hit 2: the return, a rising diagonal from low-left to high-right.
  const V2 = vNormalize([-0.5, 0.86, 0] as Vec3);
  const N2 = vNormalize([0.86, 0.5, 0] as Vec3);
  // Hit 3: both hands, straight down the centre line.
  const X: Vec3 = [1, 0, 0];
  const plan: Cut[] = [
    { hand: [-0.34, 1.22, -0.02], dir: level(118), flat: UP, t: [4, -34], drop: 0.06, z: 0, m: drawn('anticipation', 'hit 1 wind-up: blade back at the right hip') },
    { hand: [0.02, 1.2, 0.4], dir: level(-22), flat: UP, t: [8, 8], drop: 0.1, z: 1, smear: true, hit: true, m: drawn('impact', 'hit 1: level cut right to left') },
    { hand: [0.2, 1.16, 0.2], dir: level(-84), flat: UP, t: [8, 30], drop: 0.09, z: 2, m: drawn('recovery', 'hit 1 follow-through') },
    { hand: [0.2, 0.98, 0.18], dir: arc(V2, F, 164), flat: N2, t: [14, 30], drop: 0.13, z: 2, m: drawn('anticipation', 'hit 2 wind-up: tip dropped low on the left') },
    { hand: [-0.06, 1.26, 0.46], dir: arc(V2, F, 68), flat: N2, t: [4, 2], drop: 0.08, z: 3, smear: true, hit: true, m: drawn('impact', 'hit 2: rising diagonal') },
    { hand: [-0.36, 1.52, 0.2], dir: arc(V2, F, 6), flat: N2, t: [-6, -26], drop: 0.04, z: 4, m: drawn('recovery', 'hit 2 follow-through, blade high right') },
    { hand: [-0.05, 1.6, 0.06], dir: arc(UP, F, -24), flat: X, two: true, t: [-6, -6], drop: 0.03, z: 4, m: drawn('anticipation', 'hit 3: both hands raise the blade overhead') },
    { hand: [-0.05, 1.64, -0.02], dir: arc(UP, F, -44), flat: X, two: true, t: [-10, 0], drop: 0.05, z: 3, m: drawn('anticipation', 'hit 3 hold at the top', { hold: 2 }) },
    { hand: [-0.04, 1.26, 0.5], dir: arc(UP, F, 78), flat: X, two: true, t: [18, 0], drop: 0.17, z: 7, lunge: true, smear: true, hit: true, m: drawn('impact', 'hit 3: overhead cut, lunging') },
    { hand: [-0.03, 0.98, 0.46], dir: arc(UP, F, 116), flat: X, two: true, t: [26, 0], drop: 0.22, z: 8, lunge: true, m: drawn('recovery', 'hit 3 follow-through, tip low') },
    { hand: [-0.05, 1.02, 0.4], dir: arc(UP, F, 96), flat: X, two: true, t: [14, 4], drop: 0.14, z: 7, lunge: true, m: drawn('recovery', 'gather') },
    { hand: [GUARD.hand[0], GUARD.hand[1], GUARD.hand[2]], dir: GUARD.dir, flat: X, t: [8, 12], drop: 0.07, z: 6, m: drawn('recovery', 'guard') },
  ];
  return plan.map((c) => cutKey(kit, c));
}

// ------------------------------------------------------------------ iaijutsu_unsheathe_slash

export function iaijutsuUnsheatheSlash(kit: Kit): StateKey[] {
  const out: StateKey[] = [];
  const d = kit.d;
  // Plane of the draw cut: a shallow rising sweep from the left hip out to the right.
  const FLAT: Vec3 = vNormalize([0.15, 0.97, -0.15]);
  /** A key with the right hand on (or drawing along) the sheath. */
  const onSheath = (drop: number, t: [number, number], slide: number, m: KeyMeta, smear = false): void => {
    const p = new Poser(kit.preset);
    p.set('Hips', qChain(ry(10 + t[1] * 0.4), rx(4 + t[0] * 0.3)));
    torso(p, t[0] * 0.7, t[1] * 0.6, 0);
    head(p, -t[0] * 0.6, -18 - t[1] * 0.5);
    stand(p, d, -tex(d, drop), READY_L, READY_R);
    out.push({ key: finish(p, () => { handOnSheath(p, kit); handOnHilt(p, kit, slide); }, { contact_l: true, contact_r: true, smear }), meta: m });
  };
  // 0: the draw stance, hand over the hilt.
  {
    const p = new Poser(kit.preset);
    p.set('Hips', qChain(ry(10), rx(4)));
    torso(p, 8, 12, 0);
    head(p, -4, -18);
    stand(p, d, -tex(d, 0.07), READY_L, READY_R);
    out.push({ key: finish(p, () => readyArms(p, kit), { contact_l: true, contact_r: true }), meta: sheathed('anticipation', 'draw stance') });
  }
  // 1-2: sink and coil. The right hand closes on the hilt; the left hand turns the sheath.
  onSheath(0.17, [16, 20], 0, sheathed('anticipation', 'sink: hand closes on the hilt'));
  onSheath(0.23, [22, 30], 0, sheathed('anticipation', 'coil, held: thumb breaks the seal', { hold: 3 }));
  // 3: the blade runs out along the sheath axis (it is in the hand socket now; the part still inside the lacquer is hidden in 3D).
  onSheath(0.21, [18, 36], 0.4, drawn('active', 'draw: blade runs out of the sheath', { style: STYLE_HOOK.linocut }), true);
  const cuts: Cut[] = [
    // 4: the cut arrives. Deep lunge, arm long, blade across the target line.
    { hand: [-0.2, 1.2, 0.52], dir: [-0.25, 0.14, 0.96], flat: FLAT, t: [16, -8], drop: 0.21, z: 5, lunge: true, off: [-50, 24, 28], smear: true, hit: true, m: drawn('impact', 'impact: the draw cut lands', { style: STYLE_HOOK.impact, hold: 2 }) },
    // 5: through and out to the right, tip rising.
    { hand: [-0.46, 1.34, 0.26], dir: [-0.72, 0.5, 0.48], flat: FLAT, t: [10, -34], drop: 0.19, z: 6, lunge: true, off: [-62, 26, 22], m: drawn('active', 'follow-through', { style: STYLE_HOOK.halftone }) },
    // 6: held finish.
    { hand: [-0.48, 1.36, 0.22], dir: [-0.74, 0.56, 0.37], flat: FLAT, t: [8, -38], drop: 0.18, z: 6, lunge: true, off: [-64, 26, 22], m: drawn('hold', 'held finish, eyes on the target', { style: STYLE_HOOK.risograph, hold: 3 }) },
    // 7: the flick that clears the blade.
    { hand: [-0.36, 0.98, 0.24], dir: [-0.4, -0.62, 0.68], flat: [0.8, 0.2, 0.56], t: [8, -16], drop: 0.12, z: 5, off: [-20, 14, 60], m: drawn('recovery', 'flick the blade clean') },
  ];
  for (const c of cuts) out.push(cutKey(kit, c));
  // 8: the tip finds the mouth and the blade runs home. 9: sheathed, upright.
  {
    const p = new Poser(kit.preset);
    p.set('Hips', qChain(ry(14), rx(5)));
    torso(p, 10, 20, 0);
    head(p, 4, -26);
    stand(p, d, -tex(d, 0.1), READY_L, READY_R, 0, 4);
    out.push({ key: finish(p, () => { handOnSheath(p, kit); handOnHilt(p, kit, 0.46); }, { contact_l: true, contact_r: true }), meta: drawn('recovery', 'return: blade runs home along the sheath') });
  }
  {
    const p = new Poser(kit.preset);
    p.set('Hips', qChain(ry(10), rx(3)));
    torso(p, 6, 12, 0);
    head(p, -2, -18);
    stand(p, d, -tex(d, 0.05), READY_L, READY_R, 0, 4);
    out.push({ key: finish(p, () => { handOnSheath(p, kit); handOnHilt(p, kit, 0); }, { contact_l: true, contact_r: true }), meta: sheathed('recovery', 'sheathed: the guard closes the mouth', { hold: 2 }) });
  }
  return out;
}

// ------------------------------------------------------------------ smoke_parry_counter

/** Where the burst is left: the body's centre on the parry key, adult-scale metres. */
export const SMOKE_AT: Vec3 = [0, 0.8, 0.02];

export function smokeParryCounter(kit: Kit): StateKey[] {
  const out: StateKey[] = [];
  const d = kit.d;
  const X: Vec3 = [1, 0, 0];
  out.push(cutKey(kit, { hand: GUARD.hand, dir: GUARD.dir, flat: X, t: [8, 12], drop: 0.07, z: 0, m: drawn('anticipation', 'guard: reading the attack') }));
  // 1: the parry. Blade thrown up across the line, left palm bracing its back.
  {
    const p = new Poser(kit.preset);
    p.set('Hips', rx(-4));
    torso(p, -8, 10, 0);
    head(p, 6, -8);
    stand(p, d, -tex(d, 0.1), FIGHT_L, FIGHT_R, 0, -1);
    const dir = vNormalize([0.8, 0.56, 0.2] as Vec3);
    const arms = (): void => {
      holdKatana(p, kit, { hand: [-0.16, 1.42, 0.32], dir, flat: [0, 0, 1] });
      const grip = p.point('RightHand', kit.handR.pos);
      p.armIK('Left', vAdd(grip, vScale(dir, 0.44 * d.k)), [0.8, -0.5, -0.3]);
      p.set('LeftHand', rx(-40));
    };
    out.push({ key: finish(p, arms, { contact_l: true, contact_r: true }), meta: drawn('impact', 'parry: steel meets steel', { hold: 2 }) });
  }
  const rest: Cut[] = [
    { hand: [-0.24, 0.84, 0.08], dir: [-0.3, 0.1, -0.95], flat: X, t: [36, -20], drop: 0.3, z: 0, off: [30, 30, 80], m: drawn('active', 'smoke: drops out of sight inside the burst', { smoke: 0.12 }) },
    { hand: [-0.3, 0.88, -0.1], dir: [-0.2, 0.05, -0.98], flat: X, t: [40, -24], drop: 0.22, z: 13, lunge: true, off: [60, 20, 50], m: drawn('active', 'slip through: low dash out of the smoke', { smoke: 0.45 }) },
    { hand: [-0.36, 0.96, -0.08], dir: [-0.55, -0.2, -0.8], flat: [0.8, -0.4, 0.3], t: [20, -38], drop: 0.17, z: 22, lunge: true, off: [70, 24, 40], m: drawn('anticipation', 'reappear: blade coiled behind the hip', { smoke: 0.7 }) },
    { hand: [-0.04, 1.26, 0.5], dir: [0.2, 0.5, 0.84], flat: [0.8, -0.4, 0.3], t: [10, 10], drop: 0.15, z: 24, lunge: true, off: [-40, 24, 30], smear: true, hit: true, m: drawn('impact', 'counter: rising cut through the opening', { smoke: 0.88 }) },
    { hand: [0.16, 1.54, 0.3], dir: [0.55, 0.8, 0.25], flat: [0.8, -0.4, 0.3], t: [-2, 30], drop: 0.08, z: 24, lunge: true, off: [-56, 26, 24], m: drawn('recovery', 'follow-through, blade high', { smoke: 1 }) },
    { hand: [-0.1, 1.2, 0.32], dir: [0.3, 0.6, 0.74], flat: X, t: [6, 14], drop: 0.09, z: 24, m: drawn('recovery', 'settle') },
    { hand: GUARD.hand, dir: GUARD.dir, flat: X, t: [8, 12], drop: 0.07, z: 24, m: drawn('recovery', 'guard') },
  ];
  for (const c of rest) out.push(cutKey(kit, c));
  return out;
}
