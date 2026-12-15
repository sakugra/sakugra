import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import * as c from '../src/index.ts';
import { makeGolden } from './golden.ts';

const golden = makeGolden(import.meta.url, './golden.codecs.json');

describe('xoshiro128**', () => {
  it('matches the reference sequence for state {1,2,3,4}', () => {
    const r = c.Xoshiro128.fromState(1, 2, 3, 4);
    expect([r.nextU32(), r.nextU32(), r.nextU32(), r.nextU32()]).toEqual([11520, 0, 5927040, 70819200]);
  });
  it('is reproducible from a seed, in range, and unbiased enough', () => {
    const a = new c.Xoshiro128(123);
    const b = new c.Xoshiro128(123);
    const bins = new Array(10).fill(0);
    for (let i = 0; i < 20000; i++) {
      const x = a.nextFloat();
      expect(x).toBe(b.nextFloat());
      expect(x >= 0 && x < 1).toBe(true);
      bins[a.nextInt(10)]++;
      b.nextInt(10);
    }
    for (const n of bins) expect(Math.abs(n - 2000)).toBeLessThan(250);
    expect(() => c.Xoshiro128.fromState(0, 0, 0, 0)).toThrow();
    const r = new c.Xoshiro128(5);
    const seq: number[] = [];
    for (let i = 0; i < 64; i++) seq.push(r.nextU32());
    golden('prng.seed5', c.sha256Hex(new Uint8Array(Uint32Array.from(seq).buffer)));
  });
});

