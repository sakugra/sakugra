/** Multi-pass FX rack, curve evaluator, and causal-preroll StageFrameRenderer (`fxCompositor.ts`). */
import * as THREE from 'three';
import {
  FX_PARAM_KEYS,
  cos,
  sin,
  type AudioAnalysisSpec,
  type FxParamKey,
  type StageCameraCut,
  type StageCameraSpec,
  type StageSceneDoc,
} from '@sakugra/contracts';
import { evaluateHeroHandPose } from './heroHandRig.ts';
import { evaluatePropState } from './shatterPhysics.ts';

export type { FxParamKey };

export const FX_DEFINITIONS: readonly { key: FxParamKey; label: string }[] = FX_PARAM_KEYS.map((key) => ({
  key,
  label: key.toUpperCase(),
}));

export interface EvaluatedFxRack {
  bypassRaw: boolean;
  envelopes: { sub: number; snare: number; pad: number };
  values: Record<FxParamKey, number>;
}

/** Asymmetric attack/release envelope follower. */
export function smoothEnvelope(
  arr: readonly number[],
  opts: { attack?: number; release?: number } = {},
): Float64Array {
  const atk = Math.max(0.01, Math.min(1, opts.attack ?? 0.45));
  const rel = Math.max(0.01, Math.min(1, opts.release ?? 0.15));
  const out = new Float64Array(arr.length);
  let cur = arr[0] ?? 0;
  for (let i = 0; i < arr.length; i++) {
    const target = arr[i];
    const k = target > cur ? atk : rel;
    cur += (target - cur) * k;
    out[i] = cur;
  }
  return out;
}

const smoothedAudioCache = new WeakMap<
  AudioAnalysisSpec,
  { sub: Float64Array; snare: Float64Array; pad: Float64Array }
>();

function getSmoothedEnvelopes(audio: AudioAnalysisSpec): { sub: Float64Array; snare: Float64Array; pad: Float64Array } {
  let hit = smoothedAudioCache.get(audio);
  if (!hit) {
    hit = {
      sub: smoothEnvelope(audio.envelopes.sub, { attack: 0.45, release: 0.15 }),
      snare: smoothEnvelope(audio.envelopes.snare, { attack: 0.55, release: 0.18 }),
      pad: smoothEnvelope(audio.envelopes.pad, { attack: 0.32, release: 0.12 }),
    };
    smoothedAudioCache.set(audio, hit);
  }
  return hit;
}

export function sampleEnvelopeAt(
  audio: AudioAnalysisSpec | null | undefined,
  source: 'none' | 'sub' | 'snare' | 'pad',
  t: number,
  opts: { raw?: boolean } = {},
): number {
  if (!audio || source === 'none') return 0;
  const arr = opts.raw ? audio.envelopes[source] : getSmoothedEnvelopes(audio)[source];
  if (!arr || arr.length === 0) return 0;
  const fps = audio.envelopes.fps || 60;
  const exact = Math.max(0, t * fps);
  const i0 = Math.min(arr.length - 1, Math.floor(exact));
  const i1 = Math.min(arr.length - 1, i0 + 1);
  const frac = exact - i0;
  return arr[i0] * (1 - frac) + arr[i1] * frac;
}

export function evaluateCurve(points: readonly { t: number; v: number }[] | undefined, t: number, fallbackValue = 0): number {
  if (!points || points.length === 0) return fallbackValue;
  if (t <= points[0].t) return points[0].v;
  const last = points[points.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (t >= a.t && t <= b.t) {
      const span = Math.max(1e-5, b.t - a.t);
      const u = (t - a.t) / span;
      const k = span < 0.12 ? u : u * u * (3 - 2 * u);
      return a.v + (b.v - a.v) * k;
    }
  }
  return last.v;
}

export function findActiveCameraCut(doc: StageSceneDoc, t: number): StageCameraCut {
  for (const cut of doc.cameraCuts) {
    if (t >= cut.start && t < cut.end) return cut;
  }
  return doc.cameraCuts[doc.cameraCuts.length - 1];
}

export function findActiveCamera(doc: StageSceneDoc, t: number): StageCameraSpec {
  const cut = findActiveCameraCut(doc, t);
  return doc.cameras.find((c) => c.id === cut.cameraId) ?? doc.cameras[0];
}

