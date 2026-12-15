/**
 * 1-Click 4-Pass Exploded Proof Pack: one G-buffer -> four progressive pass PNGs (Base Tone, 3D normals x
 * shadow, cloth keypose, cartridge print), a Copperplate & Risograph 2x2 proof card, a callable recipe and
 * a SHA-256 Zero-AI provenance receipt. Deterministic: same inputs -> same bytes. Only
 * `writeExplodedProofPack` touches `node:fs` (kept out of the browser-clean `xrayShowcase` barrel).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  clampDetail,
  compileDetailProfile,
  createProvenanceReceipt,
  encodePng,
  sha256Hex,
  verifyProvenanceReceipt,
  type Image,
  type ProvenanceAssetEntry,
  type SakugraProvenanceReceipt,
} from '@sakugra/contracts';
import { applyDetailToCartridgePlate, applyStyleCartridgeToGbuffer, gradePlateForDetail, type CartridgeGbuffer } from '@sakugra/pixel-renderer';
import { blitFit, fill, newCanvas, strokeRect, text, textWidth } from './chromeAndExploded.ts';
import { cartridgeBadge, type Rgb } from './types.ts';

export const PROOF_RAG: Rgb = [0xf7, 0xf3, 0xea];
export const PROOF_INK: Rgb = [0x14, 0x13, 0x11];
const PROOF_VERMILION: Rgb = [0xd6, 0x36, 0x1f];
const PROOF_DIM: Rgb = [0x8a, 0x84, 0x7a];
/** Banned on the proof card (old highlighter yellow); any exact hit is folded to brass. */
const BANNED: Rgb = [0xff, 0xe8, 0x45];
const BRASS: Rgb = [0xf2, 0xbd, 0x3f];

export const PROOF_PASS_FILES = ['01_base_tone.png', '02_3d_normals_shadow.png', '03_cloth_keypose.png', '04_cartridge_print.png'] as const;
export const PROOF_PASS_LABELS = ['Base Tone', '3D Normals + Shadow', 'Cloth Keypose', 'Cartridge Print'] as const;
export const PROOF_CARD_FILE = 'proof_card_4up.png';
export const PROOF_RECIPE_FILE = 'callable_mcp_recipe.json';
export const PROOF_RECEIPT_FILE = 'provenance.receipt.json';

const LIGHT = (() => {
  const l = [-0.45, 0.6, 0.66], n = Math.hypot(l[0], l[1], l[2]);
  return [l[0] / n, l[1] / n, l[2] / n] as const;
})();

export interface ExplodedProofPackOptions {
  gbuffer: CartridgeGbuffer;
  cartridgeId: string;
  /** Detail dial `0..100` (default 55); `>= 70` folds pass 04 through the 2x edge-tangent ink upscaler. */
  detail?: number;
  /** `writeExplodedProofPack` only: default `out/proof-pack/<cartridgeId>`. */
  outDir?: string;
  /** RGBA8 `width x height` cloth keypose layer composited onto pass 03. */
  clothKeyposeRgba?: Uint8Array;
  /** Caller's MCP recipe (tool + args) copied verbatim into `callable_mcp_recipe.json`. */
  recipe?: Record<string, unknown>;
  title?: string;
}

export interface ExplodedProofPass {
  file: (typeof PROOF_PASS_FILES)[number];
  label: (typeof PROOF_PASS_LABELS)[number];
  image: Image;
}

export interface ExplodedProofPack {
  detail: number;
  upscaled2x: boolean;
  passes: ExplodedProofPass[];
  card: Image;
  receipt: SakugraProvenanceReceipt;
  /** Every file by name, receipt included. */
  files: Record<string, Uint8Array>;
}

const mix = (a: number, b: number, t: number): number => Math.round(a + (b - a) * t);

/** Paint `rgba` over the rag mat (straight alpha), returning an opaque copy. */
function overRag(rgba: Uint8Array, out = new Uint8Array(rgba.length)): Uint8Array {
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    out[i] = mix(PROOF_RAG[0], rgba[i], a);
    out[i + 1] = mix(PROOF_RAG[1], rgba[i + 1], a);
    out[i + 2] = mix(PROOF_RAG[2], rgba[i + 2], a);
    out[i + 3] = 255;
  }
  return out;
}

