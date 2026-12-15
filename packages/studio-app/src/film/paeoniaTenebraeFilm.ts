import { p4, p5 } from '@sakugra/asset-vault';
import {
  FilmDoc, FILM_SCHEMA_VERSION, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS, assertValid,
  PI, TAU, clamp01, cos, evalKeyframeTrack, sha256Hex, sin, smoothstep, utf8,
  type Vec3,
  type Image, type KeyframeCurve, type PerspectiveCameraSpec, type StageLayerSpec,
} from '@sakugra/contracts';
import {
  evaluateLightRigAtFrame, evalPerspectiveCamera, measureDeterministicText, renderDeterministicText,
  type DecodedPlateSource,
} from '@sakugra/pixel-renderer';
import { renderDeclarativeAlchemyFrame, type DeclarativeAlchemyOptions } from './alchemyPipeline.ts';
import { resolveFilmFrameState } from './filmTimeline.ts';
import { renderFilmVaultSource, shadePaeoniaMaterials } from './filmVaultSources.ts';

export interface PaeoniaFilmOptions {
  width?: number;
  height?: number;
  mode?: 'film' | 'wallpaper';
  disableAccents?: boolean;
}

export interface PaeoniaRenderOptions extends PaeoniaFilmOptions {
  audioEnvelopes?: DeclarativeAlchemyOptions['audioEnvelopes'];
}

const FRAMES = 1440;
const LAST = FRAMES - 1;
const SEAL_FROM = 1290;
const VOID = '09090C';
const RAG = 'E6DCCB';
const PEWTER = '7D7782';
const HERO_STYLE = 'chiaroscuro_statue';
const HERO = 'hero_peony';
const MACRO = 'peony_bouquet_macro';
const STAMEN = 'stamen_control';
export const PAEONIA_AUDIO = { rms: 'paeonia_score', transient: STAMEN } as const;

const CAMERA: PerspectiveCameraSpec = {
  position: [0, 0, 6], target: [0, 0, 0], fovDeg: 39, near: 0.05, far: 60,
};
const HALF_FOV = CAMERA.fovDeg * Math.PI / 360;
const TAN_FOV = sin(HALF_FOV) / cos(HALF_FOV);

function dimensions({ width, height }: PaeoniaFilmOptions) {
  return {
    width: width ?? (height === undefined ? 1920 : Math.round(height * 16 / 9)),
    height: height ?? (width === undefined ? 1080 : Math.round(width * 9 / 16)),
  };
}

const pixelsPerUnit = (height: number) => height / (12 * TAN_FOV);
const billboard = (position: [number, number, number]) => ({
  position, autoOrient: 'camera' as const,
});
const fullFrame = (z: number) => {
  const scale = (6 - z) / 6;
  return { ...billboard([0, 0, z]), scale: [scale, scale, 1] as [number, number, number] };
};
const vaultCast = (castRef: string) => ({ kind: 'vault_cast' as const, castRef });
const easeKeys = (...keys: [number, number][]): KeyframeCurve[] =>
  keys.map(([frame, value]) => ({ frame, value, interp: 'bezier', outTangent: [1 / 3, 0], inTangent: [2 / 3, 1] }));

function orbitPose(yaw: number, pitch: number, z: number, target: Vec3) {
  const dz = z - target[2];
  const position: Vec3 = [
    target[0] + dz * sin(yaw) / cos(yaw),
    target[1] + dz * sin(pitch) / (cos(pitch) * cos(yaw)),
    z,
  ];
  return { position, target };
}

type PoseKey = [frame: number, yaw: number, pitch: number, z: number, target: Vec3];

/** One continuous, unbroken 24 s conservatory camera journey (zero hard cuts, zero cropped blooms). */
const FILM_POSES: readonly [PoseKey, ...PoseKey[]] = [
  [0, -0.13, 0.14, 9.80, [-4.16, -1.08, 0]],
  [540, -0.06, 0.15, 10.05, [-4.25, -1.12, 0]],
  [975, -0.02, 0.15, 10.22, [-4.32, -1.14, 0]],
  [1020, 0.00, 0.15, 10.42, [-4.36, -1.17, 0]],
  [LAST, 0.09, 0.16, 10.90, [-4.48, -1.17, 0]],
];

