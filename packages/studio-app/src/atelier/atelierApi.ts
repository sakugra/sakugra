/**
 * SAKUGRA Human Atelier HTTP handler (`/atelier` + `POST /api/atelier/*`).
 *
 * Mount with `if (await handleAtelierRoute(req, res, { token })) return;` in any `node:http` server.
 * Every POST needs the session token (`X-Sakugra-Token`; legacy `X-Sakugra-Token` still accepted), JSON, a loopback
 * (or explicitly allowed) Host and, when the browser sends them, a same-origin Origin / Sec-Fetch-Site.
 * All pixels come from deterministic kernels; every PNG / MP4 ships with a verified Zero-AI receipt.
 * Endpoints: plan (shared Co-Director), render, mocap-stylize (silhouette-dome relight + 4 simulated
 * takes), shot-preview (one 60fps frame) and shot-mp4 (a real 60fps H.264 loop, temp file removed).
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STYLE_CARTRIDGE_BY_ID,
  Xoshiro128,
  cos,
  createProvenanceReceipt,
  encodePng,
  evalKitsuneFudeField,
  evalSakugraEmblemField,
  evalStyleCartridgePixel,
  exp,
  sha256Hex,
  sin,
  verifyProvenanceReceipt,
  type CartridgeSurfaceSample,
  type StyleCartridgeSpec,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { OneEuro, silhouetteDistanceDome } from '@sakugra/mocap-bridge';
import { portraitOf } from '../adapters/portrait.ts';
import { buildHumanMocapCoachingPlan, planCreativeIdea } from '../coDirector.ts';
import { renderStageMp4ToFile } from '../server/ffmpegRender.ts';
import { StageFrameRenderer } from '../stage/fxCompositor.ts';
import { createStarterStageBundle, type StageBundle } from '../stage/starterScene.ts';
import { renderAtelierPage } from './atelierPage.ts';
import { createAtelierFilmDocStore, FILM_DOC_API, FILM_DOC_MAX_BODY, filmDocBody, previewFilmDoc } from './atelierFilmDoc.ts';
import { ATELIER_WORKBENCH_PREFIX, sendAtelierWorkbenchAsset } from './atelierWorkbenchAsset.ts';

export interface AtelierContext {
  /** Session token the page embeds and every POST must echo back. */
  token: string;
  appRoot?: string;
  filmDocs?: ReturnType<typeof createAtelierFilmDocStore>;
  /** Extra `host:port` values to accept besides loopback (e.g. the LAN address for the phone). */
  allowedHosts?: ReadonlySet<string>;
}

export const ATELIER_SUBJECTS = {
  kitsune: 'Kitsune-Fude Mark',
  emblem: 'Nib-Aperture Prism',
  bust: '852-Tri Sculpt Bust',
} as const;
export type AtelierSubject = keyof typeof ATELIER_SUBJECTS;

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const MAX_BODY = 512 * 1024;
const RENDER_PX = 192;
const BASE_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
};

// ------------------------------------------------------------------ subject fields

interface FieldSample {
  sdf: number;
  nx: number;
  ny: number;
  nz: number;
  luma: number;
  partId: number;
  constructionMask: number;
  sparkMask: number;
  rimMask: number;
}

const litLuma = (nx: number, ny: number, nz: number, rim: number): number =>
  Math.min(1, Math.max(0, 0.18 + 0.74 * Math.max(0, nx * -0.45 + ny * 0.62 + nz * 0.64) + rim * 0.22));

let bustCache: { w: number; h: number; luma: Float64Array; alpha: Uint8Array } | null = null;
function bust(): NonNullable<typeof bustCache> {
  if (bustCache) return bustCache;
  const p = portraitOf({ preset: 'hero_vagabond' });
  const { w, h } = p.portrait.cell;
  const luma = new Float64Array(w * h);
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    alpha[i] = p.rgba[i * 4 + 3];
    luma[i] = ((0.299 * p.rgba[i * 4] + 0.587 * p.rgba[i * 4 + 1] + 0.114 * p.rgba[i * 4 + 2]) / 255) * (alpha[i] / 255);
  }
  return (bustCache = { w, h, luma, alpha });
}

