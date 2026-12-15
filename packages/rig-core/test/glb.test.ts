import { describe, expect, it } from 'vitest';
import { FrameSceneBuilder, RAMP_SPECS, qMul, qRotate, sha256Hex, type Quat, type Vec3 } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import { CAST_IDS, CAST_PRESETS, GLB_GENERATOR, WEAPONS, appendCharacter, checkGlb, exportGlb, gameplayClip, parseGlb, poseTrack, readAccessor, restClip, type ParsedGlb } from '../src/index.ts';

const golden = makeGolden(import.meta.url, './golden.glb.json');
const preset = CAST_PRESETS.hero_vagabond();
const walk = gameplayClip('walk_armed', { preset, weapon: 'moon_greatsword' });
const slash = gameplayClip('crystal_slash', { preset, weapon: 'moon_greatsword' });
const sword = WEAPONS.moon_greatsword();
const bytes = exportGlb(preset, { clips: [walk, slash], weapons: sword });
const glb = parseGlb(bytes);

/** World transform of every node of a parsed glb, with optional local rotation and translation overrides. */
function worldOf(g: ParsedGlb, rot: Map<number, Quat> = new Map(), tr: Map<number, Vec3> = new Map()): { pos: Vec3; rot: Quat }[] {
  const n = g.json.nodes.length;
  const parent = new Array<number>(n).fill(-1);
  g.json.nodes.forEach((node, i) => (node.children ?? []).forEach((c) => (parent[c] = i)));
  const out: { pos: Vec3; rot: Quat }[] = [];
  const done = new Array<boolean>(n).fill(false);
  const visit = (i: number): void => {
    if (done[i]) return;
    if (parent[i] >= 0) visit(parent[i]);
    const node = g.json.nodes[i];
    const t = tr.get(i) ?? ((node.translation ?? [0, 0, 0]) as Vec3);
    const q = rot.get(i) ?? ((node.rotation ?? [0, 0, 0, 1]) as Quat);
    if (parent[i] < 0) out[i] = { pos: t, rot: q };
    else {
      const p = out[parent[i]];
      const w = qRotate(p.rot, t);
      out[i] = { pos: [p.pos[0] + w[0], p.pos[1] + w[1], p.pos[2] + w[2]], rot: qMul(p.rot, q) };
    }
    done[i] = true;
  };
  for (let i = 0; i < n; i++) visit(i);
  return out;
}

