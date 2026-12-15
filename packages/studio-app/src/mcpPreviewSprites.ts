/**
 * Cartridge previews behind `sakugra_preview_cartridge` and the app-only `sakugra_app_pack_thumbs`:
 *  - `showcase`: the approved bespoke plate from `site/assets/showcases`, checked against `assets/manifest.json`
 *  - `sprite`:   four vault ShadowShinobi poses (welded rig, weapons, Verlet scarf) pressed through the cartridge
 *  - `kitsune` / `emblem`: the original brush-spirit and seal-disc tiles (programmatic default, unchanged bytes)
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import {
  FrameSceneBuilder,
  STYLE_CARTRIDGES,
  STYLE_CARTRIDGE_BY_ID,
  crc32,
  createProvenanceReceipt,
  decodePng,
  encodePng,
  evalKitsuneFudeField,
  evalStyleCartridgePixel,
  paletteRgb,
  sha256Hex,
  verifyProvenanceReceipt,
  type CameraSpec,
  type CartridgeSurfaceSample,
  type StyleCartridgeSpec,
} from '@sakugra/contracts';
import type { CartridgeGbuffer } from '@sakugra/pixel-renderer';
import { REPO_ROOT } from './server/proc.ts';

export const PREVIEW_SUBJECTS = ['showcase', 'sprite', 'kitsune', 'emblem'] as const;
export type PreviewSubject = (typeof PREVIEW_SUBJECTS)[number];

/** Sheet order, row-major 2x2. The vault has no walk clip, so Walk is the run cycle's contact stride. */
export const SPRITE_POSES = [
  { label: 'Walk', state: 'run_dash', key: 0, dir: 'e' },
  { label: 'Dash', state: 'run_dash', key: null, dir: 'se' },
  { label: 'Slash', state: 'iaijutsu_unsheathe_slash', key: null, dir: 'e' },
  { label: 'Idle', state: 'idle_breath', key: null, dir: 's' },
] as const;

const ASSETS = join(REPO_ROOT, 'packages', 'studio-app', 'site', 'assets');
const THUMB_W = 160;
const THUMB_H = 120;
const THUMB_COLOURS = 64;
// One pose: a 160x120 cell at 1.9 cm per texel, lifted 2x like the reel press. 2x2 poses = 640x480 (4:3).
const CELL_W = 160;
const CELL_H = 120;
const LIFT = 2;
const DIR_ROW = { s: 0, se: 1, e: 2 } as const;

export type PreviewOutcome = { error: string } | { structured: Record<string, unknown>; png: Uint8Array };

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

const showcaseRel = (c: StyleCartridgeSpec): string => `showcases/${c.shortCode.slice(0, 3).toLowerCase()}-${c.id}.png`;

let manifestSha: Map<string, string> | undefined;
/** `path -> sha256` of every baked site plate (empty when the site assets are not installed). */
function plateManifest(): Map<string, string> {
  if (manifestSha) return manifestSha;
  manifestSha = new Map();
  const file = join(ASSETS, 'manifest.json');
  if (existsSync(file)) {
    const walk = (v: unknown): void => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        const o = v as Record<string, unknown>;
        if (typeof o.path === 'string' && typeof o.sha256 === 'string') manifestSha!.set(o.path, o.sha256);
        else Object.values(o).forEach(walk);
      }
    };
    walk(JSON.parse(readFileSync(file, 'utf8')));
  }
  return manifestSha;
}

