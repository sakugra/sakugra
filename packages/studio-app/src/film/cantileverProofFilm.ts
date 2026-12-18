/**
 * CANTILEVER-01 Declarative FilmDoc & Reusable Spatial-Stage Plate Builder.
 *
 * Debuts Sakugra's 4 reusable Spatial Growth & Telemetry systems (`spatialGrowth`,
 * `cameraTrackImport`, `voxelSceneRenderer`, `spatialTelemetryHud`) on an original
 * Brutalist Architectural Cantilever eruption over a rain-slicked dusk concrete plaza.
 *
 * Supports swapping the stylized 3D backdrop for any real `PhotoPlate` / `VideoPlate`
 * plus an imported Blender 5.3 camera-track JSON without changing a single growth or HUD rule.
 */
import {
  FILM_SCHEMA_VERSION, FilmDoc, SAMPLE_RATE, SAMPLES_PER_FRAME, TAU, assertValid, clamp01, cos,
  sha256Hex, sin, smoothstep, utf8,
  type FilmShot, type KeyframeCurve, type PerspectiveCameraSpec, type StageLayerSpec, type Transform3DSpec, type Vec3,
} from '@sakugra/contracts';
import { buildAssetPullSheet } from '@sakugra/asset-vault';
import {
  ARCHITECTURAL_TELEMETRY_PALETTE,
  BLUEPRINT_MINERAL_PALETTE,
  BRUTALIST_COPPERPLATE_PALETTE,
  buildCurvedArcCamera,
  evalPerspectiveCamera,
  evaluateSpatialGrowth,
  generateSpatialGrowth,
  importBlenderCameraTrack,
  renderBrutalistPlazaBackdrop,
  renderSpatialScene,
  renderSpatialTelemetryHud,
  stageCameraBasis,
  stageCameraFrame,
  type BlenderCameraTrackJson,
  type DecodedPlateSource,
  type SpatialArchetype,
  type SpatialGrowthGraph,
} from '@sakugra/pixel-renderer';
import {
  CANTILEVER_AUDIO,
  CANTILEVER_CLIMAX_FRAME,
  CANTILEVER_DURATION_FRAMES,
  CANTILEVER_FPS,
  CANTILEVER_VACUUM_FRAMES,
} from './cantileverProofScore.ts';

export const CANTILEVER_SIZE = { width: 1280, height: 720 } as const;
export const CANTILEVER_BACKGROUND = '0B0E17';
export type CantileverTakeMode = 'take_a_brutalist' | 'take_b_blueprint';

export interface CantileverFilmOptions {
  readonly mode?: CantileverTakeMode;
  readonly archetype?: SpatialArchetype;
  readonly seed?: number;
  /** Optional Blender 5.3 camera-track JSON overriding the default curved orbital camera. */
  readonly cameraTrack?: BlenderCameraTrackJson;
  /** Optional real-world PhotoPlate or VideoPlate backdrop (replaces stylized dusk concrete plaza). */
  readonly customBackdrop?: (frame: number, width: number, height: number) => Uint8Array | null | undefined;
}

export const CANTILEVER_TIMELINE = {
  fps: CANTILEVER_FPS,
  durationFrames: CANTILEVER_DURATION_FRAMES,
  climaxFrame: CANTILEVER_CLIMAX_FRAME,
  vacuumStartFrame: CANTILEVER_CLIMAX_FRAME - CANTILEVER_VACUUM_FRAMES,
  shots: {
    anchor_survey: { id: 'anchor_survey', from: 0, to: 179 },
    cantilever_eruption: { id: 'cantilever_eruption', from: 180, to: 419 },
    stress_climax_lock: { id: 'stress_climax_lock', from: 420, to: 569 },
    monolith_settle: { id: 'monolith_settle', from: 570, to: 719 },
  },
} as const;

const FOV = 40;
const DISTANCE = 8.4;
const halfFov = FOV * TAU / 720;
const TAN_HALF_FOV = sin(halfFov) / cos(halfFov);
const FRAME_HEIGHT = 2 * DISTANCE * TAN_HALF_FOV;
const ASPECT = CANTILEVER_SIZE.width / CANTILEVER_SIZE.height;
const AXES = ['x', 'y', 'z'] as const;

const foley = buildAssetPullSheet([{ need: 'foley:landing_thump' }, { need: 'impact:sub_drop' }]);

