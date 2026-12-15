/**
 * Wave A / S2c: styled-print to bare-rig peel.
 *
 * A peel walks the pass stack `cartridge -> cloth_keypose -> normals_shadow -> base_tone -> bare_rig` (or back)
 * as staggered wipe fronts along `x`, `y` or `radial`, so mid-peel every stage shows as its own band. Fronts
 * carry a hairline ink rule, the leading front a Copperplate registration mark, and each band a pass tick
 * (`Cartridge`, `Normals`, `Base Tone`, ...). Palette: rag, ink, vermilion, cobalt only (zero `#FFE845`).
 */
import {
  PEEL_STAGES,
  blendRgbaPixel,
  drawGroteskTextRgba,
  measureGroteskText,
  paintSdfRgba,
  type Image,
  type PosterRgb,
  type ShotPeelSpec,
} from '@sakugra/contracts';
import { FILM_COBALT, FILM_INK, FILM_PAPER, FILM_VERMILION, shotPeelProgress, type FilmFramePasses } from './filmTimeline.ts';

export type PeelStage = (typeof PEEL_STAGES)[number];

/** Pass tick labels. The albedo pass is `Base Tone`. */
export const PEEL_STAGE_LABELS: Readonly<Record<PeelStage, string>> = {
  cartridge: 'Cartridge',
  cloth_keypose: 'Cloth Keypose',
  normals_shadow: 'Normals',
  base_tone: 'Base Tone',
  bare_rig: 'Bare Rig',
};

export interface ShotPeelPasses extends FilmFramePasses {
  /** Styled cartridge print for this frame (e.g. `renderFilmShotStyleCut(...).image.rgba`). Required by the `cartridge` stage. */
  readonly cartridgeRgba?: Uint8Array;
  /** Cloth key-pose plate; derived from the passes when omitted. */
  readonly clothKeyposeRgba?: Uint8Array;
}

export interface ShotPeelRenderOptions {
  /** Hairlines, registration mark and pass ticks. Default true. */
  readonly marks?: boolean;
}

/** Fraction of the axis between consecutive fronts. */
export const PEEL_BAND = 0.12;

/** Stage order from the styled side to the revealed side. */
export function peelStageOrder(peel: Pick<ShotPeelSpec, 'direction' | 'stages'>): PeelStage[] {
  const stages = [...(peel.stages ?? PEEL_STAGES)];
  return peel.direction === 'rig_to_styled' ? stages.reverse() : stages;
}

/**
 * Front positions (axis units) for `n` stages at `progress`. Front `k` divides `order[k]` (ahead, `u > pos`)
 * from `order[k + 1]` (behind). At `0` every front sits at or before `0`, at `1` every front is past `1`.
 */
export function peelFrontPositions(n: number, progress: number): number[] {
  const travel = 1 + Math.max(0, n - 2) * PEEL_BAND;
  return Array.from({ length: Math.max(0, n - 1) }, (_, k) => progress * travel - k * PEEL_BAND);
}

function checkPasses(p: ShotPeelPasses): void {
  const n = p.width * p.height;
  if (!(Number.isInteger(p.width) && Number.isInteger(p.height) && p.width > 0 && p.height > 0)) {
    throw new Error(`shotPeel: bad size ${p.width}x${p.height}`);
  }
  for (const [name, buf, len] of [
    ['baseToneRgba', p.baseToneRgba, n * 4], ['normalRgba', p.normalRgba, n * 4], ['shadowMask', p.shadowMask, n],
    ['partIds', p.partIds, n], ['wireframeRgba', p.wireframeRgba, n * 4], ['cartridgeRgba', p.cartridgeRgba, n * 4],
    ['clothKeyposeRgba', p.clothKeyposeRgba, n * 4],
  ] as const) {
    if (buf !== undefined && buf.length !== len) throw new Error(`shotPeel: ${name} has ${buf.length} entries, expected ${len}`);
  }
}

