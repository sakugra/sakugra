/**
 * Deterministic Burin Nocturne frame renderer (`burinNocturneRender.ts`).
 *
 * Copperplate & Risograph B07 engraved stipple / burin-line aesthetic:
 *   - `#F7F3EA` warm rag paper (generous >= 22% negative space)
 *   - `#141311` deep burin ink
 *   - `#D6361F` vermilion accent (meridian highlights, jewels, impact flash & shock-ring)
 *   - `#1E3F73` cobalt shadow tint & celestial construction arcs
 *
 * Pure function of `(frame, width, height, tl)` with zero mutable state across frames,
 * `detMath`-only trigonometry, and exact chunk-split invariance.
 */
import {
  DEG2RAD,
  PI,
  TAU,
  clamp01,
  cos,
  qFromAxisAngle,
  qMul,
  qRotate,
  sin,
  type Quat,
  type Timeline,
  type TimelineQuery,
  type Vec3,
} from '@sakugra/contracts';
import { createStageTimelineQuery, evaluateBurinStageAtFrame, type BurinStageFrameState } from './timelineStage.ts';

type Rgb = readonly [number, number, number];

export const BURIN_NOCTURNE_PALETTE = {
  ragHex: '#F7F3EA',
  inkHex: '#141311',
  vermilionHex: '#D6361F',
  cobaltHex: '#1E3F73',
  rag: [0xf7, 0xf3, 0xea] as Rgb,
  ink: [0x14, 0x13, 0x11] as Rgb,
  vermilion: [0xd6, 0x36, 0x1f] as Rgb,
  cobalt: [0x1e, 0x3f, 0x73] as Rgb,
} as const;

export interface BurinNocturneRenderOptions {
  readonly query?: TimelineQuery;
}

const RAG = BURIN_NOCTURNE_PALETTE.rag;
const INK = BURIN_NOCTURNE_PALETTE.ink;
const VERMILION = BURIN_NOCTURNE_PALETTE.vermilion;
const COBALT = BURIN_NOCTURNE_PALETTE.cobalt;

// 8x8 ordered Bayer threshold matrix (0..63)
const BAYER8 = new Uint8Array([
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21,
]);

// Material IDs for Z-buffered 3D armillary rasterization
const MAT_BRASS = 1;
const MAT_STEEL = 2;
const MAT_VERMILION_JEWEL = 3;

// Object IDs for crisp 1-bit silhouette rims
const OBJ_RING_OUTER = 1;
const OBJ_RING_MID = 2;
const OBJ_RING_INNER = 3;
const OBJ_SPINDLE = 4;
const OBJ_CORE = 5;

const RING_SPECS = [
  { R: 1.0, dr: 0.052, dh: 0.028, tiltX: 22 * DEG2RAD, tiltZ: 14 * DEG2RAD, speed: 0.85, vib: 0.14, obj: OBJ_RING_OUTER, segU: 72 },
  { R: 0.77, dr: 0.046, dh: 0.025, tiltX: 52 * DEG2RAD, tiltZ: -26 * DEG2RAD, speed: -1.25, vib: -0.18, obj: OBJ_RING_MID, segU: 64 },
  { R: 0.55, dr: 0.041, dh: 0.022, tiltX: -36 * DEG2RAD, tiltZ: 34 * DEG2RAD, speed: 1.75, vib: 0.24, obj: OBJ_RING_INNER, segU: 56 },
] as const;

// 8-point beveled rectangular cross-section ordered clockwise in (r, y) for outward normals
const PROFILE_RY: readonly (readonly [number, number, number, number])[] = [
  [1.0, 0.55, 0.85, 0.52],
  [1.0, -0.55, 0.85, -0.52],
  [0.58, -1.0, 0.52, -0.85],
  [-0.58, -1.0, -0.52, -0.85],
  [-1.0, -0.55, -0.85, -0.52],
  [-1.0, 0.55, -0.85, 0.52],
  [-0.58, 1.0, -0.52, 0.85],
  [0.58, 1.0, 0.52, 0.85],
];

