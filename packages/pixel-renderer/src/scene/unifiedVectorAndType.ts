/**
 * Deterministic 2D SVG vector path rasterizer, editorial typography, and spatial debug overlay
 * for the Unified Scene Engine (`unifiedVectorAndType.ts`).
 * Pure TypeScript + `detMath` only (zero `node:*`, LF-only).
 */
import {
  clamp01,
  cos,
  detHash01,
  drawVectorTextRgba,
  hexToRgbTuple,
  measureVectorTextWidth,
  sin,
  TAU,
  type Vec3,
} from '@sakugra/contracts';
import type {
  UnifiedParticleFieldNode,
  UnifiedSceneInspection,
  UnifiedSvgNode,
  UnifiedTextNode,
} from './unifiedSceneTypes.ts';

function blendPx(rgba: Uint8Array, w: number, h: number, x: number, y: number, r: number, g: number, b: number, a: number): void {
  if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
  const o = (y * w + x) * 4;
  const inv = 1 - a;
  rgba[o] = Math.round(rgba[o] * inv + r * a);
  rgba[o + 1] = Math.round(rgba[o + 1] * inv + g * a);
  rgba[o + 2] = Math.round(rgba[o + 2] * inv + b * a);
  rgba[o + 3] = 255;
}

/** Parse a subset of SVG `d` paths (M, m, L, l, H, h, V, v, Q, q, C, c, Z, z) into polylines. */
export function parseSvgPathD(d: string): Array<{ pts: Array<[number, number]>; closed: boolean }> {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const subpaths: Array<{ pts: Array<[number, number]>; closed: boolean }> = [];
  let cur: Array<[number, number]> = [];
  let cx = 0, cy = 0, sx = 0, sy = 0;
  let cmd = '';
  let i = 0;
  const num = (): number => Number(tokens[i++] ?? 0);
  const push = (x: number, y: number): void => {
    cur.push([x, y]);
    cx = x;
    cy = y;
  };
  const flush = (closed: boolean): void => {
    if (cur.length >= 2) subpaths.push({ pts: cur, closed });
    cur = [];
  };

  while (i < tokens.length) {
    const t = tokens[i];
    if (/^[a-zA-Z]$/.test(t)) {
      cmd = t;
      i++;
      if (cmd === 'Z' || cmd === 'z') {
        if (cur.length > 0) push(sx, sy);
        flush(true);
        cmd = '';
        continue;
      }
    }
    if (!cmd) { i++; continue; }
    switch (cmd) {
      case 'M': { flush(false); const x = num(), y = num(); sx = x; sy = y; push(x, y); cmd = 'L'; break; }
      case 'm': { flush(false); const x = cx + num(), y = cy + num(); sx = x; sy = y; push(x, y); cmd = 'l'; break; }
      case 'L': push(num(), num()); break;
      case 'l': push(cx + num(), cy + num()); break;
      case 'H': push(num(), cy); break;
      case 'h': push(cx + num(), cy); break;
      case 'V': push(cx, num()); break;
      case 'v': push(cx, cy + num()); break;
      case 'Q':
      case 'q': {
        const rel = cmd === 'q';
        const x1 = (rel ? cx : 0) + num(), y1 = (rel ? cy : 0) + num();
        const x2 = (rel ? cx : 0) + num(), y2 = (rel ? cy : 0) + num();
        const x0 = cx, y0 = cy;
        for (let s = 1; s <= 12; s++) {
          const u = s / 12, inv = 1 - u;
          push(inv * inv * x0 + 2 * inv * u * x1 + u * u * x2, inv * inv * y0 + 2 * inv * u * y1 + u * u * y2);
        }
        break;
      }
      case 'C':
      case 'c': {
        const rel = cmd === 'c';
        const x1 = (rel ? cx : 0) + num(), y1 = (rel ? cy : 0) + num();
        const x2 = (rel ? cx : 0) + num(), y2 = (rel ? cy : 0) + num();
        const x3 = (rel ? cx : 0) + num(), y3 = (rel ? cy : 0) + num();
        const x0 = cx, y0 = cy;
        for (let s = 1; s <= 16; s++) {
          const u = s / 16, inv = 1 - u;
          const b0 = inv * inv * inv, b1 = 3 * inv * inv * u, b2 = 3 * inv * u * u, b3 = u * u * u;
          push(b0 * x0 + b1 * x1 + b2 * x2 + b3 * x3, b0 * y0 + b1 * y1 + b2 * y2 + b3 * y3);
        }
        break;
      }
      default: i++; break;
    }
  }
  flush(false);
  return subpaths;
}