function mix(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

function paperPlate(n: number): Uint8Array {
  const out = new Uint8Array(n * 4);
  for (let k = 0; k < n; k++) {
    out[k * 4] = FILM_PAPER[0]; out[k * 4 + 1] = FILM_PAPER[1]; out[k * 4 + 2] = FILM_PAPER[2]; out[k * 4 + 3] = 255;
  }
  return out;
}

/** Straight-alpha `src` over rag paper, fully opaque. */
function overPaper(src: Uint8Array, n: number): Uint8Array {
  const out = new Uint8Array(n * 4);
  for (let k = 0; k < n; k++) {
    const i = k * 4;
    const a = src[i + 3] / 255;
    for (let c = 0; c < 3; c++) out[i + c] = mix(FILM_PAPER[c], src[i + c], a);
    out[i + 3] = 255;
  }
  return out;
}

function tint(out: Uint8Array, k: number, rgb: PosterRgb, a: number): void {
  const i = k * 4;
  for (let c = 0; c < 3; c++) out[i + c] = mix(out[i + c], rgb[c], a);
}

interface EdgeFlags {
  /** Inside texel with an outside 4-neighbour. */
  readonly silhouette: Uint8Array;
  /** Inside texel whose right/down inside neighbour has another part id. */
  readonly part: Uint8Array;
  /** Normal turns more than ~25 degrees to the right/down neighbour. */
  readonly crease: Uint8Array;
}

function edgeFlags(p: FilmFramePasses): EdgeFlags {
  const { width: w, height: h, baseToneRgba: base, normalRgba: nrm, partIds } = p;
  const n = w * h;
  const silhouette = new Uint8Array(n);
  const part = new Uint8Array(n);
  const crease = new Uint8Array(n);
  const inside = (k: number) => base[k * 4 + 3] > 0;
  const dot = (a: number, b: number) => {
    let d = 0;
    let la = 0;
    let lb = 0;
    for (let c = 0; c < 3; c++) {
      const x = nrm[a * 4 + c] / 127.5 - 1;
      const y = nrm[b * 4 + c] / 127.5 - 1;
      d += x * y; la += x * x; lb += y * y;
    }
    return la > 0 && lb > 0 ? d / Math.sqrt(la * lb) : 1;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (!inside(k)) continue;
      const nbrs = [x > 0 ? k - 1 : -1, x < w - 1 ? k + 1 : -1, y > 0 ? k - w : -1, y < h - 1 ? k + w : -1];
      if (nbrs.some((j) => j >= 0 && !inside(j))) silhouette[k] = 1;
      for (const j of [nbrs[1], nbrs[3]]) {
        if (j < 0 || !inside(j)) continue;
        if (partIds[j] !== partIds[k]) part[k] = 1;
        else if (dot(k, j) < 0.9) crease[k] = 1;
      }
    }
  }
  return { silhouette, part, crease };
}

function gridScale(w: number, h: number): number {
  return Math.max(1, Math.round(Math.min(w, h) / 360));
}

/**
 * Bare 3D rig pass from `partIds` + `normalRgba`: rag paper, cobalt construction grid, cobalt mesh lattice
 * inside the silhouette, cobalt normal creases, ink part seams and ink silhouette.
 */
export function buildBareRigWireframe(passes: FilmFramePasses): Uint8Array {
  const { width: w, height: h, baseToneRgba: base } = passes;
  const n = w * h;
  const out = paperPlate(n);
  const s = gridScale(w, h);
  const grid = 16 * s;
  const cell = 8 * s;
  const edges = edgeFlags(passes);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (x % grid === 0 || y % grid === 0) tint(out, k, FILM_COBALT, 0.14);
      if (base[k * 4 + 3] === 0) continue;
      if (x % cell === 0 || y % cell === 0 || (x + y) % cell === 0) tint(out, k, FILM_COBALT, 0.4);
      if (edges.crease[k]) tint(out, k, FILM_COBALT, 0.85);
      if (edges.part[k] || edges.silhouette[k]) tint(out, k, FILM_INK, 1);
    }
  }
  return out;
}

/** Genga key-pose flats: one pale tint per part, an ink shadow block, ink seams and silhouette. */
function buildClothKeypose(passes: FilmFramePasses): Uint8Array {
  const { width: w, height: h, baseToneRgba: base, shadowMask, partIds } = passes;
  const n = w * h;
  const out = paperPlate(n);
  const flats: readonly (readonly [PosterRgb, number])[] = [
    [FILM_COBALT, 0.12], [FILM_VERMILION, 0.16], [FILM_INK, 0.08], [FILM_COBALT, 0.26],
  ];
  const edges = edgeFlags(passes);
  for (let k = 0; k < n; k++) {
    if (base[k * 4 + 3] === 0) continue;
    const [rgb, a] = flats[(partIds[k] >>> 0) % flats.length];
    tint(out, k, rgb, a);
    if (shadowMask[k] < 128) tint(out, k, FILM_INK, 0.18);
    if (edges.part[k] || edges.silhouette[k]) tint(out, k, FILM_INK, 1);
  }
  return out;
}

