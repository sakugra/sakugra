/**
 * GLASS SAINT (`out/glass_saint/`): a 15 s, 9:16, 60 fps declarative FilmDoc. Zero bespoke renderers and zero new
 * geometry: the statue, plinth, keystone arch and crystal obelisk shards are vaulted kits reached through
 * `filmVaultSources` (one shared orbit camera), the fracture is vaulted `p1.voronoiGlassFracture` decoded into a
 * full-resolution stage `video_plate`, and the rose-window backlight is an analytic, hard-edged tracery plate.
 * Clock: 0-4.27 s low-angle push-in, 8-frame wing flash cut into the 4.4 s drop (2-frame white flash), then
 * seven shots cut on 2- and 4-beat boundaries of 138 BPM with kick-synced punch-ins, settling on the hero.
 */
import { p1 } from '@sakugra/asset-vault';
import {
  FILM_SCHEMA_VERSION, FilmDoc, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS, assertValid, canonicalJson, clamp01, detHash01, sha256Hex, smoothstep, utf8,
  type FilmShot, type KeyframeCurve, type PerspectiveCameraSpec, type StageLayerSpec,
} from '@sakugra/contracts';
import { evalPerspectiveCamera, type DecodedPlateSource } from '@sakugra/pixel-renderer';
import { styleCartridgeIdForCode } from './filmTimeline.ts';
import { GLASS_SAINT_BPM, GLASS_SAINT_DROP_FRAME, GLASS_SAINT_FRAMES } from './glassSaintScore.ts';

export const GLASS_SAINT_SIZE = { width: 1080, height: 1920 } as const;
/** Audio-source ids for the film's `audioEnvelopes` (music-bus RMS and kick transients). */
export const GS_AUDIO = { music: 'music', kick: 'kick' } as const;
export const GS_BACKGROUND = '07090F';

const HERO = 'angelcore_silver_foil';
const ACCENT = 'hyperbloom_fluted_halation';
const FOV = 38;
const LAST = GLASS_SAINT_FRAMES - 1;
/** Frame of beat `k` after the drop (138 BPM, 26.087 frames per beat). */
export const gsBeatFrame = (k: number) => GLASS_SAINT_DROP_FRAME + Math.round(k * 60 * VIDEO_FPS / GLASS_SAINT_BPM);
const WING_FROM = GLASS_SAINT_DROP_FRAME - 8; // 8-frame wing flash cut
const LIFT_FROM = 540; // 9.0 s chorus lift
/** Kick onsets: four-on-the-floor for the 5 drop bars, then two tail kicks. */
const KICK_BEATS = Array.from({ length: 22 }, (_, k) => k);

type V3 = readonly [number, number, number];
interface Pose { yaw: number; pitch: number; dist: number; target: V3; fov?: number }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const ease = (t: number) => t * t * (3 - 2 * t);
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** Position of an orbit camera: `yaw` about +y (0 = on +z), `pitch` < 0 looks up, `dist` metres from `target`. */
function place({ yaw, pitch, dist, target }: Pose): { position: V3; target: V3 } {
  const cp = Math.cos(pitch);
  return {
    position: [target[0] + dist * Math.sin(yaw) * cp, target[1] + dist * Math.sin(pitch), target[2] + dist * Math.cos(yaw) * cp],
    target,
  };
}

/** Kick-synced dolly punch: capped at 3.2% closer on each kick onset, released over ~4 frames. */
export function kickPunch(frame: number): number {
  let punch = 0;
  for (const k of KICK_BEATS) {
    const since = frame - gsBeatFrame(k);
    if (since >= 0 && since < 24) punch = Math.max(punch, Math.exp(-since / 4));
  }
  return Math.max(0.968, 1 - 0.032 * punch);
}