function drawPolygonFill(rgba: Uint8Array, w: number, h: number, pts: readonly [number, number][], rgb: readonly [number, number, number], opacity: number): void {
  if (pts.length < 3) return;
  let minY = h, maxY = 0;
  for (const [, y] of pts) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(h - 1, Math.ceil(maxY));
  const xs: number[] = [];
  for (let y = y0; y <= y1; y++) {
    xs.length = 0;
    const py = y + 0.5;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > py) !== (yj > py)) xs.push(xi + ((py - yi) * (xj - xi)) / (yj - yi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xStart = Math.max(0, Math.floor(xs[k]));
      const xEnd = Math.min(w - 1, Math.ceil(xs[k + 1]));
      for (let x = xStart; x <= xEnd; x++) {
        const cov = clamp01(Math.min(x + 1, xs[k + 1]) - Math.max(x, xs[k]));
        blendPx(rgba, w, h, x, y, rgb[0], rgb[1], rgb[2], cov * opacity);
      }
    }
  }
}

export function drawAaSegment(
  rgba: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  widthPx: number,
  rgb: readonly [number, number, number],
  opacity: number,
): void {
  const rad = Math.max(0.5, widthPx * 0.5);
  const pad = Math.ceil(rad + 1.5);
  const bx0 = Math.max(0, Math.floor(Math.min(x0, x1)) - pad);
  const bx1 = Math.min(w - 1, Math.ceil(Math.max(x0, x1)) + pad);
  const by0 = Math.max(0, Math.floor(Math.min(y0, y1)) - pad);
  const by1 = Math.min(h - 1, Math.ceil(Math.max(y0, y1)) + pad);
  const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy;
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const t = len2 > 1e-8 ? clamp01(((x + 0.5 - x0) * dx + (y + 0.5 - y0) * dy) / len2) : 0;
      const dist = Math.hypot(x + 0.5 - (x0 + dx * t), y + 0.5 - (y0 + dy * t));
      const cov = clamp01(rad + 0.65 - dist);
      if (cov > 0) blendPx(rgba, w, h, x, y, rgb[0], rgb[1], rgb[2], cov * opacity);
    }
  }
}

export function drawRectOutline(
  rgba: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: readonly [number, number, number],
  thick = 1.5,
  opacity = 0.9,
): void {
  drawAaSegment(rgba, w, h, x0, y0, x1, y0, thick, rgb, opacity);
  drawAaSegment(rgba, w, h, x1, y0, x1, y1, thick, rgb, opacity);
  drawAaSegment(rgba, w, h, x1, y1, x0, y1, thick, rgb, opacity);
  drawAaSegment(rgba, w, h, x0, y1, x0, y0, thick, rgb, opacity);
}

/** Rasterize a `UnifiedSvgNode` onto `rgba` and return its 2D pixel bounding box. */
export function renderUnifiedSvgNode(
  rgba: Uint8Array,
  w: number,
  h: number,
  node: UnifiedSvgNode,
): readonly [number, number, number, number] | null {
  if (node.visible === false) return null;
  const norm = node.normalizedCoords !== false;
  const sx = norm ? w : 1;
  const sy = norm ? h : 1;
  const ox = (node.pos?.[0] ?? 0) * sx;
  const oy = (node.pos?.[1] ?? 0) * sy;
  let minX = w, minY = h, maxX = 0, maxY = 0;
  let drew = false;

  for (const p of node.paths) {
    const opacity = clamp01(p.opacity ?? 1);
    const subpaths = p.d
      ? parseSvgPathD(p.d).map((sp) => ({
          pts: sp.pts.map(([x, y]): [number, number] => [ox + x * sx, oy + y * sy]),
          closed: sp.closed || p.closed === true,
        }))
      : p.points && p.points.length >= 2
        ? [{ pts: p.points.map(([x, y]): [number, number] => [ox + x * sx, oy + y * sy]), closed: p.closed === true }]
        : [];
    for (const sp of subpaths) {
      for (const [px, py] of sp.pts) {
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
        drew = true;
      }
      if (p.fillHex) drawPolygonFill(rgba, w, h, sp.pts, hexToRgbTuple(p.fillHex), opacity);
      if (p.strokeHex) {
        const rgb = hexToRgbTuple(p.strokeHex);
        const sw = p.strokeWidth ?? 2.5;
        for (let i = 0; i + 1 < sp.pts.length; i++) {
          drawAaSegment(rgba, w, h, sp.pts[i][0], sp.pts[i][1], sp.pts[i + 1][0], sp.pts[i + 1][1], sw, rgb, opacity);
        }
        if (sp.closed && sp.pts.length >= 3) {
          const last = sp.pts[sp.pts.length - 1];
          drawAaSegment(rgba, w, h, last[0], last[1], sp.pts[0][0], sp.pts[0][1], sw, rgb, opacity);
        }
      }
    }
  }
  return drew ? [Math.max(0, Math.floor(minX)), Math.max(0, Math.floor(minY)), Math.min(w, Math.ceil(maxX)), Math.min(h, Math.ceil(maxY))] : null;
}

