import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { encodePng, hexToRgbTuple, qRotate, qFromAxisAngle, qMul, resolveStyleCartridge, sha256Hex, type Vec3 } from '@sakugra/contracts';
import { ATELIER_TOOLS, HeroHandActor, PART, TOOL_PART, computeHandPinchSocket, handPinchPose, placeToolMesh, recomputeHandNormals } from '@sakugra/rig-core';
import {
  bake8DirMocapSpriteSheet,
  rasterizeOrtho,
  retargetPoseSequenceToHumanoid,
  shadeGBuffer,
  synthPoseLandmarkClip,
  type HumanoidRetargetResult,
  type OrthoMesh,
  type TurntableSheet,
} from '../src/index.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = join(ROOT, '.tools/tmp/out');
const TRACKS = resolve(ROOT, '../sakugra-irl-demo-video/.tools/tmp/stage2/tracks');
const PROOF_CART = 'dreamscape_sunlit_portal';

/** Real pre-extracted track when present, else a synthetic stand-in (CI and the public split never need the file). */
function loadClip(shot: string, fallback: 'walk' | 'spin'): { name: string; frames: number[][][]; fps: number; real: boolean } {
  const p = join(TRACKS, `${shot}.filtered.json`);
  if (existsSync(p)) {
    const d = JSON.parse(readFileSync(p, 'utf8')) as { fps: number; pose_world: number[][][] };
    return { name: shot, frames: d.pose_world, fps: d.fps, real: true };
  }
  return { name: `${shot}:synthetic_${fallback}`, frames: synthPoseLandmarkClip({ kind: fallback, frames: 180 }), fps: 60, real: false };
}

const len = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

function checkPins(r: HumanoidRetargetResult): void {
  const t = r.telemetry;
  expect(t.footSkateMmMax).toBeLessThan(0.05);
  expect(t.unreachable).toBe(0);
  expect(t.kneeMinDeg).toBeGreaterThan(5);
  for (const s of r.spans) {
    const side = s.foot === 0 ? 'l' : 'r';
    const a0 = r.frames[s.start].joints[`ankle_${side}`];
    for (let i = s.start; i <= s.end; i++) {
      const j = r.frames[i].joints;
      expect(r.frames[i].lockWeight[s.foot]).toBe(1);
      expect(len(j[`ankle_${side}`], a0)).toBeLessThan(5e-8);
      expect(Math.abs(j[`heel_${side}`][1] - r.groundY)).toBeLessThan(5e-8);
      expect(Math.abs(j[`toe_${side}`][1] - r.groundY)).toBeLessThan(5e-8);
    }
  }
  // Rig-core lengths are constant across the clip, pinned or free.
  const d = r.dims;
  for (const f of r.frames) {
    for (const s of ['l', 'r'] as const) {
      expect(len(f.joints[`hip_${s}`], f.joints[`knee_${s}`])).toBeCloseTo(d.upper_leg, 9);
      expect(len(f.joints[`knee_${s}`], f.joints[`ankle_${s}`])).toBeCloseTo(d.lower_leg, 9);
      expect(len(f.joints[`shoulder_${s}`], f.joints[`elbow_${s}`])).toBeCloseTo(d.upper_arm, 9);
    }
  }
}

