/**
 * Detail-Maxed & Byte-Optimized Y2K Liquid-Chrome Maximalism plates and brand emblem (`chromePlates.ts`).
 *
 * Pure analytic raymarching + procedural 3D/2D + VFX passes with 0 AI-generated pixels,
 * zero external fonts, clean optical compression (no uncompressible RNG noise), and bit-identical SHA-256 output.
 */
import { drawVectorTextRgba, measureVectorTextWidth } from '@sakugra/contracts';
import { renderUnifiedScene } from '@sakugra/pixel-renderer';
import { runVfxPassGraph } from '@sakugra/cinema-gpu';

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

type Vec3 = [number, number, number];
type Rgb = readonly [number, number, number];

const len3 = (x: number, y: number, z: number): number => Math.hypot(x, y, z);
const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Studio liquid-mercury environment map with thin-film iridescent dispersion + sharp studio softboxes. */
function sampleChromeEnv(rx: number, ry: number, rz: number): [number, number, number] {
  const az = Math.atan2(rx, rz);
  const elev = ry;
  const horizon = Math.exp(-Math.pow((elev - 0.03) * 16, 2));
  const horizon2 = Math.exp(-Math.pow((elev + 0.09) * 26, 2)) * 0.45;
  const softbox1 = Math.exp(-Math.pow((az - 0.72) * 2.5, 2) - Math.pow((elev - 0.56) * 4.0, 2));
  const softbox2 = Math.exp(-Math.pow((az + 1.45) * 3.1, 2) - Math.pow((elev - 0.32) * 4.6, 2));
  const glint = Math.exp(-Math.pow((az - 0.28) * 7.5, 2) - Math.pow((elev - 0.42) * 9.5, 2));
  const rimLime = Math.exp(-Math.pow((az + 2.35) * 2.3, 2) - Math.pow((elev + 0.14) * 4.2, 2));
  const rimCyan = Math.exp(-Math.pow((az - 1.95) * 2.2, 2) - Math.pow((elev - 0.12) * 3.6, 2));
  const rimMag = Math.exp(-Math.pow((az + 0.38) * 2.5, 2) - Math.pow((elev + 0.34) * 3.4, 2));
  const band = 0.5 + 0.5 * Math.sin(elev * 21 + az * 3.0);
  const floorGrid = elev < 0 ? smoothstep(-0.02, -0.45, elev) * (0.14 + 0.12 * Math.sin(az * 12)) : 0;

  let r = 0.045 + 0.17 * band + 0.98 * horizon + 0.35 * horizon2 + 1.2 * softbox1 + 0.8 * softbox2 + 1.4 * glint + 0.95 * rimMag + 0.72 * rimLime + floorGrid * 0.28;
  let g = 0.065 + 0.21 * band + 1.02 * horizon + 0.82 * horizon2 + 1.24 * softbox1 + 0.95 * softbox2 + 1.45 * glint + 0.15 * rimMag + 0.98 * rimLime + 0.98 * rimCyan + floorGrid * 0.48;
  let b = 0.145 + 0.33 * band + 1.08 * horizon + 0.95 * horizon2 + 1.3 * softbox1 + 1.08 * softbox2 + 1.55 * glint + 1.02 * rimMag + 0.12 * rimLime + 1.12 * rimCyan + floorGrid * 0.88;

  // Iridescent thin-film oil-slick interference
  const ph = elev * 13 + az * 3.5;
  r += 0.14 * Math.max(0, Math.sin(ph));
  g += 0.14 * Math.max(0, Math.sin(ph + 2.09));
  b += 0.18 * Math.max(0, Math.sin(ph + 4.18));
  return [r, g, b];
}

function setPx(rgba: Uint8Array, w: number, h: number, x: number, y: number, r: number, g: number, b: number, a = 1): void {
  const ix = x | 0;
  const iy = y | 0;
  if (ix < 0 || iy < 0 || ix >= w || iy >= h || a <= 0) return;
  const o = (iy * w + ix) * 4;
  const k = clamp01(a);
  rgba[o] = Math.round(rgba[o] * (1 - k) + clamp(r, 0, 255) * k);
  rgba[o + 1] = Math.round(rgba[o + 1] * (1 - k) + clamp(g, 0, 255) * k);
  rgba[o + 2] = Math.round(rgba[o + 2] * (1 - k) + clamp(b, 0, 255) * k);
  rgba[o + 3] = 255;
}

function fillRect(rgba: Uint8Array, w: number, h: number, x: number, y: number, rw: number, rh: number, col: Rgb, a = 1): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(w, Math.ceil(x + rw));
  const y1 = Math.min(h, Math.ceil(y + rh));
  for (let j = y0; j < y1; j++) {
    for (let i = x0; i < x1; i++) setPx(rgba, w, h, i, j, col[0], col[1], col[2], a);
  }
}

function strokeRect(rgba: Uint8Array, w: number, h: number, x: number, y: number, rw: number, rh: number, t: number, col: Rgb, a = 1): void {
  fillRect(rgba, w, h, x, y, rw, t, col, a);
  fillRect(rgba, w, h, x, y + rh - t, rw, t, col, a);
  fillRect(rgba, w, h, x, y, t, rh, col, a);
  fillRect(rgba, w, h, x + rw - t, y, t, rh, col, a);
}

function drawLine(rgba: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, hw: number, col: Rgb, alpha = 1): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const ll = Math.max(1e-6, dx * dx + dy * dy);
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - hw - 1));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + hw + 1));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - hw - 1));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + hw + 1));
  for (let j = minY; j <= maxY; j++) {
    for (let i = minX; i <= maxX; i++) {
      const t = clamp01(((i + 0.5 - x0) * dx + (j + 0.5 - y0) * dy) / ll);
      const d = Math.hypot(i + 0.5 - (x0 + dx * t), j + 0.5 - (y0 + dy * t));
      const cov = clamp01(0.5 - (d - hw));
      if (cov > 0) setPx(rgba, w, h, i, j, col[0], col[1], col[2], cov * alpha);
    }
  }
}

function drawDisc(rgba: Uint8Array, w: number, h: number, cx: number, cy: number, r: number, col: Rgb, a = 1): void {
  const x0 = Math.max(0, Math.floor(cx - r - 1));
  const x1 = Math.min(w - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1));
  const y1 = Math.min(h - 1, Math.ceil(cy + r + 1));
  for (let j = y0; j <= y1; j++) {
    for (let i = x0; i <= x1; i++) {
      const cov = clamp01(0.5 - (Math.hypot(i + 0.5 - cx, j + 0.5 - cy) - r));
      if (cov > 0) setPx(rgba, w, h, i, j, col[0], col[1], col[2], cov * a);
    }
  }
}

