/**
 * Sakugra v4.1 Multi-Shot Cinema Sequencer Transitions, Merkle Cache, Signal Modulation & Accent Optics.
 * Deterministic `detMath` only, zero AI pixels, LF-only.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CINEMA_TRANSITION_DEFAULT_FRAMES, PI, blendRgbaPixel, clamp, clamp01, decodePng, detHash01,
  encodePng, paintSdfRgba, resolveSequenceCartridgeCode, sha256Hex, sin, smoothstep,
  type CinemaAudioSignalEnvelope, type CinemaRenderedPasses, type CinemaSequenceDoc,
  type CinemaShotBackend, type CinemaTransitionSpec, type Vec3,
} from '@sakugra/contracts';
import { runVfxPassGraph } from '@sakugra/cinema-gpu';
import { applySpatialOpticsPass, applyStyleCartridgeToGbuffer } from '@sakugra/pixel-renderer';
import { FilmShotCache } from './filmMerkleCache.ts';
import { FILM_COBALT, FILM_INK, FILM_PAPER, FILM_VERMILION, filmLatticeHash } from './filmTimeline.ts';
import { renderShotPeelFrame, type ShotPeelPasses } from './shotPeel.ts';

export interface CinemaSequenceCacheStats { readonly hits: number; readonly misses: number; readonly diskHits: number; }
export interface CinemaSequenceShotCacheOptions { readonly cacheDir?: string; }

interface CachedPassMeta {
  readonly width: number; readonly height: number; readonly frame: number;
  readonly shotId: string; readonly shotIndex: number; readonly backend: CinemaShotBackend;
  readonly cartridgeId: string; readonly cartridgeCode: string; readonly accentCartridgeIds: readonly string[];
  readonly shotMerkleHash: string; readonly hasDepth: boolean; readonly hasClay: boolean;
}

const EMPTY_BUF = new Uint8Array(0);
const fKey = (h: string, f: number): string => `${h}:${f}`;
const dStem = (dir: string, h: string, f: number): string => join(dir, `${h.slice(0, 32)}_f${f}`);

function toMeta(p: CinemaRenderedPasses): CachedPassMeta {
  const n = p.width * p.height * 4;
  return {
    width: p.width, height: p.height, frame: p.frame, shotId: p.shotId, shotIndex: p.shotIndex,
    backend: p.backend, cartridgeId: p.cartridgeId, cartridgeCode: p.cartridgeCode,
    accentCartridgeIds: [...p.accentCartridgeIds], shotMerkleHash: p.shotMerkleHash,
    hasDepth: p.depthRgba?.length === n, hasClay: p.clayRgba?.length === n,
  };
}

function fromBufs(m: CachedPassMeta, b: readonly Uint8Array[]): CinemaRenderedPasses {
  return {
    width: m.width, height: m.height, frame: m.frame, shotId: m.shotId, shotIndex: m.shotIndex,
    backend: m.backend, cartridgeId: m.cartridgeId, cartridgeCode: m.cartridgeCode,
    accentCartridgeIds: [...m.accentCartridgeIds],
    finalRgba: b[0], baseToneRgba: b[1], normalRgba: b[2], shadowMask: b[3], partIds: b[4],
    ...(m.hasDepth && b[5]?.length ? { depthRgba: b[5] } : {}),
    ...(m.hasClay && b[6]?.length ? { clayRgba: b[6] } : {}),
    shotMerkleHash: m.shotMerkleHash, cacheHit: true, ai_generated_pixels: 0,
  };
}

/** Hybrid memory (`FilmShotCache`) + optional disk Merkle cache keyed by `(shotHash, localFrame)`. */
export class CinemaSequenceShotCache {
  private readonly mem = new FilmShotCache();
  private readonly metas = new Map<string, CachedPassMeta>();
  private readonly defaultDir?: string;
  private hits = 0;
  private misses = 0;
  private diskHits = 0;

