/**
 * M6: review artifacts. 2-up plates at 12x to 14x on the Sakugra floor tones, contact
 * sheets, and the 8-facing ring GIF through the contracts encoder.
 */
import { describe, expect, it } from 'vitest';
import { DIRS_8, EMISSION_KIND, FLOOR_TONES, OCCLUSION_GROUP, PALETTES, RAMP_SPECS, hexToRgb, paletteRgb, sha256Hex, standardCamera, type FrameScene } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import {
  SAKUGRA_PIXEL,
  PLATE_ASPECT,
  RING_SLOTS,
  TRANSPARENT,
  contactSheet,
  decideStrokeModes,
  opaqueBox,
  plateCrop,
  plateSet,
  renderCell,
  renderPlate,
  renderSheet,
  ringCrop,
  ringDelays,
  ringGif,
  type CellResult,
} from '../src/index.ts';
import { attrs, capsuleWalk, mat, quad, scene, statue, walkJob } from './scenes.ts';

const golden = makeGolden(import.meta.url, './golden.review.json');
const cam = standardCamera(96);
const m = cam.metres_per_texel;
const look = SAKUGRA_PIXEL;
const G = RAMP_SPECS.hero;
const P = PALETTES.hero;
const rgb = paletteRgb(P);
const none = new Map<number, 'mesh' | 'stroke'>();
const X = (tx: number): number => (tx - 48) * m;
const Y = (ty: number): number => (80 - ty) * m;
const st = statue(G, 0.4);
const cell = (sc: FrameScene, dir: number): CellResult => renderCell(sc, cam, dir, look, G, decideStrokeModes([sc], cam, dir));
/** A slab from texel (x0, y0) to (x1, y1) exclusive, plus its 1 px outline. */
const slab = (x0: number, y0: number, x1: number, y1: number): CellResult => renderCell(scene((b) => quad(b, X(x0), Y(y1), X(x1), Y(y0), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'))), cam, 0, look, G, none);

describe('renderPlate: 2-up, tightly cropped, 12x to 14x, about 1.15 : 1', () => {
  it('scale is an integer from 12 to 14 (default 12)', () => {
    const a = cell(st, 0), b = cell(st, 1);
    expect(renderPlate(a, b, P).scale).toBe(12);
    for (const s of [12, 13, 14]) {
      const p = renderPlate(a, b, P, { scale: s });
      expect([p.width, p.height]).toEqual([2 * p.crop[2] * s, p.crop[3] * s]);
    }
    for (const s of [11, 15, 12.5, 0]) expect(() => renderPlate(a, b, P, { scale: s })).toThrow(/plate scale must be an integer 12..14/);
  });

  it('the aspect is 1.15 : 1 to within one texel of crop, whatever the figure\'s shape', () => {
    const figures: [CellResult, CellResult][] = [
      [cell(st, 0), cell(st, 1)],
      [cell(st, 2), cell(st, 6)],
      [slab(40, 40, 44, 44), slab(50, 50, 53, 53)], // tiny
      [slab(10, 40, 86, 50), slab(10, 40, 86, 50)], // wide
      [slab(44, 4, 52, 92), slab(44, 4, 52, 92)], // tall
      ...[0, 1, 2, 3].map((k): [CellResult, CellResult] => {
        const w = capsuleWalk(4);
        return [cell(w.scenes[k], 1), cell(w.scenes[k], 2)];
      }),
    ];
    for (const [a, b] of figures) {
      const p = renderPlate(a, b, P);
      const [, , cw, ch] = p.crop;
      expect(p.width / p.height).toBe((2 * cw) / ch);
      // the nearest integer crop: off by at most half a texel in width or in height
      expect(Math.abs(cw - (ch * PLATE_ASPECT) / 2) <= 0.5 || Math.abs(ch - (2 * cw) / PLATE_ASPECT) <= 0.5).toBe(true);
      expect(p.width / p.height).toBeGreaterThan(1.1);
      expect(p.width / p.height).toBeLessThan(1.2);
    }
  });

  it('the crop holds both figures with the pad, and is tight: it cannot shrink in both directions', () => {
    for (const pad of [0, 2, 5]) {
      const a = cell(st, 0), b = cell(st, 3);
      const [x, y, w, h] = plateCrop(a, b, pad);
      const ba = opaqueBox(a)!, bb = opaqueBox(b)!;
      const u = [Math.min(ba[0], bb[0]), Math.min(ba[1], bb[1]), Math.max(ba[2], bb[2]), Math.max(ba[3], bb[3])];
      expect(x).toBeLessThanOrEqual(u[0] - pad);
      expect(y).toBeLessThanOrEqual(u[1] - pad);
      expect(x + w - 1).toBeGreaterThanOrEqual(u[2] + pad);
      expect(y + h - 1).toBeGreaterThanOrEqual(u[3] + pad);
      expect(w === u[2] - u[0] + 1 + 2 * pad || h === u[3] - u[1] + 1 + 2 * pad).toBe(true);
    }
    // empty cells fall back to the whole cell
    const empty = renderCell(scene(() => {}), cam, 0, look, G, none);
    expect(opaqueBox(empty)).toBe(null);
    expect(plateCrop(empty, empty, 0).slice(2)).toEqual([96, 167]);
  });

  it('every plate pixel is the floor or the texel it enlarges; emission is drawn over diffuse', () => {
    const glow = scene((b) => {
      quad(b, X(40), Y(60), X(56), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'));
      b.emission(EMISSION_KIND.point_glow, [X(48.5), Y(45.5), 0.1], [0, 0, 0], 1, 5, 1, mat('heaven_gold'));
    });
    const a = cell(glow, 0), b = cell(st, 1);
    for (const emission of [true, false]) {
      const p = renderPlate(a, b, P, { scale: 13, floor: '535047', emission });
      const fl = hexToRgb('535047');
      let lit = 0;
      for (let py = 0; py < p.height; py += 5) {
        for (let px = 0; px < p.width; px += 3) {
          const right = px >= p.width / 2;
          const c = right ? b : a;
          const tx = p.crop[0] + Math.floor((px - (right ? p.width / 2 : 0)) / 13), ty = p.crop[1] + Math.floor(py / 13);
          let want = [...fl];
          if (tx >= 0 && ty >= 0 && tx < 96 && ty < 96) {
            let i = c.index[ty * 96 + tx];
            if (emission && c.emission[ty * 96 + tx] !== TRANSPARENT) {
              i = c.emission[ty * 96 + tx];
              lit++;
            }
            if (i !== TRANSPARENT) want = [rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]];
          }
          const o = (py * p.width + px) * 4;
          if (p.rgba[o] !== want[0] || p.rgba[o + 1] !== want[1] || p.rgba[o + 2] !== want[2] || p.rgba[o + 3] !== 255) throw new Error(`plate pixel ${px},${py} is wrong`);
        }
      }
      expect(lit > 0).toBe(emission);
    }
  });

  it('plateSet: the same plate on the three floor tones, darkest first; only floor pixels differ', () => {
    const set = plateSet(cell(st, 0), cell(st, 1), P, { scale: 12 });
    expect(set.map((p) => p.floor)).toEqual(['20211d', '33302c', '535047']);
    expect(set.map((p) => p.floor)).toEqual([...FLOOR_TONES]);
    expect(new Set(set.map((p) => p.crop.join())).size).toBe(1);
    const f0 = hexToRgb(set[0].floor), f1 = hexToRgb(set[1].floor);
    let figure = 0;
    for (let o = 0; o < set[0].rgba.length; o += 4) {
      const same = set[0].rgba[o] === set[1].rgba[o] && set[0].rgba[o + 1] === set[1].rgba[o + 1] && set[0].rgba[o + 2] === set[1].rgba[o + 2];
      if (same) figure++;
      else expect([[...set[0].rgba.subarray(o, o + 3)], [...set[1].rgba.subarray(o, o + 3)]]).toEqual([f0, f1]);
    }
    expect(figure).toBeGreaterThan(20000);
    set.forEach((p) => golden(`plate/statue/01/${p.floor}`, sha256Hex(p.rgba)));
  });

  it('refuses cells of different sizes and a floor that is not rrggbb', () => {
    const small = renderCell(st, standardCamera(48), 0, look, G, none);
    expect(() => renderPlate(cell(st, 0), small, P)).toThrow(/differ in size/);
    expect(() => renderPlate(cell(st, 0), cell(st, 1), P, { floor: '#33302c' })).toThrow(/not rrggbb/);
  });
});

describe('contactSheet', () => {
  it('lays cells out in rows at one scale, with gaps and holes in the floor colour', () => {
    const a = cell(st, 0);
    const s = contactSheet([[a, null, a], [a]], P, { scale: 2, gap: 1, floor: '20211d', crop: [20, 0, 56, 90] });
    expect([s.width, s.height]).toEqual([(3 * 56 + 4) * 2, (2 * 90 + 3) * 2]);
    const fl = hexToRgb('20211d');
    const px = (x: number, y: number): number[] => [...s.rgba.subarray((y * s.width + x) * 4, (y * s.width + x) * 4 + 3)];
    // the hole and the gap are floor
    for (let y = 2; y < 182; y += 7) for (let x = (1 + 56 + 1) * 2; x < (1 + 56 + 1 + 56) * 2; x += 5) expect(px(x, y)).toEqual(fl);
    for (let x = 0; x < s.width; x += 3) expect(px(x, 0)).toEqual(fl);
    // first and third cells are the same picture
    for (let y = 2; y < 182; y += 3) for (let x = 0; x < 112; x += 3) expect(px(2 + x, y)).toEqual(px((1 + 56 + 1 + 56 + 1) * 2 + x, y));
    expect(() => contactSheet([[null]], P)).toThrow(/no cells/);
    expect(() => contactSheet([[a]], P, { scale: 1.5 })).toThrow(/positive integer/);
  });
});

/** Minimal GIF89a reader for the encoder's output: global table, per-frame delays and indices. */
function readGif(g: Uint8Array): { width: number; height: number; table: Uint8Array; loop: number | null; frames: { delay_cs: number; indices: Uint8Array }[] } {
  expect(String.fromCharCode(...g.subarray(0, 6))).toBe('GIF89a');
  const width = g[6] | (g[7] << 8), height = g[8] | (g[9] << 8);
  const tableSize = 2 << (g[10] & 7);
  const table = g.subarray(13, 13 + tableSize * 3);
  let o = 13 + tableSize * 3;
  const frames: { delay_cs: number; indices: Uint8Array }[] = [];
  let delay = 0;
  let loop: number | null = null;
  const blocks = (): Uint8Array => {
    const out: number[] = [];
    while (g[o] !== 0) {
      for (let i = 0; i < g[o]; i++) out.push(g[o + 1 + i]);
      o += g[o] + 1;
    }
    o++;
    return Uint8Array.from(out);
  };
  while (g[o] !== 0x3b) {
    if (g[o] === 0x21 && g[o + 1] === 0xf9) {
      delay = g[o + 4] | (g[o + 5] << 8);
      o += 8;
    } else if (g[o] === 0x21) {
      o += 2;
      const b = blocks();
      if (String.fromCharCode(...b.subarray(0, 11)) === 'NETSCAPE2.0') loop = b[12] | (b[13] << 8);
    } else if (g[o] === 0x2c) {
      const w = g[o + 5] | (g[o + 6] << 8), h = g[o + 7] | (g[o + 8] << 8);
      o += 10;
      const minCode = g[o++];
      const data = blocks();
      // LZW
      const clear = 1 << minCode, eoi = clear + 1;
      let size = minCode + 1, next = eoi + 1;
      let dict: number[][] = [];
      const reset = (): void => {
        dict = [];
        for (let i = 0; i < clear; i++) dict.push([i]);
        dict.push([], []);
        size = minCode + 1;
        next = eoi + 1;
      };
      reset();
      const out = new Uint8Array(w * h);
      let n = 0, acc = 0, nb = 0, prev: number[] | null = null;
      for (let i = 0; i < data.length; ) {
        while (nb < size && i < data.length) {
          acc |= data[i++] << nb;
          nb += 8;
        }
        const code = acc & ((1 << size) - 1);
        acc >>>= size;
        nb -= size;
        if (code === clear) {
          reset();
          prev = null;
          continue;
        }
        if (code === eoi) break;
        const entry: number[] = code < dict.length ? dict[code] : [...prev!, prev![0]];
        for (const v of entry) out[n++] = v;
        if (prev) {
          dict.push([...prev, entry[0]]);
          next++;
          if (next === 1 << size && size < 12) size++;
        }
        prev = entry;
      }
      expect(n).toBe(w * h);
      frames.push({ delay_cs: delay, indices: out });
    } else throw new Error(`unexpected GIF block 0x${g[o].toString(16)} at ${o}`);
  }
  return { width, height, table, loop, frames };
}

describe('ringGif: the eight facings as a compass, through the contracts GIF encoder', () => {
  const w = capsuleWalk(4);
  const job = walkJob(w);
  const sheet = renderSheet(job);
  const timing = { base_tick_ms: job.base_tick_ms, rel_durations: job.rel_durations };

  it('compass slots: n on top, s at the bottom, e on the right, w on the left, centre empty', () => {
    const where = Object.fromEntries(DIRS_8.map((d, i) => [d, RING_SLOTS[i]]));
    expect(where).toEqual({ n: [1, 0], ne: [2, 0], e: [2, 1], se: [2, 2], s: [1, 2], sw: [0, 2], w: [0, 1], nw: [0, 0] });
    expect(new Set(RING_SLOTS.map((s) => s.join())).size).toBe(8);
    expect(RING_SLOTS.some((s) => s[0] === 1 && s[1] === 1)).toBe(false);
  });

  it('one frame per key, delays from the clip timing, and every pixel is the cell texel it stands for', () => {
    const scale = 2;
    const gif = ringGif(sheet.cells, P, timing, { scale });
    const r = readGif(gif);
    const [cx, cy, cw, ch] = ringCrop(sheet.cells);
    expect([r.width, r.height]).toEqual([3 * cw * scale, 3 * ch * scale]);
    expect(r.loop).toBe(0);
    expect(r.frames.map((f) => f.delay_cs)).toEqual(ringDelays(timing));
    expect(ringDelays({ base_tick_ms: 100, rel_durations: [1, 1.5, 0.04] })).toEqual([10, 15, 2]);
    // colour table: the palette, then the floor
    expect([...r.table.subarray(0, rgb.length)]).toEqual([...rgb]);
    const floorIndex = P.colors.length;
    expect([...r.table.subarray(floorIndex * 3, floorIndex * 3 + 3)]).toEqual(hexToRgb(FLOOR_TONES[1]));
    expect(r.frames).toHaveLength(4);
    r.frames.forEach((f, key) => {
      let drawn = 0;
      for (let py = 0; py < r.height; py++) {
        for (let px = 0; px < r.width; px++) {
          const sx = Math.floor(px / (cw * scale)), sy = Math.floor(py / (ch * scale));
          const row = RING_SLOTS.findIndex((s) => s[0] === sx && s[1] === sy);
          let want = floorIndex;
          if (row >= 0) {
            const c = sheet.cells[row][key];
            const k = (cy + Math.floor((py % (ch * scale)) / scale)) * 96 + cx + Math.floor((px % (cw * scale)) / scale);
            const i = c.emission[k] !== TRANSPARENT ? c.emission[k] : c.index[k];
            if (i !== TRANSPARENT) {
              want = i;
              drawn++;
            }
          }
          if (f.indices[py * r.width + px] !== want) throw new Error(`frame ${key} pixel ${px},${py}: ${f.indices[py * r.width + px]} != ${want}`);
        }
      }
      expect(drawn).toBeGreaterThan(8 * 400 * scale * scale);
    });
  });

  it('the crop holds every figure of the sheet and stays inside the cell', () => {
    const [cx, cy, cw, ch] = ringCrop(sheet.cells, 2);
    for (const row of sheet.cells) {
      for (const c of row) {
        const b = opaqueBox(c)!;
        expect(b[0] >= cx && b[1] >= cy && b[2] < cx + cw && b[3] < cy + ch).toBe(true);
      }
    }
    expect(cx >= 0 && cy >= 0 && cx + cw <= 96 && cy + ch <= 96).toBe(true);
    expect(ringCrop(sheet.cells, 0)[2]).toBeLessThan(cw);
  });

  it('is deterministic and pinned; floor, scale and layout change the bytes', () => {
    const a = ringGif(sheet.cells, P, timing);
    expect(sha256Hex(ringGif(renderSheet(job).cells, P, timing))).toBe(sha256Hex(a));
    golden('ring/walk4/ring', sha256Hex(a));
    const turn = ringGif(sheet.cells, P, timing, { layout: 'turn', scale: 4 });
    golden('ring/walk4/turn', sha256Hex(turn));
    expect(sha256Hex(ringGif(sheet.cells, P, timing, { floor: '20211d' }))).not.toBe(sha256Hex(a));
    expect(ringGif(sheet.cells, P, timing, { scale: 3 }).length).toBeGreaterThan(a.length);
  });

  it('layout turn: one panel, eight frames in DIRS_8 order on one key', () => {
    const r = readGif(ringGif(sheet.cells, P, timing, { layout: 'turn', scale: 1, key: 2, turn_delay_cs: 9, emission: false }));
    const [cx, cy, cw, ch] = ringCrop(sheet.cells, 2, false);
    expect([r.width, r.height, r.frames.length]).toEqual([cw, ch, 8]);
    expect(r.frames.every((f) => f.delay_cs === 9)).toBe(true);
    r.frames.forEach((f, row) => {
      const c = sheet.cells[row][2];
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const i = c.index[(cy + y) * 96 + cx + x];
        if (f.indices[y * cw + x] !== (i === TRANSPARENT ? P.colors.length : i)) throw new Error(`turn frame ${row} pixel ${x},${y}`);
      }
    });
  });

  it('refuses a sheet that is not 8 rows, ragged rows, wrong timing, bad scale, bad key', () => {
    expect(() => ringGif(sheet.cells.slice(0, 7), P, timing)).toThrow(/needs 8 rows/);
    expect(() => ringGif([...sheet.cells.slice(0, 7), sheet.cells[7].slice(0, 3)], P, timing)).toThrow(/same number of keys/);
    expect(() => ringGif(sheet.cells, P, { base_tick_ms: 80, rel_durations: [1, 1] })).toThrow(/2 durations for 4 keys/);
    expect(() => ringGif(sheet.cells, P, timing, { scale: 0 })).toThrow(/positive integer/);
    expect(() => ringGif(sheet.cells, P, timing, { layout: 'turn', key: 4 })).toThrow(/key 4/);
    expect(() => ringGif(sheet.cells, P, timing, { floor: 'nope' })).toThrow(/not rrggbb/);
  });
});
