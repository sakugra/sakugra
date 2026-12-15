/**
 * Shared X-ray chrome: a tiny RGBA canvas (fills, lines, nearest blits, vector text), the compact top
 * prompt strip (Dividers seal, typed prompt, lit pipeline pills) and the perspective-sheared exploded
 * layer stack (`drawExplodedPlatesStack`). Browser-clean, deterministic, no randomness.
 */
import { drawVectorTextRgba, measureVectorTextWidth, renderSakugraDividersMarkRgba } from '@sakugra/contracts';
import { XRAY_INK, type Rgb, type XrayRect } from './types.ts';

export interface Canvas {
  w: number;
  h: number;
  rgba: Uint8Array;
  /** Optional clip rect: writes outside it are dropped. */
  clip?: XrayRect;
}

export const newCanvas = (w: number, h: number): Canvas => ({ w, h, rgba: new Uint8Array(w * h * 4) });

/** Run `fn` with writes clipped to `r` (nested clips intersect). */
export function withClip(c: Canvas, r: XrayRect, fn: () => void): void {
  const prev = c.clip;
  const p = prev ?? { x: 0, y: 0, w: c.w, h: c.h };
  const x0 = Math.max(p.x, r.x), y0 = Math.max(p.y, r.y);
  c.clip = { x: x0, y: y0, w: Math.max(0, Math.min(p.x + p.w, r.x + r.w) - x0), h: Math.max(0, Math.min(p.y + p.h, r.y + r.h) - y0) };
  try {
    fn();
  } finally {
    c.clip = prev;
  }
}

function inside(c: Canvas, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= c.w || y >= c.h) return false;
  const k = c.clip;
  return !k || (x >= k.x && y >= k.y && x < k.x + k.w && y < k.y + k.h);
}

/** Blend one pixel (`a` 0..1) over the canvas; the canvas stays opaque. */
export function px(c: Canvas, x: number, y: number, rgb: Rgb, a = 1): void {
  x |= 0;
  y |= 0;
  if (a <= 0 || !inside(c, x, y)) return;
  const o = (y * c.w + x) * 4, d = c.rgba;
  if (a >= 1) {
    d[o] = rgb[0];
    d[o + 1] = rgb[1];
    d[o + 2] = rgb[2];
  } else {
    d[o] = Math.round(d[o] + (rgb[0] - d[o]) * a);
    d[o + 1] = Math.round(d[o + 1] + (rgb[1] - d[o + 1]) * a);
    d[o + 2] = Math.round(d[o + 2] + (rgb[2] - d[o + 2]) * a);
  }
  d[o + 3] = 255;
}

export function fill(c: Canvas, r: XrayRect, rgb: Rgb, a = 1): void {
  const x0 = Math.max(0, Math.round(r.x)), y0 = Math.max(0, Math.round(r.y)), x1 = Math.min(c.w, Math.round(r.x + r.w)), y1 = Math.min(c.h, Math.round(r.y + r.h));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px(c, x, y, rgb, a);
}

export function strokeRect(c: Canvas, r: XrayRect, rgb: Rgb, a = 1, t = 1): void {
  fill(c, { x: r.x, y: r.y, w: r.w, h: t }, rgb, a);
  fill(c, { x: r.x, y: r.y + r.h - t, w: r.w, h: t }, rgb, a);
  fill(c, { x: r.x, y: r.y + t, w: t, h: r.h - 2 * t }, rgb, a);
  fill(c, { x: r.x + r.w - t, y: r.y + t, w: t, h: r.h - 2 * t }, rgb, a);
}

/** A 1 px (or `t` px) DDA line. */
export function line(c: Canvas, x0: number, y0: number, x1: number, y1: number, rgb: Rgb, a = 1, t = 1): void {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  if (n > 8192) return;
  const h = (t - 1) >> 1;
  for (let s = 0; s <= n; s++) {
    const x = Math.round(x0 + ((x1 - x0) * s) / n), y = Math.round(y0 + ((y1 - y0) * s) / n);
    if (t === 1) px(c, x, y, rgb, a);
    else for (let j = -h; j < t - h; j++) for (let i = -h; i < t - h; i++) px(c, x + i, y + j, rgb, a);
  }
}

export function crosshair(c: Canvas, x: number, y: number, r: number, rgb: Rgb): void {
  line(c, x - r, y, x + r, y, rgb);
  line(c, x, y - r, x, y + r, rgb);
  strokeRect(c, { x: x - 1, y: y - 1, w: 3, h: 3 }, XRAY_INK.obsidian);
}

