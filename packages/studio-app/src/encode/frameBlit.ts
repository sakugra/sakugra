/**
 * Shared, import-free pixel helpers for the reel drivers and frame workers (RGBA8 / rgb24 buffers, row-major):
 * channel conversion, solid canvases, row blits and per-reel type-box unions. Pure and browser-safe.
 */

/** RGBA -> rgb24 (drops alpha). */
export function rgbaToRgb(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array((rgba.length / 4) * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    out[j] = rgba[i];
    out[j + 1] = rgba[i + 1];
    out[j + 2] = rgba[i + 2];
  }
  return out;
}

/** rgb24 -> opaque RGBA. */
export function rgbToRgba(rgb: Uint8Array): Uint8Array {
  const out = new Uint8Array((rgb.length / 3) * 4);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) { out[j] = rgb[i]; out[j + 1] = rgb[i + 1]; out[j + 2] = rgb[i + 2]; out[j + 3] = 255; }
  return out;
}

/** Opaque `w` x `h` RGBA canvas filled with `rgb`. */
export function rgbaCanvas(w: number, h: number, rgb: readonly [number, number, number]): Uint8Array {
  const o = new Uint8Array(w * h * 4);
  for (let k = 0; k < o.length; k += 4) { o[k] = rgb[0]; o[k + 1] = rgb[1]; o[k + 2] = rgb[2]; o[k + 3] = 255; }
  return o;
}

/** Copy an `sw` x `sh` RGBA image into a `dw`-wide RGBA canvas at (`dx`, `dy`), row by row (no clipping). */
export function blitRgba(dst: Uint8Array, dw: number, src: Uint8Array, sw: number, sh: number, dx: number, dy: number): void {
  for (let y = 0; y < sh; y++) dst.set(src.subarray(y * sw * 4, (y + 1) * sw * 4), ((dy + y) * dw + dx) * 4);
}

export interface IdBox { id: string; x0: number; y0: number; x1: number; y1: number }

/** Grow `into` by `boxes`: each id keeps the union rectangle of every box seen with that id. */
export function unionBoxes<B extends IdBox>(into: Map<string, B>, boxes: readonly B[]): void {
  for (const b of boxes) {
    const u = into.get(b.id);
    into.set(b.id, u ? ({ id: b.id, x0: Math.min(u.x0, b.x0), y0: Math.min(u.y0, b.y0), x1: Math.max(u.x1, b.x1), y1: Math.max(u.y1, b.y1) } as B) : b);
  }
}