/** `u, v` in `[-1, 1]`, `+v` down. */
function sampleSubject(subject: AtelierSubject, u: number, v: number, pxWorld: number): FieldSample {
  if (subject === 'kitsune') {
    const f = evalKitsuneFudeField(u * 1.05, v * 1.05, pxWorld);
    return { ...f, luma: litLuma(f.nx, f.ny, f.nz, f.rimMask), constructionMask: f.gengaPencilMask };
  }
  if (subject === 'emblem') {
    const f = evalSakugraEmblemField(u * 1.15, -v * 1.15, pxWorld);
    return { ...f, luma: litLuma(f.nx, f.ny, f.nz, f.rimMask) };
  }
  const b = bust();
  const at = (x: number, y: number): number => b.luma[Math.min(b.h - 1, Math.max(0, y)) * b.w + Math.min(b.w - 1, Math.max(0, x))];
  const x = Math.min(b.w - 1, Math.floor((u * 0.5 + 0.5) * b.w));
  const y = Math.min(b.h - 1, Math.floor((v * 0.5 + 0.5) * b.h));
  const gx = at(x + 1, y) - at(x - 1, y);
  const gy = at(x, y + 1) - at(x, y - 1);
  const inside = b.alpha[y * b.w + x] > 127;
  const L = at(x, y);
  const n = Math.hypot(gx * 2, gy * 2, 1);
  return {
    sdf: inside ? -(0.02 + 0.2 * L) : 0.2,
    nx: (-gx * 2) / n,
    ny: (-gy * 2) / n,
    nz: 1 / n,
    luma: L,
    partId: inside ? 1 : 0,
    constructionMask: 0,
    sparkMask: 0,
    rimMask: Math.min(1, Math.hypot(gx, gy) * 3),
  };
}

interface Photo {
  w: number;
  h: number;
  luma: Uint8Array;
}

export const DEFAULT_LIGHT_AZIMUTH_DEG = 135;

/**
 * 2.5D surface of a luma plate: matte -> `silhouetteDistanceDome` heightfield -> per-pixel normals
 * `(nx, ny, nz)` (y up) -> Lambert relight from a 45-degree-high torch at `lightAzimuthDeg`
 * (0 = from the right, 90 = from the top).
 */
export function photoDepthSurface(photo: Photo, lightAzimuthDeg = DEFAULT_LIGHT_AZIMUTH_DEG) {
  const { w, h, luma } = photo;
  let sum = 0;
  for (const v of luma) sum += v;
  const mean = sum / luma.length;
  // shortcut: brighter-than-mean matte; upgrade to a real segmentation matte when the phone can send one
  const mask = luma.map((v) => (v > mean ? 255 : 0));
  const dome = silhouetteDistanceDome(mask, w, h, { luma });
  const az = (lightAzimuthDeg * Math.PI) / 180;
  const lx = cos(az) * Math.SQRT1_2;
  const ly = sin(az) * Math.SQRT1_2;
  const lz = Math.SQRT1_2;
  const deltaAz = ((lightAzimuthDeg - DEFAULT_LIGHT_AZIMUTH_DEG) * Math.PI) / 180;
  const cDelta = deltaAz === 0 ? 1 : cos(deltaAz);
  const sDelta = deltaAz === 0 ? 0 : sin(deltaAz);
  const slope = (w * 0.25) / 255; // dome units per pixel -> roughly 45 degrees at mid-radius
  const at = (x: number, y: number): number => dome[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
  const nx = new Float64Array(w * h);
  const ny = new Float64Array(w * h);
  const nz = new Float64Array(w * h);
  const relit = new Float64Array(w * h);
  let covered = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const gx = ((at(x + 1, y) - at(x - 1, y)) / 2) * slope;
      const gy = ((at(x, y + 1) - at(x, y - 1)) / 2) * slope; // image y runs down
      const n = Math.hypot(gx, gy, 1);
      const baseNx = -gx / n;
      const baseNy = gy / n;
      nx[i] = baseNx * cDelta + baseNy * sDelta;
      ny[i] = -baseNx * sDelta + baseNy * cDelta;
      nz[i] = 1 / n;
      relit[i] = 0.12 + 0.88 * Math.max(0, baseNx * lx + baseNy * ly + nz[i] * lz);
      if (dome[i] > 0) covered++;
    }
  }
  return { dome, nx, ny, nz, relit, coverage: covered / (w * h) };
}