describe('sha256', () => {
  it('matches FIPS vectors and node:crypto', () => {
    expect(c.sha256Hex(c.utf8(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(c.sha256Hex(c.utf8('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const r = new c.Xoshiro128(1);
    for (const len of [1, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 70000]) {
      const d = new Uint8Array(len);
      for (let i = 0; i < len; i++) d[i] = r.nextU32() & 255;
      expect(c.sha256Hex(d)).toBe(createHash('sha256').update(d).digest('hex'));
    }
    expect(Array.from(c.utf8('é€😀'))).toEqual(Array.from(new TextEncoder().encode('é€😀')));
  });
});

function testImage(w: number, h: number, seed: number): Uint8Array {
  const r = new c.Xoshiro128(seed);
  const px = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inside = (x - w / 2) ** 2 + (y - h / 2) ** 2 < (w / 3) ** 2;
      if (!inside) continue;
      const v = r.nextInt(5) * 50;
      px[i] = v;
      px[i + 1] = (x * 3) & 255;
      px[i + 2] = 255 - v;
      px[i + 3] = 255;
    }
  }
  return px;
}

describe('zlib', () => {
  it('our deflate is read by node:zlib and our inflate reads node:zlib (all block types)', () => {
    const r = new c.Xoshiro128(3);
    const cases: Uint8Array[] = [new Uint8Array(0), Uint8Array.from([7]), new Uint8Array(70000), testImage(96, 96, 1)];
    const noise = new Uint8Array(5000);
    for (let i = 0; i < noise.length; i++) noise[i] = r.nextU32() & 255;
    cases.push(noise);
    const text = c.utf8('the quick brown fox jumps over the lazy dog. '.repeat(300));
    cases.push(text);
    for (const d of cases) {
      const z = c.zlibDeflate(d);
      expect(Buffer.compare(inflateSync(z), Buffer.from(d))).toBe(0);
      expect(Array.from(c.zlibInflate(z))).toEqual(Array.from(d));
      for (const level of [0, 1, 9]) expect(Buffer.compare(Buffer.from(c.zlibInflate(deflateSync(d, { level }))), Buffer.from(d))).toBe(0);
      expect(Buffer.compare(Buffer.from(c.zlibInflate(deflateSync(d, { strategy: 4 }))), Buffer.from(d))).toBe(0);
    }
    expect(c.zlibDeflate(text).length).toBeLessThan(text.length / 20);
  });
  it('rejects corrupt streams', () => {
    const z = c.zlibDeflate(c.utf8('hello hello hello hello'));
    const bad = z.slice();
    bad[bad.length - 1] ^= 1;
    expect(() => c.zlibInflate(bad)).toThrow(/adler/);
    expect(() => c.zlibInflate(Uint8Array.from([1, 2, 3, 4, 5, 6]))).toThrow();
  });
});

describe('png', () => {
  it('encodes chunk-stripped RGBA that round-trips and is deterministic', () => {
    const px = testImage(96, 64, 11);
    const png = c.encodePng(96, 64, px);
    expect(c.pngChunkNames(png)).toEqual(['IHDR', 'IDAT', 'IEND']);
    const back = c.decodePng(png);
    expect(back.width).toBe(96);
    expect(back.height).toBe(64);
    expect(Buffer.compare(Buffer.from(back.rgba), Buffer.from(px))).toBe(0);
    expect(c.sha256Hex(c.encodePng(96, 64, px.slice()))).toBe(c.sha256Hex(png));
    golden('png.test96x64', c.sha256Hex(png));
    expect(() => c.encodePng(96, 64, px.subarray(4))).toThrow();
  });
  it('detects a flipped byte through the CRC', () => {
    const png = c.encodePng(8, 8, testImage(8, 8, 2));
    const bad = png.slice();
    bad[40] ^= 0x10;
    expect(() => c.decodePng(bad)).toThrow();
  });
});

/** Independent GIF reader (test-only) so the encoder is not checked against itself. */
function decodeGif(data: Uint8Array): { width: number; height: number; palette: Uint8Array; frames: { indices: number[]; delay: number; transparent: number | null }[]; loops: number | null } {
  let p = 6;
  const u16 = (): number => { const v = data[p] | (data[p + 1] << 8); p += 2; return v; };
  const width = u16();
  const height = u16();
  const packed = data[p++];
  p += 2;
  const n = 1 << ((packed & 7) + 1);
  const palette = data.slice(p, p + n * 3);
  p += n * 3;
  const frames: { indices: number[]; delay: number; transparent: number | null }[] = [];
  let delay = 0;
  let transparent: number | null = null;
  let loops: number | null = null;
  for (;;) {
    const b = data[p++];
    if (b === 0x3b) break;
    if (b === 0x21) {
      const label = data[p++];
      if (label === 0xf9) {
        p++;
        const flags = data[p++];
        delay = u16();
        transparent = flags & 1 ? data[p] : null;
        p += 2;
      } else {
        const size = data[p++];
        const id = String.fromCharCode(...data.slice(p, p + size));
        p += size;
        while (data[p] !== 0) {
          const sub = data[p++];
          if (id === 'NETSCAPE2.0' && data[p] === 1) loops = data[p + 1] | (data[p + 2] << 8);
          p += sub;
        }
        p++;
      }
    } else if (b === 0x2c) {
      p += 8;
      p++;
      const min = data[p++];
      const bytes: number[] = [];
      while (data[p] !== 0) {
        const sub = data[p++];
        for (let i = 0; i < sub; i++) bytes.push(data[p++]);
      }
      p++;
      const clear = 1 << min;
      const eoi = clear + 1;
      let size = min + 1;
      let dict: number[][] = [];
      const reset = (): void => { dict = []; for (let i = 0; i < clear; i++) dict.push([i]); dict.push([], []); size = min + 1; };
      reset();
      let acc = 0, nb = 0, bp = 0;
      let prev: number[] | null = null;
      const out: number[] = [];
      for (;;) {
        while (nb < size) { acc |= bytes[bp++] << nb; nb += 8; }
        const code = acc & ((1 << size) - 1);
        acc >>>= size;
        nb -= size;
        if (code === clear) { reset(); prev = null; continue; }
        if (code === eoi) break;
        let entry: number[];
        if (code < dict.length) entry = dict[code];
        else if (code === dict.length && prev) entry = [...prev, prev[0]];
        else throw new Error('bad LZW code');
        out.push(...entry);
        if (prev && dict.length < 4096) {
          dict.push([...prev, entry[0]]);
          if (dict.length === 1 << size && size < 12) size++;
        }
        prev = entry;
      }
      frames.push({ indices: out, delay, transparent });
    } else throw new Error('bad block');
  }
  return { width, height, palette, frames, loops };
}

describe('gif', () => {
  it('writes GIF89a that an independent LZW reader decodes exactly', () => {
    const r = new c.Xoshiro128(8);
    const pal = new Uint8Array(21 * 3);
    for (let i = 0; i < pal.length; i++) pal[i] = r.nextU32() & 255;
    const mk = (w: number, h: number, noisy: boolean): Uint8Array => {
      const f = new Uint8Array(w * h);
      for (let i = 0; i < f.length; i++) f[i] = noisy ? r.nextInt(21) : (Math.floor(i / w / 9) + Math.floor((i % w) / 13)) % 21;
      return f;
    };
    const frames = [mk(96, 96, false), mk(96, 96, true), mk(96, 96, false)].map((indices, i) => ({ indices, delay_cs: 8 + i }));
    const gif = c.encodeGif(96, 96, pal, frames, { transparentIndex: 0 });
    expect(String.fromCharCode(...gif.slice(0, 6))).toBe('GIF89a');
    const d = decodeGif(gif);
    expect([d.width, d.height, d.loops]).toEqual([96, 96, 0]);
    expect(Array.from(d.palette.slice(0, pal.length))).toEqual(Array.from(pal));
    expect(d.frames.length).toBe(3);
    d.frames.forEach((f, i) => {
      expect(f.delay).toBe(8 + i);
      expect(f.transparent).toBe(0);
      expect(f.indices).toEqual(Array.from(frames[i].indices));
    });
    expect(c.sha256Hex(c.encodeGif(96, 96, pal, frames, { transparentIndex: 0 }))).toBe(c.sha256Hex(gif));
    golden('gif.test96', c.sha256Hex(gif));
    // A long noisy frame forces the 4096-entry dictionary reset path.
    const big = { indices: mk(256, 256, true), delay_cs: 5 };
    expect(decodeGif(c.encodeGif(256, 256, pal, [big])).frames[0].indices).toEqual(Array.from(big.indices));
    // Two-colour palette uses the minimum code size of 2.
    const two = { indices: Uint8Array.from([0, 1, 1, 0, 0, 0, 1, 1, 1]), delay_cs: 1 };
    expect(decodeGif(c.encodeGif(3, 3, Uint8Array.from([0, 0, 0, 255, 255, 255]), [two])).frames[0].indices).toEqual(Array.from(two.indices));
  });
});
