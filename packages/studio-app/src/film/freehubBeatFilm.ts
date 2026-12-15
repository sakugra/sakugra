import {
  FILM_SCHEMA_VERSION, FilmDoc, SAMPLE_RATE, SAMPLES_PER_FRAME, TAU, assertValid, atan2, cos,
  sha256Hex, sin, smoothstep, utf8,
  type FilmShot, type KeyframeCurve, type PerspectiveCameraSpec, type StageLayerSpec, type Transform3DSpec,
} from '@sakugra/contracts';
import { buildAssetPullSheet, p6 } from '@sakugra/asset-vault';
import { evalPerspectiveCamera, renderEngineeringHudFrame, stageCameraBasis, type DecodedPlateSource } from '@sakugra/pixel-renderer';
import { freehubHeroFraming } from './filmVaultSources.ts';

type CutawayParticleTrigger = p6.CutawayParticleTrigger;
const {
  buildFreehubHudState, evalFreehubKinematics, freehubPawlTip, FREEHUB_CLICK_FRAMES, FREEHUB_GEOM, FREEHUB_TIMELINE, renderCutawayParticlesRgba,
} = p6;

export const FREEHUB_SIZE = { width: 1080, height: 1920 } as const;
export const FREEHUB_BACKGROUND = '0A0D14';
export const FREEHUB_AUDIO = { music: 'music', ratchet: 'ratchet', lock: 'lock' } as const;
export type FreehubTakeMode = 'take_a_pixel' | 'take_b_blueprint';

const HERO = { take_a_pixel: 'affine_vertex_wobble', take_b_blueprint: 'cad_cutaway' } as const;
const INTERNALS = 'bicycle_freehub_internals';
const SHELL = 'bicycle_freehub_shell';
const { shots: timeline, fps, durationFrames, climaxLockStartFrame: lock } = FREEHUB_TIMELINE;
const FOV = 38;
const DISTANCE = 5.1;
const halfFov = FOV * TAU / 720;
const TAN_HALF_FOV = sin(halfFov) / cos(halfFov);
const FRAME_HEIGHT = 2 * DISTANCE * TAN_HALF_FOV;
const ASPECT = FREEHUB_SIZE.width / FREEHUB_SIZE.height;
const AXES = ['x', 'y', 'z'] as const;
type Vec3 = [number, number, number];

// Pull the steel detent snap and mono sub from the vault.
// Rush, separation, grip, release. The steel snap meets the sub at frame 750 (12.5 s).
const foley = buildAssetPullSheet([{ need: 'foley:freehub_pawl_snap' }, { need: 'impact:sub_drop' }]);

export const freehubBeatPixelsPerUnit = (height: number) => height / FRAME_HEIGHT;

// Consecutive shots share orbit endpoints so the cut never jumps off the ring.
const ORBIT = [
  [-0.18, 0.08], [-0.12, 0.11], [0.04, 0.16],
  [0.24, 0.20], [0.10, 0.13], [0, 0.08],
] as const;

function positionTracks(from: number, positions: readonly Vec3[]): Record<string, KeyframeCurve[]> {
  return Object.fromEntries(AXES.map((axis, i) => [
    `position.${axis}`, positions.map((p, j) => ({ frame: from + j, value: p[i] })),
  ]));
}

function orbitCamera(from: number, to: number, index: number): PerspectiveCameraSpec {
  const [yawA, pitchA] = ORBIT[index];
  const [yawB, pitchB] = ORBIT[index + 1];
  const positions = Array.from({ length: to - from + 1 }, (_, i): Vec3 => {
    const t = smoothstep(from, to - (index === ORBIT.length - 2 ? 12 : 3), from + i);
    const yaw = yawA + (yawB - yawA) * t;
    const pitch = pitchA + (pitchB - pitchA) * t;
    return [DISTANCE * sin(yaw) * cos(pitch), DISTANCE * sin(pitch), DISTANCE * cos(yaw) * cos(pitch)];
  });
  return {
    position: positions[0], target: [0, 0, 0], fovDeg: FOV, near: 0.05, far: 30,
    tracks: positionTracks(from, positions),
  };
}

const CAMERAS = Object.values(timeline).map(({ from, to }, i) => orbitCamera(from, to, i));
const CAMERA_FRAMES = Object.values(timeline).flatMap(({ from, to }, i) =>
  Array.from({ length: to - from + 1 }, (_, j) => {
    const camera = evalPerspectiveCamera(CAMERAS[i], from + j);
    return { position: camera.position, ...stageCameraBasis(camera) };
  }));

function screenPlane(depth: number): Transform3DSpec {
  const positions = CAMERA_FRAMES.map(({ position, forward }): Vec3 => [
    position[0] + forward[0] * depth,
    position[1] + forward[1] * depth,
    position[2] + forward[2] * depth,
  ]);
  const scale = depth / DISTANCE;
  return { position: positions[0], autoOrient: 'camera', scale: [scale, scale, 1], tracks: positionTracks(0, positions) };
}