function cameraJourney(wallpaper: boolean): PerspectiveCameraSpec {
  const loopPoses: PoseKey[] = Array.from({ length: 49 }, (_, i) => {
    const phase = i === 48 ? 0 : TAU * i / 48;
    return [
      Math.round(i * LAST / 48), 0.08 * sin(phase), 0.15 + 0.02 * sin(2 * phase),
      10.45 + 0.18 * cos(phase), [-4.38, -1.16, 0],
    ];
  });
  const poses = (wallpaper ? loopPoses : FILM_POSES).map(([frame, yaw, pitch, z, target]) =>
    ({ frame, ...orbitPose(yaw, pitch, z, target) }));
  const tracks: NonNullable<PerspectiveCameraSpec['tracks']> = {};
  for (const field of ['position', 'target'] as const) {
    for (const [axis, name] of ['x', 'y', 'z'].entries()) {
      const keys = poses.map(({ frame, [field]: vector }): [number, number] => [frame, vector[axis]]);
      if (wallpaper && field === 'position') {
        const last = keys.length - 1;
        const slope = (i: number) => {
          const prev = i === 0 ? [keys[last - 1][0] - LAST, keys[last - 1][1]] : keys[i - 1];
          const next = i === last ? [LAST + keys[1][0], keys[1][1]] : keys[i + 1];
          return (next[1] - prev[1]) / (next[0] - prev[0]);
        };
        tracks[`${field}.${name}`] = keys.map(([frame, value], i) => {
          const span = (delta: number) => {
            const adjacent = keys[i + delta];
            return adjacent && adjacent[1] !== value
              ? slope(i) * (adjacent[0] - frame) / (adjacent[1] - value) / 3 : 0;
          };
          return { frame, value, interp: 'bezier', outTangent: [1 / 3, span(1)], inTangent: [2 / 3, 1 - span(-1)] };
        });
      } else {
        tracks[`${field}.${name}`] = easeKeys(...keys);
      }
    }
  }
  return { ...CAMERA, fovDeg: 39, position: poses[0].position, target: poses[0].target, tracks };
}

function stageInCameraSpace(film: FilmDoc, frame: number): FilmDoc {
  const stage = film.lanes.stage!;
  const { position, target, fovDeg } = evalPerspectiveCamera(resolveFilmFrameState(film, frame).shot.perspectiveCamera!, frame);
  const back = p5.v3sub(position, target);
  const scale = Math.hypot(...back) / 6;
  const halfFov = fovDeg * PI / 360;
  const planeScale = scale * (sin(halfFov) / cos(halfFov)) / TAN_FOV;
  const normal = p5.v3unit(back);
  const right = p5.v3unit(p5.v3cross([0, 1, 0], normal));
  const up = p5.v3cross(normal, right);
  return {
    ...film,
    lanes: {
      ...film.lanes,
      stage: {
        ...stage,
        layers: stage.layers.map((layer) => {
          const { transform } = layer;
          const tracks = { ...transform.tracks };
          const local = transform.position.map((value, axis) => {
            const key = `position.${['x', 'y', 'z'][axis]}`;
            const track = tracks[key];
            delete tracks[key];
            return track ? evalKeyframeTrack(track, frame) : value;
          });
          const world = p5.v3add(p5.v3add(p5.v3add(target, right, local[0] * planeScale), up, local[1] * planeScale), normal, local[2] * scale);
          return {
            ...layer,
            transform: {
              ...transform, tracks, position: world,
              scale: (transform.scale ?? [1, 1, 1]).map((v) => v * planeScale) as Vec3,
            },
          };
        }),
      },
    },
  };
}

function plateSpec(id: string, width: number, height: number) {
  return {
    path: `procedural:paeonia-tenebrae/${id}`, width, height, ai_generated_pixels: 0 as const,
    inputSha256: sha256Hex(utf8(`paeonia-tenebrae/3:${id}:${width}x${height}`)),
  };
}

type LightLane = NonNullable<FilmDoc['lanes']['light']>;
type LightKey = NonNullable<LightLane['key']>[number];

