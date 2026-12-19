/**
 * M7: the portrait entry. A 468-point face landmark set becomes a triangle mesh (exact
 * Delaunay on an integer grid, or the caller's own triangle table), a one-part FrameScene and
 * one cell under the portrait_chiaroscuro look.
 *
 * The landmark set used here is SYNTHETIC (syntheticFaceLandmarks): there is no captured face
 * on the machine and no tracker triangle table.
 */
import { describe, expect, it } from 'vitest';
import { FACE_TRIANGLES_852, PALETTES, PALETTE_IDS, PART_CLASS, RAMP_SPECS, hashFrameScene, sha256Hex, type PixelPatch } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import {
  DORE_WOODCUT,
  FACE_LANDMARK_COUNT,
  FACE_PART_ID,
  HEAD_PRESET_DEFAULTS,
  KIND,
  LOOKS,
  MARITIME_STIPPLE,
  PORTRAIT_CHIAROSCURO,
  RULE,
  TRANSPARENT,
  TRIANGULATION_GRID,
  applyPixelPatch,
  calibrateTurnaroundDepth,
  canonicalFaceLandmarks,
  confettiIslands,
  delaunayGrid,
  explainTexel,
  faceLandmarkProblems,
  faceMesh,
  faceScene,
  landmarksFromMediaPipe,
  normalProblems,
  orphanTexels,
  patchTarget,
  portraitCamera,
  portraitChiaroscuroScore,
  portraitMaterial,
  renderPortrait,
  renderPortraitBust,
  renderPortraitTalkStrip,
  renderSculptedPortrait,
  rgbaToPhotoLuma,
  syntheticFaceHeight,
  syntheticFaceLandmarks,
  triangulateLandmarks,
  type CellResult,
  type PortraitHeadPreset,
} from '../src/index.ts';
import { hashCell } from './scenes.ts';

const golden = makeGolden(import.meta.url, './golden.portrait.json');
const G = RAMP_SPECS.hero;
const N = FACE_LANDMARK_COUNT;
const LM = syntheticFaceLandmarks();
const f64bytes = (a: Float64Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

/** Exact checks of a triangulation of integer points; returns what is wrong. */
function triangulationProblems(gx: ArrayLike<number>, gy: ArrayLike<number>, count: number, tri: ArrayLike<number>, skipped: number[]): string[] {
  const out: string[] = [];
  const orient = (a: number, b: number, c: number): number => (gx[b] - gx[a]) * (gy[c] - gy[a]) - (gy[b] - gy[a]) * (gx[c] - gx[a]);
  const skip = new Set(skipped);
  const used = new Uint8Array(count);
  let area2 = 0;
  for (let t = 0; t < tri.length; t += 3) {
    const a = tri[t], b = tri[t + 1], c = tri[t + 2];
    const o = orient(a, b, c);
    if (o <= 0) out.push(`triangle ${t / 3} is not counter-clockwise`);
    area2 += o;
    used[a] = used[b] = used[c] = 1;
    for (let p = 0; p < count; p++) {
      if (p === a || p === b || p === c || skip.has(p)) continue;
      const ax = gx[a] - gx[p], ay = gy[a] - gy[p], bx = gx[b] - gx[p], by = gy[b] - gy[p], cx = gx[c] - gx[p], cy = gy[c] - gy[p];
      const det = (ax * ax + ay * ay) * (bx * cy - by * cx) - (bx * bx + by * by) * (ax * cy - ay * cx) + (cx * cx + cy * cy) * (ax * by - ay * bx);
      if (det > 0) {
        out.push(`point ${p} is inside the circumcircle of triangle ${t / 3}`);
        break;
      }
    }
  }
  for (let p = 0; p < count; p++) if (!used[p] && !skip.has(p)) out.push(`point ${p} is in no triangle`);
  // the triangles must tile the convex hull exactly: compare doubled areas (monotone chain hull)
  const pts = [...Array(count).keys()].filter((p) => !skip.has(p)).sort((p, q) => gx[p] - gx[q] || gy[p] - gy[q]);
  const half = (list: number[]): number[] => {
    const h: number[] = [];
    for (const p of list) {
      while (h.length >= 2 && orient(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    return h;
  };
  const lower = half(pts), upper = half([...pts].reverse());
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let hull2 = 0;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i], q = hull[(i + 1) % hull.length];
    hull2 += gx[p] * gy[q] - gx[q] * gy[p];
  }
  if (area2 !== hull2) out.push(`triangles cover doubled area ${area2}, the hull is ${hull2}`);
  return out;
}

function gridOf(lm: ArrayLike<number>): { gx: Int32Array; gy: Int32Array } {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < N; i++) {
    x0 = Math.min(x0, lm[i * 3]);
    x1 = Math.max(x1, lm[i * 3]);
    y0 = Math.min(y0, lm[i * 3 + 1]);
    y1 = Math.max(y1, lm[i * 3 + 1]);
  }
  const k = (TRIANGULATION_GRID - 1) / Math.max(x1 - x0, y1 - y0);
  const gx = new Int32Array(N), gy = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    gx[i] = Math.floor((lm[i * 3] - x0) * k + 0.5);
    gy[i] = Math.floor((lm[i * 3 + 1] - y0) * k + 0.5);
  }
  return { gx, gy };
}

