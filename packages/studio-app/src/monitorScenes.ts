/**
 * Scene & AI Monitor starter scenes (`monitorScenes.ts`): pure, DOM-free, browser-worker safe.
 *
 * Every scene is a real deterministic G-buffer (vault kits, the ShadowShinobi rig, the Breakcore stage) shaded
 * by any of the 33 Style Cartridges (`native` = the scene's own look). A frame is a pure function of
 * `(scene, cartridge, frame, lightAz, yawDeg)`, so the monitor can cache frames and play them back at any fps.
 * Zero-AI: no diffusion pixels anywhere; each frame's SHA-256 is reported with it.
 */
import { FrameSceneBuilder, paletteRgb, sha256Hex, type CameraSpec } from '@sakugra/contracts';
import { p2, p5 } from '@sakugra/asset-vault';
import { appendClothPiece, simulateClothSet } from '@sakugra/cloth-sim';
import {
  DEFAULT_OPTIONS,
  LOOKS,
  PART_ACCENT,
  TRANSPARENT,
  applyStyleCartridgeToGbuffer,
  buildCartridgeSurfaceField,
  decideStrokeModes,
  extractSurfaceContours,
  renderCellWith,
  renderContourSparkRevealFrame,
  type CartridgeGbuffer,
} from '@sakugra/pixel-renderer';
import { appendCharacter, appendWeaponEx, poseTrack, presetScale } from '@sakugra/rig-core';
import { StageFrameRenderer } from './stage/fxCompositor.ts';
import { createStarterStageBundle } from './stage/starterScene.ts';
import { MONITOR_SCENES, type MonitorSceneInfo } from './monitorSceneList.ts';

export { MONITOR_SCENES, type MonitorSceneInfo };

export type MonitorExplodedPassId = 'base_tone' | 'normals_shadow' | 'cloth_keypose' | 'cartridge_print';

export interface MonitorFrameRequest {
  readonly scene: string;
  readonly cartridge: string;
  readonly frame: number;
  /** Key-light azimuth in degrees (0 = from the viewer, negative = from the left). */
  readonly lightAz: number;
  /** Subject yaw offset in degrees (scenes with `yaw: true`). */
  readonly yawDeg: number;
  /** Optional true G-Buffer pass (`cartridge_print` default). */
  readonly pass?: MonitorExplodedPassId;
  /** When true (GPU Fast mode), return the 3D `CartridgeGbuffer` without running 1T CPU cartridge shading. */
  readonly gbufferOnly?: boolean;
  /** Attach transferable 3D G-Buffer channels so the Monitor can peel true passes & run WebGL2 shading in < 1 ms. */
  readonly includeGbuffer?: boolean;
}

export interface MonitorGbufferPayload {
  readonly diffuseRgba: Uint8Array;
  readonly normalRgba?: Uint8Array;
  readonly partIds?: Int32Array;
  readonly shadowMask?: Uint8Array;
  readonly nativeRgba?: Uint8Array;
  readonly texelScale: number;
}

export interface MonitorFrame {
  readonly w: number;
  readonly h: number;
  readonly rgba: Uint8Array;
  readonly sha256: string;
  readonly frames: number;
  readonly kernel: string;
  readonly gbuffer?: MonitorGbufferPayload;
}

const TAU = Math.PI * 2;
const RAD = Math.PI / 180;
const RAG_RGB = [0xf7, 0xf3, 0xea] as const;
const INK_RGB = [0x14, 0x13, 0x11] as const;
const VERMILION_RGB = [0xd6, 0x36, 0x1f] as const;
const COBALT_RGB = [0x2f, 0x5c, 0xe0] as const;

export function lightDirFromAzimuth(azDeg: number): [number, number, number] {
  const az = azDeg * RAD, el = 40 * RAD;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)];
}

function lightDir(azDeg: number): [number, number, number] {
  return lightDirFromAzimuth(azDeg);
}