  constructor(opts: CinemaSequenceShotCacheOptions = {}) { this.defaultDir = opts.cacheDir; }
  get stats(): CinemaSequenceCacheStats { return { hits: this.hits, misses: this.misses, diskHits: this.diskHits }; }
  clear(): void { this.metas.clear(); }

  getFrame(shotHash: string, localFrame: number, cacheDir?: string): CinemaRenderedPasses | undefined {
    const key = fKey(shotHash, localFrame), meta = this.metas.get(key);
    if (meta) {
      const bufs = this.mem.getShotFrames(key);
      if (bufs && bufs.length >= 5) { this.hits++; return fromBufs(meta, bufs); }
    }
    const dir = cacheDir ?? this.defaultDir;
    if (dir) {
      const loaded = this.readDisk(dir, shotHash, localFrame);
      if (loaded) { this.storeMem(key, loaded); this.hits++; this.diskHits++; return loaded; }
    }
    this.misses++;
    return undefined;
  }

  setFrame(shotHash: string, localFrame: number, passes: CinemaRenderedPasses, cacheDir?: string): void {
    this.storeMem(fKey(shotHash, localFrame), passes);
    const dir = cacheDir ?? this.defaultDir;
    if (dir) this.writeDisk(dir, shotHash, localFrame, passes);
  }

  private storeMem(key: string, p: CinemaRenderedPasses): void {
    this.metas.set(key, toMeta(p));
    this.mem.setShotFrames(key, [p.finalRgba, p.baseToneRgba, p.normalRgba, p.shadowMask, p.partIds, p.depthRgba ?? EMPTY_BUF, p.clayRgba ?? EMPTY_BUF]);
  }

  private writeDisk(dir: string, shotHash: string, localFrame: number, p: CinemaRenderedPasses): void {
    mkdirSync(dir, { recursive: true });
    const stem = dStem(dir, shotHash, localFrame), m = toMeta(p), nPx = p.width * p.height;
    const pack = new Uint8Array(nPx * (10 + (m.hasDepth ? 4 : 0) + (m.hasClay ? 4 : 0)));
    let o = 0;
    for (const seg of [p.baseToneRgba, p.normalRgba, p.shadowMask, p.partIds, ...(m.hasDepth && p.depthRgba ? [p.depthRgba] : []), ...(m.hasClay && p.clayRgba ? [p.clayRgba] : [])]) {
      pack.set(seg, o); o += seg.length;
    }
    writeFileSync(`${stem}.final.png`, encodePng(p.width, p.height, p.finalRgba));
    writeFileSync(`${stem}.aovs.bin`, pack);
    writeFileSync(`${stem}.meta.json`, `${JSON.stringify({ ...m, finalSha256: sha256Hex(p.finalRgba) })}\n`, 'utf8');
  }

  private readDisk(dir: string, shotHash: string, localFrame: number): CinemaRenderedPasses | undefined {
    const stem = dStem(dir, shotHash, localFrame), mp = `${stem}.meta.json`, pp = `${stem}.final.png`, ap = `${stem}.aovs.bin`;
    if (!existsSync(mp) || !existsSync(pp) || !existsSync(ap)) return undefined;
    try {
      const m = JSON.parse(readFileSync(mp, 'utf8')) as CachedPassMeta & { finalSha256?: string };
      if (m.shotMerkleHash !== shotHash) return undefined;
      const dec = decodePng(new Uint8Array(readFileSync(pp)));
      if (dec.width !== m.width || dec.height !== m.height) return undefined;
      if (m.finalSha256 && sha256Hex(dec.rgba) !== m.finalSha256) return undefined;
      const pack = new Uint8Array(readFileSync(ap)), nPx = m.width * m.height;
      if (pack.length !== nPx * (10 + (m.hasDepth ? 4 : 0) + (m.hasClay ? 4 : 0))) return undefined;
      let o = 0;
      const take = (len: number) => pack.slice(o, (o += len));
      return fromBufs(m, [dec.rgba, take(nPx * 4), take(nPx * 4), take(nPx), take(nPx), m.hasDepth ? take(nPx * 4) : EMPTY_BUF, m.hasClay ? take(nPx * 4) : EMPTY_BUF]);
    } catch { return undefined; }
  }
}