/**
 * Project a hub-space point onto the frame with the same hero-centre orthographic framing the stage uses to rasterize
 * the freehub (see `freehubHeroFraming`), so sparks land on the rendered steel.
 */
function hubTrigger(frame: number, [x, y, z]: Vec3, kind: CutawayParticleTrigger['kind'], seed: number): CutawayParticleTrigger {
  const [px, py, pz] = CAMERA_FRAMES[frame].position;
  const yaw = atan2(px, pz);
  const pitch = atan2(py, Math.sqrt(px * px + pz * pz));
  const { cameraWidth, targetOffset } = freehubHeroFraming(
    { yaw, pitch, target: [0, 0, 0], distance: Math.sqrt(px * px + py * py + pz * pz) }, FREEHUB_SIZE.width, FREEHUB_SIZE.height,
  );
  const [sy, cy, sp, cp] = [sin(yaw), cos(yaw), sin(pitch), cos(pitch)];
  const right: Vec3 = [cy, 0, -sy];
  const up: Vec3 = [-sy * sp, cp, -cy * sp];
  const dot = (axis: Vec3, o: readonly number[] = [0, 0, 0]) => (x - o[0]) * axis[0] + (y - o[1]) * axis[1] + (z - o[2]) * axis[2];
  return {
    frame, kind, seed, intensity01: evalFreehubKinematics(frame).sparkIntensity01,
    originX01: 0.5 + dot(right, targetOffset) / cameraWidth,
    originY01: 0.5 - dot(up, targetOffset) / (cameraWidth / ASPECT),
    angleRad: atan2(-dot(up), dot(right)),
  };
}

const ringPoint = (angle: number, radius: number): Vec3 => [radius * cos(angle), radius * sin(angle), FREEHUB_GEOM.ratchetZ];

const TRIGGERS = [
  ...FREEHUB_CLICK_FRAMES.flatMap((frame) => {
    const { driverBodyRad, pawlLiftAnglesRad } = evalFreehubKinematics(frame);
    return Array.from({ length: FREEHUB_GEOM.pawlCount }, (_, pawl) =>
      hubTrigger(frame, freehubPawlTip(pawl, driverBodyRad, pawlLiftAnglesRad[pawl]), 'spark_snap', pawl));
  }),
  ...Array.from({ length: 16 }, (_, i) => hubTrigger(lock, ringPoint(TAU * i / 16, FREEHUB_GEOM.ratchetOuterR), 'torque_flow', i)),
] as const;

// The source digest identifies the production recipe. Preview rasters share that identity.
const PLATE_PATHS = {
  backdrop_grid: 'visual.environments.freehub_protractor_grid',
  cutaway_particles: 'visual.vfx.freehub_cutaway_particles',
  engineering_hud: 'visual.vfx.freehub_engineering_hud',
} as const;
type PlateId = keyof typeof PLATE_PATHS;
const plateDigest = (id: PlateId) => sha256Hex(utf8(`${PLATE_PATHS[id]}/v1`));

function gridRgba(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const slate = Number.parseInt(FREEHUB_BACKGROUND, 16);
  const unit = Math.min(width, height);
  const ringStep = unit * 0.075;
  const outerRing = ringStep * 6;
  for (let y = 0; y < height; y++) {
    const dy = y + 0.5 - height / 2;
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - width / 2;
      const radius = Math.sqrt(dx * dx + dy * dy);
      const ring = Math.round(radius / ringStep);
      let shade = ring >= 1 && ring <= 6 && Math.abs(radius - ring * ringStep) < 0.65 ? 7 : 0;
      if (radius >= outerRing && radius <= outerRing + unit * 0.025) {
        const degrees = atan2(dy, dx) * 360 / TAU;
        const tick = Math.round(degrees / 5);
        const length = unit * (tick % 6 === 0 ? 0.025 : 0.012);
        if (radius - outerRing <= length && Math.abs(degrees - tick * 5) * TAU / 360 * radius < 0.7) shade = 14;
      }
      const offset = (y * width + x) * 4;
      rgba[offset] = (slate >> 16) + shade;
      rgba[offset + 1] = ((slate >> 8) & 255) + shade;
      rgba[offset + 2] = (slate & 255) + 2 * shade;
      rgba[offset + 3] = 255;
    }
  }
  return rgba;
}

type PhotoPlate = Extract<DecodedPlateSource, { kind: 'photo_plate' }>;
type VideoPlate = Extract<DecodedPlateSource, { kind: 'video_plate' }>;