/** Rasterize an editorial `UnifiedTextNode` with kinetic behavior, backdrop plate, and safe-zone clamping. */
export function renderUnifiedTextNode(
  rgba: Uint8Array,
  w: number,
  h: number,
  node: UnifiedTextNode,
  frame: number,
  fps: number,
  refWidth = w,
): readonly [number, number, number, number] | null {
  if (node.visible === false) return null;
  if (node.startFrame !== undefined && frame < node.startFrame) return null;
  if (node.endFrame !== undefined && frame > node.endFrame) return null;

  let text = node.text;
  let yOffPx = 0;
  let scaleBoost = 1;
  const localF = Math.max(0, frame - (node.startFrame ?? 0));
  if (node.kinetic === 'typewriter') {
    const chars = Math.max(1, Math.min(text.length, Math.floor(localF * 0.85) + 1));
    text = text.slice(0, chars);
  } else if (node.kinetic === 'slide_up') {
    const u = clamp01(localF / 12);
    yOffPx = Math.round((1 - u * u * (3 - 2 * u)) * 26);
  } else if (node.kinetic === 'pulse') {
    scaleBoost = 1 + 0.06 * sin((TAU * frame * 2) / Math.max(1, fps));
  }

  const widthScale = refWidth > 0 ? Math.min(1, w / refWidth) : 1;
  let baseSize = Math.max(8, Math.round((node.fontSize ?? 28) * widthScale * scaleBoost));
  const weightFrac = node.style === 'poster' ? 0.17 : node.style === 'mono' ? 0.11 : 0.145;
  const trackingFrac = node.tracking !== undefined ? Math.max(0.05, node.tracking * 0.18) : node.style === 'mono' ? 0.22 : node.style === 'poster' ? 0.14 : 0.18;
  let textOpts = { capHeightPx: baseSize, weightFrac, trackingFrac };
  let pxW = measureVectorTextWidth(text, textOpts);
  const maxTextW = Math.max(40, Math.round(w * 0.86));
  if (pxW > maxTextW) {
    baseSize = Math.max(7, Math.floor(baseSize * (maxTextW / pxW)));
    textOpts = { capHeightPx: baseSize, weightFrac, trackingFrac };
    pxW = measureVectorTextWidth(text, textOpts);
  }
  const rawX = node.x <= 1 ? Math.round(node.x * w) : Math.round(node.x);
  const rawY = (node.y <= 1 ? Math.round(node.y * h) : Math.round(node.y)) + yOffPx;

  let drawX = node.align === 'center' ? Math.round(rawX - pxW * 0.5) : node.align === 'right' ? Math.round(rawX - pxW) : rawX;
  let drawY = rawY;
  if (node.safeZoneClamp !== false) {
    const padX = Math.round(w * 0.06);
    const padTop = Math.round(h * 0.06);
    const padBot = Math.round(h * 0.08);
    drawX = Math.max(padX, Math.min(w - padX - Math.ceil(pxW), drawX));
    drawY = Math.max(padTop, Math.min(h - padBot - baseSize, drawY));
  }

  const pad = node.backdropPad ?? Math.round(baseSize * 0.35);
  const bx0 = Math.max(0, drawX - pad);
  const by0 = Math.max(0, drawY - Math.round(pad * 0.6));
  const bx1 = Math.min(w, Math.ceil(drawX + pxW + pad));
  const by1 = Math.min(h, Math.ceil(drawY + baseSize + Math.round(pad * 0.7)));

  if (node.backdropHex) {
    const bg = hexToRgbTuple(node.backdropHex);
    for (let y = by0; y < by1; y++) {
      for (let x = bx0; x < bx1; x++) blendPx(rgba, w, h, x, y, bg[0], bg[1], bg[2], 0.88);
    }
    drawRectOutline(rgba, w, h, bx0, by0, bx1 - 1, by1 - 1, [247, 243, 234], 1.2, 0.45);
  }

  const rgb = hexToRgbTuple(node.colorHex ?? '#F7F3EA');
  drawVectorTextRgba(rgba, w, h, drawX, drawY, text, rgb, textOpts);
  if (node.style === 'serif') {
    // Editorial hairline rule beneath serif headlines
    drawAaSegment(rgba, w, h, drawX, drawY + baseSize + 4, drawX + pxW, drawY + baseSize + 4, 1.5, rgb, 0.85);
  }
  return [bx0, by0, bx1, by1];
}