/** Nearest-neighbour blit of an RGBA image at integer scale `k`, honouring source alpha. */
export function blit(c: Canvas, src: Uint8Array, sw: number, sh: number, dx: number, dy: number, k = 1, a = 1): void {
  for (let y = 0; y < sh * k; y++) {
    const sy = (y / k) | 0;
    for (let x = 0; x < sw * k; x++) {
      const o = (sy * sw + ((x / k) | 0)) * 4;
      const sa = src[o + 3];
      if (sa) px(c, dx + x, dy + y, [src[o], src[o + 1], src[o + 2]], (a * sa) / 255);
    }
  }
}

/** Nearest-neighbour fit of `src` into `r` (aspect kept, centred). */
export function blitFit(c: Canvas, src: Uint8Array, sw: number, sh: number, r: XrayRect): void {
  const s = Math.min(r.w / sw, r.h / sh);
  const w = Math.max(1, Math.floor(sw * s)), h = Math.max(1, Math.floor(sh * s));
  const ox = r.x + ((r.w - w) >> 1), oy = r.y + ((r.h - h) >> 1);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(sh - 1, Math.floor(y / s));
    for (let x = 0; x < w; x++) {
      const o = (sy * sw + Math.min(sw - 1, Math.floor(x / s))) * 4;
      if (src[o + 3]) px(c, ox + x, oy + y, [src[o], src[o + 1], src[o + 2]], src[o + 3] / 255);
    }
  }
}

const GLYPHS = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,:-_+/|[]()$%@?!"\'#&=>< ');

/** Uppercase and fold every glyph the vector face lacks (em dash, middle dot...) to one it has. */
export function hudText(s: string): string {
  let out = '';
  for (const ch of s.toUpperCase().replace(/[—–·]/g, (m) => (m === '·' ? '/' : '-'))) out += GLYPHS.has(ch) ? ch : ' ';
  return out;
}

export function textWidth(s: string, cap: number): number {
  return measureVectorTextWidth(hudText(s), { capHeightPx: cap, weightFrac: 0.14, trackingFrac: 0.16 });
}

/** Crisp vector HUD text; returns its width. */
export function text(c: Canvas, s: string, x: number, y: number, rgb: Rgb, cap: number, a = 1): number {
  const t = hudText(s);
  const o = { capHeightPx: cap, weightFrac: 0.14, trackingFrac: 0.16, opacity: a };
  if (!c.clip) {
    drawVectorTextRgba(c.rgba, c.w, c.h, Math.round(x), Math.round(y), t, rgb, o);
  } else {
    // Clip by drawing into a scratch copy of the clip box.
    const k = c.clip;
    if (k.w <= 0 || k.h <= 0) return 0;
    const tmp = new Uint8Array(k.w * k.h * 4);
    for (let j = 0; j < k.h; j++) tmp.set(c.rgba.subarray(((k.y + j) * c.w + k.x) * 4, ((k.y + j) * c.w + k.x + k.w) * 4), j * k.w * 4);
    drawVectorTextRgba(tmp, k.w, k.h, Math.round(x - k.x), Math.round(y - k.y), t, rgb, o);
    for (let j = 0; j < k.h; j++) c.rgba.set(tmp.subarray(j * k.w * 4, (j + 1) * k.w * 4), ((k.y + j) * c.w + k.x) * 4);
  }
  return measureVectorTextWidth(t, o);
}

/** A labelled pane: obsidian ground, drafting grid, 1 px slate border, title tab. */
export function drawPane(c: Canvas, r: XrayRect, title: string, accent: Rgb): number {
  fill(c, r, XRAY_INK.obsidian);
  const g = Math.max(16, Math.round(Math.min(r.w, r.h) / 20));
  for (let x = r.x + g; x < r.x + r.w; x += g) fill(c, { x, y: r.y, w: 1, h: r.h }, XRAY_INK.ground);
  for (let y = r.y + g; y < r.y + r.h; y += g) fill(c, { x: r.x, y, w: r.w, h: 1 }, XRAY_INK.ground);
  strokeRect(c, r, XRAY_INK.slate);
  const cap = Math.max(7, Math.min(10, Math.round(r.w / 70)));
  const tw = textWidth(title, cap);
  fill(c, { x: r.x + 6, y: r.y + 6, w: tw + 14, h: cap + 9 }, XRAY_INK.ground);
  fill(c, { x: r.x + 6, y: r.y + 6, w: 3, h: cap + 9 }, accent);
  text(c, title, r.x + 14, r.y + 10, XRAY_INK.vellum, cap);
  return cap + 18;
}

