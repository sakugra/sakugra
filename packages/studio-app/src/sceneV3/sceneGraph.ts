/**
 * Wave 2C: `SakugraSceneDoc` v3 + 3-Act Reverse-Zoom Curve + Visual Audio Envelope + Zero-AI Compositor.
 * Pure TypeScript, `detMath`-only math, UTF-8 LF, `ai_generated_pixels: 0`.
 */
import {
  PI, STYLE_CARTRIDGES, atan2, clamp, cos, drawVectorTextRgba, evalPortalRectAt, exp,
  hexToRgbTuple, log, measureVectorTextWidth, renderSakugraDividersMarkRgba,
  resolveStyleCartridge, sin, type PortalWindowLayerSpec, type ReverseZoomActSpec,
  type SakugraSceneDocV3, type SceneV3ActorKeyframe, type SceneV3ActorTrack,
  type SceneV3AudioCueMarker, type StyleCartridgeSpec,
} from '@sakugra/contracts';
import { decodeMonoOrStereoWavToFloat32, measureIntegratedLufs, measureTruePeakDbTp } from '@sakugra/sfx-foley/browser';

export type SceneV3Preset = 'sprite_arena' | 'web_editorial' | 'clockwork_monument';

export interface ReverseZoomEvalState {
  act: 1 | 2 | 3;
  zoomScale: number;
  explodeAmount: number;
  studioChromeOpacity: number;
  activeCartridgeIndex: number;
  receiptLocked: boolean;
}

export interface AudioTimelineEnvelope {
  rmsDb: Float32Array;
  vacuumMask: Uint8Array;
  peakDbTp: number;
  targetLufs: number;
  vacuumWindows: [number, number][];
}

export interface AudioEnvelopeOptions {
  masteredWavBytes?: Uint8Array;
  left?: Float32Array;
  right?: Float32Array;
  sampleRate?: number;
}

export interface SceneV3PreviewResult {
  rgba: Uint8Array;
  actState: ReverseZoomEvalState;
  activeCartridgeId: string;
}

type Rgb = readonly [number, number, number];
const LN10 = 2.302585092994046;
const log10 = (x: number): number => log(x) / LN10;
const smooth01 = (u: number): number => { const c = clamp(u, 0, 1); return c * c * (3 - 2 * c); };
const spring01 = (u: number): number => {
  const c = clamp(u, 0, 1);
  return c * c * (3 - 2 * c) + 2 * c * c * (1 - c) * (1 - c) * sin(PI * 1.5 * c) * exp(-1.2 * c);
};

export const DEFAULT_REVERSE_ZOOM_SPEC: ReverseZoomActSpec = {
  act1EndSec: 2.6, act2EndSec: 5.6, durationSec: 8.4,
  hotSwapCartridges: ['dore_engraving', 'sobel_ascii', 'risograph_2drum', 'art_deco_gilded_sunburst'],
};

const mkPortal = (id: string, title: string, hudTag: string, cartridgeId: string, passMode: 'xray_translucent' | 'wire_silhouette' | 'dense_ascii', centerX: number, centerY: number, phaseRad: number): PortalWindowLayerSpec => ({
  id, name: title, title, hudTag, visible: true, solo: false, shape: 'os_window', widthFrac: 0.34, heightFrac: 0.36, cartridgeId,
  styleOverride: { passMode, bgHex: '090807', inkHex: 'f4efe6', accentHex: '38f2ff', gridOpacity: 0.4 },
  showTitlebar: true, showCornerReticles: true, showCoordsHud: true, showFrameId: true,
  motion: { driver: 'lissajous', centerX, centerY, ampX: 0.12, ampY: 0.1, freqX: 1, freqY: 2, phaseRad },
  trail: { echoCount: 4, frameStep: 2, mode: 'snapshot', shadowOpacity: 0.3, baseSpawnNumber: 7400 },
});
const kf = (tSec: number, x: number, y: number, z: number, yawDeg: number, scale: number): SceneV3ActorKeyframe => ({ tSec, pos: [x, y, z], yawDeg, scale });
const mkCue = (id: string, tSec: number, durationSec: number, kind: SceneV3AudioCueMarker['kind'], label: string, communicates: string, gainDb: number, vaultAssetId?: string): SceneV3AudioCueMarker =>
  ({ id, tSec, durationSec, kind, label, communicates, gainDb, ...(vaultAssetId ? { vaultAssetId } : {}) });