/** Render `subject` through `cartridge` into an RGBA plate (same shading recipe as the Brand Kit cartridge tiles). */
function renderCartridgePlate(cartridge: StyleCartridgeSpec, subject: 'kitsune' | 'emblem', size: number): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const span = 2.1;
  const pxWorld = span / size;
  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * span - span / 2;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * span - span / 2;
      let sdf: number, snx: number, sny: number, snz: number, partId: number, rim: number, construction: number, spark: number;
      if (subject === 'kitsune') {
        const f = evalKitsuneFudeField(nx, ny, pxWorld);
        sdf = f.sdf;
        snx = f.nx;
        sny = f.ny;
        snz = f.nz;
        partId = f.partId;
        rim = f.rimMask;
        construction = f.gengaPencilMask;
        spark = f.sparkMask;
      } else {
        const radius = 0.8;
        const r = Math.sqrt(nx * nx + ny * ny);
        sdf = r - radius;
        const inside = sdf <= 0;
        snx = inside ? nx / radius : 0;
        sny = inside ? -ny / radius : 0;
        snz = inside ? Math.sqrt(Math.max(0, 1 - snx * snx - sny * sny)) : 1;
        partId = inside ? (r < 0.22 ? 4 : 1) : 0;
        rim = inside ? 1 - clamp01(-sdf / 0.06) : 0;
        construction = Math.abs(r - 0.9) < pxWorld ? 1 : 0;
        spark = 1 / (1 + r * r * 14);
      }
      const ndl = Math.max(0, snx * -0.45 + sny * 0.62 + snz * 0.64);
      const s: CartridgeSurfaceSample = {
        x,
        y,
        width: size,
        height: size,
        sdf,
        nx: snx,
        ny: sny,
        nz: snz,
        luma: clamp01(0.18 + 0.74 * ndl + rim * 0.22),
        edgeGx: snx,
        edgeGy: -sny,
        edgeMag: Math.min(1, rim * 0.95 + (partId === 4 ? 0.5 : 0)),
        partId,
        constructionMask: construction,
        sparkMask: spark,
        rimMask: rim,
      };
      const col = evalStyleCartridgePixel(cartridge, s);
      const o = (y * size + x) * 4;
      rgba[o] = col[0];
      rgba[o + 1] = col[1];
      rgba[o + 2] = col[2];
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

let spriteGbuffer: Promise<CartridgeGbuffer> | undefined;

