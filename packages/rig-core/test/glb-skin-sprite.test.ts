import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DIRS_8, decodePng, type GlbAnimChannelSpec, type GlbJointNode } from '@sakugra/contracts';
import {
  PART_CLOTH,
  PART_WEAPON,
  autoDetectHumanoidRigMap,
  bakeRiggedGlbSpriteSheet,
  buildSyntheticSkinnedGlbWarrior,
  evaluateSkinnedGlbPose,
  parseRiggedGlb,
  sampleChannelValue,
} from '../src/index.ts';

function readPngIhdr(png: Uint8Array): { width: number; height: number } {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return { width: dv.getUint32(16, false), height: dv.getUint32(20, false) };
}

describe('glbSkinImport', () => {
  const warriorBytes = buildSyntheticSkinnedGlbWarrior();
  const rigged = parseRiggedGlb(warriorBytes);

  it('builds and parses a valid binary glTF 2.0 container with skinning and clips', () => {
    const dv = new DataView(warriorBytes.buffer, warriorBytes.byteOffset, warriorBytes.byteLength);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(4, true)).toBe(2);
    expect(dv.getUint32(8, true)).toBe(warriorBytes.byteLength);
    expect(warriorBytes.byteLength % 4).toBe(0);

    expect(rigged.nodes.length).toBe(19);
    expect(rigged.skins.length).toBe(1);
    expect(rigged.skins[0].joints.length).toBe(18);
    expect(rigged.clips.map((c) => c.name)).toEqual(['slash_combo', 'walk_cycle']);
    expect(rigged.mesh.vertexCount).toBeGreaterThan(200);
    expect(rigged.mesh.triangleCount).toBeGreaterThan(200);

    // Every vertex has normalized weights summing to 1 and at least some blended multi-bone vertices
    let blendedCount = 0;
    for (let v = 0; v < rigged.mesh.vertexCount; v++) {
      const w0 = rigged.mesh.weights0[v * 4];
      const w1 = rigged.mesh.weights0[v * 4 + 1];
      const w2 = rigged.mesh.weights0[v * 4 + 2];
      const w3 = rigged.mesh.weights0[v * 4 + 3];
      expect(w0 + w1 + w2 + w3).toBeCloseTo(1, 5);
      if (w0 > 0.05 && w1 > 0.05) blendedCount++;
    }
    expect(blendedCount).toBeGreaterThan(40);
  });

  it('auto-detects standard, mixamorig-prefixed, and Blender humanoid bones with clean fallbacks', () => {
    const map = rigged.autoRig;
    expect(rigged.nodes[map.rightHand].name).toBe('RightHand');
    expect(rigged.nodes[map.leftHand].name).toBe('LeftHand');
    expect(rigged.nodes[map.head].name).toBe('Head');
    expect(rigged.nodes[map.neck].name).toBe('Neck');
    expect(rigged.nodes[map.spine].name).toBe('Chest');
    expect(rigged.nodes[map.leftFoot].name).toBe('LeftFoot');
    expect(rigged.nodes[map.rightFoot].name).toBe('RightFoot');

    const prefixedNodes: GlbJointNode[] = [
      { index: 0, name: 'mixamorig:Hips', parentIndex: -1, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], children: [1] },
      { index: 1, name: 'mixamorig:Spine2', parentIndex: 0, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], children: [2, 3, 4] },
      { index: 2, name: 'mixamorig:Neck', parentIndex: 1, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], children: [5] },
      { index: 3, name: 'hand.R', parentIndex: 1, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], children: [] },
      { index: 4, name: 'hand.L', parentIndex: 1, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], children: [] },
      { index: 5, name: 'mixamorig:Head', parentIndex: 2, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], children: [] },
      { index: 6, name: 'foot.L', parentIndex: 0, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], children: [] },
      { index: 7, name: 'foot.R', parentIndex: 0, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], children: [] },
    ];
    expect(autoDetectHumanoidRigMap(prefixedNodes)).toEqual({
      rightHand: 3,
      leftHand: 4,
      head: 5,
      neck: 2,
      spine: 1,
      leftFoot: 6,
      rightFoot: 7,
    });

    const fallback = autoDetectHumanoidRigMap([
      { index: 0, name: 'bone_0', parentIndex: -1, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1], children: [] },
    ]);
    expect(fallback).toEqual({ rightHand: 0, leftHand: 0, head: 0, neck: 0, spine: 0, leftFoot: 0, rightFoot: 0 });
  });

  it('evaluates STEP, LINEAR, and CUBICSPLINE animation samplers accurately', () => {
    const out = [0, 0, 0, 1];
    const stepCh: GlbAnimChannelSpec = {
      nodeIndex: 0,
      path: 'translation',
      interpolation: 'STEP',
      times: new Float32Array([0, 1, 2]),
      values: new Float32Array([0, 0, 0, 10, 0, 0, 20, 0, 0]),
    };
    sampleChannelValue(stepCh, 0.9, out);
    expect(out.slice(0, 3)).toEqual([0, 0, 0]);
    sampleChannelValue(stepCh, 1.0, out);
    expect(out.slice(0, 3)).toEqual([10, 0, 0]);

    const linRotCh: GlbAnimChannelSpec = {
      nodeIndex: 0,
      path: 'rotation',
      interpolation: 'LINEAR',
      times: new Float32Array([0, 1]),
      // 0 deg -> 90 deg about +Y (with opposite sign on second quat to verify shortest-arc hemisphere)
      values: new Float32Array([0, 0, 0, 1, 0, -Math.SQRT1_2, 0, -Math.SQRT1_2]),
    };
    sampleChannelValue(linRotCh, 0.5, out);
    const len = Math.hypot(out[0], out[1], out[2], out[3]);
    expect(len).toBeCloseTo(1, 5);
    expect(Math.abs(out[1])).toBeCloseTo(Math.sin(Math.PI / 8), 4);

    const cubicCh: GlbAnimChannelSpec = {
      nodeIndex: 0,
      path: 'scale',
      interpolation: 'CUBICSPLINE',
      times: new Float32Array([0, 1]),
      // [in0, val0, out0, in1, val1, out1]
      values: new Float32Array([
        0, 0, 0, 1, 1, 1, 3, 0, 0,
        3, 0, 0, 2, 2, 2, 0, 0, 0,
      ]),
    };
    sampleChannelValue(cubicCh, 0.5, out);
    // At s=0.5, h00=0.5, h10=0.125, h01=0.5, h11=-0.125 -> 0.5*1 + 0.125*3 + 0.5*2 - 0.125*3 = 1.5
    expect(out[0]).toBeCloseTo(1.5, 5);
    expect(out[1]).toBeCloseTo(1.5, 5);
  });

  it('deforms unified skin smoothly across slash_combo frames with valid unit normals', () => {
    const p0 = evaluateSkinnedGlbPose(rigged, 0, 0.2);
    const p1 = evaluateSkinnedGlbPose(rigged, 0, 0.4);
    expect(p0.jointWorld.length).toBe(18);
    expect(p0.nodeWorld[rigged.autoRig.rightHand].mat4.length).toBe(16);

    const rh0 = p0.nodeWorld[rigged.autoRig.rightHand].pos;
    const rh1 = p1.nodeWorld[rigged.autoRig.rightHand].pos;
    const handShift = Math.hypot(rh1[0] - rh0[0], rh1[1] - rh0[1], rh1[2] - rh0[2]);
    expect(handShift).toBeGreaterThan(0.4);

    let maxVertDelta = 0;
    for (let i = 0; i < p0.mesh.positions.length; i += 3) {
      const d = Math.hypot(
        p1.mesh.positions[i] - p0.mesh.positions[i],
        p1.mesh.positions[i + 1] - p0.mesh.positions[i + 1],
        p1.mesh.positions[i + 2] - p0.mesh.positions[i + 2],
      );
      if (d > maxVertDelta) maxVertDelta = d;
    }
    expect(maxVertDelta).toBeGreaterThan(0.35);

    for (let v = 0; v < p1.mesh.vertexCount; v++) {
      const l = Math.hypot(p1.mesh.normals[v * 3], p1.mesh.normals[v * 3 + 1], p1.mesh.normals[v * 3 + 2]);
      expect(l).toBeCloseTo(1, 4);
    }
  });

  it('decomposes node matrix, synthesizes missing normals, and reads u16 JOINTS_0 + normalized u8 WEIGHTS_0', () => {
    // Minimal 1-tri skinned GLB with matrix node, no NORMAL, u16 JOINTS_0, normalized u8 WEIGHTS_0
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const j16 = new Uint16Array([0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0]);
    const w8 = new Uint8Array([255, 0, 0, 0, 128, 128, 0, 0, 0, 255, 0, 0]);
    const ibm = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const binParts = [new Uint8Array(pos.buffer), new Uint8Array(j16.buffer), new Uint8Array(w8.buffer), new Uint8Array(ibm.buffer)];
    const offs: number[] = [];
    let bl = 0;
    for (const p of binParts) { offs.push(bl); bl += Math.ceil(p.byteLength / 4) * 4; }
    const bin = new Uint8Array(bl);
    binParts.forEach((p, i) => bin.set(p, offs[i]));
    const json = JSON.stringify({
      asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 2] }],
      nodes: [
        { name: 'Root', matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1], children: [1] },
        { name: 'RightHand', translation: [0, 0.5, 0] },
        { name: 'TriMesh', mesh: 0, skin: 0 },
      ],
      skins: [{ joints: [0, 1], inverseBindMatrices: 3 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
        { bufferView: 1, componentType: 5123, count: 3, type: 'VEC4' },
        { bufferView: 2, componentType: 5121, normalized: true, count: 3, type: 'VEC4' },
        { bufferView: 3, componentType: 5126, count: 2, type: 'MAT4' },
      ],
      bufferViews: binParts.map((p, i) => ({ buffer: 0, byteOffset: offs[i], byteLength: p.byteLength })),
      buffers: [{ byteLength: bl }],
    });
    const jl = Math.ceil(json.length / 4) * 4, tot = 20 + jl + 8 + bl, glb = new Uint8Array(tot), dv = new DataView(glb.buffer);
    dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, tot, true);
    dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true);
    for (let i = 0; i < jl; i++) glb[20 + i] = i < json.length ? json.charCodeAt(i) : 0x20;
    dv.setUint32(20 + jl, bl, true); dv.setUint32(24 + jl, 0x004e4942, true); glb.set(bin, 28 + jl);

    const p = parseRiggedGlb(glb);
    expect(p.nodes[0].translation).toEqual([0, 1, 0]);
    expect(p.mesh.weights0[4]).toBeCloseTo(0.5, 5);
    expect(p.mesh.weights0[5]).toBeCloseTo(0.5, 5);
    expect(p.mesh.normals[2]).toBeCloseTo(1, 5);
    const ev = evaluateSkinnedGlbPose(p, 0, 0);
    expect(ev.mesh.positions[4]).toBeCloseTo(1.25, 5);
    expect(ev.mesh.positions[7]).toBeCloseTo(2.5, 5);
  });
});

