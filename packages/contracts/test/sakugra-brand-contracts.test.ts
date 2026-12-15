/**
 * Verification suite for Sakugra Phase 1 Contract Additions:
 *  - `vectorSdf.ts` (`C_2` rotational symmetry of Sakugra Nib-Aperture Emblem, SVG & SDF Display Type)
 *  - `styleCartridges.ts` (33 deterministic Style Cartridges across Groups A-F; 3 Free Core + 30 Pro)
 *  - `provenance.ts` (Zero-AI Provenance Receipt cryptographic tree hashing & tamper detection)
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PRO_STYLE_IDS,
  SAKUGRA_COPPERPLATE_TOKENS,
  SAKUGRA_ICON_BODIES,
  SAKUGRA_ICON_IDS,
  STARTER_STYLE_IDS,
  STYLE_CARTRIDGES,
  createProvenanceReceipt,
  drawSakugraBrushWordmark,
  drawSakugraEngravedWordmark,
  drawVectorTextRgba,
  evalKitsuneFudeField,
  evalSakugraEmblemField,
  evalStyleCartridgePixel,
  measureVectorTextWidth,
  renderBurinSphereShowcaseSvg,
  renderCraneNibShowcaseRgba,
  renderCraneNibShowcaseSvg,
  renderSakugraCopperplateLockupSvg,
  renderSakugraDividersMarkRgba,
  renderSakugraDividersMarkSvg,
  renderSakugraEmblemSvg,
  renderSakugraIconSpriteSymbolsSvg,
  renderSakugraIconSvg,
  renderSakugraOfficialLockupSvg,
  renderSakugraOfficialMarkSvg,
  sha256Hex,
  utf8,
  verifyProvenanceReceipt,
} from '../src/index.ts';

/** Count pixels within `tol` of an RGB colour. */
function countNear(rgba: Uint8Array, rgb: readonly [number, number, number], tol: number): number {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (Math.abs(rgba[i] - rgb[0]) <= tol && Math.abs(rgba[i + 1] - rgb[1]) <= tol && Math.abs(rgba[i + 2] - rgb[2]) <= tol) n++;
  }
  return n;
}

