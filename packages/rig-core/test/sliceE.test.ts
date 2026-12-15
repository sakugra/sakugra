import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FrameSceneBuilder, qMul, qRotate, vAdd, vScale, type Quat, type Vec3 } from '@sakugra/contracts';
import {
  CAST_PRESETS,
  FRAME_B_PLUS,
  HERO_HAND_BONES,
  HeroHandActor,
  PART,
  Poser,
  WEAPONS,
  appendCharacter,
  appendWeaponAt,
  appendWeaponEx,
  assembleClip,
  boneXf,
  buildHumanoid,
  buildRestHandBoneSegs,
  castExtras,
  gameplayClip,
  getWatertightHandMeshData,
  mirrorQuat,
  namedSocketXf,
  overridePoseChain,
  poseDims,
  poseHandMesh,
  poseKit,
  poseTrack,
  qChain,
  retargetHand,
  rx,
  ry,
  rz,
  withSheath,
  type Handedness,
  type HandSkinSource,
} from '../src/index.ts';

const angleDeg = (q: Quat): number => (2 * Math.acos(Math.min(1, Math.abs(q[3]))) * 180) / Math.PI;
const near = (a: ArrayLike<number>, b: ArrayLike<number>, tol = 1e-6): void => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i]), `index ${i}`).toBeLessThan(tol);
};

const preset = CAST_PRESETS.hero_vagabond();
const idle = gameplayClip('idle_unarmed', { preset });
const track = poseTrack(preset, idle);

describe('poseKit', () => {
  const d = poseDims(preset);
  it('measures the standing body', () => {
    expect(d.k).toBeCloseTo(1, 6);
    expect(d.mpt).toBe(preset.metres_per_texel);
    expect(d.hipX).toBeGreaterThan(0.05);
  });

  it('stand plants both ankles on the requested spots', () => {
    const p = new Poser(preset);
    poseKit.stand(p, d, 0, { z: 0.1 }, { z: -0.1 });
    const l = p.wpos('LeftFoot');
    const r = p.wpos('RightFoot');
    near([l[0], l[1], l[2]], [d.hipX, d.ankleY, 0.1], 1e-5);
    near([r[0], r[1], r[2]], [-d.hipX, d.ankleY, -0.1], 1e-5);
  });

  it('plantFoot reports false for an unreachable target', () => {
    const p = new Poser(preset).setRootTexels([0, -3, 0]);
    expect(poseKit.plantFoot(p, d, 'Left', { z: 0 })).toBe(true);
    expect(poseKit.plantFoot(p, d, 'Left', { z: 5 })).toBe(false);
  });

  it('torso spreads a third of the angles over three bones and head half over two', () => {
    const p = new Poser(preset);
    poseKit.torso(p, 30, 15, 0);
    for (const b of ['Spine', 'Chest', 'UpperChest']) near(p.get(b), qChain(ry(5), rx(10), rz(0)));
    poseKit.head(p, 20, 10, 6);
    for (const b of ['Neck', 'Head']) near(p.get(b), qChain(ry(5), rx(10), rz(3)));
  });

  it('armFK mirrors the abduction between sides and bends the elbow', () => {
    const p = new Poser(preset);
    poseKit.armFK(p, 'Left', 20, 30, 70, 5, 4);
    poseKit.armFK(p, 'Right', 20, 30, 70, 5, 4);
    near(p.get('LeftUpperArm'), qChain(rz(30), rx(20), ry(5)));
    near(p.get('RightUpperArm'), qChain(rz(-30), rx(20), ry(-5)));
    near(p.get('RightLowerArm'), qChain(rx(70), ry(4)));
    near(p.get('LeftHand'), rx(8));
  });

  describe('overridePoseChain', () => {
    const from = 2;
    const to = 5;
    const out = overridePoseChain(preset, track, { RightUpperArm: rx(90), RightLowerArm: rx(60) }, from, to);
    const nb = track.bones.length;
    const slice = (a: Float64Array, t: number, b: number, w: number): number[] => Array.from(a.slice((t * nb + b) * w, (t * nb + b + 1) * w));
    const bi = (n: string): number => track.bones.indexOf(n);

    it('writes the requested local rotations inside the range', () => {
      const ix = bi('RightUpperArm');
      const parent: Quat = slice(track.rot, 3, bi('RightShoulder'), 4) as Quat;
      const rest = preset.skeleton.bones[ix].rest_rot as Quat;
      near(slice(out.rot, 3, ix, 4), qMul(parent, qMul(rest, rx(90))));
    });
    it('moves the chain and what hangs below it, nothing else', () => {
      expect(slice(out.pos, 3, bi('RightHand'), 3)).not.toEqual(slice(track.pos, 3, bi('RightHand'), 3));
      for (const b of ['Hips', 'Spine', 'Head', 'LeftUpperArm', 'LeftHand', 'RightShoulder', 'LeftFoot', 'RightFoot']) {
        expect(slice(out.pos, 3, bi(b), 3), b).toEqual(slice(track.pos, 3, bi(b), 3));
        expect(slice(out.rot, 3, bi(b), 4), b).toEqual(slice(track.rot, 3, bi(b), 4));
      }
    });
    it('leaves every tick outside the range byte-identical and does not touch the input', () => {
      for (const t of [0, 1, 5, 6, track.n_ticks - 1]) {
        expect(Array.from(out.pos.slice(t * nb * 3, (t + 1) * nb * 3))).toEqual(Array.from(track.pos.slice(t * nb * 3, (t + 1) * nb * 3)));
        expect(Array.from(out.rot.slice(t * nb * 4, (t + 1) * nb * 4))).toEqual(Array.from(track.rot.slice(t * nb * 4, (t + 1) * nb * 4)));
      }
      expect(out.pos).not.toBe(track.pos);
      expect(track.rot).toEqual(poseTrack(preset, idle).rot);
    });
    it('takes a per-tick function and rejects unknown bones', () => {
      const f = overridePoseChain(preset, track, { Head: (t) => rx(t * 10) }, 0, 3);
      near(slice(f.rot, 2, bi('Head'), 4), qMul(slice(track.rot, 2, bi('Neck'), 4) as Quat, qMul(preset.skeleton.bones[bi('Head')].rest_rot as Quat, rx(20))));
      expect(() => overridePoseChain(preset, track, { Tail: rx(1) })).toThrow(/unknown bone/);
    });
  });
});