const LIGHT_DIR: Vec3 = (() => {
  const lx = -0.52;
  const ly = 0.64;
  const lz = 0.56;
  const inv = 1 / Math.sqrt(lx * lx + ly * ly + lz * lz);
  return [lx * inv, ly * inv, lz * inv];
})();

const IS_LITTLE_ENDIAN = new Uint8Array(new Uint32Array([0x01020304]).buffer)[0] === 4;
const RAG_U32 = IS_LITTLE_ENDIAN ? 0xffea_f3f7 : 0xf7f3_eaff;

function fillRag(rgba: Uint8Array, totalPx: number): void {
  if (rgba.byteOffset % 4 === 0) {
    const u32 = new Uint32Array(rgba.buffer, rgba.byteOffset, totalPx);
    u32.fill(RAG_U32);
    return;
  }
  for (let i = 0; i < totalPx; i++) {
    const o = i * 4;
    rgba[o] = RAG[0];
    rgba[o + 1] = RAG[1];
    rgba[o + 2] = RAG[2];
    rgba[o + 3] = 255;
  }
}

function putPixel(rgba: Uint8Array, w: number, h: number, x: number, y: number, c: Rgb): void {
  const ix = x | 0;
  const iy = y | 0;
  if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
  const o = (iy * w + ix) * 4;
  rgba[o] = c[0];
  rgba[o + 1] = c[1];
  rgba[o + 2] = c[2];
  rgba[o + 3] = 255;
}

function drawHLine(rgba: Uint8Array, w: number, h: number, x0: number, x1: number, y: number, c: Rgb): void {
  const iy = y | 0;
  if (iy < 0 || iy >= h) return;
  const a = Math.max(0, Math.min(w - 1, x0 | 0));
  const b = Math.max(0, Math.min(w - 1, x1 | 0));
  const row = iy * w;
  for (let x = a; x <= b; x++) {
    const o = (row + x) * 4;
    rgba[o] = c[0];
    rgba[o + 1] = c[1];
    rgba[o + 2] = c[2];
    rgba[o + 3] = 255;
  }
}

function drawVLine(rgba: Uint8Array, w: number, h: number, x: number, y0: number, y1: number, c: Rgb): void {
  const ix = x | 0;
  if (ix < 0 || ix >= w) return;
  const a = Math.max(0, Math.min(h - 1, y0 | 0));
  const b = Math.max(0, Math.min(h - 1, y1 | 0));
  for (let y = a; y <= b; y++) {
    const o = (y * w + ix) * 4;
    rgba[o] = c[0];
    rgba[o + 1] = c[1];
    rgba[o + 2] = c[2];
    rgba[o + 3] = 255;
  }
}

function drawLine(rgba: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, c: Rgb, thick = 1): void {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  const half = thick > 1 ? Math.floor(thick * 0.5) : 0;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const px = Math.round(x0 + (x1 - x0) * t);
    const py = Math.round(y0 + (y1 - y0) * t);
    if (half === 0) {
      putPixel(rgba, w, h, px, py, c);
    } else {
      for (let dy = -half; dy <= half; dy++) {
        for (let dx = -half; dx <= half; dx++) {
          putPixel(rgba, w, h, px + dx, py + dy, c);
        }
      }
    }
  }
}

function drawCircle(
  rgba: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  c: Rgb,
  thick = 1,
  dashPeriod = 0,
): void {
  if (!(radius > 1)) return;
  const steps = Math.max(48, Math.ceil(TAU * radius));
  const half = thick > 1 ? Math.floor(thick * 0.5) : 0;
  for (let i = 0; i < steps; i++) {
    if (dashPeriod > 0 && (i % dashPeriod) >= dashPeriod * 0.58) continue;
    const a = (i / steps) * TAU;
    const px = Math.round(cx + cos(a) * radius);
    const py = Math.round(cy + sin(a) * radius);
    if (half === 0) {
      putPixel(rgba, w, h, px, py, c);
    } else {
      for (let dy = -half; dy <= half; dy++) {
        for (let dx = -half; dx <= half; dx++) {
          putPixel(rgba, w, h, px + dx, py + dy, c);
        }
      }
    }
  }
}