const DEBUG_PALETTE: readonly (readonly [number, number, number])[] = [
  [214, 54, 31],
  [30, 144, 255],
  [42, 184, 118],
  [240, 174, 36],
  [180, 92, 242],
  [24, 198, 212],
];

/** Render an annotated spatial debug overlay PNG buffer with rule-of-thirds, safe zone, and labeled node bounding boxes. */
export function renderSpatialDebugOverlay(
  baseRgba: Uint8Array,
  inspection: UnifiedSceneInspection,
): Uint8Array {
  const { width: w, height: h } = inspection;
  const out = baseRgba.slice();

  // Rule of thirds guides
  for (const fx of [1 / 3, 2 / 3]) {
    const x = Math.round(w * fx);
    drawAaSegment(out, w, h, x, 0, x, h - 1, 1, [160, 200, 255], 0.35);
  }
  for (const fy of [1 / 3, 2 / 3]) {
    const y = Math.round(h * fy);
    drawAaSegment(out, w, h, 0, y, w - 1, y, 1, [160, 200, 255], 0.35);
  }
  // Safe zone guide
  drawRectOutline(out, w, h, Math.round(w * 0.08), Math.round(h * 0.1), Math.round(w * 0.92), Math.round(h * 0.88), [255, 220, 90], 1.2, 0.55);

  // Labeled node bounding boxes
  let idx = 0;
  for (const n of inspection.nodes) {
    if (!n.screenBoxPx) continue;
    const [x0, y0, x1, y1] = n.screenBoxPx;
    const col = DEBUG_PALETTE[idx % DEBUG_PALETTE.length];
    idx++;
    drawRectOutline(out, w, h, x0, y0, Math.max(x0 + 1, x1 - 1), Math.max(y0 + 1, y1 - 1), col, 2, 0.95);
    const tag = `${n.id.toUpperCase()} ${(n.areaFrac * 100).toFixed(0)}%${n.occludedPct > 5 ? ` OCC:${Math.round(n.occludedPct)}%` : ''}`;
    const fs = Math.max(9, Math.min(13, Math.round(w * 0.018)));
    const tw = Math.ceil(measureVectorTextWidth(tag, { capHeightPx: fs, trackingFrac: 0.14 }));
    const lx = Math.max(4, Math.min(w - tw - 8, x0));
    const ly = y0 > fs + 8 ? y0 - fs - 5 : Math.min(h - fs - 4, y0 + 4);
    for (let y = ly - 2; y < Math.min(h, ly + fs + 3); y++) {
      for (let x = lx - 2; x < Math.min(w, lx + tw + 4); x++) blendPx(out, w, h, x, y, 20, 19, 17, 0.82);
    }
    drawVectorTextRgba(out, w, h, lx, ly, tag, col, { capHeightPx: fs, weightFrac: 0.15, trackingFrac: 0.14 });
  }

  // Top telemetry bar
  const hdr = `F${inspection.frame} NEG:${inspection.negativeSpacePct.toFixed(0)}% COV:${inspection.subjectCoveragePct.toFixed(0)}% COLL:${inspection.collisions.length}`;
  const hfs = Math.max(10, Math.min(14, Math.round(w * 0.02)));
  for (let y = 0; y < hfs + 10; y++) {
    for (let x = 0; x < w; x++) blendPx(out, w, h, x, y, 16, 16, 18, 0.82);
  }
  drawVectorTextRgba(out, w, h, 8, 5, hdr, [247, 243, 234], { capHeightPx: hfs, weightFrac: 0.15, trackingFrac: 0.14 });
  return out;
}

