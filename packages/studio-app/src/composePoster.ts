/**
 * `sakugra_compose_poster`: deterministic one-call Group F poster & reveal composer (`composePoster.ts`).
 *
 * Pipeline (every pass is integer/sqrt/detMath; same args -> same PNG bytes on every platform):
 *   1. subject G-buffer: vault founder atelier bust / dreamscape courtyard / peony bouquet / Penrose totem (p5),
 *      an orthographic sphere-traced liquid-mercury metaball cluster, or the vault ShadowShinobi (p2)
 *   2. any of the 33 Style Cartridges shades it over the cartridge's own ground
 *   3. optional T5 contour spark reveal (`sparkRevealProgress` 0..1) blooming into the shaded plate
 *   4. optional T2 spatial optics: domainWarp -> flutedGlass -> directionalSmear -> halationBloom
 *   5. optional poster kit type: Grotesk headline (0deg / 90deg / spiked), subhead, vertical Hangul lockup
 * Returns the PNG plus a Zero-AI provenance receipt (`ai_generated_pixels: 0`) re-verified against the bytes.
 */
import {
  GROTESK_CHARSET,
  GROTESK_MIXED_CHARSET,
  LIQUID_CHROME_DEFAULT_BALLS,
  STYLE_CARTRIDGE_BY_ID,
  createProvenanceReceipt,
  drawGroteskTextRgba,
  drawHangulLockupRgba,
  encodePng,
  evalMetaballClusterSdf,
  hexToRgbTuple,
  measureGroteskText,
  sha256Hex,
  verifyProvenanceReceipt,
  type GroteskVariant,
  type PosterOrientation,
  type SakugraProvenanceReceipt,
} from '@sakugra/contracts';
import {
  PART_ACCENT,
  applySpatialOpticsPass,
  applyStyleCartridgeToGbuffer,
  buildCartridgeSurfaceField,
  extractSurfaceContours,
  renderContourSparkRevealFrame,
  type CartridgeGbuffer,
  type SpatialOpticsOptions,
} from '@sakugra/pixel-renderer';
import { p5 } from '@sakugra/asset-vault';

export const POSTER_SUBJECTS = ['founder_bust', 'dreamscape_courtyard', 'peony_bouquet', 'penrose_totem', 'liquid_mercury', 'shinobi'] as const;
export type PosterSubject = (typeof POSTER_SUBJECTS)[number];
export const HEADLINE_STYLES = ['0deg', '90deg', 'spiked'] as const;
export type HeadlineStyle = (typeof HEADLINE_STYLES)[number];
export const POSTER_OPTICS = ['domainWarp', 'flutedGlass', 'directionalSmear', 'halationBloom'] as const;
export const DEFAULT_POSTER_CARTRIDGE = 'neoswiss_architectural_grid';

const OPTIC_SCHEMA = { oneOf: [{ type: 'boolean' }, { type: 'object', additionalProperties: { type: ['number', 'array'] } }] } as const;

/** JSON Schema for the MCP tool `inputSchema`. */
export const COMPOSE_POSTER_INPUT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    cartridgeId: { type: 'string', enum: Object.keys(STYLE_CARTRIDGE_BY_ID), default: DEFAULT_POSTER_CARTRIDGE },
    subject: { type: 'string', enum: [...POSTER_SUBJECTS], default: 'penrose_totem' },
    width: { type: 'integer', minimum: 128, maximum: 1600, default: 640 },
    height: { type: 'integer', minimum: 128, maximum: 1600, default: 800 },
    headline: { type: 'string', maxLength: 32, description: 'Grotesk headline (A-Z 0-9 . - / : + # _, upper-cased unless mixedCase is true).' },
    headlineStyle: { type: 'string', enum: [...HEADLINE_STYLES], default: '0deg' },
    subhead: { type: 'string', maxLength: 48 },
    mixedCase: { type: 'boolean', default: false, description: 'Opt-in lowercase a-z and extended punctuation in Grotesk headline/subhead.' },
    hangulTitle: { type: 'string', maxLength: 8, description: 'Hangul syllables for the vertical lockup, e.g. 서울 조형.' },
    optics: {
      type: 'object',
      description: 'T2 spatial optics; true = tuned defaults, or an object of numeric overrides.',
      properties: Object.fromEntries(POSTER_OPTICS.map((k) => [k, OPTIC_SCHEMA])),
      additionalProperties: false,
    },
    sparkRevealProgress: { type: 'number', minimum: 0, maximum: 1, description: 'T5 contour spark reveal progress.' },
  },
  additionalProperties: false,
};