const PART_LUT: ReadonlyMap<number, number> = (() => {
  const m = new Map<number, number>();
  for (let p = 1; p <= 255; p++) m.set((((p * 67) & 255) << 16) | (((p * 131 + 50) & 255) << 8) | ((p * 197 + 90) & 255), p);
  return m;
})();

/** Recover exact semantic `partIds` from `renderUnifiedScene`'s `partMaskRgba` + `depthRgba`. */
export function extractPartIdsFromMaskRgba(mask: Uint8Array | undefined, depth: Uint8Array | undefined, w: number, h: number): Uint8Array {
  const n = w * h, out = new Uint8Array(n);
  if (!mask || mask.length !== n * 4) return out;
  for (let k = 0; k < n; k++) {
    const o = k * 4, r = mask[o], g = mask[o + 1], b = mask[o + 2];
    if (r === 12 && g === 12 && b === 16 && (!depth || depth[o] === 0)) continue;
    out[k] = PART_LUT.get((r << 16) | (g << 8) | b) ?? (depth && depth[o] > 0 ? 1 : 0);
  }
  return out;
}

/** Derive physical cast-umbra `shadowMask` (0..255) and matte studio clay RGBA from Base Tone + Normals. */
export function deriveShadowAndClayPasses(
  base: Uint8Array, nrm: Uint8Array, pids: Uint8Array, w: number, h: number, ld: Vec3 = [-0.45, 0.6, 0.66],
): { readonly shadowMask: Uint8Array; readonly clayRgba: Uint8Array } {
  const n = w * h, shadowMask = new Uint8Array(n), clayRgba = new Uint8Array(n * 4);
  const ll = Math.sqrt(ld[0] ** 2 + ld[1] ** 2 + ld[2] ** 2) || 1, lx = ld[0] / ll, ly = ld[1] / ll, lz = ld[2] / ll;
  for (let k = 0; k < n; k++) {
    const o = k * 4;
    if (!pids[k]) { shadowMask[k] = 255; clayRgba[o] = 18; clayRgba[o + 1] = 17; clayRgba[o + 2] = 20; clayRgba[o + 3] = 255; continue; }
    const nx = nrm[o] / 127.5 - 1, ny = nrm[o + 1] / 127.5 - 1, nz = nrm[o + 2] / 127.5 - 1;
    const ndl = clamp01(nx * lx + ny * ly + nz * lz), fill = clamp01(nx * 0.45 + ny * 0.25 + nz * 0.6);
    const lum = (0.299 * base[o] + 0.587 * base[o + 1] + 0.114 * base[o + 2]) / 255;
    shadowMask[k] = Math.round(smoothstep(0.12, 0.68, clamp01(ndl * 0.78 + lum * 0.22)) * 255);
    const s = 0.24 + ndl * 0.64 + fill * 0.14;
    clayRgba[o] = Math.min(255, Math.round(226 * s)); clayRgba[o + 1] = Math.min(255, Math.round(220 * s));
    clayRgba[o + 2] = Math.min(255, Math.round(209 * s)); clayRgba[o + 3] = 255;
  }
  return { shadowMask, clayRgba };
}

export interface CinemaSignalModValues {
  readonly inkWeight: number; readonly halftoneEnergy: number; readonly rimLight: number;
  readonly cameraImpulse: number; readonly grit: number; readonly bloom: number;
}
export const ZERO_SIGNAL_MOD: CinemaSignalModValues = Object.freeze({ inkWeight: 0, halftoneEnergy: 0, rimLight: 0, cameraImpulse: 0, grit: 0, bloom: 0 });

