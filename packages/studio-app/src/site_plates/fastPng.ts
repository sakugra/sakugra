/**
 * Deterministic, size-optimised PNG encoder for baked site assets (node:zlib deflate level 9).
 *
 * Candidates, smallest wins (ties keep the earlier one, so output is a pure function of the pixels):
 *  1. truecolor (RGB when fully opaque, else RGBA) with per-row adaptive filters 0..4 (min sum of |residual|);
 *  2. exact palette (colour type 3 + tRNS) when the image has <= 256 distinct RGBA colours;
 *  3. optional lossy palettes (median cut to 256..16 colours, no dither) only when `minPsnrDb` is set
 *     and PSNR over all channels stays >= it.
 * IHDR + PLTE/tRNS + one IDAT + IEND only: no timestamps, gamma or text chunks.
 */
import { constants, crc32, deflateSync } from 'node:zlib';

const SIG = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, body.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  dv.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
  return out;
}

function assemble(width: number, height: number, ctype: number, idat: Uint8Array, plte?: Uint8Array, trns?: Uint8Array): Uint8Array {
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = ctype;
  const parts = [SIG, chunk('IHDR', ihdr)];
  if (plte) parts.push(chunk('PLTE', plte));
  if (trns && trns.length) parts.push(chunk('tRNS', trns));
  parts.push(chunk('IDAT', idat), chunk('IEND', new Uint8Array(0)));
  return Buffer.concat(parts);
}

/** Level-9 deflate with the default and FILTERED strategies; keeps the smaller (default on ties). */
function deflate(raw: Uint8Array): Uint8Array {
  const a = deflateSync(raw, { level: 9, memLevel: 9 });
  const b = deflateSync(raw, { level: 9, memLevel: 9, strategy: constants.Z_FILTERED });
  return b.length < a.length ? b : a;
}

/** Filter `rows` (height x stride, bpp bytes per pixel); adaptive picks the min-sum-abs filter per row. */
function filterRows(px: Uint8Array, height: number, stride: number, bpp: number, adaptive: boolean): Uint8Array {
  const raw = new Uint8Array((stride + 1) * height);
  const cand = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const ro = y * stride;
    const po = ro - stride;
    const wo = y * (stride + 1);
    let bestF = 0;
    let bestSum = Infinity;
    for (let f = 0; f <= (adaptive ? 4 : 0); f++) {
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const v = px[ro + x];
        const a = x >= bpp ? px[ro + x - bpp] : 0;
        const b = y > 0 ? px[po + x] : 0;
        const c = x >= bpp && y > 0 ? px[po + x - bpp] : 0;
        let p = v;
        if (f === 1) p = v - a;
        else if (f === 2) p = v - b;
        else if (f === 3) p = v - ((a + b) >> 1);
        else if (f === 4) {
          const q = a + b - c;
          const pa = Math.abs(q - a);
          const pb = Math.abs(q - b);
          const pc = Math.abs(q - c);
          p = v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
        p &= 255;
        sum += p < 128 ? p : 256 - p;
      }
      if (sum < bestSum) {
        bestSum = sum;
        bestF = f;
      }
    }
    // Re-run the winning filter into the output row.
    raw[wo] = bestF;
    for (let x = 0; x < stride; x++) {
      const v = px[ro + x];
      const a = x >= bpp ? px[ro + x - bpp] : 0;
      const b = y > 0 ? px[po + x] : 0;
      const c = x >= bpp && y > 0 ? px[po + x - bpp] : 0;
      let p = v;
      if (bestF === 1) p = v - a;
      else if (bestF === 2) p = v - b;
      else if (bestF === 3) p = v - ((a + b) >> 1);
      else if (bestF === 4) {
        const q = a + b - c;
        const pa = Math.abs(q - a);
        const pb = Math.abs(q - b);
        const pc = Math.abs(q - c);
        p = v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      cand[x] = p;
    }
    raw.set(cand, wo + 1);
  }
  return raw;
}

function truecolor(width: number, height: number, rgba: Uint8Array, opaque: boolean): Uint8Array {
  const bpp = opaque ? 3 : 4;
  let px = rgba;
  if (opaque) {
    px = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      px[j] = rgba[i];
      px[j + 1] = rgba[i + 1];
      px[j + 2] = rgba[i + 2];
    }
  }
  return assemble(width, height, opaque ? 2 : 6, deflate(filterRows(px, height, width * bpp, bpp, true)));
}

/** Indexed PNG from a palette of packed RGBA (0xRRGGBBAA) and per-pixel indices. */
function indexed(width: number, height: number, pal: readonly number[], idx: Uint8Array): Uint8Array {
  // Translucent entries first so tRNS stays short; stable order keeps it deterministic.
  const order = pal.map((c, i) => i).sort((a, b) => ((pal[a] & 255) === 255 ? 1 : 0) - ((pal[b] & 255) === 255 ? 1 : 0) || a - b);
  const remap = new Uint8Array(pal.length);
  order.forEach((old, neu) => (remap[old] = neu));
  const plte = new Uint8Array(pal.length * 3);
  let nT = 0;
  order.forEach((old, k) => {
    const c = pal[old];
    plte[k * 3] = c >>> 24;
    plte[k * 3 + 1] = (c >>> 16) & 255;
    plte[k * 3 + 2] = (c >>> 8) & 255;
    if ((c & 255) !== 255) nT = k + 1;
  });
  const trns = new Uint8Array(nT);
  for (let k = 0; k < nT; k++) trns[k] = pal[order[k]] & 255;
  const px = new Uint8Array(idx.length);
  for (let i = 0; i < idx.length; i++) px[i] = remap[idx[i]];
  // Palette data: try filter 0 and adaptive, keep the smaller deflate stream.
  const a = deflate(filterRows(px, height, width, 1, false));
  const b = deflate(filterRows(px, height, width, 1, true));
  return assemble(width, height, 3, b.length < a.length ? b : a, plte, trns);
}