export interface ComposedPoster {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly sha256: string;
  readonly cartridgeId: string;
  readonly subject: PosterSubject;
  readonly receipt: SakugraProvenanceReceipt;
  readonly verified: boolean;
  readonly layers: readonly string[];
}

type Rgb = readonly [number, number, number];

const SUBJECT_KERNEL: Record<PosterSubject, string> = {
  founder_bust: 'asset-vault/p5 rasterizeFounderBustGbuffer',
  dreamscape_courtyard: 'asset-vault/p5 rasterizeDreamscapeGbuffer',
  peony_bouquet: 'asset-vault/p5 rasterizePeonyGbuffer',
  penrose_totem: 'asset-vault/p5 renderPenroseTotemGbuffer',
  liquid_mercury: 'contracts/evalMetaballClusterSdf ortho sphere-trace',
  shinobi: 'asset-vault/p2 shadow_shinobi + pixel-renderer/renderCellWith',
};

/** Orthographic sphere-traced liquid-mercury cluster (viewer on +z); the smallest droplet carries the accent ink. */
function mercuryGbuffer(w: number, h: number): CartridgeGbuffer {
  const balls = LIQUID_CHROME_DEFAULT_BALLS;
  const k = 0.35;
  const sdf = (x: number, y: number, z: number): number => evalMetaballClusterSdf(x, y, z, balls, k);
  const s = Math.min(w, h) / 3.4;
  const cx = w / 2, cy = h * 0.55;
  const n = w * h;
  const diffuseRgba = new Uint8Array(n * 4), normalRgba = new Uint8Array(n * 4), partIds = new Uint8Array(n);
  const depth = new Float32Array(n).fill(4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ux = (x + 0.5 - cx) / s, uy = -(y + 0.5 - cy) / s;
      if (ux * ux + uy * uy > 2.9) continue;
      let z = 1.7, hit = false;
      for (let i = 0; i < 64 && z > -1.7; i++) {
        const d = sdf(ux, uy, z);
        if (d < 1e-3) { hit = true; break; }
        z -= Math.max(d, 1e-3);
      }
      if (!hit) continue;
      const e = 1e-3;
      let nx = sdf(ux + e, uy, z) - sdf(ux - e, uy, z), ny = sdf(ux, uy + e, z) - sdf(ux, uy - e, z), nz = sdf(ux, uy, z + e) - sdf(ux, uy, z - e);
      const il = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      nx *= il; ny *= il; nz *= il;
      let best = 0, bestD = 1e9;
      for (let b = 0; b < balls.length; b++) {
        const q = balls[b], d = Math.sqrt((ux - q.x) ** 2 + (uy - q.y) ** 2 + (z - q.z) ** 2) - q.r;
        if (d < bestD) { bestD = d; best = b; }
      }
      const t = y * w + x, o = t * 4;
      diffuseRgba.set([212, 216, 226, 255], o);
      normalRgba.set([Math.round((nx * 0.5 + 0.5) * 255), Math.round((ny * 0.5 + 0.5) * 255), Math.round((nz * 0.5 + 0.5) * 255), 255], o);
      partIds[t] = best === balls.length - 1 ? PART_ACCENT : 1;
      depth[t] = 2 - z;
    }
  }
  return { width: w, height: h, diffuseRgba, normalRgba, partIds, depth };
}