function drawPlateFrame(rgba: Uint8Array, w: number, h: number, stage: BurinStageFrameState): void {
  const minDim = Math.min(w, h);
  const pad = Math.max(4, Math.round(minDim * 0.036));
  const innerPad = pad + Math.max(2, Math.round(minDim * 0.009));
  const x0 = pad;
  const y0 = pad;
  const x1 = w - 1 - pad;
  const y1 = h - 1 - pad;
  if (x1 <= x0 + 4 || y1 <= y0 + 4) return;

  const frameColor = stage.impactFlash > 0.65 ? VERMILION : INK;
  drawHLine(rgba, w, h, x0, x1, y0, frameColor);
  drawHLine(rgba, w, h, x0, x1, y1, frameColor);
  drawVLine(rgba, w, h, x0, y0, y1, frameColor);
  drawVLine(rgba, w, h, x1, y0, y1, frameColor);

  if (x1 - innerPad > innerPad + 8 && y1 - innerPad > innerPad + 8) {
    drawHLine(rgba, w, h, innerPad, w - 1 - innerPad, innerPad, INK);
    drawHLine(rgba, w, h, innerPad, w - 1 - innerPad, h - 1 - innerPad, INK);
    drawVLine(rgba, w, h, innerPad, innerPad, h - 1 - innerPad, INK);
    drawVLine(rgba, w, h, w - 1 - innerPad, innerPad, h - 1 - innerPad, INK);
  }

  // Corner copperplate registration ticks
  const tick = Math.max(3, Math.round(pad * 0.55));
  drawHLine(rgba, w, h, x0 - tick, x0 - 1, y0, INK);
  drawHLine(rgba, w, h, x1 + 1, x1 + tick, y0, INK);
  drawHLine(rgba, w, h, x0 - tick, x0 - 1, y1, INK);
  drawHLine(rgba, w, h, x1 + 1, x1 + tick, y1, INK);
  drawVLine(rgba, w, h, x0, y0 - tick, y0 - 1, INK);
  drawVLine(rgba, w, h, x1, y0 - tick, y0 - 1, INK);
  drawVLine(rgba, w, h, x0, y1 + 1, y1 + tick, INK);
  drawVLine(rgba, w, h, x1, y1 + 1, y1 + tick, INK);

  // Subtle top/bottom plate gauge ticks
  const midX = Math.round(w * 0.5);
  const midY = Math.round(h * 0.5);
  drawVLine(rgba, w, h, midX, y0 - tick, y0 + tick, COBALT);
  drawVLine(rgba, w, h, midX, y1 - tick, y1 + tick, COBALT);
  drawHLine(rgba, w, h, x0 - tick, x0 + tick, midY, COBALT);
  drawHLine(rgba, w, h, x1 - tick, x1 + tick, midY, COBALT);
}