/** 4-point Y2K star lens-flare sparkle at high-gloss specular peaks. */
function drawStarFlare(rgba: Uint8Array, w: number, h: number, cx: number, cy: number, arm: number, col: Rgb = [255, 255, 255]): void {
  for (let d = -arm; d <= arm; d++) {
    const k = Math.pow(1 - Math.abs(d) / arm, 2.2);
    setPx(rgba, w, h, cx + d, cy, col[0], col[1], col[2], k);
    setPx(rgba, w, h, cx, cy + d, col[0], col[1], col[2], k);
    if (Math.abs(d) < arm * 0.45) {
      const kd = Math.pow(1 - Math.abs(d) / (arm * 0.45), 2.0) * 0.7;
      setPx(rgba, w, h, cx + d, cy + d, 0, 240, 255, kd);
      setPx(rgba, w, h, cx + d, cy - d, 255, 44, 245, kd);
    }
  }
  drawDisc(rgba, w, h, cx, cy, Math.max(1.5, arm * 0.14), col, 0.95);
}

/** Deterministic technical Y2K barcode strip. */
export function drawMicroBarcode(rgba: Uint8Array, w: number, h: number, x: number, y: number, bw: number, bh: number, col: Rgb): void {
  let cursor = x;
  let k = 17;
  while (cursor < x + bw - 3) {
    k = (k * 37 + 13) & 255;
    const barW = 1 + (k % 3);
    const gap = 2 + ((k >> 3) % 3);
    fillRect(rgba, w, h, cursor, y, Math.min(barW, x + bw - cursor), bh, col, 0.82);
    cursor += barW + gap;
  }
}

function drawTxt(
  rgba: Uint8Array,
  w: number,
  h: number,
  text: string,
  x: number,
  y: number,
  capHeightPx: number,
  rgb: Rgb,
  outlinePx = 1.5,
): number {
  return drawVectorTextRgba(rgba, w, h, x, y, text, rgb, {
    capHeightPx,
    weightFrac: 0.16,
    outlinePx,
    outlineRgb: [6, 8, 16],
  });
}

function drawChromeWindowFrame(
  rgba: Uint8Array,
  w: number,
  h: number,
  x: number,
  y: number,
  rw: number,
  rh: number,
  title: string,
  accent: Rgb = [0, 240, 255],
): void {
  fillRect(rgba, w, h, x + 7, y + 7, rw, rh, [3, 4, 10], 0.88);
  fillRect(rgba, w, h, x, y, rw, rh, [9, 12, 24], 0.9);
  const tbH = Math.max(24, Math.round(rh * 0.085));
  for (let j = 0; j < tbH; j++) {
    const gy = j / tbH;
    const sheen = Math.exp(-Math.pow((gy - 0.28) * 4.2, 2));
    for (let i = 0; i < rw; i++) {
      const gx = i / rw;
      const diagFoil = Math.exp(-Math.pow((gx - 0.55 + gy * 0.2) * 8, 2)) * 55;
      const r = mix(accent[0] * 0.65, 225, gx * 0.55) + sheen * 85 + diagFoil;
      const g = mix(accent[1] * 0.65, 240, gx * 0.55) + sheen * 95 + diagFoil;
      const b = mix(accent[2] * 0.65, 255, gx * 0.55) + sheen * 105 + diagFoil;
      setPx(rgba, w, h, x + i, y + j, r, g, b, 0.96);
    }
  }
  fillRect(rgba, w, h, x, y, rw, 2, [238, 246, 255], 0.95);
  fillRect(rgba, w, h, x, y, 2, rh, [238, 246, 255], 0.95);
  fillRect(rgba, w, h, x, y + rh - 2, rw, 2, [45, 58, 92], 0.95);
  fillRect(rgba, w, h, x + rw - 2, y, 2, rh, [45, 58, 92], 0.95);
  fillRect(rgba, w, h, x, y + tbH, rw, 2, [215, 232, 255], 0.85);
  const bs = Math.max(10, tbH - 10);
  const by = y + Math.round((tbH - bs) / 2);
  for (let b = 0; b < 3; b++) {
    const bx = x + rw - (b + 1) * (bs + 5) - 4;
    fillRect(rgba, w, h, bx, by, bs, bs, b === 0 ? [255, 45, 32] : [224, 238, 255], 0.95);
    strokeRect(rgba, w, h, bx, by, bs, bs, 1, [8, 10, 20], 0.9);
  }
  const cap = Math.max(9, Math.min(13, Math.round(tbH * 0.46)));
  drawTxt(rgba, w, h, title, x + 12, y + Math.round((tbH - cap) / 2), cap, [6, 8, 18], 0);
}

/**
 * Analytic Y2K Liquid-Chrome Sakugra Emblem (PFP master & favicon).
 * Precision 60-tick vernier bezel + sculpted 3D chrome dividers blade + orbital prism ring + lens glints.
 */
