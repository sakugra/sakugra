/**
 * Slice A (L0 contracts): hex-parse cache bit-identity, pxScale, trademark-clean registry + legacy
 * aliases, provenance format/extension check, SAFE_ZONE_9X16 and registerRampSpec.
 */
import { describe, expect, it } from 'vitest';
import {
  LEGACY_STYLE_CARTRIDGE_ID_ALIASES,
  LEGACY_STYLE_KERNEL_ALIASES,
  PALETTES,
  PALETTE_IDS,
  PART_ACCENT,
  RAMP_SPECS,
  SAFE_ZONE_9X16,
  STARTER_STYLE_IDS,
  STYLE_CARTRIDGES,
  STYLE_CARTRIDGE_BY_ID,
  auditStyleCartridgeRegistryTokens,
  createProvenanceReceipt,
  evalSakugraEmblemField,
  evalStyleCartridgePixel,
  registerRampSpec,
  resolveStyleCartridge,
  sha256Hex,
  verifyProvenanceReceipt,
  type CartridgeSurfaceSample,
  type ProvenanceAssetEntry,
  type StyleCartridgeSpec,
} from '../src/index.ts';

/** Varied deterministic surface samples: emblem field plus hashed masks so every kernel branch fires. */
function samples(w: number, h: number): CartridgeSurfaceSample[] {
  const out: CartridgeSurfaceSample[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const f = evalSakugraEmblemField((x - (w - 1) / 2) / (w * 0.42), ((h - 1) / 2 - y) / (h * 0.42), 0.1);
      const r = (Math.imul(x + 1, 73856093) ^ Math.imul(y + 1, 19349663)) >>> 0;
      out.push({
        x, y, width: w, height: h, sdf: f.sdf, nx: f.nx, ny: f.ny, nz: f.nz,
        luma: (r % 1001) / 1000,
        edgeGx: f.nx, edgeGy: -f.ny, edgeMag: ((r >>> 10) % 101) / 100,
        partId: (r >>> 4) % 9 === 0 ? 4 : f.partId,
        constructionMask: ((x + y) % 9) / 8,
        sparkMask: ((x * y) % 11) / 10,
        rimMask: ((r >>> 16) % 101) / 100,
      });
    }
  }
  return out;
}

function hashAll(specs: readonly StyleCartridgeSpec[], ss: readonly CartridgeSurfaceSample[], extra: Partial<CartridgeSurfaceSample> = {}): string {
  const buf = new Uint8Array(specs.length * ss.length * 4);
  let o = 0;
  for (const spec of specs) for (const s of ss) for (const v of evalStyleCartridgePixel(spec, { ...s, ...extra })) buf[o++] = v;
  return sha256Hex(buf);
}

/** Captured from the v13.2/v14 A01-E25 kernels (including D16 Wet-Basalt Noir & E25 Topographic LiDAR) over `samples(40, 40)` x 25 cartridges. */
const GOLDEN_25 = 'f7f800664410dfd8c4501b121fda18c4b1ed7fb78232b01758f44ecb6157644f';

describe('P0-6 hex-parse cache', () => {
  it('keeps all 25 A01-E25 kernels bit-identical to the pre-cache golden', () => {
    expect(hashAll(STYLE_CARTRIDGES.slice(0, 25), samples(40, 40))).toBe(GOLDEN_25);
  });

  it('parses each spec hex string once, never per pixel', () => {
    for (const base of STYLE_CARTRIDGES) {
      let reads = 0;
      const ramp = new Proxy([...base.paletteRamp], { get: (t, k) => (typeof k === 'string' && /^\d+$/.test(k) && reads++, Reflect.get(t, k)) });
      const spec = { ...base, paletteRamp: ramp, get bgHex() { reads++; return base.bgHex; }, get accentHex() { reads++; return base.accentHex; } };
      const ss = samples(12, 12);
      // `part_ramps` derives one spec per part id on first sight, so warm a full pass first.
      for (const s of ss) evalStyleCartridgePixel(spec, s);
      const afterFirst = reads;
      for (const s of ss) evalStyleCartridgePixel(spec, s);
      expect(reads, base.id).toBe(afterFirst);
    }
  });
});