function drawCelestialConstructionArcs(
  rgba: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  scalePx: number,
  stage: BurinStageFrameState,
): void {
  const outerR = scalePx * (1.22 + stage.cameraPush * 0.08 - stage.crouch * 0.03);
  const innerR = outerR * 0.84;
  const thick = w >= 720 ? 2 : 1;

  // Cobalt construction circles + 24 meridian ticks
  drawCircle(rgba, w, h, cx, cy, outerR, COBALT, 1, stage.hitstopActive ? 0 : 12);
  drawCircle(rgba, w, h, cx, cy, innerR, COBALT, 1, 0);

  const rot = stage.armillaryAngleRad * 0.25;
  for (let i = 0; i < 24; i++) {
    const a = (i * TAU) / 24 + rot;
    const ca = cos(a);
    const sa = sin(a);
    const r0 = outerR * (i % 6 === 0 ? 0.94 : 0.975);
    const r1 = outerR * (i % 6 === 0 ? 1.05 : 1.02);
    drawLine(rgba, w, h, cx + ca * r0, cy + sa * r0, cx + ca * r1, cy + sa * r1, i % 6 === 0 ? VERMILION : COBALT, 1);
  }

  // Meridian reticle crosshairs
  const crossLen = outerR * 0.14;
  drawHLine(rgba, w, h, cx - outerR - crossLen, cx - outerR + 2, cy, COBALT);
  drawHLine(rgba, w, h, cx + outerR - 2, cx + outerR + crossLen, cy, COBALT);
  drawVLine(rgba, w, h, cx, cy - outerR - crossLen, cy - outerR + 2, COBALT);
  drawVLine(rgba, w, h, cx, cy + outerR - 2, cy + outerR + crossLen, COBALT);

  // Concentric copperplate engraving shock-ring on impact
  if (stage.shockRingAlpha > 0.01) {
    const minDim = Math.min(w, h);
    const shockR = scalePx * (0.48 + stage.shockRingProgress * 0.95);
    const shockThick = stage.impactFlash > 0.4 ? Math.max(2, thick + 1) : thick;
    drawCircle(rgba, w, h, cx, cy, shockR, VERMILION, shockThick, 0);
    if (shockR > minDim * 0.12) {
      drawCircle(rgba, w, h, cx, cy, shockR * 0.92, INK, 1, 10);
    }
    const tickCount = 36;
    for (let i = 0; i < tickCount; i++) {
      const a = (i * TAU) / tickCount;
      const rIn = shockR * 0.96;
      const rOut = shockR * (1.03 + stage.impactFlash * 0.04);
      drawLine(rgba, w, h, cx + cos(a) * rIn, cy + sin(a) * rIn, cx + cos(a) * rOut, cy + sin(a) * rOut, VERMILION, 1);
    }
  }
}

interface MeshBuffers {
  vx: Float64Array;
  vy: Float64Array;
  vz: Float64Array;
  nx: Float64Array;
  ny: Float64Array;
  nz: Float64Array;
  uCoord: Float64Array;
  vCoord: Float64Array;
  triV0: Uint16Array;
  triV1: Uint16Array;
  triV2: Uint16Array;
  triMat: Uint8Array;
  triObj: Uint8Array;
  vCount: number;
  tCount: number;
}

function allocMeshBuffers(maxVerts: number, maxTris: number): MeshBuffers {
  return {
    vx: new Float64Array(maxVerts),
    vy: new Float64Array(maxVerts),
    vz: new Float64Array(maxVerts),
    nx: new Float64Array(maxVerts),
    ny: new Float64Array(maxVerts),
    nz: new Float64Array(maxVerts),
    uCoord: new Float64Array(maxVerts),
    vCoord: new Float64Array(maxVerts),
    triV0: new Uint16Array(maxTris),
    triV1: new Uint16Array(maxTris),
    triV2: new Uint16Array(maxTris),
    triMat: new Uint8Array(maxTris),
    triObj: new Uint8Array(maxTris),
    vCount: 0,
    tCount: 0,
  };
}

function pushVertex(
  m: MeshBuffers,
  p: Vec3,
  n: Vec3,
  u: number,
  v: number,
): number {
  const idx = m.vCount++;
  m.vx[idx] = p[0];
  m.vy[idx] = p[1];
  m.vz[idx] = p[2];
  m.nx[idx] = n[0];
  m.ny[idx] = n[1];
  m.nz[idx] = n[2];
  m.uCoord[idx] = u;
  m.vCoord[idx] = v;
  return idx;
}

function pushTri(m: MeshBuffers, i0: number, i1: number, i2: number, mat: number, obj: number): void {
  const t = m.tCount++;
  m.triV0[t] = i0;
  m.triV1[t] = i1;
  m.triV2[t] = i2;
  m.triMat[t] = mat;
  m.triObj[t] = obj;
}