/** Evaluate beat-coupled modulation at `frame`, locked strictly to zero during `inSettleHold`. */
export function evalCinemaSignalModulation(
  doc: CinemaSequenceDoc, shotId: string, frame: number, inSettleHold: boolean, env?: CinemaAudioSignalEnvelope,
): CinemaSignalModValues {
  if (inSettleHold || !env || !doc.signalCoupling?.length) return ZERO_SIGNAL_MOD;
  const acc = { ink_weight: 0, halftone_energy: 0, rim_light: 0, camera_impulse: 0, grit: 0, bloom: 0 };
  const srcMap = { sub_bass: env.subBass, transient: env.transient, rms: env.rms, beat_phase: env.beatPhase };
  for (const r of doc.signalCoupling) {
    if (r.shotIds?.length && !r.shotIds.includes(shotId)) continue;
    const arr = srcMap[r.source], raw = frame >= 0 && frame < arr.length && Number.isFinite(arr[frame]) ? clamp01(arr[frame]) : 0;
    if (r.threshold !== undefined && raw < r.threshold) continue;
    acc[r.target] += clamp(raw * r.gain + (r.bias ?? 0), -1, 1);
  }
  return {
    inkWeight: clamp(acc.ink_weight, -0.6, 0.8), halftoneEnergy: clamp(acc.halftone_energy, -0.6, 0.8),
    rimLight: clamp(acc.rim_light, -0.5, 0.8), cameraImpulse: clamp(acc.camera_impulse, -0.8, 0.8),
    grit: clamp(acc.grit, -0.5, 0.8), bloom: clamp(acc.bloom, 0, 0.85),
  };
}

/** Apply subtle beat-coupled rim light, ink contrast, grit, and bloom to a styled frame. */
export function applySignalModToFrame(
  rgba: Uint8Array, nrm: Uint8Array, pids: Uint8Array, w: number, h: number, frame: number, seed: number, m: CinemaSignalModValues,
): Uint8Array {
  const rim = Math.abs(m.rimLight) > 0.01, ink = Math.abs(m.inkWeight) > 0.01, gr = Math.abs(m.grit) > 0.01, bl = m.bloom > 0.03;
  if (!rim && !ink && !gr && !bl) return rgba;
  let out: Uint8Array = rgba.slice();
  if (rim || ink || gr) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x, o = k * 4;
      let r = out[o], g = out[o + 1], b = out[o + 2];
      if (rim && pids[k]) {
        const l = (1 - clamp01(Math.abs(nrm[o + 2] / 127.5 - 1))) ** 2 * m.rimLight * 56;
        r += l * 0.96; g += l * 0.98; b += l * 1.06;
      }
      if (ink && pids[k] && (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.34) {
        const ki = clamp(1 - m.inkWeight * 0.24, 0.72, 1.15); r *= ki; g *= ki; b *= ki;
      }
      if (gr) { const gn = (detHash01(x, y, seed + frame * 29) - 0.5) * m.grit * 24; r += gn; g += gn; b += gn; }
      out[o] = clamp(Math.round(r), 0, 255); out[o + 1] = clamp(Math.round(g), 0, 255); out[o + 2] = clamp(Math.round(b), 0, 255);
    }
  }
  if (bl) out = applySpatialOpticsPass(out, w, h, { halationBloom: { threshold: 0.72, radiusPx: Math.max(2, Math.round(Math.min(w, h) * 0.012)), strength: clamp(m.bloom * 0.42, 0.05, 0.38) } });
  return out;
}