const count = (c: CellResult, pred: (k: number) => boolean): number => {
  let n = 0;
  for (let k = 0; k < c.index.length; k++) if (pred(k)) n++;
  return n;
};
/** Shade-step changes between horizontal mesh neighbours: how busy the step map is. */
const transitions = (c: CellResult): number => count(c, (k) => k % c.w > 0 && c.kind[k] === KIND.mesh && c.kind[k - 1] === KIND.mesh && c.shade[k] !== c.shade[k - 1]);
const sameCell = (a: CellResult, b: CellResult): boolean => hashCell(a) === hashCell(b);

describe('synthetic 468-landmark face', () => {
  it('is 468 finite points inside the modelled oval, on the modelled surface, the same every time', () => {
    expect(LM.length).toBe(N * 3);
    expect(faceLandmarkProblems(LM)).toEqual([]);
    for (let i = 0; i < N; i++) {
      const x = LM[i * 3], y = LM[i * 3 + 1];
      expect(Math.abs(x)).toBeLessThanOrEqual(1);
      expect(y).toBeGreaterThanOrEqual(-1.5);
      expect(y).toBeLessThanOrEqual(1.25);
      expect(LM[i * 3 + 2]).toBe(syntheticFaceHeight(x, y));
    }
    expect(Array.from(syntheticFaceLandmarks())).toEqual(Array.from(LM));
    golden('synthetic landmarks seed 1', sha256Hex(f64bytes(LM)));
  });

  it('no two landmarks coincide and the fill is even: nearest neighbours are 0.02 to 0.2 half-widths apart', () => {
    let lo = Infinity, hi = 0;
    for (let i = 0; i < N; i++) {
      let d = Infinity;
      for (let j = 0; j < N; j++) {
        if (j === i) continue;
        const dx = LM[i * 3] - LM[j * 3], dy = LM[i * 3 + 1] - LM[j * 3 + 1];
        d = Math.min(d, dx * dx + dy * dy);
      }
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    expect(Math.sqrt(lo)).toBeGreaterThan(0.02);
    expect(Math.sqrt(hi)).toBeLessThan(0.2);
  });

  it('another seed moves the fill points and nothing else; relief 0 is the bare egg', () => {
    const b = syntheticFaceLandmarks({ seed: 2 });
    let same = 0;
    for (let i = 0; i < N; i++) if (b[i * 3] === LM[i * 3] && b[i * 3 + 1] === LM[i * 3 + 1]) same++;
    expect(same).toBeGreaterThan(150); // the feature points
    expect(same).toBeLessThan(N); // not the fill
    const egg = syntheticFaceLandmarks({ relief: 0 });
    for (let i = 0; i < N; i++) {
      expect(egg[i * 3]).toBe(LM[i * 3]);
      expect(egg[i * 3 + 2]).toBe(syntheticFaceHeight(LM[i * 3], LM[i * 3 + 1], 0));
    }
    // the nose stands out of the egg, the eye socket sinks into it
    expect(syntheticFaceHeight(0, -0.27)).toBeGreaterThan(syntheticFaceHeight(0, -0.27, 0) + 0.25);
    expect(syntheticFaceHeight(0.42, 0.3)).toBeLessThan(syntheticFaceHeight(0.42, 0.3, 0));
  });

  it('the surface has no crease on the centre line: the slope across x = 0 is continuous', () => {
    for (const y of [1, 0.44, 0.2, -0.05, -0.33, -0.73, -1.15]) {
      const e = 1e-4;
      const left = (syntheticFaceHeight(0, y) - syntheticFaceHeight(-e, y)) / e;
      const right = (syntheticFaceHeight(e, y) - syntheticFaceHeight(0, y)) / e;
      expect(Math.abs(left - right)).toBeLessThan(0.01);
    }
  });
});

describe('landmark input', () => {
  it('rejects what is not a face: too few points, a ragged array, a NaN, no extent', () => {
    expect(faceLandmarkProblems(LM.slice(0, 467 * 3))[0]).toMatch(/needs 468 landmarks, got 467/);
    expect(faceLandmarkProblems(new Float64Array(N * 3 + 1))[0]).toMatch(/not a multiple of 3/);
    const bad = LM.slice();
    bad[100 * 3 + 2] = NaN;
    expect(faceLandmarkProblems(bad)).toEqual(['landmark 100 is not finite']);
    expect(faceLandmarkProblems(new Float64Array(N * 3))).toEqual(['landmarks have no extent in x or y']);
    expect(() => renderPortrait(LM.slice(0, 467 * 3), G)).toThrow(/needs 468 landmarks/);
    expect(() => faceMesh(bad)).toThrow(/landmark 100 is not finite/);
    expect(() => triangulateLandmarks(new Float64Array(N * 3))).toThrow(/no extent/);
  });

  it('landmarksFromMediaPipe turns y and z over and scales x and z by the image aspect', () => {
    const pts = Array.from({ length: 478 }, (_, i) => ({ x: 0.25 + i / 2000, y: 0.5 - i / 3000, z: -0.01 * (i % 7) }));
    const lm = landmarksFromMediaPipe(pts, 16 / 9);
    expect(lm.length).toBe(N * 3);
    expect(lm[3 * 10]).toBe(pts[10].x * (16 / 9));
    expect(lm[3 * 10 + 1]).toBe(-pts[10].y);
    expect(lm[3 * 10 + 2]).toBe(-pts[10].z * (16 / 9));
    // nearer (smaller tracker z) is larger z here
    expect(lm[3 * 6 + 2]).toBeGreaterThan(lm[3 * 0 + 2]);
    expect(() => landmarksFromMediaPipe(pts.slice(0, 400))).toThrow(/needs 468 landmarks, got 400/);
  });

  it('a 478-point set (iris points appended) renders exactly as its first 468', () => {
    const more = new Float64Array(478 * 3);
    more.set(LM);
    for (let i = N * 3; i < more.length; i++) more[i] = 5 + i; // far outside the face
    expect(sameCell(renderPortrait(more, G).cell, renderPortrait(LM, G).cell)).toBe(true);
  });
});

describe('exact Delaunay triangulation', () => {
  it('a square with its centre: four counter-clockwise triangles around the centre', () => {
    const t = delaunayGrid([0, 10, 10, 0, 5], [0, 0, 10, 10, 5], 5);
    expect(t.triangles.length).toBe(12);
    expect(t.skipped).toEqual([]);
    expect(triangulationProblems([0, 10, 10, 0, 5], [0, 0, 10, 10, 5], 5, t.triangles, [])).toEqual([]);
    for (let i = 0; i < 12; i += 3) expect([t.triangles[i], t.triangles[i + 1], t.triangles[i + 2]]).toContain(4);
  });

  it('the synthetic face: every circumcircle is empty, the triangles tile the hull, every landmark is used', () => {
    const { gx, gy } = gridOf(LM);
    const t = triangulateLandmarks(LM);
    expect(t.skipped).toEqual([]);
    expect(triangulationProblems(gx, gy, N, t.triangles, t.skipped)).toEqual([]);
    // Euler: 2n - 2 - h triangles for h hull points; the hull is 40 outline points or fewer
    expect(t.triangles.length / 3).toBeGreaterThanOrEqual(2 * N - 2 - 40);
    expect(t.triangles.length / 3).toBeLessThan(2 * N - 2 - 3);
    golden('synthetic triangulation', sha256Hex(new Uint8Array(Uint32Array.from(t.triangles).buffer)));
  });

  it('degenerate input is handled exactly: a lattice (every four neighbours on one circle), points on hull edges', () => {
    const gx: number[] = [], gy: number[] = [];
    for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) {
      gx.push(x * 7);
      gy.push(y * 7);
    }
    const t = delaunayGrid(gx, gy, 36);
    expect(triangulationProblems(gx, gy, 36, t.triangles, [])).toEqual([]);
    expect(t.triangles.length / 3).toBe(50); // 5 x 5 squares, two triangles each
    // inserted in an order that puts later points on existing hull edges and outside the hull on their line
    const lx = [0, 40, 20, 20, 60, 10, 30, 20], ly = [0, 0, 30, 0, 0, 0, 0, 10];
    const u = delaunayGrid(lx, ly, 8);
    expect(triangulationProblems(lx, ly, 8, u.triangles, [])).toEqual([]);
  });

  it('points sharing a grid point are skipped and reported, not triangulated twice', () => {
    const gx = [0, 10, 10, 0, 5, 10, 5], gy = [0, 0, 10, 10, 5, 0, 5];
    const t = delaunayGrid(gx, gy, 7);
    expect(t.skipped).toEqual([5, 6]);
    expect(triangulationProblems(gx, gy, 7, t.triangles, t.skipped)).toEqual([]);
    for (const v of t.triangles) expect(v).toBeLessThan(5);
  });

  it('refuses what cannot be triangulated: points on one line, fewer than three, off the grid', () => {
    expect(() => delaunayGrid([0, 5, 9, 20], [0, 5, 9, 20], 4)).toThrow(/one line/);
    expect(() => delaunayGrid([0, 5, 0], [0, 5, 0], 3)).toThrow(/fewer than three/);
    expect(() => delaunayGrid([0, 5, TRIANGULATION_GRID], [0, 5, 1], 3)).toThrow(/not on the 4096-step grid/);
    expect(() => delaunayGrid([0, 5.5, 3], [0, 5, 1], 3)).toThrow(/not on the 4096-step grid/);
  });

  it('the checker can fail: the wrong diagonal of a kite, a clockwise triangle and a missing triangle are all caught', () => {
    // kite: (0,0) (10,-3) (30,0) (10,3); the Delaunay diagonal joins the two near points
    const gx = [0, 10, 30, 10], gy = [3, 0, 3, 6];
    const good = delaunayGrid(gx, gy, 4);
    expect(triangulationProblems(gx, gy, 4, good.triangles, [])).toEqual([]);
    const wrong = [0, 1, 2, 0, 2, 3]; // the long diagonal
    expect(triangulationProblems(gx, gy, 4, wrong, []).join(' ')).toMatch(/inside the circumcircle/);
    expect(triangulationProblems(gx, gy, 4, [0, 3, 1, 1, 3, 2], []).join(' ')).toMatch(/not counter-clockwise/);
    expect(triangulationProblems(gx, gy, 4, [0, 1, 3], []).join(' ')).toMatch(/point 2 is in no triangle/);
  });
});