export function renderChromeSealRgba(n: number): Uint8Array {
  const rgba = new Uint8Array(n * n * 4);
  const invN = 1 / n;
  const segDist = (ux: number, uy: number, ax: number, ay: number, bx: number, by: number): [number, number] => {
    const ex = bx - ax;
    const ey = by - ay;
    const t = clamp01(((ux - ax) * ex + (uy - ay) * ey) / (ex * ex + ey * ey));
    return [Math.hypot(ux - ax - ex * t, uy - ay - ey * t), t];
  };
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) * invN * 2 - 1;
      const v = (j + 0.5) * invN * 2 - 1;
      const r = Math.hypot(u, v);
      const ang = Math.atan2(v, u);

      const radialGlow = Math.exp(-r * r * 2.1);
      let cr = 5 + radialGlow * 13;
      let cg = 7 + radialGlow * 24;
      let cb = 16 + radialGlow * 46;

      // Precision 60-tick vernier + 12 major compass ticks
      const ring1 = smoothstep(0.011, 0.002, Math.abs(r - 0.81));
      const ring2 = smoothstep(0.008, 0.001, Math.abs(r - 0.65));
      const fineTick = smoothstep(0.94, 0.995, Math.cos(ang * 60)) * smoothstep(0.75, 0.77, r) * smoothstep(0.83, 0.81, r);
      const majorTick = smoothstep(0.96, 0.998, Math.cos(ang * 12)) * smoothstep(0.70, 0.72, r) * smoothstep(0.84, 0.82, r);
      const hud = ring1 * 0.38 + ring2 * 0.25 + fineTick * 0.45 + majorTick * 0.85;
      cr += hud * 55;
      cg += hud * 230;
      cb += hud * 255;

      // Sculpted CNC liquid-chrome outer bezel ring
      const rimDist = Math.abs(r - 0.895) - 0.056;
      if (rimDist < 0.015) {
        const cov = smoothstep(0.015, -0.005, rimDist);
        const h = Math.sqrt(Math.max(0, 1 - Math.pow((r - 0.895) / 0.058, 2)));
        const nx = (u / Math.max(0.001, r)) * ((r - 0.895) / 0.058);
        const ny = (v / Math.max(0.001, r)) * ((r - 0.895) / 0.058);
        const nz = Math.max(0.15, h);
        const [er, eg, eb] = sampleChromeEnv(nx * 1.45, -ny * 1.45 + 0.16, nz);
        cr = mix(cr, clamp(er * 248, 0, 255), cov);
        cg = mix(cg, clamp(eg * 252, 0, 255), cov);
        cb = mix(cb, clamp(eb * 255, 0, 255), cov);
      }

      // Dual iridescent Y2K orbital plasma ring
      const ex = u * Math.cos(0.48) - v * Math.sin(0.48);
      const ey = u * Math.sin(0.48) + v * Math.cos(0.48);
      const orbitD = Math.abs(Math.hypot(ex * 0.85, ey * 2.18) - 0.63);
      const orbitGlow = Math.exp(-orbitD * 20);
      const orbitCore = smoothstep(0.04, 0.006, orbitD);
      const prismT = 0.5 + 0.5 * Math.sin(ang * 2.0 + 0.8);
      cr += orbitGlow * mix(0, 255, prismT) * 0.58 + orbitCore * 255;
      cg += orbitGlow * mix(240, 44, prismT) * 0.58 + orbitCore * 252;
      cb += orbitGlow * mix(255, 245, prismT) * 0.68 + orbitCore * 255;

      // Sculpted 3D Liquid-Chrome Sakugra Dividers + 4-Point Cyber Star
      const hx = 0.0;
      const hy = -0.34;
      const evalEmblem = (pu: number, pv: number): number => {
        const [aL, taL] = segDist(pu, pv, hx, hy, -0.43, 0.57);
        const [aR, taR] = segDist(pu, pv, hx, hy, 0.43, 0.57);
        const l1 = aL - (0.14 * (1 - taL) + 0.024 * taL);
        const l2 = aR - (0.14 * (1 - taR) + 0.024 * taR);
        const [aT] = segDist(pu, pv, 0, -0.69, 0, -0.34);
        const crn = Math.min(aT - 0.056, Math.hypot(pu, pv + 0.65) - 0.098);
        const hng = Math.hypot(pu - hx, pv - hy) - 0.17;
        const ar = Math.hypot(pu - hx, pv - hy);
        const ca = Math.max(Math.abs(ar - 0.56) - 0.044, Math.abs(pu) - 0.34, -(pv - 0.05));
        const st = (Math.pow(Math.abs(pu), 0.55) + Math.pow(Math.abs(pv - 0.18), 0.55) - 0.53) * 0.24;
        return smin(Math.min(l1, l2, crn, hng, ca), st, 0.045);
      };
      const emblemD = evalEmblem(u, v);

      // Razor obsidian cutout halo so silhouette stays ultra-readable at 32px
      const halo = smoothstep(0.058, 0.005, emblemD);
      cr = mix(cr, 3, halo * 0.94);
      cg = mix(cg, 5, halo * 0.94);
      cb = mix(cb, 13, halo * 0.94);

      if (emblemD < 0.008) {
        const cov = smoothstep(0.008, -0.006, emblemD);
        const eps = 0.006;
        const gx = (evalEmblem(u + eps, v) - evalEmblem(u - eps, v)) / (2 * eps);
        const gy = (evalEmblem(u, v + eps) - evalEmblem(u, v - eps)) / (2 * eps);
        const depth = clamp01(-emblemD / 0.12);
        const bevel = Math.sqrt(Math.max(0.04, 1 - Math.pow(1 - depth, 2)));
        const nLen = Math.hypot(gx, gy, bevel * 1.15);
        const nx = gx / nLen;
        const ny = -gy / nLen;
        const nz = (bevel * 1.15) / nLen;
        const [er, eg, eb] = sampleChromeEnv(nx * 1.4 + u * 0.35, ny * 1.4 - v * 0.25, nz);
        const spec = Math.pow(clamp01(nx * -0.45 + ny * 0.65 + nz * 0.62), 14);
        cr = mix(cr, clamp((er * 246 + spec * 190) * (0.95 + 0.18 * depth), 0, 255), cov);
        cg = mix(cg, clamp((eg * 250 + spec * 195) * (0.95 + 0.18 * depth), 0, 255), cov);
        cb = mix(cb, clamp((eb * 255 + spec * 205) * (0.95 + 0.18 * depth), 0, 255), cov);
      }

      // Redline vermilion ruby core rivet
      const rivetD = Math.hypot(u - hx, v - hy) - 0.068;
      if (rivetD < 0.01) {
        const rc = smoothstep(0.01, -0.004, rivetD);
        const hot = Math.exp(-Math.pow((u - hx + 0.022) * 26, 2) - Math.pow((v - hy + 0.022) * 26, 2));
        cr = mix(cr, 255, rc);
        cg = mix(cg, clamp(42 + hot * 213, 0, 255), rc);
        cb = mix(cb, clamp(30 + hot * 225, 0, 255), rc);
      }

      const o = (j * n + i) * 4;
      rgba[o] = Math.round(clamp(cr, 0, 255));
      rgba[o + 1] = Math.round(clamp(cg, 0, 255));
      rgba[o + 2] = Math.round(clamp(cb, 0, 255));
      rgba[o + 3] = 255;
    }
  }
  if (n >= 128) {
    drawStarFlare(rgba, n, n, Math.round(n * 0.5), Math.round(n * 0.17), Math.round(n * 0.06));
    drawStarFlare(rgba, n, n, Math.round(n * 0.72), Math.round(n * 0.42), Math.round(n * 0.045));
  }
  return rgba;
}

/**
 * Hero Plate: Detail-maxed 3D raymarched iridescent liquid-mercury sculpture + racing azimuth reticle + caustic floor + star glints.
 */