describe('Slice H4: foot-locked humanoid retargeter', () => {
  it('pins a synthetic walk with 0 mm skate, both feet stepping and smooth unpinned transitions', () => {
    const r = retargetPoseSequenceToHumanoid(synthPoseLandmarkClip({ kind: 'walk', frames: 120 }));
    checkPins(r);
    expect(r.telemetry.leftContacts).toBeGreaterThanOrEqual(2);
    expect(r.telemetry.rightContacts).toBeGreaterThanOrEqual(2);
    // Ease in / out: the lock weight passes through intermediate values, never jumps 0 -> 1.
    const w = r.frames.map((f) => f.lockWeight[0]);
    expect(w.some((x) => x > 0 && x < 1)).toBe(true);
    for (let i = 1; i < w.length; i++) expect(Math.abs(w[i] - w[i - 1])).toBeLessThan(0.9);
    console.log('[H4] synthetic walk', JSON.stringify(r.telemetry));
  });

  it('unwraps a full 360 degree spin and keeps the pivot foot planted', () => {
    const r = retargetPoseSequenceToHumanoid(synthPoseLandmarkClip({ kind: 'spin', frames: 180, turns: 1 }));
    checkPins(r);
    expect(r.telemetry.yawSpanDeg).toBeGreaterThan(330);
    expect(r.telemetry.yawSpanDeg).toBeLessThan(390);
    expect(r.frames.every((f) => Number.isFinite(f.angles.torsoPitch) && Number.isFinite(f.angles.knee[0]))).toBe(true);
    console.log('[H4] synthetic spin', JSON.stringify(r.telemetry));
  });

  for (const [shot, fb] of [['shot2_IMG_8750', 'walk'], ['shot5_IMG_8751', 'spin']] as const) {
    it(`retargets the pre-extracted capture ${shot} (synthetic fallback when absent)`, () => {
      const clip = loadClip(shot, fb);
      const r = retargetPoseSequenceToHumanoid(clip.frames, { fps: clip.fps });
      expect(r.frames).toHaveLength(clip.frames.length);
      checkPins(r);
      expect(r.telemetry.leftContacts + r.telemetry.rightContacts).toBeGreaterThan(0);
      console.log(`[H4] ${clip.name} (real=${clip.real})`, JSON.stringify(r.telemetry));
    });
  }
});

/** Copy cell (row, col) out of a sheet. */
function cellOf(s: TurntableSheet, row: number, col: number): Uint8Array {
  const c = s.cellSize;
  const out = new Uint8Array(c * c * 4);
  for (let y = 0; y < c; y++) out.set(s.rgba.subarray(((row * c + y) * s.width + col * c) * 4, ((row * c + y) * s.width + (col + 1) * c) * 4), y * c * 4);
  return out;
}

/** Tight 2 x 2 nearest-neighbour proof: rows of cells cropped to their union silhouette box and enlarged k times. */
function proofGrid(cells: Uint8Array[][], size: number, k: number, bg: [number, number, number]): { w: number; h: number; png: Uint8Array } {
  let x0 = size, y0 = size, x1 = -1, y1 = -1;
  for (const row of cells) for (const c of row) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (c[(y * size + x) * 4 + 3]) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  x0 = Math.max(0, x0 - 1);
  y0 = Math.max(0, y0 - 1);
  x1 = Math.min(size - 1, x1 + 1);
  y1 = Math.min(size - 1, y1 + 1);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1, gap = 1;
  const cols = cells[0].length, rows = cells.length;
  const w = (cols * cw + (cols - 1) * gap) * k, h = (rows * ch + (rows - 1) * gap) * k;
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) out.set([bg[0] >> 1, bg[1] >> 1, bg[2] >> 1, 255], i * 4);
  cells.forEach((row, r) => row.forEach((c, q) => {
    for (let y = 0; y < ch * k; y++) for (let x = 0; x < cw * k; x++) {
      const si = ((y0 + ((y / k) | 0)) * size + x0 + ((x / k) | 0)) * 4;
      const ox = q * (cw + gap) * k + x, oy = r * (ch + gap) * k + y;
      out.set(c[si + 3] ? c.subarray(si, si + 4) : [bg[0], bg[1], bg[2], 255], (oy * w + ox) * 4);
    }
  }));
  return { w, h, png: encodePng(w, h, out) };
}