export function evaluateFxRackAt(doc: StageSceneDoc, audio: AudioAnalysisSpec | null | undefined, t: number): EvaluatedFxRack {
  const rack = doc.fxRack;
  const envs = {
    sub: sampleEnvelopeAt(audio, 'sub', t),
    snare: sampleEnvelopeAt(audio, 'snare', t),
    pad: sampleEnvelopeAt(audio, 'pad', t),
  };
  const values = {} as Record<FxParamKey, number>;
  for (const def of FX_DEFINITIONS) {
    const p = rack.params[def.key] ?? { base: 0, modSource: 'none' as const, modDepth: 0 };
    const curvePts = rack.curves[def.key];
    const baseVal = curvePts && curvePts.length > 0 ? evaluateCurve(curvePts, t, p.base) : p.base;
    const modSig = p.modSource !== 'none' ? envs[p.modSource] : 0;
    values[def.key] = Math.max(0, Math.min(1.25, baseVal + modSig * p.modDepth));
  }

  for (const c of doc.cameraCuts) {
    const dt = t - c.start;
    if (dt >= 0 && dt < 0.18 && c.start > 0.05) {
      const decay = 1 - dt / 0.18;
      if (c.transition === 'NEGATIVE_FLASH') {
        values.negFlash = Math.max(values.negFlash, decay * 0.95);
      } else if (c.transition === 'DATAMOSH_BLEED') {
        values.datamoshSmear = Math.min(1, values.datamoshSmear + decay * 0.65);
      }
    }
  }

  return { bypassRaw: rack.bypassRaw, envelopes: envs, values };
}

export function snapTimeToTransients(
  t: number,
  audio: AudioAnalysisSpec | null | undefined,
  enabled = true,
  maxSnapSec = 0.065,
): number {
  if (!enabled || !audio?.transients.length) return Math.max(0, Math.round(t * 60) / 60);
  let bestT = t;
  let bestDist = maxSnapSec;
  let foundTight = false;
  for (const tr of audio.transients) {
    const d = Math.abs(tr.t - t);
    if (d < bestDist) {
      bestDist = d;
      bestT = tr.t;
      foundTight = true;
    }
  }
  if (!foundTight) {
    let fallbackDist = 1.2;
    for (const tr of audio.transients) {
      if (tr.strength < 0.12) continue;
      const d = Math.abs(tr.t - t);
      if (d < fallbackDist) {
        fallbackDist = d;
        bestT = tr.t;
      }
    }
  }
  return Math.max(0, Math.round(bestT * 1000) / 1000);
}

// ------------------------------------------------------------ deterministic CPU Stage + FX

const BAYER4 = [
  0 / 16, 8 / 16, 2 / 16, 10 / 16,
  12 / 16, 4 / 16, 14 / 16, 6 / 16,
  3 / 16, 11 / 16, 1 / 16, 9 / 16,
  15 / 16, 7 / 16, 13 / 16, 5 / 16,
];

/** 16 deterministic `8x8` 1-bit glyph bitmaps (` ` .. `@`, `|`, `-`, `/`, `\`, `[x]`, `[+]`). */
const GLYPH8: readonly Uint8Array[] = (() => {
  const mk = (rows: string[]): Uint8Array => {
    const g = new Uint8Array(64);
    for (let y = 0; y < 8; y++) {
      const r = rows[y] ?? '        ';
      for (let x = 0; x < 8; x++) g[y * 8 + x] = r[x] === '#' ? 1 : 0;
    }
    return g;
  };
  return [
    mk(['        ','        ','        ','        ','        ','        ','        ','        ']),
    mk(['        ','        ','        ','   ##   ','   ##   ','        ','        ','        ']),
    mk(['        ','   ##   ','   ##   ','        ','        ','   ##   ','   ##   ','        ']),
    mk(['        ','   ##   ','        ','        ','   ##   ','   ##   ','  ##    ','        ']),
    mk(['        ','   ##   ','   ##   ',' ###### ',' ###### ','   ##   ','   ##   ','        ']),
    mk(['        ','        ',' ###### ','        ',' ###### ','        ','        ','        ']),
    mk(['        ',' ##  ## ','  ####  ','   ##   ','  ####  ',' ##  ## ','        ','        ']),
    mk(['  #  #  ',' ###### ','  #  #  ','  #  #  ',' ###### ','  #  #  ','        ','        ']),
    mk([' ##  ## ',' ## ##  ','   ##   ','  ##    ',' ## ##  ','##  ##  ','        ','        ']),
    mk([' ###### ',' ###### ',' ###### ',' ###### ',' ###### ',' ###### ',' ###### ','        ']),
    mk(['   ##   ','   ##   ','   ##   ','   ##   ','   ##   ','   ##   ','   ##   ','   ##   ']),
    mk(['        ','        ','        ','########','########','        ','        ','        ']),
    mk(['      ##','     ## ','    ##  ','   ##   ','  ##    ',' ##     ','##      ','        ']),
    mk(['##      ',' ##     ','  ##    ','   ##   ','    ##  ','     ## ','      ##','        ']),
    mk(['########','##    ##','# #  # #','#  ##  #','#  ##  #','# #  # #','##    ##','########']),
    mk(['########','#  ##  #','#  ##  #','########','########','#  ##  #','#  ##  #','########']),
  ];
})();