describe('sheath primitive', () => {
  const rightHip = { bone: 'Hips', pos: [-0.2, 0, 0] as Vec3, rot: [0, 0, 0, 1] as Quat };
  const sheath = { id: 'saya', socket: rightHip, a: [0, 0, 0] as Vec3, b: [0, 0.6, 0] as Vec3, half_width_m: 0.03, half_depth_m: 0.02, material: 3 };
  const sword = WEAPONS.moon_greatsword()[0];
  const draw = (w: Parameters<typeof appendWeaponEx>[1]) => {
    const b = new FrameSceneBuilder(0, 0);
    appendWeaponEx(b, w, track, 0);
    return b.finish();
  };
  const plain = draw(sword);
  const sheathed = draw(withSheath(sword, sheath));

  it('adds a closed 6-sided tapered tube of triangles in its own material', () => {
    expect(sheathed.indices.length / 3 - plain.indices.length / 3).toBe(24);
    const mats = Array.from(sheathed.triMaterialId).filter((m, i) => i < sheathed.triMaterialId.length && m === 3).length;
    expect(mats).toBeGreaterThanOrEqual(24);
  });
  it('sits on its own socket, not the weapon hand', () => {
    const hips = boneXf(track, 0, 'Hips');
    const mouth = vAdd(hips.pos, qRotate(hips.rot, rightHip.pos));
    let best = Infinity;
    // The sheath's vertices come first, the weapon's after.
    for (let i = 0; i < (sheathed.positions.length - plain.positions.length) / 3; i++) best = Math.min(best, Math.hypot(sheathed.positions[i * 3] - mouth[0], sheathed.positions[i * 3 + 1] - mouth[1], sheathed.positions[i * 3 + 2] - mouth[2]));
    expect(best).toBeLessThan(0.031);
  });
  it('is default-neutral: no sheath, same bytes as before', () => {
    expect(draw({ ...sword }).positions).toEqual(plain.positions);
  });
  it('rides through appendCharacter', () => {
    const count = (w: typeof sword) => {
      const b = new FrameSceneBuilder(0, 0);
      appendCharacter(b, preset, track, 0, { weapons: [w] });
      return b.finish().indices.length;
    };
    expect(count(withSheath(sword, sheath)) - count(sword)).toBe(72);
  });
});

