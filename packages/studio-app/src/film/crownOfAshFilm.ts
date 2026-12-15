/**
 * CROWN OF ASH — Act II Obsidian Chrome Monolith declarative FilmDoc builder.
 * 4 stages across 900 frames (15.000 s @ 60 fps, 128 BPM = 8 bars / 2-bar phrases = 225 frames each):
 *   Stage 1 (0..224):   Magnetic slam assembly around liquid-chrome singularity core
 *   Stage 2 (225..449): Low-angle sea skim + 3 levitating monolith tiers
 *   Stage 3 (450..674): Tight macro orbit + spinning horizontal turbine + cyan surge
 *   Stage 4 (675..899): Neon X-ray contour scan + core breach dive + vacuum collapse (891..899)
 */
import {
  FILM_SCHEMA_VERSION, FilmDoc, PI, SAMPLE_RATE, SAMPLES_PER_FRAME, TAU, assertValid, cos, pow, sin,
  type FilmShot, type PerspectiveCameraSpec, type StageLayerSpec,
} from '@sakugra/contracts';
import type { DeclarativeAlchemyOptions } from './alchemyPipeline.ts';
import type { SignalAudioEnvelopes } from './signalCoupling.ts';

export const CROWN_OF_ASH_SIZE = { width: 1080, height: 1920 } as const;
export const CROWN_OF_ASH_BACKGROUND = '06070C';
export const CROWN_OF_ASH_FPS = 60;
export const CROWN_OF_ASH_BPM = 128;
export const CROWN_OF_ASH_ACT2_FRAMES = 900;

const FOV = 38;
const DISTANCE = 5.2;
const HALF_FOV = (FOV * PI) / 360;
const FRAME_HEIGHT = (2 * DISTANCE * sin(HALF_FOV)) / cos(HALF_FOV);

export const crownOfAshPixelsPerUnit = (height: number): number => height / FRAME_HEIGHT;

const STAGE_CAMERA: PerspectiveCameraSpec = {
  position: [0, 0, DISTANCE],
  target: [0, 0, 0],
  fovDeg: FOV,
  near: 0.05,
  far: 30,
};

export interface CrownOfAshFilmOptions {
  readonly width?: number;
  readonly height?: number;
  readonly marchWidth?: number;
  readonly marchHeight?: number;
  readonly startFrame?: number;
  readonly enableXrayScan?: boolean;
}

/** Deterministic 128 BPM synthetic audio envelopes for Act II when no external WAV envelope is supplied. */
export function crownOfAshSyntheticEnvelopes(
  durationFrames = CROWN_OF_ASH_ACT2_FRAMES,
  bpm = CROWN_OF_ASH_BPM,
  fps = CROWN_OF_ASH_FPS,
): SignalAudioEnvelopes {
  const beatFrames = (60 / bpm) * fps;
  const frameRms = new Float32Array(durationFrames);
  const frameTransient = new Float32Array(durationFrames);
  const bassRms = new Float32Array(durationFrames);

  for (let f = 0; f < durationFrames; f++) {
    const beatPos = (f % beatFrames) / beatFrames;
    const kick = pow(1 - beatPos, 4.2);
    const bass = 0.42 + 0.52 * pow(1 - beatPos, 2.1);
    const barEnv = 0.55 + 0.35 * (0.5 + 0.5 * sin((TAU * f) / (beatFrames * 4)));
    frameTransient[f] = kick;
    frameRms[f] = barEnv;
    bassRms[f] = bass;
  }

  return {
    music: { frameRms, frameTransient },
    kick: { frameTransient },
    bass: { frameRms: bassRms },
  };
}

export function crownOfAshOptions(opts?: {
  scale?: number;
  width?: number;
  height?: number;
  audioEnvelopes?: SignalAudioEnvelopes;
}): DeclarativeAlchemyOptions {
  const scale = opts?.scale ?? 1;
  const width = opts?.width ?? Math.max(2, Math.round((CROWN_OF_ASH_SIZE.width * scale) / 2) * 2);
  const height = opts?.height ?? Math.max(2, Math.round((CROWN_OF_ASH_SIZE.height * scale) / 2) * 2);
  return {
    width,
    height,
    pixelsPerUnit: crownOfAshPixelsPerUnit(height),
    backgroundHex: CROWN_OF_ASH_BACKGROUND,
    audioEnvelopes: opts?.audioEnvelopes ?? crownOfAshSyntheticEnvelopes(),
  };
}

export function buildCrownOfAshFilmDoc(opts?: CrownOfAshFilmOptions): FilmDoc {
  const width = opts?.width ?? CROWN_OF_ASH_SIZE.width;
  const height = opts?.height ?? CROWN_OF_ASH_SIZE.height;
  const marchWidth = opts?.marchWidth ?? Math.min(width, 540);
  const marchHeight = opts?.marchHeight ?? Math.min(height, 960);
  const startFrame = opts?.startFrame ?? 0;

  const cameraMeta = {
    id: 'crown_of_ash_camera',
    name: 'Crown of Ash Act II stage camera',
    position: STAGE_CAMERA.position,
    target: STAGE_CAMERA.target,
    fov: STAGE_CAMERA.fovDeg,
    handheldShake: 0,
    rollDeg: 0,
  };

  const shots: FilmShot[] = [
    { id: 'act2_stage1_slam', fromFrame: 0, toFrame: 224, cartridgeId: 'chiaroscuro_statue', transition: 'HARD_CUT', perspectiveCamera: STAGE_CAMERA, camera: cameraMeta },
    { id: 'act2_stage2_levitate', fromFrame: 225, toFrame: 449, cartridgeId: 'chiaroscuro_statue', transition: 'HARD_CUT', perspectiveCamera: STAGE_CAMERA, camera: cameraMeta },
    { id: 'act2_stage3_turbine', fromFrame: 450, toFrame: 674, cartridgeId: 'chiaroscuro_statue', transition: 'HARD_CUT', perspectiveCamera: STAGE_CAMERA, camera: cameraMeta },
    { id: 'act2_stage4_xray', fromFrame: 675, toFrame: 899, cartridgeId: 'chiaroscuro_statue', transition: 'HARD_CUT', perspectiveCamera: STAGE_CAMERA, camera: cameraMeta },
  ];

  const layers: StageLayerSpec[] = [
    {
      id: 'act2_obsidian_monolith',
      kind: 'sdf_march',
      zIndex: 0,
      scene: 'crown_of_ash_monolith',
      bpm: CROWN_OF_ASH_BPM,
      startFrame,
      marchWidth,
      marchHeight,
      audioLayerId: 'music',
      enableXrayScan: opts?.enableXrayScan ?? true,
      transform: { position: [0, 0, 0], autoOrient: 'camera' },
    },
  ];

  const doc: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: {
      slug: 'crown-of-ash-act2-monolith',
      title: 'CROWN OF ASH · ACT II MONOLITH',
      fps: CROWN_OF_ASH_FPS,
      aspect: '9:16',
      durationFrames: CROWN_OF_ASH_ACT2_FRAMES,
      bpm: CROWN_OF_ASH_BPM,
    },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    output: { width, height, fps: CROWN_OF_ASH_FPS },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: {
        foleyCues: [],
        duckHitPoints: [0, 225, 450, 675],
        impactHitPoints: [0, 225, 450, 675],
      },
      stage: { layers },
    },
  };
  assertValid(FilmDoc, doc);
  return doc;
}