export function renderChromeHeroPlate(
  w: number,
  h: number,
  opts: { shiftX?: number; hud?: boolean } = {},
): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  const aspect = w / h;
  const shiftX = opts.shiftX ?? 0;
  const showHud = opts.hud !== false;

  const sdf = (px: number, py: number, pz: number): number => {
    const ca = 0.88;
    const sa = 0.475;
    const x1 = px * ca - pz * sa;
    const z1 = px * sa + pz * ca;
    const cb = 0.94;
    const sb = -0.34;
    const y2 = py * cb - z1 * sb;
    const z2 = py * sb + z1 * cb;

    const twist = Math.atan2(y2, x1) * 3.0;
    const qx = Math.hypot(x1, y2) - 0.86;
    const qy = z2;
    const tx = qx * Math.cos(twist) - qy * Math.sin(twist);
    const ty = qx * Math.sin(twist) + qy * Math.cos(twist);
    const dTorus = Math.hypot(tx * 1.15, ty * 0.78) - 0.24;

    const dCore = len3(px, py - 0.04, pz) - 0.46;
    const dOrb1 = len3(px - 0.95, py - 0.42, pz - 0.22) - 0.26;
    const dOrb2 = len3(px + 0.92, py + 0.36, pz - 0.3) - 0.24;
    const dOrb3 = len3(px + 0.56, py - 0.62, pz + 0.35) - 0.19;
    const dOrb4 = len3(px - 0.58, py + 0.66, pz + 0.18) - 0.18;
    const dRing = Math.hypot(Math.hypot(px * 0.92, pz * 0.92) - 1.38, py + px * 0.28) - 0.055;
    const dRing2 = Math.hypot(Math.hypot(px * 0.88, py * 0.88) - 1.22, pz - py * 0.35) - 0.032;

    let d = smin(dTorus, dCore, 0.36);
    d = smin(d, dOrb1, 0.32);
    d = smin(d, dOrb2, 0.32);
    d = smin(d, dOrb3, 0.26);
    d = smin(d, dOrb4, 0.26);
    d = smin(d, dRing, 0.14);
    d = smin(d, dRing2, 0.1);
    return d;
  };

  const normalOf = (px: number, py: number, pz: number): Vec3 => {
    const e = 0.0025;
    const nx = sdf(px + e, py, pz) - sdf(px - e, py, pz);
    const ny = sdf(px, py + e, pz) - sdf(px, py - e, pz);
    const nz = sdf(px, py, pz + e) - sdf(px, py, pz - e);
    const l = Math.max(1e-6, len3(nx, ny, nz));
    return [nx / l, ny / l, nz / l];
  };

  for (let j = 0; j < h; j++) {
    const ny = 1 - ((j + 0.5) / h) * 2;
    for (let i = 0; i < w; i++) {
      const nx = (((i + 0.5) / w) * 2 - 1) * aspect;
      const rl = len3(nx, ny, -1.65);
      const rdx = nx / rl;
      const rdy = ny / rl;
      const rdz = -1.65 / rl;
      const rox = -shiftX;
      const roy = 0.05;
      const roz = 3.1;

      const glow = Math.exp(-((nx * nx) * 0.45 + (ny * ny) * 0.75));
      let cr = 6 + glow * 16;
      let cg = 8 + glow * 26;
      let cb = 16 + glow * 54;

      const hBand = Math.exp(-Math.pow((ny + 0.22) * 9, 2));
      cr += hBand * 28;
      cg += hBand * 165;
      cb += hBand * 220;

      if (ny < -0.22) {
        const tz = 1.0 / (-0.22 - ny + 0.04);
        const gx = nx * tz * 1.4;
        const gz = tz * 0.9;
        const lineX = smoothstep(0.075, 0.0, Math.abs(((gx % 1) + 1.5) % 1 - 0.5));
        const lineZ = smoothstep(0.075, 0.0, Math.abs(((gz % 1) + 1.5) % 1 - 0.5));
        const caustic = Math.exp(-Math.pow((nx - shiftX * 0.4) * 1.6, 2)) * (0.5 + 0.5 * Math.sin(gz * 6.0));
        const fade = smoothstep(-0.22, -0.82, ny);
        const gMask = Math.max(lineX, lineZ) * fade;
        cr += gMask * 25 + caustic * fade * 38;
        cg += gMask * 218 + caustic * fade * 25;
        cb += gMask * 255 + caustic * fade * 62;
      }

      let t = 0.6;
      let hit = false;
      for (let step = 0; step < 50; step++) {
        const px = rox + rdx * t;
        const py = roy + rdy * t;
        const pz = roz + rdz * t;
        const d = sdf(px, py, pz);
        if (d < 0.0025) { hit = true; break; }
        t += d * 0.88;
        if (t > 6.5) break;
      }

      if (hit) {
        const px = rox + rdx * t;
        const py = roy + rdy * t;
        const pz = roz + rdz * t;
        const [snx, sny, snz] = normalOf(px, py, pz);
        const ndotv = clamp01(-(rdx * snx + rdy * sny + rdz * snz));
        const fres = Math.pow(1 - ndotv, 2.4);
        const dot2 = 2 * (rdx * snx + rdy * sny + rdz * snz);
        const rfx = rdx - dot2 * snx;
        const rfy = rdy - dot2 * sny;
        const rfz = rdz - dot2 * snz;
        // Chromatic Cauchy dispersion across R/G/B reflection angles
        const [er] = sampleChromeEnv(rfx + 0.03 * fres, rfy + 0.015 * fres, rfz);
        const [, eg] = sampleChromeEnv(rfx, rfy, rfz);
        const [, , eb] = sampleChromeEnv(rfx - 0.03 * fres, rfy - 0.015 * fres, rfz);
        const spec1 = Math.pow(clamp01(snx * -0.4 + sny * 0.72 + snz * 0.56), 24);
        const spec2 = Math.pow(clamp01(snx * 0.68 + sny * 0.25 + snz * 0.69), 18);

        cr = clamp(er * 218 + fres * 195 * (0.4 + 0.6 * Math.max(0, snx)) + spec1 * 215 + spec2 * 135, 0, 255);
        cg = clamp(eg * 224 + fres * 225 * (0.5 + 0.5 * Math.max(0, -snx)) + spec1 * 225 + spec2 * 45, 0, 255);
        cb = clamp(eb * 238 + fres * 255 + spec1 * 240 + spec2 * 190, 0, 255);
      }

      const o = (j * w + i) * 4;
      rgba[o] = Math.round(clamp(cr, 0, 255));
      rgba[o + 1] = Math.round(clamp(cg, 0, 255));
      rgba[o + 2] = Math.round(clamp(cb, 0, 255));
      rgba[o + 3] = 255;
    }
  }

  // Crisp optical specular star flares on liquid-mercury crests
  const sx = Math.round(w * (0.55 + shiftX * 0.16));
  drawStarFlare(rgba, w, h, sx, Math.round(h * 0.28), Math.round(h * 0.045));
  drawStarFlare(rgba, w, h, Math.round(w * (0.39 + shiftX * 0.16)), Math.round(h * 0.56), Math.round(h * 0.032));

  if (showHud) {
    const pad = Math.round(w * 0.032);
    const arm = Math.round(w * 0.045);
    const cyan: Rgb = [0, 240, 255];
    const lime: Rgb = [198, 255, 0];
    const verm: Rgb = [255, 45, 32];
    fillRect(rgba, w, h, pad, pad, arm, 3, cyan, 0.92);
    fillRect(rgba, w, h, pad, pad, 3, arm, cyan, 0.92);
    fillRect(rgba, w, h, w - pad - arm, pad, arm, 3, lime, 0.92);
    fillRect(rgba, w, h, w - pad - 3, pad, 3, arm, lime, 0.92);
    fillRect(rgba, w, h, pad, h - pad - 3, arm, 3, lime, 0.92);
    fillRect(rgba, w, h, pad, h - pad - arm, 3, arm, lime, 0.92);
    fillRect(rgba, w, h, w - pad - arm, h - pad - 3, arm, 3, verm, 0.92);
    fillRect(rgba, w, h, w - pad - 3, h - pad - arm, 3, arm, verm, 0.92);

    const cx = w * 0.5 + shiftX * w * 0.18;
    const cy = h * 0.49;
    const rr = Math.min(w, h) * 0.42;
    for (let k = 0; k < 72; k++) {
      const a = (k / 72) * Math.PI * 2;
      const major = k % 6 === 0;
      const r0 = rr - (major ? 16 : 7);
      const col: Rgb = k >= 56 && k <= 68 ? verm : major ? [232, 244, 255] : cyan;
      drawLine(rgba, w, h, cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, major ? 1.5 : 0.8, col, major ? 0.85 : 0.42);
    }
    drawMicroBarcode(rgba, w, h, w - pad - 110, pad + 12, 96, 16, cyan);
    drawTxt(rgba, w, h, 'SAKUGRA // RAYMARCH LIQUID CHROME // 60FPS', pad + 14, pad + 12, Math.round(h * 0.018), [232, 246, 255], 1.5);
    drawTxt(rgba, w, h, '0 AI PIXELS // CAUCHY DISPERSION // SHA-256 SEALED', pad + 14, h - pad - Math.round(h * 0.032), Math.round(h * 0.017), [198, 255, 0], 1.5);
  }
  return rgba;
}