let seal: { size: number; rgba: Uint8Array } | null = null;

/** The F03 Dividers seal at `size` px, ground keyed out to a disc (memoized). */
function sealRgba(size: number): Uint8Array {
  if (seal?.size === size) return seal.rgba;
  const rgba = renderSakugraDividersMarkRgba(size).slice();
  const r = size * 0.45;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if ((x + 0.5 - size / 2) ** 2 + (y + 0.5 - size / 2) ** 2 > r * r) rgba[(y * size + x) * 4 + 3] = 0;
  seal = { size, rgba };
  return rgba;
}

export const TYPE_IN_SEC = 1.2;

export interface PromptStripState {
  promptChars: number;
  litStages: number;
}

/**
 * The compact prompt strip: seal + monospace prompt typing in over the first 1.2 s on row one, pipeline
 * pills lighting brass -> vermilion -> cobalt along row two as `progress` runs 0..1.
 */
export function drawPromptStrip(c: Canvas, r: XrayRect, prompt: string, stages: readonly string[], t: number, progress: number): PromptStripState {
  fill(c, r, XRAY_INK.ground);
  fill(c, { x: r.x, y: r.y + r.h - 1, w: r.w, h: 1 }, XRAY_INK.vermilion);
  const ss = r.h - 14;
  blit(c, sealRgba(ss), ss, ss, r.x + 8, r.y + 7);
  const x0 = r.x + ss + 18;
  const full = hudText(prompt);
  const typed = Math.min(full.length, Math.floor((full.length * Math.max(0, t)) / TYPE_IN_SEC));
  const avail = r.x + r.w - x0 - 12;
  // Monospace-ish fit: shrink the cap so the whole prompt fits on one line.
  const cap = Math.max(6, Math.min(11, Math.floor(avail / (Math.max(1, full.length) * 0.9))));
  const row = r.y + Math.max(5, Math.round(r.h * 0.16));
  const w = text(c, '> ' + full.slice(0, typed), x0, row, XRAY_INK.vellum, cap);
  if (typed < full.length || Math.floor(t * 2) % 2 === 0) fill(c, { x: x0 + w + 3, y: row - 1, w: Math.max(2, cap >> 1), h: cap + 2 }, XRAY_INK.vermilion);
  const lit = Math.min(stages.length, Math.floor(Math.max(0, progress) * stages.length + 0.5) + (t > 0 ? 1 : 0));
  const pc = Math.max(6, Math.min(9, cap));
  const tones: Rgb[] = [XRAY_INK.brass, XRAY_INK.vermilion, XRAY_INK.cobalt];
  let px0 = x0;
  const py = r.y + r.h - pc - 12;
  stages.forEach((s, i) => {
    const label = `${String(i + 1).padStart(2, '0')} ${s}`;
    const pw = textWidth(label, pc) + 14;
    const on = i < lit;
    const tone = i === stages.length - 1 ? XRAY_INK.vermilion : tones[i % 3];
    if (on) fill(c, { x: px0, y: py, w: pw, h: pc + 8 }, tone);
    else strokeRect(c, { x: px0, y: py, w: pw, h: pc + 8 }, XRAY_INK.slate);
    text(c, label, px0 + 7, py + 4, on ? XRAY_INK.obsidian : XRAY_INK.dim, pc);
    if (i + 1 < stages.length) line(c, px0 + pw + 1, py + (pc + 8) / 2, px0 + pw + 7, py + (pc + 8) / 2, on ? tone : XRAY_INK.slate);
    px0 += pw + 8;
  });
  return { promptChars: typed, litStages: lit };
}

export interface ExplodedPlate {
  label: string;
  w: number;
  h: number;
  /** RGBA8 `w x h`; alpha 0 shows the card. */
  rgba: Uint8Array;
}

export const PLATE_SHEAR = 0.28;

export interface ExplodedLayout {
  /** Card rects (top-left, before shear) back to front. */
  plates: XrayRect[];
  labelX: number;
  cap: number;
}

/** Where `n` plates of aspect `aspect` (h/w) fan inside `r`, labels in a column on the right. */
const FAN = { dx: 0.42, dy: 0.3 } as const;

