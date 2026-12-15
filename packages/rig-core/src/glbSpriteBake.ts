/**
 * Rigged glTF 2.0 8-dir sprite + normal + hitbox baker.
 * Pure TypeScript + detMath, classical Verlet + Hookean spring cloth (zero XPBD), UTF-8 LF.
 */
import {
  DIRS_8, OCCLUSION_GROUP, PART_CLASS, STYLE_CARTRIDGES, STYLE_CARTRIDGE_BY_ID,
  cameraBasis, clamp, encodePng, evalStyleCartridgePixel, projectPoint, sha256Hex,
  standardCamera, toCameraDir,
  type CameraSpec, type ClothSpec, type GlbClothBinding, type GlbPartBox,
  type GlbSocketBinding, type GlbSpriteBakeOptions, type GlbSpriteBakeResult,
  type StyleCartridgeSpec, type Vec3,
} from '@sakugra/contracts';
import { clothRenderGrid, makeWind } from '@sakugra/cloth-sim';
import { evaluateSkinnedGlbPose, parseRiggedGlb, type ParsedRiggedGlb } from './glbSkinImport.ts';

export const PART_CLOTH = 220;
export const PART_WEAPON = 240;

interface TriBatch { p: number[]; n: number[]; ix: number[]; pid: number[]; tone: number[]; }
const newBatch = (): TriBatch => ({ p: [], n: [], ix: [], pid: [], tone: [] });
const unit = (x: number, y: number, z: number): Vec3 => { const l = Math.sqrt(x * x + y * y + z * z); return l > 1e-20 ? [x / l, y / l, z / l] : [0, 0, 1]; };

function pushTri(b: TriBatch, a: Vec3, c: Vec3, d: Vec3, n0: Vec3, n1: Vec3, n2: Vec3, pid: number, tone: number): void {
  const k = b.p.length / 3;
  b.p.push(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]);
  b.n.push(n0[0], n0[1], n0[2], n1[0], n1[1], n1[2], n2[0], n2[1], n2[2]);
  b.ix.push(k, k + 1, k + 2); b.pid.push(pid); b.tone.push(tone);
}

function resolveJoint(rig: ParsedRiggedGlb, idx?: number, name?: string, fb?: number): number {
  const n = rig.nodes.length;
  if (!n) return -1;
  if (idx !== undefined && idx >= 0 && idx < n) return idx;
  if (name) {
    const low = name.toLowerCase(), hit = rig.nodes.findIndex((nd) => nd.name.toLowerCase() === low || nd.name.toLowerCase().endsWith(low));
    if (hit >= 0) return hit;
  }
  const f = fb ?? rig.autoRig.rightHand;
  return f >= 0 && f < n ? f : 0;
}

interface JFrame { pos: Vec3; x: Vec3; y: Vec3; z: Vec3; }
function m4Frame(m: Float32Array, sh: Vec3): JFrame {
  const x = unit(m[0], m[1], m[2]), y = unit(m[4], m[5], m[6]);
  return { pos: [m[12] + sh[0], m[13] + sh[1], m[14] + sh[2]], x, y, z: unit(x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]) };
}
const xfP = (f: JFrame, p: Vec3): Vec3 => [f.pos[0] + f.x[0] * p[0] + f.y[0] * p[1] + f.z[0] * p[2], f.pos[1] + f.x[1] * p[0] + f.y[1] * p[1] + f.z[1] * p[2], f.pos[2] + f.x[2] * p[0] + f.y[2] * p[1] + f.z[2] * p[2]];
const xfD = (f: JFrame, d: Vec3): Vec3 => unit(f.x[0] * d[0] + f.y[0] * d[1] + f.z[0] * d[2], f.x[1] * d[0] + f.y[1] * d[1] + f.z[1] * d[2], f.x[2] * d[0] + f.y[2] * d[1] + f.z[2] * d[2]);