function parseHexRgb(hex: string): [number, number, number] {
  const s = hex.startsWith('#') ? hex.slice(1) : hex;
  const n = parseInt(s, 16) || 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hash11(p: number): number {
  let x = p * 0.1031;
  x -= Math.floor(x);
  x *= x + 33.33;
  x *= x + x;
  return x - Math.floor(x);
}

export interface CustomSpriteOverlay {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** Renders the raw 3D stage scene into an RGBA8 buffer at timestamp `t`. */
export function renderRawStageCpu(
  doc: StageSceneDoc,
  t: number,
  width: number,
  height: number,
  customSprites?: ReadonlyMap<string, CustomSpriteOverlay>,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const zbuf = new Float32Array(width * height).fill(1e9);

  // Dark brutalist atmospheric gradient + horizon grid
  for (let y = 0; y < height; y++) {
    const v = y / Math.max(1, height - 1);
    const r = Math.round(10 + v * 12);
    const g = Math.round(13 + v * 16);
    const b = Math.round(22 + v * 24);
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
  }

  const cam = findActiveCamera(doc, t);
  const shake = cam.handheldShake ?? 0;
  const eyeX = cam.position[0] + shake * sin(t * 37);
  const eyeY = cam.position[1] + shake * cos(t * 43) * 0.7;
  const eyeZ = cam.position[2];
  const tgtX = cam.target[0], tgtY = cam.target[1], tgtZ = cam.target[2];

  let fx = tgtX - eyeX, fy = tgtY - eyeY, fz = tgtZ - eyeZ;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;

  // Right = normalize(cross(forward, [0,1,0]))
  let rx = -fz, ry = 0, rz = fx;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  // True up = right x forward
  let ux = ry * fz - rz * fy;
  let uy = rz * fx - rx * fz;
  let uz = rx * fy - ry * fx;

  if (cam.rollDeg) {
    const rad = (cam.rollDeg * Math.PI) / 180;
    const cr = cos(rad), sr = sin(rad);
    const nrx = rx * cr + ux * sr, nry = ry * cr + uy * sr, nrz = rz * cr + uz * sr;
    ux = ux * cr - rx * sr; uy = uy * cr - ry * sr; uz = uz * cr - rz * sr;
    rx = nrx; ry = nry; rz = nrz;
  }

  const fovScale = 1 / Math.tan(((cam.fov * Math.PI) / 180) * 0.5);
  const aspect = width / Math.max(1, height);

  const project = (wx: number, wy: number, wz: number): [number, number, number] | null => {
    const dx = wx - eyeX, dy = wy - eyeY, dz = wz - eyeZ;
    const cz = dx * fx + dy * fy + dz * fz;
    if (cz <= 0.12) return null;
    const cx = dx * rx + dy * ry + dz * rz;
    const cy = dx * ux + dy * uy + dz * uz;
    const ndcX = (cx / (cz * aspect)) * fovScale;
    const ndcY = (cy / cz) * fovScale;
    const sx = (ndcX * 0.5 + 0.5) * width;
    const sy = (0.5 - ndcY * 0.5) * height;
    return [sx, sy, cz];
  };

  const splatDisc = (wx: number, wy: number, wz: number, worldRadius: number, rgb: [number, number, number], shade = 1): void => {
    const p = project(wx, wy, wz);
    if (!p) return;
    const [sx, sy, cz] = p;
    const pr = Math.max(1, Math.min(height * 0.45, (worldRadius / cz) * fovScale * height * 0.5));
    const x0 = Math.max(0, Math.floor(sx - pr));
    const x1 = Math.min(width - 1, Math.ceil(sx + pr));
    const y0 = Math.max(0, Math.floor(sy - pr));
    const y1 = Math.min(height - 1, Math.ceil(sy + pr));
    const pr2 = pr * pr;
    for (let y = y0; y <= y1; y++) {
      const dy = y - sy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - sx;
        const d2 = dx * dx + dy * dy;
        if (d2 > pr2) continue;
        const idx = y * width + x;
        const z = cz - Math.sqrt(Math.max(0, 1 - d2 / pr2)) * worldRadius;
        if (z >= zbuf[idx]) continue;
        zbuf[idx] = z;
        const rim = 0.62 + 0.38 * Math.max(0, (-dx * 0.45 - dy * 0.65) / Math.max(1, pr) + 0.5);
        const k = Math.min(1.35, shade * rim);
        const o = idx * 4;
        out[o] = Math.min(255, Math.round(rgb[0] * k));
        out[o + 1] = Math.min(255, Math.round(rgb[1] * k));
        out[o + 2] = Math.min(255, Math.round(rgb[2] * k));
        out[o + 3] = 255;
      }
    }
  };

  const splatCapsule = (a: readonly [number, number, number], b: readonly [number, number, number], r0: number, r1: number, rgb: [number, number, number], steps = 10): void => {
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      splatDisc(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, r0 + (r1 - r0) * u, rgb, 0.9 + 0.2 * (1 - u * 0.3));
    }
  };

  // Floor perspective grid lines
  for (let gx = -2.4; gx <= 2.41; gx += 0.6) {
    for (let s = 0; s <= 24; s++) {
      const gz = -2.4 + (s / 24) * 4.8;
      splatDisc(gx, 0, gz, 0.012, [44, 58, 86], 0.9);
      splatDisc(gz, 0, gx, 0.012, [38, 50, 74], 0.85);
    }
  }

  const blitSprite = (sp: CustomSpriteOverlay, wx: number, wy: number, wz: number, sc: number, accent: [number, number, number]): void => {
    const p = project(wx, wy, wz);
    if (!p) return;
    const [sx, sy, cz] = p;
    const bh = Math.max(16, Math.min(height * 0.85, Math.round(((1.7 * sc) / cz) * fovScale * height * 0.5)));
    const bw = Math.max(12, Math.round(bh * (sp.width / Math.max(1, sp.height))));
    const x0 = Math.round(sx - bw / 2), y0 = Math.round(sy - bh / 2), x1 = Math.min(width - 1, x0 + bw - 1), y1 = Math.min(height - 1, y0 + bh - 1);
    for (let y = Math.max(0, y0); y <= y1; y++) {
      const syi = Math.min(sp.height - 1, Math.floor(((y - y0) / bh) * sp.height));
      for (let x = Math.max(0, x0); x <= x1; x++) {
        const sxi = Math.min(sp.width - 1, Math.floor(((x - x0) / bw) * sp.width));
        const so = (syi * sp.width + sxi) * 4, sa = sp.rgba[so + 3];
        if (!sa) continue;
        const a = sa / 255, inv = 1 - a, o = (y * width + x) * 4;
        out[o] = Math.round(out[o] * inv + sp.rgba[so] * a);
        out[o + 1] = Math.round(out[o + 1] * inv + sp.rgba[so + 1] * a);
        out[o + 2] = Math.round(out[o + 2] * inv + sp.rgba[so + 2] * a);
        out[o + 3] = 255;
      }
    }
    const tick = (tx: number, ty: number) => {
      if (tx >= 0 && ty >= 0 && tx < width && ty < height) {
        const o = (ty * width + tx) * 4;
        out[o] = accent[0]; out[o + 1] = accent[1]; out[o + 2] = accent[2]; out[o + 3] = 255;
      }
    };
    const rx0 = Math.max(0, x0), ry0 = Math.max(0, y0), rx1 = Math.min(width - 1, x0 + bw - 1), ry1 = Math.min(height - 1, y0 + bh - 1);
    for (let k = 0; k < 3; k++) { tick(rx0 + k, ry0); tick(rx0, ry0 + k); tick(rx1 - k, ry0); tick(rx1, ry0 + k); tick(rx0 + k, ry1); tick(rx0, ry1 - k); tick(rx1 - k, ry1); tick(rx1, ry1 - k); }
  };

  for (const prop of doc.props) {
    const st = evaluatePropState(prop, t), accent = parseHexRgb(st.accentHex), [px, py, pz] = st.position;
    const customProp = customSprites?.get(prop.id);
    if (customProp) { blitSprite(customProp, px, py + 0.55 * prop.scale, pz, prop.scale, accent); continue; }
    if (prop.kind === 'DOORWAY_PORTAL') {
      splatCapsule([px - 0.56, py, pz], [px - 0.56, py + 2.2, pz], 0.08, 0.08, [34, 45, 66], 14);
      splatCapsule([px + 0.56, py, pz], [px + 0.56, py + 2.2, pz], 0.08, 0.08, [34, 45, 66], 14);
      splatCapsule([px - 0.6, py + 2.2, pz], [px + 0.6, py + 2.2, pz], 0.08, 0.08, [34, 45, 66], 10);
      for (let iy = 0; iy < 12; iy++) splatDisc(px, py + 0.2 + iy * 0.16, pz - 0.04, 0.22, accent, 0.95);
    } else if (prop.kind === 'SHATTER_VESSEL') {
      splatCapsule([px, py + 0.08, pz], [px, py + 0.84, pz], 0.2, 0.19, [42, 52, 72], 8);
      if (st.intact) splatCapsule([px + st.tremorOffsetX, py + 0.92, pz], [px + st.tremorOffsetX, py + 1.22, pz], 0.11, 0.085, accent, 6);
      else {
        for (const sh of st.shards) splatDisc(sh.pos[0], sh.pos[1], sh.pos[2], sh.radius * 1.15, accent, 1.15);
        if (st.shockRingAlpha > 0.05) {
          const rad = 0.14 * st.shockRingScale;
          for (let k = 0; k < 20; k++) { const a = (k / 20) * Math.PI * 2; splatDisc(px + cos(a) * rad, py + 0.89, pz + sin(a) * rad, 0.022, accent, 1.2); }
        }
      }
    } else {
      splatCapsule([px - 0.4, py + 0.72, pz], [px + 0.4, py + 0.72, pz], 0.16, 0.16, [32, 40, 56], 6);
      splatDisc(px, py + 0.98, pz + 0.05, 0.18, accent, 1.15);
      for (const pt of st.particles) splatDisc(pt.pos[0], pt.pos[1], pt.pos[2], 0.024, accent, 1.2);
    }
  }

  const shatterTrigger = doc.props.find((p) => p.kind === 'SHATTER_VESSEL')?.triggerTime ?? 1.48;
  for (const actor of doc.actors) {
    const [ax, ay, az] = actor.position;
    const sc = actor.scale;
    const accent = parseHexRgb(actor.accentHex ?? '#d6361f');
    const customActor = customSprites?.get(actor.id);
    if (customActor) {
      blitSprite(customActor, ax, ay + 0.9 * sc, az, sc, accent);
      continue;
    }
    if (actor.renderMode === 'HERO_HAND_ACTOR') {
      const pose = evaluateHeroHandPose(t, { strikeTime: shatterTrigger, basePos: [ax, ay, az], scale: sc });
      const skinRgb: [number, number, number] = [214, 226, 245];
      for (const seg of pose.segments) {
        splatCapsule(seg.a, seg.b, seg.r0, seg.r1, skinRgb, 6);
      }
    } else {
      const yaw = ((actor.rotation[1] ?? 0) * Math.PI) / 180, cy = cos(yaw), sy = sin(yaw), bob = 0.018 * sin(t * 4.2) * sc;
      const rotLocal = (lx: number, ly: number, lz: number): [number, number, number] => [ax + (lx * cy + lz * sy) * sc, ay + ly * sc + bob, az + (-lx * sy + lz * cy) * sc];
      splatCapsule(rotLocal(-0.12, 0.05, 0), rotLocal(-0.1, 0.88, 0), 0.068 * sc, 0.088 * sc, [52, 56, 68], 8);
      splatCapsule(rotLocal(0.12, 0.05, 0), rotLocal(0.1, 0.88, 0), 0.068 * sc, 0.088 * sc, [52, 56, 68], 8);
      splatCapsule(rotLocal(0, 0.86, 0), rotLocal(0, 1.44, 0), 0.115 * sc, 0.195 * sc, [46, 52, 66], 9);
      splatDisc(...rotLocal(0, 1.48, 0.02), 0.095 * sc, accent, 1.15);
      splatDisc(...rotLocal(0, 1.66, 0), 0.115 * sc, [212, 184, 158], 1.05);
      splatDisc(...rotLocal(0, 1.73, -0.02), 0.122 * sc, [58, 46, 42], 0.95);
      if (actor.weapon !== null && actor.weapon !== undefined) {
        splatCapsule(rotLocal(-0.22, 1.54, 0.06), rotLocal(0.16, 0.62, -0.58), 0.058 * sc, 0.036 * sc, [186, 238, 255], 14);
      }
    }
  }

  return out;
}