const pack = (rgba: Uint8Array, i: number): number => ((rgba[i] << 24) | (rgba[i + 1] << 16) | (rgba[i + 2] << 8) | rgba[i + 3]) >>> 0;

/** Deterministic median-cut palette (<= 256) over the unique colours, weighted by pixel count. */
function medianCut(counts: Map<number, number>, maxColors: number): number[] {
  const cols = [...counts.keys()].sort((a, b) => a - b);
  type Box = number[];
  const boxes: Box[] = [cols];
  const chan = (c: number, k: number): number => (c >>> (24 - 8 * k)) & 255;
  while (boxes.length < maxColors) {
    let bi = -1;
    let bk = 0;
    let bScore = 0;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.length < 2) continue;
      let w = 0;
      for (const c of box) w += counts.get(c)!;
      for (let k = 0; k < 4; k++) {
        let lo = 255;
        let hi = 0;
        for (const c of box) {
          const v = chan(c, k);
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        const score = (hi - lo) * Math.sqrt(w);
        if (score > bScore) {
          bScore = score;
          bi = i;
          bk = k;
        }
      }
    }
    if (bi < 0) break;
    const box = boxes[bi].slice().sort((a, b) => chan(a, bk) - chan(b, bk) || a - b);
    let total = 0;
    for (const c of box) total += counts.get(c)!;
    let acc = 0;
    let cut = 1;
    for (let i = 0; i < box.length - 1; i++) {
      acc += counts.get(box[i])!;
      cut = i + 1;
      if (acc * 2 >= total) break;
    }
    boxes.splice(bi, 1, box.slice(0, cut), box.slice(cut));
  }
  return boxes.map((box) => {
    const s = [0, 0, 0, 0];
    let w = 0;
    for (const c of box) {
      const n = counts.get(c)!;
      w += n;
      for (let k = 0; k < 4; k++) s[k] += chan(c, k) * n;
    }
    return ((Math.round(s[0] / w) << 24) | (Math.round(s[1] / w) << 16) | (Math.round(s[2] / w) << 8) | Math.round(s[3] / w)) >>> 0;
  });
}

export interface FastPngResult {
  png: Uint8Array;
  mode: 'rgb' | 'rgba' | 'palette' | 'palette-lossy';
  /** Infinity when lossless. */
  psnrDb: number;
}

export function encodeFastPngDetailed(width: number, height: number, rgba: Uint8Array, opts: { minPsnrDb?: number } = {}): FastPngResult {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || rgba.length !== width * height * 4) {
    throw new Error('encodeFastPng: size mismatch');
  }
  const n = width * height;
  let opaque = true;
  const counts = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    const c = pack(rgba, i * 4);
    if ((c & 255) !== 255) opaque = false;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best: FastPngResult = { png: truecolor(width, height, rgba, opaque), mode: opaque ? 'rgb' : 'rgba', psnrDb: Infinity };

  if (counts.size <= 256) {
    const pal = [...counts.keys()].sort((a, b) => a - b);
    const at = new Map(pal.map((c, i) => [c, i]));
    const idx = new Uint8Array(n);
    for (let i = 0; i < n; i++) idx[i] = at.get(pack(rgba, i * 4))!;
    const png = indexed(width, height, pal, idx);
    if (png.length < best.png.length) best = { png, mode: 'palette', psnrDb: Infinity };
  }
  // Smaller palettes only lose PSNR, so the ladder stops at the first rung under the floor.
  const floor = opts.minPsnrDb;
  for (const maxColors of floor === undefined ? [] : [256, 128, 64, 32, 16]) {
    if (maxColors >= counts.size) continue;
    const pal = medianCut(counts, maxColors);
    const nearest = new Map<number, number>();
    let se = 0;
    for (const [c, cnt] of counts) {
      let bi = 0;
      let bd = Infinity;
      for (let k = 0; k < pal.length; k++) {
        const p = pal[k];
        const d0 = (c >>> 24) - (p >>> 24);
        const d1 = ((c >>> 16) & 255) - ((p >>> 16) & 255);
        const d2 = ((c >>> 8) & 255) - ((p >>> 8) & 255);
        const d3 = (c & 255) - (p & 255);
        const d = d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3;
        if (d < bd) {
          bd = d;
          bi = k;
        }
      }
      nearest.set(c, bi);
      se += bd * cnt;
    }
    const mse = se / (n * (opaque ? 3 : 4));
    const psnrDb = mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
    if (psnrDb < floor!) break;
    const idx = new Uint8Array(n);
    for (let i = 0; i < n; i++) idx[i] = nearest.get(pack(rgba, i * 4))!;
    const png = indexed(width, height, pal, idx);
    if (png.length < best.png.length) best = { png, mode: 'palette-lossy', psnrDb };
  }
  return best;
}

export const encodeFastPng = (width: number, height: number, rgba: Uint8Array, opts: { minPsnrDb?: number } = {}): Uint8Array =>
  encodeFastPngDetailed(width, height, rgba, opts).png;