export interface ParticleCamProjection {
  readonly pos: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  readonly fwd: Vec3;
  readonly focalX: number;
  readonly focalY: number;
  readonly cx: number;
  readonly cy: number;
  readonly near: number;
  readonly far: number;
}

/** Deterministic depth-tested 3D particle field overlay (`detMath` only). */
export function renderParticleField(
  rgba: Uint8Array,
  depth: Float32Array,
  cam: ParticleCamProjection,
  w: number,
  h: number,
  node: UnifiedParticleFieldNode,
  tSec: number,
  seed: number,
): void {
  const count = Math.min(6000, Math.max(1, Math.round(node.count)));
  const rgb = hexToRgbTuple(node.colorHex ?? '#FFE2A8');
  const vel = node.velocity ?? [0, 0.35, 0];
  const turb = node.turbulence ?? 0.12;
  const rPx = Math.max(1, Math.round(node.sizePx ?? 2));
  const dx = node.boundsMax[0] - node.boundsMin[0] || 1;
  const dy = node.boundsMax[1] - node.boundsMin[1] || 1;
  const dz = node.boundsMax[2] - node.boundsMin[2] || 1;
  const pSeed = node.seed ?? seed;
  for (let i = 0; i < count; i++) {
    const rx = detHash01(i, 1, pSeed);
    const ry = detHash01(i, 2, pSeed);
    const rz = detHash01(i, 3, pSeed);
    const wrap = (v: number): number => ((v % 1) + 1) % 1;
    const wx = node.boundsMin[0] + wrap(rx + (vel[0] * tSec) / dx) * dx + sin(tSec * 2.1 + i) * turb;
    const wy = node.boundsMin[1] + wrap(ry + (vel[1] * tSec) / dy) * dy;
    const wz = node.boundsMin[2] + wrap(rz + (vel[2] * tSec) / dz) * dz + cos(tSec * 1.7 + i * 0.7) * turb;
    const px0 = wx - cam.pos[0], py0 = wy - cam.pos[1], pz0 = wz - cam.pos[2];
    const cz = px0 * cam.fwd[0] + py0 * cam.fwd[1] + pz0 * cam.fwd[2];
    if (cz <= cam.near || cz >= cam.far) continue;
    const cx3 = px0 * cam.right[0] + py0 * cam.right[1] + pz0 * cam.right[2];
    const cy3 = px0 * cam.up[0] + py0 * cam.up[1] + pz0 * cam.up[2];
    const sx = Math.round(cam.cx + (cx3 * cam.focalX) / cz);
    const sy = Math.round(cam.cy - (cy3 * cam.focalY) / cz);
    for (let oy = -rPx; oy <= rPx; oy++) {
      const py = sy + oy;
      if (py < 0 || py >= h) continue;
      for (let ox = -rPx; ox <= rPx; ox++) {
        const px = sx + ox;
        if (px < 0 || px >= w || ox * ox + oy * oy > rPx * rPx) continue;
        const k = py * w + px;
        if (cz >= depth[k]) continue;
        const o = k * 4;
        const falloff = 1 - Math.hypot(ox, oy) / (rPx + 0.5);
        if (node.additive !== false) {
          rgba[o] = Math.min(255, Math.round(rgba[o] + rgb[0] * falloff * 0.85));
          rgba[o + 1] = Math.min(255, Math.round(rgba[o + 1] + rgb[1] * falloff * 0.85));
          rgba[o + 2] = Math.min(255, Math.round(rgba[o + 2] + rgb[2] * falloff * 0.85));
        } else {
          rgba[o] = Math.round(rgba[o] * (1 - falloff) + rgb[0] * falloff);
          rgba[o + 1] = Math.round(rgba[o + 1] * (1 - falloff) + rgb[1] * falloff);
          rgba[o + 2] = Math.round(rgba[o + 2] * (1 - falloff) + rgb[2] * falloff);
        }
      }
    }
  }
}