function addRingMesh(
  m: MeshBuffers,
  R: number,
  dr: number,
  dh: number,
  segU: number,
  q: Quat,
  objId: number,
): void {
  const segV = PROFILE_RY.length;
  const baseV = m.vCount;
  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    const th = u * TAU;
    const ct = cos(th);
    const st = sin(th);
    for (let j = 0; j < segV; j++) {
      const [pr, py, nr, ny] = PROFILE_RY[j];
      const rad = R + pr * dr;
      const localP: Vec3 = [rad * ct, py * dh, rad * st];
      const localN: Vec3 = [nr * ct, ny, nr * st];
      const wp = qRotate(q, localP);
      const wn = qRotate(q, localN);
      pushVertex(m, wp, wn, u, j / segV);
    }
  }
  for (let i = 0; i < segU; i++) {
    const row0 = baseV + i * segV;
    const row1 = baseV + (i + 1) * segV;
    for (let j = 0; j < segV; j++) {
      const j1 = (j + 1) % segV;
      const v00 = row0 + j;
      const v10 = row1 + j;
      const v01 = row0 + j1;
      const v11 = row1 + j1;
      pushTri(m, v00, v10, v01, MAT_BRASS, objId);
      pushTri(m, v10, v11, v01, MAT_BRASS, objId);
    }
  }
}

function addOctahedronMesh(
  m: MeshBuffers,
  center: Vec3,
  radius: number,
  q: Quat,
  mat: number,
  objId: number,
): void {
  const dirs: readonly Vec3[] = [
    [1, 0, 0], [-1, 0, 0],
    [0, 1, 0], [0, -1, 0],
    [0, 0, 1], [0, 0, -1],
  ];
  const faces: readonly (readonly [number, number, number])[] = [
    [2, 4, 0], [2, 0, 5], [2, 5, 1], [2, 1, 4],
    [3, 0, 4], [3, 5, 0], [3, 1, 5], [3, 4, 1],
  ];
  for (let f = 0; f < faces.length; f++) {
    const [a, b, c] = faces[f];
    const pa = dirs[a];
    const pb = dirs[b];
    const pc = dirs[c];
    const nx = pa[0] + pb[0] + pc[0];
    const ny = pa[1] + pb[1] + pc[1];
    const nz = pa[2] + pb[2] + pc[2];
    const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
    const wn = qRotate(q, [nx * inv, ny * inv, nz * inv]);
    const mk = (d: Vec3): number => {
      const rp = qRotate(q, [d[0] * radius, d[1] * radius, d[2] * radius]);
      return pushVertex(m, [center[0] + rp[0], center[1] + rp[1], center[2] + rp[2]], wn, 0.5, 0.5);
    };
    pushTri(m, mk(pa), mk(pb), mk(pc), mat, objId);
  }
}

function addSpindleMesh(m: MeshBuffers, q: Quat, halfLen: number, radius: number): void {
  const segs = 10;
  const baseV = m.vCount;
  for (let s = 0; s <= 1; s++) {
    const y = s === 0 ? -halfLen : halfLen;
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TAU;
      const ca = cos(a);
      const sa = sin(a);
      const wp = qRotate(q, [ca * radius, y, sa * radius]);
      const wn = qRotate(q, [ca, 0, sa]);
      pushVertex(m, wp, wn, i / segs, s);
    }
  }
  const stride = segs + 1;
  for (let i = 0; i < segs; i++) {
    const b0 = baseV + i;
    const b1 = baseV + i + 1;
    const t0 = baseV + stride + i;
    const t1 = baseV + stride + i + 1;
    // Outward normal around +Y axis: (theta+d) x (-Y) -> use (b0, t0, b1)
    pushTri(m, b0, t0, b1, MAT_STEEL, OBJ_SPINDLE);
    pushTri(m, b1, t0, t1, MAT_STEEL, OBJ_SPINDLE);
  }
}

