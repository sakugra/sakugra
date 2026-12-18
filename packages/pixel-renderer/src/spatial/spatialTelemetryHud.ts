/**
 * System 4: 3D Projected Spatial-Telemetry & Structural Stress HUD.
 *
 * Completely decoupled from the underlying 3D subject: projects active cluster 3D AABBs
 * (12 clipped wireframe edges + corner ticks + metric badge pills) and perspective-scaled
 * floating node IDs directly through the shared `StageCameraFrame`.
 * Pure TS, zero `node:*`, `detMath` only.
 */
import { clamp01, type Vec3 } from '@sakugra/contracts';

function mixU32(a: number, b: number): number {
  let z = (a ^ Math.imul(b, 0x9e3779b9)) >>> 0;
  z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
  z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
  return (z ^ (z >>> 16)) >>> 0;
}
import { mat4TransformPoint, type StageCameraFrame } from '../stage/nullRigEval.ts';
import { measureDeterministicText, renderDeterministicText } from '../type/msdfFont.ts';
import { fillRect, strokeLine, type Rgb, type RgbaSurface } from '../type/raster.ts';
import type { EvaluatedSpatialGrowth } from './spatialGrowth.ts';

export interface SpatialTelemetryHudPalette {
  readonly boxWire: Rgb;
  readonly boxWireAlert: Rgb;
  readonly badgeBg: Rgb;
  readonly badgeText: Rgb;
  readonly nodeIdText: Rgb;
  readonly frameChrome: Rgb;
  readonly accent: Rgb;
}

export const ARCHITECTURAL_TELEMETRY_PALETTE: SpatialTelemetryHudPalette = {
  boxWire: [238, 186, 72],
  boxWireAlert: [232, 68, 36],
  badgeBg: [238, 186, 72],
  badgeText: [18, 17, 16],
  nodeIdText: [247, 243, 234],
  frameChrome: [164, 182, 212],
  accent: [214, 54, 31],
};

export interface SpatialTelemetryHudOptions {
  readonly width: number;
  readonly height: number;
  readonly camera: StageCameraFrame;
  readonly growth: EvaluatedSpatialGrowth;
  readonly frame: number;
  readonly beatPulse01?: number;
  readonly lockPulse01?: number;
  readonly title?: string;
  readonly palette?: SpatialTelemetryHudPalette;
  /** Maximum floating node index callouts rendered per frame (anti-clutter cap). Default 22. */
  readonly maxNodeLabels?: number;
  /** Optional target surface to composite directly onto; allocates transparent RGBA if omitted. */
  readonly targetRgba?: Uint8Array;
}

const AABB_EDGES: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const rgbHex = (c: Rgb): string => c.map((v) => v.toString(16).padStart(2, '0')).join('');

/** Clip a 3D segment against clip-space near plane (`w >= nearEps`) and project to pixel coords. */
function projectClippedSegment(
  vp: readonly number[],
  a: Vec3,
  b: Vec3,
  width: number,
  height: number,
): [number, number, number, number] | null {
  const ca = mat4TransformPoint(vp as number[], a);
  const cb = mat4TransformPoint(vp as number[], b);
  const eps = 0.14;
  if (ca[3] < eps && cb[3] < eps) return null;

  let ax = ca[0], ay = ca[1], aw = ca[3];
  let bx = cb[0], by = cb[1], bw = cb[3];
  if (aw < eps) {
    const t = (eps - aw) / (bw - aw);
    ax += (bx - ax) * t;
    ay += (by - ay) * t;
    aw = eps;
  } else if (bw < eps) {
    const t = (eps - bw) / (aw - bw);
    bx += (ax - bx) * t;
    by += (ay - by) * t;
    bw = eps;
  }

  const sx0 = ((ax / aw) * 0.5 + 0.5) * width;
  const sy0 = (0.5 - (ay / aw) * 0.5) * height;
  const sx1 = ((bx / bw) * 0.5 + 0.5) * width;
  const sy1 = (0.5 - (by / bw) * 0.5) * height;
  return [sx0, sy0, sx1, sy1];
}

function projectNodePoint(
  vp: readonly number[],
  p: Vec3,
  width: number,
  height: number,
): { sx: number; sy: number; depth: number } | null {
  const [cx, cy, _cz, cw] = mat4TransformPoint(vp as number[], p);
  if (cw <= 0.2) return null;
  const sx = ((cx / cw) * 0.5 + 0.5) * width;
  const sy = (0.5 - (cy / cw) * 0.5) * height;
  if (sx < -40 || sx > width + 40 || sy < -40 || sy > height + 40) return null;
  return { sx, sy, depth: cw };
}