const mixByte = (a: number, b: number, t: number): number => Math.max(0, Math.min(255, Math.round(a + (b - a) * t)));

/**
 * Render one of the first 3 Glass-Box passes directly from a real 3D `CartridgeGbuffer`
 * (zero cartridge hatching, halftone dots, or Risograph bleed).
 */
export function renderGbufferExplodedPass(
  g: CartridgeGbuffer,
  pass: Exclude<MonitorExplodedPassId, 'cartridge_print'>,
  azDeg: number,
): Uint8Array {
  const { width: w, height: h, diffuseRgba, normalRgba, shadowMask, partIds } = g;
  const n = w * h;
  const out = new Uint8Array(n * 4);
  if (pass === 'base_tone') {
    for (let i = 0; i < n * 4; i += 4) {
      const a = diffuseRgba[i + 3] / 255;
      out[i] = mixByte(RAG_RGB[0], diffuseRgba[i], a);
      out[i + 1] = mixByte(RAG_RGB[1], diffuseRgba[i + 1], a);
      out[i + 2] = mixByte(RAG_RGB[2], diffuseRgba[i + 2], a);
      out[i + 3] = 255;
    }
    return out;
  }

  const L = lightDirFromAzimuth(azDeg);
  const Llen = Math.hypot(L[0], L[1], L[2]) || 1;
  const Lx = L[0] / Llen, Ly = L[1] / Llen, Lz = L[2] / Llen;

  for (let k = 0; k < n; k++) {
    const o = k * 4;
    if (diffuseRgba[o + 3] === 0) {
      out[o] = RAG_RGB[0];
      out[o + 1] = RAG_RGB[1];
      out[o + 2] = RAG_RGB[2];
      out[o + 3] = 255;
      continue;
    }
    let nx = 0, ny = 0, nz = 1;
    let nr = 128, ng = 128, nb = 255;
    if (normalRgba && normalRgba[o + 3] > 0) {
      nr = normalRgba[o]; ng = normalRgba[o + 1]; nb = normalRgba[o + 2];
      nx = nr / 127.5 - 1;
      ny = ng / 127.5 - 1;
      nz = nb / 127.5 - 1;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
    } else {
      // Derive smooth proxy normal from Base Tone gradient only when a 2D stage buffer lacks explicit normals
      const x = k % w, y = (k - x) / w;
      const lumAt = (px: number, py: number): number => {
        const cx = Math.max(0, Math.min(w - 1, px)), cy = Math.max(0, Math.min(h - 1, py));
        const q = (cy * w + cx) * 4;
        return (0.299 * diffuseRgba[q] + 0.587 * diffuseRgba[q + 1] + 0.114 * diffuseRgba[q + 2]) / 255;
      };
      const gx = lumAt(x + 1, y) - lumAt(x - 1, y);
      const gy = lumAt(x, y - 1) - lumAt(x, y + 1);
      const len = Math.hypot(-gx * 1.6, -gy * 1.6, 0.75) || 1;
      nx = (-gx * 1.6) / len; ny = (-gy * 1.6) / len; nz = 0.75 / len;
      nr = Math.round((nx * 0.5 + 0.5) * 255);
      ng = Math.round((ny * 0.5 + 0.5) * 255);
      nb = Math.round((nz * 0.5 + 0.5) * 255);
    }
    const lambert = Math.max(0, nx * Lx + ny * Ly + nz * Lz);
    const sh = shadowMask ? 0.36 + 0.64 * (shadowMask[k] / 255) : 1;
    const clay = 0.14 + 0.82 * lambert * sh;
    if (pass === 'normals_shadow') {
      const clayR = mixByte(INK_RGB[0], RAG_RGB[0], clay);
      const clayG = mixByte(INK_RGB[1], RAG_RGB[1], clay);
      const clayB = mixByte(INK_RGB[2], RAG_RGB[2], clay);
      out[o] = mixByte(clayR, nr, 0.46 * sh);
      out[o + 1] = mixByte(clayG, ng, 0.46 * sh);
      out[o + 2] = mixByte(clayB, nb, 0.52 * sh);
      out[o + 3] = 255;
    } else {
      // cloth_keypose: clay form + cobalt cloth/streamer mass (`PART_ACCENT`) + vermilion silhouette & part seams
      const clayR = mixByte(INK_RGB[0], RAG_RGB[0], clay * 0.92);
      const clayG = mixByte(INK_RGB[1], RAG_RGB[1], clay * 0.92);
      const clayB = mixByte(INK_RGB[2], RAG_RGB[2], clay * 0.92);
      const pId = partIds ? Number(partIds[k]) : 1;
      if (pId === PART_ACCENT) {
        const boost = 0.45 + 0.55 * lambert;
        out[o] = mixByte(INK_RGB[0], COBALT_RGB[0], boost);
        out[o + 1] = mixByte(INK_RGB[1], COBALT_RGB[1], boost);
        out[o + 2] = mixByte(INK_RGB[2], COBALT_RGB[2], Math.min(1, boost + 0.12));
      } else {
        out[o] = clayR;
        out[o + 1] = clayG;
        out[o + 2] = clayB;
      }
      out[o + 3] = 255;
    }
  }

  if (pass === 'cloth_keypose') {
    const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < w && y < h && diffuseRgba[(y * w + x) * 4 + 3] > 0;
    const partAt = (x: number, y: number): number => (!inside(x, y) ? 0 : partIds ? Number(partIds[y * w + x]) || 1 : 1);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = partAt(x, y);
        if (p === 0) continue;
        const pL = partAt(x - 1, y), pR = partAt(x + 1, y), pU = partAt(x, y - 1), pD = partAt(x, y + 1);
        const sil = pL === 0 || pR === 0 || pU === 0 || pD === 0;
        const seam = !sil && (pL !== p || pR !== p || pU !== p || pD !== p);
        const o = (y * w + x) * 4;
        if (sil) {
          out[o] = VERMILION_RGB[0];
          out[o + 1] = VERMILION_RGB[1];
          out[o + 2] = VERMILION_RGB[2];
        } else if (seam) {
          out[o] = INK_RGB[0];
          out[o + 1] = INK_RGB[1];
          out[o + 2] = INK_RGB[2];
        }
      }
    }
  }

  return out;
}