/** Slash pose (cell 2 of the 2x2 vault sheet), nearest-scaled into a centred subject box. */
async function shinobiGbuffer(w: number, h: number): Promise<{ g: CartridgeGbuffer; texelScale: number }> {
  const { getShinobiSpriteGbuffer } = await import('./mcpPreviewSprites.ts');
  const src = await getShinobiSpriteGbuffer();
  const CW = src.width / 2, CH = src.height / 2, ox = 0, oy = CH;
  const scale = Math.max(0.25, Math.min((w * 0.96) / CW, (h * 0.86) / CH));
  const bx = Math.round((w - CW * scale) / 2), by = Math.round(h - CH * scale - h * 0.04);
  const n = w * h;
  const g = { width: w, height: h, diffuseRgba: new Uint8Array(n * 4), normalRgba: new Uint8Array(n * 4), emissionRgba: new Uint8Array(n * 4), partIds: new Int32Array(n) };
  for (let y = 0; y < h; y++) {
    const sy = Math.floor((y - by) / scale);
    if (sy < 0 || sy >= CH) continue;
    for (let x = 0; x < w; x++) {
      const sx = Math.floor((x - bx) / scale);
      if (sx < 0 || sx >= CW) continue;
      const s = (oy + sy) * src.width + ox + sx, t = y * w + x;
      g.diffuseRgba.set(src.diffuseRgba.subarray(s * 4, s * 4 + 4), t * 4);
      if (src.normalRgba) g.normalRgba.set(src.normalRgba.subarray(s * 4, s * 4 + 4), t * 4);
      if (src.emissionRgba) g.emissionRgba.set(src.emissionRgba.subarray(s * 4, s * 4 + 4), t * 4);
      g.partIds[t] = src.partIds ? src.partIds[s] : 0;
    }
  }
  return { g, texelScale: Math.max(1, scale * 2) };
}

async function subjectGbuffer(subject: PosterSubject, w: number, h: number): Promise<{ g: CartridgeGbuffer; texelScale: number }> {
  const u = Math.max(1, Math.min(w, h) / 480);
  switch (subject) {
    case 'founder_bust': return { g: p5.rasterizeFounderBustGbuffer(w, h, { yawRad: 0.28, pitchRad: 0.08 }), texelScale: u };
    case 'dreamscape_courtyard': return { g: p5.rasterizeDreamscapeGbuffer(w, h, { shadow: false }), texelScale: u };
    case 'peony_bouquet': return { g: p5.rasterizePeonyGbuffer(w, h), texelScale: u };
    case 'penrose_totem': return { g: p5.renderPenroseTotemGbuffer(w, h), texelScale: u };
    case 'liquid_mercury': return { g: mercuryGbuffer(w, h), texelScale: u };
    case 'shinobi': return shinobiGbuffer(w, h);
  }
}

// ------------------------------------------------------------------ argument parsing

function intArg(v: unknown, name: string, def: number): number {
  if (v === undefined) return def;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 128 || v > 1600) throw new Error(`${name} must be an integer 128..1600`);
  return v;
}

function groteskArg(v: unknown, name: string, max: number, mixedCase = false): string | undefined {
  if (v === undefined || v === '') return undefined;
  if (typeof v !== 'string' || v.length > max) throw new Error(`${name} must be a string of at most ${max} characters`);
  if (mixedCase) {
    const text = [...v].filter((c) => GROTESK_MIXED_CHARSET.includes(c)).join('').trim();
    if (!text) throw new Error(`${name} has no Grotesk-renderable characters`);
    return text;
  }
  const text = [...v.toUpperCase()].filter((c) => GROTESK_CHARSET.includes(c)).join('').trim();
  if (!text) throw new Error(`${name} has no Grotesk-renderable characters (A-Z 0-9 . - / : + # _)`);
  return text;
}

const OPTIC_DEFAULTS = (w: number, h: number): Required<Omit<SpatialOpticsOptions, 'out'>> => {
  const u = Math.min(w, h) / 480;
  return {
    domainWarp: { ampPx: 5 * u, freqX: 2, freqY: 3, octaves: 2 },
    flutedGlass: { ribCount: 16, ampPx: 7 * u, dispersionPx: 2 * u, region: { x0: Math.round(w * 0.5), y0: 0, x1: w, y1: h } },
    directionalSmear: { angleRad: 0, lengthPx: 48 * u, decay: 3, mix: 0.85, lumaThreshold: 0.55 },
    halationBloom: { threshold: 0.7, radiusPx: 8 * u, strength: 0.5 },
  };
};