/** Shade `subject` through `cart`; an optional photo/mocap plate becomes a relit 2.5D dome surface over it. */
export function renderAtelierRgba(
  cart: StyleCartridgeSpec,
  subject: AtelierSubject,
  size = RENDER_PX,
  photo?: Photo,
  lightAzimuthDeg = DEFAULT_LIGHT_AZIMUTH_DEG,
): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const pxWorld = 2 / size;
  const surf = photo ? photoDepthSurface(photo, lightAzimuthDeg) : null;
  const pi = (x: number, y: number): number => {
    const px = Math.min(photo!.w - 1, Math.max(0, Math.floor(((x + 0.5) / size) * photo!.w)));
    const py = Math.min(photo!.h - 1, Math.max(0, Math.floor(((y + 0.5) / size) * photo!.h)));
    return py * photo!.w + px;
  };
  const pl = (x: number, y: number): number => photo!.luma[pi(x, y)] / 255;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const f = sampleSubject(subject, ((x + 0.5) / size) * 2 - 1, ((y + 0.5) / size) * 2 - 1, pxWorld);
      let { sdf, luma, rimMask, nx, ny, nz, partId } = f;
      let gx = f.nx;
      let gy = -f.ny;
      if (photo && surf) {
        const L = pl(x, y);
        gx = pl(x + 1, y) - pl(x - 1, y);
        gy = pl(x, y + 1) - pl(x, y - 1);
        const i = pi(x, y);
        const height = surf.dome[i] / 255;
        if (height > 0) {
          // inside the silhouette the photo is a true relit 2.5D surface
          nx = surf.nx[i];
          ny = surf.ny[i];
          nz = surf.nz[i];
          luma = 0.65 * surf.relit[i] + 0.35 * L;
          sdf = -0.3 * height;
          partId = Math.max(1, partId);
          rimMask = Math.max(rimMask, 1 - Math.min(1, height * 5));
        } else {
          luma = 0.5 * luma + 0.5 * L;
          sdf = 0.5 * sdf + (0.5 - L) * 0.3;
        }
        rimMask = Math.min(1, Math.max(rimMask, Math.hypot(gx, gy) * 4));
      }
      const s: CartridgeSurfaceSample = {
        x,
        y,
        width: size,
        height: size,
        sdf,
        nx,
        ny,
        nz,
        luma,
        edgeGx: gx,
        edgeGy: gy,
        edgeMag: Math.min(1, rimMask * 0.95 + (partId === 4 ? 0.5 : 0)),
        partId,
        constructionMask: f.constructionMask,
        sparkMask: f.sparkMask,
        rimMask,
      };
      const c = evalStyleCartridgePixel(cart, s);
      rgba.set(c, (y * size + x) * 4);
    }
  }
  return rgba;
}

function receiptedPng(rgba: Uint8Array, w: number, h: number, bundleId: string, seed: number, cartridges: string[], kernels: string[]) {
  const png = encodePng(w, h, rgba);
  const sha256 = sha256Hex(png);
  const path = `${bundleId}.png`;
  const receipt = createProvenanceReceipt({
    bundleId,
    seed,
    styleCartridges: cartridges,
    kernels,
    assets: [{ path, bytes: png.byteLength, sha256, dimensions: [w, h], format: 'png' }],
  });
  const errors = verifyProvenanceReceipt(receipt, { [path]: png });
  return { png_base64: Buffer.from(png).toString('base64'), sha256, width: w, height: h, receipt, verified: errors.length === 0, errors };
}

// ------------------------------------------------------------------ co-director