/** The four poses as one cartridge-independent 640x480 G-buffer. Built once per process (cloth bake ~1 s), then reused. */
async function buildSpriteGbuffer(): Promise<CartridgeGbuffer> {
  // Lazy: the rig, cloth and raster stack is heavy and only this subject needs it.
  const { appendCharacter, appendWeaponEx, poseTrack, presetScale } = await import('@sakugra/rig-core');
  const { appendClothPiece, simulateClothSet } = await import('@sakugra/cloth-sim');
  const { DEFAULT_OPTIONS, LOOKS, PART_ACCENT, TRANSPARENT, decideStrokeModes, renderCellWith } = await import('@sakugra/pixel-renderer');
  const p2 = await import('../../asset-vault/src/p2/index.ts');
  const rig = p2.shinobiRig();
  const { preset } = rig;
  const arsenal = p2.shinobiArsenal(preset);
  const rgb = paletteRgb(p2.SHINOBI_PALETTE);
  const SP = p2.SHINOBI_PART;
  const cam: CameraSpec = { cell_w: CELL_W, cell_h: CELL_H, origin_px: [CELL_W / 2, 105], ground_y_px: 106, metres_per_texel: 0.019, phi_deg: 0 };
  const W = CELL_W * LIFT * 2;
  const H = CELL_H * LIFT * 2;
  const g = { width: W, height: H, diffuseRgba: new Uint8Array(W * H * 4), normalRgba: new Uint8Array(W * H * 4), emissionRgba: new Uint8Array(W * H * 4), partIds: new Int32Array(W * H) };
  const bake = (state: (typeof SPRITE_POSES)[number]['state']) => {
    const ev = p2.evalState(state, preset);
    const track = poseTrack(preset, ev.clip);
    // shortcut: a still preview does not need a converged periodic cloth orbit (that bake is ~8 s); 3 loose cycles settle the scarf. Use the solver defaults if this ever feeds an animated export.
    const cloth = simulateClothSet(p2.shinobiWardrobe(preset, presetScale(preset), ev.wind), track, preset.metres_per_texel, { min_cycles: 2, max_cycles: 3, max_damping_raises: 0, tol_texels: 1, settle_ms: 600 });
    return { ev, track, cloth };
  };
  const baked = new Map<string, ReturnType<typeof bake>>();
  SPRITE_POSES.forEach((pose, i) => {
    if (!baked.has(pose.state)) baked.set(pose.state, bake(pose.state));
    const { ev, track, cloth } = baked.get(pose.state)!;
    const k = pose.key ?? ev.climax;
    const tick = track.key_ticks[k];
    const b = new FrameSceneBuilder(k, ev.clip.keys[k].t_ms);
    appendCharacter(b, preset, track, tick, { extras: rig.extras, weapons: [ev.meta[k].katana === 'drawn' ? arsenal.katana : arsenal.katanaSheathed], t_ms: ev.clip.keys[k].t_ms, period_ms: track.period_ms, noAnchors: true });
    appendWeaponEx(b, arsenal.sheath, track, tick, { partId: SP.sheath, switchBase: p2.SWITCH.sheath, noAnchor: true });
    if (ev.meta[k].kunai) appendWeaponEx(b, arsenal.kunai, track, tick, { partId: SP.kunai, switchBase: p2.SWITCH.kunai, noAnchor: true });
    cloth.pieces.forEach((piece, pi) => {
      const n = piece.spec.rows * piece.spec.cols * 3;
      appendClothPiece(b, piece.spec, piece.bake.positions.subarray(k * n, (k + 1) * n), SP.cloth + pi, p2.clothGeometry(piece.spec.id));
    });
    const scene = b.finish();
    const dir = DIR_ROW[pose.dir];
    const cell = renderCellWith(scene, cam, dir, LOOKS.sakugra_pixel, p2.SHINOBI_RAMPS, decideStrokeModes([scene], cam, dir), DEFAULT_OPTIONS);
    const ox = (i % 2) * CELL_W * LIFT;
    const oy = (i >> 1) * CELL_H * LIFT;
    for (let y = 0; y < CELL_H * LIFT; y++) {
      for (let x = 0; x < CELL_W * LIFT; x++) {
        const c = Math.floor(y / LIFT) * CELL_W + Math.floor(x / LIFT);
        const t = (oy + y) * W + ox + x;
        const ix = cell.index[c];
        if (ix !== TRANSPARENT) {
          g.diffuseRgba.set([rgb[ix * 3], rgb[ix * 3 + 1], rgb[ix * 3 + 2], 255], t * 4);
          g.normalRgba.set([cell.normal[c * 3], cell.normal[c * 3 + 1], cell.normal[c * 3 + 2], 255], t * 4);
          // The crimson scarf and obi carry the cartridge accent ink; every other part keeps its own id.
          const p = cell.part[c];
          g.partIds[t] = p >= SP.cloth ? PART_ACCENT : p === PART_ACCENT ? 3 : p > 0 ? p : 1;
        }
        const e = cell.emission[c];
        if (e !== TRANSPARENT) g.emissionRgba.set([rgb[e * 3], rgb[e * 3 + 1], rgb[e * 3 + 2], 255], t * 4);
      }
    }
  });
  return g;
}

/** Memoized 640x480 four-pose ShadowShinobi G-buffer (2x2 cells of 320x240: Walk, Dash, Slash, Idle order as SPRITE_POSES). */
export function getShinobiSpriteGbuffer(): Promise<CartridgeGbuffer> {
  spriteGbuffer ??= buildSpriteGbuffer();
  return spriteGbuffer;
}

async function renderSpriteSheet(cartridge: StyleCartridgeSpec): Promise<{ png: Uint8Array; width: number; height: number }> {
  const g = await getShinobiSpriteGbuffer();
  const { applyStyleCartridgeToGbuffer } = await import('@sakugra/pixel-renderer');
  const img = applyStyleCartridgeToGbuffer(cartridge.id, g, { ground: true, texelScale: LIFT });
  return { png: encodePng(img.width, img.height, img.rgba), width: img.width, height: img.height };
}