/** One-entry-per-key memo: scrubbing and playback hit the same few keys over and over. */
function memo<T>(limit: number): (key: string, make: () => T) => T {
  const m = new Map<string, T>();
  return (key, make) => {
    const hit = m.get(key);
    if (hit !== undefined) return hit;
    const v = make();
    if (m.size >= limit) m.delete(m.keys().next().value as string);
    m.set(key, v);
    return v;
  };
}

function shade(cartridge: string, g: CartridgeGbuffer, az: number, texelScale = 1): Uint8Array {
  return applyStyleCartridgeToGbuffer(cartridge, g, { ground: true, lightDir: lightDir(az), texelScale }).rgba;
}

/** The subject over a flat ground (the `native` look of a kit with no poster pass of its own). */
function overGround(rgba: Uint8Array, ground: readonly [number, number, number]): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(ground[c] + (rgba[i + c] - ground[c]) * a);
    out[i + 3] = 255;
  }
  return out;
}

// ---------------------------------------------------------------- F28 / F31 / F32

const dreamGb = memo<CartridgeGbuffer>(64);
function f28(r: MonitorFrameRequest, s: MonitorSceneInfo): Uint8Array {
  const sway = Math.round(Math.sin((r.frame / s.frames) * TAU) * 60) / 10; // +-6 deg orbit, 0.1 deg steps
  const g = dreamGb(`${r.yawDeg}|${r.frame}`, () => p5.rasterizeDreamscapeGbuffer(s.w, s.h, { yawDeg: 18 + r.yawDeg + sway, pitchDeg: 24, shadow: true, mapSize: 512 }));
  return r.cartridge === 'native' ? shade('dreamscape_sunlit_portal', g, r.lightAz) : shade(r.cartridge, g, r.lightAz);
}