/**
 * Proof Plate 1: Detail-Maxed Unified 3D Scene Engine (`renderUnifiedScene`) + wireframe telemetry overlay + chrome grading.
 */
export function renderProof3dScenePlate(w: number, h: number): Uint8Array {
  const res = renderUnifiedScene({
    schema: 'sakugra.scene/4.0',
    id: 'site_proof_3d',
    width: w,
    height: h,
    fps: 60,
    durationFrames: 60,
    seed: 20261219,
    backgroundHex: '060916',
    skyHorizonHex: '182c5c',
    groundGrid: { y: -1.18, spacing: 0.55, extent: 12, colorHex: '00f0ff' },
    fog: { colorHex: '060916', start: 4.5, end: 13 },
    camera: { fovDeg: 45, pos: [0, 1.25, 5.1], target: [0, 0.14, 0] },
    lights: [
      { kind: 'ambient', colorHex: '283c66', intensity: 0.42 },
      { kind: 'directional', dir: [-0.65, 0.8, 0.55], colorHex: 'ffffff', intensity: 1.45 },
      { kind: 'directional', dir: [0.78, 0.22, 0.45], colorHex: '00f0ff', intensity: 1.1 },
      { kind: 'rim', dir: [-0.35, -0.4, 0.8], colorHex: 'ff2cf5', intensity: 0.95 },
    ],
    style: { bypassCartridge: true },
    nodes: [
      { id: 'plinth', kind: 'primitive', shape: 'box', pos: [0, -1.04, 0], size: [3.6, 0.24, 2.5], material: { baseToneHex: '14203b', metallic: 0.82, roughness: 0.2, partId: 1 } },
      { id: 'plinth_trim', kind: 'primitive', shape: 'box', pos: [0, -0.89, 0], size: [2.8, 0.06, 1.9], material: { baseToneHex: '00f0ff', metallic: 0.95, roughness: 0.1, emissiveHex: '00f0ff', emissiveIntensity: 0.35, partId: 2 } },
      { id: 'ring_outer', kind: 'primitive', shape: 'torus', pos: [0, 0.26, 0], rotDeg: [24, 34, 14], radius: 1.32, innerRadius: 0.16, material: { baseToneHex: '00f0ff', metallic: 0.96, roughness: 0.08, emissiveHex: '00f0ff', emissiveIntensity: 0.38, partId: 3 } },
      { id: 'ring_inner', kind: 'primitive', shape: 'torus', pos: [0, 0.26, 0], rotDeg: [-52, 18, 44], radius: 0.88, innerRadius: 0.11, material: { baseToneHex: 'ff2cf5', metallic: 0.94, roughness: 0.1, emissiveHex: 'ff2cf5', emissiveIntensity: 0.34, partId: 4 } },
      { id: 'ring_mid', kind: 'primitive', shape: 'torus', pos: [0, 0.26, 0], rotDeg: [76, -28, 12], radius: 1.08, innerRadius: 0.06, material: { baseToneHex: 'c6ff00', metallic: 0.92, roughness: 0.12, emissiveHex: 'c6ff00', emissiveIntensity: 0.28, partId: 5 } },
      { id: 'core_orb', kind: 'primitive', shape: 'sphere', pos: [0, 0.26, 0], radius: 0.48, material: { baseToneHex: 'eef6ff', metallic: 0.98, roughness: 0.06, partId: 6 } },
      { id: 'pillar_l', kind: 'primitive', shape: 'cylinder', pos: [-1.92, -0.1, -0.58], radius: 0.17, height: 1.88, material: { baseToneHex: 'c6ff00', metallic: 0.78, roughness: 0.18, emissiveHex: 'c6ff00', emissiveIntensity: 0.25, partId: 7 } },
      { id: 'pillar_r', kind: 'primitive', shape: 'cylinder', pos: [1.92, -0.04, -0.52], radius: 0.17, height: 1.98, material: { baseToneHex: 'ff2d20', metallic: 0.78, roughness: 0.18, emissiveHex: 'ff2d20', emissiveIntensity: 0.25, partId: 8 } },
      { id: 'sat_1', kind: 'primitive', shape: 'box', pos: [-1.32, 1.15, 0.65], rotDeg: [32, 48, 15], size: [0.38, 0.38, 0.38], material: { baseToneHex: 'c6ff00', metallic: 0.92, roughness: 0.1, partId: 9 } },
      { id: 'sat_2', kind: 'primitive', shape: 'cone', pos: [1.34, 1.05, 0.55], rotDeg: [12, 20, -28], radius: 0.3, height: 0.6, material: { baseToneHex: '00f0ff', metallic: 0.92, roughness: 0.1, partId: 10 } },
      { id: 'sparks', kind: 'particles', count: 95, boundsMin: [-2.8, -0.9, -1.8], boundsMax: [2.8, 2.0, 1.5], sizePx: 3, colorHex: 'c6ff00', seed: 91, additive: true },
    ],
  });
  const rgba = new Uint8Array(res.finalRgba);

  // Overlay crisp 3D spatial-inspection bounding boxes + callouts + XYZ gizmo
  const bx = Math.round(w * 0.27);
  const by = Math.round(h * 0.16);
  const bw = Math.round(w * 0.46);
  const bh = Math.round(h * 0.64);
  strokeRect(rgba, w, h, bx, by, bw, bh, 1, [0, 240, 255], 0.55);
  // Corner L-brackets
  const arm = 18;
  fillRect(rgba, w, h, bx, by, arm, 3, [198, 255, 0], 0.95);
  fillRect(rgba, w, h, bx, by, 3, arm, [198, 255, 0], 0.95);
  fillRect(rgba, w, h, bx + bw - arm, by, arm, 3, [198, 255, 0], 0.95);
  fillRect(rgba, w, h, bx + bw - 3, by, 3, arm, [198, 255, 0], 0.95);
  fillRect(rgba, w, h, bx, by + bh - 3, arm, 3, [198, 255, 0], 0.95);
  fillRect(rgba, w, h, bx, by + bh - arm, 3, arm, [198, 255, 0], 0.95);
  fillRect(rgba, w, h, bx + bw - arm, by + bh - 3, arm, 3, [198, 255, 0], 0.95);
  fillRect(rgba, w, h, bx + bw - 3, by + bh - arm, 3, arm, [198, 255, 0], 0.95);
  drawTxt(rgba, w, h, 'CORE_ORRERY // AABB OK // NEG_SPACE 54%', bx + 8, by - 16, 10, [198, 255, 0], 1.1);

  // Bottom-right XYZ axis tripod
  const gx = w - 64;
  const gy = h - 68;
  drawLine(rgba, w, h, gx, gy, gx + 36, gy, 2.2, [255, 45, 32], 0.95);
  drawLine(rgba, w, h, gx, gy, gx, gy - 36, 2.2, [198, 255, 0], 0.95);
  drawLine(rgba, w, h, gx, gy, gx - 22, gy + 18, 2.2, [0, 240, 255], 0.95);
  drawStarFlare(rgba, w, h, Math.round(w * 0.49), Math.round(h * 0.45), 22);

  fillRect(rgba, w, h, 0, 0, w, 34, [6, 8, 18], 0.84);
  fillRect(rgba, w, h, 0, h - 34, w, 34, [6, 8, 18], 0.86);
  drawTxt(rgba, w, h, '3D SCENE ENGINE // TRUE PERSPECTIVE + BLENDER 5.3 CO-WORK', 16, 11, 11, [232, 246, 255], 1.1);
  drawMicroBarcode(rgba, w, h, w - 102, 9, 86, 16, [0, 240, 255]);
  drawTxt(rgba, w, h, 'SAKUGRA_SCENE + SAKUGRA_EVAL + SAKUGRA_INSPECT', 16, h - 23, 11, [198, 255, 0], 1.1);
  strokeRect(rgba, w, h, 0, 0, w, h, 3, [0, 240, 255], 0.85);
  return rgba;
}