/** `sakugra_preview_cartridge`: one PNG plus its Zero-AI receipt, re-verified against the bytes it describes. */
export async function renderCartridgePreview(args: Record<string, unknown>): Promise<PreviewOutcome> {
  const cartridgeId = typeof args.cartridgeId === 'string' ? args.cartridgeId : 'dore_engraving';
  const cartridge = STYLE_CARTRIDGE_BY_ID[cartridgeId];
  if (!cartridge) return { error: `unknown cartridgeId "${cartridgeId}"` };
  // Programmatic default stays the brush spirit; the Atelier app always names `showcase` or `sprite`.
  const subject: PreviewSubject = (PREVIEW_SUBJECTS as readonly unknown[]).includes(args.subject) ? (args.subject as PreviewSubject) : 'kitsune';
  let png: Uint8Array;
  let width: number;
  let height: number;
  let tag: string;
  let kernel: string;
  const extra: Record<string, unknown> = {};
  let manifestOk = true;
  if (subject === 'showcase') {
    const rel = showcaseRel(cartridge);
    const file = join(ASSETS, rel);
    if (!existsSync(file)) return { error: `showcase plate ${rel} is not installed; use subject "sprite" or "kitsune"` };
    png = new Uint8Array(readFileSync(file));
    const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
    width = dv.getUint32(16);
    height = dv.getUint32(20);
    tag = `${width}x${height}`;
    kernel = 'site_plates/bake.ts';
    manifestOk = plateManifest().get(rel) === sha256Hex(png);
    extra.plate = rel;
    extra.manifest_sha256_match = manifestOk;
  } else if (subject === 'sprite') {
    ({ png, width, height } = await renderSpriteSheet(cartridge));
    tag = `${width}x${height}`;
    kernel = 'asset-vault/p2 shadow_shinobi + pixel-renderer/renderCellWith';
    extra.rig = 'shadow_shinobi';
    extra.layout = '2x2';
    extra.poses = SPRITE_POSES.map((p) => ({ label: p.label, state: p.state, dir: p.dir }));
  } else {
    const size = Math.min(256, Math.max(32, Math.round(Number(args.size ?? 128)) || 128));
    png = encodePng(size, size, renderCartridgePlate(cartridge, subject, size));
    width = height = size;
    tag = String(size);
    kernel = subject === 'kitsune' ? 'evalKitsuneFudeField' : 'emblemDiscSdf';
  }
  const pngSha = sha256Hex(png);
  const path = `preview/${cartridge.id}_${subject}_${tag}.png`;
  const receipt = createProvenanceReceipt({
    bundleId: `sakugra-preview-${cartridge.id}-${subject}-${tag}`,
    seed: cartridge.index,
    styleCartridges: [cartridge.id],
    kernels: [cartridge.kernel, kernel],
    assets: [{ path, bytes: png.byteLength, sha256: pngSha, dimensions: [width, height], format: 'png' }],
  });
  return {
    png,
    structured: {
      kind: 'preview',
      ok: true,
      cartridge: { id: cartridge.id, title: cartridge.title, shortCode: cartridge.shortCode, tier: cartridge.tier, kernel: cartridge.kernel },
      subject,
      width,
      height,
      png_sha256: pngSha,
      // True only when the receipt re-hashes to these exact bytes (and, for a showcase, the site manifest agrees).
      verified: manifestOk && verifyProvenanceReceipt(receipt, { [path]: png }).length === 0,
      ...extra,
      receipt,
    },
  };
}

/**
 * Median-cut `rgb` (n * 3) to at most `colours` and write an 8-bit indexed PNG. Truecolour thumbnails of 33 plates
 * came to ~600+ KB of base64; indexed, all 33 come to ~362 KB, inside the 400 KB app budget. Not used for receipts, so plain zlib is fine.
 */