describe('Sakugra Calligraphy Brush-Spirit, 33-Style Registry & Zero-AI Provenance', () => {
  it('keeps the Kitsune-Fude SDF normals and routes the official mark / lockup / wordmark to Copperplate F03', () => {
    const inside = evalKitsuneFudeField(0.02, -0.02);
    expect(inside.sdf).toBeLessThan(0);
    expect(Math.hypot(inside.nx, inside.ny, inside.nz)).toBeCloseTo(1, 6);

    const markSvg = renderSakugraOfficialMarkSvg('yellow');
    expect(markSvg).toContain('<svg');
    for (const hex of ['#f2ead9', '#ff3f2e', '#12100e']) expect(markSvg).toContain(hex);
    expect(markSvg.toLowerCase()).not.toContain('#ffe845');
    expect(markSvg).toBe(renderSakugraDividersMarkSvg());

    const lockupSvg = renderSakugraOfficialLockupSvg('yellow');
    expect(lockupSvg).toContain('viewBox="0 0 1200 360"');
    expect(lockupSvg).toBe(renderSakugraCopperplateLockupSvg('yellow'));
    expect(lockupSvg.toLowerCase()).not.toContain('#ffe845');

    const buf = new Uint8Array(320 * 100 * 4);
    const wPx = drawSakugraBrushWordmark(buf, 320, 100, 16, 12, {
      capHeightPx: 48,
      fillRgb: [255, 253, 249],
      outlinePx: 3,
    });
    expect(wPx).toBeGreaterThan(180);
  });
  it('enforces exact C2 rotational symmetry on the Sakugra Nib-Aperture Emblem and unit 3D normals', () => {
    const testPts: [number, number][] = [
      [0, 0],
      [0.24, 0.38],
      [-0.42, 0.31],
      [0.56, 0.56],
      [0.79, 0.05],
      [0.0, 0.91],
    ];
    for (const [x, y] of testPts) {
      const a = evalSakugraEmblemField(x, y);
      const b = evalSakugraEmblemField(-x, -y);
      expect(a.sdf).toBeCloseTo(b.sdf, 9);
      const lenA = Math.hypot(a.nx, a.ny, a.nz);
      expect(lenA).toBeCloseTo(1, 6);
    }
    // Central 4-point Sakuga Impact Star (`partId === 4`) occupies the origin `(0, 0)`
    const center = evalSakugraEmblemField(0, 0);
    expect(center.sdf).toBeLessThan(0);
    expect(center.partId).toBe(4);

    const svg = renderSakugraEmblemSvg({ size: 512, bgHex: '07080c', showConstruction: true });
    expect(svg).toContain('<svg');
    expect(svg).toContain('#ff3b2f');
  });

  it('registers all 33 deterministic Style Cartridges (3 Free Core + 30 Pro Studio) and renders distinct pixels', () => {
    expect(STYLE_CARTRIDGES.length).toBe(33);
    expect(STARTER_STYLE_IDS).toEqual(['dore_engraving', 'maritime_1bit_stipple', 'sobel_ascii']);
    expect(PRO_STYLE_IDS.length).toBe(30);

    const indices = STYLE_CARTRIDGES.map((c) => c.index);
    expect(indices).toEqual(Array.from({ length: 33 }, (_, i) => i + 1));
    expect(new Set(STYLE_CARTRIDGES.map((c) => c.kernel)).size).toBe(33);
    expect(STYLE_CARTRIDGES.slice(20, 25).map((c) => c.group)).toEqual(Array(5).fill('E_LIMINAL_DARK_SPATIAL'));
    expect(STYLE_CARTRIDGES.slice(25).map((c) => [c.group, c.tier, c.shortCode.slice(0, 3)])).toEqual(
      Array.from({ length: 8 }, (_, i) => ['F_POSTER_OPTICAL_SURREAL', 'pro_studio', `F${26 + i}`]),
    );

    const hashes = new Set<string>();
    for (const spec of STYLE_CARTRIDGES) {
      const buf = new Uint8Array(24 * 24 * 4);
      for (let y = 0; y < 24; y++) {
        for (let x = 0; x < 24; x++) {
          const nx = (x - 11.5) / 10;
          const ny = (11.5 - y) / 10;
          const f = evalSakugraEmblemField(nx, ny, 0.1);
          const rgba = evalStyleCartridgePixel(spec, {
            x,
            y,
            width: 24,
            height: 24,
            sdf: f.sdf,
            nx: f.nx,
            ny: f.ny,
            nz: f.nz,
            luma: Math.max(0, Math.min(1, 0.5 + f.nx * -0.35 + f.ny * 0.45)),
            edgeGx: f.nx,
            edgeGy: -f.ny,
            edgeMag: f.rimMask,
            partId: f.partId,
            constructionMask: f.constructionMask,
            sparkMask: f.sparkMask,
            rimMask: f.rimMask,
          });
          const o = (y * 24 + x) * 4;
          buf[o] = rgba[0];
          buf[o + 1] = rgba[1];
          buf[o + 2] = rgba[2];
          buf[o + 3] = rgba[3];
        }
      }
      hashes.add(sha256Hex(buf));
    }
    expect(hashes.size).toBe(33);
  });

  it('keeps calligraphy, vector SDF and Copperplate fields on deterministic detMath (zero OS Math.exp)', () => {
    for (const file of ['calligraphy.ts', 'vectorSdf.ts', 'copperplateBrand.ts']) {
      const src = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
      expect(src.includes('Math.exp('), file).toBe(false);
    }
    const cp = readFileSync(new URL('../src/copperplateBrand.ts', import.meta.url), 'utf8');
    expect(cp).not.toMatch(/Math\.(sin|cos|tan|atan2|exp|pow|random)\(/);
    expect(cp).not.toMatch(/from 'node:/);
  });

  it('renders crisp SDF display typography and detects tampered Zero-AI Provenance Receipts', () => {
    const w = 320;
    const h = 80;
    const rgba = new Uint8Array(w * h * 4);
    const widthPx = drawVectorTextRgba(rgba, w, h, 16, 16, 'SAKUGRA $8/MO', [244, 239, 230], {
      capHeightPx: 32,
      outlinePx: 2,
    });
    expect(widthPx).toBe(measureVectorTextWidth('SAKUGRA $8/MO', { capHeightPx: 32 }));
    let nonZero = 0;
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 0) nonZero++;
    expect(nonZero).toBeGreaterThan(400);

    const fileA = utf8('<svg/>');
    const receipt = createProvenanceReceipt({
      bundleId: 'test-bundle',
      seed: 42,
      styleCartridges: ['dore_engraving'],
      kernels: ['evalSakugraEmblemField'],
      assets: [{ path: 'logo.svg', bytes: fileA.byteLength, sha256: sha256Hex(fileA), format: 'svg' }],
    });
    expect(verifyProvenanceReceipt(receipt, { 'logo.svg': fileA })).toEqual([]);

    const tampered = utf8('<svg tampered="1"/>');
    expect(verifyProvenanceReceipt(receipt, { 'logo.svg': tampered })[0]).toMatch(/byte length|sha256/);
  });

  it('provides the unified 18-icon Copperplate burin + riso SVG system with zero OS emojis', () => {
    expect(SAKUGRA_ICON_IDS.length).toBe(18);
    for (const id of SAKUGRA_ICON_IDS) {
      const svg = renderSakugraIconSvg(id, { size: 20 });
      expect(svg, id).toContain('viewBox="0 0 32 32"');
      expect(svg, id).toContain('stroke="#12100E"');
      expect(/\p{Emoji_Presentation}/u.test(svg), id).toBe(false);
      // Rag-plate / vermilion / cobalt fills only, burin strokes 1.8-2.2px, zero cartoon yellow.
      expect(/fill="#(FBF6EA|FF3F2E|1D3B72)"/.test(SAKUGRA_ICON_BODIES[id]), id).toBe(true);
      expect(svg.toUpperCase(), id).not.toContain('#FFE845');
      for (const m of svg.matchAll(/stroke-width="([\d.]+)"/g)) {
        expect(Number(m[1]), id).toBeGreaterThanOrEqual(1.8);
        expect(Number(m[1]), id).toBeLessThanOrEqual(2.2);
      }
    }
    const sprite = renderSakugraIconSpriteSymbolsSvg();
    expect(sprite).toContain('<symbol id="ico-download_tray"');
    expect(sprite).toContain('<symbol id="ico-spark_director"');
  });
});

describe('Copperplate & Riso brand primitives (F03 Dividers, engraved wordmark, F06 / W08 plates)', () => {
  const INK: [number, number, number] = [0x12, 0x10, 0x0e];
  const VERMILION: [number, number, number] = [0xff, 0x3f, 0x2e];

  it('locks the Copperplate tokens', () => {
    expect(SAKUGRA_COPPERPLATE_TOKENS).toEqual({
      vellumPaper: '#F2EAD9',
      ragPlate: '#FBF6EA',
      burinInk: '#12100E',
      risoVermilion: '#FF3F2E',
      soyCobalt: '#1D3B72',
      plateTone: '#C9B99A',
      darkGround: '#0E0D0C',
      darkPlate: '#171513',
    });
  });

  it('rasterises the F03 Dividers deterministically with icon-size and full-detail LODs', () => {
    for (const size of [16, 24, 128]) {
      const a = renderSakugraDividersMarkRgba(size);
      expect(a.length).toBe(size * size * 4);
      expect(sha256Hex(renderSakugraDividersMarkRgba(size))).toBe(sha256Hex(a));
      for (let i = 3; i < a.length; i += 4) if (a[i] !== 255) throw new Error(`alpha ${size}`);
      expect(countNear(a, INK, 40), `${size}px ink`).toBeGreaterThan(size);
      expect(countNear(a, VERMILION, 40), `${size}px vermilion`).toBeGreaterThan(size);
    }
    // Cobalt construction rings only appear once the burin detail kicks in.
    const cobaltish = (rgba: Uint8Array): number => {
      let n = 0;
      for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 2] > rgba[i] + 20) n++;
      return n;
    };
    expect(cobaltish(renderSakugraDividersMarkRgba(24))).toBe(0);
    expect(cobaltish(renderSakugraDividersMarkRgba(128))).toBeGreaterThan(50);
    expect(() => renderSakugraDividersMarkRgba(0)).toThrow(RangeError);
  });

  it('exports a standalone < 18 KB F03 Dividers SVG in light / dark / blueprint themes', () => {
    const svg = renderSakugraDividersMarkSvg();
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512"')).toBe(true);
    for (const hex of ['#f2ead9', '#ff3f2e', '#12100e', '#1d3b72']) expect(svg).toContain(hex);
    expect(svg.length).toBeLessThan(18 * 1024);
    expect(svg).not.toMatch(/href|<text|<image|url\(/);
    expect(svg).toContain('rx="112"');
    expect(renderSakugraDividersMarkSvg({ rounded: false })).not.toContain('rx="112"');
    expect(renderSakugraDividersMarkSvg({ size: 38 })).toContain('width="38" height="38"');
    expect(renderSakugraDividersMarkSvg({ theme: 'dark' })).toContain('#171513');
    expect(renderSakugraDividersMarkSvg({ theme: 'blueprint' })).toContain('#0f2342');
  });

  it('draws the engraved serif wordmark and a font-free lockup', () => {
    const w = 360;
    const h = 120;
    const buf = new Uint8Array(w * h * 4).fill(255);
    const adv = drawSakugraEngravedWordmark(buf, w, h, 10, 10, { capHeightPx: 64 });
    expect(adv).toBeGreaterThan(200);
    expect(countNear(buf, INK, 8)).toBeGreaterThan(500);
    expect(countNear(buf, VERMILION, 8)).toBeGreaterThan(50);

    for (const theme of ['light', 'dark', 'yellow'] as const) {
      const lockup = renderSakugraCopperplateLockupSvg(theme);
      expect(lockup).toContain('viewBox="0 0 1200 360"');
      expect(lockup).not.toMatch(/<text|font-family|href/);
    }
  });

  it('renders the F06 crane-nib showcase raster (rig -> burin) and SVG with drum toggles', () => {
    const ref = renderCraneNibShowcaseRgba(64);
    expect(ref.length).toBe(64 * 64 * 4);
    expect(sha256Hex(renderCraneNibShowcaseRgba(64, { rigToBurinT: 0.5 }))).toBe(sha256Hex(ref));
    expect(sha256Hex(renderCraneNibShowcaseRgba(64, { rigToBurinT: 0 }))).not.toBe(sha256Hex(renderCraneNibShowcaseRgba(64, { rigToBurinT: 1 })));

    const svg = renderCraneNibShowcaseSvg({ width: 532, height: 380 });
    expect(svg).toContain('viewBox="0 0 266 190"');
    expect(svg).toContain('width="532" height="380"');
    for (const hex of ['#FF3F2E', '#1D3B72', '#12100E']) expect(svg).toContain(hex);
    expect(svg).not.toContain('<text');
    const noVerm = renderCraneNibShowcaseSvg({ drums: { vermilion: false } });
    expect(noVerm).not.toContain('#FF3F2E');
    expect(renderCraneNibShowcaseSvg({ drums: { cobalt: false } })).not.toContain('#1D3B72');
  });

  it('renders the W08 burin-sphere showcase SVG with drum toggles', () => {
    const svg = renderBurinSphereShowcaseSvg();
    expect(svg).toContain('viewBox="0 0 266 190"');
    expect(svg).toContain('width="266" height="190"');
    for (const hex of ['#FF3F2E', '#1D3B72', '#12100E']) expect(svg).toContain(hex);
    expect(svg).not.toContain('<text');
    expect(renderBurinSphereShowcaseSvg({ drums: { vermilion: false } })).not.toContain('#FF3F2E');
    expect(renderBurinSphereShowcaseSvg({ drums: { cobalt: false } })).not.toContain('#1D3B72');
    expect(renderBurinSphereShowcaseSvg({ drums: { key: false } })).not.toContain('#12100E');
  });
});
