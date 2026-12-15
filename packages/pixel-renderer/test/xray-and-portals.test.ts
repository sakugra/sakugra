/**
 * Slice B: two-sided volumetric x-ray rasterizer, per-layer style override shader and the FIFO echo-trail
 * portal compositor (cold-jump vs sequential byte identity, LRU reuse, echo visibility).
 */
import { describe, expect, it } from 'vitest';
import { PI, TAU, cos, createDefaultPortalCascadeDoc, sha256Hex, sin, type PortalCompositorDoc } from '@sakugra/contracts';
import {
  PortalCompositorEngine,
  applyCartridgeStyleOverride,
  rasterizeMeshTwoSidedGbuffer,
  shadeGbufferWithOverride,
  type MeshGeometryBuffers,
} from '../src/index.ts';
import { STYLE_CARTRIDGES } from '@sakugra/contracts';

interface MeshParts { pos: number[]; nrm: number[]; idx: number[] }

function addSphere(m: MeshParts, R: number, lat = 18, lon = 28): void {
  const base = m.pos.length / 3;
  for (let i = 0; i <= lat; i++) {
    const th = (PI * i) / lat;
    for (let j = 0; j <= lon; j++) {
      const ph = (TAU * j) / lon;
      const nx = sin(th) * cos(ph), ny = cos(th), nz = sin(th) * sin(ph);
      m.pos.push(R * nx, R * ny, R * nz);
      m.nrm.push(nx, ny, nz);
    }
  }
  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      const a = base + i * (lon + 1) + j, b = a + lon + 1;
      m.idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
}

/** Flat-shaded octahedron (each face owns its 3 vertices + face normal). */
function addOctahedron(m: MeshParts, r: number): void {
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    const base = m.pos.length / 3;
    const n = 1 / Math.sqrt(3);
    for (const v of [[sx * r, 0, 0], [0, sy * r, 0], [0, 0, sz * r]]) {
      m.pos.push(v[0], v[1], v[2]);
      m.nrm.push(sx * n, sy * n, sz * n);
    }
    m.idx.push(base, base + 1, base + 2);
  }
}

function build(parts: (m: MeshParts) => void): MeshGeometryBuffers {
  const m: MeshParts = { pos: [], nrm: [], idx: [] };
  parts(m);
  return { positions: new Float32Array(m.pos), normals: new Float32Array(m.nrm), indices: new Uint32Array(m.idx) };
}

const NESTED = build((m) => { addSphere(m, 0.9); addOctahedron(m, 0.4); });
const OUTER_ONLY = build((m) => addSphere(m, 0.9));
const W = 96, H = 96;
const VIEW = { yawRad: 0.37, pitchRad: 0.21 };
const ringPixels = (r0: number, r1: number): number[] => {
  const ks: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = Math.sqrt((x + 0.5 - W / 2) ** 2 + (y + 0.5 - H / 2) ** 2);
    if (d >= r0 && d < r1) ks.push(y * W + x);
  }
  return ks;
};
const lumaAt = (rgba: Uint8Array, k: number): number => 0.299 * rgba[k * 4] + 0.587 * rgba[k * 4 + 1] + 0.114 * rgba[k * 4 + 2];
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

describe('rasterizeMeshTwoSidedGbuffer', () => {
  const g = rasterizeMeshTwoSidedGbuffer(NESTED, W, H, VIEW);
  const core = ringPixels(0, 6);
  const shell = ringPixels(26, 32);

  it('counts every front + back intersection through nested shells', () => {
    for (const k of core) expect(g.hitCount[k]).toBeGreaterThanOrEqual(4);
    for (const k of shell) expect(g.hitCount[k]).toBe(2);
    expect(g.hitCount[0]).toBe(0);
    expect(mean(core.map((k) => g.xrayDensity[k]))).toBeGreaterThan(0);
    for (const k of core) expect(g.opticalThickness[k]).toBeGreaterThan(0.6);
    for (const k of shell) expect(g.opticalThickness[k]).toBeLessThan(g.opticalThickness[core[0]]);
  });

  it('keeps a nearest-front z-buffer that only sees the outer shell', () => {
    const outer = rasterizeMeshTwoSidedGbuffer(OUTER_ONLY, W, H, VIEW);
    for (const k of core) {
      // Outer front at depth ~4 - 0.9; the hidden core front would be >= 4 - 0.4.
      expect(g.depth[k]).toBeLessThan(3.2);
      expect(g.depth[k]).toBe(outer.depth[k]);
      expect(Array.from(g.diffuseRgba.subarray(k * 4, k * 4 + 4))).toEqual(Array.from(outer.diffuseRgba.subarray(k * 4, k * 4 + 4)));
      expect(outer.hitCount[k]).toBe(2);
    }
    expect(Buffer.from(g.diffuseRgba).equals(Buffer.from(outer.diffuseRgba))).toBe(true);
    // Silhouette crease ring + wireframe lines exist.
    expect(Math.max(...g.wireMask)).toBe(1);
  });

  it('is deterministic', () => {
    const b = rasterizeMeshTwoSidedGbuffer(NESTED, W, H, VIEW);
    expect(sha256Hex(new Uint8Array(b.xrayDensity.buffer))).toBe(sha256Hex(new Uint8Array(g.xrayDensity.buffer)));
    expect(sha256Hex(b.diffuseRgba)).toBe(sha256Hex(g.diffuseRgba));
  });
});