/** Sample `pose(t)` every `step` frames over [from, to] into keyframe tracks (position + target + fov). */
function orbitCamera(from: number, to: number, pose: (t: number) => Pose, step = 12, punch = false): PerspectiveCameraSpec {
  const frames = [...new Set([...Array.from({ length: Math.ceil((to - from) / step) + 1 }, (_, i) => Math.min(to, from + i * step)), to])];
  const placed = frames.map((frame) => {
    const p = pose(to === from ? 0 : (frame - from) / (to - from));
    return { frame, fov: p.fov ?? FOV, ...place(punch ? { ...p, dist: p.dist * kickPunch(frame) } : p) };
  });
  const track = (pick: (p: (typeof placed)[number]) => number): KeyframeCurve[] => placed.map((p) => ({ frame: p.frame, value: pick(p) }));
  const first = placed[0];
  return {
    position: [...first.position], target: [...first.target], fovDeg: first.fov, near: 0.05, far: 60,
    tracks: {
      'position.x': track((p) => p.position[0]), 'position.y': track((p) => p.position[1]), 'position.z': track((p) => p.position[2]),
      'target.x': track((p) => p.target[0]), 'target.y': track((p) => p.target[1]), 'target.z': track((p) => p.target[2]),
      fovDeg: track((p) => p.fov),
    },
  };
}

const still = (pose: Pose): PerspectiveCameraSpec => {
  const { position, target } = place(pose);
  return { position: [...position], target: [...target], fovDeg: pose.fov ?? FOV, near: 0.05, far: 60 };
};

// Statue-world poses. Target is an offset from the statue's shoulder-height orbit centre (see filmVaultSources).
const REF_DIST = 6;

/** Linear pose interpolation with an easing curve; every post-drop shot is a bold single move. */
const move = (a: Pose, b: Pose, curve: (t: number) => number = ease) => (t: number): Pose => {
  const e = curve(t);
  return { yaw: lerp(a.yaw, b.yaw, e), pitch: lerp(a.pitch, b.pitch, e), dist: lerp(a.dist, b.dist, e), target: lerp3(a.target, b.target, e), fov: lerp(a.fov ?? FOV, b.fov ?? FOV, e) };
};

export const GS_POSES = {
  /** 0-4.27 s: monumental low-angle push-in, drifting from 3/4 view toward heroic face-on. */
  intro: move(
    { yaw: 0.56, pitch: -0.34, dist: 6.75, target: [0.05, -0.24, 0] },
    { yaw: 0.12, pitch: -0.15, dist: 6.05, target: [0.02, 0.02, 0] },
  ),
  /** 8-frame flash cut: side-profile view of the swept wing curve and feathers without clipping. */
  wing: { yaw: 1.15, pitch: -0.06, dist: 5.85, target: [0.08, 0.08, -0.08], fov: 36 } as Pose,
  /** Drop, 4 beats: wide shatter, the camera recoils as the shards burst out of the statue. */
  shatter: move({ yaw: 0.10, pitch: -0.22, dist: 6.45, target: [-0.04, -0.04, 0], fov: 38 }, { yaw: 0.32, pitch: -0.16, dist: 7.05, target: [0, 0, 0], fov: 41 }, easeOut),
  /** 2 beats: punch-in on the upper body, raised sword and spread wings against the rose. */
  face: move({ yaw: 0.26, pitch: -0.14, dist: 6.50, target: [0.02, -0.02, 0.02], fov: 38 }, { yaw: 0.16, pitch: -0.10, dist: 6.35, target: [0.02, 0.02, 0.02], fov: 38 }),
  /** 4 beats: sweeping orbit round the left wing. */
  orbitLeft: move({ yaw: -0.18, pitch: -0.20, dist: 6.45, target: [0, -0.04, 0], fov: 40 }, { yaw: -0.92, pitch: -0.08, dist: 6.05, target: [0, 0.04, 0], fov: 38 }),
  /** 2 beats (chorus lift at 9.0 s): low angle rising up the statue. */
  lift: move({ yaw: -0.46, pitch: -0.46, dist: 6.25, target: [0, -0.12, 0], fov: 41 }, { yaw: -0.28, pitch: -0.24, dist: 6.05, target: [0, 0.04, 0], fov: 39 }),
  /** 4 beats: push into the garnet heart and gilt sword hilt (the keyframe 600 hero still). */
  sword: move({ yaw: 0.16, pitch: -0.22, dist: 6.45, target: [-0.02, -0.04, 0.04], fov: 38 }, { yaw: -0.16, pitch: -0.10, dist: 6.10, target: [-0.02, 0.04, 0.04], fov: 37 }),
  /** 4 beats: wide right-side orbit with the arch swinging behind. */
  orbitRight: move({ yaw: 1.02, pitch: -0.28, dist: 6.65, target: [0, -0.06, 0], fov: 41 }, { yaw: 0.30, pitch: -0.12, dist: 6.25, target: [0, 0, 0], fov: 38 }),
  /** Tail: hero settle hold and beat resolve. */
  tail: move({ yaw: 0.16, pitch: -0.15, dist: 6.25, target: [0.02, 0.02, 0], fov: 38 }, { yaw: 0.08, pitch: -0.12, dist: 6.45, target: [0.02, 0.02, 0], fov: 38 }, (t) => smoothstep(0, 0.6, t)),
};