/** Camera-space normals darkened in the cast-shadow umbra, over rag paper. */
function buildNormalsShadow(passes: FilmFramePasses): Uint8Array {
  const { baseToneRgba: base, normalRgba: nrm, shadowMask } = passes;
  const n = passes.width * passes.height;
  const out = paperPlate(n);
  for (let k = 0; k < n; k++) {
    const i = k * 4;
    const a = base[i + 3] / 255;
    if (a === 0) continue;
    const lit = 0.55 + (0.45 * shadowMask[k]) / 255;
    for (let c = 0; c < 3; c++) out[i + c] = mix(FILM_PAPER[c], Math.round(nrm[i + c] * lit), a);
  }
  return out;
}

/** The opaque plate a single peel stage shows. */
export function buildShotPeelStagePlate(passes: ShotPeelPasses, stage: PeelStage): Uint8Array {
  checkPasses(passes);
  const n = passes.width * passes.height;
  switch (stage) {
    case 'cartridge':
      if (!passes.cartridgeRgba) throw new Error('shotPeel: the cartridge stage needs passes.cartridgeRgba');
      return overPaper(passes.cartridgeRgba, n);
    case 'cloth_keypose':
      return passes.clothKeyposeRgba ? overPaper(passes.clothKeyposeRgba, n) : buildClothKeypose(passes);
    case 'normals_shadow':
      return buildNormalsShadow(passes);
    case 'base_tone':
      return overPaper(passes.baseToneRgba, n);
    case 'bare_rig':
      return passes.wireframeRgba ? overPaper(passes.wireframeRgba, n) : buildBareRigWireframe(passes);
  }
}

interface AxisGeometry {
  /** Axis coordinate (px) of a pixel centre. */
  readonly at: (x: number, y: number) => number;
  readonly lengthPx: number;
}

function axisGeometry(axis: 'x' | 'y' | 'radial', w: number, h: number): AxisGeometry {
  if (axis === 'x') return { at: (x) => x + 0.5, lengthPx: w };
  if (axis === 'y') return { at: (_x, y) => y + 0.5, lengthPx: h };
  const cx = w / 2;
  const cy = h / 2;
  const at = (x: number, y: number) => {
    const dx = x + 0.5 - cx;
    const dy = y + 0.5 - cy;
    return Math.sqrt(dx * dx + dy * dy);
  };
  return { at, lengthPx: Math.sqrt(cx * cx + cy * cy) };
}

/**
 * Peel frame at `frame`: each pixel shows the stage of how many fronts have passed it, with optional
 * Copperplate marks. Deterministic; output is opaque RGBA8.
 */
export function renderShotPeelFrame(
  passes: ShotPeelPasses,
  peel: ShotPeelSpec,
  frame: number,
  opts: ShotPeelRenderOptions = {},
): Image {
  checkPasses(passes);
  const { width: w, height: h } = passes;
  const order = peelStageOrder(peel);
  const progress = shotPeelProgress(peel, frame);
  const fronts = peelFrontPositions(order.length, progress);
  const axis = peel.wipeAxis ?? 'x';
  const geo = axisGeometry(axis, w, h);
  const plates = new Map<PeelStage, Uint8Array>();
  const plate = (stage: PeelStage) => {
    let p = plates.get(stage);
    if (!p) plates.set(stage, (p = buildShotPeelStagePlate(passes, stage)));
    return p;
  };
  const frontPx = fronts.map((f) => f * geo.lengthPx);
  const visible = frontPx.map((f, k) => ({ k, f })).filter(({ f }) => f > 0 && f < geo.lengthPx);
  // Settled ends are clean plates: no marks, even if float rounding parks a front on the frame edge.
  const marks = (opts.marks ?? true) && progress > 0 && progress < 1;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = geo.at(x, y);
      let idx = 0;
      for (const f of frontPx) if (f > u) idx++;
      const src = plate(order[idx]);
      const i = (y * w + x) * 4;
      rgba[i] = src[i]; rgba[i + 1] = src[i + 1]; rgba[i + 2] = src[i + 2]; rgba[i + 3] = 255;
      if (!marks) continue;
      let cover = 0;
      for (const { f } of visible) cover = Math.max(cover, 1 - Math.abs(u - f));
      if (cover > 0) blendRgbaPixel(rgba, i, FILM_INK, cover);
    }
  }
  if (marks && visible.length > 0) drawPeelMarks(rgba, w, h, axis, order, visible);
  return { width: w, height: h, rgba };
}