const mkS2Cues = (hero: string): SceneV3AudioCueMarker[] => [
  mkCue('cue_intro_onset', 2.6, 0.24, 'foley_wav', 'Pass Peel Onset', 'Act 2 peel', -9, 'foley.cloth_whip_fast'),
  mkCue('cue_s2_riser', 4.98, 0.9, 'riser', 'S2 Tension Riser', 'Pre-hit build', -4),
  mkCue('cue_s2_vacuum', 5.88, 0.12, 'vacuum', '120ms Vacuum', '120 ms silence', -48),
  mkCue('cue_s2_hit', 6.0, 0.32, 'crispy_hit', hero, '4-layer hit', -1, 'foley.glass_shatter_heavy'),
  mkCue('cue_s2_bloom', 6.04, 1.15, 'sub_drop', 'Pre-Delayed Bloom', 'Tail decay', -3, 'foley.sub_braam_drop'),
];

/** Creates a deterministic 8.4s @ 60fps 1280x720 `SakugraSceneDocV3` preset with S2 audio climax at ~6.0-6.3s. */
export function createDefaultSceneDocV3(preset: SceneV3Preset = 'sprite_arena'): SakugraSceneDocV3 {
  const mk = (id: string, title: string, kind: SakugraSceneDocV3['background']['kind'], cart: string, actors: SceneV3ActorTrack[], portals: PortalWindowLayerSpec[], swaps: string[], hero: string): SakugraSceneDocV3 => ({
    version: '3.0', id, title, width: 1280, height: 720, fps: 60, durationSec: 8.4, enabled: true,
    background: { kind, cartridgeId: cart }, actors, portals,
    camera: { mode: 'reverse_zoom_3act', reverseZoom: { act1EndSec: 2.6, act2EndSec: 5.6, durationSec: 8.4, hotSwapCartridges: swaps } },
    audioCues: mkS2Cues(hero),
  });
  if (preset === 'web_editorial') {
    return mk('scene_v3_web_editorial', 'Web Editorial Scroll', 'web_plate', 'neoswiss_architectural_grid',
      [{ id: 'editorial_bust', kind: 'static_mesh', label: 'Bust Plate', cartridgeId: 'dore_engraving', clothKind: 'none', keyframes: [kf(0, -0.25, 0.05, 0, -18, 1), kf(3.2, 0, 0, 0.1, 12, 1.08), kf(6, 0.15, -0.02, 0.2, 45, 1.15), kf(8.4, 0, 0, 0, 90, 1)] }],
      [mkPortal('stencil_plate', 'burin.plate', 'BURIN', 'dore_engraving', 'dense_ascii', 0.62, 0.44, 0.8)],
      ['neoswiss_architectural_grid', 'risograph_2drum', 'dore_engraving', 'acidwave_liquid_chrome'], 'Copperplate Stamp Impact');
  }
  if (preset === 'clockwork_monument') {
    return mk('scene_v3_clockwork_monument', 'Clockwork Monument Sunburst', 'group_f_poster', 'art_deco_gilded_sunburst',
      [{ id: 'monument_rig', kind: 'rigged_glb', label: 'Armillary Golem', cartridgeId: 'art_deco_gilded_sunburst', weaponId: 'brass_pendulum', clothKind: 'cape', keyframes: [kf(0, 0, -0.05, 0, 0, 1.05), kf(3, 0.12, 0.04, 0.1, 65, 1.12), kf(6, -0.08, 0.1, 0.25, 180, 1.2), kf(8.4, 0, 0, 0, 270, 1.05)] }],
      [mkPortal('brass_xray', 'gears.xray', 'XRAY', 'xray_4pass', 'xray_translucent', 0.48, 0.5, 1.57)],
      ['art_deco_gilded_sunburst', 'cauchy_pbr_noir', 'quadtree_reticle', 'dore_engraving'], 'Escapement Bell Strike');
  }
  return mk('scene_v3_sprite_arena', '8-Dir Action Sprite Arena', 'obsidian_stage', 'sakuga_impact_strobe',
    [
      { id: 'hero_shinobi', kind: 'shinobi', label: 'Shinobi Duelist', cartridgeId: 'sakuga_impact_strobe', weaponId: 'katana_steel', clothKind: 'scarf', keyframes: [kf(0, -0.3, 0, 0, 90, 1), kf(2.6, -0.05, 0.05, 0.1, 120, 1.08), kf(6, 0.22, 0.14, 0.3, 45, 1.24), kf(8.4, 0, 0, 0, 90, 1)] },
      { id: 'sparring_capsule', kind: 'capsule_man', label: 'Sparring Rig', cartridgeId: 'sobel_ascii', clothKind: 'none', keyframes: [kf(0, 0.35, 0, 0, 270, 0.96), kf(6, 0.46, 0.02, -0.1, 240, 0.96), kf(8.4, 0.35, 0, 0, 270, 0.96)] },
    ],
    [mkPortal('xray_lens', 'rig.xray', 'XRAY', 'xray_4pass', 'xray_translucent', 0.54, 0.48, 0), mkPortal('wire_lens', 'mesh.wire', 'WIRE', 'maritime_1bit_stipple', 'wire_silhouette', 0.38, 0.56, 2.2)],
    DEFAULT_REVERSE_ZOOM_SPEC.hotSwapCartridges ?? ['dore_engraving', 'sobel_ascii'], 'Katana 4-Layer Crispy Hit');
}