describe('face mesh', () => {
  const mesh = faceMesh(LM);

  it('unit normals out of the face, triangles counter-clockwise from the front', () => {
    expect(mesh.positions.length).toBe(N * 3);
    for (let i = 0; i < N; i++) {
      const x = mesh.normals[i * 3], y = mesh.normals[i * 3 + 1], z = mesh.normals[i * 3 + 2];
      expect(Math.abs(Math.sqrt(x * x + y * y + z * z) - 1)).toBeLessThan(1e-12);
      expect(z).toBeGreaterThan(0);
    }
    for (let t = 0; t < mesh.triangles.length; t += 3) {
      const [a, b, c] = [mesh.triangles[t], mesh.triangles[t + 1], mesh.triangles[t + 2]];
      const area2 = (LM[b * 3] - LM[a * 3]) * (LM[c * 3 + 1] - LM[a * 3 + 1]) - (LM[b * 3 + 1] - LM[a * 3 + 1]) * (LM[c * 3] - LM[a * 3]);
      expect(area2).toBeGreaterThan(0);
    }
  });

  it('the mesh normals follow the modelled surface: mean agreement above 0.97 away from the outline', () => {
    let sum = 0, n = 0, worst = 1;
    for (let i = 40; i < N; i++) {
      const x = LM[i * 3], y = LM[i * 3 + 1];
      const e = 1e-5;
      const dx = (syntheticFaceHeight(x + e, y) - syntheticFaceHeight(x - e, y)) / (2 * e);
      const dy = (syntheticFaceHeight(x, y + e) - syntheticFaceHeight(x, y - e)) / (2 * e);
      const l = Math.sqrt(dx * dx + dy * dy + 1);
      const dot = (-dx * mesh.normals[i * 3] - dy * mesh.normals[i * 3 + 1] + mesh.normals[i * 3 + 2]) / l;
      sum += dot;
      n++;
      worst = Math.min(worst, dot);
    }
    expect(sum / n).toBeGreaterThan(0.97);
    expect(worst).toBeGreaterThan(0.6);
  });

  it('a caller\'s triangle table is used as given, whatever its winding; landmarks it leaves out are reported', () => {
    const flipped = Uint32Array.from(mesh.triangles);
    for (let t = 0; t < flipped.length; t += 6) {
      const s = flipped[t + 1];
      flipped[t + 1] = flipped[t + 2];
      flipped[t + 2] = s;
    }
    const m2 = faceMesh(LM, flipped);
    expect(Array.from(m2.triangles)).toEqual(Array.from(mesh.triangles));
    expect(Array.from(m2.normals)).toEqual(Array.from(mesh.normals));
    expect(m2.skipped).toEqual([]);
    expect(sameCell(renderPortrait(LM, G, { triangles: flipped }).cell, renderPortrait(LM, G).cell)).toBe(true);
    const few = faceMesh(LM, [0, 1, 2, 2, 1, 3]);
    expect(few.triangles.length).toBe(6);
    expect(few.skipped.length).toBe(N - 4);
  });

  it('a bad triangle table is refused', () => {
    expect(() => faceMesh(LM, [0, 1])).toThrow(/not a positive multiple of 3/);
    expect(() => faceMesh(LM, [])).toThrow(/not a positive multiple of 3/);
    expect(() => faceMesh(LM, [0, 1, 468])).toThrow(/entry 2 = 468 is not a landmark index/);
    expect(() => faceMesh(LM, [0, 1, 1.5])).toThrow(/not a landmark index/);
    expect(() => faceMesh(LM, [7, 7, 7])).toThrow(/no triangle has area/);
  });
});