/** Render the 3D spatial wireframe cages, structural stress badges, and depth-scaled node IDs. */
export function renderSpatialTelemetryHud(opts: SpatialTelemetryHudOptions): Uint8Array {
  const { width, height, camera, growth, frame } = opts;
  const beat = clamp01(opts.beatPulse01 ?? 0);
  const lock = clamp01(opts.lockPulse01 ?? 0);
  const palette = opts.palette ?? ARCHITECTURAL_TELEMETRY_PALETTE;
  const maxLabels = opts.maxNodeLabels ?? 22;
  const rgba = opts.targetRgba ?? new Uint8Array(width * height * 4);
  const surface: RgbaSurface = { rgba, width, height };
  const vp = camera.viewProjection;
  const scalePx = Math.max(0.5, height / 720);

  // Track placed pill/label rectangles to prevent unreadable text pile-ups
  const placedBoxes: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const overlaps = (x0: number, y0: number, x1: number, y1: number, pad = 4): boolean => {
    for (const r of placedBoxes) {
      if (x0 - pad < r.x1 && x1 + pad > r.x0 && y0 - pad < r.y1 && y1 + pad > r.y0) return true;
    }
    return false;
  };

  // --- 1. 3D Wireframe Bounding Cages + Stress Badges ---
  const lineW = Math.max(1, 1.35 * scalePx);
  for (const cluster of growth.activeClusters) {
    const [x0, y0, z0] = cluster.min;
    const [x1, y1, z1] = cluster.max;
    const corners: Vec3[] = [
      [x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0],
      [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1],
    ];

    const isAlert = cluster.meanStress01 > 0.72 || lock > 0.4;
    const wireColor = isAlert ? palette.boxWireAlert : palette.boxWire;
    const wireAlpha = clamp01(0.46 + cluster.reveal01 * 0.34 + beat * 0.16);

    for (const [ia, ib] of AABB_EDGES) {
      const seg = projectClippedSegment(vp, corners[ia], corners[ib], width, height);
      if (!seg) continue;
      strokeLine(surface, seg[0], seg[1], seg[2], seg[3], lineW, wireColor, wireAlpha, 0.9);
    }

    // Find top-left projected corner for the crisp telemetry pill badge
    let bestCorner: { sx: number; sy: number; depth: number } | null = null;
    for (let i = 0; i < corners.length; i++) {
      const proj = projectNodePoint(vp, corners[i], width, height);
      if (!proj) continue;
      if (proj.sx < 24 || proj.sx > width - 140 || proj.sy < 36 || proj.sy > height - 48) continue;
      if (!bestCorner || proj.sy < bestCorner.sy || (Math.abs(proj.sy - bestCorner.sy) < 8 && proj.sx < bestCorner.sx)) {
        bestCorner = proj;
      }
    }

    if (bestCorner) {
      const fontSize = Math.max(9, Math.round(11.5 * scalePx));
      const metric = lock > 0.45
        ? `LOCK ${cluster.peakStressKpa}kPa`
        : `${cluster.tag} ${cluster.stability01.toFixed(2)}`;
      const measured = measureDeterministicText(metric, { face: 'editorial_mono', weight: 'bold', sizePx: fontSize });
      const padX = Math.round(6 * scalePx);
      const padY = Math.round(4 * scalePx);
      const bx0 = Math.round(bestCorner.sx);
      const by0 = Math.round(bestCorner.sy - fontSize - padY * 2 - 4);
      const bx1 = Math.round(bx0 + measured.width + padX * 2);
      const by1 = Math.round(by0 + fontSize + padY * 2);

      if (by0 >= 32 && bx1 < width - 16 && !overlaps(bx0, by0, bx1, by1, 8)) {
        const bg = isAlert ? palette.boxWireAlert : palette.badgeBg;
        const fg = isAlert ? palette.nodeIdText : palette.badgeText;
        fillRect(surface, bx0, by0, bx1, by1, bg, 0.92);
        renderDeterministicText(rgba, width, height, metric, {
          face: 'editorial_mono',
          weight: 'bold',
          sizePx: fontSize,
          x: bx0 + padX,
          y: by0 + padY + Math.round(fontSize * 0.12),
          align: 'left',
          colorHex: rgbHex(fg),
        });
        placedBoxes.push({ x0: bx0, y0: by0, x1: bx1, y1: by1 });
      }
    }
  }

  // --- 2. Perspective-Scaled 3D Floating Node Index Callouts ---
  // Sort active nodes by labelPriority + proximity so key joints & tension tips always read cleanly.
  const candidates: {
    id: number;
    sx: number;
    sy: number;
    depth: number;
    score: number;
    stressKpa: number;
    isTip: boolean;
  }[] = [];

  for (const ev of growth.activeNodes) {
    if (ev.scale01 < 0.35) continue;
    const proj = projectNodePoint(vp, ev.node.position, width, height);
    if (!proj) continue;
    if (proj.sx < 24 || proj.sx > width - 64 || proj.sy < 40 || proj.sy > height - 42) continue;
    candidates.push({
      id: ev.node.id,
      sx: proj.sx,
      sy: proj.sy,
      depth: proj.depth,
      score: ev.node.labelPriority + (ev.node.kind === 'tension_tip' ? 0.5 : 0) + (1 / Math.max(1.5, proj.depth)),
      stressKpa: ev.liveStressKpa,
      isTip: ev.node.kind === 'tension_tip',
    });
  }
  candidates.sort((a, b) => b.score - a.score);

  let drawn = 0;
  // On strong beat hits, briefly display live scrambled stress-kPa figures instead of sequential node IDs
  const showSurgeNum = beat > 0.55 || lock > 0.5;
  for (const c of candidates) {
    if (drawn >= maxLabels) break;
    const sizePx = Math.max(10, Math.min(26, Math.round((98 / Math.max(3.2, c.depth)) * scalePx)));
    const text = showSurgeNum
      ? String((c.stressKpa + (mixU32(c.id ^ (frame >> 1), 71) % 37)) % 1000)
      : String(c.id + 1);
    const w = measureDeterministicText(text, { face: 'editorial_mono', weight: 'bold', sizePx }).width;
    const tx = Math.round(c.sx + 5 * scalePx);
    const ty = Math.round(c.sy - 3 * scalePx);
    const rx0 = tx - 2, ry0 = ty - sizePx, rx1 = tx + w + 2, ry1 = ty + 3;
    if (overlaps(rx0, ry0, rx1, ry1, Math.round(8 * scalePx))) continue;

    // Tiny anchor crosshair dot at the exact 3D joint
    const dotColor = c.isTip ? palette.boxWireAlert : palette.nodeIdText;
    fillRect(surface, c.sx - 1.5 * scalePx, c.sy - 1.5 * scalePx, c.sx + 1.5 * scalePx, c.sy + 1.5 * scalePx, dotColor, 0.9);
    // Crisp dark halo offset behind white mono text for instant legibility over bright bloom
    renderDeterministicText(rgba, width, height, text, {
      face: 'editorial_mono',
      weight: 'bold',
      sizePx,
      x: tx + 1,
      y: ty + 1,
      align: 'left',
      colorHex: '0c0e14',
    });
    renderDeterministicText(rgba, width, height, text, {
      face: 'editorial_mono',
      weight: 'bold',
      sizePx,
      x: tx,
      y: ty,
      align: 'left',
      colorHex: rgbHex(c.isTip && lock > 0.4 ? palette.boxWire : palette.nodeIdText),
    });
    placedBoxes.push({ x0: rx0, y0: ry0, x1: rx1, y1: ry1 });
    drawn++;
  }

  // --- 3. Restrained Architectural Telemetry Margin Strip (stays inside safe zone during optic_pulse punch) ---
  const margin = Math.round(46 * scalePx);
  const metaSize = Math.max(10, Math.round(11 * scalePx));
  const topTitle = opts.title ?? 'SAKUGRA SPATIAL // CANTILEVER-01';
  fillRect(surface, margin, margin, margin + Math.round(4 * scalePx), margin + metaSize + 4, lock > 0.4 ? palette.accent : palette.boxWire, 0.95);
  renderDeterministicText(rgba, width, height, topTitle, {
    face: 'editorial_mono',
    weight: 'bold',
    sizePx: metaSize,
    x: margin + Math.round(12 * scalePx),
    y: margin + 2,
    align: 'left',
    colorHex: rgbHex(palette.nodeIdText),
  });

  const peakKpa = growth.activeClusters.reduce((m, c) => Math.max(m, c.peakStressKpa), 0);
  const statusTag = growth.locked ? 'STRUCTURAL LOCK' : `NODES ${String(growth.activeNodes.length).padStart(3, '0')}  PEAK ${peakKpa} kPa`;
  const statusW = measureDeterministicText(statusTag, { face: 'editorial_mono', weight: 'bold', sizePx: metaSize }).width;
  renderDeterministicText(rgba, width, height, statusTag, {
    face: 'editorial_mono',
    weight: 'bold',
    sizePx: metaSize,
    x: Math.round(width - margin - statusW),
    y: margin + 2,
    align: 'left',
    colorHex: rgbHex(growth.locked ? palette.boxWire : palette.frameChrome),
  });

  return rgba;
}