function applyFeedbackStepCpu(
  stageRgba: Uint8Array,
  prevFbRgba: Uint8Array,
  outFbRgba: Uint8Array,
  width: number,
  height: number,
  smear: number,
  sliceTear: number,
  t: number,
): void {
  const keep = Math.max(0, Math.min(0.91, smear * 0.86));
  const invKeep = 1 - keep;
  const bandTime = Math.floor(t * 28);
  const rndTime = Math.floor(t * 36);

  for (let y = 0; y < height; y++) {
    const vUvY = y / height;
    let tearShiftPx = 0;
    if (sliceTear > 0.01) {
      const band = Math.floor(vUvY * 34 + bandTime);
      const rnd = hash11(band * 17.3 + rndTime);
      if (rnd >= 0.68 - sliceTear * 0.35) {
        tearShiftPx = Math.round((rnd - 0.5) * 0.14 * sliceTear * width);
      }
    }
    const blockY = Math.floor(vUvY * 27) / 27;
    const driftXPx = Math.round(sin(blockY * 22 + t * 9) * 0.006 * smear * width);

    for (let x = 0; x < width; x++) {
      const vUvX = x / width;
      const blockX = Math.floor(vUvX * 48) / 48;
      const driftYPx = Math.round(cos(blockX * 18 - t * 7) * 0.004 * smear * height);

      const sx = (((x + tearShiftPx) % width) + width) % width;
      const px = Math.max(0, Math.min(width - 1, x + driftXPx));
      const py = Math.max(0, Math.min(height - 1, y + driftYPx));

      const sOff = (y * width + sx) * 4;
      const pOff = (py * width + px) * 4;
      const oOff = (y * width + x) * 4;

      for (let c = 0; c < 3; c++) {
        const fresh = stageRgba[sOff + c];
        const prev = prevFbRgba[pOff + c];
        const hold = Math.max(fresh * 0.55, prev * 0.985);
        outFbRgba[oOff + c] = Math.max(0, Math.min(255, Math.round(fresh * invKeep + hold * keep)));
      }
      outFbRgba[oOff + 3] = 255;
    }
  }
}