function shot(id: string, fromFrame: number, toFrame: number, perspectiveCamera: PerspectiveCameraSpec): FilmShot {
  const { position, target, fovDeg } = perspectiveCamera;
  return {
    id, fromFrame, toFrame, cartridgeId: styleCartridgeIdForCode(HERO)!, transition: 'HARD_CUT',
    camera: { id: 'glass_saint_camera', name: 'Glass Saint stage camera', position, target, fov: fovDeg, handheldShake: 0, rollDeg: 0 },
    perspectiveCamera,
  };
}

/** Shot list: intro, wing flash cut, then 7 shots on 2-/4-beat boundaries after the drop. */
export const GS_SHOTS: readonly (readonly [id: string, from: number, pose: ((t: number) => Pose) | Pose])[] = [
  ['intro', 0, GS_POSES.intro],
  ['wing-flash', WING_FROM, GS_POSES.wing],
  ['shatter-wide', gsBeatFrame(0), GS_POSES.shatter],
  ['face-punch', gsBeatFrame(4), GS_POSES.face],
  ['orbit-left', gsBeatFrame(6), GS_POSES.orbitLeft],
  ['lift-rise', gsBeatFrame(10), GS_POSES.lift],
  ['sword-push', gsBeatFrame(12), GS_POSES.sword],
  ['orbit-right', gsBeatFrame(16), GS_POSES.orbitRight],
  ['hero-settle', gsBeatFrame(20), GS_POSES.tail],
];

// ---- Deterministic zero-AI stage plates: full-res vaulted Voronoi fracture + rose-window tracery backlight ----

const FRACTURE = { width: GLASS_SAINT_SIZE.width, height: GLASS_SAINT_SIZE.height, frames: 32, flashFrames: 2 } as const;
const PLATE_WORLD = 1.3;
/** The rose window sits in the far wall, 3 m behind the statue (just in front of the keystone arch masonry). */
const BACKLIGHT_DEPTH = 3;
const BACKLIGHT_WORLD = 1.5;
type VideoPlate = Extract<DecodedPlateSource, { kind: 'video_plate' }>;
type PhotoPlate = Extract<DecodedPlateSource, { kind: 'photo_plate' }>;
let fractureSource: VideoPlate | undefined;
let backlightSource: PhotoPlate | undefined;

const FULL_WORLD_H = 2 * REF_DIST * Math.tan(FOV * Math.PI / 360);
const FULL_WORLD_W = FULL_WORLD_H * (GLASS_SAINT_SIZE.width / GLASS_SAINT_SIZE.height);

/**
 * 4.4 s drop: 2 frames of pure white flash, then crisp full-resolution silver / ice / gilt crack lines racing out
 * from the statue's chest. Frames are built lazily (each bake worker only pays for the ones it renders).
 */