const totemGb = memo<ReturnType<typeof p5.renderPenroseTotemGbuffer>>(64);
function f31(r: MonitorFrameRequest, s: MonitorSceneInfo): Uint8Array {
  const g = totemGb(String(r.frame), () => p5.renderPenroseTotemGbuffer(s.w, s.h, { phase: r.frame / s.frames }));
  return r.cartridge === 'native' ? g.posterRgba.slice() : shade(r.cartridge, g, r.lightAz);
}

interface BustPrep {
  shaded: Uint8Array;
  contours: ReturnType<typeof extractSurfaceContours>;
}
/** Bounding-box half-perimeter (width + height) of a flat `[x, y, ...]` polyline. */
function bboxSpan(pts: ArrayLike<number>): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let j = 0; j < pts.length; j += 2) {
    x0 = Math.min(x0, pts[j]); x1 = Math.max(x1, pts[j]);
    y0 = Math.min(y0, pts[j + 1]); y1 = Math.max(y1, pts[j + 1]);
  }
  return x1 - x0 + y1 - y0;
}
const bustGb = memo<{ g: CartridgeGbuffer; contours: BustPrep['contours'] }>(8);
const bustShade = memo<Uint8Array>(16);
function f32(r: MonitorFrameRequest, s: MonitorSceneInfo): Uint8Array {
  const base = bustGb(String(r.yawDeg), () => {
    const g = p5.rasterizeFounderBustGbuffer(s.w, s.h, { yawRad: (16 + r.yawDeg) * RAD, pitchRad: 0.08 });
    const field = buildCartridgeSurfaceField(g, { grid: false });
    const traced = extractSurfaceContours(field, { focusRel: [0.47, 0.29], ridgeThreshold: 0.22, minPoints: 14, maxPolylines: 420 });
    // as the F32 showcase: drop the area-filling zig-zags the tracer lays across the plinth's all-rim side face
    return { g, contours: { ...traced, polylines: traced.polylines.filter((pl) => pl.length <= 12 * (bboxSpan(pl.points) + 1)) } };
  });
  const cart = r.cartridge === 'native' ? 'spark_contour_mythic' : r.cartridge;
  const shaded = bustShade(`${r.yawDeg}|${cart}|${r.lightAz}`, () => shade(cart, base.g, r.lightAz));
  // the reveal runs over the first 85% of the loop, then holds the finished plate
  const progress = Math.min(1, r.frame / Math.max(1, Math.round(s.frames * 0.85)));
  return renderContourSparkRevealFrame({
    contours: base.contours,
    shadedRgba: shaded,
    progress,
    fillStart: 0.34,
    sparkEnd: 0.92,
    feather: 0.1,
    softness: 0.05,
    etchHold: 0.12,
    sparks: base.contours.polylines.length + 220,
    segLen: 22,
    twinkles: 150,
    etchRgb: [92, 214, 255],
    sparkRgb: [255, 214, 120],
    background: [6, 9, 17, 255],
  });
}

// ---------------------------------------------------------------- ShadowShinobi 8-direction katana slash

const CELL_W = 160, CELL_H = 120, LIFT = 2;
const SLASH = 'iaijutsu_unsheathe_slash';
let shinobiRig: ReturnType<typeof bakeShinobi> | null = null;