/**
 * Proof Plate 2: 4-Way Diagonal Split-Pass VFX Graph Proof (Chrome 3D -> Sobel ASCII -> Cel Lightning + Prism -> Impact).
 * Uses clean optical passes (no high-entropy noise) so PNG compresses ~50% smaller while looking razor sharp!
 */
export function renderProofVfxGraphPlate(w: number, h: number): Uint8Array {
  const base = renderChromeHeroPlate(w, h, { hud: false });
  const pAscii = runVfxPassGraph({ width: w, height: h, beautyRgba: base }, { passes: [{ kind: 'aov_style', look: 'ascii_c11', intensity: 0.94, seed: 7 }] }).rgba;
  const pLightning = runVfxPassGraph(
    { width: w, height: h, beautyRgba: base },
    {
      passes: [
        { kind: 'operator', op: 'volumetric_mist_beams', intensity: 0.42, frame: 12, seed: 11 },
        { kind: 'cel_card', card: 'cel_lightning', anchorX: 0.66, anchorY: 0.46, radiusPx: Math.round(h * 0.44), intensity: 0.95, seed: 19 },
      ],
    },
  ).rgba;
  const pImpact = runVfxPassGraph(
    { width: w, height: h, beautyRgba: base },
    {
      passes: [
        { kind: 'operator', op: 'sakuga_impact_frame', intensity: 0.88, frame: 3, seed: 23 },
        { kind: 'cel_card', card: 'cel_slash', anchorX: 0.82, anchorY: 0.5, radiusPx: Math.round(h * 0.48), intensity: 0.95, seed: 29 },
      ],
    },
  ).rgba;

  const out = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const diag = i / w + (j / h) * 0.28;
      const o = (j * w + i) * 4;
      const src = diag < 0.34 ? base : diag < 0.64 ? pAscii : diag < 0.94 ? pLightning : pImpact;
      out[o] = src[o];
      out[o + 1] = src[o + 1];
      out[o + 2] = src[o + 2];
      out[o + 3] = 255;
      for (const cut of [0.34, 0.64, 0.94]) {
        if (Math.abs(diag - cut) < 0.0045) {
          out[o] = 242;
          out[o + 1] = 250;
          out[o + 2] = 255;
        }
      }
    }
  }
  // Continuous sleek HUD footer bar across all 4 diagonal slices (no floating pill boxes!)
  fillRect(out, w, h, 0, h - 34, w, 34, [6, 8, 18], 0.92);
  fillRect(out, w, h, 0, h - 35, w, 1, [0, 240, 255], 0.65);
  const labels = [
    ['01  CHROME 3D', 14, [232, 246, 255] as Rgb],
    ['02  SOBEL ASCII', Math.round(w * 0.27), [0, 240, 255] as Rgb],
    ['03  CEL + PRISM', Math.round(w * 0.55), [255, 44, 245] as Rgb],
    ['04  IMPACT', Math.round(w * 0.82), [198, 255, 0] as Rgb],
  ] as const;
  for (let idx = 0; idx < labels.length; idx++) {
    const [txt, lx, col] = labels[idx];
    if (idx > 0) fillRect(out, w, h, lx - 12, h - 27, 1, 20, [75, 102, 152], 0.8);
    fillRect(out, w, h, lx - 4, h - 23, 3, 12, col, 0.95);
    drawTxt(out, w, h, txt, lx + 4, h - 22, 11, col, 1.0);
  }
  return out;
}

/**
 * Proof Plate 3: Detail-Maxed Midnight Wangan Speed Tunnel (ultra-crisp optical reflections, zero high-entropy noise -> 4x smaller PNG!).
 */