export function glassSaintFractureSource(): VideoPlate {
  if (fractureSource) return fractureSource;
  const { width, height, frames: count, flashFrames } = FRACTURE;
  const spec = { origin: { x: width * 0.5, y: height * 0.56 }, cellPx: 64, reachPx: 1150, crackPx: 2.6, seed: 138 };
  const fracture = p1.voronoiGlassFracture(spec);
  const tints: readonly V3[] = [[240, 246, 255], [176, 206, 255], [255, 226, 170], [214, 226, 242]];
  const cache = new Map<number, Uint8Array>();
  const build = (k: number): Uint8Array => {
    const rgba = new Uint8Array(width * height * 4);
    if (k < flashFrames) return rgba.fill(255);
    const t = (k - flashFrames) / (count - flashFrames - 1);
    const rel = Math.min(1, 0.08 + (k - flashFrames) / 10) ** 0.6; // cracks race out fast, then hang
    const fade = 1 - smoothstep(0.45, 1, t);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const crack = fracture.crack(x, y, rel);
        const released = crack > 0 ? 0 : fracture.mask(x, y, rel);
        if (crack <= 0 && released <= 0) continue;
        const tint = tints[Math.abs(fracture.shard(x, y)) % tints.length];
        const w = Math.min(1, crack * 0.9);
        const o = (y * width + x) * 4;
        rgba[o] = Math.round(lerp(tint[0], 255, w));
        rgba[o + 1] = Math.round(lerp(tint[1], 255, w));
        rgba[o + 2] = Math.round(lerp(tint[2], 255, w));
        rgba[o + 3] = Math.round(255 * Math.min(1, crack + released * 0.05 * (1 - t)) * fade);
      }
    }
    return rgba;
  };
  const inputSha256 = sha256Hex(utf8(canonicalJson({ generator: 'gs-fracture-v5', width, height, fps: VIDEO_FPS, count, flashFrames, spec, tints })));
  return fractureSource = {
    kind: 'video_plate', ai_generated_pixels: 0, inputSha256, width, height,
    worldWidth: PLATE_WORLD * FULL_WORLD_W, worldHeight: PLATE_WORLD * FULL_WORLD_H,
    filter: 'bilinear',
    frameAt: (index) => {
      if (index < 0 || index >= count) return undefined;
      let rgba = cache.get(index);
      if (!rgba) {
        if (cache.size >= 3) cache.delete(cache.keys().next().value!);
        cache.set(index, rgba = build(index));
      }
      return rgba.slice();
    },
  };
}

/**
 * Full-resolution, hard-edged rose window set into the far wall: 16 outer lancets with cusped oculi, 8 inner petals,
 * a gilt boss and a leaded mosaic of individually toned panes (jewel variation for the glass statue to refract),
 * plus crisp light shafts and a bright central light column falling behind the statue. Stone tracery is fully
 * transparent so the obsidian ground stays #07090F; panes run ice-white / pale cobalt / deep cobalt with gilt accents.
 */