export const cantileverPixelsPerUnit = (height: number) => height / FRAME_HEIGHT;

/** Continuous C2 curved camera arc spanning the entire 720-frame film (zero mid-motion kinks). */
export function buildDefaultCantileverCameras(): readonly PerspectiveCameraSpec[] {
  const fullArc = buildCurvedArcCamera([
    { frame: 0, position: [-2.4, 1.35, 9.6], target: [-0.2, 1.65, 0.0], fovDeg: 40 },
    { frame: 180, position: [-0.8, 1.95, 8.7], target: [0.0, 2.15, 0.0], fovDeg: 40 },
    { frame: 420, position: [2.8, 2.55, 8.1], target: [0.1, 2.55, 0.0], fovDeg: 41 },
    { frame: 570, position: [1.3, 1.68, 9.1], target: [0.0, 2.35, 0.0], fovDeg: 40 },
    { frame: 719, position: [0.4, 1.55, 9.5], target: [0.0, 2.30, 0.0], fovDeg: 39 },
  ], 0, CANTILEVER_DURATION_FRAMES - 1, 6);

  return Object.values(CANTILEVER_TIMELINE.shots).map(() => structuredClone(fullArc));
}

function positionTracks(from: number, positions: readonly Vec3[]): Record<string, KeyframeCurve[]> {
  return Object.fromEntries(AXES.map((axis, i) => [
    `position.${axis}`, positions.map((p, j) => ({ frame: from + j, value: p[i] })),
  ]));
}

function screenPlaneForCamera(camera: PerspectiveCameraSpec, depth: number): Transform3DSpec {
  const positions = Array.from({ length: CANTILEVER_DURATION_FRAMES }, (_, frame): Vec3 => {
    const cam = evalPerspectiveCamera(camera, frame);
    const { forward } = stageCameraBasis(cam);
    return [
      cam.position[0] + forward[0] * depth,
      cam.position[1] + forward[1] * depth,
      cam.position[2] + forward[2] * depth,
    ];
  });
  const scale = depth / DISTANCE;
  return { position: positions[0], autoOrient: 'camera', scale: [scale, scale, 1], tracks: positionTracks(0, positions) };
}

/** Smooth architectural growth progression with a crisp pause during vacuum and crowning lock snap at frame 480. */
export function cantileverGrowthAtFrame(frame: number): number {
  const f = Math.max(0, Math.min(CANTILEVER_DURATION_FRAMES - 1, frame));
  if (f < 180) {
    // Anchor pads + primary twin pylons erupt cleanly
    return 0.02 + 0.30 * smoothstep(8, 176, f);
  }
  if (f < 472) {
    // Cantilever wings, sky-bridge, east truss, and main crown beam surge across the sky before vacuum
    return 0.32 + 0.56 * smoothstep(180, 468, f);
  }
  if (f < CANTILEVER_CLIMAX_FRAME) {
    // Vacuum held tension: frozen right before final crown tension tips lock in
    return 0.88;
  }
  // Frame 480 climax detonation snaps the crowning tension ribs & counterweight to 1.00 within 10 frames!
  return 0.88 + 0.12 * smoothstep(CANTILEVER_CLIMAX_FRAME, CANTILEVER_CLIMAX_FRAME + 10, f);
}

const STAGE_PLATE_ID = 'spatial_cantilever_stage';
const STAGE_PLATE_PATH = 'visual.vfx.spatial_cantilever_stage';

export interface CantileverPlateRenderContext {
  readonly width: number;
  readonly height: number;
  readonly mode: CantileverTakeMode;
  readonly archetype: SpatialArchetype;
  readonly seed: number;
  readonly camera: PerspectiveCameraSpec;
  readonly groundY: number;
  readonly graph: SpatialGrowthGraph;
  readonly beatEnvelope?: Float64Array;
  readonly lockEnvelope?: Float64Array;
  readonly customBackdrop?: (frame: number, width: number, height: number) => Uint8Array | null | undefined;
}