describe('Slice H4: 8-direction Verlet turntable sprite sheet', () => {
  const walk = retargetPoseSequenceToHumanoid(synthPoseLandmarkClip({ kind: 'walk', frames: 120 }));

  it('bakes an 8 x N sheet with no clipped edges, no torso cut lines, no floating islands and one weapon socket', () => {
    const s = bake8DirMocapSpriteSheet({ retarget: walk, cellSize: 64, frames: 8, cartridge: 'carved_linocut' });
    expect([s.width, s.height, s.rows, s.cols]).toEqual([8 * 64, 8 * 64, 8, 8]);
    expect(s.headingsDeg).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);
    const m = s.metrics;
    expect(m.clippedEdgePx).toBe(0);
    expect(m.torsoCutLines).toBe(0);
    expect(m.floatingIslands).toBe(0);
    expect(m.weaponSocketLenM).toHaveLength(8);
    expect(m.weaponSocketSpreadM).toBeLessThan(1e-9);
    expect(m.coveragePx.every((c) => c > 120)).toBe(true);
    // Non-rigid Verlet follow-through, pre-warmed so frame 0 does not pop.
    expect(m.clothFollowMm).toBeGreaterThan(5);
    expect(m.clothPrewarmResidualMm).toBeLessThan(0.5);
    // Transparent background, opaque figure.
    expect(s.rgba[3]).toBe(0);
    expect(s.rgba.some((v, i) => i % 4 === 3 && v === 255)).toBe(true);
    // Deterministic bytes.
    expect(sha256Hex(bake8DirMocapSpriteSheet({ retarget: walk, cellSize: 64, frames: 8, cartridge: 'carved_linocut' }).rgba)).toBe(sha256Hex(s.rgba));
    console.log('[H4] sheet metrics', JSON.stringify({ ...m, coveragePx: undefined, weaponSocketLenM: m.weaponSocketLenM[0] }), 'px/m', s.pxPerMetre.toFixed(2));
  });

  it('shades through any style cartridge and moves the scarf between frames', () => {
    const a = bake8DirMocapSpriteSheet({ retarget: walk, cellSize: 64, frames: 4, cartridge: 'risograph_2ink', headingsDeg: [90] });
    const b = bake8DirMocapSpriteSheet({ retarget: walk, cellSize: 64, frames: 4, cartridge: PROOF_CART, headingsDeg: [90] });
    expect(sha256Hex(a.rgba)).not.toBe(sha256Hex(b.rgba));
    const cells = [0, 1, 2, 3].map((c) => sha256Hex(cellOf(a, 0, c)));
    expect(new Set(cells).size).toBe(4);
    expect(() => bake8DirMocapSpriteSheet({ retarget: walk, cartridge: 'no_such_style' })).toThrow(/unknown cartridge/);
  });

  it('writes the 12x 2-up foot-planted proof (0 / 135 and 45 / 225 degrees)', () => {
    const clip = loadClip('shot2_IMG_8750', 'walk');
    const r = retargetPoseSequenceToHumanoid(clip.frames, { fps: clip.fps });
    const both = r.frames.findIndex((f) => f.lockWeight[0] === 1 && f.lockWeight[1] === 1);
    const one = r.frames.findIndex((f) => f.lockWeight[0] === 1 || f.lockWeight[1] === 1);
    const frame = both >= 0 ? both : Math.max(0, one);
    expect(r.frames[frame].lockWeight.some((w) => w === 1)).toBe(true);
    const s = bake8DirMocapSpriteSheet({ retarget: r, cellSize: 64, frameIndices: [frame], cartridge: PROOF_CART });
    expect(s.metrics.clippedEdgePx + s.metrics.torsoCutLines + s.metrics.floatingIslands).toBe(0);
    const at = (deg: number): Uint8Array => cellOf(s, s.headingsDeg.indexOf(deg), 0);
    const bg = hexToRgbTuple(resolveStyleCartridge(PROOF_CART)!.bgHex);
    const proof = proofGrid([[at(0), at(135)], [at(45), at(225)]], 64, 12, bg);
    mkdirSync(OUT, { recursive: true });
    const path = join(OUT, 'h4_mocap_sprite_12x_2up.png');
    writeFileSync(path, proof.png);
    expect(readFileSync(path).subarray(1, 4).toString()).toBe('PNG');
    expect(proof.w % 12).toBe(0);
    console.log(`[H4] proof ${path} ${proof.w}x${proof.h} from ${clip.name} frame ${frame}`);
  });
});