/** Evaluates the C1-continuous 3-Act Reverse-Zoom curve at `tSec`. */
export function evaluateReverseZoom3Act(tSec: number, spec: ReverseZoomActSpec = DEFAULT_REVERSE_ZOOM_SPEC): ReverseZoomEvalState {
  const dur = Math.max(0.5, spec.durationSec), a1 = clamp(spec.act1EndSec, 0.1, dur - 0.2), a2 = clamp(spec.act2EndSec, a1 + 0.1, dur - 0.1);
  const t = clamp(tSec, 0, dur), hot = Math.max(1, spec.hotSwapCartridges?.length ?? 1);
  if (t < a1) return { act: 1, zoomScale: 1.0, explodeAmount: 0, studioChromeOpacity: 0, activeCartridgeIndex: 0, receiptLocked: false };
  if (t < a2) {
    const p = spring01((t - a1) / Math.max(1e-6, a2 - a1));
    return { act: 2, zoomScale: 1.0 - 0.22 * p, explodeAmount: p, studioChromeOpacity: 0, activeCartridgeIndex: 0, receiptLocked: false };
  }
  const v = clamp((t - a2) / Math.max(1e-6, dur - a2), 0, 1);
  return {
    act: 3, zoomScale: 0.78 - 0.16 * spring01(clamp(v / 0.75, 0, 1)), explodeAmount: 1,
    studioChromeOpacity: clamp(smooth01(clamp(v / 0.65, 0, 1)), 0, 1),
    activeCartridgeIndex: Math.min(hot - 1, Math.floor(v * hot)), receiptLocked: v >= 0.25,
  };
}