function bakeShinobi() {
  const rig = p2.shinobiRig();
  const { preset } = rig;
  const ev = p2.evalState(SLASH, preset);
  const track = poseTrack(preset, ev.clip);
  const cloth = simulateClothSet(p2.shinobiWardrobe(preset, presetScale(preset), ev.wind), track, preset.metres_per_texel, { min_cycles: 2, max_cycles: 3, max_damping_raises: 0, tol_texels: 1, settle_ms: 600 });
  return { rig, preset, ev, track, cloth, arsenal: p2.shinobiArsenal(preset), rgb: paletteRgb(p2.SHINOBI_PALETTE), keys: ev.clip.keys.length };
}

/** Frames of the shinobi scene: every slash key in each of the 8 directions. */
export function shinobiKeys(): number {
  shinobiRig ??= bakeShinobi();
  return shinobiRig.keys;
}

const shinobiGb = memo<CartridgeGbuffer>(96);
function shinobiCell(k: number, dir: number): CartridgeGbuffer {
  return shinobiGb(`${k}|${dir}`, () => {
    const S = (shinobiRig ??= bakeShinobi());
    const SP = p2.SHINOBI_PART;
    const cam: CameraSpec = { cell_w: CELL_W, cell_h: CELL_H, origin_px: [CELL_W / 2, 105], ground_y_px: 106, metres_per_texel: 0.019, phi_deg: 0 };
    const tick = S.track.key_ticks[k];
    const b = new FrameSceneBuilder(k, S.ev.clip.keys[k].t_ms);
    appendCharacter(b, S.preset, S.track, tick, { extras: S.rig.extras, weapons: [S.ev.meta[k].katana === 'drawn' ? S.arsenal.katana : S.arsenal.katanaSheathed], t_ms: S.ev.clip.keys[k].t_ms, period_ms: S.track.period_ms, noAnchors: true });
    appendWeaponEx(b, S.arsenal.sheath, S.track, tick, { partId: SP.sheath, switchBase: p2.SWITCH.sheath, noAnchor: true });
    if (S.ev.meta[k].kunai) appendWeaponEx(b, S.arsenal.kunai, S.track, tick, { partId: SP.kunai, switchBase: p2.SWITCH.kunai, noAnchor: true });
    const n3 = (piece: (typeof S.cloth.pieces)[number]): number => piece.spec.rows * piece.spec.cols * 3;
    S.cloth.pieces.forEach((piece, pi) => appendClothPiece(b, piece.spec, piece.bake.positions.subarray(k * n3(piece), (k + 1) * n3(piece)), SP.cloth + pi, p2.clothGeometry(piece.spec.id)));
    const scene = b.finish();
    const cell = renderCellWith(scene, cam, dir, LOOKS.sakugra_pixel, p2.SHINOBI_RAMPS, decideStrokeModes([scene], cam, dir), DEFAULT_OPTIONS);
    const W = CELL_W * LIFT, H = CELL_H * LIFT;
    const g = { width: W, height: H, diffuseRgba: new Uint8Array(W * H * 4), normalRgba: new Uint8Array(W * H * 4), emissionRgba: new Uint8Array(W * H * 4), partIds: new Int32Array(W * H) };
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const c = Math.floor(y / LIFT) * CELL_W + Math.floor(x / LIFT), t = y * W + x, ix = cell.index[c];
        if (ix !== TRANSPARENT) {
          g.diffuseRgba.set([S.rgb[ix * 3], S.rgb[ix * 3 + 1], S.rgb[ix * 3 + 2], 255], t * 4);
          g.normalRgba.set([cell.normal[c * 3], cell.normal[c * 3 + 1], cell.normal[c * 3 + 2], 255], t * 4);
          const p = cell.part[c];
          g.partIds[t] = p >= SP.cloth ? PART_ACCENT : p === PART_ACCENT ? 3 : p > 0 ? p : 1;
        }
        const e = cell.emission[c];
        if (e !== TRANSPARENT) g.emissionRgba.set([S.rgb[e * 3], S.rgb[e * 3 + 1], S.rgb[e * 3 + 2], 255], t * 4);
      }
    }
    return g;
  });
}