/** Lambert(N, key light) x cast-shadow mask, inked between #141311 and the rag mat. */
function normalsShadowPass(g: CartridgeGbuffer): Uint8Array {
  const n = g.width * g.height, out = new Uint8Array(n * 4);
  for (let k = 0; k < n; k++) {
    const o = k * 4;
    let v = 1;
    if (g.diffuseRgba[o + 3] > 0) {
      let nx = 0, ny = 0, nz = 1;
      if (g.normalRgba) {
        nx = g.normalRgba[o] / 127.5 - 1;
        ny = g.normalRgba[o + 1] / 127.5 - 1;
        nz = g.normalRgba[o + 2] / 127.5 - 1;
        const len = Math.hypot(nx, ny, nz) || 1;
        nx /= len; ny /= len; nz /= len;
      }
      const lambert = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
      const lit = g.shadowMask ? 0.4 + 0.6 * (g.shadowMask[k] / 255) : 1;
      v = 0.12 + 0.78 * lambert * lit;
    }
    out[o] = mix(PROOF_INK[0], PROOF_RAG[0], v);
    out[o + 1] = mix(PROOF_INK[1], PROOF_RAG[1], v);
    out[o + 2] = mix(PROOF_INK[2], PROOF_RAG[2], v);
    out[o + 3] = 255;
  }
  return out;
}

/** Pass 02 + the cloth keypose layer + a 1 px ink silhouette keyline. */
function clothKeyposePass(g: CartridgeGbuffer, base: Uint8Array, cloth?: Uint8Array): Uint8Array {
  const { width: w, height: h } = g, out = base.slice();
  if (cloth) {
    for (let i = 0; i < out.length; i += 4) {
      const a = cloth[i + 3] / 255;
      if (a <= 0) continue;
      out[i] = mix(out[i], cloth[i], a);
      out[i + 1] = mix(out[i + 1], cloth[i + 1], a);
      out[i + 2] = mix(out[i + 2], cloth[i + 2], a);
    }
  }
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && g.diffuseRgba[(y * w + x) * 4 + 3] > 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!inside(x, y) || (inside(x - 1, y) && inside(x + 1, y) && inside(x, y - 1) && inside(x, y + 1))) continue;
      const o = (y * w + x) * 4;
      out[o] = PROOF_INK[0]; out[o + 1] = PROOF_INK[1]; out[o + 2] = PROOF_INK[2];
    }
  }
  return out;
}

/** The 2x2 Copperplate & Risograph contact plate: rag mat, ink rules, one vermilion hairline. */
function composeProofCard(passes: readonly ExplodedProofPass[], title: string, badge: string, detailLabel: string): Image {
  const bw = passes[0].image.width, bh = passes[0].image.height;
  const cw = Math.max(240, bw), ch = Math.max(1, Math.round((cw * bh) / bw));
  const M = 24, G = 16, HEAD = 58, LAB = 22, FOOT = 28;
  const W = M * 2 + cw * 2 + G, H = HEAD + (ch + LAB) * 2 + G + FOOT + M;
  const maxW = W - 2 * M;
  const fitText = (s: string, px: number): string => {
    let cur = s;
    while (cur.length > 4 && textWidth(cur, px) > maxW) cur = cur.slice(0, -4).trimEnd() + '...';
    return cur;
  };
  const c = newCanvas(W, H);
  fill(c, { x: 0, y: 0, w: W, h: H }, PROOF_RAG);
  text(c, fitText(title, 11), M, 14, PROOF_INK, 11);
  const sub = fitText(`${badge} / ${detailLabel}`, 8);
  text(c, sub, M, 31, PROOF_DIM, 8);
  fill(c, { x: M, y: HEAD - 11, w: maxW, h: 1 }, PROOF_VERMILION);
  passes.forEach((p, i) => {
    const x = M + (i % 2) * (cw + G), y = HEAD + Math.floor(i / 2) * (ch + LAB + G);
    blitFit(c, p.image.rgba, p.image.width, p.image.height, { x, y, w: cw, h: ch });
    strokeRect(c, { x: x - 1, y: y - 1, w: cw + 2, h: ch + 2 }, PROOF_INK);
    text(c, `${String(i + 1).padStart(2, '0')} ${p.label}`, x, y + ch + 7, PROOF_INK, 8);
  });
  text(c, 'Sakugra / 0 AI pixels / SHA-256 receipt', M, H - M - 8, PROOF_DIM, 7);
  const d = c.rgba;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i] === BANNED[0] && d[i + 1] === BANNED[1] && d[i + 2] === BANNED[2]) {
      d[i] = BRASS[0]; d[i + 1] = BRASS[1]; d[i + 2] = BRASS[2];
    }
  }
  return { width: W, height: H, rgba: d };
}

const jsonBytes = (v: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(v, null, 2) + '\n');