/** Synthesizes deterministic RMS/vacuum timeline envelope from `doc.audioCues` or mastered WAV PCM bytes. */
export function computeAudioTimelineEnvelope(doc: SakugraSceneDocV3, bins = 240, opts?: AudioEnvelopeOptions): AudioTimelineEnvelope {
  const n = Math.max(16, Math.round(bins)), dur = Math.max(0.2, doc.durationSec);
  const rmsDb = new Float32Array(n).fill(-56), vacuumMask = new Uint8Array(n), vacuumWindows: [number, number][] = [];
  for (const c of doc.audioCues) if (c.kind === 'vacuum') { const a = clamp(c.tSec, 0, dur), b = clamp(c.tSec + c.durationSec, a, dur); if (b > a) vacuumWindows.push([a, b]); }
  let pcmL = opts?.left, pcmR = opts?.right, sr = opts?.sampleRate ?? 48000;
  if (!pcmL && opts?.masteredWavBytes) { const d = decodeMonoOrStereoWavToFloat32(opts.masteredWavBytes); pcmL = d.samples; pcmR = d.samples; sr = d.sampleRate; }
  if (pcmL && pcmL.length > 0) {
    const right = pcmR && pcmR.length === pcmL.length ? pcmR : pcmL;
    for (let b = 0; b < n; b++) {
      const s0 = Math.floor((b * pcmL.length) / n), s1 = Math.max(s0 + 1, Math.floor(((b + 1) * pcmL.length) / n));
      let ss = 0;
      for (let i = s0; i < s1; i++) { const m = 0.5 * (pcmL[i] + right[i]); ss += m * m; }
      rmsDb[b] = ss > 0 ? clamp(20 * log10(Math.sqrt(ss / (s1 - s0))), -72, 0) : -72;
      const tm = ((b + 0.5) / n) * dur;
      for (const [a, z] of vacuumWindows) if (tm >= a && tm <= z) vacuumMask[b] = 1;
    }
    return { rmsDb, vacuumMask, peakDbTp: measureTruePeakDbTp(pcmL, right), targetLufs: measureIntegratedLufs(pcmL, right, sr), vacuumWindows };
  }
  let peakDbTp = -18;
  for (let b = 0; b < n; b++) {
    const t0 = (b / n) * dur, t1 = ((b + 1) / n) * dur, tm = 0.5 * (t0 + t1);
    if (vacuumWindows.some(([a, z]) => t1 >= a && t0 <= z && tm >= a - 0.004 && tm <= z + 0.004)) { rmsDb[b] = -64; vacuumMask[b] = 1; continue; }
    let ls = 0;
    for (const c of doc.audioCues) {
      if (c.kind === 'vacuum' || t1 < c.tSec || t0 > c.tSec + c.durationSec) continue;
      const u = clamp((tm - c.tSec) / Math.max(1e-4, c.durationSec), 0, 1), g = c.gainDb ?? -6;
      const db = c.kind === 'riser' ? -36 + 32 * u * u + g * 0.25 : c.kind === 'crispy_hit' ? -1.2 - 22 * u + g * 0.15 : c.kind === 'sub_drop' ? -3.0 - 16 * Math.sqrt(u) + g * 0.2 : -9.5 - 18 * u + g * 0.3;
      const lin = exp((LN10 * clamp(db, -68, -0.5)) / 20);
      ls += lin * lin;
      peakDbTp = Math.max(peakDbTp, clamp(db + 0.4, -48, -1.0));
    }
    if (ls > 0) rmsDb[b] = clamp(10 * log10(ls), -68, -1.0);
  }
  return { rmsDb, vacuumMask, peakDbTp: clamp(peakDbTp, -48, -1.0), targetLufs: -14.0, vacuumWindows };
}