function drawRegistrationMark(rgba: Uint8Array, w: number, h: number, cx: number, cy: number, s: number): void {
  const ring = 4 * s;
  const arm = 7 * s;
  const box = arm + 2;
  paintSdfRgba(rgba, w, h, cx - box, cy - box, cx + box, cy + box, (px, py) => {
    const dx = px - cx;
    const dy = py - cy;
    const ringD = Math.abs(Math.sqrt(dx * dx + dy * dy) - ring) - 0.5;
    const hArm = Math.max(Math.abs(dy) - 0.5, Math.abs(dx) - arm);
    const vArm = Math.max(Math.abs(dx) - 0.5, Math.abs(dy) - arm);
    return Math.min(ringD, hArm, vArm);
  }, FILM_INK);
  const dot = 1.25 * s;
  paintSdfRgba(rgba, w, h, cx - dot - 1, cy - dot - 1, cx + dot + 1, cy + dot + 1,
    (px, py) => Math.sqrt((px - cx) * (px - cx) + (py - cy) * (py - cy)) - dot, FILM_VERMILION);
}

function drawTick(rgba: Uint8Array, w: number, h: number, x: number, y: number, label: string, cap: number, s: number): void {
  const m = measureGroteskText(label, { capHeightPx: cap });
  const pad = 2 * s;
  const x0 = Math.round(x);
  const y0 = Math.round(y);
  paintSdfRgba(rgba, w, h, x0 - pad - 1, y0 - pad - 1, x0 + m.widthPx + pad + 1, y0 + m.heightPx + pad + 1, (px, py) => {
    const dx = Math.max(x0 - pad - px, px - (x0 + m.widthPx + pad));
    const dy = Math.max(y0 - pad - py, py - (y0 + m.heightPx + pad));
    return Math.max(dx, dy);
  }, FILM_PAPER);
  drawGroteskTextRgba(rgba, w, h, x0, y0, label, FILM_INK, { capHeightPx: cap });
}

function drawPeelMarks(
  rgba: Uint8Array,
  w: number,
  h: number,
  axis: 'x' | 'y' | 'radial',
  order: readonly PeelStage[],
  visible: readonly { k: number; f: number }[],
): void {
  const s = gridScale(w, h);
  const cap = Math.max(7, Math.round(Math.min(w, h) * 0.022));
  const gap = 5 * s;
  const cx = w / 2;
  const cy = h / 2;
  const width = (label: string) => measureGroteskText(label, { capHeightPx: cap }).widthPx;
  // Leading front (largest position) gets the registration mark and the ahead-side tick.
  const lead = visible.reduce((a, b) => (b.f > a.f ? b : a));
  const ticks: { label: string; f: number; behind: boolean; row: number }[] = visible.map(({ k, f }) => ({
    label: PEEL_STAGE_LABELS[order[k + 1]], f, behind: true, row: k,
  }));
  ticks.push({ label: PEEL_STAGE_LABELS[order[lead.k]], f: lead.f, behind: false, row: lead.k });
  for (const t of ticks) {
    const tw = width(t.label);
    let x: number;
    let y: number;
    if (axis === 'x') {
      // Bands are often narrower than a label, so each front's ticks get their own row.
      x = t.behind ? t.f - tw - gap : t.f + gap;
      y = h - cap - 3 * gap - t.row * (cap + 2 * gap);
    } else if (axis === 'y') {
      x = w - tw - 3 * gap;
      y = t.behind ? t.f - cap - gap : t.f + gap;
    } else {
      x = cx - tw / 2;
      y = t.behind ? cy - t.f + gap : cy - t.f - cap - gap;
    }
    // A tick that would have to be pushed back on canvas would sit on its neighbour: skip it.
    if (x < 1 || y < 1 || x > w - tw - 1 || y > h - cap - 1) continue;
    drawTick(rgba, w, h, x, y, t.label, cap, s);
    // Vermilion tick where the label meets its front.
    const tx = axis === 'x' ? t.f : axis === 'y' ? x + tw / 2 : cx;
    const ty = axis === 'x' ? y + cap / 2 : axis === 'y' ? t.f : cy - t.f;
    const len = 3 * s;
    paintSdfRgba(rgba, w, h, tx - len - 1, ty - len - 1, tx + len + 1, ty + len + 1, (px, py) => axis === 'x'
      ? Math.max(Math.abs(py - ty) - 0.5, Math.abs(px - tx) - len)
      : Math.max(Math.abs(px - tx) - 0.5, Math.abs(py - ty) - len), FILM_VERMILION);
  }
  const r = 7 * s + 2;
  const [mx, my] = axis === 'x' ? [lead.f, r + gap] : axis === 'y' ? [r + gap, lead.f]
    : [cx - lead.f * Math.SQRT1_2, cy - lead.f * Math.SQRT1_2];
  drawRegistrationMark(rgba, w, h, mx, my, s);
}