const MOTIONS = {
  slash: {
    cartridge: 'carved_linocut',
    subject: 'kitsune',
    rig: { actor: 'HERO_HAND_ACTOR + katana prop', take: 'single overhead-to-low diagonal slash', joints: 21 },
    shot: { camera: 'low 3/4 dutch, 35mm', durationSec: 1.6, bpm: 196, hold: '3-frame impact smear on the snare' },
    coaching: [
      'Prop your phone at chest height, landscape, 1.5 m away; light from one side.',
      'Hold an imaginary grip with both hands above your right shoulder; breathe in.',
      'Slash diagonally to your left hip in ~0.3 s and freeze for a full beat.',
      'Do 3 takes; the 1-Euro filter keeps the fastest clean arc, not the average.',
    ],
  },
  pinch: {
    cartridge: 'risograph_2ink',
    subject: 'emblem',
    rig: { actor: 'HERO_HAND_ACTOR', take: 'index-to-thumb pinch, release, pinch', joints: 21 },
    shot: { camera: 'macro insert, 85mm, locked off', durationSec: 2.4, bpm: 120, hold: 'spark on pinch close' },
    coaching: [
      'Lying in bed is fine: hold your hand 30 cm from the front camera, palm facing it.',
      'Start open, then slowly bring index tip to thumb tip over 1 s.',
      'Hold the pinch for half a second; that frame drives the spell spark.',
      'Release fast and repeat twice so the take has a clean close/open rhythm.',
    ],
  },
  prism: {
    cartridge: 'sobel_ascii',
    subject: 'emblem',
    rig: { actor: 'SAKUGRA_ACTOR', take: 'head-bob on the kick, shoulder shrug on the snare', joints: 33 },
    shot: { camera: 'whip-pan between CRT_DESK and DOORWAY_PORTAL, 24mm', durationSec: 6.4, bpm: 196, hold: 'cut on every transient' },
    coaching: [
      'Play any 190+ BPM track quietly; nod on every kick, nothing else moves.',
      'On each snare, shrug both shoulders sharply then drop.',
      'Keep elbows in so the Sobel edges stay readable as glyphs.',
      'One 8-bar take is enough; cuts are snapped to real transients.',
    ],
  },
} as const;

/** Atelier plan = the shared Co-Director (`planCreativeIdea` + mocap coach + engine methods) plus the phone take presets. */
export function planIdea(idea: string) {
  const t = idea.toLowerCase();
  const kind = /pinch|spell|hand|riso/.test(t) ? 'pinch' : /ascii|sobel|breakcore|prism|glitch/.test(t) ? 'prism' : /slash|katana|sword|wood|lino/.test(t) ? 'slash' : null;
  const m = MOTIONS[kind ?? 'pinch'];
  const creative = planCreativeIdea(idea);
  // an explicit style cue wins; a bare motion keeps its preset cartridge; otherwise the house fallback
  const cart = creative.matched || !kind ? creative.cartridge : STYLE_CARTRIDGE_BY_ID[m.cartridge];
  const mocapCoach = buildHumanMocapCoachingPlan({ idea, cartridgeId: cart.id });
  return {
    idea,
    motion: kind ?? 'freeform',
    cartridge: cart,
    subject: m.subject,
    subject_label: ATELIER_SUBJECTS[m.subject],
    rig: { ...m.rig, filter: 'OneEuro(minCutoff 1.4, beta 0.04)', fps: 60 },
    shot: m.shot,
    coaching: m.coaching.map((cue, i) => ({ step: i + 1, cue })),
    alternatives: creative.alternatives,
    camera: creative.camera,
    props: creative.props,
    summary: creative.summary,
    styleChoreography: mocapCoach.styleChoreography,
    recommendedMethods: creative.recommendedMethods,
    mocapCoach,
  };
}

// ------------------------------------------------------------------ mocap simulation

export const SIMULATED_TAKES = ['pinch', 'whip_slash', 'starburst', 'head_parallax'] as const;
export type SimulatedTake = (typeof SIMULATED_TAKES)[number];

const ease = (k: number): number => {
  const c = Math.min(1, Math.max(0, k));
  return c * c * (3 - 2 * c);
};