function px(d: Uint8Array, w: number, h: number, x: number, y: number, c: Rgb, a: number): void {
  const ix = x | 0, iy = y | 0;
  if (a <= 0 || ix < 0 || iy < 0 || ix >= w || iy >= h) return;
  const o = (iy * w + ix) * 4;
  if (a >= 0.995) { d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; }
  else { d[o] = Math.round(d[o] + (c[0] - d[o]) * a); d[o + 1] = Math.round(d[o + 1] + (c[1] - d[o + 1]) * a); d[o + 2] = Math.round(d[o + 2] + (c[2] - d[o + 2]) * a); }
  d[o + 3] = 255;
}
function rect(d: Uint8Array, w: number, h: number, rx: number, ry: number, rw: number, rh: number, c: Rgb, a = 1): void {
  for (let y = Math.max(0, Math.round(ry)); y < Math.min(h, Math.round(ry + rh)); y++)
    for (let x = Math.max(0, Math.round(rx)); x < Math.min(w, Math.round(rx + rw)); x++) px(d, w, h, x, y, c, a);
}
function box(d: Uint8Array, w: number, h: number, rx: number, ry: number, rw: number, rh: number, c: Rgb, a = 1, t = 1): void {
  rect(d, w, h, rx, ry, rw, t, c, a); rect(d, w, h, rx, ry + rh - t, rw, t, c, a);
  rect(d, w, h, rx, ry + t, t, rh - 2 * t, c, a); rect(d, w, h, rx + rw - t, ry + t, t, rh - 2 * t, c, a);
}
function seg(d: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, r: number, c: Rgb, a = 1): void {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)))), rad = Math.max(0.8, r), ri = Math.ceil(rad);
  for (let s = 0; s <= n; s++) {
    const cx = x0 + ((x1 - x0) * s) / n, cy = y0 + ((y1 - y0) * s) / n;
    for (let dy = -ri; dy <= ri; dy++) for (let dx = -ri; dx <= ri; dx++) if (dx * dx + dy * dy <= rad * rad) px(d, w, h, Math.round(cx + dx), Math.round(cy + dy), c, a);
  }
}
function poseAt(tr: SceneV3ActorTrack, t: number): SceneV3ActorKeyframe {
  const k = tr.keyframes;
  if (k.length === 1 || t <= k[0].tSec) return k[0];
  if (t >= k[k.length - 1].tSec) return k[k.length - 1];
  let i = 0;
  while (i < k.length - 2 && t >= k[i + 1].tSec) i++;
  const a = k[i], b = k[i + 1], u = smooth01((t - a.tSec) / Math.max(1e-5, b.tSec - a.tSec));
  return { tSec: t, scale: a.scale + (b.scale - a.scale) * u, yawDeg: a.yawDeg + (b.yawDeg - a.yawDeg) * u, pos: [a.pos[0] + (b.pos[0] - a.pos[0]) * u, a.pos[1] + (b.pos[1] - a.pos[1]) * u, a.pos[2] + (b.pos[2] - a.pos[2]) * u] };
}
function paintStage(doc: SakugraSceneDocV3, rgba: Uint8Array, w: number, h: number, t: number, cart: StyleCartridgeSpec, mode: 'output' | 'depth' | 'wire' | 'stencil'): void {
  const ramp = cart.paletteRamp, mid = hexToRgbTuple(ramp[ramp.length >> 1] ?? '6e675c'), hi = hexToRgbTuple(ramp[ramp.length - 1] ?? 'f4efe6');
  const bgKind = doc.background.kind;
  const bg: Rgb = mode === 'depth' ? [15, 19, 28] : mode === 'wire' ? [10, 14, 22] : bgKind === 'web_plate' ? [242, 234, 217] : bgKind === 'group_f_poster' ? [14, 13, 18] : bgKind === 'vellum_grid' ? [244, 239, 230] : hexToRgbTuple(cart.bgHex);
  const fg: Rgb = mode === 'depth' ? [154, 166, 188] : mode === 'wire' ? [56, 242, 255] : hi;
  const acc: Rgb = mode === 'wire' ? [214, 54, 31] : hexToRgbTuple(cart.accentHex);
  for (let y = 0; y < h; y++) {
    const yn = y / Math.max(1, h);
    for (let x = 0; x < w; x++) {
      let r = bg[0], g = bg[1], b = bg[2];
      if (bgKind === 'group_f_poster' && mode === 'output' && sin(atan2(y - h * 0.45, x - w * 0.5) * 18 + t * 0.4) > 0.72) {
        r = (r * 0.65 + acc[0] * 0.35) | 0; g = (g * 0.65 + acc[1] * 0.35) | 0; b = (b * 0.65 + acc[2] * 0.35) | 0;
      } else if ((bgKind === 'vellum_grid' || bgKind === 'web_plate') && mode === 'output') {
        if (x % 24 === 0 || y % 24 === 0) { r = Math.max(0, r - 18); g = Math.max(0, g - 16); b = Math.max(0, b - 14); }
      } else if (x % 32 === 0 || y % 32 === 0) { r = Math.min(255, r + 10); g = Math.min(255, g + 11); b = Math.min(255, b + 14); }
      if (yn > 0.72 && (y % 6 === 0 || (x + y) % 28 === 0)) { r = (r * 0.8 + acc[0] * 0.2) | 0; g = (g * 0.8 + acc[1] * 0.2) | 0; b = (b * 0.8 + acc[2] * 0.2) | 0; }
      px(rgba, w, h, x, y, [r, g, b], 1);
    }
  }
  for (let ai = 0; ai < doc.actors.length; ai++) {
    const actor = doc.actors[ai], pose = poseAt(actor, t), cx = w * (0.5 + pose.pos[0] * 0.42), cy = h * (0.56 - pose.pos[1] * 0.35);
    const u = Math.min(w, h) * 0.14 * pose.scale, f = cos((pose.yawDeg * PI) / 180), st = sin(t * 4.2 + ai * 1.4) * u * 0.42;
    if (actor.kind === 'static_mesh') {
      const bw = u * 1.1, bh = u * 1.5;
      rect(rgba, w, h, cx - bw * 0.5, cy - bh * 0.65, bw, bh, mode === 'wire' ? bg : mid);
      box(rgba, w, h, cx - bw * 0.5, cy - bh * 0.65, bw, bh, acc, 1, 2);
      seg(rgba, w, h, cx - bw * 0.3, cy - bh * 0.2, cx + bw * 0.3, cy + bh * 0.2, u * 0.14, fg);
      continue;
    }
    const hipY = cy + u * 0.15, lr = Math.max(2, u * 0.14), body: Rgb = mode === 'wire' ? [56, 242, 255] : ai === 0 ? fg : mid;
    seg(rgba, w, h, cx, cy - u * 0.82, cx, hipY, lr * 1.35, body);
    seg(rgba, w, h, cx, hipY, cx - st * 0.8 - u * 0.2, cy + u * 1.1, lr, body);
    seg(rgba, w, h, cx, hipY, cx + st * 0.8 + u * 0.2, cy + u * 1.1, lr, body);
    const hx = cx + f * u * 0.72 + st * 0.25, hy = cy - u * 0.52 - sin(t * 3.1) * u * 0.2;
    seg(rgba, w, h, cx, cy - u * 0.75, hx, hy, lr * 0.9, body);
    seg(rgba, w, h, cx, cy - u * 0.75, cx - f * u * 0.48, cy - u * 0.35, lr * 0.85, body);
    if (actor.weaponId) seg(rgba, w, h, hx, hy, hx + f * u * 1.15, hy - u * 0.55, Math.max(1.5, lr * 0.45), acc);
    if (actor.clothKind && actor.clothKind !== 'none') seg(rgba, w, h, cx, cy - u * 0.86, cx - f * u * 0.95 - sin(t * 7.5) * u * 0.25, cy - u * 0.72 + cos(t * 6) * u * 0.18, lr * 0.75, acc, 0.9);
    seg(rgba, w, h, cx, cy - u * 1.15, cx, cy - u * 1.14, u * 0.28, body);
  }
  if (mode === 'stencil' || mode === 'output') {
    for (const p of doc.portals) {
      if (p.visible === false) continue;
      const r = evalPortalRectAt(p, t, doc.durationSec, w, h);
      rect(rgba, w, h, r.x, r.y, r.w, r.h, [9, 12, 18], mode === 'stencil' ? 0.8 : 0.35);
      box(rgba, w, h, r.x, r.y, r.w, r.h, [56, 242, 255], 1, 2);
      if (p.showTitlebar !== false && r.w > 48 && r.h > 26) rect(rgba, w, h, r.x + 2, r.y + 2, r.w - 4, 12, [29, 59, 114], 0.9);
    }
  }
}
function drawCard(dst: Uint8Array, W: number, H: number, src: Uint8Array, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number, border: Rgb, opacity = 1): void {
  for (let y = Math.max(0, Math.round(dy)); y < Math.min(H, Math.round(dy + dh)); y++) {
    const sy = Math.min(sh - 1, Math.max(0, (((y - dy) / Math.max(1, dh)) * sh) | 0));
    for (let x = Math.max(0, Math.round(dx)); x < Math.min(W, Math.round(dx + dw)); x++) {
      const o = (sy * sw + Math.min(sw - 1, Math.max(0, (((x - dx) / Math.max(1, dw)) * sw) | 0))) * 4;
      px(dst, W, H, x, y, [src[o], src[o + 1], src[o + 2]], opacity);
    }
  }
  box(dst, W, H, dx, dy, dw, dh, border, opacity, 2);
}
/** Deterministic Zero-AI frame compositor combining background, actors, portals, 3-Act Reverse-Zoom peel, and Studio chrome. */
export function renderSceneDocV3PreviewRgba(doc: SakugraSceneDocV3, tSec: number, width = doc.width, height = doc.height): SceneV3PreviewResult {
  const W = Math.max(64, Math.round(width)), H = Math.max(64, Math.round(height));
  const actState = evaluateReverseZoom3Act(tSec, doc.camera.reverseZoom), hotSwaps = doc.camera.reverseZoom?.hotSwapCartridges;
  const activeCartridgeId = actState.act === 3 && hotSwaps?.length ? hotSwaps[actState.activeCartridgeIndex % hotSwaps.length] : doc.background.cartridgeId;
  const cart = resolveStyleCartridge(activeCartridgeId) ?? STYLE_CARTRIDGES[0], rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 10; rgba[i + 1] = 9; rgba[i + 2] = 8; rgba[i + 3] = 255; }
  if (actState.act === 1) { paintStage(doc, rgba, W, H, tSec, cart, 'output'); return { rgba, actState, activeCartridgeId }; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px(rgba, W, H, x, y, (x % 24 === 0 || y % 24 === 0) ? [26, 24, 21] : [11, 10, 9], 1);
  const sw = Math.max(64, Math.round(W * 0.45)), sh = Math.max(48, Math.round(H * 0.45));
  const modes: readonly ('depth' | 'wire' | 'stencil' | 'output')[] = ['depth', 'wire', 'stencil', 'output'];
  const borders: readonly Rgb[] = [[154, 166, 188], [47, 92, 224], [56, 242, 255], [214, 54, 31]];
  const dw = Math.round(W * actState.zoomScale * 0.86), dh = Math.round(H * actState.zoomScale * 0.86);
  const bx = Math.round((W - dw) * 0.5 + actState.studioChromeOpacity * W * 0.06), by = Math.round((H - dh) * 0.5 + actState.studioChromeOpacity * H * 0.02);
  const sx = Math.round(W * 0.065 * actState.explodeAmount), sy = Math.round(H * 0.048 * actState.explodeAmount);
  for (let p = 0; p < 4; p++) {
    const pb = new Uint8Array(sw * sh * 4);
    paintStage(doc, pb, sw, sh, tSec, cart, modes[p]);
    drawCard(rgba, W, H, pb, sw, sh, bx + (p - 1.5) * sx, by - (p - 1.5) * sy, dw, dh, borders[p], p === 3 ? 1 : 0.92);
  }
  const op = actState.studioChromeOpacity;
  if (op > 0.01) {
    const topH = Math.max(22, Math.round(H * 0.09)), railW = Math.max(54, Math.round(W * 0.19)), botH = Math.max(24, Math.round(H * 0.14));
    rect(rgba, W, H, 0, 0, W, topH, [17, 16, 14], op * 0.96);
    rect(rgba, W, H, 0, topH, railW, H - topH - botH, [20, 19, 17], op * 0.94);
    rect(rgba, W, H, 0, H - botH, W, botH, [15, 14, 12], op * 0.96);
    rect(rgba, W, H, 0, topH - 1, W, 1, [46, 42, 36], op);
    rect(rgba, W, H, railW - 1, topH, 1, H - topH - botH, [46, 42, 36], op);
    rect(rgba, W, H, 0, H - botH, W, 1, [46, 42, 36], op);
    const ms = Math.max(16, Math.min(24, topH - 6)), tp = Math.max(8, Math.min(13, Math.round(topH * 0.42)));
    drawCard(rgba, W, H, renderSakugraDividersMarkRgba(ms), ms, ms, 8, Math.round((topH - ms) * 0.5), ms, ms, [244, 239, 230], op);
    drawVectorTextRgba(rgba, W, H, 14 + ms, Math.round((topH - tp) * 0.5), 'SAKUGRA ATELIER', [244, 239, 230], { capHeightPx: tp, opacity: op });
    const badge = actState.receiptLocked ? '0 AI PX LOCKED' : cart.shortCode, bw = measureVectorTextWidth(badge, { capHeightPx: Math.max(7, tp - 2) }) + 12;
    rect(rgba, W, H, W - bw - 10, 4, bw, topH - 8, actState.receiptLocked ? [214, 54, 31] : [29, 59, 114], op);
    drawVectorTextRgba(rgba, W, H, W - bw - 4, Math.round((topH - (tp - 2)) * 0.5), badge, [244, 239, 230], { capHeightPx: Math.max(7, tp - 2), opacity: op });
    for (let i = 0; i < Math.min(4, (hotSwaps ?? [cart.id]).length); i++) {
      const py = topH + 10 + i * 24, act = i === actState.activeCartridgeIndex;
      rect(rgba, W, H, 8, py, railW - 16, 18, act ? [44, 20, 16] : [27, 25, 22], op);
      box(rgba, W, H, 8, py, railW - 16, 18, act ? [214, 54, 31] : [46, 42, 36], op, 1);
    }
    const env = computeAudioTimelineEnvelope(doc, 64), barW = Math.max(1, (W - 24) / env.rmsDb.length);
    for (let b = 0; b < env.rmsDb.length; b++) {
      const bh = Math.max(2, Math.round((botH - 8) * clamp((env.rmsDb[b] + 64) / 64, 0.08, 1)));
      rect(rgba, W, H, 12 + b * barW, H - 4 - bh, Math.max(1, barW - 1), bh, env.vacuumMask[b] ? [56, 242, 255] : [214, 54, 31], op);
    }
    rect(rgba, W, H, 12 + clamp(tSec / doc.durationSec, 0, 1) * (W - 24), H - botH + 2, 2, botH - 4, [244, 239, 230], op);
  }
  return { rgba, actState, activeCartridgeId };
}