function shinobi(r: MonitorFrameRequest): Uint8Array {
  const K = shinobiKeys();
  const baseDir = (((Math.round(r.yawDeg / 45) % 8) + 8) % 8);
  const dir = (baseDir + Math.floor(r.frame / K)) % 8;
  const g = shinobiCell(r.frame % K, dir);
  return r.cartridge === 'native' ? overGround(g.diffuseRgba, [24, 22, 30]) : shade(r.cartridge, g, r.lightAz, LIFT);
}

// ---------------------------------------------------------------- Breakcore stage cut

let stage: { doc: ReturnType<typeof createStarterStageBundle>['doc']; audio: ReturnType<typeof createStarterStageBundle>['audio']; renderer: StageFrameRenderer } | null = null;
function breakcore(r: MonitorFrameRequest, s: MonitorSceneInfo): Uint8Array {
  if (!stage) {
    const b = createStarterStageBundle({ durationSec: 6.4 });
    stage = { doc: b.doc, audio: b.audio, renderer: new StageFrameRenderer({ width: s.w, height: s.h, fps: 60 }) };
  }
  // 192 monitor frames = every 2nd frame of the 60 fps stage (the renderer's buffer is pooled: copy it out)
  const raw = stage.renderer.renderFrame(stage.doc, stage.audio, r.frame * 2).slice();
  if (r.cartridge === 'native') return raw;
  for (let i = 3; i < raw.length; i += 4) raw[i] = 255;
  return shade(r.cartridge, { width: s.w, height: s.h, diffuseRgba: raw }, r.lightAz);
}

// ---------------------------------------------------------------- entry

export function monitorScene(id: string): MonitorSceneInfo {
  const resolvedId = id === 'f32_bust' ? 'founder_bust' : id;
  const s = MONITOR_SCENES.find((x) => x.id === resolvedId);
  if (!s) throw new Error(`unknown monitor scene "${id}"`);
  return s.id === 'shinobi_katana' && s.frames === 0 ? { ...s, frames: shinobiKeys() * 8 } : s;
}

export function extractMonitorSceneGbuffer(
  r: MonitorFrameRequest,
): { s: MonitorSceneInfo; g: CartridgeGbuffer; nativeRgba?: Uint8Array; texelScale: number } {
  const s = monitorScene(r.scene);
  const req = { ...r, frame: ((Math.floor(r.frame) % s.frames) + s.frames) % s.frames };
  if (s.id === 'f28_portal') {
    const sway = Math.round(Math.sin((req.frame / s.frames) * TAU) * 60) / 10;
    const g = dreamGb(`${req.yawDeg}|${req.frame}`, () =>
      p5.rasterizeDreamscapeGbuffer(s.w, s.h, { yawDeg: 18 + req.yawDeg + sway, pitchDeg: 24, shadow: true, mapSize: 512 }),
    );
    return { s, g, texelScale: 1 };
  }
  if (s.id === 'f31_totem') {
    const g = totemGb(String(req.frame), () => p5.renderPenroseTotemGbuffer(s.w, s.h, { phase: req.frame / s.frames }));
    return { s, g, nativeRgba: g.posterRgba.slice(), texelScale: 1 };
  }
  if (s.id === 'founder_bust') {
    const base = bustGb(String(req.yawDeg), () => {
      const g = p5.rasterizeFounderBustGbuffer(s.w, s.h, { yawRad: (16 + req.yawDeg) * RAD, pitchRad: 0.08 });
      const field = buildCartridgeSurfaceField(g, { grid: false });
      const traced = extractSurfaceContours(field, { focusRel: [0.47, 0.29], ridgeThreshold: 0.22, minPoints: 14, maxPolylines: 420 });
      return { g, contours: { ...traced, polylines: traced.polylines.filter((pl) => pl.length <= 12 * (bboxSpan(pl.points) + 1)) } };
    });
    return { s, g: base.g, texelScale: 1 };
  }
  if (s.id === 'shinobi_katana') {
    const K = shinobiKeys();
    const baseDir = (((Math.round(req.yawDeg / 45) % 8) + 8) % 8);
    const dir = (baseDir + Math.floor(req.frame / K)) % 8;
    const g = shinobiCell(req.frame % K, dir);
    return { s, g, nativeRgba: overGround(g.diffuseRgba, [24, 22, 30]), texelScale: LIFT };
  }
  // breakcore_stage
  if (!stage) {
    const b = createStarterStageBundle({ durationSec: 6.4 });
    stage = { doc: b.doc, audio: b.audio, renderer: new StageFrameRenderer({ width: s.w, height: s.h, fps: 60 }) };
  }
  const raw = stage.renderer.renderFrame(stage.doc, stage.audio, req.frame * 2).slice();
  const nativeRgba = raw.slice();
  for (let i = 3; i < raw.length; i += 4) raw[i] = 255;
  return { s, g: { width: s.w, height: s.h, diffuseRgba: raw }, nativeRgba, texelScale: 1 };
}