describe('W2: HeroHandActor + 3 atelier tools on the pinch socket (proof render)', () => {
  it('renders hand + ruling pen / squeegee / burin and writes the proof PNG', () => {
    const cart = resolveStyleCartridge(PROOF_CART)!;
    const toolPart: Record<number, number> = { [TOOL_PART.body]: PART.weapon_b, [TOOL_PART.trim]: PART.weapon, [TOOL_PART.accent]: 4, [TOOL_PART.rubber_b]: PART.cloth };
    const alb: Record<number, [number, number, number]> = { [PART.head]: [226, 178, 146], [PART.weapon_b]: [176, 128, 64], [PART.weapon]: [210, 214, 222], [PART.cloth]: [214, 52, 40] };
    const panel = 192;
    const view3q = qMul(qFromAxisAngle([1, 0, 0], 0.3), qFromAxisAngle([0, 1, 0], 0.9));
    const pinch = handPinchPose('right');
    const panels: Uint8Array[] = [];
    for (const build of Object.values(ATELIER_TOOLS)) {
      const actor = new HeroHandActor('right');
      actor.pose = pinch;
      const skin = actor.skin();
      const sk = computeHandPinchSocket(actor.mesh.boneSegs, actor.pose);
      expect(sk.pinchGap).toBeLessThan(0.04);
      const tool = build();
      const placed = placeToolMesh(tool, sk);
      const V = (src: ArrayLike<number>): Float64Array => {
        const o = new Float64Array(src.length);
        for (let i = 0; i < src.length; i += 3) o.set(qRotate(view3q, [src[i], src[i + 1], src[i + 2]]), i);
        return o;
      };
      const meshes: OrthoMesh[] = [
        { positions: V(skin), normals: V(recomputeHandNormals(skin, actor.mesh)), indices: actor.mesh.indices, part: PART.head },
        { positions: V(placed.positions), normals: V(placed.normals), indices: tool.indices, part: Array.from(tool.partIds, (p) => toolPart[p]) },
      ];
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) {
        x0 = Math.min(x0, m.positions[i]);
        x1 = Math.max(x1, m.positions[i]);
        y0 = Math.min(y0, m.positions[i + 1]);
        y1 = Math.max(y1, m.positions[i + 1]);
      }
      const scale = (panel - 12) / Math.max(x1 - x0, y1 - y0);
      const g = rasterizeOrtho({ capsules: [], meshes }, { width: panel, height: panel, scale, cx: panel / 2 - ((x0 + x1) / 2) * scale, cy: panel / 2 + ((y0 + y1) / 2) * scale });
      const px = shadeGBuffer(g, cart, { albedo: (p) => alb[p] ?? hexToRgbTuple(cart.accentHex), edgeDepth: 0.03 });
      let cover = 0, toolPx = 0;
      for (let i = 0; i < panel * panel; i++) if (px[i * 4 + 3]) {
        cover++;
        if (g.part[i] !== PART.head) toolPx++;
      }
      expect(cover).toBeGreaterThan(panel * panel * 0.08);
      expect(toolPx).toBeGreaterThan(150);
      panels.push(px);
    }
    const k = 3, W = panel * 3 * k, H = panel * k;
    const bg = hexToRgbTuple(cart.bgHex);
    const out = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = panels[Math.floor(x / (panel * k))];
      const si = (((y / k) | 0) * panel + (((x % (panel * k)) / k) | 0)) * 4;
      out.set(p[si + 3] ? p.subarray(si, si + 4) : [bg[0], bg[1], bg[2], 255], (y * W + x) * 4);
    }
    mkdirSync(OUT, { recursive: true });
    const path = join(OUT, 'w2_herohand_tools_proof.png');
    writeFileSync(path, encodePng(W, H, out));
    expect(readFileSync(path).subarray(1, 4).toString()).toBe('PNG');
    console.log(`[W2] proof ${path} ${W}x${H}`);
  });
});