describe('appendWeaponAt', () => {
  const xf = { pos: [1, 2, 3] as Vec3, rot: [0, 0, 0, 1] as Quat };
  const javelin = WEAPONS.war_javelin()[0];
  const sword = WEAPONS.moon_greatsword()[0];

  it('allocates part ids the mesh does not use, call after call', () => {
    const b = new FrameSceneBuilder(0, 0);
    appendCharacter(b, preset, track, 0, { weapons: [sword, WEAPONS.moon_greatsword()[0]] });
    const used = new Set([...b.finish().triPartId, ...b.finish().strokePartId]);
    expect(used.has(PART.weapon) && used.has(PART.weapon_b)).toBe(true);
    const first = appendWeaponAt(b, sword, xf);
    const second = appendWeaponAt(b, sword, { pos: [0, 0, 0], rot: [0, 0, 0, 1] });
    expect(used.has(first.partId)).toBe(false);
    expect(second.partId).not.toBe(first.partId);
    expect(new Set([first.partId, second.partId]).size).toBe(2);
    expect(second.switchBase).not.toBe(first.switchBase);
    const s = b.finish();
    expect(Array.from(s.strokePartId).filter((p) => p === first.partId).length).toBeGreaterThan(0);
  });

  it('places the geometry at the given transform (BoneXf and column-major matrix agree)', () => {
    const at = (a: Parameters<typeof appendWeaponAt>[2]) => {
      const b = new FrameSceneBuilder(0, 0);
      appendWeaponAt(b, javelin, a);
      return b.finish();
    };
    const s = at(xf);
    // The shaft runs from local y = -0.62 to 0.66 through the origin: world x/z stay at 1/3.
    expect(s.strokeEnds[0]).toBeCloseTo(1, 9);
    expect(s.strokeEnds[1]).toBeCloseTo(2 - 0.62, 9);
    expect(s.strokeEnds[2]).toBeCloseTo(3, 9);
    expect(s.strokeEnds[4]).toBeCloseTo(2 + 0.66, 9);
    const m = at([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1]);
    expect(Array.from(m.positions)).toEqual(Array.from(s.positions));
    // A quarter turn about Z lays the shaft along -X.
    const turned = at({ pos: [1, 2, 3], rot: rz(90) });
    expect(turned.strokeEnds[0]).toBeCloseTo(1 + 0.62, 9);
    expect(turned.strokeEnds[1]).toBeCloseTo(2, 9);
  });

  it('draws no tip anchor by default and refuses a halo', () => {
    const b = new FrameSceneBuilder(0, 0);
    appendWeaponAt(b, javelin, xf);
    expect(b.finish().anchorId.length).toBe(0);
    expect(() => appendWeaponAt(b, WEAPONS.halo_ball_chain()[0], xf)).toThrow(/halo/);
  });
});