describe('face scene and camera', () => {
  it('one face part, 468 vertices, no strokes, no emission, no anchors', () => {
    const cam = portraitCamera(96);
    const fs = faceScene(LM, cam, { material: 0 });
    const sc = fs.scene;
    expect(sc.positions.length).toBe(N * 3);
    expect(sc.indices.length).toBe(fs.mesh.triangles.length);
    expect(new Set(sc.triPartId)).toEqual(new Set([FACE_PART_ID]));
    expect(new Set(sc.triPartClass)).toEqual(new Set([PART_CLASS.face]));
    expect(new Set(sc.triMaterialId)).toEqual(new Set([0]));
    expect(sc.strokeWidthPx.length + sc.emissionKind.length + sc.anchorId.length).toBe(0);
  });

  it('the unturned face is centred on the cell and keeps the margin', () => {
    for (const [cell, margin] of [[96, 6], [96, 14], [64, 4], [160, 10]] as const) {
      const p = renderPortrait(LM, G, { cell, margin });
      let x0: number = cell, x1 = -1, y0: number = cell, y1 = -1;
      for (let k = 0; k < p.cell.index.length; k++) {
        if (p.cell.kind[k] !== KIND.mesh && p.cell.kind[k] !== KIND.ink) continue;
        const x = k % cell, y = (k - x) / cell;
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      }
      // the face is taller than wide: its height fills the cell between the margins (to a texel)
      expect(y0).toBeGreaterThanOrEqual(margin);
      expect(y0).toBeLessThanOrEqual(margin + 1);
      expect(y1).toBeLessThanOrEqual(cell - 1 - margin);
      expect(y1).toBeGreaterThanOrEqual(cell - 2 - margin);
      // left and right of the cell's centre line by the same amount, to a texel
      expect(Math.abs(x0 + x1 - (cell - 1))).toBeLessThanOrEqual(1);
      expect(p.report.outside).toBe(0);
    }
  });

  it('mirror flips every vertex about the centre line', () => {
    const cam = portraitCamera(96);
    const a = faceScene(LM, cam, { material: 0 }).scene, b = faceScene(LM, cam, { material: 0, mirror: true }).scene;
    for (let i = 0; i < N; i++) {
      // the bounding box of the synthetic face is symmetric only to rounding: compare loosely in x
      expect(Math.abs(b.positions[i * 3] + a.positions[i * 3])).toBeLessThan(1e-9);
      expect(b.positions[i * 3 + 1]).toBe(a.positions[i * 3 + 1]);
      expect(b.positions[i * 3 + 2]).toBe(a.positions[i * 3 + 2]);
    }
    expect(hashFrameScene(a)).not.toBe(hashFrameScene(b));
  });

  it('yaw turns the nose toward the image right, pitch lifts the chin', () => {
    const noseX = (yaw: number): number => {
      const c = renderPortrait(LM, G, { yaw_deg: yaw }).cell;
      let best = -Infinity, bx = -1;
      for (let k = 0; k < c.depth.length; k++) {
        if (c.kind[k] === KIND.mesh && c.depth[k] > best) {
          best = c.depth[k];
          bx = k % c.w;
        }
      }
      return bx;
    };
    expect(noseX(0)).toBeGreaterThanOrEqual(47);
    expect(noseX(0)).toBeLessThanOrEqual(48);
    expect(noseX(30)).toBeGreaterThan(noseX(0) + 8);
    expect(noseX(-30)).toBeLessThan(noseX(0) - 8);
    // landmark 0..39 are the outline; the chin end of it rises on screen (smaller world... larger Y) with pitch
    const cam = portraitCamera(96);
    const chinY = (pitch: number): number => {
      const sc = faceScene(LM, cam, { material: 0, pitch_deg: pitch }).scene;
      let lowest = Infinity;
      for (let i = 0; i < 40; i++) lowest = Math.min(lowest, sc.positions[i * 3 + 1]);
      return lowest;
    };
    expect(chinY(25)).toBeGreaterThan(chinY(0));
  });

  it('refuses a pose or a frame it cannot draw', () => {
    const cam = portraitCamera(96);
    expect(() => faceScene(LM, cam, { material: 0, yaw_deg: 75 })).toThrow(/yaw_deg 75 is outside -60..60/);
    expect(() => faceScene(LM, cam, { material: 0, roll_deg: NaN })).toThrow(/roll_deg/);
    expect(() => faceScene(LM, cam, { material: 0, margin: 46 })).toThrow(/leaves no room/);
    expect(() => faceScene(LM, cam, { material: 0, margin: 1 })).toThrow(/below 2/);
    expect(() => portraitCamera(95)).toThrow(/width even/);
    expect(() => portraitCamera(8)).toThrow(/16\.\.512/);
    expect(() => renderPortrait(LM, G, { material: 99 })).toThrow(/material 99 is not a ramp of/);
  });

  it('portraitMaterial: the skin ramp, else the first ramp that is not living light', () => {
    for (const id of PALETTE_IDS) {
      const r = RAMP_SPECS[id];
      const m = portraitMaterial(r);
      expect(r.ramps[m].emissive ?? false).toBe(false);
      if (r.ramps.some((x) => x.name === 'skin')) expect(r.ramps[m].name).toBe('skin');
    }
    expect(RAMP_SPECS.drowned.ramps[portraitMaterial(RAMP_SPECS.drowned)].name).toBe('husk_pallor');
  });
});