describe('.glb exporter', () => {
  it('writes a well-formed binary glTF 2.0 container that parses back', () => {
    expect(String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3])).toBe('glTF');
    expect(bytes.length % 4).toBe(0);
    expect(glb.json.asset).toEqual({ version: '2.0', generator: GLB_GENERATOR });
    expect(checkGlb(glb)).toEqual([]);
    expect(glb.json.extras).toEqual({ preset: 'hero_vagabond', ramp_spec: 'hero', metres_per_texel: 0.026 });
    expect(glb.json.buffers).toEqual([{ byteLength: glb.bin.length }]);
  });

  it('is deterministic: the same call gives the same bytes, pinned by SHA-256', () => {
    const again = exportGlb(CAST_PRESETS.hero_vagabond(), { clips: [gameplayClip('walk_armed', { preset, weapon: 'moon_greatsword' }), gameplayClip('crystal_slash', { preset, weapon: 'moon_greatsword' })], weapons: WEAPONS.moon_greatsword() });
    expect(sha256Hex(again)).toBe(sha256Hex(bytes));
    expect(again.length).toBe(bytes.length);
    golden('hero_vagabond/moon_greatsword/hero_vagabond.glb', sha256Hex(bytes));
  });

  it('carries the dressed rest-pose character: the same vertices appendCharacter builds, as float32', () => {
    const rest = poseTrack(preset, restClip(walk));
    const b = new FrameSceneBuilder(0, 0);
    appendCharacter(b, preset, rest, 0, { weapons: sword, noAnchors: true });
    const sc = b.finish();
    const prim = glb.json.meshes[0].primitives;
    const pos = readAccessor(glb, prim[0].attributes.POSITION);
    expect(pos.length).toBe(sc.positions.length);
    for (let i = 0; i < pos.length; i++) expect(pos[i]).toBe(Math.fround(sc.positions[i]));
    // Every triangle is there, split by material.
    let tris = 0;
    for (const p of prim) tris += glb.json.accessors[p.indices].count / 3;
    expect(tris).toBe(sc.triPartId.length);
    // POSITION bounds are exact.
    const a = glb.json.accessors[prim[0].attributes.POSITION];
    for (let c = 0; c < 3; c++) {
      let lo = Infinity, hi = -Infinity;
      for (let i = c; i < pos.length; i += 3) {
        lo = Math.min(lo, pos[i]);
        hi = Math.max(hi, pos[i]);
      }
      expect(a.min![c]).toBe(lo);
      expect(a.max![c]).toBe(hi);
    }
    // 1.8 m tall, on the ground, facing +Z.
    expect(a.min![1]).toBeGreaterThan(-0.02);
    expect(a.max![1]).toBeGreaterThan(1.8);
    expect(a.max![1]).toBeLessThan(2.0);
  });

  it('has one material per palette ramp used, emissive for the living light', () => {
    const ramps = RAMP_SPECS.hero.ramps;
    const names = glb.json.materials.map((m) => m.name);
    expect(new Set(names).size).toBe(names.length);
    for (const n of names) expect(ramps.some((r) => r.name === n), n).toBe(true);
    for (const n of ['skin', 'tunic_charcoal', 'hair', 'leather', 'boot_dark', 'moon_silver']) expect(names, n).toContain(n);
    for (const m of glb.json.materials) {
      const ramp = ramps.find((r) => r.name === m.name)!;
      expect(m.emissiveFactor !== undefined, m.name).toBe(ramp.emissive);
      for (const c of m.pbrMetallicRoughness.baseColorFactor) {
        expect(c).toBeGreaterThanOrEqual(0);
        expect(c).toBeLessThanOrEqual(1);
      }
    }
    expect(glb.json.meshes[0].primitives).toHaveLength(names.length);
    // The shell and the blade are double-sided sheets.
    expect(glb.json.materials.find((m) => m.name === 'tunic_charcoal')!.doubleSided).toBe(true);
    expect(glb.json.materials.find((m) => m.name === 'moon_silver')!.doubleSided).toBe(true);
  });

  it('skins to the full humanoid skeleton: inverse bind matrices undo the rest pose exactly', () => {
    const skin = glb.json.skins[0];
    const bones = preset.skeleton.bones;
    expect(skin.joints).toEqual(bones.map((_, i) => i));
    expect(skin.joints.map((j) => glb.json.nodes[j].name)).toEqual(bones.map((b) => b.name));
    const world = worldOf(glb);
    const ibm = readAccessor(glb, skin.inverseBindMatrices);
    const rest = poseTrack(preset, restClip(walk));
    bones.forEach((b, j) => {
      const m = ibm.slice(j * 16, j * 16 + 16);
      const w = world[j];
      // The joint's world position matches the engine's FK, and IBM maps it to the origin.
      for (let c = 0; c < 3; c++) expect(w.pos[c]).toBeCloseTo(rest.pos[j * 3 + c], 5);
      const o = [m[0] * w.pos[0] + m[4] * w.pos[1] + m[8] * w.pos[2] + m[12], m[1] * w.pos[0] + m[5] * w.pos[1] + m[9] * w.pos[2] + m[13], m[2] * w.pos[0] + m[6] * w.pos[1] + m[10] * w.pos[2] + m[14]];
      for (let c = 0; c < 3; c++) expect(Math.abs(o[c]), `${b.name} origin`).toBeLessThan(1e-5);
      // IBM rotation times the joint's world axes is the identity.
      for (const [axis, col] of [[[1, 0, 0], 0], [[0, 1, 0], 1], [[0, 0, 1], 2]] as [Vec3, number][]) {
        const a = qRotate(w.rot, axis);
        const r = [m[0] * a[0] + m[4] * a[1] + m[8] * a[2], m[1] * a[0] + m[5] * a[1] + m[9] * a[2], m[2] * a[0] + m[6] * a[1] + m[10] * a[2]];
        for (let c = 0; c < 3; c++) expect(r[c]).toBeCloseTo(c === col ? 1 : 0, 5);
      }
    });
    // Every vertex follows exactly one joint.
    const prim = glb.json.meshes[0].primitives[0];
    const joints = readAccessor(glb, prim.attributes.JOINTS_0);
    const weights = readAccessor(glb, prim.attributes.WEIGHTS_0);
    const used = new Set<number>();
    for (let i = 0; i < joints.length; i += 4) {
      used.add(joints[i]);
      expect(weights[i]).toBe(1);
    }
    for (const name of ['Hips', 'Chest', 'Head', 'LeftUpperArm', 'RightLowerArm', 'LeftHand', 'RightUpperLeg', 'LeftLowerLeg', 'RightFoot']) expect(used.has(bones.findIndex((b) => b.name === name)), name).toBe(true);
  });

  it('binds each part to the bone that moves it: head vertices to the head, the sword to the right hand', () => {
    const prim = glb.json.meshes[0].primitives[0];
    const pos = readAccessor(glb, prim.attributes.POSITION);
    const joints = readAccessor(glb, prim.attributes.JOINTS_0);
    const bones = preset.skeleton.bones.map((b) => b.name);
    const ofJoint = (name: string): number[] => {
      const j = bones.indexOf(name);
      const out: number[] = [];
      for (let v = 0; v < joints.length / 4; v++) if (joints[v * 4] === j) out.push(v);
      return out;
    };
    const ys = (vs: number[]): number[] => vs.map((v) => pos[v * 3 + 1]);
    expect(Math.min(...ys(ofJoint('Head')))).toBeGreaterThan(1.45);
    expect(Math.max(...ys(ofJoint('LeftFoot')))).toBeLessThan(0.25);
    expect(Math.max(...ys(ofJoint('LeftLowerLeg')))).toBeLessThan(0.7);
    // The blade tip is 1.22 m from the right hand, and only RightHand vertices reach that far.
    const hand = worldOf(glb)[bones.indexOf('RightHand')].pos;
    let far = 0;
    for (const v of ofJoint('RightHand')) far = Math.max(far, Math.hypot(pos[v * 3] - hand[0], pos[v * 3 + 1] - hand[1], pos[v * 3 + 2] - hand[2]));
    expect(far).toBeGreaterThan(1.1);
    // Left-side vertices are on the +X side.
    for (const v of ofJoint('LeftLowerArm')) expect(pos[v * 3]).toBeGreaterThan(0.1);
  });

  it('exports the CF_ sockets as nodes under their bones', () => {
    const names = glb.json.nodes.map((n) => n.name);
    for (const s of preset.skeleton.sockets) {
      const i = names.indexOf(s.name);
      expect(i, s.name).toBeGreaterThanOrEqual(0);
      const parent = glb.json.nodes.findIndex((n) => (n.children ?? []).includes(i));
      expect(glb.json.nodes[parent].name).toBe(s.bone);
    }
    expect(names).toContain('CF_Weapon_R');
    expect(names).toContain('CF_Halo');
  });

  it('exports each clip as an animation whose keys reproduce the engine FK at every key', () => {
    expect(glb.json.animations!.map((a) => a.name)).toEqual(['walk_armed', 'crystal_slash']);
    for (const [clip, anim] of [[walk, glb.json.animations![0]], [slash, glb.json.animations![1]]] as const) {
      expect(anim.channels).toHaveLength(clip.bones.length + 1);
      const times = readAccessor(glb, anim.samplers[0].input);
      // A looping clip gets a closing key one period after the first.
      expect(times).toHaveLength(clip.keys.length + (clip.periodic ? 1 : 0));
      expect(times[0]).toBe(0);
      if (clip.periodic) expect(times[times.length - 1]).toBeCloseTo(clip.period_ms / 1000, 6);
      const track = poseTrack(preset, clip);
      const nb = track.bones.length;
      for (let k = 0; k < clip.keys.length; k++) {
        const rot = new Map<number, Quat>();
        const tr = new Map<number, Vec3>();
        for (const c of anim.channels) {
          const out = readAccessor(glb, anim.samplers[c.sampler].output);
          if (c.target.path === 'rotation') rot.set(c.target.node, out.slice(k * 4, k * 4 + 4) as Quat);
          else tr.set(c.target.node, out.slice(k * 3, k * 3 + 3) as Vec3);
        }
        const world = worldOf(glb, rot, tr);
        const tick = track.key_ticks[k];
        for (let b = 0; b < nb; b++) for (let c = 0; c < 3; c++) expect(world[b].pos[c], `${clip.id} key ${k} ${track.bones[b]}`).toBeCloseTo(track.pos[(tick * nb + b) * 3 + c], 4);
      }
      if (clip.periodic) {
        for (const s of anim.samplers) {
          const out = readAccessor(glb, s.output);
          const comps = out.length / times.length;
          for (let c = 0; c < comps; c++) expect(out[out.length - comps + c]).toBeCloseTo(out[c], 6);
        }
      }
    }
  });

  it.each(CAST_IDS)('%s exports, parses back sound, and is pinned', (id) => {
    const p = CAST_PRESETS[id]();
    const out = exportGlb(p, { clips: [gameplayClip('idle_unarmed', { preset: p }), gameplayClip('walk_unarmed', { preset: p })] });
    const g = parseGlb(out);
    expect(checkGlb(g)).toEqual([]);
    expect(g.json.skins[0].joints).toHaveLength(p.skeleton.bones.length);
    expect(g.json.animations).toHaveLength(2);
    expect(g.json.extras.ramp_spec).toBe(p.ramp_spec);
    const ramps = RAMP_SPECS[p.ramp_spec].ramps;
    for (const m of g.json.materials) expect(ramps.some((r) => r.name === m.name)).toBe(true);
    expect(sha256Hex(exportGlb(CAST_PRESETS[id](), { clips: [gameplayClip('idle_unarmed', { preset: p }), gameplayClip('walk_unarmed', { preset: p })] }))).toBe(sha256Hex(out));
    golden(`${id}/none/${id}.glb`, sha256Hex(out));
  });

  it('bare export leaves the attire off; a body-only file is smaller', () => {
    const bare = parseGlb(exportGlb(preset, { bare: true }));
    expect(checkGlb(bare)).toEqual([]);
    expect(bare.json.materials.map((m) => m.name)).toEqual(['skin']);
    expect(bare.json.animations).toBeUndefined();
    expect(bare.bin.length).toBeLessThan(glb.bin.length);
  });

  it('NEGATIVE: a damaged container is refused', () => {
    const cut = bytes.slice(0, bytes.length - 4);
    expect(() => parseGlb(cut)).toThrow(/length field/);
    const magic = bytes.slice();
    magic[0] = 0x47;
    expect(() => parseGlb(magic)).toThrow(/bad magic/);
    const v1 = bytes.slice();
    v1[4] = 1;
    expect(() => parseGlb(v1)).toThrow(/version 2/);
    expect(() => parseGlb(new Uint8Array(8))).toThrow(/too short/);
  });

  it('NEGATIVE: a file whose accessors, indices, joints or weights are wrong fails the check', () => {
    const clone = (): ParsedGlb => ({ json: structuredClone(glb.json), bin: glb.bin.slice() });
    const prim = glb.json.meshes[0].primitives[0];
    // An accessor that claims more elements than its bufferView holds.
    const a = clone();
    a.json.accessors[prim.attributes.POSITION].count += 1;
    expect(checkGlb(a).join(' ')).toMatch(/runs past its bufferView/);
    // An index that points past the last vertex.
    const b = clone();
    const iv = b.json.bufferViews[b.json.accessors[prim.indices].bufferView];
    new DataView(b.bin.buffer, b.bin.byteOffset + iv.byteOffset, 4).setUint32(0, 0x7fffffff, true);
    expect(checkGlb(b)).toContain('index out of range');
    // A joint that does not exist.
    const c = clone();
    const jv = c.json.bufferViews[c.json.accessors[prim.attributes.JOINTS_0].bufferView];
    c.bin[jv.byteOffset] = 200;
    expect(checkGlb(c)).toContain('joint index out of range');
    // A weight that no longer sums to 1.
    const d = clone();
    const wv = d.json.bufferViews[d.json.accessors[prim.attributes.WEIGHTS_0].bufferView];
    new DataView(d.bin.buffer, d.bin.byteOffset + wv.byteOffset, 4).setFloat32(0, 0.5, true);
    expect(checkGlb(d)).toContain('weights do not sum to 1');
    // A skin with a joint too few.
    const e = clone();
    e.json.skins[0].joints.pop();
    expect(checkGlb(e)).toContain('inverse bind matrix count differs from joint count');
    // The untouched file is sound.
    expect(checkGlb(clone())).toEqual([]);
  });
});