function applyMasterBreakcoreFxCpu(
  fbRgba: Uint8Array,
  rawBypassRgba: Uint8Array,
  width: number,
  height: number,
  evalFx: EvaluatedFxRack,
): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  if (evalFx.bypassRaw) {
    out.set(rawBypassRgba);
    return out;
  }

  const vals = evalFx.values;
  const splitPx = Math.max(0, Math.round((0.0012 + vals.sliceTear * 0.0075) * width));
  const lumaBuf = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    lumaBuf[i] = (0.299 * fbRgba[o] + 0.587 * fbRgba[o + 1] + 0.114 * fbRgba[o + 2]) / 255;
  }

  const cellPx = 8;
  const xeroxW = Math.max(0, Math.min(1, vals.xeroxAmount));
  const asciiW = Math.max(0, Math.min(1, vals.asciiMix)) * 0.82;
  const qtW = Math.max(0, Math.min(1, vals.quadtreeMix)) * 0.78;
  const selW = Math.max(0, Math.min(1, vals.selectiveGlow));
  const negW = Math.max(0, Math.min(1, vals.negFlash));
  const wipeX = Math.round(Math.max(0, Math.min(1, vals.splitWipe)) * width);

  const lumaAt = (x: number, y: number): number => {
    const cx = Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(height - 1, y));
    return lumaBuf[cy * width + cx];
  };

  for (let y = 0; y < height; y++) {
    const scanline = 0.94 + 0.06 * ((y & 1) === 0 ? 1 : -1);
    const cellCenterY = Math.min(height - 1, Math.floor(y / cellPx) * cellPx + (cellPx >> 1));
    const localY = y % cellPx;
    const qtBigY = Math.floor((y % (cellPx * 2)) / 2);

    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (wipeX > 0 && x < wipeX) {
        out[o] = rawBypassRgba[o];
        out[o + 1] = rawBypassRgba[o + 1];
        out[o + 2] = rawBypassRgba[o + 2];
        out[o + 3] = 255;
        continue;
      }

      const xr = Math.min(width - 1, x + splitPx);
      const xb = Math.max(0, x - splitPx);
      const br = fbRgba[(y * width + xr) * 4] / 255;
      const bg = fbRgba[o + 1] / 255;
      const bb = fbRgba[(y * width + xb) * 4 + 2] / 255;

      const cellCenterX = Math.min(width - 1, Math.floor(x / cellPx) * cellPx + (cellPx >> 1));
      const tl = lumaAt(cellCenterX - 2, cellCenterY - 2);
      const tc = lumaAt(cellCenterX, cellCenterY - 2);
      const tr = lumaAt(cellCenterX + 2, cellCenterY - 2);
      const ml = lumaAt(cellCenterX - 2, cellCenterY);
      const mc = lumaAt(cellCenterX, cellCenterY);
      const mr = lumaAt(cellCenterX + 2, cellCenterY);
      const bl = lumaAt(cellCenterX - 2, cellCenterY + 2);
      const bc = lumaAt(cellCenterX, cellCenterY + 2);
      const brL = lumaAt(cellCenterX + 2, cellCenterY + 2);

      const gx = -tl - 2 * ml - bl + tr + 2 * mr + brL;
      const gy = -bl - 2 * bc - brL + tl + 2 * tc + tr;
      const edgeMag = Math.hypot(gx, gy);

      const pixLuma = 0.299 * br + 0.587 * bg + 0.114 * bb;
      const dither = BAYER4[((y & 3) << 2) | (x & 3)];
      const xeroxBit = pixLuma * 1.25 + edgeMag * 0.28 >= 0.28 + dither * 0.48 ? 1 : 0;
      const xR = xeroxBit ? 0.91 : 0.035;
      const xG = xeroxBit ? 0.94 : 0.042;
      const xB = xeroxBit ? 0.98 : 0.058;

      let slot = Math.max(0, Math.min(9, Math.floor(mc * 9.99)));
      if (edgeMag > 0.26) {
        const ax = Math.abs(gx), ay = Math.abs(gy);
        if (ax > ay * 1.65) slot = 10;
        else if (ay > ax * 1.65) slot = 11;
        else if (gx * gy > 0) slot = 12;
        else slot = 13;
      }
      const localX = x % cellPx;
      const asciiMask = GLYPH8[slot][localY * 8 + localX] * Math.min(1, Math.max(0, (mc + edgeMag - 0.03) / 0.32));
      const aR = 0.03 + (0.88 - 0.03) * asciiMask;
      const aG = 0.035 + (0.93 - 0.035) * asciiMask;
      const aB = 0.05 + (0.99 - 0.05) * asciiMask;

      let qtMask = 0;
      if (edgeMag > 0.48) {
        qtMask = GLYPH8[14][localY * 8 + localX];
      } else if (edgeMag > 0.22 && mc > 0.14) {
        const qtBigX = Math.floor((x % (cellPx * 2)) / 2);
        qtMask = GLYPH8[15][qtBigY * 8 + qtBigX] * 0.82;
      }

      const qtK = qtMask * qtW;
      // Edge-gate Xerox & ASCII in dark space so blacks stay clean.
      const darkEdgeGate = Math.min(1, Math.max(0, edgeMag * 2.4 + Math.max(0, pixLuma - 0.12) * 3.4));
      const effXeroxW = xeroxW * darkEdgeGate;
      const effAsciiW = asciiW * darkEdgeGate;

      let r = br + (xR - br) * effXeroxW;
      let g = bg + (xG - bg) * effXeroxW;
      let b = bb + (xB - bb) * effXeroxW;

      r += (aR - r) * effAsciiW;
      g += (aG - g) * effAsciiW;
      b += (aB - b) * effAsciiW;

      r += (0.94 - r) * qtK;
      g += (0.97 - g) * qtK;
      b += (1.0 - b) * qtK;

      // Selective high-chroma bleed (crimson scarf/vessel + cyan sanctuary/moon crystal)
      const chroma = Math.max(br, bg, bb) - Math.min(br, bg, bb);
      const colorGate = Math.max(0, Math.min(1, (chroma - 0.14) / 0.34));
      const mono = 0.299 * r + 0.587 * g + 0.114 * b;
      const boost = 1.25 + edgeMag * 0.45;
      const isoK = Math.min(1, colorGate * (0.4 + selW));
      const iR = mono * 0.95 + (r * 0.22 + br * boost * 0.78 - mono * 0.95) * isoK;
      const iG = mono * 0.98 + (g * 0.22 + bg * boost * 0.78 - mono * 0.98) * isoK;
      const iB = mono * 1.03 + (b * 0.22 + bb * boost * 0.78 - mono * 1.03) * isoK;

      r = (r + (iR - r) * selW) * scanline;
      g = (g + (iG - g) * selW) * scanline;
      b = (b + (iB - b) * selW) * scanline;

      if (negW > 0.01) {
        const invLuma = 1 - (0.299 * r + 0.587 * g + 0.114 * b);
        const stark = invLuma >= 0.42 ? 1 : 0;
        const nR = stark ? 1.0 : 0.04;
        const nG = stark ? 0.97 : 0.02;
        const nB = stark ? 0.95 : 0.04;
        r += (nR - r) * negW;
        g += (nG - g) * negW;
        b += (nB - b) * negW;
      }

      out[o] = Math.max(0, Math.min(255, Math.round(r * 255)));
      out[o + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      out[o + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Stateful cache + random-access deterministic stage frame renderer. */
export class StageFrameRenderer {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  private readonly rawCache = new Map<number, Uint8Array>();
  private readonly customSprites = new Map<string, CustomSpriteOverlay>();
  private readonly maxCacheEntries: number;

  constructor(opts: { width?: number; height?: number; fps?: number } = {}) {
    this.width = opts.width ?? 320;
    this.height = opts.height ?? 180;
    this.fps = opts.fps ?? 60;
    this.maxCacheEntries = 24;
  }

  setCustomSprite(id: string, sprite: CustomSpriteOverlay): void {
    this.customSprites.set(id, sprite);
    this.clearCache();
  }

  clearCustomSprite(id: string): void {
    if (this.customSprites.delete(id)) this.clearCache();
  }

  clearCache(): void {
    this.rawCache.clear();
  }

  private getRawStage(doc: StageSceneDoc, frameIdx: number): Uint8Array {
    const hit = this.rawCache.get(frameIdx);
    if (hit) return hit;
    const raw = renderRawStageCpu(doc, frameIdx / this.fps, this.width, this.height, this.customSprites.size > 0 ? this.customSprites : undefined);
    if (this.rawCache.size >= this.maxCacheEntries) {
      const oldest = this.rawCache.keys().next().value;
      if (oldest !== undefined) this.rawCache.delete(oldest);
    }
    this.rawCache.set(frameIdx, raw);
    return raw;
  }

  renderFrame(doc: StageSceneDoc, audio: AudioAnalysisSpec | null | undefined, frameIdx: number): Uint8Array {
    const f = Math.max(0, Math.floor(frameIdx));
    const preroll = Math.max(0, Math.min(60, doc.fxRack.causalPrerollFrames ?? 12));
    const startFrame = Math.max(0, f - preroll);
    const byteLen = this.width * this.height * 4;

    let fbRead = new Uint8Array(byteLen);
    let fbWrite = new Uint8Array(byteLen);
    let lastRaw = this.getRawStage(doc, f);
    let lastEval = evaluateFxRackAt(doc, audio, f / this.fps);

    for (let k = startFrame; k <= f; k++) {
      const tk = k / this.fps;
      const raw = this.getRawStage(doc, k);
      const evalK = evaluateFxRackAt(doc, audio, tk);
      const smear = evalK.bypassRaw ? 0 : evalK.values.datamoshSmear;
      const tear = evalK.bypassRaw ? 0 : evalK.values.sliceTear;
      applyFeedbackStepCpu(raw, fbRead, fbWrite, this.width, this.height, smear, tear, tk);
      const tmp = fbRead;
      fbRead = fbWrite;
      fbWrite = tmp;
      if (k === f) {
        lastRaw = raw;
        lastEval = evalK;
      }
    }

    return applyMasterBreakcoreFxCpu(fbRead, lastRaw, this.width, this.height, lastEval);
  }
}

/** Convenience pure one-shot helper for rendering a single deterministic stage frame at `frameIdx`. */
export function renderStageFrameWithCausalPreroll(
  doc: StageSceneDoc,
  audio: AudioAnalysisSpec | null | undefined,
  frameIdx: number,
  opts: { width?: number; height?: number; fps?: number } = {},
): Uint8Array {
  return new StageFrameRenderer(opts).renderFrame(doc, audio, frameIdx);
}

/** Builds a portable `DataTexture` glyph atlas (`128x8` RGBA) for WebGL2 without browser font drift. */
export function createDeterministicGlyphDataTexture(): THREE.DataTexture {
  const w = 16 * 8;
  const h = 8;
  const data = new Uint8Array(w * h * 4);
  for (let slot = 0; slot < 16; slot++) {
    const g = GLYPH8[slot];
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
      const v = g[y * 8 + x] ? 255 : 0, o = (y * w + slot * 8 + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = v; data[o + 3] = 255;
      }
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}