function buildWeapon(sock: GlbSocketBinding, f: JFrame, out: TriBatch): { anchor: Vec3; base: Vec3; tip: Vec3 } {
  const id = sock.weaponId.toLowerCase(), s = sock.scale ?? 1, off = sock.offset ?? [0, 0, 0];
  const pt = (x: number, y: number, z: number): Vec3 => xfP(f, [off[0] + x * s, off[1] + y * s, off[2] + z * s]);
  const nrm = (x: number, y: number, z: number): Vec3 => xfD(f, [x, y, z]);
  const blade = (len: number, hw: number, hd: number, cy: number, tone: number) => {
    const st: [number, number, number][] = [[0.1, 0.85, 0], [0.45, 1, cy * 0.25], [0.82, 0.72, cy * 0.7], [1, 0.04, cy]];
    const nLT = nrm(-0.7, 0.7, 0), nRT = nrm(0.7, 0.7, 0), nLB = nrm(-0.7, -0.7, 0), nRB = nrm(0.7, -0.7, 0);
    for (let i = 0; i + 1 < st.length; i++) {
      const [z0, w0, y0] = st[i], [z1, w1, y1] = st[i + 1];
      const aL = pt(-hw * w0, y0, z0 * len), aR = pt(hw * w0, y0, z0 * len), aT = pt(0, y0 + hd, z0 * len), aB = pt(0, y0 - hd, z0 * len);
      const bL = pt(-hw * w1, y1, z1 * len), bR = pt(hw * w1, y1, z1 * len), bT = pt(0, y1 + hd, z1 * len), bB = pt(0, y1 - hd, z1 * len);
      pushTri(out, aL, aT, bT, nLT, nLT, nLT, PART_WEAPON, tone); pushTri(out, aL, bT, bL, nLT, nLT, nLT, PART_WEAPON, tone);
      pushTri(out, aT, aR, bR, nRT, nRT, nRT, PART_WEAPON, tone); pushTri(out, aT, bR, bT, nRT, nRT, nRT, PART_WEAPON, tone);
      pushTri(out, aB, aL, bL, nLB, nLB, nLB, PART_WEAPON, tone * 0.85); pushTri(out, aB, bL, bB, nLB, nLB, nLB, PART_WEAPON, tone * 0.85);
      pushTri(out, aR, aB, bB, nRB, nRB, nRB, PART_WEAPON, tone * 0.85); pushTri(out, aR, bB, bR, nRB, nRB, nRB, PART_WEAPON, tone * 0.85);
    }
  };
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, tone: number) => {
    const q = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, n: Vec3) => { pushTri(out, a, b, c, n, n, n, PART_WEAPON, tone); pushTri(out, a, c, d, n, n, n, PART_WEAPON, tone); };
    q(pt(x0, y0, z1), pt(x1, y0, z1), pt(x1, y1, z1), pt(x0, y1, z1), nrm(0, 0, 1));
    q(pt(x1, y0, z0), pt(x0, y0, z0), pt(x0, y1, z0), pt(x1, y1, z0), nrm(0, 0, -1));
    q(pt(x0, y1, z1), pt(x1, y1, z1), pt(x1, y1, z0), pt(x0, y1, z0), nrm(0, 1, 0));
    q(pt(x0, y0, z0), pt(x1, y0, z0), pt(x1, y0, z1), pt(x0, y0, z1), nrm(0, -1, 0));
    q(pt(x1, y0, z1), pt(x1, y0, z0), pt(x1, y1, z0), pt(x1, y1, z1), nrm(1, 0, 0));
    q(pt(x0, y0, z0), pt(x0, y0, z1), pt(x0, y1, z1), pt(x0, y1, z0), nrm(-1, 0, 0));
  };
  let tipZ = 0.95, baseZ = 0.14;
  if (id.includes('staff')) { box(-0.022, 0.022, -0.022, 0.022, -0.55, 0.95, 0.65); blade(1.22, 0.085, 0.075, 0, 0.98); tipZ = 1.22; baseZ = 0.72; }
  else if (id.includes('greatsword')) { box(-0.02, 0.02, -0.025, 0.025, -0.2, 0.1, 0.55); box(-0.14, 0.14, -0.03, 0.03, 0.08, 0.14, 0.8); blade(1.18, 0.075, 0.028, 0, 0.96); tipZ = 1.18; }
  else { box(-0.016, 0.016, -0.02, 0.02, -0.18, 0.09, 0.5); box(-0.055, 0.055, -0.055, 0.055, 0.08, 0.11, 0.85); blade(0.95, 0.036, 0.018, 0.055, 0.96); }
  return { anchor: pt(0, 0, 0), base: pt(0, 0, baseZ), tip: pt(0, 0, tipZ) };
}