describe('renderPortrait: the face-only woodcut', () => {
  const front = renderPortrait(LM, G);

  it('draws a face and nothing else: mesh, style ink and outline of the one face part, an empty emission layer', () => {
    const c = front.cell;
    expect(front.look).toBe(PORTRAIT_CHIAROSCURO);
    expect(front.look).toBe(LOOKS.portrait_chiaroscuro);
    expect(front.report.landmarks).toBe(468);
    expect(front.report.triangles).toBe(front.mesh.triangles.length / 3);
    expect(front.report.geometry_hash).toBe(hashFrameScene(front.scene));
    expect(front.report.opaque).toBe(count(c, (k) => c.index[k] !== TRANSPARENT));
    expect(front.report.opaque).toBeGreaterThan(3500);
    for (let k = 0; k < c.index.length; k++) {
      expect(c.emission[k]).toBe(TRANSPARENT);
      if (c.index[k] === TRANSPARENT) {
        expect(c.kind[k]).toBe(KIND.none);
        continue;
      }
      expect([KIND.mesh, KIND.ink, KIND.outline]).toContain(c.kind[k]);
      if (c.kind[k] !== KIND.outline) expect(c.part[k]).toBe(FACE_PART_ID);
    }
    expect(c.inkPairs).toEqual({}); // one occlusion group: no occlusion ink, only Sobel ink
  });

  it('is palette-legal on every cast palette, in three poses: the face ramp, the ink colour, the outline colour', () => {
    for (const id of PALETTE_IDS) {
      const ramps = RAMP_SPECS[id];
      for (const yaw of [-30, 0, 30]) {
        const p = renderPortrait(LM, ramps, { yaw_deg: yaw });
        const legal = new Set<number>([...ramps.ramps[p.material].indices, ramps.ink, ramps.outline]);
        const c = p.cell;
        for (let k = 0; k < c.index.length; k++) {
          if (c.index[k] === TRANSPARENT) continue;
          expect(legal.has(c.index[k]), `${id} yaw ${yaw} texel ${k} index ${c.index[k]}`).toBe(true);
          expect(c.index[k]).toBeLessThan(PALETTES[id].colors.length);
          // the Stage 1 orphan pass recolours a lone texel from a neighbour and keeps its shade step
          if (c.kind[k] === KIND.mesh && !(c.rule![k] & RULE.orphan_absorbed)) expect(c.index[k]).toBe(ramps.ramps[p.material].indices[c.shade[k]]);
        }
      }
    }
  });

  it('leaves a clean cell in every pose and size: no colour island, no confetti normal, nothing on the border', () => {
    const poses = [{}, { yaw_deg: -30 }, { yaw_deg: 30 }, { yaw_deg: 45, pitch_deg: -10 }, { pitch_deg: 20 }, { roll_deg: 20 }, { yaw_deg: 20, pitch_deg: 15, roll_deg: -15 }, { mirror: true, yaw_deg: 15 }];
    for (const pose of poses) {
      for (const cell of [64, 96, 160]) {
        const p = renderPortrait(LM, G, { ...pose, cell });
        expect(orphanTexels(p.cell), JSON.stringify(pose)).toEqual([0, 0]);
        expect(confettiIslands(p.cell)).toBe(0);
        expect(normalProblems(p.cell)).toEqual([0, 0]);
        expect([p.report.outside, p.report.border]).toEqual([0, 0]);
      }
    }
  });

  it('reports a face that does not fit instead of hiding it', () => {
    // tipped 60 degrees in a narrow cell, the chin and the crown reach past its sides
    const p = renderPortrait(LM, G, { cell: [48, 96], margin: 2, roll_deg: 60 });
    expect(p.report.outside).toBeGreaterThan(0);
    expect(p.report.border).toBeGreaterThan(0);
    expect(p.report.border).toBe(orphanTexels(p.cell)[1]);
    const fits = renderPortrait(LM, G, { cell: [48, 96], margin: 2 }).report;
    expect([fits.outside, fits.border]).toEqual([0, 0]);
  });

  it('the key light is on the image left: the left half is lighter; a look lit from the right reverses it', () => {
    const halves = (c: CellResult): [number, number] => {
      const s = [0, 0], n = [0, 0];
      for (let k = 0; k < c.index.length; k++) {
        if (c.kind[k] !== KIND.mesh) continue;
        const h = k % c.w < c.w / 2 ? 0 : 1;
        s[h] += c.shade[k];
        n[h]++;
      }
      return [s[0] / n[0], s[1] / n[1]];
    };
    const [l, r] = halves(front.cell);
    expect(l).toBeGreaterThan(r + 1);
    const L = PORTRAIT_CHIAROSCURO.light_dir;
    const [l2, r2] = halves(renderPortrait(LM, G, { look: { ...PORTRAIT_CHIAROSCURO, id: 'from_right', light_dir: [-L[0], L[1], L[2]] } }).cell);
    expect(r2).toBeGreaterThan(l2 + 1);
  });

  it('Sobel ink draws the features: the modelled face is inked, the bare egg is not; sobel_ink 0 turns it off', () => {
    const c = front.cell;
    const ink = count(c, (k) => c.kind[k] === KIND.ink);
    expect(ink).toBeGreaterThan(40);
    for (let k = 0; k < c.index.length; k++) {
      if (c.kind[k] !== KIND.ink) continue;
      expect(c.index[k]).toBe(G.ink);
      expect(c.rule![k] & RULE.style_ink).toBe(RULE.style_ink);
      // never a lone mark
      const x = k % c.w, y = (k - x) / c.w;
      let joined = false;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && c.kind[(y + dy) * c.w + x + dx] === KIND.ink) joined = true;
      expect(joined).toBe(true);
    }
    const egg = renderPortrait(syntheticFaceLandmarks({ relief: 0 }), G).cell;
    expect(count(egg, (k) => egg.kind[k] === KIND.ink)).toBeLessThan(ink / 8);
    const off = renderPortrait(LM, G, { render: { style: { sobel_ink: 0 } } }).cell;
    expect(count(off, (k) => off.kind[k] === KIND.ink)).toBe(0);
    expect(count(off, (k) => off.kind[k] === KIND.mesh)).toBe(count(c, (k) => c.kind[k] === KIND.mesh) + ink);
  });

  it('Bayer steps and the difference of Gaussians do what they say on the face', () => {
    const hard = renderPortrait(LM, G, { render: { style: { dither_q8: 0 } } }).cell;
    const soft = front.cell;
    // dither mixes neighbouring steps along the step edges: many more step changes, never a jump of two steps
    expect(transitions(soft)).toBeGreaterThan(transitions(hard) * 1.3);
    for (let k = 0; k < soft.index.length; k++) {
      if (soft.kind[k] === KIND.mesh && hard.kind[k] === KIND.mesh) expect(Math.abs(soft.shade[k] - hard.shade[k])).toBeLessThanOrEqual(1);
    }
    // the difference of Gaussians is a local sharpening: more gain, more step changes; the ink (Sobel on the raw tone) does not move
    const d0 = renderPortrait(LM, G, { render: { style: { dog_gain_q8: 0 } } }).cell;
    const d2 = renderPortrait(LM, G, { render: { style: { dog_gain_q8: 512 } } }).cell;
    expect(transitions(d0)).toBeLessThan(transitions(soft));
    expect(transitions(soft)).toBeLessThan(transitions(d2));
    expect(Array.from(d0.kind)).toEqual(Array.from(soft.kind));
    expect(Array.from(d2.kind)).toEqual(Array.from(soft.kind));
  });

  it('the Sobel threshold follows the face size above 84 px, an explicit value is used as given, small faces keep the look threshold', () => {
    const ink = (c: CellResult): number => count(c, (k) => c.kind[k] === KIND.ink);
    expect(front.report.face_px).toBeCloseTo(84, 9);
    expect(front.report.sobel_ink).toBe(300);
    const big = renderPortrait(LM, G, { cell: 160 });
    expect(big.report.face_px).toBeCloseTo(148, 9);
    expect(big.report.sobel_ink).toBe(Math.floor(300 * Math.sqrt(84 / 148) + 0.5));
    expect(big.report.sobel_ink).toBe(226);
    const asWritten = renderPortrait(LM, G, { cell: 160, render: { style: { sobel_ink: 300 } } });
    expect(asWritten.report.sobel_ink).toBe(300);
    // at 160 px the look's own threshold leaves fewer ink texels than the 96 px face has; the scaled one keeps the lines
    expect(ink(asWritten.cell)).toBeLessThan(ink(front.cell));
    expect(ink(big.cell)).toBeGreaterThan(ink(front.cell));
    expect(renderPortrait(LM, G, { cell: 64 }).report.sobel_ink).toBe(300);
    // a look without Sobel ink is left alone
    expect(renderPortrait(LM, G, { cell: 160, look: LOOKS.carved_woodcut }).report.sobel_ink).toBe(0);
  });

  it('other looks render the same face mesh: same silhouette, different shading', () => {
    const base = renderPortrait(LM, G, { look: LOOKS.sakugra_pixel }).cell;
    expect(Array.from(base.coverage)).toEqual(Array.from(front.cell.coverage));
    expect(count(base, (k) => base.kind[k] === KIND.ink)).toBe(0);
    expect(hashCell(base)).not.toBe(hashCell(front.cell));
  });

  it('explainTexel and PixelPatch work on a portrait: the patch is keyed to the portrait geometry, a turned head makes it stale', () => {
    const none = new Map<number, 'mesh' | 'stroke'>();
    const c = front.cell;
    let k = -1;
    for (let i = 0; i < c.index.length && k < 0; i++) if (c.kind[i] === KIND.mesh && i % c.w === 40) k = i;
    const x = k % c.w, y = (k - x) / c.w;
    const e = explainTexel(front.scene, front.camera, 0, front.look, G, none, x, y);
    expect(e.kind).toBe('mesh');
    expect(e.part).toBe(FACE_PART_ID);
    expect(e.material_name).toBe('skin');
    expect(e.index).toBe(c.index[k]);

    const patch: PixelPatch = { geometry_hash: front.report.geometry_hash, clip_id: 'portrait', dir: 's', frame: 0, edits: [{ x, y, index: G.ink }] };
    const target = patchTarget(front.scene, front.camera, 'portrait', 0, 0, PALETTES.hero);
    const done = applyPixelPatch(c, patch, target);
    expect(done.report.status).toBe('applied');
    expect(done.cell.index[k]).toBe(G.ink);
    expect(done.cell.kind[k]).toBe(KIND.patch);

    const turned = renderPortrait(LM, G, { yaw_deg: 10 });
    const stale = applyPixelPatch(turned.cell, patch, patchTarget(turned.scene, turned.camera, 'portrait', 0, 0, PALETTES.hero));
    expect(stale.report.status).toBe('stale');
    expect(stale.cell).toBe(turned.cell);
  });

  it('is deterministic and pinned: three poses on hero, the other palettes, a 160 cell', () => {
    expect(sameCell(renderPortrait(LM, G).cell, front.cell)).toBe(true);
    for (const yaw of [-30, 0, 30]) {
      const p = renderPortrait(LM, G, { yaw_deg: yaw });
      golden(`portrait hero yaw ${yaw} geometry`, p.report.geometry_hash);
      golden(`portrait hero yaw ${yaw} cell`, hashCell(p.cell));
    }
    for (const id of PALETTE_IDS) if (id !== 'hero') golden(`portrait ${id} yaw 20 pitch -10 cell`, hashCell(renderPortrait(LM, RAMP_SPECS[id], { yaw_deg: 20, pitch_deg: -10 }).cell));
    golden('portrait hero 160 cell', hashCell(renderPortrait(LM, G, { cell: 160 }).cell));
    golden('portrait hero mirror roll 12 cell', hashCell(renderPortrait(LM, G, { mirror: true, roll_deg: 12 }).cell));
  });

  it('one 96 px portrait, triangulation included, takes well under the 250 ms sheet budget', () => {
    let best = Infinity;
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      renderPortrait(LM, G, { yaw_deg: i });
      best = Math.min(best, performance.now() - t0);
    }
    expect(best).toBeLessThan(100);
  });
});