function buildArmillarySceneMesh(stage: BurinStageFrameState): MeshBuffers {
  // Max vertices: ~(73+65+57)*8 + 22 + 7*24 = 1560 + 190 = ~1750; max tris: ~3400
  const mesh = allocMeshBuffers(2400, 4400);
  const globalTilt = qMul(
    qFromAxisAngle([1, 0, 0], 0.34 + stage.crouch * 0.14 - stage.squash * 0.08),
    qFromAxisAngle([0, 0, 1], -0.18 + stage.resonanceVib * 0.05),
  );

  for (let k = 0; k < RING_SPECS.length; k++) {
    const spec = RING_SPECS[k];
    const spin = stage.armillaryAngleRad * spec.speed + stage.resonanceVib * spec.vib;
    const qRing = qMul(
      globalTilt,
      qMul(
        qFromAxisAngle([0, 0, 1], spec.tiltZ),
        qMul(qFromAxisAngle([1, 0, 0], spec.tiltX), qFromAxisAngle([0, 1, 0], spin)),
      ),
    );
    addRingMesh(mesh, spec.R, spec.dr, spec.dh, spec.segU, qRing, spec.obj);

    // Two opposing orbital jewel nodes on each ring
    for (let j = 0; j < 2; j++) {
      const ja = j * PI + k * 0.9;
      const jp = qRotate(qRing, [cos(ja) * spec.R, 0, sin(ja) * spec.R]);
      addOctahedronMesh(mesh, jp, 0.052, qRing, MAT_VERMILION_JEWEL, OBJ_CORE);
    }
  }

  // Polar axis spindle + central celestial core jewel
  const qSpindle = qMul(globalTilt, qFromAxisAngle([0, 1, 0], stage.armillaryAngleRad * 0.4));
  addSpindleMesh(mesh, qSpindle, 1.07, 0.021);
  addOctahedronMesh(mesh, [0, 0, 0], 0.115 + stage.impactFlash * 0.03, qSpindle, MAT_VERMILION_JEWEL, OBJ_CORE);

  return mesh;
}

function shadeSurfacePixel(
  x: number,
  y: number,
  nx: number,
  ny: number,
  nz: number,
  u: number,
  v: number,
  mat: number,
  stage: BurinStageFrameState,
): Rgb {
  const bayer = (BAYER8[(y & 7) * 8 + (x & 7)] + 0.5) / 64;
  const ndl = clamp01(nx * LIGHT_DIR[0] + ny * LIGHT_DIR[1] + nz * LIGHT_DIR[2]);
  const rim = clamp01(1 - Math.abs(nz));
  const rimTerm = rim * rim * 0.32;

  if (mat === MAT_VERMILION_JEWEL) {
    const flashBoost = stage.impactFlash * 0.45 + stage.tension * 0.18;
    const lit = clamp01(0.28 + ndl * 0.62 + rimTerm + flashBoost);
    if (lit > 0.72 + bayer * 0.25) return RAG;
    if (lit > 0.24 + bayer * 0.34) return VERMILION;
    return INK;
  }

  if (mat === MAT_STEEL) {
    const hatch = sin(v * 28) * 0.08;
    const lit = clamp01(0.18 + ndl * 0.72 + rimTerm + hatch);
    if (lit > 0.62 + bayer * 0.28) return RAG;
    if (lit < 0.22 + bayer * 0.20) return INK;
    return ((x + y) & 1) === 0 ? COBALT : INK;
  }

  // MAT_BRASS: engraved graduated meridian ring with 72 tick marks + burin cross-hatching
  const tickPhase = (u * 72) % 1;
  const isMajorTick = ((u * 24) % 1) < 0.12;
  const isMinorTick = tickPhase < 0.11;
  const edgeBand = v < 0.08 || v > 0.92;
  const burinGroove = sin(v * TAU * 3.0) * 0.09;

  let lit = clamp01(0.16 + ndl * 0.74 + rimTerm + burinGroove + stage.impactFlash * 0.28);
  if (isMajorTick) lit *= 0.24;
  else if (isMinorTick) lit *= 0.48;
  if (edgeBand) lit *= 0.45;

  // On impact flash or high tension, rim highlights catch vermilion riso overprint
  if (stage.impactFlash > 0.2 && rim > 0.62 && bayer < stage.impactFlash * 0.85) {
    return VERMILION;
  }

  // Ordered 8x8 Bayer stipple with cobalt mid-shadow tint
  if (lit > 0.56 + bayer * 0.36) return RAG;
  if (lit > 0.26 + bayer * 0.34) {
    return bayer < 0.34 && ndl < 0.45 ? COBALT : INK;
  }
  return INK;
}