function opticsArg(v: unknown, w: number, h: number): SpatialOpticsOptions | undefined {
  if (v === undefined) return undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('optics must be an object');
  const defs = OPTIC_DEFAULTS(w, h);
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(v as Record<string, unknown>)) {
    if (!(POSTER_OPTICS as readonly string[]).includes(key)) throw new Error(`optics.${key} is not one of ${POSTER_OPTICS.join(', ')}`);
    if (val === false || val === undefined) continue;
    const merged: Record<string, unknown> = { ...defs[key as keyof typeof defs] };
    if (val !== true) {
      if (!val || typeof val !== 'object' || Array.isArray(val)) throw new Error(`optics.${key} must be true or an object of numeric overrides`);
      for (const [p, x] of Object.entries(val as Record<string, unknown>)) {
        const ok = p === 'tintRgb' ? Array.isArray(x) && x.length === 3 && x.every((c) => typeof c === 'number' && c >= 0 && c <= 1) : typeof x === 'number' && Number.isFinite(x);
        if (!ok || p === 'region' || p === 'mask') throw new Error(`optics.${key}.${p} must be a finite number${p === 'tintRgb' ? ' triple 0..1' : ''}`);
        merged[p] = x;
      }
    }
    out[key] = merged;
  }
  return Object.keys(out).length ? (out as SpatialOpticsOptions) : undefined;
}

// ------------------------------------------------------------------ composer