/** Classical Verlet + Hookean spring cloth simulation (zero XPBD). */
function simCloth(
  rig: ParsedRiggedGlb, cl: GlbClothBinding, clipIdx: number, durSec: number, keysT: number[], shift: Vec3, loop: boolean,
): Float64Array[] {
  const rows = clamp(Math.round(cl.rungs ?? 6), 3, 12), cols = cl.kind === 'cape' ? 3 : 2;
  const segL = (cl.lengthMetres ?? (cl.kind === 'cape' ? 0.88 : 0.68)) / (rows - 1);
  const w = cl.kind === 'cape' ? 0.34 : 0.11, pinJ = resolveJoint(rig, cl.pinJointIndex, cl.pinJointName, rig.autoRig.neck);
  const spec: ClothSpec = {
    id: 'glb_cloth', topology: cl.kind === 'cape' ? 'grid' : 'ladder', rows, cols,
    anchor: { bone: 'pin', points: cols === 3 ? [[-w / 2, 0, 0], [0, 0, 0], [w / 2, 0, 0]] : [[-w / 2, 0, 0], [w / 2, 0, 0]] },
    seg_len_m: segL, particle_mass: 0.025, stretch_k: 520, bend_k: 24, damping: 5, twist_limit_deg: 35, tether_ratio: 1.08,
    gravity: [0, -9.81, 0], rest_hang: { dir: [0, -0.92, -0.39], k: 0.25 }, aero: { drag: 0.25, lift: 0.15 },
    wind: { base: [0.2, 0.05, -0.55], curl_amp: 0.45, curl_scale: 0.7, rho: 0.6, seed: 42 }, collision: { margin_texels: 0.5, friction: 0.2 },
    render: { material_front: 0, material_back: 0, occlusion_group: OCCLUSION_GROUP.cloth, part_class: PART_CLASS.scarf, layer_priority: 5, stroke_width_px: 1, switch_group: 1 },
  };
  const wind = makeWind(spec.wind), n = rows * cols, sp: [number, number, number, number][] = [];
  const pid = (r: number, c: number) => r * cols + c, dxC = w / (cols - 1);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (r + 1 < rows) sp.push([pid(r, c), pid(r + 1, c), segL, spec.stretch_k]);
    if (c + 1 < cols) sp.push([pid(r, c), pid(r, c + 1), dxC, spec.stretch_k]);
    if (r + 1 < rows && c + 1 < cols) { const d = Math.sqrt(segL * segL + dxC * dxC); sp.push([pid(r, c), pid(r + 1, c + 1), d, spec.stretch_k * 0.5], [pid(r, c + 1), pid(r + 1, c), d, spec.stretch_k * 0.5]); }
    if (r + 2 < rows) sp.push([pid(r, c), pid(r + 2, c), segL * 2, spec.bend_k]);
  }
  const sub = Math.max(keysT.length * 6, 48), per = Math.max(durSec, 0.4), h = per / sub;
  const ancAt = (t: number): Float64Array => {
    const f = m4Frame((evaluateSkinnedGlbPose(rig, clipIdx, t).nodeWorld[pinJ] ?? evaluateSkinnedGlbPose(rig, clipIdx, t).nodeWorld[0]).mat4, shift);
    const out = new Float64Array(cols * 3);
    for (let c = 0; c < cols; c++) { const p = xfP(f, [-w * 0.5 + (w * c) / (cols - 1), 0, -0.09]); out[c * 3] = p[0]; out[c * 3 + 1] = p[1]; out[c * 3 + 2] = p[2]; }
    return out;
  };
  const x = new Float64Array(n * 3), prev = new Float64Array(n * 3), acc = new Float64Array(n * 3), ws = [0, 0, 0];
  let anc = ancAt(0);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) { const o = pid(r, c) * 3; x[o] = anc[c * 3]; x[o + 1] = anc[c * 3 + 1] - segL * r * 0.92; x[o + 2] = anc[c * 3 + 2] - segL * r * 0.39; }
  prev.set(x);

  const stepV = (t: number, ph: number) => {
    acc.fill(0); const [cu, cv] = wind.circle(ph);
    for (let i = cols; i < n; i++) { const o = i * 3; wind.sample(x[o], x[o + 1], x[o + 2], cu, cv, ws, 0); for (let d = 0; d < 3; d++) acc[o + d] = spec.gravity[d] + (spec.aero.drag * (ws[d] - (x[o + d] - prev[o + d]) / h)) / spec.particle_mass; }
    for (const [i, j, rest, k] of sp) {
      const dx = x[j * 3] - x[i * 3], dy = x[j * 3 + 1] - x[i * 3 + 1], dz = x[j * 3 + 2] - x[i * 3 + 2], l = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (l < 1e-12) continue;
      const f = (k * (l - rest)) / l / spec.particle_mass;
      acc[i * 3] += f * dx; acc[i * 3 + 1] += f * dy; acc[i * 3 + 2] += f * dz; acc[j * 3] -= f * dx; acc[j * 3 + 1] -= f * dy; acc[j * 3 + 2] -= f * dz;
    }
    const keep = Math.max(0.5, 1 - spec.damping * h), hh = h * h;
    for (let i = cols * 3; i < n * 3; i++) { const nx = x[i] + (x[i] - prev[i]) * keep + acc[i] * hh; prev[i] = x[i]; x[i] = nx; }
    anc = ancAt(t);
    for (let i = 0; i < cols * 3; i++) { prev[i] = x[i]; x[i] = anc[i]; }
    for (let i = cols; i < n; i++) {
      const o = i * 3, r = Math.floor(i / cols), c = (i % cols) * 3;
      const dx = x[o] - anc[c], dy = x[o + 1] - anc[c + 1], dz = x[o + 2] - anc[c + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz), lim = spec.tether_ratio * segL * r;
      if (d > lim) { const s = lim / d; x[o] = anc[c] + dx * s; x[o + 1] = anc[c + 1] + dy * s; x[o + 2] = anc[c + 2] + dz * s; }
    }
  };
  for (let cyc = 0; cyc < (loop ? 8 : 2); cyc++) {
    const snap = x.slice();
    for (let s = 1; s <= sub; s++) { const ph = s / sub; stepV(loop ? ph * per : 0, ph); }
    let md = 0; for (let i = 0; i < x.length; i++) md = Math.max(md, Math.abs(x[i] - snap[i]));
    if (loop && cyc >= 3 && md < 1e-4) break;
  }
  const baked: Float64Array[] = []; let cur = 0;
  for (const kt of keysT) {
    const tgt = Math.round((kt / per) * sub);
    while (cur < tgt) { cur++; const ph = cur / sub; stepV(ph * per, ph); }
    baked.push(x.slice());
  }
  return baked.map((p) => clothRenderGrid(spec, p, { subdivide: 2 }).pts);
}