function renderArmillaryMesh(
  rgba: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  focalPx: number,
  camDist: number,
  stage: BurinStageFrameState,
): void {
  const mesh = buildArmillarySceneMesh(stage);
  const vc = mesh.vCount;
  const sx = new Float64Array(vc);
  const sy = new Float64Array(vc);
  const sz = new Float64Array(vc);

  let minX = w - 1;
  let minY = h - 1;
  let maxX = 0;
  let maxY = 0;

  for (let i = 0; i < vc; i++) {
    const dz = Math.max(0.25, camDist - mesh.vz[i]);
    const px = cx + (mesh.vx[i] / dz) * focalPx;
    const py = cy - (mesh.vy[i] / dz) * focalPx;
    sx[i] = px;
    sy[i] = py;
    sz[i] = mesh.vz[i];
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }

  const bx0 = Math.max(0, Math.floor(minX) - 2);
  const by0 = Math.max(0, Math.floor(minY) - 2);
  const bx1 = Math.min(w - 1, Math.ceil(maxX) + 2);
  const by1 = Math.min(h - 1, Math.ceil(maxY) + 2);
  if (bx1 <= bx0 || by1 <= by0) return;

  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const zBuf = new Float32Array(bw * bh);
  zBuf.fill(-1e9);
  const objBuf = new Uint8Array(bw * bh);

  const tc = mesh.tCount;
  for (let t = 0; t < tc; t++) {
    const i0 = mesh.triV0[t];
    const i1 = mesh.triV1[t];
    const i2 = mesh.triV2[t];

    const x0 = sx[i0];
    const y0 = sy[i0];
    const x1 = sx[i1];
    const y1 = sy[i1];
    const x2 = sx[i2];
    const y2 = sy[i2];

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (area >= -0.05) continue; // backface or degenerate
    const invArea = -1 / area;

    const tx0 = Math.max(bx0, Math.floor(Math.min(x0, x1, x2)));
    const ty0 = Math.max(by0, Math.floor(Math.min(y0, y1, y2)));
    const tx1 = Math.min(bx1, Math.ceil(Math.max(x0, x1, x2)));
    const ty1 = Math.min(by1, Math.ceil(Math.max(y0, y1, y2)));
    if (tx1 < tx0 || ty1 < ty0) continue;

    const z0 = sz[i0];
    const z1 = sz[i1];
    const z2 = sz[i2];
    const nx0 = mesh.nx[i0], ny0 = mesh.ny[i0], nz0 = mesh.nz[i0];
    const nx1 = mesh.nx[i1], ny1 = mesh.ny[i1], nz1 = mesh.nz[i1];
    const nx2 = mesh.nx[i2], ny2 = mesh.ny[i2], nz2 = mesh.nz[i2];
    const u0 = mesh.uCoord[i0], v0 = mesh.vCoord[i0];
    const u1 = mesh.uCoord[i1], v1 = mesh.vCoord[i1];
    const u2 = mesh.uCoord[i2], v2 = mesh.vCoord[i2];
    const mat = mesh.triMat[t];
    const obj = mesh.triObj[t];

    const dx12 = y2 - y1, dy12 = x1 - x2;
    const dx20 = y0 - y2, dy20 = x2 - x0;
    const dx01 = y1 - y0, dy01 = x0 - x1;

    for (let y = ty0; y <= ty1; y++) {
      const py = y + 0.5;
      const bRow = (y - by0) * bw;
      const rRow = y * w;
      let e0 = (tx0 + 0.5 - x1) * dx12 + (py - y1) * dy12;
      let e1 = (tx0 + 0.5 - x2) * dx20 + (py - y2) * dy20;
      let e2 = (tx0 + 0.5 - x0) * dx01 + (py - y0) * dy01;

      for (let x = tx0; x <= tx1; x++) {
        if (e0 >= 0 && e1 >= 0 && e2 >= 0) {
          const w0 = e0 * invArea;
          const w1 = e1 * invArea;
          const w2 = e2 * invArea;
          const z = w0 * z0 + w1 * z1 + w2 * z2;
          const bIdx = bRow + (x - bx0);
          if (z > zBuf[bIdx]) {
            zBuf[bIdx] = z;
            objBuf[bIdx] = obj;
            const nx = w0 * nx0 + w1 * nx1 + w2 * nx2;
            const ny = w0 * ny0 + w1 * ny1 + w2 * ny2;
            const nz = w0 * nz0 + w1 * nz1 + w2 * nz2;
            const u = w0 * u0 + w1 * u1 + w2 * u2;
            const v = w0 * v0 + w1 * v1 + w2 * v2;
            const c = shadeSurfacePixel(x, y, nx, ny, nz, u, v, mat, stage);
            const o = (rRow + x) * 4;
            rgba[o] = c[0];
            rgba[o + 1] = c[1];
            rgba[o + 2] = c[2];
            rgba[o + 3] = 255;
          }
        }
        e0 += dx12;
        e1 += dx20;
        e2 += dx01;
      }
    }
  }

  // Crisp 1-bit ink silhouette rims at object-ID boundaries
  const rimCol = stage.impactFlash > 0.72 ? VERMILION : INK;
  for (let ly = 0; ly < bh - 1; ly++) {
    const bRow = ly * bw;
    const rRow = (by0 + ly) * w;
    for (let lx = 0; lx < bw - 1; lx++) {
      const bIdx = bRow + lx;
      const id = objBuf[bIdx];
      const idR = objBuf[bIdx + 1];
      const idD = objBuf[bIdx + bw];
      if (id !== idR || id !== idD) {
        const o = (rRow + bx0 + lx) * 4;
        rgba[o] = rimCol[0];
        rgba[o + 1] = rimCol[1];
        rgba[o + 2] = rimCol[2];
      }
    }
  }
}