function drawReticleBox(rgba: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number): void {
  const c = Math.max(4, Math.round(Math.min(Math.max(8, x1 - x0), Math.max(8, y1 - y0)) * 0.2));
  const seg = (ax: number, ay: number, bx: number, by: number, rgb: readonly [number, number, number]) => {
    paintSdfRgba(rgba, w, h, Math.min(ax, bx) - 1, Math.min(ay, by) - 1, Math.max(ax, bx) + 1, Math.max(ay, by) + 1,
      (px, py) => ax === bx ? Math.max(Math.abs(px - ax) - 0.6, Math.min(ay, by) - py, py - Math.max(ay, by))
        : Math.max(Math.abs(py - ay) - 0.6, Math.min(ax, bx) - px, px - Math.max(ax, bx)), [rgb[0], rgb[1], rgb[2]]);
  };
  for (const [ax, ay, bx, by, col] of [
    [x0, y0, x0 + c, y0, FILM_VERMILION], [x0, y0, x0, y0 + c, FILM_VERMILION],
    [x1 - c, y0, x1, y0, FILM_VERMILION], [x1, y0, x1, y0 + c, FILM_VERMILION],
    [x0, y1, x0 + c, y1, FILM_COBALT], [x0, y1 - c, x0, y1, FILM_COBALT],
    [x1 - c, y1, x1, y1, FILM_COBALT], [x1, y1 - c, x1, y1, FILM_COBALT],
  ] as const) seg(ax, ay, bx, by, col);
  const cx = Math.round((x0 + x1) * 0.5), cy = Math.round((y0 + y1) * 0.5), arm = Math.max(3, Math.round(Math.min(w, h) * 0.014));
  seg(cx - arm, cy, cx + arm, cy, FILM_PAPER); seg(cx, cy - arm, cx, cy + arm, FILM_PAPER);
}