function buildRoseWindowPlate(): PhotoPlate {
  const { width, height } = GLASS_SAINT_SIZE;
  const rgba = new Uint8Array(width * height * 4);
  const cx = width * 0.5, cy = height * 0.33, R = width * 0.36;
  const aa = (d: number) => clamp01(0.5 + d); // signed distance (px, > 0 inside) -> 1 px anti-aliased coverage
  const ICE: V3 = [236, 246, 255], PALE: V3 = [104, 166, 255], DEEP: V3 = [26, 62, 220], GILT: V3 = [255, 216, 150];
  const LEAD = 30; // leaded sub-pane pitch (px)
  const shafts: readonly (readonly [angle: number, half: number, gain: number])[] = [
    [1.18, 0.016, 0.20], [1.36, 0.024, 0.30], [1.57, 0.050, 0.62], [1.76, 0.020, 0.30], [1.94, 0.014, 0.18],
  ];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx, dy = y - cy;
      const r = Math.hypot(dx, dy);
      const th = Math.atan2(dy, dx);
      let pane = 0;
      let col: V3 = ICE;
      if (r < R) {
        const rn = r / R;
        if (rn < 0.14) {
          // Gilt central boss with an eight-point lead star and an inner lead ring.
          const local = ((th % (Math.PI / 4)) + Math.PI / 4) % (Math.PI / 4) - Math.PI / 8;
          pane = aa(0.14 * R - r) * aa(Math.abs(r - 0.075 * R) - 1.5) * (r < 0.03 * R ? 1 : aa(Math.abs(local) * r - 1.5));
          col = GILT;
        }
        else if (rn > 0.18 && rn < 0.49) {
          const sector = (2 * Math.PI) / 8; // 8 inner petals between 10 px mullions
          const local = ((th % sector) + sector) % sector - sector / 2;
          pane = aa(Math.min(r - 0.18 * R, 0.49 * R - r, (sector / 2 - Math.abs(local)) * r - 5));
          col = Math.floor(((th + Math.PI) / sector) % 8) % 2 ? DEEP : PALE;
        } else if (rn > 0.54 && rn < 0.94) {
          const sector = (2 * Math.PI) / 16; // 16 outer lancets, each holding a cusped gilt oculus
          const local = ((th % sector) + sector) % sector - sector / 2;
          const ocX = Math.cos(th - local) * 0.80 * R, ocY = Math.sin(th - local) * 0.80 * R;
          const oc = Math.hypot(dx - ocX, dy - ocY), ocR = 0.07 * R;
          pane = aa(Math.min(r - 0.54 * R, 0.94 * R - r, (sector / 2 - Math.abs(local)) * r - 6, Math.abs(oc - ocR) - 3.5));
          const idx = Math.floor(((th + Math.PI) / sector) % 16);
          col = oc < ocR ? ICE : idx % 4 === 2 ? PALE : DEEP;
        }
        if (pane > 0 && col !== GILT && col !== ICE) {
          // Leaded diagonal mosaic: 2 px cames, every cell its own deterministic glass density (jewel variation).
          const u = (x + y) / LEAD, v = (x - y) / LEAD;
          pane *= aa(Math.min(Math.abs(u - Math.round(u)), Math.abs(v - Math.round(v))) * LEAD - 1.1);
          pane *= (0.62 + 0.38 * detHash01(Math.floor(u), Math.floor(v), 138)) * 0.88 * (0.7 + 0.3 * (1 - rn));
        }
      }
      // Hard-edged light shafts falling from the window behind the statue, fading with distance.
      let shaft = 0;
      if (dy > 0 && r > R * 0.9) {
        for (const [a, half, gain] of shafts) {
          shaft = Math.max(shaft, aa(half * r - Math.abs(th - a) * r) * gain * Math.exp(-(r - R) / 1100) * smoothstep(R * 0.9, R * 1.08, r));
        }
      }
      const sa = shaft * (1 - pane);
      const alpha = Math.max(pane, sa);
      if (alpha <= 0) continue;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) rgba[o + c] = Math.round((col[c] * pane + [226, 236, 255][c] * sa) / (pane + sa));
      rgba[o + 3] = Math.round(255 * alpha);
    }
  }
  const inputSha256 = sha256Hex(utf8(canonicalJson({ salt: 'gs-rose-window-v6', width, height, sha256: sha256Hex(rgba) })));
  return {
    kind: 'photo_plate', ai_generated_pixels: 0, inputSha256, width, height,
    worldWidth: BACKLIGHT_WORLD * FULL_WORLD_W, worldHeight: BACKLIGHT_WORLD * FULL_WORLD_H,
    filter: 'bilinear', rgba,
  };
}

const glassSaintBacklightSource = (): PhotoPlate => backlightSource ??= buildRoseWindowPlate();

export const glassSaintPlateSources = (): Readonly<Record<string, DecodedPlateSource>> => ({
  backlight: glassSaintBacklightSource(),
  fracture: glassSaintFractureSource(),
});

/** Stage px/unit so a full-frame raster fills the screen at the 6 m / 38 degree reference camera. */
export const glassSaintPixelsPerUnit = (height: number) => height / (2 * REF_DIST * Math.tan(FOV * Math.PI / 360));

// ---- FilmDoc ----