describe('extraSockets', () => {
  const make = (extraSockets?: Parameters<typeof buildHumanoid>[0]['extraSockets']) => buildHumanoid({ id: 'slice_e_test', shape: FRAME_B_PLUS, ramp_spec: 'hero', materials: { skin: 'skin' }, cell: [96, 96], extraSockets });
  const rest = (p: ReturnType<typeof make>) => poseTrack(p, assembleClip(p, { id: 'rest', fps: 10, periodic: true, cell: [96, 96] }, [new Poser(p).key()]));

  it('adds named sockets that resolve to the offset on their bone', () => {
    const p = make([{ name: 'CF_Hip_L', bone: 'Hips', pos: [0.2, 0, 0.1] }, { name: 'CF_Back', bone: 'UpperChest', pos: [0, 0.1, -0.2], rot: ry(30) }]);
    expect(p.skeleton.sockets.map((s) => s.name)).toEqual(expect.arrayContaining(['CF_Hip_L', 'CF_Back', 'CF_Weapon_R']));
    const t = rest(p);
    const hips = boneXf(t, 0, 'Hips');
    near(namedSocketXf(p, t, 0, 'CF_Hip_L').pos, [hips.pos[0] + 0.2, hips.pos[1], hips.pos[2] + 0.1], 1e-9);
    const uc = boneXf(t, 0, 'UpperChest');
    const back = namedSocketXf(p, t, 0, 'CF_Back');
    near(back.pos, vAdd(uc.pos, [0, 0.1, -0.2]), 1e-9);
    near(back.rot, qMul(uc.rot, ry(30)), 1e-9);
  });
  it('is default-neutral and rejects a bad bone or a taken name', () => {
    expect(make().skeleton.sockets).toHaveLength(7);
    expect(() => make([{ name: 'X', bone: 'Tail', pos: [0, 0, 0] }])).toThrow(/unknown bone/);
    expect(() => make([{ name: 'CF_Halo', bone: 'Hips', pos: [0, 0, 0] }])).toThrow(/already taken/);
    expect(() => namedSocketXf(make(), rest(make()), 0, 'nope')).toThrow(/no socket/);
  });
});

describe('onMissingExtras', () => {
  it('castExtras reports an unresolved id, stays silent for a cast member, and still returns the empty set', () => {
    const seen: string[][] = [];
    expect(castExtras('hero_vagabond', (m) => seen.push(m)).shells.length).toBeGreaterThanOrEqual(0);
    expect(seen).toEqual([]);
    const e = castExtras('not_in_the_cast', (m) => seen.push(m));
    expect(seen).toEqual([['not_in_the_cast']]);
    expect(e.shells).toEqual([]);
    expect(castExtras('not_in_the_cast').attachments).toEqual([]);
  });
  it('appendCharacter reports shell layers it has no params for, and draws without them', () => {
    const plate = CAST_PRESETS.plate_armor_set();
    const t = poseTrack(plate, gameplayClip('idle_unarmed', { preset: plate }));
    const draw = (o: Parameters<typeof appendCharacter>[4]) => {
      const b = new FrameSceneBuilder(0, 0);
      appendCharacter(b, plate, t, 0, o);
      return b.finish().indices.length;
    };
    const missing: string[][] = [];
    const base = castExtras('plate_armor_set');
    const without = draw({ extras: { ...base, shells: [] }, onMissingExtras: (m) => missing.push(m) });
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain('cuirass');
    expect(without).toBeLessThan(draw({}));
    missing.length = 0;
    draw({ onMissingExtras: (m) => missing.push(m) });
    expect(missing).toEqual([]);
    expect(() => draw({ extras: { ...base, shells: [] } })).not.toThrow();
  });
});