function lighting(wallpaper: boolean): LightLane {
  if (wallpaper) {
    return {
      key: [
        { frame: 0, position: [-0.82, 0.42, 0.36], intensity: 0.72, colorHex: 'F5E6D2' },
        { frame: 720, position: [-0.74, 0.48, 0.44], intensity: 0.98, colorHex: 'FFF3DF' },
        { frame: LAST, position: [-0.82, 0.42, 0.36], intensity: 0.72, colorHex: 'F5E6D2' },
      ],
      fill: [
        { frame: 0, position: [0.54, -0.18, 0.50], intensity: 0.11, colorHex: '8490A6' },
        { frame: 720, position: [0.58, -0.18, 0.52], intensity: 0.15, colorHex: '929CB0' },
        { frame: LAST, position: [0.54, -0.18, 0.50], intensity: 0.11, colorHex: '8490A6' },
      ],
      rim: [
        { frame: 0, position: [0.58, 0.58, -0.54], intensity: 0.54, colorHex: 'EDE3D6' },
        { frame: 720, position: [0.54, 0.62, -0.55], intensity: 0.66, colorHex: 'FFF4E4' },
        { frame: LAST, position: [0.58, 0.58, -0.54], intensity: 0.54, colorHex: 'EDE3D6' },
      ],
    };
  }
  const make = (keys: readonly LightKey[]) => [...keys];
  return {
    key: make([
      { frame: 0, position: [-0.92, 0.30, 0.16], intensity: 0.32, colorHex: 'D6DCF0' },
      { frame: 480, position: [-0.86, 0.38, 0.28], intensity: 0.58, colorHex: 'F0DFC8' },
      { frame: 960, position: [-0.84, 0.40, 0.30], intensity: 0.64, colorHex: 'F2DEC4' },
      { frame: 984, position: [-0.88, 0.34, 0.22], intensity: 0.24, colorHex: 'B8C2DC' },
      { frame: 1018, position: [-0.74, 0.48, 0.44], intensity: 1.00, colorHex: 'FFF3DF' },
      { frame: 1180, position: [-0.76, 0.46, 0.42], intensity: 0.94, colorHex: 'FCECD6' },
      { frame: LAST, position: [-0.84, 0.38, 0.30], intensity: 0.58, colorHex: 'EBDAC6' },
    ]),
    fill: make([
      { frame: 0, position: [0.50, -0.20, 0.50], intensity: 0.08, colorHex: '6F7D99' },
      { frame: 480, position: [0.54, -0.18, 0.50], intensity: 0.11, colorHex: '8490A6' },
      { frame: 984, position: [0.50, -0.20, 0.50], intensity: 0.06, colorHex: '6B7794' },
      { frame: 1018, position: [0.58, -0.18, 0.52], intensity: 0.16, colorHex: '969FB2' },
      { frame: LAST, position: [0.54, -0.18, 0.50], intensity: 0.10, colorHex: '7E89A0' },
    ]),
    rim: make([
      { frame: 0, position: [0.64, 0.54, -0.52], intensity: 0.48, colorHex: 'DDE3F2' },
      { frame: 984, position: [0.64, 0.54, -0.52], intensity: 0.36, colorHex: 'D4DCF0' },
      { frame: 1018, position: [0.54, 0.62, -0.55], intensity: 0.68, colorHex: 'FFF4E4' },
      { frame: LAST, position: [0.60, 0.56, -0.54], intensity: 0.52, colorHex: 'ECE2D4' },
    ]),
  };
}

function marginalia(width: number, height: number): StageLayerSpec[] {
  const scale = width / 1920;
  const lines = [
    { id: 'plate_number', text: 'PLATE VII', y: 0.432, size: 15, colorHex: PEWTER, fontRef: 'editorial_mono' },
    { id: 'plate_title', text: 'PAEONIA TENEBRAE', y: 0.476, size: 30, colorHex: RAG, fontRef: 'grotesk_display' },
  ] as const;
  return lines.map(({ id, text, y, size, colorHex, fontRef }, index) => {
    const z = 1 + index * 0.001;
    const sizePx = size * scale;
    const metrics = measureDeterministicText(text, { sizePx, face: fontRef });
    const x = 0.103 + metrics.width / (2 * width);
    const ppu = pixelsPerUnit(height) * 6 / (6 - z);
    return {
      id, kind: 'kinetic_text', zIndex: 7 + index, text, colorHex, fontRef, sizePx,
      behavior: 'char_stagger', fromFrame: 90,
      mask: { kind: 'vector_cutout', points: [[0.061, y - 0.027], [0.35, y - 0.027], [0.35, y + 0.027], [0.061, y + 0.027]] },
      transform: {
        ...fullFrame(z), position: [(x - 0.5) * width / ppu, (0.5 - y) * height / ppu, z],
        tracks: { opacity: easeKeys([90, 0], [180, 0.86]) },
      },
    };
  });
}