/** Clean tracked point (0..1, y down) at frame `i` of each take, plus the key point the take must reach. */
const TAKES: Readonly<Record<SimulatedTake, { path: (i: number) => [number, number]; key: [number, number] }>> = {
  // index-to-thumb pinch closing over 40 frames
  pinch: { path: (i) => [0.78 - 0.4 * ease(i / 40), 0.25 + 0.3 * ease(i / 40)], key: [0.38, 0.55] },
  // dead still 24 frames, then an 11-frame (< 200 ms) 45-degree whip across 60% of the frame, then statue freeze
  whip_slash: { path: (i) => [0.2 + 0.6 * ease((i - 24) / 11), 0.2 + 0.6 * ease((i - 24) / 11)], key: [0.8, 0.8] },
  // fingertip arcs up from the waist and converges at the sternum where the 4-point flare fires
  starburst: { path: (i) => [0.5 - 0.3 * cos(ease(i / 44) * Math.PI * 0.5), 0.85 - 0.45 * sin(ease(i / 44) * Math.PI * 0.5)], key: [0.5, 0.4] },
  // nose bridge sways +-15% of the frame laterally for the off-axis window peek
  head_parallax: { path: (i) => [0.5 + 0.15 * sin((2 * Math.PI * i) / 64), 0.42 + 0.02 * sin((4 * Math.PI * i) / 64)], key: [0.65, 0.42] },
};

/** A deterministic 64-frame 60 fps take with sensor jitter, cleaned by the live 1-Euro filter, painted as a luma plate. */
export function simulateTake(kind: SimulatedTake, size = 96): { photo: Photo; telemetry: Record<string, number> } {
  const take = TAKES[kind];
  const rng = new Xoshiro128(0x5a6b + SIMULATED_TAKES.indexOf(kind));
  const fx = new OneEuro();
  const fy = new OneEuro();
  const raw: [number, number][] = [];
  const filt: [number, number][] = [];
  const N = 64;
  let keyAt = -1;
  let peakSpeed = 0;
  for (let i = 0; i < N; i++) {
    const t = i / 60;
    const [px, py] = take.path(i);
    const x = px + (rng.nextFloat() - 0.5) * 0.04;
    const y = py + (rng.nextFloat() - 0.5) * 0.04;
    raw.push([x, y]);
    const f: [number, number] = [fx.filter(x, t), fy.filter(y, t)];
    if (i > 0) peakSpeed = Math.max(peakSpeed, Math.hypot(f[0] - filt[i - 1][0], f[1] - filt[i - 1][1]) * 60);
    filt.push(f);
    if (keyAt < 0 && Math.hypot(f[0] - take.key[0], f[1] - take.key[1]) < 0.05) keyAt = i;
  }
  const jitter = (p: [number, number][]): number => {
    let s = 0;
    for (let i = 1; i < p.length - 1; i++) s += Math.hypot(p[i + 1][0] - 2 * p[i][0] + p[i - 1][0], p[i + 1][1] - 2 * p[i][1] + p[i - 1][1]);
    return s / (p.length - 2);
  };
  const luma = new Uint8Array(size * size).fill(20);
  const dot = (cx: number, cy: number, r: number, v: number): void => {
    for (let y = Math.max(0, Math.floor((cy - r) * size)); y < Math.min(size, Math.ceil((cy + r) * size)); y++)
      for (let x = Math.max(0, Math.floor((cx - r) * size)); x < Math.min(size, Math.ceil((cx + r) * size)); x++) {
        const d = Math.hypot((x + 0.5) / size - cx, (y + 0.5) / size - cy) / r;
        if (d < 1) luma[y * size + x] = Math.max(luma[y * size + x], Math.round(v * (1 - d * d)));
      }
  };
  raw.forEach(([x, y]) => dot(x, y, 0.025, 90));
  filt.forEach(([x, y]) => dot(x, y, 0.04, 255));
  const [kx, ky] = take.key;
  if (kind === 'starburst') {
    // anisotropic 4-point astroid flare (A05 silver_starburst) at the fingertip meeting point
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const dx = Math.abs(x + 0.5 - kx * size) * (96 / size);
        const dy = Math.abs(y + 0.5 - ky * size) * (96 / size);
        const v = Math.round(255 * Math.max(exp(-dx * 0.18 - dy * 1.6), exp(-dy * 0.18 - dx * 1.6)));
        luma[y * size + x] = Math.max(luma[y * size + x], v);
      }
  } else if (kind === 'head_parallax') {
    const [hx, hy] = filt[N - 1];
    dot(hx, hy, 0.17, 255); // head
    dot(0.5, 1.02, 0.4, 230); // shoulders
  } else {
    dot(kx, ky, 0.09, 255); // pinch: thumb tip; whip: the locked fist
  }
  return {
    photo: { w: size, h: size, luma },
    telemetry: {
      frames: N,
      fps: 60,
      raw_jitter: jitter(raw),
      filtered_jitter: jitter(filt),
      peak_speed: peakSpeed,
      key_frame: keyAt,
      ...(kind === 'pinch' ? { pinch_closed_frame: keyAt } : {}),
    },
  };
}