export function buildExplodedProofPack(opts: ExplodedProofPackOptions): ExplodedProofPack {
  const g = opts.gbuffer;
  const { width: w, height: h } = g;
  if (!(w > 0 && h > 0) || g.diffuseRgba.length !== w * h * 4) throw new Error(`buildExplodedProofPack: diffuseRgba must be ${w}x${h} RGBA8`);
  if (opts.clothKeyposeRgba && opts.clothKeyposeRgba.length !== w * h * 4) throw new Error(`buildExplodedProofPack: clothKeyposeRgba must be ${w}x${h} RGBA8`);
  const detail = clampDetail(opts.detail);
  const profile = compileDetailProfile(detail);

  const base = overRag(g.diffuseRgba);
  const shade = normalsShadowPass(g);
  const cloth = clothKeyposePass(g, shade, opts.clothKeyposeRgba);
  const plate = applyStyleCartridgeToGbuffer(opts.cartridgeId, g, { ground: true });
  const print = applyDetailToCartridgePlate(gradePlateForDetail(plate, detail), g, { detail });
  const upscaled2x = print.width !== plate.width;
  const passes: ExplodedProofPass[] = [base, shade, cloth].map((rgba, i) => ({ file: PROOF_PASS_FILES[i], label: PROOF_PASS_LABELS[i], image: { width: w, height: h, rgba } }));
  passes.push({ file: PROOF_PASS_FILES[3], label: PROOF_PASS_LABELS[3], image: { width: print.width, height: print.height, rgba: overRag(print.rgba) } });

  const badge = cartridgeBadge(opts.cartridgeId);
  const card = composeProofCard(passes, opts.title ?? 'Sakugra // Exploded Proof', badge, `Detail ${detail} ${profile.label}`);

  const files: Record<string, Uint8Array> = {};
  const dims: Record<string, [number, number]> = {};
  for (const p of passes) {
    files[p.file] = encodePng(p.image.width, p.image.height, p.image.rgba);
    dims[p.file] = [p.image.width, p.image.height];
  }
  files[PROOF_CARD_FILE] = encodePng(card.width, card.height, card.rgba);
  dims[PROOF_CARD_FILE] = [card.width, card.height];
  files[PROOF_RECIPE_FILE] = jsonBytes({
    schema: 'sakugra.exploded_proof_pack/1',
    call: { fn: 'buildExplodedProofPack', args: { cartridgeId: opts.cartridgeId, detail, title: opts.title ?? null, clothKeypose: !!opts.clothKeyposeRgba, gbuffer: { width: w, height: h } } },
    detail_profile: { stop: profile.stop, autoUpscale2x: profile.autoUpscale2x },
    mcp_recipe: opts.recipe ?? null,
    passes: [...PROOF_PASS_FILES],
    ai_generated_pixels: 0,
  });

  const assets: ProvenanceAssetEntry[] = Object.keys(files).sort().map((path) => ({
    path,
    bytes: files[path].byteLength,
    sha256: sha256Hex(files[path]),
    dimensions: dims[path] ?? null,
    format: path.endsWith('.png') ? 'png' : 'json',
  }));
  const receipt = createProvenanceReceipt({
    bundleId: `exploded-proof-${opts.cartridgeId}-d${detail}`,
    seed: 0,
    styleCartridges: [opts.cartridgeId],
    kernels: [
      'base-tone-over-rag',
      'lambert-normals-x-shadow-mask',
      'cloth-keypose-over+silhouette-keyline',
      'applyStyleCartridgeToGbuffer',
      'gradePlateForDetail',
      ...(upscaled2x ? ['applyDetailToCartridgePlate:upscaleInkEdgeTangent2x'] : []),
      'proof-card-4up-copperplate-riso',
    ],
    assets,
  });
  const errs = verifyProvenanceReceipt(receipt, files);
  if (errs.length) throw new Error(`Exploded proof provenance failed: ${errs.join('; ')}`);
  files[PROOF_RECEIPT_FILE] = jsonBytes(receipt);
  return { detail, upscaled2x, passes, card, receipt, files };
}

/** Build the pack and write every file into `outDir` (default `out/proof-pack/<cartridgeId>`). */
export function writeExplodedProofPack(opts: ExplodedProofPackOptions): ExplodedProofPack & { outDir: string; paths: string[] } {
  const pack = buildExplodedProofPack(opts);
  const outDir = resolve(opts.outDir ?? join('out', 'proof-pack', opts.cartridgeId.replace(/[^a-z0-9_-]/gi, '_')));
  mkdirSync(outDir, { recursive: true });
  const paths = Object.keys(pack.files).sort().map((name) => {
    const p = join(outDir, name);
    writeFileSync(p, pack.files[name]);
    return p;
  });
  return { ...pack, outDir, paths };
}