export function renderCantileverCompositeFrame(
  ctx: CantileverPlateRenderContext,
  frame: number,
): { rgba: Uint8Array; subjectMask: Uint8Array } {
  const { width, height, mode, camera, groundY, graph } = ctx;
  const beat01 = ctx.beatEnvelope?.[frame] ?? 0;
  const lock01 = ctx.lockEnvelope?.[frame] ?? (frame >= CANTILEVER_CLIMAX_FRAME && frame < CANTILEVER_CLIMAX_FRAME + 24
    ? (1 - (frame - CANTILEVER_CLIMAX_FRAME) / 24) ** 2
    : 0);

  // Subtle architectural camera micro-impulse strictly on the climax lock impact (damped within 14 frames)
  const aspect = width / height;
  const camFrame = stageCameraFrame(camera, frame, aspect);
  const growth01 = cantileverGrowthAtFrame(frame);
  const growth = evaluateSpatialGrowth(graph, growth01, beat01, lock01);

  const customBg = ctx.customBackdrop?.(frame, width, height);
  const backdropRgba = customBg ?? renderBrutalistPlazaBackdrop({
    width,
    height,
    camera: camFrame,
    frame,
    groundY,
    pulse01: beat01,
    lock01,
  });

  const palette = mode === 'take_b_blueprint' ? BLUEPRINT_MINERAL_PALETTE : BRUTALIST_COPPERPLATE_PALETTE;
  const scene = renderSpatialScene({
    width,
    height,
    camera: camFrame,
    growth,
    backdropRgba,
    groundY,
    palette,
    beatPulse01: beat01,
    lockPulse01: lock01,
    enableShadows: true,
    enableReflections: true,
    enableBloom: true,
  });

  const title = mode === 'take_b_blueprint'
    ? `SAKUGRA SPATIAL // ${ctx.archetype.toUpperCase()} [TAKE B]`
    : `SAKUGRA SPATIAL // CANTILEVER-01`;

  renderSpatialTelemetryHud({
    width,
    height,
    camera: camFrame,
    growth,
    frame,
    beatPulse01: beat01,
    lockPulse01: lock01,
    title,
    palette: mode === 'take_b_blueprint'
      ? {
          ...ARCHITECTURAL_TELEMETRY_PALETTE,
          boxWire: [82, 212, 238],
          badgeBg: [82, 212, 238],
          boxWireAlert: [238, 176, 58],
        }
      : ARCHITECTURAL_TELEMETRY_PALETTE,
    targetRgba: scene.rgba,
  });

  return { rgba: scene.rgba, subjectMask: scene.subjectMask };
}

export function resolveCantileverCameraAndGraph(opts?: CantileverFilmOptions): {
  mode: CantileverTakeMode;
  archetype: SpatialArchetype;
  seed: number;
  camera: PerspectiveCameraSpec;
  groundY: number;
  graph: SpatialGrowthGraph;
} {
  const mode = opts?.mode ?? 'take_a_brutalist';
  const archetype = opts?.archetype ?? (mode === 'take_b_blueprint' ? 'crystal_lattice' : 'cantilever_scaffold');
  const seed = opts?.seed ?? (mode === 'take_b_blueprint' ? 709 : 401);
  const imported = opts?.cameraTrack ? importBlenderCameraTrack(opts.cameraTrack) : null;
  const camera = imported?.camera ?? buildDefaultCantileverCameras()[0];
  const groundY = imported?.groundPlaneY ?? 0;
  const graph = generateSpatialGrowth({ archetype, seed, groundY, scale: 1, density: 1 });
  return { mode, archetype, seed, camera, groundY, graph };
}

export function cantileverPlateDigest(mode: CantileverTakeMode, archetype: SpatialArchetype, seed: number): string {
  return sha256Hex(utf8(`${STAGE_PLATE_PATH}/${mode}/${archetype}/${seed}/v1`));
}

type VideoPlate = Extract<DecodedPlateSource, { kind: 'video_plate' }>;

export function cantileverProofPlateSources(
  opts: CantileverFilmOptions & {
    width?: number;
    height?: number;
    beatEnvelope?: Float64Array;
    lockEnvelope?: Float64Array;
  } = {},
): Record<string, VideoPlate> {
  const width = opts.width ?? CANTILEVER_SIZE.width;
  const height = opts.height ?? CANTILEVER_SIZE.height;
  const resolved = resolveCantileverCameraAndGraph(opts);
  const ctx: CantileverPlateRenderContext = {
    width,
    height,
    ...resolved,
    beatEnvelope: opts.beatEnvelope,
    lockEnvelope: opts.lockEnvelope,
    customBackdrop: opts.customBackdrop,
  };
  return {
    [STAGE_PLATE_ID]: {
      kind: 'video_plate',
      width,
      height,
      worldWidth: FRAME_HEIGHT * ASPECT,
      worldHeight: FRAME_HEIGHT,
      filter: 'nearest',
      ai_generated_pixels: 0,
      inputSha256: cantileverPlateDigest(resolved.mode, resolved.archetype, resolved.seed),
      frameAt: (frame) => (
        Number.isInteger(frame) && frame >= 0 && frame < CANTILEVER_DURATION_FRAMES
          ? renderCantileverCompositeFrame(ctx, frame).rgba
          : undefined
      ),
    },
  };
}