function encodeIndexedPng(width: number, height: number, rgb: Uint8Array, colours: number): Uint8Array {
  const n = width * height;
  const boxes: number[][] = [Array.from({ length: n }, (_, i) => i)];
  while (boxes.length < colours) {
    let best = -1;
    let bestRange = 0;
    let bestCh = 0;
    boxes.forEach((box, bi) => {
      for (let ch = 0; ch < 3; ch++) {
        let lo = 255;
        let hi = 0;
        for (const i of box) {
          const v = rgb[i * 3 + ch];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        // Weighted by population so large flat areas are not starved by a few outliers.
        const score = (hi - lo) * Math.sqrt(box.length);
        if (hi > lo && score > bestRange) [best, bestRange, bestCh] = [bi, score, ch];
      }
    });
    if (best < 0) break;
    const sorted = boxes[best].sort((p, q) => rgb[p * 3 + bestCh] - rgb[q * 3 + bestCh]);
    // Split between two different values, as near the median as possible.
    let cut = sorted.length >> 1;
    while (cut < sorted.length - 1 && rgb[sorted[cut] * 3 + bestCh] === rgb[sorted[cut - 1] * 3 + bestCh]) cut++;
    if (rgb[sorted[cut] * 3 + bestCh] === rgb[sorted[cut - 1] * 3 + bestCh]) while (cut > 1 && rgb[sorted[cut] * 3 + bestCh] === rgb[sorted[cut - 1] * 3 + bestCh]) cut--;
    boxes.splice(best, 1, sorted.slice(0, cut), sorted.slice(cut));
  }
  const plte = new Uint8Array(boxes.length * 3);
  const raw = new Uint8Array((width + 1) * height);
  boxes.forEach((box, bi) => {
    const sum = [0, 0, 0];
    for (const i of box) {
      for (let ch = 0; ch < 3; ch++) sum[ch] += rgb[i * 3 + ch];
      raw[Math.floor(i / width) * (width + 1) + 1 + (i % width)] = bi;
    }
    plte.set(sum.map((s) => Math.round(s / box.length)), bi * 3);
  });
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 3;
  const chunk = (type: string, body: Uint8Array): Buffer => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    out.set(body, 8);
    out.writeUInt32BE(crc32(out, 4, 8 + body.length), 8 + body.length);
    return out;
  };
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', plte), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', new Uint8Array(0))]);
}

let thumbs: Record<string, string> | undefined;

/** `sakugra_app_pack_thumbs`: every installed showcase plate (all 33 once baked) box-filtered to 160x120, 64-colour indexed, base64 PNG keyed by cartridge id. */
export function renderPackThumbs(): Record<string, unknown> {
  if (!thumbs) {
    thumbs = {};
    for (const c of STYLE_CARTRIDGES) {
      const file = join(ASSETS, showcaseRel(c));
      if (!existsSync(file)) continue;
      const src = decodePng(new Uint8Array(readFileSync(file)));
      const fx = src.width / THUMB_W;
      const fy = src.height / THUMB_H;
      const rgb = new Uint8Array(THUMB_W * THUMB_H * 3);
      for (let y = 0; y < THUMB_H; y++) {
        for (let x = 0; x < THUMB_W; x++) {
          const sum = [0, 0, 0];
          let n = 0;
          for (let sy = Math.floor(y * fy); sy < Math.max(Math.floor(y * fy) + 1, Math.floor((y + 1) * fy)); sy++) {
            for (let sx = Math.floor(x * fx); sx < Math.max(Math.floor(x * fx) + 1, Math.floor((x + 1) * fx)); sx++) {
              for (let ch = 0; ch < 3; ch++) sum[ch] += src.rgba[(sy * src.width + sx) * 4 + ch];
              n++;
            }
          }
          rgb.set([Math.round(sum[0] / n), Math.round(sum[1] / n), Math.round(sum[2] / n)], (y * THUMB_W + x) * 3);
        }
      }
      thumbs[c.id] = Buffer.from(encodeIndexedPng(THUMB_W, THUMB_H, rgb, THUMB_COLOURS)).toString('base64');
    }
  }
  return { kind: 'pack_thumbs', ok: true, width: THUMB_W, height: THUMB_H, mimeType: 'image/png', count: Object.keys(thumbs).length, thumbs };
}
