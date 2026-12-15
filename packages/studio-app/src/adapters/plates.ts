/**
 * ADAPTER: enlarged true-pixel views and 2-up comparison plates.
 *
 * Native: `renderPlate` (the 2-up plate: both panels on one shared crop, 12x to 14x, over a
 * Sakugra floor tone), `contactSheet` (one or many cells at any integer scale) and
 * `opaqueBox` of `@sakugra/pixel-renderer`.
 * The renderer draws plates from indexed cells. The A/B deck compares a cell that is on the
 * bench with one pinned earlier or read back from a PNG on disk, which the page holds as
 * RGBA, so `indexedCell` turns RGBA back into palette indices first. That is exact (every
 * exported texel is a palette colour) and it throws on a colour that is not on the palette.
 * Such cells carry the diffuse layer only, so plates built from them are drawn with the
 * emission overlay off. Pure, no Node or DOM imports.
 */
import { FLOOR_TONES, hexToRgb, type PaletteSpec } from '@sakugra/contracts';
import { PLATE_SCALE_MAX, PLATE_SCALE_MIN, TRANSPARENT, contactSheet, opaqueBox, renderPlate, type CellResult } from '@sakugra/pixel-renderer';

export const PLATES_SOURCE = 'pixel-renderer renderPlate and contactSheet';
export const PLATE_SCALE_DEFAULT = PLATE_SCALE_MIN;
/** The scales `renderPlate` accepts. */
export const PLATE_SCALES: number[] = Array.from({ length: PLATE_SCALE_MAX - PLATE_SCALE_MIN + 1 }, (_, i) => PLATE_SCALE_MIN + i);
export { FLOOR_TONES };

export interface Rgba {
  w: number;
  h: number;
  rgba: Uint8Array;
}

/** A palette given as rrggbb strings, as the kernel sends it to the page. */
export function paletteOf(colors: readonly string[], id = 'page'): PaletteSpec {
  return { id, colors: [...colors] } as PaletteSpec;
}

/**
 * An indexed cell holding the diffuse layer of an RGBA cell. Only `index` carries data: the
 * emission layer is empty and the per-texel buffers of the kernel (coverage, depth, normals)
 * are zero, so use the result for plates and enlargements, never for inspection.
 */
export function indexedCell(im: Rgba, palette: PaletteSpec): CellResult {
  if (im.rgba.length !== im.w * im.h * 4) throw new Error('indexedCell: rgba length does not match w x h');
  const lookup = new Map<number, number>();
  palette.colors.forEach((hex, i) => {
    const [r, g, b] = hexToRgb(hex);
    const key = (r << 16) | (g << 8) | b;
    if (!lookup.has(key)) lookup.set(key, i);
  });
  const n = im.w * im.h;
  const index = new Uint8Array(n).fill(TRANSPARENT);
  for (let k = 0; k < n; k++) {
    const a = im.rgba[k * 4 + 3];
    if (a === 0) continue;
    const i = a === 255 ? lookup.get((im.rgba[k * 4] << 16) | (im.rgba[k * 4 + 1] << 8) | im.rgba[k * 4 + 2]) : undefined;
    if (i === undefined) throw new Error(`indexedCell: texel ${k % im.w},${Math.floor(k / im.w)} is not a colour of palette ${palette.id}`);
    index[k] = i;
  }
  return {
    w: im.w,
    h: im.h,
    index,
    emission: new Uint8Array(n).fill(TRANSPARENT),
    normal: new Uint8Array(n * 3),
    kind: new Uint8Array(n),
    part: new Int32Array(n).fill(-1),
    group: new Uint8Array(n),
    material: new Uint8Array(n),
    coverage: new Uint8Array(n),
    depth: new Float64Array(n),
    rawNormal: new Float64Array(n * 3),
    shade: new Uint8Array(n),
    inkPairs: {},
    anchors: {},
  };
}

/** The crop of the enlarged focus view: the diffuse figure plus `pad` texels, clipped to the cell; the whole cell when it is empty. */
export function focusCrop(cell: CellResult, pad = 2): [number, number, number, number] {
  const b = opaqueBox(cell, false);
  if (!b) return [0, 0, cell.w, cell.h];
  const x0 = Math.max(0, b[0] - pad), y0 = Math.max(0, b[1] - pad);
  const x1 = Math.min(cell.w - 1, b[2] + pad), y1 = Math.min(cell.h - 1, b[3] + pad);
  return [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

export interface Enlarged extends Rgba {
  scale: number;
  /** Texel rectangle [x, y, w, h] shown. */
  crop: [number, number, number, number];
}

/** One cell's diffuse layer enlarged over a floor tone, cropped to the figure (`contactSheet` of one cell). */
export function enlargeCell(cell: CellResult, palette: PaletteSpec, scale: number, floor: string = FLOOR_TONES[1]): Enlarged {
  if (!Number.isInteger(scale) || scale < 1 || scale > 32) throw new Error('enlarge: scale must be an integer 1..32');
  const p = contactSheet([[cell]], palette, { scale, floor, crop: focusCrop(cell), emission: false });
  return { w: p.width, h: p.height, rgba: p.rgba, scale: p.scale, crop: p.crop };
}

export interface Plate2up extends Enlarged {
  /** x offset of the right panel, output pixels. */
  right_x: number;
}

/** The 2-up plate of two cells' diffuse layers: A on the left, B on the right, one shared crop (`renderPlate`). */
export function plate2up(a: CellResult, b: CellResult, palette: PaletteSpec, opts: { scale?: number; floor?: string } = {}): Plate2up {
  const p = renderPlate(a, b, palette, { scale: opts.scale ?? PLATE_SCALE_DEFAULT, floor: opts.floor ?? FLOOR_TONES[1], emission: false });
  return { w: p.width, h: p.height, rgba: p.rgba, scale: p.scale, crop: p.crop, right_x: p.crop[2] * p.scale };
}

/** Count of texels that differ between two cells of the same size (RGBA compare), or -1 when the sizes differ. */
export function diffCount(a: Rgba, b: Rgba): number {
  if (a.w !== b.w || a.h !== b.h) return -1;
  let n = 0;
  for (let k = 0; k < a.w * a.h; k++) {
    const i = k * 4;
    if (a.rgba[i] !== b.rgba[i] || a.rgba[i + 1] !== b.rgba[i + 1] || a.rgba[i + 2] !== b.rgba[i + 2] || a.rgba[i + 3] !== b.rgba[i + 3]) n++;
  }
  return n;
}