function packTransferableGbuffer(g: CartridgeGbuffer, texelScale: number, nativeRgba?: Uint8Array): MonitorGbufferPayload {
  const partIds = g.partIds
    ? g.partIds instanceof Int32Array
      ? g.partIds.slice()
      : Int32Array.from(g.partIds)
    : undefined;
  return {
    diffuseRgba: g.diffuseRgba.slice(),
    ...(g.normalRgba ? { normalRgba: g.normalRgba.slice() } : {}),
    ...(partIds ? { partIds } : {}),
    ...(g.shadowMask ? { shadowMask: g.shadowMask.slice() } : {}),
    ...(nativeRgba ? { nativeRgba: nativeRgba.slice() } : {}),
    texelScale,
  };
}

export function renderMonitorFrame(r: MonitorFrameRequest): MonitorFrame {
  const s = monitorScene(r.scene);
  const req = { ...r, frame: ((Math.floor(r.frame) % s.frames) + s.frames) % s.frames };
  const pass = r.pass ?? 'cartridge_print';

  let gPayload: MonitorGbufferPayload | undefined;
  if (r.gbufferOnly || r.includeGbuffer || pass !== 'cartridge_print') {
    const extracted = extractMonitorSceneGbuffer(req);
    if (r.includeGbuffer || r.gbufferOnly) {
      const wantNative = extracted.nativeRgba ?? (s.id === 'founder_bust' && req.cartridge === 'native' ? f32(req, s) : undefined);
      gPayload = packTransferableGbuffer(extracted.g, extracted.texelScale, wantNative);
    }
    if (r.gbufferOnly) {
      const base = renderGbufferExplodedPass(extracted.g, 'base_tone', req.lightAz);
      return { w: s.w, h: s.h, rgba: base, sha256: sha256Hex(base), frames: s.frames, kernel: s.kernel, gbuffer: gPayload };
    }
    if (pass !== 'cartridge_print') {
      const passRgba = renderGbufferExplodedPass(extracted.g, pass, req.lightAz);
      return { w: s.w, h: s.h, rgba: passRgba, sha256: sha256Hex(passRgba), frames: s.frames, kernel: `${s.kernel}:${pass}`, ...(gPayload ? { gbuffer: gPayload } : {}) };
    }
  }

  const rgba =
    s.id === 'f28_portal' ? f28(req, s)
    : s.id === 'f31_totem' ? f31(req, s)
    : s.id === 'founder_bust' ? f32(req, s)
    : s.id === 'shinobi_katana' ? shinobi(req)
    : breakcore(req, s);
  return { w: s.w, h: s.h, rgba, sha256: sha256Hex(rgba), frames: s.frames, kernel: s.kernel, ...(gPayload ? { gbuffer: gPayload } : {}) };
}