/** Apply a restrained accent optic pass (`C15`, `D19`, `F29`, `F32`, etc.) over a hero print. */
export function applyAccentOpticPass(
  finalRgba: Uint8Array,
  p: { readonly width: number; readonly height: number; readonly baseToneRgba: Uint8Array; readonly normalRgba: Uint8Array; readonly shadowMask: Uint8Array; readonly partIds: Uint8Array },
  accentIdOrCode: string,
  opts: { readonly frame: number; readonly seed: number; readonly energy?: number },
): Uint8Array {
  const res = resolveSequenceCartridgeCode(accentIdOrCode);
  if (!res) return finalRgba;
  const { width: w, height: h, partIds: pids, normalRgba: nrm, baseToneRgba: base, shadowMask: sh } = p;
  const n = w * h, energy = clamp01(opts.energy ?? 0.35);

  if (res.id === 'hyperbloom_fluted_halation') {
    return applySpatialOpticsPass(finalRgba, w, h, {
      flutedGlass: { ribCount: 10, ampPx: Math.max(1.5, w * 0.0038), dispersionPx: 1.0, region: { x0: Math.round(w * 0.76), y0: Math.round(h * 0.06), x1: w, y1: Math.round(h * 0.80) } },
      halationBloom: { threshold: 0.74, radiusPx: Math.max(2, Math.round(Math.min(w, h) * 0.014)), strength: 0.16 + energy * 0.14, tintRgb: [1, 0.95, 0.9] },
    });
  }
  if (res.id === 'quadtree_reticles') {
    const out = finalRgba.slice();
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (pids[y * w + x]) {
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
    }
    if (x1 <= x0 || y1 <= y0) { x0 = Math.round(w * 0.25); x1 = Math.round(w * 0.75); y0 = Math.round(h * 0.2); y1 = Math.round(h * 0.8); }
    const pad = Math.max(4, Math.round(Math.min(w, h) * 0.025));
    drawReticleBox(out, w, h, Math.max(2, x0 - pad), Math.max(2, y0 - pad), Math.min(w - 3, x1 + pad), Math.min(h - 3, y1 + pad));
    return out;
  }
  if (res.id === 'raw_sakuga_impact') {
    const out = finalRgba.slice(), mix = 0.22 + energy * 0.35;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const k = y * w + x, id = pids[k];
      if (!id || (pids[k - 1] === id && pids[k + 1] === id && pids[k - w] === id && pids[k + w] === id)) continue;
      for (let c = 0; c < 3; c++) out[k * 4 + c] = Math.round(out[k * 4 + c] + (FILM_VERMILION[c] - out[k * 4 + c]) * mix);
    }
    return out;
  }
  if (res.id === 'crt_shadow_mask') {
    const out = finalRgba.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, sc = y % 2 === 0 ? 1 : 0.88, tr = x % 3;
      for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, Math.round(out[o + c] * (tr === c ? 1.08 : 0.92) * sc));
    }
    return out;
  }
  if (res.id === 'haunted_phosphor' || res.id === 'liminal_digicam_monolith') {
    const effect = res.id === 'haunted_phosphor' ? 'vhs_1998_nightshot' : 'minidv_2000s';
    return runVfxPassGraph({ width: w, height: h, beautyRgba: finalRgba }, { passes: [{ kind: 'optical', effect, intensity: 0.28, frame: opts.frame, seed: opts.seed }] }).rgba;
  }
  if (res.id === 'spark_contour_mythic' || res.id === 'angelcore_silver_foil') {
    const out = finalRgba.slice(), tint = res.id === 'angelcore_silver_foil' ? [242, 246, 255] : [255, 224, 152];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (!pids[k]) continue;
      const o = k * 4, rim = (1 - clamp01(Math.abs(nrm[o + 2] / 127.5 - 1))) ** 3;
      const edge = (x > 0 && !pids[k - 1]) || (x + 1 < w && !pids[k + 1]) || (y > 0 && !pids[k - w]) || (y + 1 < h && !pids[k + w]);
      const a = Math.max(edge ? 0.58 : 0, rim >= 0.18 ? clamp01((rim - 0.18) * 0.9) : 0);
      if (a > 0) for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, Math.round(out[o + c] + (tint[c] - out[o + c]) * a));
    }
    return out;
  }
  if (res.id === 'technical_xray_4pass') {
    const out = finalRgba.slice(), cx = w * 0.5, cy = h * 0.5, rad = Math.min(w, h) * 0.28;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const dx = x - cx, dy = y - cy, d = Math.sqrt(dx * dx + dy * dy);
      const k = y * w + x, o = k * 4;
      if (Math.abs(d - rad) < 1.0) {
        const a = 0.52;
        out[o] = Math.round(out[o] * (1 - a) + FILM_COBALT[0] * a);
        out[o + 1] = Math.round(out[o + 1] * (1 - a) + FILM_COBALT[1] * a);
        out[o + 2] = Math.round(out[o + 2] * (1 - a) + FILM_COBALT[2] * a);
      } else if (d < rad && pids[k]) {
        const edge = pids[k - 1] !== pids[k] || pids[k + 1] !== pids[k] || pids[k - w] !== pids[k] || pids[k + w] !== pids[k];
        const rim = (1 - clamp01(Math.abs(nrm[o + 2] / 127.5 - 1))) ** 3;
        if (edge || rim > 0.42) {
          const a = edge ? 0.55 : clamp01((rim - 0.42) * 0.6);
          out[o] = Math.min(255, Math.round(out[o] * (1 - a) + 120 * a));
          out[o + 1] = Math.min(255, Math.round(out[o + 1] * (1 - a) + 188 * a));
          out[o + 2] = Math.min(255, Math.round(out[o + 2] * (1 - a) + 245 * a));
        }
      }
    }
    return out;
  }
  const sub = base.slice();
  for (let k = 0; k < n; k++) sub[k * 4 + 3] = pids[k] ? 255 : 0;
  const sec = applyStyleCartridgeToGbuffer(res.id, { width: w, height: h, diffuseRgba: sub, normalRgba: nrm, shadowMask: sh, partIds: pids }, { ground: false, grid: false, upscale2x: false });
  const out = finalRgba.slice();
  for (let k = 0; k < n; k++) { const o = k * 4; if (sec.rgba[o + 3]) for (let c = 0; c < 3; c++) out[o + c] = Math.round(out[o + c] * 0.8 + sec.rgba[o + c] * 0.2); }
  return out;
}