describe('glbSpriteBake', () => {
  it('bakes 8-dir x K sprites with katana socket, crescent smear, Verlet scarf, distinct boxes, PNGs, and .tres', () => {
    const warriorBytes = buildSyntheticSkinnedGlbWarrior();
    const opts = {
      clipName: 'slash_combo',
      keyCount: 6,
      cellSize: 64,
      cartridgeId: 'sobel_ascii',
      socket: { weaponId: 'katana', scale: 1, smearOnStrike: true },
      cloth: { kind: 'scarf' as const, rungs: 6, lengthMetres: 0.65, colorHex: '#c41028' },
      loop: true,
    };

    const res1 = bakeRiggedGlbSpriteSheet(warriorBytes, opts);
    const res2 = bakeRiggedGlbSpriteSheet(warriorBytes, opts);

    expect(PART_CLOTH).toBe(220);
    expect(PART_WEAPON).toBe(240);
    expect(res1.width).toBe(6 * 64);
    expect(res1.height).toBe(8 * 64);
    expect(res1.cols).toBe(6);
    expect(res1.rows).toBe(8);
    expect(res1.dirs).toEqual(DIRS_8);
    expect(res1.ai_generated_pixels).toBe(0);
    expect(res1.boxes.length).toBe(8 * 6);

    // Determinism
    expect(res1.diffuseSha256).toBe(res2.diffuseSha256);
    expect(res1.normalSha256).toBe(res2.normalSha256);

    // PNG IHDR dimensions & decode
    expect(readPngIhdr(res1.diffusePng)).toEqual({ width: 384, height: 512 });
    expect(readPngIhdr(res1.normalPng)).toEqual({ width: 384, height: 512 });
    const decDiff = decodePng(res1.diffusePng);
    const decNorm = decodePng(res1.normalPng);
    expect(decDiff.rgba.length).toBe(384 * 512 * 4);
    expect(decNorm.rgba.length).toBe(384 * 512 * 4);

    // Every cell has hurtbox, weaponHitbox distinct from hurtbox, and weaponAnchor
    let distinctBoxes = 0;
    for (const box of res1.boxes) {
      expect(box.hurtbox).not.toBeNull();
      expect(box.weaponHitbox).not.toBeNull();
      expect(box.weaponAnchor).not.toBeNull();
      const [hx, hy, hw, hh] = box.hurtbox!;
      const [wx, wy, ww, wh] = box.weaponHitbox!;
      expect(hw).toBeGreaterThan(2);
      expect(hh).toBeGreaterThan(10);
      expect(ww).toBeGreaterThan(0);
      expect(wh).toBeGreaterThan(0);
      if (wx !== hx || wy !== hy || ww !== hw || wh !== hh) distinctBoxes++;
    }
    expect(distinctBoxes).toBe(res1.boxes.length);

    // Godot 4 SpriteFrames .tres sanity
    expect(res1.godotTres).toContain('[gd_resource type="SpriteFrames"');
    expect(res1.godotTres).toContain('CanvasTexture');
    expect(res1.godotTres).toContain('Rect2(320, 448, 64, 64)');
    expect(res1.godotTres).toContain('&"slash_combo_sw"');
  });

  it('supports greatsword + cape and obeys strict hygiene & size guardrails', () => {
    const parsed = parseRiggedGlb(buildSyntheticSkinnedGlbWarrior());
    const res = bakeRiggedGlbSpriteSheet(parsed, {
      clipName: 'walk_cycle',
      keyCount: 4,
      cellSize: 96,
      cartridgeId: 'dore_engraving',
      socket: { jointName: 'RightHand', weaponId: 'greatsword', scale: 1.05, smearOnStrike: false },
      cloth: { pinJointName: 'Neck', kind: 'cape', rungs: 5, lengthMetres: 0.78 },
      loop: true,
    });
    expect(res.width).toBe(4 * 96);
    expect(res.height).toBe(8 * 96);
    expect(res.boxes.every((b) => b.hurtbox !== null && b.weaponHitbox !== null)).toBe(true);

    for (const rel of ['../src/glbSkinImport.ts', '../src/glbWarriorFixture.ts', '../src/glbSpriteBake.ts']) {
      const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
      expect(Buffer.byteLength(src, 'utf8')).toBeLessThan(23_500);
      expect(src).not.toMatch(/from 'node:|\bdocument\.|\bwindow\./);
      expect(src).not.toMatch(/Math\.(sin|cos|tan|atan2?|pow|exp|log\w*|random|hypot)\b/);
      expect(src).not.toContain('Sakugra');
      expect(src).not.toMatch(/@sakugra\/|#FFE845/i);
      expect(src).not.toContain('\r\n');
    }

    const staffRes = bakeRiggedGlbSpriteSheet(parsed, {
      clipName: 'slash_combo',
      keyCount: 5,
      cellSize: 64,
      cartridgeId: 'cad_cutaway',
      socket: { weaponId: 'staff', scale: 0.9, smearOnStrike: true },
    });
    expect(staffRes.cols).toBe(5);
    expect(staffRes.boxes.length).toBe(40);
    expect(staffRes.boxes.some((b) => b.weaponHitbox !== null)).toBe(true);
  });
});