export function freehubBeatPlateSources(width: number = FREEHUB_SIZE.width, height: number = FREEHUB_SIZE.height) {
  const base = {
    width, height, ai_generated_pixels: 0,
    worldWidth: FRAME_HEIGHT * ASPECT, worldHeight: FRAME_HEIGHT,
    filter: 'nearest',
  } as const;
  const video = (id: PlateId, render: (frame: number) => Uint8Array): VideoPlate => ({
    ...base, kind: 'video_plate', inputSha256: plateDigest(id),
    frameAt: (frame) => Number.isInteger(frame) && frame >= 0 && frame < durationFrames ? render(frame) : undefined,
  });
  const backdrop_grid: PhotoPlate = {
    ...base, kind: 'photo_plate', inputSha256: plateDigest('backdrop_grid'), rgba: gridRgba(width, height),
  };
  return {
    backdrop_grid,
    cutaway_particles: video('cutaway_particles', (frame) => renderCutawayParticlesRgba(width, height, frame, TRIGGERS)),
    engineering_hud: video('engineering_hud', (frame) => renderEngineeringHudFrame(buildFreehubHudState(frame), width, height).rgba),
  };
}

function plateLayer(id: PlateId, zIndex: number, depth: number): StageLayerSpec {
  // Leave source dimensions open so the same recipe can decode at preview resolution.
  const plate = { path: PLATE_PATHS[id], inputSha256: plateDigest(id), ai_generated_pixels: 0, keyMode: 'none' } as const;
  const base = { id, zIndex, transform: screenPlane(depth) };
  return id === 'backdrop_grid'
    ? { ...base, kind: 'photo_plate', plate }
    : { ...base, kind: 'video_plate', plate: { ...plate, fps, startFrame: 0 } };
}

export function buildFreehubBeatFilmDoc(opts?: { mode?: FreehubTakeMode }): FilmDoc {
  const mode = opts?.mode ?? 'take_a_pixel';
  const hero = HERO[mode];
  const shots: FilmShot[] = Object.values(timeline).map(({ id, from, to }, i) => {
    const perspectiveCamera = structuredClone(CAMERAS[i]);
    const { position, target, fovDeg } = perspectiveCamera;
    return {
      id, fromFrame: from, toFrame: to, cartridgeId: hero, transition: 'HARD_CUT', perspectiveCamera,
      camera: { id: 'freehub_camera', name: 'Bicycle freehub stage camera', position, target, fov: fovDeg, handheldShake: 0, rollDeg: 0 },
    };
  });

  const peel = Array.from({ length: durationFrames }, (_, frame) => evalFreehubKinematics(frame).housingPeel01);
  const layers: StageLayerSpec[] = [
    plateLayer('backdrop_grid', 0, 10),
    {
      id: 'freehub_internals', kind: 'mesh_cartridge', zIndex: 1, cartridgeId: hero,
      subject: { kind: 'vault_cast', castRef: INTERNALS }, transform: { position: [0, 0, 0] },
    },
    {
      id: 'freehub_shell', kind: 'mesh_cartridge', zIndex: 2, cartridgeId: 'technical_xray_4pass',
      subject: { kind: 'vault_cast', castRef: SHELL },
      transform: {
        position: [0, 0, 0],
        tracks: {
          'position.x': peel.map((value, frame) => ({ frame, value: -0.42 * value })),
          'rotationDeg.y': peel.map((value, frame) => ({ frame, value: -24 * value })),
          opacity: peel.map((value, frame) => ({ frame, value: 0.82 - 0.60 * value })),
        },
      },
    },
    plateLayer('cutaway_particles', 3, 1.1),
    plateLayer('engineering_hud', 4, 1),
  ];

  const [snap, sub] = foley.vault_hits;
  const doc: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: `freehub-beat-${mode.replaceAll('_', '-')}`, title: 'BICYCLE FREEHUB RATCHET', fps, aspect: '9:16', durationFrames },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    output: { ...FREEHUB_SIZE, fps },
    lanes: {
      model: { castRefs: [INTERNALS, SHELL], propRefs: [] },
      surface: {},
      light: {
        key: [{ frame: 0, position: [2.7, 2.3, 2], colorHex: 'F0AA79', intensity: 1.2 }],
        fill: [{ frame: 0, position: [-2.9, 0.1, 1.9], colorHex: '6E89A8', intensity: 0.24 }],
        rim: [{ frame: 0, position: [-1.4, 2.1, -2.5], colorHex: 'D9E8F6', intensity: 2.8 }],
      },
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: {
        foleyCues: [
          ...[...FREEHUB_CLICK_FRAMES, lock]
            .map((frame) => ({ id: `pawl-snap-${frame}`, frame, cueRef: snap.assetId })),
          { id: 'lock-sub', frame: lock, cueRef: sub.assetId },
        ].sort((a, b) => a.frame - b.frame),
        duckHitPoints: [lock],
        impactHitPoints: [lock],
      },
      stage: {
        layers,
        signalDrivers: [
          { id: 'ratchet-optic-pulse', sourceLayerId: FREEHUB_AUDIO.ratchet, channel: 'audio_transient', targetLayerId: 'freehub_internals', targetParam: 'optic_pulse', gain: 0.03 },
          { id: 'lock-optic-pulse', sourceLayerId: FREEHUB_AUDIO.lock, channel: 'audio_transient', targetLayerId: 'freehub_internals', targetParam: 'optic_pulse', gain: 0.06 },
        ],
      },
    },
  };
  assertValid(FilmDoc, doc);
  return doc;
}