// ------------------------------------------------------------------ stage preview

let stageCache: StageBundle | null = null;

export function renderShotPreview(frame: number) {
  stageCache ??= createStarterStageBundle();
  const { doc, audio } = stageCache;
  const last = Math.max(0, Math.floor(doc.duration * 60) - 1);
  const f = Math.min(last, Math.max(0, Math.floor(frame)));
  const width = 320;
  const height = 180;
  const t0 = performance.now();
  const rgba = new StageFrameRenderer({ width, height, fps: 60 }).renderFrame(doc, audio, f);
  const ms = performance.now() - t0;
  const cut = doc.cameraCuts.find((c) => f / 60 >= c.start && f / 60 < c.end) ?? doc.cameraCuts[0];
  return {
    ...receiptedPng(rgba, width, height, `atelier-shot-f${f}`, 196, [], ['StageFrameRenderer']),
    telemetry: { frame: f, last_frame: last, t_sec: f / 60, camera: cut?.cameraId ?? null, bpm: doc.bpm, render_ms: Math.round(ms * 100) / 100, budget_ms: 16.67, within_60fps: ms <= 16.67 },
  };
}

/** A real 60 fps H.264 loop of the starter stage (320x180) via a temp file that never outlives the call. */
export async function renderShotMp4(frames: number) {
  if (!resolveFfmpegPath()) throw new HttpError(503, 'ffmpeg not available on this server');
  stageCache ??= createStarterStageBundle();
  const { doc, audio, wavBytes } = stageCache;
  const outPath = join(tmpdir(), `sakugra-atelier-${process.pid}-${randomBytes(6).toString('hex')}.mp4`);
  try {
    const t0 = performance.now();
    const r = await renderStageMp4ToFile({ doc, audio, wavBytes, outPath, width: 320, height: 180, fps: 60, maxFrames: frames });
    const ms = performance.now() - t0;
    const mp4 = new Uint8Array(readFileSync(outPath));
    const path = `atelier-shot-${r.frames}f.mp4`;
    const receipt = createProvenanceReceipt({
      bundleId: `atelier-shot-mp4-${r.frames}f`,
      seed: 196,
      styleCartridges: [],
      kernels: ['StageFrameRenderer', 'renderStageMp4ToFile'],
      assets: [{ path, bytes: mp4.byteLength, sha256: r.sha256, dimensions: [r.width, r.height], format: 'mp4' }],
    });
    const errors = verifyProvenanceReceipt(receipt, { [path]: mp4 });
    return {
      mp4_base64: Buffer.from(mp4).toString('base64'),
      sha256: r.sha256,
      bytes: r.bytes,
      frames: r.frames,
      fps: r.fps,
      width: r.width,
      height: r.height,
      receipt,
      verified: errors.length === 0,
      errors,
      telemetry: { frames: r.frames, fps: r.fps, duration_sec: r.frames / r.fps, bytes: r.bytes, render_ms: Math.round(ms) },
    };
  } finally {
    rmSync(outPath, { force: true });
  }
}

// ------------------------------------------------------------------ HTTP