/** Compose one deterministic Group F poster / reveal plate with a verified Zero-AI provenance receipt. */
export async function composeSakugraPoster(args: Record<string, unknown> = {}): Promise<ComposedPoster> {
  const cartridgeId = args.cartridgeId === undefined ? DEFAULT_POSTER_CARTRIDGE : args.cartridgeId;
  const cartridge = typeof cartridgeId === 'string' ? STYLE_CARTRIDGE_BY_ID[cartridgeId] : undefined;
  if (!cartridge) throw new Error(`unknown cartridgeId "${String(cartridgeId)}" (expected one of the ${Object.keys(STYLE_CARTRIDGE_BY_ID).length} Style Cartridges)`);
  const rawSubject = args.subject ?? 'penrose_totem';
  const subject = (rawSubject === 'zeus_bust' ? 'founder_bust' : rawSubject) as PosterSubject;
  if (!POSTER_SUBJECTS.includes(subject)) throw new Error(`subject must be one of ${POSTER_SUBJECTS.join(', ')}`);
  const w = intArg(args.width, 'width', 640), h = intArg(args.height, 'height', 800);
  if (args.mixedCase !== undefined && typeof args.mixedCase !== 'boolean') throw new Error('mixedCase must be a boolean');
  const mixedCase = args.mixedCase === true;
  const headline = groteskArg(args.headline, 'headline', 32, mixedCase);
  const subhead = groteskArg(args.subhead, 'subhead', 48, mixedCase);
  const style = (args.headlineStyle ?? '0deg') as HeadlineStyle;
  if (!HEADLINE_STYLES.includes(style)) throw new Error(`headlineStyle must be one of ${HEADLINE_STYLES.join(', ')}`);
  let hangul: string | undefined;
  if (args.hangulTitle !== undefined && args.hangulTitle !== '') {
    const t = args.hangulTitle;
    if (typeof t !== 'string' || t.length > 8 || !/^[가-힣 ]+$/.test(t) || !t.trim()) throw new Error('hangulTitle must be 1..8 Hangul syllables (spaces allowed)');
    hangul = t.trim();
  }
  const optics = opticsArg(args.optics, w, h);
  const reveal = args.sparkRevealProgress;
  if (reveal !== undefined && (typeof reveal !== 'number' || !(reveal >= 0 && reveal <= 1))) throw new Error('sparkRevealProgress must be a number 0..1');

  const layers: string[] = [`subject:${subject}`, `cartridge:${cartridge.id}`];
  const kernels: string[] = [cartridge.kernel, SUBJECT_KERNEL[subject], 'pixel-renderer/cartridgeBridge'];

  // 1-2. subject G-buffer -> cartridge shade over its own ground (or 3. the T5 spark reveal into it).
  const { g, texelScale } = await subjectGbuffer(subject, w, h);
  let rgba: Uint8Array;
  if (reveal === undefined) {
    rgba = applyStyleCartridgeToGbuffer(cartridge.id, g, { ground: true, grid: false, texelScale }).rgba;
  } else {
    const field = buildCartridgeSurfaceField(g, { grid: false, texelScale });
    const shaded = applyStyleCartridgeToGbuffer(cartridge.id, g, { field, ground: true });
    const contours = extractSurfaceContours(field, { focusRel: [0.5, 0.42], ridgeThreshold: 0.22, maxPolylines: 256 });
    const bg = hexToRgbTuple(cartridge.paletteRamp[0]);
    rgba = renderContourSparkRevealFrame({
      contours, shadedRgba: shaded.rgba, progress: reveal, sparks: 96, segLen: Math.round(26 * texelScale), twinkles: 48,
      etchRgb: [96, 248, 255], sparkRgb: [255, 232, 140], background: [bg[0], bg[1], bg[2], 255],
    });
    layers.push(`contourReveal@${reveal}`);
    kernels.push('pixel-renderer/contourReveal');
  }

  // 4. T2 spatial optics (canonical order is fixed inside the pass).
  if (optics) {
    rgba = applySpatialOpticsPass(rgba, w, h, { ...optics, out: rgba });
    for (const k of POSTER_OPTICS) if (k in optics) layers.push(`optics:${k}`);
    kernels.push('pixel-renderer/spatialOptics');
  }

  // 5. poster kit type, inked against the plate's mean tone.
  if (headline || subhead || hangul) {
    let sum = 0, cnt = 0;
    for (let i = 0; i < w * h; i += 7, cnt++) sum += 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
    const ink: Rgb = sum / cnt < 118 ? [244, 239, 230] : [18, 16, 14];
    const accent = hexToRgbTuple(cartridge.accentHex);
    const pad = Math.round(Math.min(w, h) * 0.05);
    const hSize = hangul ? Math.floor(Math.min(w * 0.12, ((h - 2 * pad) / [...hangul].length) * 0.9)) : 0;
    if (hangul) {
      drawHangulLockupRgba(rgba, w, h, w - pad - hSize, pad, hangul, accent, { sizePx: hSize, orientation: 'vertical', ieung: 'beads' });
      layers.push('hangul:vertical');
      kernels.push('contracts/posterKitHangul');
    }
    if (headline || subhead) kernels.push('contracts/posterKitGrotesk');
    if (headline) {
      const variant: GroteskVariant = style === 'spiked' ? 'spiked' : 'solid';
      const orientation: PosterOrientation = style === '90deg' ? 'vertical_ccw' : 'horizontal';
      const em = measureGroteskText(headline, { capHeightPx: 100, weight: 0.22, variant, mixedCase }).advancePx / 100;
      const run = style === '90deg' ? h - 2 * pad : w - 2 * pad - (hangul ? hSize + pad : 0);
      // Spikes reach ~0.5 cap past both ends of the run.
      const cap = Math.max(8, Math.floor(Math.min(run / (em + (style === 'spiked' ? 1.1 : 0)), (style === '90deg' ? w : h) * 0.14)));
      const sp = style === 'spiked' ? Math.ceil(cap * 0.5) : 0;
      drawGroteskTextRgba(rgba, w, h, pad + sp, pad + sp, headline, ink, { capHeightPx: cap, weight: 0.22, variant, orientation, mixedCase });
      layers.push(`grotesk:${style}`);
    }
    if (subhead) {
      const x0 = pad + (headline && style === '90deg' ? Math.round(w * 0.16) : 0);
      const em = measureGroteskText(subhead, { capHeightPx: 100, mixedCase }).advancePx / 100;
      const cap = Math.max(8, Math.floor(Math.min((w - x0 - pad - (hangul ? hSize + pad : 0)) / em, h * 0.035)));
      drawGroteskTextRgba(rgba, w, h, x0, h - pad - cap, subhead, accent, { capHeightPx: cap, mixedCase });
      layers.push('grotesk:subhead');
    }
  }

  const png = encodePng(w, h, rgba);
  const sha256 = sha256Hex(png);
  const path = `sakugra-poster-${cartridge.id}-${subject}.png`;
  const canon = JSON.stringify([cartridge.id, subject, w, h, headline, style, subhead, hangul, optics ?? null, reveal ?? null, ...(mixedCase ? [true] : [])]);
  const receipt = createProvenanceReceipt({
    bundleId: `sakugra-poster-${cartridge.id}-${subject}`,
    seed: parseInt(sha256Hex(new TextEncoder().encode(canon)).slice(0, 8), 16),
    styleCartridges: [cartridge.id],
    kernels,
    assets: [{ path, bytes: png.byteLength, sha256, dimensions: [w, h], format: 'png' }],
  });
  const verified = receipt.zero_ai_attestation.ai_generated_pixels === 0 && verifyProvenanceReceipt(receipt, { [path]: png }).length === 0;
  return { png, width: w, height: h, sha256, cartridgeId: cartridge.id, subject, receipt, verified, layers };
}