export function buildCantileverProofFilmDoc(opts?: CantileverFilmOptions): FilmDoc {
  const resolved = resolveCantileverCameraAndGraph(opts);
  const heroCartridge = resolved.mode === 'take_b_blueprint' ? 'cad_cutaway' : 'affine_vertex_wobble';

  const shots: FilmShot[] = Object.values(CANTILEVER_TIMELINE.shots).map(({ id, from, to }) => {
    const perspectiveCamera = structuredClone(resolved.camera);
    const { position, target, fovDeg } = perspectiveCamera;
    return {
      id,
      fromFrame: from,
      toFrame: to,
      cartridgeId: heroCartridge,
      transition: 'HARD_CUT',
      perspectiveCamera,
      camera: {
        id: 'cantilever_stage_camera',
        name: 'Cantilever-01 spatial stage camera',
        position,
        target,
        fov: fovDeg,
        handheldShake: 0,
        rollDeg: 0,
      },
    };
  });

  const digest = cantileverPlateDigest(resolved.mode, resolved.archetype, resolved.seed);
  const layers: StageLayerSpec[] = [
    {
      id: STAGE_PLATE_ID,
      kind: 'video_plate',
      zIndex: 0,
      transform: screenPlaneForCamera(resolved.camera, DISTANCE),
      plate: {
        path: STAGE_PLATE_PATH,
        inputSha256: digest,
        ai_generated_pixels: 0,
        keyMode: 'none',
        fps: CANTILEVER_FPS,
        startFrame: 0,
      },
    },
  ];

  const [thump, sub] = foley.vault_hits;
  const doc: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: {
      slug: `cantilever-01-${resolved.mode.replaceAll('_', '-')}`,
      title: 'CANTILEVER-01 BRUTALIST SPATIAL GROWTH',
      fps: CANTILEVER_FPS,
      aspect: '16:9',
      durationFrames: CANTILEVER_DURATION_FRAMES,
    },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    output: { ...CANTILEVER_SIZE, fps: CANTILEVER_FPS },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      surface: {},
      light: {
        key: [{ frame: 0, position: [4.6, 8.2, 3.4], colorHex: 'FFCCA8', intensity: 1.3 }],
        fill: [{ frame: 0, position: [-4.2, 3.0, 4.0], colorHex: '5880B8', intensity: 0.45 }],
        rim: [{ frame: 0, position: [-2.0, 5.2, -6.0], colorHex: 'A4CAFF', intensity: 1.8 }],
      },
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: {
        foleyCues: [
          { id: 'climax-lock-thump', frame: CANTILEVER_CLIMAX_FRAME, cueRef: thump.assetId },
          { id: 'climax-lock-sub', frame: CANTILEVER_CLIMAX_FRAME, cueRef: sub.assetId },
        ],
        duckHitPoints: [CANTILEVER_CLIMAX_FRAME],
        impactHitPoints: [CANTILEVER_CLIMAX_FRAME],
      },
      stage: {
        layers,
        signalDrivers: [
          {
            id: 'cantilever-beat-pulse',
            sourceLayerId: CANTILEVER_AUDIO.beat,
            channel: 'audio_transient',
            targetLayerId: STAGE_PLATE_ID,
            targetParam: 'optic_pulse',
            gain: 0.025,
          },
          {
            id: 'cantilever-lock-pulse',
            sourceLayerId: CANTILEVER_AUDIO.lock,
            channel: 'audio_transient',
            targetLayerId: STAGE_PLATE_ID,
            targetParam: 'optic_pulse',
            gain: 0.05,
          },
        ],
      },
    },
  };
  assertValid(FilmDoc, doc);
  return doc;
}