describe('P1-1 pxScale', () => {
  it('pxScale 1 is the default path', () => {
    const ss = samples(16, 16);
    expect(hashAll(STYLE_CARTRIDGES, ss, { pxScale: 1 })).toBe(hashAll(STYLE_CARTRIDGES, ss));
  });

  it('pxScale k stretches every pixel period by k', () => {
    for (const spec of STYLE_CARTRIDGES) {
      for (const s of samples(10, 10)) {
        const big = { ...s, x: s.x * 3 + 2, y: s.y * 3 + 1, width: s.width * 3, height: s.height * 3, pxScale: 3 };
        expect(evalStyleCartridgePixel(spec, big), spec.id).toEqual(evalStyleCartridgePixel(spec, s));
      }
    }
    // CAD major grid every 48px moves to every 96px at pxScale 2.
    const cad = STYLE_CARTRIDGE_BY_ID.cad_cutaway;
    const s = { ...samples(1, 1)[0], sdf: 1, constructionMask: 0, x: 96, y: 5, width: 200, height: 200 };
    expect(evalStyleCartridgePixel(cad, { ...s, pxScale: 2 })).toEqual(evalStyleCartridgePixel(cad, { ...s, x: 48, y: 2, width: 100, height: 100 }));
    expect(evalStyleCartridgePixel(cad, { ...s, x: 48, pxScale: 2 })).not.toEqual(evalStyleCartridgePixel(cad, { ...s, x: 48 }));
  });

  it('rejects non-positive pxScale', () => {
    const s = samples(1, 1)[0];
    expect(() => evalStyleCartridgePixel(STYLE_CARTRIDGES[0], { ...s, pxScale: 0 })).toThrow(RangeError);
    expect(() => evalStyleCartridgePixel(STYLE_CARTRIDGES[0], { ...s, pxScale: Number.NaN })).toThrow(RangeError);
  });

  it('exports PART_ACCENT = 4', () => {
    expect(PART_ACCENT).toBe(4);
  });
});

describe('P0-4 trademark-clean registry', () => {
  it('has zero banned tokens across canonical ids, kernels, titles and short codes', () => {
    expect(auditStyleCartridgeRegistryTokens()).toEqual([]);
    expect(STYLE_CARTRIDGE_BY_ID.crt_shadow_mask.shortCode).toBe('C14 // CRT-PHOSPHOR');
    expect(STARTER_STYLE_IDS).toEqual(['dore_engraving', 'maritime_1bit_stipple', 'sobel_ascii']);
  });

  it('resolves legacy ids to the canonical spec', () => {
    for (const [legacy, canonical] of Object.entries(LEGACY_STYLE_CARTRIDGE_ID_ALIASES)) {
      const spec = resolveStyleCartridge(legacy);
      expect(spec?.id).toBe(canonical);
      expect(STYLE_CARTRIDGE_BY_ID[legacy]).toBe(STYLE_CARTRIDGE_BY_ID[canonical]);
    }
    expect(resolveStyleCartridge('maritime_1bit_stipple')?.kernel).toBe('maritime_cluster_1bit');
    expect(resolveStyleCartridge('affine_vertex_wobble')?.kernel).toBe('affine_rgb555_dither');
    expect(resolveStyleCartridge('toString')).toBeUndefined();
    expect(resolveStyleCartridge('nope')).toBeUndefined();
    expect(Object.isFrozen(STYLE_CARTRIDGE_BY_ID)).toBe(true);
  });

  it('evaluates legacy kernel names exactly like the canonical kernels', () => {
    const ss = samples(12, 12);
    for (const [legacy, canonical] of Object.entries(LEGACY_STYLE_KERNEL_ALIASES)) {
      const spec = STYLE_CARTRIDGES.find((c) => c.kernel === canonical)!;
      const old = { ...spec, kernel: legacy } as unknown as StyleCartridgeSpec;
      expect(hashAll([old], ss)).toBe(hashAll([spec], ss));
    }
  });

  it('audit flags a dirty registry entry', () => {
    const dirty = { ...STYLE_CARTRIDGES[0], id: 'obra_dinn_stipple', title: 'Trinitron PlayStation', shortCode: 'X // PSX' };
    expect(auditStyleCartridgeRegistryTokens([dirty]).length).toBeGreaterThanOrEqual(4);
  });
});