/**
 * Render a single deterministic `width x height` RGBA8 frame for Burin Nocturne.
 * Pure function of `(frame, width, height, tl)` with zero mutable cross-frame state.
 */
export function renderBurinNocturneFrame(
  frame: number,
  width: number,
  height: number,
  tl: Timeline,
  opts: BurinNocturneRenderOptions = {},
): Uint8Array {
  const w = Math.max(2, Math.floor(width));
  const h = Math.max(2, Math.floor(height));
  const query = opts.query ?? createStageTimelineQuery(tl);
  const stage = evaluateBurinStageAtFrame(tl, query, frame);

  const rgba = new Uint8Array(w * h * 4);
  fillRag(rgba, w * h);

  const minDim = Math.min(w, h);
  const zoom = 1 + stage.cameraPush * 0.26 + stage.tension * 0.05 - stage.crouch * 0.04;
  const camDist = 3.6 / zoom;
  const focalPx = minDim * 1.12;
  const scalePx = (minDim * 1.12) / camDist;
  const cx = w * 0.5;
  const cy = h * (0.48 + stage.crouch * 0.018 - stage.squash * 0.015);

  drawCelestialConstructionArcs(rgba, w, h, cx, cy, scalePx, stage);
  renderArmillaryMesh(rgba, w, h, cx, cy, focalPx, camDist, stage);
  drawPlateFrame(rgba, w, h, stage);

  return rgba;
}

/**
 * Render a contiguous frame range `[startFrame, endFrame)` into a packed RGBA8 buffer.
 * Guaranteed byte-identical to calling `renderBurinNocturneFrame` per frame across any chunk split.
 */
export function renderBurinNocturneRange(
  startFrame: number,
  endFrame: number,
  width: number,
  height: number,
  tl: Timeline,
  opts: BurinNocturneRenderOptions = {},
): Uint8Array {
  const w = Math.max(2, Math.floor(width));
  const h = Math.max(2, Math.floor(height));
  const count = Math.max(0, endFrame - startFrame);
  const frameBytes = w * h * 4;
  const out = new Uint8Array(count * frameBytes);
  const query = opts.query ?? createStageTimelineQuery(tl);
  for (let i = 0; i < count; i++) {
    const f = startFrame + i;
    const frameRgba = renderBurinNocturneFrame(f, w, h, tl, { query });
    out.set(frameRgba, i * frameBytes);
  }
  return out;
}