function directionalSmear(src: Uint8Array, w: number, h: number, radius: number, axis: 'x' | 'y'): Uint8Array {
  if (radius < 1) return src.slice();
  const out = new Uint8Array(src.length), span = 2 * radius + 1, sum = [0, 0, 0, 0];
  const outer = axis === 'x' ? h : w, inner = axis === 'x' ? w : h;
  const idx = (o: number, i: number) => (axis === 'x' ? o * w + i : i * w + o) * 4;
  for (let o = 0; o < outer; o++) {
    sum.fill(0);
    for (let k = -radius; k <= radius; k++) { const s = idx(o, clamp(k, 0, inner - 1)); for (let c = 0; c < 4; c++) sum[c] += src[s + c]; }
    for (let i = 0; i < inner; i++) {
      const d = idx(o, i);
      for (let c = 0; c < 4; c++) out[d + c] = Math.round(sum[c] / span);
      const a = idx(o, Math.min(inner - 1, i + radius + 1)), r = idx(o, Math.max(0, i - radius));
      for (let c = 0; c < 4; c++) sum[c] += src[a + c] - src[r + c];
    }
  }
  return out;
}

function blendRgba(a: Uint8Array, b: Uint8Array, t: number): Uint8Array {
  const out = new Uint8Array(a.length), inv = 1 - t;
  for (let i = 0; i < out.length; i += 4) {
    out[i] = Math.round(a[i] * inv + b[i] * t); out[i + 1] = Math.round(a[i + 1] * inv + b[i + 1] * t);
    out[i + 2] = Math.round(a[i + 2] * inv + b[i + 2] * t); out[i + 3] = 255;
  }
  return out;
}