describe('shadeGbufferWithOverride', () => {
  const g = rasterizeMeshTwoSidedGbuffer(NESTED, W, H, VIEW);

  it('xray_translucent glows brighter over the hidden internal core than over shell-only pixels', () => {
    const img = shadeGbufferWithOverride(g, 'sobel_ascii', { passMode: 'xray_translucent' }).rgba;
    const coreL = mean(ringPixels(0, 8).map((k) => lumaAt(img, k)));
    const shellL = mean(ringPixels(24, 30).map((k) => lumaAt(img, k)));
    expect(coreL).toBeGreaterThan(shellL + 40);
    // The same pass over the outer shell alone stays dim in the centre.
    const solo = shadeGbufferWithOverride(rasterizeMeshTwoSidedGbuffer(OUTER_ONLY, W, H, VIEW), 'sobel_ascii', { passMode: 'xray_translucent' }).rgba;
    expect(coreL).toBeGreaterThan(mean(ringPixels(0, 8).map((k) => lumaAt(solo, k))) + 40);
    // Default #05070d background off-grid.
    expect(Array.from(img.subarray((5 * W + 5) * 4, (5 * W + 5) * 4 + 4))).toEqual([5, 7, 13, 255]);
  });

  it('dense_ascii paints exact #0022ee ground and crisp #ffffff glyphs', () => {
    const img = shadeGbufferWithOverride(g, 'sobel_ascii', { passMode: 'dense_ascii', bgHex: '0022ee', inkHex: 'ffffff' }).rgba;
    let bg = 0, ink = 0;
    for (let o = 0; o < img.length; o += 4) {
      if (img[o] === 0x00 && img[o + 1] === 0x22 && img[o + 2] === 0xee) bg++;
      if (img[o] === 255 && img[o + 1] === 255 && img[o + 2] === 255) ink++;
    }
    expect(bg / (W * H)).toBeGreaterThan(0.5);
    expect(ink).toBeGreaterThan(50);
    const bigger = shadeGbufferWithOverride(g, 'sobel_ascii', { passMode: 'dense_ascii', cellScale: 2 }).rgba;
    expect(sha256Hex(bigger)).not.toBe(sha256Hex(img));
  });

  it('wire_silhouette and smooth_shaded honour their palettes; invert flips channels', () => {
    const wire = shadeGbufferWithOverride(g, 'maritime_1bit_stipple', { passMode: 'wire_silhouette', bgHex: 'f5f7ff', inkHex: '0028ff' }).rgba;
    expect(Array.from(wire.subarray(0, 4))).toEqual([0xf5, 0xf7, 0xff, 255]);
    let inked = 0;
    for (let o = 0; o < wire.length; o += 4) if (wire[o] === 0 && wire[o + 1] === 0x28 && wire[o + 2] === 0xff) inked++;
    expect(inked).toBeGreaterThan(40);
    const smooth = shadeGbufferWithOverride(g, 'dore_engraving', { passMode: 'smooth_shaded' }).rgba;
    expect(lumaAt(smooth, 0)).toBeGreaterThan(lumaAt(smooth, (H - 1) * W));
    const inv = shadeGbufferWithOverride(g, 'dore_engraving', { passMode: 'smooth_shaded', invert: true }).rgba;
    for (let o = 0; o < inv.length; o += 397 * 4) expect(inv[o]).toBe(255 - smooth[o]);
  });

  it('cartridge pass recolours any cartridge onto the override palette', () => {
    const plain = shadeGbufferWithOverride(g, 'sobel_ascii').rgba;
    const tinted = shadeGbufferWithOverride(g, 'sobel_ascii', { bgHex: 'f5f7ff', inkHex: '0028ff' }).rgba;
    expect(sha256Hex(tinted)).not.toBe(sha256Hex(plain));
    // Background pixels land on the override ground.
    expect(Array.from(tinted.subarray(4, 8))).toEqual([0xf5, 0xf7, 0xff, 255]);
    const unknown = shadeGbufferWithOverride(g, 'no_such_cartridge').rgba;
    expect(unknown.length).toBe(W * H * 4);
    const spec = applyCartridgeStyleOverride(STYLE_CARTRIDGES[0], { bgHex: '#000000', inkHex: 'FFFFFF', cellScale: 2 });
    expect(spec.paletteRamp).toEqual(['000000', '404040', '808080', 'bfbfbf', 'ffffff']);
    expect(spec.glslPreset.cellPx).toBe(STYLE_CARTRIDGES[0].glslPreset.cellPx * 2);
    expect(applyCartridgeStyleOverride(STYLE_CARTRIDGES[0], { bgHex: '000000', inkHex: 'ffffff', cellScale: 2 })).toBe(
      applyCartridgeStyleOverride(STYLE_CARTRIDGES[0], { bgHex: '000000', inkHex: 'ffffff', cellScale: 2 }),
    );
  });
});