describe('heroHand', () => {
  const src = readFileSync(new URL('../src/heroHand.ts', import.meta.url), 'utf8');

  it('has 16 bones: the wrist and 5 fingers of 3', () => {
    expect(HERO_HAND_BONES).toHaveLength(16);
    expect(HERO_HAND_BONES[0]).toBe('Wrist');
    for (const h of ['left', 'right'] as Handedness[]) {
      const segs = getWatertightHandMeshData(h).boneSegs;
      expect(segs.map((s) => s.name)).toEqual([...HERO_HAND_BONES]);
      segs.forEach((s, i) => expect(s.parent < i).toBe(true));
    }
    expect(src).toMatch(/16-Bone/);
    expect(src).toMatch(/LEFT hand/);
    expect(src).toMatch(/RIGHT hand/);
  });
  it('has no renderer import and no engine trig or exp', () => {
    expect(src).not.toMatch(/\bthree\b/i);
    expect(src).not.toMatch(/Math\.(sin|cos|exp)\b/);
    expect(src).not.toMatch(/\bMath\.hypot\b/);
  });
  it('builds a right hand as the exact mirror of the left', () => {
    const l = getWatertightHandMeshData('left');
    const r = getWatertightHandMeshData('right');
    expect(r.positions.length).toBe(l.positions.length);
    for (let i = 0; i < l.positions.length; i += 3) {
      expect(r.positions[i]).toBe(-l.positions[i]);
      expect(r.positions[i + 1]).toBe(l.positions[i + 1]);
      expect(r.normals[i]).toBe(-l.normals[i]);
    }
    expect(r.indices[1]).toBe(l.indices[2]);
    expect(r.indices[2]).toBe(l.indices[1]);
    expect(getWatertightHandMeshData('right')).toBe(r);
    // The same pose, mirrored, skins to the mirrored vertices.
    const pose: Quat[] = HERO_HAND_BONES.map((_, i) => (i === 0 ? rz(20) : i % 3 === 1 ? rx(35) : ry(10)));
    const a = poseHandMesh(l, pose);
    const b = poseHandMesh(r, pose.map(mirrorQuat));
    for (let i = 0; i < a.length; i += 3) {
      expect(Math.abs(b[i] + a[i])).toBeLessThan(1e-5);
      expect(Math.abs(b[i + 1] - a[i + 1])).toBeLessThan(1e-5);
      expect(Math.abs(b[i + 2] - a[i + 2])).toBeLessThan(1e-5);
    }
  });

  /** The 21 landmarks of the rest hand, MediaPipe order. */
  const restLandmarks = (h: Handedness): Vec3[] => {
    const s = buildRestHandBoneSegs(h);
    const L: Vec3[] = [s[0].head];
    for (let f = 0; f < 5; f++) {
      for (let k = 0; k < 3; k++) L.push(s[1 + f * 3 + k].head);
      L.push(s[3 + f * 3].tail);
    }
    return L;
  };

  for (const h of ['left', 'right'] as Handedness[]) {
    it(`retargets a flat open ${h} hand to the identity pose`, () => {
      const pose = retargetHand(restLandmarks(h), { handedness: h });
      expect(pose).toHaveLength(16);
      for (const q of pose) expect(angleDeg(q)).toBeLessThan(1e-4);
    });
    it(`reads a rotated ${h} hand as a wrist rotation only`, () => {
      const R = ry(40);
      const L = restLandmarks(h).map((p) => qRotate(R, p));
      const pose = retargetHand(L, { handedness: h });
      expect(angleDeg(pose[0])).toBeCloseTo(40, 3);
      for (const q of pose.slice(1)) expect(angleDeg(q)).toBeLessThan(1e-3);
    });
    it(`turns a curled index finger of a ${h} hand into flexion about +X, one finger only`, () => {
      const L = restLandmarks(h);
      const dir: Vec3 = [L[6][0] - L[5][0], L[6][1] - L[5][1], L[6][2] - L[5][2]];
      const len = Math.hypot(...dir);
      let cur = L[5];
      for (let s = 0; s < 3; s++) {
        const r = Math.hypot(L[6 + s][0] - L[5 + s][0], L[6 + s][1] - L[5 + s][1], L[6 + s][2] - L[5 + s][2]);
        cur = vAdd(cur, vScale(qRotate(rx(40 * (s + 1)), vScale(dir, 1 / len)), r));
        L[6 + s] = cur;
      }
      const pose = retargetHand(L, { handedness: h });
      for (const i of [4, 5, 6]) {
        expect(angleDeg(pose[i]), `bone ${i}`).toBeGreaterThan(38);
        expect(angleDeg(pose[i]), `bone ${i}`).toBeLessThan(42);
        // Positive flexion: the rotation axis is +X.
        expect(pose[i][0] * Math.sign(pose[i][3])).toBeGreaterThan(0.3);
      }
      for (const i of [0, 1, 2, 3, 7, 8, 9, 10, 11, 12, 13, 14, 15]) expect(angleDeg(pose[i]), `bone ${i}`).toBeLessThan(1e-3);
    });
  }
  it('rejects too few landmarks', () => {
    expect(() => retargetHand([[0, 0, 0]])).toThrow(/21/);
  });

  describe('poseHandMesh', () => {
    const hand = getWatertightHandMeshData('left');
    it('returns the rest vertices for the identity pose', () => {
      const out = poseHandMesh(hand, HERO_HAND_BONES.map(() => [0, 0, 0, 1] as Quat));
      expect(out).toBeInstanceOf(Float32Array);
      for (let i = 0; i < out.length; i++) expect(Math.abs(out[i] - hand.positions[i])).toBeLessThan(2e-6);
    });
    it('moves only the vertices a rotated bone weights (and the bones below it)', () => {
      const segs = hand.boneSegs;
      const at = (b: number, up: number): Vec3 => [segs[b].head[0], segs[b].head[1] + up, segs[b].head[2]];
      // Vertex 0 on the wrist, 1 on Index_1, 2 on Index_2 (a child), 3 on Middle_2 (another finger).
      const pts = [at(0, 0.1), at(4, 0.1), at(5, 0.05), at(8, 0.05)];
      const mesh: HandSkinSource = {
        positions: Float32Array.from(pts.flat()),
        skinIndices: Uint16Array.from([0, 0, 0, 0, 4, 0, 0, 0, 5, 0, 0, 0, 8, 0, 0, 0]),
        skinWeights: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]),
        boneSegs: segs,
      };
      const pose: Quat[] = HERO_HAND_BONES.map((_, i) => (i === 4 ? rx(90) : [0, 0, 0, 1]));
      const out = poseHandMesh(mesh, pose);
      near(out.slice(0, 3), mesh.positions.slice(0, 3), 1e-6);
      near(out.slice(9, 12), mesh.positions.slice(9, 12), 1e-6);
      // Index_1 turns 90 degrees about X at its head: +Y becomes +Z.
      near(out.slice(3, 6), [segs[4].head[0], segs[4].head[1], segs[4].head[2] + 0.1], 1e-6);
      // Index_2 hangs from Index_1, so it swings with it.
      const off = [segs[5].head[0] - segs[4].head[0], segs[5].head[1] - segs[4].head[1], segs[5].head[2] - segs[4].head[2]] as Vec3;
      const child = vAdd(segs[4].head, qRotate(rx(90), off));
      near(out.slice(6, 9), vAdd(child, qRotate(rx(90), [0, 0.05, 0])), 1e-6);
    });
    it('blends by weight', () => {
      const segs = hand.boneSegs;
      const p = segs[4].head;
      const mesh: HandSkinSource = { positions: Float32Array.from([p[0], p[1] + 0.2, p[2]]), skinIndices: Uint16Array.from([0, 4, 0, 0]), skinWeights: Float32Array.from([0.5, 0.5, 0, 0]), boneSegs: segs };
      const out = poseHandMesh(mesh, HERO_HAND_BONES.map((_, i) => (i === 4 ? rx(90) : [0, 0, 0, 1])));
      near(out, [p[0], p[1] + 0.1, p[2] + 0.1], 1e-6);
    });
  });

  describe('HeroHandActor', () => {
    it('plays the strike deterministically and skins it', () => {
      const a = new HeroHandActor('left').update(1.5);
      const b = new HeroHandActor('left').update(1.5);
      expect(a.pose).toHaveLength(16);
      expect(a.pose[0]).toEqual([0, 0, 0, 1]);
      expect(a.pose[5]).not.toEqual([0, 0, 0, 1]);
      expect(Array.from(a.skin())).toEqual(Array.from(b.skin()));
      expect(a.skin().length).toBe(a.mesh.positions.length);
    });
    it('mirrors the right hand pose and takes landmarks', () => {
      const l = new HeroHandActor('left').update(1.6);
      const r = new HeroHandActor('right').update(1.6);
      l.pose.forEach((q, i) => near(r.pose[i], mirrorQuat(q)));
      const lm = new HeroHandActor('right').retarget(restLandmarks('right'));
      for (const q of lm.pose) expect(angleDeg(q)).toBeLessThan(1e-4);
    });
  });
});
