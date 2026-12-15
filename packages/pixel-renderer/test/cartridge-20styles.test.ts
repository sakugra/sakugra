/**
 * S4/B1: the same rendered 3D Capsule-Man cell through all 33 Style Cartridges.
 */
import { describe, expect, it } from 'vitest';
import { CinemaSceneDoc, STYLE_CARTRIDGES, assertValid, decodePng, encodePng, sha256Hex, verifyProvenanceReceipt, type Image } from '@sakugra/contracts';
import { applyCartridgeToCinemaDoc } from '../../cinema-gpu/src/cartridgeShaderPresets.ts';
import { createWallStreetLightspeedCinemaDoc } from '../../cinema-gpu/src/presets.ts';
import { renderSheet } from '../src/index.ts';
import { applyStyleCartridgeToGbuffer, explainCartridgeTexel, gbufferFromRenderedSheets, render20StyleProofMatrixPng, renderStyleProofMatrixPng, type CartridgeGbuffer } from '../src/cartridgeBridge.ts';
import { capsuleWalk, walkJob } from './scenes.ts';

const ROW = 1; // 3/4 view
const COL = 0;
const sheet = renderSheet(walkJob(capsuleWalk(4)));
const W = sheet.cells[ROW][COL].w;
const H = sheet.cells[ROW][COL].h;
const crop = (rgba: Uint8Array): Image => {
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    const s = ((ROW * H + y) * sheet.width + COL * W) * 4;
    out.set(rgba.subarray(s, s + W * 4), y * W * 4);
  }
  return { width: W, height: H, rgba: out };
};
const gbuf: CartridgeGbuffer = gbufferFromRenderedSheets({
  diffuse: crop(sheet.diffuseRgba),
  normal: crop(sheet.normalRgba),
  emission: crop(sheet.emissionRgba),
  partIds: sheet.cells[ROW][COL].part,
});
const ids = STYLE_CARTRIDGES.map((c) => c.id);

describe('applyStyleCartridgeToGbuffer', () => {
  it('a real 3D cell has a subject and transparent ground', () => {
    let opaque = 0;
    for (let o = 3; o < gbuf.diffuseRgba.length; o += 4) if (gbuf.diffuseRgba[o]) opaque++;
    expect(opaque).toBeGreaterThan(300);
    expect(opaque).toBeLessThan(W * H);
  });

  it('33 cartridges -> 33 distinct, reproducible hashes; silhouette kept, background clear', () => {
    const hashes = ids.map((id) => sha256Hex(applyStyleCartridgeToGbuffer(id, gbuf).rgba));
    expect(ids.length).toBe(33);
    expect(new Set(hashes).size).toBe(33);
    expect(ids.map((id) => sha256Hex(applyStyleCartridgeToGbuffer(id, gbuf).rgba))).toEqual(hashes);
    for (const id of ids) {
      const img = applyStyleCartridgeToGbuffer(id, gbuf);
      for (let o = 3; o < img.rgba.length; o += 4) expect(img.rgba[o], id).toBe(gbuf.diffuseRgba[o] ? 255 : 0);
    }
  });

  it('ground: true paints the cartridge ground; lightDir changes the shading; unknown ids throw', () => {
    const g = applyStyleCartridgeToGbuffer('cad_cutaway', gbuf, { ground: true });
    expect(g.rgba[3]).toBe(255);
    const a = sha256Hex(applyStyleCartridgeToGbuffer('dore_engraving', gbuf).rgba);
    const b = sha256Hex(applyStyleCartridgeToGbuffer('dore_engraving', gbuf, { lightDir: [0.8, -0.2, 0.5] }).rgba);
    expect(a).not.toBe(b);
    expect(() => applyStyleCartridgeToGbuffer('nope', gbuf)).toThrow(/unknown style cartridge/);
  });

  it('without a normal map the silhouette SDF pillow normals still give 33 distinct looks', () => {
    const flat: CartridgeGbuffer = { width: W, height: H, diffuseRgba: gbuf.diffuseRgba };
    expect(new Set(ids.map((id) => sha256Hex(applyStyleCartridgeToGbuffer(id, flat).rgba))).size).toBe(33);
  });
});