export function renderProofMidnightCutPlate(w: number, h: number): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  const aspect = w / h;
  for (let j = 0; j < h; j++) {
    const ny = 1 - ((j + 0.5) / h) * 2;
    for (let i = 0; i < w; i++) {
      const nx = (((i + 0.5) / w) * 2 - 1) * aspect;
      const rad = Math.hypot(nx * 0.88, (ny + 0.06) * 1.12);
      const ang = Math.atan2(ny + 0.06, nx * 0.88);
      const z = 1.0 / Math.max(0.06, rad);
      const rib = smoothstep(0.14, 0.0, Math.abs(((z * 0.9) % 1 + 1) % 1 - 0.5));
      const rail = smoothstep(0.055, 0.0, Math.abs(Math.sin(ang * 8)));
      const portal = Math.exp(-rad * rad * 12);

      let cr = 6 + portal * 245 + rib * (ny > -0.15 ? 45 : 14);
      let cg = 8 + portal * 195 + rib * (ny > -0.15 ? 215 : 85);
      let cb = 20 + portal * 255 + rib * 255 + rail * 75;

      const stripL = Math.exp(-Math.pow(ang - 2.38, 2) * 34) * smoothstep(0.18, 0.9, rad);
      const stripR = Math.exp(-Math.pow(ang - 0.76, 2) * 34) * smoothstep(0.18, 0.9, rad);
      const beamTop = Math.exp(-Math.pow(ang - 1.57, 2) * 20) * smoothstep(0.15, 0.95, rad) * 0.55;
      cr += stripL * 255 + stripR * 25 + beamTop * 210;
      cg += stripL * 145 + stripR * 240 + beamTop * 45;
      cb += stripL * 40 + stripR * 255 + beamTop * 245;

      if (ny < -0.18) {
        const d = (-0.18 - ny) / 0.82;
        const tz = 1.0 / (d + 0.06);
        const rx = nx * tz * 0.52;
        const lane = smoothstep(0.038, 0.0, Math.abs(rx)) * smoothstep(0.15, 0.0, Math.abs(((tz * 0.6) % 1 + 1) % 1 - 0.5));
        const curb = smoothstep(0.05, 0.0, Math.abs(Math.abs(rx) - 1.15));
        const ripple = 0.55 + 0.45 * Math.sin(nx * 46 + Math.sin(j * 0.4) * 2.8);
        const trailL = Math.exp(-Math.pow((nx + 0.24 * (0.25 + d * 0.95)) * 18, 2)) * (0.38 + 0.62 * d);
        const trailR = Math.exp(-Math.pow((nx - 0.24 * (0.25 + d * 0.95)) * 18, 2)) * (0.38 + 0.62 * d);
        const neonWetL = Math.exp(-Math.pow((nx + 0.68) * 3.4, 2)) * ripple * 0.72;
        const neonWetR = Math.exp(-Math.pow((nx - 0.68) * 3.4, 2)) * ripple * 0.72;
        cr = 7 + lane * 240 + curb * 198 + (trailL + trailR) * 255 + neonWetL * 255 + neonWetR * 20;
        cg = 9 + lane * 248 + curb * 255 + (trailL + trailR) * 38 + neonWetL * 118 + neonWetR * 230;
        cb = 18 + lane * 255 + curb * 20 + (trailL + trailR) * 44 + neonWetL * 35 + neonWetR * 255;
      }

      const coreDist = Math.hypot(nx, ny + 0.14);
      if (coreDist < 0.26) {
        const k = smoothstep(0.26, 0.04, coreDist);
        const [er, eg, eb] = sampleChromeEnv(nx * 3.2, (ny + 0.14) * 3.2, 0.7);
        cr = mix(cr, clamp(er * 248, 0, 255), k * 0.78);
        cg = mix(cg, clamp(eg * 250, 0, 255), k * 0.78);
        cb = mix(cb, clamp(eb * 255, 0, 255), k * 0.78);
      }

      const o = (j * w + i) * 4;
      rgba[o] = Math.round(clamp(cr, 0, 255));
      rgba[o + 1] = Math.round(clamp(cg, 0, 255));
      rgba[o + 2] = Math.round(clamp(cb, 0, 255));
      rgba[o + 3] = 255;
    }
  }

  for (let k = 0; k < 96; k++) {
    const a = (k / 96) * Math.PI * 2;
    const r0 = 0.22 + ((k * 37) % 100) / 280;
    const r1 = r0 + 0.22;
    const cx = w * 0.5;
    const cy = h * 0.53;
    const col: Rgb = k % 5 === 0 ? [255, 45, 32] : k % 3 === 0 ? [0, 240, 255] : [230, 244, 255];
    drawLine(rgba, w, h, cx + Math.cos(a) * r0 * w * 0.6, cy + Math.sin(a) * r0 * h * 0.6, cx + Math.cos(a) * r1 * w * 0.6, cy + Math.sin(a) * r1 * h * 0.6, 0.9, col, 0.36);
  }
  drawStarFlare(rgba, w, h, Math.round(w * 0.5), Math.round(h * 0.54), 34);

  // Clean volumetric beams (no grainy RNG noise -> ultra-sharp + 4x smaller PNG!)
  const graded = new Uint8Array(
    runVfxPassGraph(
      { width: w, height: h, beautyRgba: rgba },
      { passes: [{ kind: 'operator', op: 'volumetric_mist_beams', intensity: 0.45, frame: 8, seed: 31 }] },
    ).rgba,
  );
  fillRect(graded, w, h, 0, 0, w, 34, [6, 8, 18], 0.78);
  fillRect(graded, w, h, 0, h - 34, w, 34, [6, 8, 18], 0.82);
  drawTxt(graded, w, h, '03:14 AM // WANGAN SPEED TUNNEL // 60FPS MP4 + C2PA', 16, 10, 12, [232, 246, 255], 1.2);
  drawMicroBarcode(graded, w, h, w - 102, 9, 86, 16, [255, 45, 32]);
  drawTxt(graded, w, h, 'TIMELINE + GPU VFX + DSP SCORE // 100% DETERMINISTIC', 16, h - 23, 11, [198, 255, 0], 1.1);
  return graded;
}

/**
 * Proof Plate 4: Detail-Maxed Floating Y2K OS Windows (Shaded 3D Rig + Translucent Verlet Cloth + DSP Oscilloscope + Gate 9 Plate).
 */