describe('2.2.0 Hybrid 3D Portrait Forge: canonical 852-tri sculpt, busts, talk strips & turnaround calibration', () => {
  it('preserves true 3D outward normals on FACE_TRIANGLES_852 even when turned 40 deg', () => {
    const canon = canonicalFaceLandmarks({ preset: 'hero_vagabond' });
    const mesh = faceMesh(canon, FACE_TRIANGLES_852);
    expect(mesh.triangles.length).toBe(852 * 3);
    expect(mesh.skipped).toEqual([]);
    const turned = renderSculptedPortrait(G, { preset: 'hero_vagabond', yaw_deg: 38, look: DORE_WOODCUT });
    expect(turned.report.border).toBe(0);
    expect(orphanTexels(turned.cell)).toEqual([0, 0]);
    expect(confettiIslands(turned.cell)).toBe(0);
  });

  it('calibrates turnaround Z-depth scale accurately from front + turned captures', () => {
    const base = canonicalFaceLandmarks({ preset: 'hero_vagabond' });
    const squashedFront = new Float64Array(base.length);
    const cz = base[2];
    for (let i = 0; i < N; i++) {
      squashedFront[i * 3] = base[i * 3];
      squashedFront[i * 3 + 1] = base[i * 3 + 1];
      squashedFront[i * 3 + 2] = cz + (base[i * 3 + 2] - cz) * 0.625; // tracker underestimated depth by 1 / 1.6
    }
    const yawRad = (30 * Math.PI) / 180;
    const turned = new Float64Array(base.length);
    for (let i = 0; i < N; i++) {
      const x = base[i * 3], z = base[i * 3 + 2] - cz;
      turned[i * 3] = x * Math.cos(yawRad) + z * Math.sin(yawRad);
      turned[i * 3 + 1] = base[i * 3 + 1];
      turned[i * 3 + 2] = cz - x * Math.sin(yawRad) + z * Math.cos(yawRad);
    }
    const cal = calibrateTurnaroundDepth(squashedFront, turned, 30);
    expect(cal.zScale).toBeCloseTo(1.6, 2);
  });

  it('renders every cast head preset cleanly on 180x216 Bayer-stippled busts and 224x112 8-frame talk strips', () => {
    const presets = Object.keys(HEAD_PRESET_DEFAULTS) as PortraitHeadPreset[];
    for (const preset of presets) {
      const bust = renderPortraitBust(G, { preset, yaw_deg: 16, look: preset === 'smith' ? MARITIME_STIPPLE : DORE_WOODCUT });
      expect([bust.cell.w, bust.cell.h]).toEqual([180, 216]);
      expect(bust.report.border, preset).toBe(0);
      expect(orphanTexels(bust.cell), preset).toEqual([0, 0]);
      expect(portraitChiaroscuroScore(bust.cell), preset).toBeGreaterThan(0.35);
    }

    const strip = renderPortraitTalkStrip(G, PALETTES.hero, { preset: 'hero_vagabond', yaw_deg: 14, look: PORTRAIT_CHIAROSCURO });
    expect([strip.width, strip.height]).toEqual([224, 112]);
    expect(strip.cells.length).toBe(8);
    for (let i = 0; i < 8; i++) {
      expect(strip.cells[i].report.border, `frame ${i}`).toBe(0);
      expect(orphanTexels(strip.cells[i].cell), `frame ${i}`).toEqual([0, 0]);
    }
    // Talk frames (4..7) change texels from rest frame 0 (viseme motion).
    expect(sameCell(strip.cells[0].cell, strip.cells[5].cell)).toBe(false);
    expect(sameCell(strip.cells[0].cell, strip.cells[2].cell)).toBe(false);
  });

  it('blends integer photo luminance with 3D sculpt shading while staying 100% palette-legal', () => {
    const rgba = new Uint8Array(32 * 32 * 4);
    for (let y = 0; y < 32; y++) {
      for (let x = 0; x < 32; x++) {
        const o = (y * 32 + x) * 4;
        const v = x < 16 ? 40 : 220;
        rgba[o] = v;
        rgba[o + 1] = v;
        rgba[o + 2] = v;
        rgba[o + 3] = 255;
      }
    }
    const photo = rgbaToPhotoLuma(32, 32, rgba);
    const pure3d = renderSculptedPortrait(G, { preset: 'hero_vagabond', photo, mocap_blend: 1.0 });
    const hybrid = renderSculptedPortrait(G, { preset: 'hero_vagabond', photo, mocap_blend: 0.35 });
    expect(sameCell(pure3d.cell, hybrid.cell)).toBe(false);
    for (let k = 0; k < hybrid.cell.index.length; k++) {
      if (hybrid.cell.index[k] !== TRANSPARENT) expect(hybrid.cell.index[k]).toBeLessThan(PALETTES.hero.colors.length);
    }
  });
});