const PAEONIA_MATERIALS = {
  1: { materialRef: 'obsidian_gloss' }, 10: { materialRef: 'obsidian_gloss' },
  2: { materialRef: 'velvet_cape' }, 11: { materialRef: 'velvet_cape' },
  3: { materialRef: 'velvet_cape' }, 5: { materialRef: 'velvet_cape' },
  7: { materialRef: 'velvet_cape' }, 8: { materialRef: 'velvet_cape' },
  6: { materialRef: 'matte_paper' }, 9: { materialRef: 'matte_paper' },
  4: { materialRef: 'brushed_brass', tintHex: 'CFA042' },
  13: { materialRef: 'obsidian_gloss' }, 14: { materialRef: 'brushed_brass' },
} as const;

export function buildPaeoniaTenebraeFilmDoc(opts: PaeoniaFilmOptions = {}): FilmDoc {
  const { width, height } = dimensions(opts);
  const scale = width / 1920;
  const wallpaper = opts.mode === 'wallpaper';
  const macro = wallpaper ? `${MACRO}_loop` : MACRO;
  const perspectiveCamera = cameraJourney(wallpaper);
  const shotId = wallpaper ? 'conservatory_wallpaper' : 'conservatory_dawn';
  const shots = [{
    id: shotId, fromFrame: 0, toFrame: LAST, cartridgeId: HERO_STYLE,
    transition: 'HARD_CUT' as const, beatSyncMode: 'narrative_hold' as const, perspectiveCamera,
    camera: {
      id: `paeonia_conservatory_${shotId}`, name: shotId, position: perspectiveCamera.position,
      target: perspectiveCamera.target, fov: 39, handheldShake: 0, rollDeg: 0,
    },
  }];

  const layers: StageLayerSpec[] = [
    {
      id: STAMEN, kind: 'mesh_cartridge', zIndex: 0, subject: vaultCast(`${macro}_stamen_mask`),
      transform: fullFrame(-3.5),
    },
    {
      id: 'conservatory_dome', kind: 'video_plate', zIndex: 1, transform: fullFrame(-3.0),
      plate: { ...plateSpec('conservatory_dome', width, height), fps: VIDEO_FPS },
    },
    {
      id: 'conservatory_atmosphere_back', kind: 'video_plate', zIndex: 2, transform: fullFrame(-1.5),
      plate: { ...plateSpec('conservatory_atmosphere_back', width, height), fps: VIDEO_FPS },
    },
    {
      id: 'peony_material_underpainting', kind: 'video_plate', zIndex: 3, transform: fullFrame(-0.01),
      plate: { ...plateSpec('peony_material_underpainting', width, height), fps: VIDEO_FPS },
    },
    {
      id: HERO, kind: 'mesh_cartridge', zIndex: 4, subject: vaultCast(macro),
      transform: { ...billboard([0, 0, 0]), opacity: 0.14 }, cartridgeId: HERO_STYLE, dynamicKey: true,
      blendMode: 'SoftLight',
      partOverrides: PAEONIA_MATERIALS,
      operators: [{ op: 'SelectiveBloom', threshold: 0.65, radiusPx: Math.round(9 * scale), intensity: 0.28, sourceLayerId: STAMEN }],
    },
  ];
  if (!opts.disableAccents) {
    layers.push({
      id: 'dawn_light_veil', kind: 'video_plate', zIndex: 5, transform: fullFrame(0.5),
      blendMode: 'Screen',
      plate: { ...plateSpec('dawn_light_veil', width, height), fps: VIDEO_FPS },
    });
  }
  if (!wallpaper) {
    layers.push(...marginalia(width, height), {
      id: 'plate_rule', kind: 'photo_plate', zIndex: 9, fromFrame: 90,
      plate: plateSpec('plate_rule', width, height),
      transform: { ...fullFrame(1.003), tracks: { opacity: easeKeys([90, 0], [180, 0.72]) } },
    }, {
      id: 'colophon_seal', kind: 'video_plate', zIndex: 10, fromFrame: SEAL_FROM,
      plate: { ...plateSpec('colophon_seal', width, height), fps: VIDEO_FPS },
      transform: { ...fullFrame(1.004), tracks: { opacity: easeKeys([1290, 0], [1380, 0.78]) } },
    });
  }

  const film: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: {
      slug: 'paeonia-tenebrae', title: 'PAEONIA TENEBRAE (Plate VII: Still Life Before Dawn)',
      fps: VIDEO_FPS, aspect: '16:9', durationFrames: FRAMES, bpm: 80,
    },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    output: { width, height, fps: VIDEO_FPS },
    lanes: {
      model: { castRefs: [], propRefs: ['visual.props.peony_bouquet'] },
      surface: {},
      light: lighting(wallpaper),
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: wallpaper ? [] : [990] },
      stage: {
        layers,
        signalDrivers: wallpaper ? [] : [
          {
            id: 'transient_stamen_glow', sourceLayerId: PAEONIA_AUDIO.transient, channel: 'audio_transient',
            targetLayerId: HERO, targetParam: 'intensity', gain: 0.28, bias: 0.24,
          },
        ],
      },
    },
  };
  assertValid(FilmDoc, film);
  return film;
}