export function buildGlassSaintFilmDoc(): FilmDoc {
  const shots = GS_SHOTS.map(([id, from, pose], i) => {
    const to = (GS_SHOTS[i + 1]?.[1] ?? GLASS_SAINT_FRAMES) - 1;
    if (typeof pose !== 'function') return shot(id, from, to, still(pose));
    const postDrop = from >= GLASS_SAINT_DROP_FRAME;
    return shot(id, from, to, orbitCamera(from, to, pose, postDrop ? 1 : 6, postDrop));
  });

  // Every billboard rides the shot's camera target so the orbit centre is always screen centre.
  const rideTarget = (): Record<string, KeyframeCurve[]> => {
    const out: Record<string, KeyframeCurve[]> = { 'position.x': [], 'position.y': [], 'position.z': [] };
    for (const s of shots) {
      const cam = s.perspectiveCamera!;
      for (const [axis, i] of [['x', 0], ['y', 1], ['z', 2]] as const) {
        const keys = cam.tracks?.[`target.${axis}`] ?? [{ frame: s.fromFrame, value: cam.target[i] }];
        for (const k of keys) out[`position.${axis}`].push({ frame: k.frame, value: k.value });
        if (!cam.tracks) out[`position.${axis}`].push({ frame: s.toFrame, value: cam.target[i] });
      }
    }
    for (const k of Object.keys(out)) out[k] = out[k].sort((a, b) => a.frame - b.frame).filter((key, i, all) => i === 0 || key.frame > all[i - 1].frame);
    return out;
  };
  const ride = rideTarget();
  // World offset from the ridden target (the rose window sits in the far wall, the fracture just in front).
  const billboard = (extraTracks: Record<string, KeyframeCurve[]> = {}, offset: [number, number, number] = [0, 0, 0]) => ({
    position: offset, autoOrient: 'camera' as const,
    tracks: {
      ...Object.fromEntries(Object.entries(ride).map(([k, keys]) => [k, keys.map((key) => ({ ...key, value: key.value + offset['xyz'.indexOf(k.slice(-1))] }))])),
      ...extraTracks,
    },
  });
  const subject = (castRef: string) => ({ kind: 'vault_cast' as const, castRef });
  // The rose window lives in the far wall at z = -BACKLIGHT_DEPTH. Its billboard stays on the target depth (so the
  // stage draws it over the arch by zIndex) and slides by the far point's component across the view each frame:
  // exactly the parallax the shared orthographic orbit camera gives the arch and shards.
  const farWallTracks = (): Record<string, KeyframeCurve[]> => {
    const out: Record<string, KeyframeCurve[]> = { 'position.x': [], 'position.y': [], 'position.z': [] };
    for (const s of shots) {
      for (let f = s.fromFrame; f <= s.toFrame; f++) {
        const { position: c, target: t } = evalPerspectiveCamera(s.perspectiveCamera!, f);
        const fl = Math.hypot(t[0] - c[0], t[1] - c[1], t[2] - c[2]);
        const fwd = [(t[0] - c[0]) / fl, (t[1] - c[1]) / fl, (t[2] - c[2]) / fl];
        const rel = [-t[0], -t[1], -BACKLIGHT_DEPTH - t[2]];
        const along = rel[0] * fwd[0] + rel[1] * fwd[1] + rel[2] * fwd[2];
        for (let i = 0; i < 3; i++) out[`position.${'xyz'[i]}`].push({ frame: f, value: t[i] + rel[i] - along * fwd[i] });
      }
    }
    return out;
  };

  const backlight = glassSaintBacklightSource();
  const fracture = glassSaintFractureSource();

  // Clear optical glass body and wings; solid forms inside the glass stay opaque so they read: the steel blade and
  // fuller, the gilt hilt (GOLD) and grip, and the garnet heart (WV_PART 4, 8, 9, 11, 12 take no optical override).
  const obsidianStone = (tintHex: string) => ({ materialRef: 'carved_obsidian_stone', tintHex });
  const glass = { materialRef: 'optical_crystal_glass' };
  const statueOverrides: Record<string, { materialRef?: string; tintHex?: string }> = {
    '1': obsidianStone('202530'), // statue octagonal base: dark carved obsidian stone matching stepped_plinth
    '2': glass, '3': glass, '5': glass, '6': glass, '7': glass, '10': glass, // marble, drape, feathers, spars, helm, ribs
  };
  const solidOverrides = {
    '4': { tintHex: 'FFE2A8' }, // gilt hilt: warm metal
    '12': { tintHex: 'C89A6A' }, // leather-wrapped grip
  };
  Object.assign(statueOverrides, solidOverrides);
  const shardGlassOverrides = { '4': { materialRef: 'optical_crystal_shard' }, '5': { materialRef: 'optical_crystal_shard' } };
  const archStoneOverrides = {
    '1': obsidianStone('1E2430'), '2': obsidianStone('282F3D'), '3': obsidianStone('1C212C'), '4': obsidianStone('323A4A'), '5': obsidianStone('242A36'),
  };
  const plinthStoneOverrides = { '1': obsidianStone('222732') };

  const layers: StageLayerSpec[] = [
    // One backlight: the hard-edged rose window + light shafts, breathing on the kick after the drop.
    {
      id: 'backlight', kind: 'photo_plate', zIndex: -2, blendMode: 'Screen',
      plate: { path: 'visual.lighting.rose_window_tracery', width: backlight.width, height: backlight.height,
        inputSha256: backlight.inputSha256, ai_generated_pixels: 0, keyMode: 'none' },
      transform: billboard({
        opacity: [
          { frame: 0, value: 0.7 },
          { frame: WING_FROM - 1, value: 0.92 },
          { frame: WING_FROM, value: 0.45 },
          { frame: GLASS_SAINT_DROP_FRAME - 1, value: 0.45 },
          { frame: GLASS_SAINT_DROP_FRAME, value: 1 },
          { frame: LAST, value: 0.86 },
        ],
        ...farWallTracks(),
      }),
    },
    // Vaulted keystone masonry arch + flanking lathe columns: dark, heavy, carved obsidian stone.
    { id: 'arch', kind: 'mesh_cartridge', zIndex: -3, subject: subject('keystone_arch'), partOverrides: archStoneOverrides, transform: billboard() },
    // Crystal shards behind the statue's depth plane.
    { id: 'shards_mid', kind: 'mesh_cartridge', zIndex: -1, subject: subject('crystal_obelisk_shards'), partOverrides: shardGlassOverrides, transform: billboard() },
    // Stepped dais plinth: dark, heavy, matte/carved obsidian stone contrasting with the glass hero.
    { id: 'plinth', kind: 'mesh_cartridge', zIndex: 0, subject: subject('stepped_plinth'), partOverrides: plinthStoneOverrides, transform: billboard() },
    // Solid core (steel blade, gilt hilt, grip, garnet heart) under the glass: refracted where it sits inside the crystal.
    { id: 'statue_core', kind: 'mesh_cartridge', zIndex: 1, subject: subject('winged_victory_core'), partOverrides: solidOverrides, transform: billboard() },
    // Hero Winged Victory statue: clear refractive crystal glass around opaque steel, gilt and garnet forms.
    { id: 'statue', kind: 'mesh_cartridge', zIndex: 2, subject: subject('winged_victory_statue'), partOverrides: statueOverrides, transform: billboard() },
    // One halo: fluted halation that idles low and flares on every kick, with a restrained anamorphic streak.
    {
      id: 'halo', kind: 'mesh_cartridge', zIndex: 3, subject: subject('winged_victory_statue'), cartridgeId: ACCENT,
      blendMode: 'Screen', transform: billboard(),
      operators: [{ op: 'AnamorphicFlare', threshold: 0.74, streakLengthPx: 180, intensity: 0.24, tintHex: 'D8E6FF' }],
    },
    // Crystal shards in front of the statue's depth plane (they cross the hero as the orbit turns).
    {
      id: 'shards_fg', kind: 'mesh_cartridge', zIndex: 4, subject: subject('crystal_obelisk_shards_fg'), partOverrides: shardGlassOverrides,
      transform: billboard({ opacity: [{ frame: 0, value: 0.9 }, { frame: GLASS_SAINT_DROP_FRAME, value: 1 }] }),
    },
    {
      id: 'fracture', kind: 'video_plate', zIndex: 5, blendMode: 'Screen',
      fromFrame: GLASS_SAINT_DROP_FRAME, toFrame: GLASS_SAINT_DROP_FRAME + FRACTURE.frames - 1,
      plate: { path: 'visual.vfx.voronoi_glass_fracture', width: FRACTURE.width, height: FRACTURE.height, fps: VIDEO_FPS,
        inputSha256: fracture.inputSha256, ai_generated_pixels: 0, keyMode: 'none' },
      transform: billboard({}, [0, 0, 0.3]),
    },
  ];

  const film: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: 'glass-saint', title: 'GLASS SAINT', fps: VIDEO_FPS, aspect: '9:16', durationFrames: GLASS_SAINT_FRAMES, bpm: GLASS_SAINT_BPM },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    output: { ...GLASS_SAINT_SIZE, fps: VIDEO_FPS },
    lanes: {
      model: {
        castRefs: [],
        propRefs: [
          'visual.props.winged_victory_statue',
          'visual.architecture.stepped_plinth',
          'visual.architecture.keystone_arch',
          'visual.props.crystal_obelisk_shards',
          'visual.vfx.voronoi_glass_fracture',
        ],
      },
      surface: {},
      light: {
        // Rim-dominant chiaroscuro (camera-space). The key stays on screen right for the whole film (no flip at the
        // 9.0 s lift), the fill is a faint cool bounce (<= 0.3), and the rim carries the silhouette: ice-cobalt in the
        // intro, silver-white from the drop, brightest through the chorus lift.
        key: [
          { frame: 0, position: [3.0, 2.0, 0.9], colorHex: 'CFE0F4', intensity: 1.0 },
          { frame: WING_FROM - 1, position: [3.0, 1.9, 0.8], colorHex: 'D4E4F8', intensity: 1.1 },
          { frame: GLASS_SAINT_DROP_FRAME, position: [3.2, 1.5, 0.6], colorHex: 'FFF4E2', intensity: 1.5 },
          { frame: LIFT_FROM, position: [3.3, 1.7, 0.6], colorHex: 'FFF8EE', intensity: 1.7 },
          { frame: gsBeatFrame(20), position: [2.8, 1.8, 0.9], colorHex: 'F0F4FA', intensity: 1.3 },
          { frame: LAST, position: [2.8, 1.8, 0.9], colorHex: 'EEF2F8', intensity: 1.2 },
        ],
        fill: [
          { frame: 0, position: [-3.0, -0.6, 0.6], colorHex: '1C2E50', intensity: 0.12 },
          { frame: GLASS_SAINT_DROP_FRAME, position: [-3.0, -0.5, 0.6], colorHex: '2A3E64', intensity: 0.22 },
          { frame: LIFT_FROM, position: [-3.0, -0.5, 0.6], colorHex: '2E4470', intensity: 0.28 },
          { frame: LAST, position: [-3.0, -0.6, 0.6], colorHex: '22365A', intensity: 0.18 },
        ],
        rim: [
          { frame: 0, position: [-2.4, 1.8, -2.0], colorHex: '5A9CFF', intensity: 2.9 },
          { frame: WING_FROM, position: [-2.4, 1.7, -1.8], colorHex: '6AA6FF', intensity: 3.1 },
          { frame: GLASS_SAINT_DROP_FRAME, position: [-2.2, 1.6, -2.2], colorHex: 'DCE8FF', intensity: 3.4 },
          { frame: LIFT_FROM, position: [-2.3, 1.9, -2.2], colorHex: 'EEF4FF', intensity: 3.8 },
          { frame: gsBeatFrame(20), position: [-2.4, 1.8, -2.0], colorHex: 'A8C8FF', intensity: 3.0 },
          { frame: LAST, position: [-2.4, 1.8, -2.0], colorHex: '9CC0FF', intensity: 2.9 },
        ],
      },
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [GLASS_SAINT_DROP_FRAME] },
      stage: {
        layers,
        signalDrivers: [
          { id: 'backlight-pulses-on-kick', sourceLayerId: GS_AUDIO.kick, channel: 'audio_transient', targetLayerId: 'backlight', targetParam: 'opacity', gain: 0.25, bias: 0.75 },
          { id: 'halo-flares-on-kick', sourceLayerId: GS_AUDIO.kick, channel: 'audio_transient', targetLayerId: 'halo', targetParam: 'opacity', gain: 0.7, bias: 0.08 },
          { id: 'kick-optic-pulse-statue', sourceLayerId: GS_AUDIO.kick, channel: 'audio_transient', targetLayerId: 'statue', targetParam: 'optic_pulse', gain: 0.075 },
          { id: 'kick-optic-pulse-plinth', sourceLayerId: GS_AUDIO.kick, channel: 'audio_transient', targetLayerId: 'plinth', targetParam: 'optic_pulse', gain: 0.075 },
          { id: 'kick-optic-pulse-halo', sourceLayerId: GS_AUDIO.kick, channel: 'audio_transient', targetLayerId: 'halo', targetParam: 'optic_pulse', gain: 0.075 },
        ],
      },
    },
  };
  assertValid(FilmDoc, film);
  return film;
}