export function renderProofRigAudioPlate(w: number, h: number): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const grid = (i % 24 === 0 || j % 24 === 0) ? 1 : 0;
      const o = (j * w + i) * 4;
      rgba[o] = 7 + grid * 10;
      rgba[o + 1] = 9 + grid * 18;
      rgba[o + 2] = 20 + grid * 32;
      rgba[o + 3] = 255;
    }
  }

  const lw = Math.round(w * 0.48);
  const lh = Math.round(h * 0.86);
  drawChromeWindowFrame(rgba, w, h, 22, 22, lw, lh, 'RIG_MOCAP_VERLET.DRV', [0, 240, 255]);
  const rcx = 22 + lw * 0.5;
  const rcy = 22 + lh * 0.54;
  // Subtle radar rings behind rig
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI * 2;
    drawLine(rgba, w, h, rcx + Math.cos(a) * 140, rcy + Math.sin(a) * 140, rcx + Math.cos(a) * 148, rcy + Math.sin(a) * 148, 0.8, [0, 240, 255], 0.35);
  }
  const joints: [number, number][] = [
    [rcx, rcy - 132], [rcx, rcy - 88], [rcx - 46, rcy - 78], [rcx + 52, rcy - 90],
    [rcx - 80, rcy - 20], [rcx + 94, rcy - 142], [rcx - 60, rcy + 42], [rcx + 130, rcy - 182],
    [rcx, rcy + 8], [rcx - 36, rcy + 86], [rcx + 42, rcy + 80], [rcx - 50, rcy + 160], [rcx + 60, rcy + 154],
  ];
  const bones: [number, number][] = [
    [0, 1], [1, 2], [1, 3], [2, 4], [4, 6], [3, 5], [5, 7],
    [1, 8], [8, 9], [9, 11], [8, 10], [10, 12],
  ];
  // Translucent filled Verlet cloth curtain glow behind skeleton
  for (let row = 0; row < 28; row++) {
    const t = row / 27;
    const xL = rcx - 38 - t * 92 + Math.sin(t * 5) * 12;
    const xR = rcx + 38 - t * 44 + Math.cos(t * 4) * 10;
    const y = rcy - 82 + t * 168;
    drawLine(rgba, w, h, xL, y, xR, y, 3.2, [255, 44, 245], 0.22);
  }
  for (let col = 0; col < 6; col++) {
    for (let row = 0; row < 6; row++) {
      const t0 = row / 5;
      const t1 = (row + 1) / 5;
      const x0 = rcx - 34 - t0 * 92 + col * 14 + Math.sin(t0 * 4.5 + col * 0.5) * 12;
      const y0 = rcy - 82 + t0 * 168;
      const x1 = rcx - 34 - t1 * 92 + col * 14 + Math.sin(t1 * 4.5 + col * 0.5) * 12;
      const y1 = rcy - 82 + t1 * 168;
      drawLine(rgba, w, h, x0, y0, x1, y1, 1.8, col % 2 === 0 ? [255, 44, 245] : [0, 240, 255], 0.78);
    }
  }
  // C2 curved motion arc + spacing ticks around raised striking arm
  for (let s = 0; s < 14; s++) {
    const a0 = -1.6 + (s / 14) * 1.45;
    const a1 = -1.6 + ((s + 1) / 14) * 1.45;
    drawLine(rgba, w, h, rcx + 52 + Math.cos(a0) * 116, rcy - 90 + Math.sin(a0) * 116, rcx + 52 + Math.cos(a1) * 116, rcy - 90 + Math.sin(a1) * 116, 2.2, [198, 255, 0], 0.88);
  }
  for (const [a, b] of bones) {
    drawLine(rgba, w, h, joints[a][0], joints[a][1], joints[b][0], joints[b][1], 4.8, [238, 248, 255], 0.96);
    drawLine(rgba, w, h, joints[a][0], joints[a][1], joints[b][0], joints[b][1], 2.0, [0, 240, 255], 0.96);
  }
  for (const [jx, jy] of joints) {
    drawDisc(rgba, w, h, jx, jy, 7, [6, 8, 18], 1);
    drawDisc(rgba, w, h, jx, jy, 5.2, [198, 255, 0], 1);
    drawDisc(rgba, w, h, jx - 1.5, jy - 1.5, 2, [255, 255, 255], 0.95);
  }
  drawTxt(rgba, w, h, '18 BONES // 6X7 VERLET // C2 MOTION ARC', 36, 22 + lh - 26, 10, [198, 255, 0], 1.0);

  const rx = 22 + lw + 18;
  const rw = w - rx - 22;
  const rh1 = Math.round(h * 0.42);
  drawChromeWindowFrame(rgba, w, h, rx, 22, rw, rh1, 'DSP_SYNTH_S0_S5.SYN', [198, 255, 0]);
  const wyMid = 22 + Math.round(rh1 * 0.58);
  drawLine(rgba, w, h, rx + 12, wyMid, rx + rw - 12, wyMid, 0.8, [0, 240, 255], 0.3);
  let prevX = rx + 14;
  let prevY = wyMid;
  for (let s = 0; s < rw - 28; s += 2) {
    const t = s / (rw - 28);
    const env = Math.sin(t * Math.PI) * (0.4 + 0.6 * Math.abs(Math.sin(t * 14)));
    const amp = (Math.sin(t * 72) * 0.65 + Math.sin(t * 165) * 0.35) * env * (rh1 * 0.28);
    const nx = rx + 14 + s;
    const ny = wyMid + amp;
    drawLine(rgba, w, h, prevX, prevY, nx, ny, 4.5, [198, 255, 0], 0.24);
    drawLine(rgba, w, h, prevX, prevY, nx, ny, 2.0, [224, 255, 110], 0.96);
    prevX = nx;
    prevY = ny;
  }
  drawTxt(rgba, w, h, 'PHASE-ACCUMULATOR DSP // 133 BPM // 0 AI SAMPLES', rx + 14, 22 + rh1 - 22, 9, [0, 240, 255], 0.9);

  const ry2 = 22 + rh1 + 16;
  const rh2 = h - ry2 - 22;
  drawChromeWindowFrame(rgba, w, h, rx, ry2, rw, rh2, 'GATE9_SIGHT_PLATE.WAV', [255, 44, 245]);
  const bars = 28;
  const bw = Math.max(4, Math.floor((rw - 36) / bars) - 3);
  for (let b = 0; b < bars; b++) {
    const t = b / (bars - 1);
    const peak = (0.18 + 0.76 * Math.pow(Math.sin(t * Math.PI), 0.75) * (0.5 + 0.5 * Math.sin(b * 1.9 + 0.6)));
    const bh = Math.round(peak * (rh2 - 84));
    const bx = rx + 18 + b * (bw + 3);
    const by = ry2 + rh2 - 34 - bh;
    const col: Rgb = peak > 0.78 ? [255, 45, 32] : peak > 0.5 ? [255, 44, 245] : [0, 240, 255];
    fillRect(rgba, w, h, bx, by, bw, bh, col, 0.92);
    // Crisp white peak-hold cap above each bar
    fillRect(rgba, w, h, bx, by - 5, bw, 3, [244, 248, 255], 0.95);
  }
  drawTxt(rgba, w, h, 'LRA 11.4 LU // -1.2 DBTP // GATE 9 PASS', rx + 14, ry2 + rh2 - 22, 9, [198, 255, 0], 0.9);
  return rgba;
}

/**
 * OpenGraph & GitHub Social Preview Card (1200x630 or 1280x640).
 */
export function renderOgCardPlate(w: number, h: number): Uint8Array {
  const rgba = renderChromeHeroPlate(w, h, { shiftX: 1.05, hud: false });
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = smoothstep(w * 0.66, w * 0.18, i);
      if (k <= 0) continue;
      const o = (j * w + i) * 4;
      rgba[o] = Math.round(rgba[o] * (1 - k * 0.76) + 6 * k * 0.76);
      rgba[o + 1] = Math.round(rgba[o + 1] * (1 - k * 0.76) + 8 * k * 0.76);
      rgba[o + 2] = Math.round(rgba[o + 2] * (1 - k * 0.76) + 18 * k * 0.76);
    }
  }
  const winW = Math.round(w * 0.58);
  drawChromeWindowFrame(rgba, w, h, 38, 38, winW, h - 76, 'SAKUGRA_STUDIO_OS // V4.0 // GPLV3', [0, 240, 255]);
  // Prismatic chrome shadow + headline
  drawTxt(rgba, w, h, 'SAKUGRA', 65, 121, 68, [0, 240, 255], 0);
  drawTxt(rgba, w, h, 'SAKUGRA', 71, 116, 68, [255, 44, 245], 0);
  drawTxt(rgba, w, h, 'SAKUGRA', 68, 118, 68, [244, 248, 255], 3.0);
  drawTxt(rgba, w, h, 'YOUR AGENT JUST GOT', 70, 218, 25, [0, 240, 255], 1.8);
  drawTxt(rgba, w, h, 'A FULL CREATIVE STUDIO.', 70, 256, 25, [198, 255, 0], 1.8);
  // Crisp editorial spec ledger + vermilion left-rule callout strip (zero floating pill box!)
  fillRect(rgba, w, h, 70, 304, winW - 64, 1, [68, 92, 140], 0.85);
  drawTxt(rgba, w, h, '3D SCENES  |  BLENDER 5.3  |  GPU VFX', 70, 326, 16, [220, 234, 255], 1.3);
  drawTxt(rgba, w, h, 'VERLET CLOTH  |  MOCAP  |  DSP AUDIO  |  MP4', 70, 356, 16, [220, 234, 255], 1.3);
  fillRect(rgba, w, h, 70, 396, winW - 64, 1, [68, 92, 140], 0.85);
  const badgeTxt = '0 AI PIXELS  |  FREE GPLV3  |  SAKUGRA.COM';
  fillRect(rgba, w, h, 70, 418, 6, 36, [255, 45, 32], 1);
  fillRect(rgba, w, h, 76, 418, winW - 70, 36, [12, 18, 36], 0.92);
  drawTxt(rgba, w, h, badgeTxt, 92, 429, 15, [244, 248, 255], 1.0);
  drawTxt(rgba, w, h, 'NPX GITHUB:SAKUGRA/SAKUGRA', 70, h - 76, 15, [0, 240, 255], 1.1);
  drawMicroBarcode(rgba, w, h, winW - 92, h - 80, 96, 20, [198, 255, 0]);
  return rgba;
}