const WATERLINE = 0.82;
const OCULUS_Y = 0.236;
const ASPECT = 16 / 9;

function conservatoryLight(frame: number, loop: boolean) {
  const phase = TAU * frame / LAST;
  if (loop) return { phase, dawn: 0.62 + 0.34 * cos(phase) };
  // Smooth nocturnal -> twilight -> hushed pre-dawn breath (F974..F989) -> golden dawn bloom (F990..F1024).
  const preDawn = 0.14 + 0.24 * smoothstep(0, 920, frame);
  const hush = 1 - 0.68 * smoothstep(966, 983, frame) * (1 - smoothstep(989, 1002, frame));
  const bloom = 0.68 * smoothstep(989, 1024, frame) - 0.20 * smoothstep(1180, LAST, frame);
  const dawn = clamp01(preDawn * hush + bloom);
  return { phase, dawn };
}

function domeCenterX(film: FilmDoc, frame: number, loop: boolean): number {
  const { phase } = conservatoryLight(frame, loop);
  const cam = evalPerspectiveCamera(resolveFilmFrameState(film, frame).shot.perspectiveCamera!, frame);
  const yaw = Math.atan2(cam.position[0] - cam.target[0], Math.max(0.1, cam.position[2] - cam.target[2]));
  // Camera-coupled gentle parallax so the conservatory arch feels physically locked behind the urn.
  return 0.762 - 0.14 * yaw + (loop ? 0.004 * sin(phase) : 0);
}