function appendClothTris(pts: Float64Array, kind: 'scarf' | 'cape', tone: number, out: TriBatch): void {
  const cols = kind === 'cape' ? 3 : 2, rows = pts.length / (cols * 3);
  const at = (r: number, c: number): Vec3 => { const o = (r * cols + c) * 3; return [pts[o], pts[o + 1], pts[o + 2]]; };
  for (let r = 0; r + 1 < rows; r++) for (let c = 0; c + 1 < cols; c++) {
    const a = at(r, c), b = at(r, c + 1), d = at(r + 1, c), e = at(r + 1, c + 1);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const fn = unit(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
    pushTri(out, a, b, e, fn, fn, fn, PART_CLOTH, tone); pushTri(out, a, e, d, fn, fn, fn, PART_CLOTH, tone);
  }
}

function buildCam(cs: number, spanY: number): CameraSpec {
  const mpt = Math.max(spanY, 0.8) / (cs * 0.68);
  if (cs === 48 || cs === 64 || cs === 80 || cs === 96 || cs === 160) return standardCamera(cs, cs, mpt);
  const g = Math.min(cs - 2, Math.round(cs * 0.85));
  return { cell_w: cs, cell_h: cs, origin_px: [cs >> 1, g - 1], ground_y_px: g, metres_per_texel: mpt, phi_deg: 0 };
}

function hexTone(hex?: string): number {
  if (!hex) return 0.68;
  const c = hex.replace(/^#/, ''); if (c.length < 6) return 0.68;
  const r = Number.parseInt(c.slice(0, 2), 16) / 255, g = Number.parseInt(c.slice(2, 4), 16) / 255, b = Number.parseInt(c.slice(4, 6), 16) / 255;
  return Number.isFinite(r + g + b) ? clamp(0.2126 * r + 0.7152 * g + 0.0722 * b, 0.1, 0.95) : 0.68;
}

function rasterizeCell(
  b: TriBatch, cam: CameraSpec, dir: number, cs: number, cart: StyleCartridgeSpec,
  anchorW: Vec3 | null, dSheet: Uint8Array, nSheet: Uint8Array, sW: number, row: number, col: number,
): GlbPartBox {
  const basis = cameraBasis(cam, dir), nv = b.p.length / 3;
  const px = new Float32Array(nv), py = new Float32Array(nv), pz = new Float32Array(nv), cn = new Float32Array(nv * 3), tmp = [0, 0, 0];
  for (let v = 0; v < nv; v++) {
    projectPoint(cam, basis, [b.p[v * 3], b.p[v * 3 + 1], b.p[v * 3 + 2]], tmp);
    px[v] = tmp[0]; py[v] = tmp[1]; pz[v] = tmp[2];
    const r = toCameraDir(basis, [b.n[v * 3], b.n[v * 3 + 1], b.n[v * 3 + 2]]);
    cn[v * 3] = r[0]; cn[v * 3 + 1] = r[1]; cn[v * 3 + 2] = r[2];
  }
  const N = cs * cs, zB = new Float32Array(N).fill(-Infinity), nB = new Float32Array(N * 3), pB = new Uint8Array(N), tB = new Float32Array(N);
  for (let t = 0; t < b.ix.length; t += 3) {
    const i0 = b.ix[t], i1 = b.ix[t + 1], i2 = b.ix[t + 2];
    const x0 = px[i0], y0 = py[i0], z0 = pz[i0], x1 = px[i1], y1 = py[i1], z1 = pz[i1], x2 = px[i2], y2 = py[i2], z2 = pz[i2];
    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (Math.abs(area) < 1e-6) continue;
    const flip = area > 0 ? -1 : 1, invA = 1 / area, tri = t / 3, pid = b.pid[tri], tone = b.tone[tri];
    const xMin = Math.max(0, Math.floor(Math.min(x0, x1, x2))), xMax = Math.min(cs - 1, Math.floor(Math.max(x0, x1, x2)));
    const yMin = Math.max(0, Math.floor(Math.min(y0, y1, y2))), yMax = Math.min(cs - 1, Math.floor(Math.max(y0, y1, y2)));
    for (let y = yMin; y <= yMax; y++) {
      const sy = y + 0.5;
      for (let x = xMin; x <= xMax; x++) {
        const sx = x + 0.5, w0 = ((x1 - sx) * (y2 - sy) - (y1 - sy) * (x2 - sx)) * invA, w1 = ((x2 - sx) * (y0 - sy) - (y2 - sy) * (x0 - sx)) * invA, w2 = 1 - w0 - w1;
        if (w0 < -1e-5 || w1 < -1e-5 || w2 < -1e-5) continue;
        const depth = w0 * z0 + w1 * z1 + w2 * z2, idx = y * cs + x;
        if (depth <= zB[idx]) continue;
        zB[idx] = depth; pB[idx] = pid; tB[idx] = tone;
        const nx = flip * (w0 * cn[i0 * 3] + w1 * cn[i1 * 3] + w2 * cn[i2 * 3]);
        const ny = flip * (w0 * cn[i0 * 3 + 1] + w1 * cn[i1 * 3 + 1] + w2 * cn[i2 * 3 + 1]);
        const nz = flip * (w0 * cn[i0 * 3 + 2] + w1 * cn[i1 * 3 + 2] + w2 * cn[i2 * 3 + 2]);
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nB[idx * 3] = nx / nl; nB[idx * 3 + 1] = ny / nl; nB[idx * 3 + 2] = nz / nl;
      }
    }
  }
  let hx0 = cs, hy0 = cs, hx1 = -1, hy1 = -1, wx0 = cs, wy0 = cs, wx1 = -1, wy1 = -1;
  const msk = (x: number, y: number) => (x < 0 || y < 0 || x >= cs || y >= cs ? 0 : pB[y * cs + x] > 0 ? 1 : 0);
  for (let y = 0; y < cs; y++) for (let x = 0; x < cs; x++) {
    const idx = y * cs + x, pid = pB[idx]; if (!pid) continue;
    if (pid === PART_WEAPON) { if (x < wx0) wx0 = x; if (x > wx1) wx1 = x; if (y < wy0) wy0 = y; if (y > wy1) wy1 = y; }
    else { if (x < hx0) hx0 = x; if (x > hx1) hx1 = x; if (y < hy0) hy0 = y; if (y > hy1) hy1 = y; }
    const gx = -msk(x - 1, y - 1) + msk(x + 1, y - 1) - 2 * msk(x - 1, y) + 2 * msk(x + 1, y) - msk(x - 1, y + 1) + msk(x + 1, y + 1);
    const gy = -msk(x - 1, y - 1) - 2 * msk(x, y - 1) - msk(x + 1, y - 1) + msk(x - 1, y + 1) + 2 * msk(x, y + 1) + msk(x + 1, y + 1);
    const nx = nB[idx * 3], ny = nB[idx * 3 + 1], nz = nB[idx * 3 + 2], isE = !msk(x - 1, y) || !msk(x + 1, y) || !msk(x, y - 1) || !msk(x, y + 1);
    const luma = clamp(0.18 + (0.72 * Math.max(0, nx * -0.42 + ny * 0.68 + nz * 0.6) + 0.1) * tB[idx], 0, 1);
    const rgba = evalStyleCartridgePixel(cart, {
      x, y, width: cs, height: cs, sdf: isE ? -0.15 : -1, nx, ny, nz, luma,
      edgeGx: gx * 0.25, edgeGy: gy * 0.25, edgeMag: clamp(Math.sqrt(gx * gx + gy * gy) * 0.25, 0, 1),
      partId: pid, constructionMask: 0, sparkMask: pid === PART_WEAPON ? 0.55 : 0, rimMask: clamp((isE ? 0.8 : 0) + (1 - Math.max(0, nz)) * 0.4, 0, 1),
    });
    const so = ((row * cs + y) * sW + (col * cs + x)) * 4;
    dSheet[so] = rgba[0]; dSheet[so + 1] = rgba[1]; dSheet[so + 2] = rgba[2]; dSheet[so + 3] = 255;
    nSheet[so] = Math.round((nx * 0.5 + 0.5) * 255); nSheet[so + 1] = Math.round((ny * 0.5 + 0.5) * 255); nSheet[so + 2] = Math.round((nz * 0.5 + 0.5) * 255); nSheet[so + 3] = 255;
  }
  const ap = anchorW ? projectPoint(cam, basis, anchorW) : null;
  return {
    dir: DIRS_8[dir], frameIndex: col, hurtbox: hx1 < 0 ? null : [hx0, hy0, hx1 - hx0 + 1, hy1 - hy0 + 1],
    weaponHitbox: wx1 < 0 ? null : [wx0, wy0, wx1 - wx0 + 1, wy1 - wy0 + 1], weaponAnchor: ap ? [Math.round(ap[0]), Math.round(ap[1])] : null,
  };
}

function buildGodotTres(clip: string, cs: number, cols: number, loop: boolean, fps: number): string {
  const c = clip.replace(/[^a-zA-Z0-9_]/g, '_') || 'anim';
  const L = [
    `[gd_resource type="SpriteFrames" load_steps=${3 + 8 * cols} format=3]`, '',
    `[ext_resource type="Texture2D" path="res://${c}_diffuse.png" id="1_diffuse"]`,
    `[ext_resource type="Texture2D" path="res://${c}_normal.png" id="2_normal"]`, '',
    '[sub_resource type="CanvasTexture" id="CanvasTexture_sheet"]', 'diffuse_texture = ExtResource("1_diffuse")', 'normal_texture = ExtResource("2_normal")', '',
  ];
  for (let d = 0; d < 8; d++) for (let k = 0; k < cols; k++) {
    L.push(`[sub_resource type="AtlasTexture" id="Atlas_${DIRS_8[d]}_${k}"]`, 'atlas = SubResource("CanvasTexture_sheet")', `region = Rect2(${k * cs}, ${d * cs}, ${cs}, ${cs})`, '');
  }
  L.push('[resource]', 'animations = [');
  for (let d = 0; d < 8; d++) {
    L.push('{', '"frames": [');
    for (let k = 0; k < cols; k++) L.push('{', '"duration": 1.0,', `"texture": SubResource("Atlas_${DIRS_8[d]}_${k}")`, k + 1 < cols ? '},' : '}');
    L.push('],', `"loop": ${loop ? 'true' : 'false'},`, `"name": &"${c}_${DIRS_8[d]}",`, `"speed": ${fps.toFixed(1)}`, d < 7 ? '},' : '}');
  }
  L.push(']', '');
  return L.join('\n');
}

/** Bake an 8-dir x K-key sprite sheet, camera-space normal map, hitboxes, and Godot 4 .tres. */
export function bakeRiggedGlbSpriteSheet(glb: Uint8Array | ParsedRiggedGlb, opts: GlbSpriteBakeOptions = {}): GlbSpriteBakeResult {
  const rig = glb instanceof Uint8Array ? parseRiggedGlb(glb) : glb;
  const cols = clamp(Math.round(opts.keyCount ?? 6), 4, 16), cs = Math.max(16, Math.round(opts.cellSize ?? 64)), loop = opts.loop ?? true;
  let clipIdx = 0;
  if (opts.clipName !== undefined) { clipIdx = rig.clips.findIndex((c) => c.name === opts.clipName); if (clipIdx < 0) throw new Error(`unknown clip '${opts.clipName}'`); }
  const clip = rig.clips[clipIdx], dur = clip ? clip.durationSec : 0, cid = opts.cartridgeId ?? 'dore_engraving';
  const cart = STYLE_CARTRIDGE_BY_ID[cid] ?? STYLE_CARTRIDGES.find((c) => c.id === cid);
  if (!cart) throw new Error(`unknown cartridgeId '${cid}'`);

  const rb = evaluateSkinnedGlbPose(rig, clipIdx, 0).mesh.bounds, sh: Vec3 = [-rb.center[0], -rb.min[1], -rb.center[2]], cam = buildCam(cs, rb.max[1] - rb.min[1]);
  const keysT = Array.from({ length: cols }, (_, k) => dur * (loop ? k / cols : cols > 1 ? k / (cols - 1) : 0));
  const poses = keysT.map((t) => evaluateSkinnedGlbPose(rig, clipIdx, t));
  const sockJ = opts.socket ? resolveJoint(rig, opts.socket.jointIndex, opts.socket.jointName, rig.autoRig.rightHand) : -1;
  const cloth = opts.cloth ? simCloth(rig, opts.cloth, clipIdx, dur, keysT, sh, loop) : null, cTone = hexTone(opts.cloth?.colorHex);

  const w = cols * cs, h = 8 * cs, diffuseRgba = new Uint8Array(w * h * 4), normalRgba = new Uint8Array(w * h * 4);
  const batches = poses.map((pose, k) => {
    const m = pose.mesh, b = newBatch();
    for (let v = 0; v < m.vertexCount; v++) {
      b.p.push(m.positions[v * 3] + sh[0], m.positions[v * 3 + 1] + sh[1], m.positions[v * 3 + 2] + sh[2]);
      b.n.push(m.normals[v * 3], m.normals[v * 3 + 1], m.normals[v * 3 + 2]);
    }
    for (let t = 0; t < m.triangleCount; t++) { b.ix.push(m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]); b.pid.push(m.partIds[t]); b.tone.push(m.tones[t]); }
    if (cloth && opts.cloth) appendClothTris(cloth[k], opts.cloth.kind, cTone, b);
    let anchor: Vec3 | null = null;
    if (opts.socket && sockJ >= 0) {
      const wp = buildWeapon(opts.socket, m4Frame(pose.nodeWorld[sockJ].mat4, sh), b);
      anchor = wp.anchor;
      if (opts.socket.smearOnStrike !== false && cols > 1 && dur > 0) {
        const subDt = (dur / cols) * 0.45, tCur = keysT[k], tPrev = tCur - subDt >= 0 ? tCur - subDt : loop ? dur + (tCur - subDt) : 0;
        const pw = buildWeapon(opts.socket, m4Frame(evaluateSkinnedGlbPose(rig, clipIdx, tPrev).nodeWorld[sockJ].mat4, sh), newBatch());
        if (Math.sqrt((wp.tip[0] - pw.tip[0]) ** 2 + (wp.tip[1] - pw.tip[1]) ** 2 + (wp.tip[2] - pw.tip[2]) ** 2) > 0.14) {
          let pB = pw.base, pT = pw.tip;
          for (let s = 1; s <= 4; s++) {
            const u = s / 4, ts = tPrev <= tCur ? tPrev + (tCur - tPrev) * u : (tPrev + subDt * u) % dur;
            const sw = buildWeapon(opts.socket, m4Frame(evaluateSkinnedGlbPose(rig, clipIdx, ts).nodeWorld[sockJ].mat4, sh), newBatch());
            const e0 = [sw.tip[0] - sw.base[0], sw.tip[1] - sw.base[1], sw.tip[2] - sw.base[2]], e1 = [sw.tip[0] - pT[0], sw.tip[1] - pT[1], sw.tip[2] - pT[2]];
            const sn = unit(e0[1] * e1[2] - e0[2] * e1[1], e0[2] * e1[0] - e0[0] * e1[2], e0[0] * e1[1] - e0[1] * e1[0]), tone = 0.72 + 0.25 * u;
            pushTri(b, pB, pT, sw.tip, sn, sn, sn, PART_WEAPON, tone); pushTri(b, pB, sw.tip, sw.base, sn, sn, sn, PART_WEAPON, tone);
            pB = sw.base; pT = sw.tip;
          }
        }
      }
    }
    return { b, anchor };
  });

  const boxes: GlbPartBox[] = [];
  for (let d = 0; d < 8; d++) for (let k = 0; k < cols; k++) boxes.push(rasterizeCell(batches[k].b, cam, d, cs, cart, batches[k].anchor, diffuseRgba, normalRgba, w, d, k));
  const diffusePng = encodePng(w, h, diffuseRgba), normalPng = encodePng(w, h, normalRgba);
  return {
    width: w, height: h, cols, rows: 8, cellSize: cs, dirs: DIRS_8, keyCount: cols,
    diffuseRgba, normalRgba, diffusePng, normalPng, diffuseSha256: sha256Hex(diffusePng), normalSha256: sha256Hex(normalPng),
    boxes, godotTres: buildGodotTres(clip?.name ?? rig.name, cs, cols, loop, dur > 0 ? cols / dur : 12), ai_generated_pixels: 0,
  };
}