describe('PortalCompositorEngine', () => {
  const small = (): PortalCompositorDoc => createDefaultPortalCascadeDoc({ width: 120, height: 160, fps: 12, durationSec: 2 });
  const withEchoes = (n: number, mode: 'snapshot' | 'live_stencil' = 'snapshot'): PortalCompositorDoc => {
    const d = small();
    return { ...d, portals: d.portals.map((p) => ({ ...p, trail: { ...p.trail, echoCount: n, mode } })) };
  };

  it('cold jump to frame 10 is byte-identical to sequential 0..10 playback, with O(1) history reuse', () => {
    const seq = new PortalCompositorEngine({ doc: small(), mesh: NESTED });
    let last = '';
    for (let f = 0; f <= 10; f++) last = sha256Hex(seq.renderFrame(f).rgba);
    expect(seq.rasterCount).toBe(11);
    const cold = new PortalCompositorEngine({ doc: small(), mesh: NESTED });
    const img = cold.renderFrame(10);
    expect([img.width, img.height]).toEqual([120, 160]);
    expect(sha256Hex(img.rgba)).toBe(last);
    expect(cold.rasterCount).toBe(11);
    // Re-rendering a cached frame reuses every crop.
    expect(sha256Hex(cold.renderFrame(10).rgba)).toBe(last);
    expect(cold.cachedFrames()).toContain(10);
  });

  it('LRU keeps at most maxCacheEntries frames', () => {
    const e = new PortalCompositorEngine({ doc: withEchoes(2), mesh: NESTED, maxCacheEntries: 4 });
    for (let f = 0; f < 8; f++) e.renderFrame(f);
    expect(e.cachedFrames().sort((a, b) => a - b)).toEqual([4, 5, 6, 7]);
    expect(() => e.renderFrame(24)).toThrow(/outside/);
  });

  it('echo trails render visibly; live_stencil differs from snapshot', () => {
    const none = sha256Hex(new PortalCompositorEngine({ doc: withEchoes(0), mesh: NESTED }).renderFrame(10).rgba);
    const six = sha256Hex(new PortalCompositorEngine({ doc: withEchoes(6), mesh: NESTED }).renderFrame(10).rgba);
    const live = sha256Hex(new PortalCompositorEngine({ doc: withEchoes(6, 'live_stencil'), mesh: NESTED }).renderFrame(10).rgba);
    expect(six).not.toBe(none);
    expect(live).not.toBe(six);
  });

  it('respects visible / solo and renders rect, circle and split shapes', () => {
    const d = small();
    const hidden = new PortalCompositorEngine({ doc: { ...d, portals: d.portals.map((p) => ({ ...p, visible: false })) }, mesh: NESTED });
    expect(hidden.activeLayers).toHaveLength(0);
    const solo = new PortalCompositorEngine({ doc: { ...d, portals: d.portals.map((p, i) => ({ ...p, solo: i === 1 })) }, mesh: NESTED });
    expect(solo.activeLayers.map((p) => p.id)).toEqual(['xray_exe']);
    const hashes = new Set<string>();
    for (const shape of ['os_window', 'rect', 'circle', 'split'] as const) {
      const doc = { ...d, portals: d.portals.map((p) => ({ ...p, shape })) };
      hashes.add(sha256Hex(new PortalCompositorEngine({ doc, mesh: NESTED }).renderFrame(5).rgba));
    }
    hashes.add(sha256Hex(hidden.renderFrame(5).rgba));
    expect(hashes.size).toBe(5);
  });

  it('rejects invalid docs', () => {
    const d = small();
    expect(() => new PortalCompositorEngine({ doc: { ...d, width: 10 }, mesh: NESTED })).toThrow(/contract violation/);
  });
});