/** Analytic Victorian wrought-iron glass dome, dawn sky, diagonal god-rays, and calm water-mirror sill. */
function conservatoryDome(film: FilmDoc, width: number, height: number, frame: number, loop: boolean): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const { phase, dawn } = conservatoryLight(frame, loop);
  const center = domeCenterX(film, frame, loop);
  const aa = 0.85 / height;
  const petals = Array.from({ length: 8 }, (_, j) => [0.077 * cos(TAU * j / 8), 0.077 * sin(TAU * j / 8)]);
  const stroke = (distance: number, halfWidth: number) =>
    1 - smoothstep(halfWidth - aa, halfWidth + aa, Math.abs(distance));

  for (let y = 0; y < height; y++) {
    const screenY = (y + 0.5) / height;
    const water = screenY >= WATERLINE;
    const depth = Math.max(0, (screenY - WATERLINE) / (1 - WATERLINE));
    const sy = water ? WATERLINE - 0.66 * depth : screenY;
    const ripple = water ? (0.0008 + 0.0032 * depth) *
      (sin(depth * 96 - phase * 6) + 0.35 * sin(depth * 192 + phase * 8)) : 0;
    const horizontalGlint = water ? Math.max(0, sin(depth * 240 + phase * 6)) ** 10 : 0;
    for (let x = Math.floor(0.36 * width); x < width; x++) {
      const sx = (x + 0.5) / width + ripple;
      const u = (sx - center) * ASPECT, v = sy - OCULUS_Y;
      const radius = Math.sqrt(u * u + v * v);
      const vaultHeight = Math.min(0, sy - 0.49);
      const vault = Math.sqrt(u * u + 1.42 * vaultHeight * vaultHeight);
      const vaultFrame = Math.max(stroke(vault - 0.531, 0.010), stroke(vault - 0.514, 0.0028),
        stroke(vault - 0.409, 0.0044), stroke(vault - 0.325, 0.003));
      const ribX = u / (0.68 + 0.66 * clamp01(sy + 0.13));
      const ribs = radius > 0.144 && vault < 0.53 ? stroke(ribX - Math.round(ribX / 0.117) * 0.117, 0.0029) : 0;
      const rail = vault < 0.534 ? Math.max(stroke(sy - 0.493, 0.005),
        stroke(sy - 0.505, 0.0022), stroke(sy - 0.688, 0.004), stroke(sy - 0.704, 0.0016)) : 0;
      let rose = Math.max(stroke(radius - 0.144, 0.006), stroke(radius - 0.131, 0.0026), stroke(radius - 0.032, 0.0038));
      if (radius <= 0.145) {
        for (const [cx, cy] of petals) {
          const du = u - cx, dv = v - cy;
          rose = Math.max(rose, stroke(Math.sqrt(du * du + dv * dv) - 0.051, 0.0027));
        }
      }
      const iron = Math.max(vaultFrame, ribs, rail, rose);
      const gasket = stroke(vault - 0.521, 0.0015) + stroke(radius - 0.136, 0.00135);
      const glow = (1 - smoothstep(0.025, 0.65, radius)) ** 2;
      const evening = clamp01(sy * 1.28);
      const panel = 0.91 + 0.11 * cos(Math.round(ribX / 0.117) * 2.17 + Math.floor(sy * 4));
      const haze = (1 - smoothstep(0, 0.42, Math.abs(u + 0.13))) * (0.38 + 0.62 * glow);
      const shaft = v + 0.625 * u;
      const beam = (u < 0.085 ? (1 - smoothstep(-0.2, 0.085, u)) : 0) *
        (0.82 + 0.18 * sin(phase * 2)) * (
          0.63 * (1 - smoothstep(0.012, 0.072, Math.abs(shaft - 0.034))) +
          0.44 * (1 - smoothstep(0.006, 0.036, Math.abs(shaft - 0.113))) +
          0.31 * (1 - smoothstep(0.004, 0.030, Math.abs(shaft + 0.061))));
      const light = dawn * glow * panel;
      const air = beam * (0.18 + 0.82 * dawn);
      const glass = 1 - 0.86 * iron;
      const tooth = ((Math.imul(x ^ Math.imul(y, 0x9e3779b1), 0x85ebca6b) >>> 24) / 255 - 0.5) * 2.0;
      const r = (7 + 20 * evening + 12 * haze + 72 * light) * glass + 106 * air + 13 * gasket * (0.25 + dawn);
      const g = (9 + 14 * evening + 14 * haze + 54 * light) * glass + 78 * air + 10 * gasket * (0.25 + dawn);
      const b = (16 + 15 * evening + 23 * haze + 25 * light) * glass + 44 * air + 8 * gasket * (0.25 + dawn);
      const strength = water ? 0.52 * (1 - 0.55 * depth) : 1;
      const sill = 1 - smoothstep(0.001, 0.007, Math.abs(screenY - WATERLINE));
      const fade = smoothstep(0.361, 0.57, (x + 0.5) / width);
      const lift = horizontalGlint * (0.6 + 6 * dawn * glow) + sill * (4 + 8 * dawn);
      const o = (y * width + x) * 4;
      rgba[o] = Math.round(9 + fade * ((r - 9) * strength + lift + tooth));
      rgba[o + 1] = Math.round(9 + fade * ((g - 9) * strength + lift * 0.78 + tooth));
      rgba[o + 2] = Math.round(12 + fade * ((b - 12) * strength + lift * 0.59 + tooth));
    }
  }
  for (let o = 0; o < rgba.length; o += 4) {
    if (o / 4 % width < Math.floor(0.36 * width)) rgba.set([9, 9, 12], o);
    rgba[o + 3] = 255;
  }
  return rgba;
}