const send = (res: ServerResponse, status: number, body: unknown): true => {
  const buf = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, { ...BASE_HEADERS, 'content-type': 'application/json; charset=utf-8', 'content-length': buf.length });
  res.end(buf);
  return true;
};

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function hostOk(req: IncomingMessage, ctx: AtelierContext): boolean {
  const host = (req.headers.host ?? '').toLowerCase();
  if (ctx.allowedHosts?.has(host)) return true;
  try {
    return LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

function guardProblem(req: IncomingMessage, ctx: AtelierContext): string | null {
  const origin = req.headers.origin;
  if (origin !== undefined && origin.toLowerCase() !== `http://${(req.headers.host ?? '').toLowerCase()}`) return 'cross-origin request refused';
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return 'cross-site request refused';
  const got = req.headers['x-sakugra-token'] ?? req.headers['x-sakugra-token'];
  if (typeof got !== 'string' || got.length === 0) return 'missing X-Sakugra-Token header';
  const a = Buffer.from(got, 'utf8');
  const b = Buffer.from(ctx.token, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return 'wrong session token';
  return null;
}

async function readJson(req: IncomingMessage, limit = MAX_BODY): Promise<Record<string, unknown>> {
  if (Number(req.headers['content-length'] ?? 0) > limit) { req.resume(); throw new HttpError(413, 'body too large'); }
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    n += c.length;
    if (n > limit) throw new HttpError(413, 'body too large');
    chunks.push(c);
  }
  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HttpError(400, 'body must be a JSON object');
}

function cartridgeOf(body: Record<string, unknown>): StyleCartridgeSpec {
  const c = STYLE_CARTRIDGE_BY_ID[String(body.cartridgeId ?? '')];
  if (!c) throw new HttpError(400, 'unknown cartridgeId');
  return c;
}

function subjectOf(body: Record<string, unknown>): AtelierSubject {
  const s = String(body.subject ?? 'kitsune');
  if (!Object.hasOwn(ATELIER_SUBJECTS, s)) throw new HttpError(400, 'unknown subject');
  return s as AtelierSubject;
}

const kernelsFor = (subject: AtelierSubject, cart: StyleCartridgeSpec): string[] => [
  subject === 'kitsune' ? 'evalKitsuneFudeField' : subject === 'emblem' ? 'evalSakugraEmblemField' : 'portraitOf',
  'evalStyleCartridgePixel',
  cart.kernel,
];

async function api(path: string, body: Record<string, unknown>): Promise<unknown> {
  switch (path) {
    case 'plan': {
      const idea = String(body.idea ?? '').trim();
      if (!idea || idea.length > 500) throw new HttpError(400, 'idea must be 1-500 characters');
      return planIdea(idea);
    }
    case 'render': {
      const cart = cartridgeOf(body);
      const subject = subjectOf(body);
      const rgba = renderAtelierRgba(cart, subject);
      return { cartridge: cart.id, subject, ...receiptedPng(rgba, RENDER_PX, RENDER_PX, `atelier-${cart.id}-${subject}`, cart.index, [cart.id], kernelsFor(subject, cart)) };
    }
    case 'mocap-stylize': {
      const cart = cartridgeOf(body);
      const subject = subjectOf(body);
      let light = DEFAULT_LIGHT_AZIMUTH_DEG;
      if (body.lightAzimuthDeg !== undefined) {
        light = Number(body.lightAzimuthDeg);
        if (!Number.isFinite(light) || Math.abs(light) > 360) throw new HttpError(400, 'lightAzimuthDeg must be a number in -360..360');
        light = ((light % 360) + 360) % 360;
      }
      const sim = body.simulate === undefined ? null : String(body.simulate);
      if (sim !== null && !(SIMULATED_TAKES as readonly string[]).includes(sim)) throw new HttpError(400, `simulate must be one of ${SIMULATED_TAKES.join(', ')}`);
      let photo: Photo;
      let telemetry: Record<string, number>;
      if (sim) {
        ({ photo, telemetry } = simulateTake(sim as SimulatedTake));
      } else {
        const w = Number(body.w);
        const h = Number(body.h);
        if (!Number.isInteger(w) || !Number.isInteger(h) || w < 8 || h < 8 || w > 256 || h > 256) throw new HttpError(400, 'w and h must be integers 8..256');
        const luma = new Uint8Array(Buffer.from(String(body.luma ?? ''), 'base64'));
        if (luma.length !== w * h) throw new HttpError(400, `luma must be w*h = ${w * h} bytes`);
        photo = { w, h, luma };
        telemetry = { frames: 1, w, h, mean_luma: luma.reduce((a, v) => a + v, 0) / luma.length / 255 };
      }
      const rgba = renderAtelierRgba(cart, subject, RENDER_PX, photo, light);
      const coverage = photoDepthSurface(photo, light).coverage;
      const tag = `${sim ?? sha256Hex(photo.luma).slice(0, 12)}-az${light}`;
      return {
        cartridge: cart.id,
        subject,
        take: sim ?? 'photo',
        telemetry: { ...telemetry, light_azimuth_deg: light, silhouette_coverage: coverage },
        ...receiptedPng(rgba, RENDER_PX, RENDER_PX, `atelier-mocap-${cart.id}-${subject}-${tag}`, cart.index, [cart.id], [
          ...kernelsFor(subject, cart),
          sim ? 'OneEuro' : 'photoLuma',
          'silhouetteDistanceDome',
        ]),
      };
    }
    case 'shot-preview':
      return renderShotPreview(Number(body.frame ?? 96) || 0);
    case 'shot-mp4': {
      const frames = body.frames === undefined ? 120 : Number(body.frames);
      if (!Number.isInteger(frames) || frames < 2 || frames > 384) throw new HttpError(400, 'frames must be an integer 2..384');
      return renderShotMp4(frames);
    }
    default:
      throw new HttpError(404, 'no such atelier endpoint');
  }
}

const fallbackFilmStores = new WeakMap<AtelierContext, ReturnType<typeof createAtelierFilmDocStore>>();

function filmStore(ctx: AtelierContext) {
  if (ctx.filmDocs) return ctx.filmDocs;
  let store = fallbackFilmStores.get(ctx);
  if (!store) {
    store = createAtelierFilmDocStore();
    fallbackFilmStores.set(ctx, store);
  }
  return store;
}

/** Handles the Atelier page and its APIs; returns false so the host can serve other routes. */
export async function handleAtelierRoute(req: IncomingMessage, res: ServerResponse, ctx: AtelierContext): Promise<boolean> {
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  const isPage = path === '/atelier' || path === '/atelier/';
  const apiPath = path.startsWith('/api/atelier/') ? path.slice('/api/atelier/'.length) : null;
  const filmPath = path === FILM_DOC_API || path === FILM_DOC_API + '/preview';
  const isWorkbenchAsset = path.startsWith(ATELIER_WORKBENCH_PREFIX);
  if (!isPage && apiPath === null && !filmPath && !isWorkbenchAsset) return false;
  // DNS rebinding: a foreign hostname must never be served the page (it embeds the token)
  if (!hostOk(req, ctx)) return send(res, 403, { error: 'host not allowed' });

  if (isWorkbenchAsset) {
    const status = sendAtelierWorkbenchAsset(req, res, path, ctx.appRoot);
    return status === 200 || send(res, status, { error: status === 404 ? 'workbench asset not found' : 'GET only' });
  }

  if (isPage) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'GET only' });
    const nonce = randomBytes(16).toString('base64');
    res.writeHead(200, {
      ...BASE_HEADERS,
      'content-type': 'text/html; charset=utf-8',
      'cross-origin-opener-policy': 'same-origin',
      'x-frame-options': 'DENY',
      'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}' 'self'; style-src 'nonce-${nonce}'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    });
    res.end(req.method === 'HEAD' ? undefined : renderAtelierPage({ token: ctx.token, nonce }));
    return true;
  }

  // no CORS preflight is ever answered, so cross-origin custom-header requests die in the browser
  const readFilm = path === FILM_DOC_API && req.method === 'GET';
  if (req.method !== 'POST' && !readFilm) return send(res, filmPath ? 405 : 403, { error: 'Method not allowed' });
  const gp = guardProblem(req, ctx);
  if (gp) return send(res, 403, { error: gp });
  if (readFilm) return send(res, 200, filmStore(ctx).read());
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 415, { error: 'Content-Type must be application/json' });
  try {
    if (filmPath) {
      const body = await readJson(req, FILM_DOC_MAX_BODY);
      const store = filmStore(ctx);
      try {
        const result = path === FILM_DOC_API
          ? store.write(filmDocBody(body), Object.hasOwn(body, 'filmDoc') ? body.media as Parameters<typeof store.write>[1] : undefined)
          : previewFilmDoc(body, store.read());
        return send(res, 200, result);
      } catch (error) {
        return send(res, 400, { error: error instanceof Error ? error.message : String(error) });
      }
    }
    return send(res, 200, await api(apiPath!, await readJson(req)));
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message });
    return send(res, 500, { error: e instanceof Error ? e.message : String(e) });
  }
}