export function explodedLayout(r: XrayRect, n: number, aspect: number, labelW: number, cap: number): ExplodedLayout {
  const lw = labelW + 24;
  const fx = 1 + PLATE_SHEAR * aspect + (n - 1) * FAN.dx, fy = aspect * (1 + (n - 1) * FAN.dy);
  const pw = Math.max(8, Math.floor(Math.min((r.w - lw - 16) / fx, (r.h - 12) / fy)));
  const ph = Math.max(8, Math.floor(pw * aspect));
  const totW = pw * fx, totH = ph * (1 + (n - 1) * FAN.dy);
  const ox = r.x + 8 + Math.max(0, (r.w - lw - 16 - totW) / 2), oy = r.y + 6 + Math.max(0, (r.h - 12 - totH) / 2);
  const plates: XrayRect[] = [];
  for (let i = 0; i < n; i++) plates.push({ x: Math.round(ox + i * pw * FAN.dx), y: Math.round(oy + i * ph * FAN.dy), w: pw, h: ph });
  return { plates, labelX: Math.round(ox + totW + 14), cap };
}

/**
 * N translucent cards fanned along a diagonal 3D axis: each card is sheared `x' = x + y * 0.28`, gets a
 * drop shadow and a crisp 1 px vellum rim, and a leader line out to its label. Plate 0 is the back card.
 */
export function drawExplodedPlatesStack(c: Canvas, r: XrayRect, plates: readonly ExplodedPlate[], accent: Rgb = XRAY_INK.vermilion): ExplodedLayout {
  const aspect = plates[0] ? plates[0].h / plates[0].w : 1;
  // Labels take at most 36% of the width: the cap shrinks until the longest one fits.
  let cap = Math.max(6, Math.min(9, Math.round(r.w / 72)));
  const longest = (k: number): number => Math.max(0, ...plates.map((p) => textWidth(p.label, k)));
  while (cap > 5 && longest(cap) > r.w * 0.36) cap--;
  const L = explodedLayout(r, plates.length, aspect, longest(cap), cap);
  plates.forEach((p, i) => {
    const q = L.plates[i];
    const sx = (y: number): number => Math.round(y * PLATE_SHEAR);
    for (let y = 0; y < q.h; y++) fill(c, { x: q.x + sx(y) + 4, y: q.y + y + 5, w: q.w, h: 1 }, XRAY_INK.obsidian, 0.55);
    for (let y = 0; y < q.h; y++) {
      const sy = Math.min(p.h - 1, Math.floor((y * p.h) / q.h));
      const row = q.x + sx(y);
      for (let x = 0; x < q.w; x++) {
        const o = (sy * p.w + Math.min(p.w - 1, Math.floor((x * p.w) / q.w))) * 4;
        px(c, row + x, q.y + y, XRAY_INK.ground, 0.72);
        if (p.rgba[o + 3]) px(c, row + x, q.y + y, [p.rgba[o], p.rgba[o + 1], p.rgba[o + 2]], p.rgba[o + 3] / 255);
      }
    }
    const rim = i === plates.length - 1 ? accent : XRAY_INK.vellum;
    line(c, q.x, q.y, q.x + q.w - 1, q.y, rim, 0.9);
    line(c, q.x + sx(q.h - 1), q.y + q.h - 1, q.x + sx(q.h - 1) + q.w - 1, q.y + q.h - 1, rim, 0.9);
    line(c, q.x, q.y, q.x + sx(q.h - 1), q.y + q.h - 1, rim, 0.9);
    line(c, q.x + q.w - 1, q.y, q.x + q.w - 1 + sx(q.h - 1), q.y + q.h - 1, rim, 0.9);
    const ly = q.y + 2;
    line(c, q.x + q.w + 1, ly, L.labelX - 4, ly, XRAY_INK.dim, 0.8);
    fill(c, { x: L.labelX - 4, y: ly - 1, w: 3, h: 3 }, accent);
    text(c, p.label, L.labelX + 2, ly - (L.cap >> 1), i === plates.length - 1 ? XRAY_INK.vellum : XRAY_INK.dim, L.cap);
  });
  return L;
}

/** A semantic false-colour per part id (stable, no randomness). */
export function partColor(id: number): Rgb {
  if (id <= 0) return XRAY_INK.obsidian;
  const h = (Math.imul(id, 2654435761) >>> 0) / 4294967296;
  const pal: Rgb[] = [XRAY_INK.vermilion, XRAY_INK.cobalt, XRAY_INK.brass, [0x6f, 0xb3, 0x8e], [0xb4, 0x6c, 0xd6], [0xe8, 0x8a, 0x4f], [0x5c, 0xc8, 0xd8], XRAY_INK.vellum];
  return pal[Math.floor(h * pal.length)];
}