/** Dark masonry framing pilasters + subtle soft-focus circular backlit dust motes strictly inside the sunbeams. */
function conservatoryAtmosphere(width: number, height: number, frame: number, loop: boolean): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const { phase, dawn } = conservatoryLight(frame, loop);
  const scale = height / 1080;
  for (let y = 0; y < Math.ceil(WATERLINE * height); y++) {
    const ny = (y + 0.5) / height;
    const archX = 0.737 + 0.232 * Math.sqrt(1 - Math.min(1, Math.max(0, 0.42 - ny) / 0.48) ** 2);
    const fromX = ny < 0.24 ? 0.47 : 0.925;
    for (let x = Math.floor(fromX * width); x < width; x++) {
      const nx = (x + 0.5) / width;
      const arch = smoothstep(archX - 0.006, archX + 0.003, nx);
      const soffit = (1 - smoothstep(0, 0.115, ny)) * smoothstep(0.47, 0.95, nx);
      const reveal = Math.max(arch, soffit);
      if (reveal <= 0) continue;
      const rim = 1 - smoothstep(0.001, 0.008, Math.abs(nx - archX - 0.008));
      const course = 0.7 + 0.3 * cos(Math.floor(ny * 18) * 2.39996);
      const o = (y * width + x) * 4;
      rgba.set([14 + 16 * rim * course, 11 + 11 * rim * course, 14 + 7 * rim * course,
        Math.round(236 * reveal)], o);
    }
  }
  for (let i = 0; i < 36; i++) {
    const t = phase * (1 + i % 2) + i * 2.39996;
    const seed = (i * 0.61803398875) % 1;
    const x = (0.50 + 0.38 * seed + 0.018 * cos(t)) * width;
    const y = (0.16 + 0.58 * ((i * 0.41421356) % 1) - 0.020 * cos(t) + 0.010 * sin(t)) * height;
    const radius = (1.4 + 4.8 * seed ** 2.5) * scale;
    const flicker = 0.58 + 0.42 * sin(t * 1.5 + i);
    for (let py = Math.max(0, Math.floor(y - radius)); py < Math.min(height, y + radius); py++) {
      for (let px = Math.max(0, Math.floor(x - radius)); px < Math.min(width, x + radius); px++) {
        const dx = (px + 0.5 - x) / radius, dy = (py + 0.5 - y) / radius;
        const alpha = (1 - smoothstep(0.04, 1, dx * dx + dy * dy)) ** 2 * (0.08 + 0.18 * flicker);
        const o = (py * width + px) * 4;
        const cover = Math.round(255 * clamp01(alpha * (0.20 + 0.80 * dawn)));
        if (cover > rgba[o + 3]) rgba.set([230, 196, 144, cover], o);
      }
    }
  }
  return rgba;
}

/** Soft foreground volumetric dawn sunbeam veil tying the 3D peonies physically into the glasshouse light. */
function dawnLightVeil(film: FilmDoc, width: number, height: number, frame: number, loop: boolean): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const { phase, dawn } = conservatoryLight(frame, loop);
  const center = domeCenterX(film, frame, loop);
  const gain = 0.04 + 0.24 * dawn;
  const xStart = Math.floor(0.42 * width);
  const yEnd = Math.ceil(WATERLINE * height);
  for (let y = 0; y < yEnd; y++) {
    const sy = (y + 0.5) / height;
    const v = sy - OCULUS_Y;
    for (let x = xStart; x < width; x++) {
      const sx = (x + 0.5) / width;
      const u = (sx - center) * ASPECT;
      if (u >= 0.09) continue;
      const shaft = v + 0.625 * u;
      const beam = (1 - smoothstep(-0.22, 0.09, u)) * (0.85 + 0.15 * sin(phase * 2)) * (
        0.58 * (1 - smoothstep(0.014, 0.082, Math.abs(shaft - 0.034))) +
        0.38 * (1 - smoothstep(0.008, 0.045, Math.abs(shaft - 0.113))));
      const fade = smoothstep(0.42, 0.56, sx) * (1 - smoothstep(0.68, WATERLINE, sy));
      const a = clamp01(beam * fade * gain);
      if (a < 0.004) continue;
      const o = (y * width + x) * 4;
      rgba[o] = 248;
      rgba[o + 1] = 212;
      rgba[o + 2] = 156;
      rgba[o + 3] = Math.round(255 * a);
    }
  }
  return rgba;
}

function plateRule(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const scale = width / 1920;
  const hairline = Math.max(1, Math.round(scale));
  const x0 = Math.round(0.103 * width);
  const x1 = Math.round(0.274 * width);
  for (const ny of [0.450, 0.500]) {
    const y0 = Math.round(ny * height);
    for (let row = y0; row < y0 + hairline && row < height; row++) {
      for (let col = x0; col < x1 && col < width; col++) {
        rgba.set([125, 119, 130, 190], (row * width + col) * 4);
      }
    }
  }
  return rgba;
}

function colophon(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  p4.stampSeal(rgba, width, height, 0.082 * width, 0.85 * height, 0.0122 * width, -0.045, 0, 71);
  for (let i = 0; i < rgba.length; i += 4) {
    if (!rgba[i]) continue;
    const alpha = Math.round(255 * rgba[i] / p4.VERMILION[0]);
    rgba.set([214, 54, 31, alpha], i);
  }
  renderDeterministicText(rgba, width, height, 'SAKUGRA ATELIER · ZERO-AI', {
    x: width * 0.102, y: height * 0.85 - 5 * width / 1920,
    face: 'editorial_mono', sizePx: 10 * width / 1920, colorHex: PEWTER,
  });
  return rgba;
}