describe('P1-6 provenance formats', () => {
  const asset = (path: string, format: ProvenanceAssetEntry['format']): ProvenanceAssetEntry => ({ path, bytes: 1, sha256: sha256Hex(new Uint8Array([7])), format });
  const receipt = (assets: ProvenanceAssetEntry[]) => createProvenanceReceipt({ bundleId: 'b', seed: 1, styleCartridges: [], kernels: [], assets });

  it('accepts every new format when the extension matches', () => {
    const fmts = ['png', 'svg', 'mp4', 'glb', 'json', 'wav', 'gif', 'html', 'tres', 'jsonl', 'm4a', 'hex', 'txt'] as const;
    expect(verifyProvenanceReceipt(receipt(fmts.map((f) => asset(`out/a.${f.toUpperCase()}`, f))))).toEqual([]);
  });

  it('rejects a path whose extension disagrees with the format', () => {
    const errs = verifyProvenanceReceipt(receipt([asset('out/log.jsonl', 'json'), asset('out/noext', 'txt')]));
    expect(errs).toHaveLength(2);
    expect(errs[0]).toContain('out/log.jsonl');
  });
});

describe('P1-5 SAFE_ZONE_9X16', () => {
  it('is the canonical 1080x1920 title-safe rect', () => {
    expect(SAFE_ZONE_9X16).toEqual({ width: 1080, height: 1920, x0: 90, x1: 990, y0: 220, y1: 1520, fx0: 90 / 1080, fx1: 990 / 1080, fy0: 220 / 1920, fy1: 1520 / 1920 });
    expect(SAFE_ZONE_9X16.fx1 * SAFE_ZONE_9X16.width).toBe(SAFE_ZONE_9X16.x1);
  });
});

describe('P1-3 registerRampSpec', () => {
  const palette = { id: 'slice_a_test', colors: ['000000', '0f0c0b', '333333', '777777', 'bbbbbb'] };
  const spec = { id: 'slice_a_test', palette: 'slice_a_test', ramps: [{ name: 'grey', indices: [2, 3, 4], emissive: false }], outline: 0, ink: 1 };

  it('registers a custom palette + ramp spec', () => {
    registerRampSpec(spec, palette);
    expect(PALETTES.slice_a_test).toBe(palette);
    expect(RAMP_SPECS.slice_a_test).toBe(spec);
    expect(PALETTE_IDS).not.toContain('slice_a_test');
    // A second ramp spec onto the now-registered palette needs no palette argument.
    registerRampSpec({ ...spec, id: 'slice_a_test_b' });
    expect(RAMP_SPECS.slice_a_test_b.palette).toBe('slice_a_test');
  });

  it('rejects invalid specs and built-in overwrites', () => {
    expect(() => registerRampSpec({ ...spec, id: 'x1', palette: 'missing_palette' })).toThrow(/unknown palette/);
    expect(() => registerRampSpec({ ...spec, id: 'x2', ramps: [{ name: 'g', indices: [2, 99], emissive: false }] }, palette)).toThrow();
    expect(() => registerRampSpec({ ...spec, id: 'x3' }, { ...palette, id: 'other' })).toThrow(/palette/);
    expect(() => registerRampSpec({ ...spec, id: 'hero' })).toThrow(/built-in/);
    expect(() => registerRampSpec({ ...spec, palette: 'hero' }, { ...palette, id: 'hero' })).toThrow(/built-in/);
    expect(() => registerRampSpec({ ...spec, id: 'Bad Id' })).toThrow();
  });
});