/** Deterministic cross-shot transition compositor supporting all 7 Sakugra cinema transitions. */
export function applyCinemaSequenceTransition(
  incomingPasses: CinemaRenderedPasses, outgoingPasses: CinemaRenderedPasses | undefined,
  spec: CinemaTransitionSpec, localFrame: number, shotSeed: number,
): CinemaRenderedPasses {
  if (spec.kind === 'HARD_CUT') return incomingPasses;
  const win = Math.max(0, Math.round(spec.durationFrames ?? CINEMA_TRANSITION_DEFAULT_FRAMES[spec.kind]));
  if (win <= 0 || localFrame < 0 || localFrame >= win) return incomingPasses;

  const w = incomingPasses.width, h = incomingPasses.height, inc = incomingPasses.finalRgba;
  const outSrc = outgoingPasses && spec.outgoingBlend !== false && outgoingPasses.width === w && outgoingPasses.height === h ? outgoingPasses.finalRgba : undefined;
  const p = clamp01((localFrame + 0.5) / win), amt = clamp01(1 - localFrame / win), axis = spec.wipeAxis ?? 'x';
  let comp: Uint8Array;

  if (spec.kind === 'WHIP_BLUR') {
    const base = outSrc ? blendRgba(outSrc, inc, smoothstep(0.12, 0.88, p)) : inc;
    const r = Math.max(1, Math.round(amt * (0.55 + 0.45 * sin(p * PI)) * Math.max(3, Math.round((axis === 'y' ? h : w) / 18))));
    comp = directionalSmear(base, w, h, r, axis === 'y' ? 'y' : 'x');
  } else if (spec.kind === 'NEGATIVE_FLASH') {
    const base = outSrc && localFrame === 0 ? blendRgba(outSrc, inc, 0.72) : inc;
    comp = new Uint8Array(base.length);
    for (let i = 0; i < base.length; i += 4) { for (let c = 0; c < 3; c++) comp[i + c] = Math.round(base[i + c] + (255 - 2 * base[i + c]) * amt); comp[i + 3] = 255; }
  } else if (spec.kind === 'FLASH_CUT') {
    const base = outSrc && localFrame === 0 ? blendRgba(outSrc, inc, 0.55) : inc, fl = amt * 0.92;
    comp = new Uint8Array(base.length);
    for (let i = 0; i < base.length; i += 4) { for (let c = 0; c < 3; c++) comp[i + c] = Math.round(base[i + c] + (FILM_PAPER[c] - base[i + c]) * fl); comp[i + 3] = 255; }
  } else if (spec.kind === 'ASCII_LOCK') {
    const base = outSrc ? blendRgba(outSrc, inc, smoothstep(0, 0.65, p)) : inc;
    const cell = Math.max(2, Math.round(1 + (Math.max(4, Math.round(Math.min(w, h) / 36)) * 2 - 1) * amt));
    comp = new Uint8Array(base.length);
    for (let y = 0; y < h; y++) {
      const sy = Math.min(h - 1, Math.floor(y / cell) * cell + (cell >> 1)), rb = cell >= 5 && y % cell === 0;
      for (let x = 0; x < w; x++) {
        const s = (sy * w + Math.min(w - 1, Math.floor(x / cell) * cell + (cell >> 1))) * 4, d = (y * w + x) * 4;
        const dim = rb || (cell >= 5 && x % cell === 0) ? 0.86 : 1;
        comp[d] = Math.round(base[s] * dim); comp[d + 1] = Math.round(base[s + 1] * dim); comp[d + 2] = Math.round(base[s + 2] * dim); comp[d + 3] = 255;
      }
    }
  } else if (spec.kind === 'AOV_PEEL') {
    const n = w * h, sil = incomingPasses.baseToneRgba.slice();
    let any = false;
    for (let k = 0; k < n; k++) if (incomingPasses.partIds[k]) { any = true; break; }
    if (any) for (let k = 0; k < n; k++) sil[k * 4 + 3] = incomingPasses.partIds[k] ? 255 : 0;
    const peel: ShotPeelPasses = {
      width: w, height: h, baseToneRgba: sil, normalRgba: incomingPasses.normalRgba,
      shadowMask: incomingPasses.shadowMask, partIds: incomingPasses.partIds, cartridgeRgba: inc, ...(outSrc ? { wireframeRgba: outSrc } : {}),
    };
    comp = renderShotPeelFrame(peel, { fromFrame: 0, toFrame: win, direction: 'rig_to_styled', wipeAxis: axis, stages: ['cartridge', 'normals_shadow', 'base_tone', 'bare_rig'] }, localFrame + 0.5, { marks: true }).rgba;
  } else if (spec.kind === 'CARTRIDGE_MORPH') {
    const fromBuf = outSrc ?? incomingPasses.baseToneRgba, uF = smoothstep(0, 1, p), cx = w * 0.5, cy = h * 0.5;
    const maxR = Math.sqrt(cx * cx + cy * cy) || 1, aLen = axis === 'y' ? h : axis === 'radial' ? maxR : w;
    comp = new Uint8Array(inc.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = axis === 'y' ? (y + 0.5) / h : axis === 'radial' ? Math.sqrt((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / maxR : (x + 0.5) / w;
      const bl = clamp01((uF - (u + (filmLatticeHash(x >> 1, y >> 1, shotSeed) - 0.5) * 0.035) + 0.04) / 0.08), i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) comp[i + c] = Math.round(fromBuf[i + c] + (inc[i + c] - fromBuf[i + c]) * bl);
      comp[i + 3] = 255;
      const df = Math.abs(u - uF) * aLen;
      if (df < 1.1) blendRgbaPixel(comp, i, df < 0.55 ? FILM_VERMILION : FILM_INK, clamp01(1.1 - df));
    }
  } else {
    comp = inc;
  }
  return { ...incomingPasses, finalRgba: comp };
}