function plateSources(film: FilmDoc, width: number, height: number): Readonly<Record<string, DecodedPlateSource>> {
  const layers = film.lanes.stage!.layers;
  const loop = film.lanes.shots[0].id === 'conservatory_wallpaper';
  const sources: Record<string, DecodedPlateSource> = {};
  let seal: Uint8Array | undefined;
  let rule: Uint8Array | undefined;

  for (const layer of layers) {
    if (layer.kind !== 'photo_plate' && layer.kind !== 'video_plate') continue;
    const { inputSha256, ai_generated_pixels } = layer.plate;
    const identity = { inputSha256, ai_generated_pixels, width, height };
    switch (layer.id) {
      case 'conservatory_dome':
        sources[layer.id] = { ...identity, kind: 'video_plate', frameAt: (index) => conservatoryDome(film, width, height, index, loop) };
        break;
      case 'conservatory_atmosphere_back':
        sources[layer.id] = { ...identity, kind: 'video_plate', frameAt: (index) => conservatoryAtmosphere(width, height, index, loop) };
        break;
      case 'dawn_light_veil':
        sources[layer.id] = { ...identity, kind: 'video_plate', frameAt: (index) => dawnLightVeil(film, width, height, index, loop) };
        break;
      case 'peony_material_underpainting':
        sources[layer.id] = {
          ...identity, kind: 'video_plate',
          frameAt: (frame) => {
            const state = resolveFilmFrameState(film, frame);
            const gbuffer = renderFilmVaultSource(loop ? `${MACRO}_loop` : MACRO, state, width, height)!;
            const rig = evaluateLightRigAtFrame(film.lanes.light!, frame);
            return shadePaeoniaMaterials(gbuffer, rig, PAEONIA_MATERIALS, frame, WATERLINE);
          },
        };
        break;
      case 'plate_rule':
        sources[layer.id] = { ...identity, kind: 'photo_plate', rgba: rule ??= plateRule(width, height) };
        break;
      case 'colophon_seal':
        sources[layer.id] = { ...identity, kind: 'video_plate', frameAt: () => seal ??= colophon(width, height) };
        break;
    }
  }
  return sources;
}

export function buildPaeoniaPlates(width: number, height: number, opts: Omit<PaeoniaFilmOptions, 'width' | 'height'> = {}) {
  return plateSources(buildPaeoniaTenebraeFilmDoc({ ...opts, width, height }), width, height);
}

let lastRender: {
  key: string; film: FilmDoc; plates: Readonly<Record<string, DecodedPlateSource>>;
} | undefined;

export function renderPaeoniaFrame(frame: number, opts: PaeoniaRenderOptions = {}) {
  const { width, height } = dimensions(opts);
  const key = `${width}x${height}:${opts.mode ?? 'film'}:${opts.disableAccents === true}`;
  if (lastRender?.key !== key) {
    const film = buildPaeoniaTenebraeFilmDoc({ ...opts, width, height });
    lastRender = { key, film, plates: plateSources(film, width, height) };
  }
  const { film, plates } = lastRender;
  const sample = opts.mode === 'wallpaper' && frame === LAST ? 0 : frame;
  const rendered = renderDeclarativeAlchemyFrame(stageInCameraSpace(film, sample), sample, {
    width, height, pixelsPerUnit: pixelsPerUnit(height), backgroundHex: VOID,
    platesByLayerId: plates, audioEnvelopes: opts.audioEnvelopes,
  });
  return { ...rendered, state: resolveFilmFrameState(film, frame) };
}

export function measurePaeoniaNegativeSpace({ width, height, rgba }: Image) {
  let negativePixels = 0;
  let leftBlackPixels = 0;
  const leftWidth = Math.floor(width * 0.36);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const r = Math.abs(rgba[i] - 9), g = Math.abs(rgba[i + 1] - 9), b = Math.abs(rgba[i + 2] - 12);
      if (Math.max(r, g, b) <= 24) negativePixels++;
      if (x < leftWidth && r === 0 && g === 0 && b === 0 && rgba[i + 3] === 255) leftBlackPixels++;
    }
  }
  return {
    negativeSpacePct: 100 * negativePixels / (width * height),
    left36BlackPct: leftWidth ? 100 * leftBlackPixels / (leftWidth * height) : 0,
  };
}