describe('explainCartridgeTexel', () => {
  // Interior texel nearest the subject's centroid, a contour texel, and a background corner.
  let sx = 0, sy = 0, n = 0;
  for (let k = 0; k < W * H; k++) if (gbuf.diffuseRgba[k * 4 + 3]) { sx += k % W; sy += Math.floor(k / W); n++; }
  let centre = -1, best = Infinity, contour = -1;
  for (let k = 0; k < W * H; k++) {
    if (!gbuf.diffuseRgba[k * 4 + 3]) continue;
    const d = (k % W - sx / n) ** 2 + (Math.floor(k / W) - sy / n) ** 2;
    if (d < best) { best = d; centre = k; }
    if (contour < 0 && !gbuf.diffuseRgba[(k - 1) * 4 + 3]) contour = k;
  }
  const points: [number, number][] = [[centre % W, Math.floor(centre / W)], [contour % W, Math.floor(contour / W)], [1, 1]];

  it('matches the rendered pixel at every probe, for several cartridges, with and without ground', () => {
    for (const id of [
      'dore_engraving', 'maritime_1bit_stipple', 'sobel_ascii', 'cybersigil_chrome', 'haunted_phosphor', 'angelcore_silver_foil',
      'chiaroscuro_statue', 'technical_xray_4pass', 'cad_cutaway', 'webcore_mixed_collage', 'liminal_digicam_monolith',
      'sfumato_violet_portal', 'chalk_stipple_biolum', 'pointcloud_depth_relight',
    ]) {
      for (const ground of [false, true]) {
        const img = applyStyleCartridgeToGbuffer(id, gbuf, { ground });
        for (const [x, y] of points) {
          const e = explainCartridgeTexel(id, gbuf, x, y, { ground });
          const o = (y * W + x) * 4;
          expect([...e.outputRgba], `${id} ${x},${y}`).toEqual([...img.rgba.subarray(o, o + 4)]);
          expect(e.hex).toMatch(/^#[0-9a-f]{6}$/);
          expect(e.cartridge.id).toBe(id);
          expect(e.summary).toContain(e.cartridge.shortCode);
        }
      }
    }
  });

  it('reports a sane surface sample', () => {
    const [cx, cy] = points[0];
    const inner = explainCartridgeTexel('technical_xray_4pass', gbuf, cx, cy);
    expect(inner.inside).toBe(true);
    expect(inner.sample.sdf).toBeLessThan(0);
    expect(Math.hypot(inner.sample.nx, inner.sample.ny, inner.sample.nz)).toBeCloseTo(1, 6);
    expect(inner.sample.luma).toBeGreaterThanOrEqual(0);
    expect(inner.sample.luma).toBeLessThanOrEqual(1);
    const rim = explainCartridgeTexel('dore_engraving', gbuf, points[1][0], points[1][1]);
    expect(rim.sample.rimMask).toBe(1);
    const bg = explainCartridgeTexel('dore_engraving', gbuf, 1, 1);
    expect(bg.inside).toBe(false);
    expect(bg.outputRgba[3]).toBe(0);
    expect(bg.summary).toContain('transparent');
    expect(() => explainCartridgeTexel('dore_engraving', gbuf, W, 0)).toThrow();
  });
});

describe('render20StyleProofMatrixPng', () => {
  it('a valid, reproducible 5x7 PNG poster with a verifiable provenance receipt', () => {
    expect(renderStyleProofMatrixPng).toBe(render20StyleProofMatrixPng);
    const r = renderStyleProofMatrixPng(gbuf, { title: 'S4 PROOF MATRIX' });
    const img = decodePng(r.png);
    expect([img.width, img.height]).toEqual([r.width, r.height]);
    // Sunshine yellow ground at the corner.
    expect([...img.rgba.subarray(0, 4)]).toEqual([0xff, 0xe8, 0x45, 255]);
    expect(Object.keys(r.perStyleSha256)).toEqual(ids);
    expect(new Set(Object.values(r.perStyleSha256)).size).toBe(33);
    expect(r.receipt.assets).toHaveLength(34);
    expect(r.receipt.style_cartridges).toEqual(ids);
    expect(r.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    expect(verifyProvenanceReceipt(r.receipt)).toEqual([]);
    // Every asset re-derives byte-for-byte from the public API.
    const files: Record<string, Uint8Array> = { 'proof_matrix.png': r.png };
    for (const id of ids) {
      const t = applyStyleCartridgeToGbuffer(id, gbuf, { ground: true });
      files[`styles/${id}.png`] = encodePng(t.width, t.height, t.rgba);
    }
    expect(verifyProvenanceReceipt(r.receipt, files)).toEqual([]);
    expect(sha256Hex(render20StyleProofMatrixPng(gbuf, { title: 'S4 PROOF MATRIX' }).png)).toBe(sha256Hex(r.png));
    // Tampering is caught.
    expect(verifyProvenanceReceipt({ ...r.receipt, seed: 1 }).length).toBeGreaterThan(0);
  });
});

describe('applyCartridgeToCinemaDoc', () => {
  it('every cartridge yields a valid CinemaSceneDoc with its own postFx and palette', () => {
    const base = createWallStreetLightspeedCinemaDoc();
    const docs = ids.map((id) => applyCartridgeToCinemaDoc(base, id));
    for (const d of docs) expect(() => assertValid(CinemaSceneDoc, d, d.slug)).not.toThrow();
    expect(new Set(docs.map((d) => d.slug)).size).toBe(33);
    expect(new Set(docs.map((d) => JSON.stringify([d.materials, d.postFx]))).size).toBe(33);
    const ascii = docs[ids.indexOf('sobel_ascii')];
    expect(ascii.postFx.asciiEdgeMix).toBe(0.85);
    expect(ascii.postFx.beatGateAscii).toBe(true);
    expect(docs[ids.indexOf('dore_engraving')].postFx.beatGateAscii).toBe(false);
    // Pure: the input is untouched and the mapping is reproducible.
    expect(base).toEqual(createWallStreetLightspeedCinemaDoc());
    expect(applyCartridgeToCinemaDoc(base, 'cad_cutaway')).toEqual(docs[ids.indexOf('cad_cutaway')]);
    expect(() => applyCartridgeToCinemaDoc(base, 'nope')).toThrow(/unknown style cartridge/);
  });
});
