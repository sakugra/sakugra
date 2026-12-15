import {
  FILM_SCHEMA_VERSION, FilmDoc, SAMPLE_RATE, SAMPLES_PER_FRAME, assertValid, cos, sha256Hex, sin, smoothstep,
  type FilmShot, type KeyframeCurve, type PerspectiveCameraSpec, type StageLayerSpec, type Transform3DSpec,
} from '@sakugra/contracts';
import { evalPerspectiveCamera, stageCameraBasis, type DecodedPlateSource } from '@sakugra/pixel-renderer';
import { DRILL_CLUTCH_CLICK_FRAMES, DRILL_CHUCK_CLICK_FRAMES, evalDrillKinematics } from '../../../asset-vault/src/p6/cordlessDrillKinematics.ts';
import { DRILL_TIMELINE } from '../../../asset-vault/src/p6/mechanicalTypes.ts';

export const DRILL_SIZE = { width: 1080, height: 1920 } as const;
export const DRILL_BACKGROUND = '0B0E14';
export const DRILL_AUDIO = { music: 'music', motor: 'motor', clutch: 'clutch' } as const;
export type DrillTakeMode = 'take_a_pixel' | 'take_b_blueprint';

// D20 is registered as cad_cutaway and renders through the cad_blueprint_iso kernel.
const HERO = { take_a_pixel: 'affine_vertex_wobble', take_b_blueprint: 'cad_cutaway' } as const;
const ACCENT = 'technical_xray_4pass';
const INTERNALS = 'cordless_drill_internals';
const SHELL = 'cordless_drill_shell';
const { shots: timeline, fps, durationFrames, climaxSlipStartFrame: slip } = DRILL_TIMELINE;
const FOV = 38;
const REFERENCE_DEPTH = 6.8;
const FRAME_HEIGHT = 2 * REFERENCE_DEPTH * Math.tan(FOV * Math.PI / 360);
const AXES = ['x', 'y', 'z'] as const;
type Vec3 = [number, number, number];

export const drillTeardownPixelsPerUnit = (height: number) => height / FRAME_HEIGHT;

type PhotoPlate = Extract<DecodedPlateSource, { kind: 'photo_plate' }>;
let backdrop: PhotoPlate | undefined;

function gridPlate(): PhotoPlate {
  if (backdrop) return backdrop;
  const { width, height } = DRILL_SIZE;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const row = y % 120;
      const column = x % 120;
      const tick = (column === 0 && row < 8) || (row === 0 && column < 8);
      const major = (x - 60) % 120 === 0 || (y - 60) % 120 === 0;
      const minor = x % 24 === 0 || y % 24 === 0;
      const shade = tick ? 15 : major ? 9 : minor ? 4 : 0;
      const offset = (y * width + x) * 4;
      rgba[offset] = 0x0b + shade;
      rgba[offset + 1] = 0x0e + shade;
      rgba[offset + 2] = 0x14 + 2 * shade;
      rgba[offset + 3] = 255;
    }
  }
  backdrop = { kind: 'photo_plate', width, height, rgba, inputSha256: sha256Hex(rgba), ai_generated_pixels: 0 };
  return backdrop;
}

export function drillTeardownPlateSources(): Readonly<Record<string, PhotoPlate>> {
  const grid = gridPlate();
  return { backdrop_grid: { ...grid, rgba: grid.rgba.slice() } };
}

interface ShotMove {
  target: Vec3;
  yaw: [number, number];
  pitch: [number, number];
  distance: [number, number];
  hold?: number;
}

const MOVES: Record<keyof typeof timeline, ShotMove> = {
  hook: { target: [0.14, -0.67, 0], yaw: [-0.48, -0.17], pitch: [-0.13, 0.07], distance: [7.6, 6.8] },
  motor: { target: [-0.78, 0, 0], yaw: [-0.43, -0.15], pitch: [0.22, 0.10], distance: [4.1, 2.9] },
  planetary: { target: [-0.21, 0, 0], yaw: [-0.18, 0.19], pitch: [0.13, 0.29], distance: [3.7, 2.65] },
  clutch: { target: [0.24, 0, 0], yaw: [0.30, 0.12], pitch: [0.25, 0.09], distance: [3.6, 2.45] },
  chuck: { target: [0.78, 0, 0], yaw: [0.22, 0.53], pitch: [0.18, 0.08], distance: [3.7, 2.85] },
  power: { target: [-0.58, -1.20, 0], yaw: [0.20, -0.23], pitch: [0.19, 0.03], distance: [4.5, 3.35] },
  settle: { target: [0.14, -0.67, 0], yaw: [0.33, 0.10], pitch: [0.16, 0.08], distance: [7.4, 6.8], hold: 12 },
};

function positionTracks(from: number, positions: readonly Vec3[]): Record<string, KeyframeCurve[]> {
  return Object.fromEntries(AXES.map((axis, i) => [
    `position.${axis}`, positions.map((p, j) => ({ frame: from + j, value: p[i] })),
  ]));
}

function orbitCamera(from: number, to: number, move: ShotMove): PerspectiveCameraSpec {
  const { target, hold = 4 } = move;
  const landing = to - hold + 1;
  const positions = Array.from({ length: landing - from + 1 }, (_, index): Vec3 => {
    const t = smoothstep(from, landing, from + index);
    const at = ([a, b]: [number, number]) => a + (b - a) * t;
    const yaw = at(move.yaw);
    const pitch = at(move.pitch);
    const distance = at(move.distance);
    return [
      target[0] + distance * sin(yaw) * cos(pitch),
      target[1] + distance * sin(pitch),
      target[2] + distance * cos(yaw) * cos(pitch),
    ];
  });
  return { position: positions[0], target: [...target], fovDeg: FOV, near: 0.05, far: 60, tracks: positionTracks(from, positions) };
}

/** Centre a screen plane on the optical axis and use its anchor to place artwork vertically. */
function screenPlane(
  cameras: readonly PerspectiveCameraSpec[], depth: number, yPx: number,
  from = 0, to = durationFrames - 1, widthScale = 1,
): Transform3DSpec {
  const positions = cameras.slice(from, to + 1).map((camera, index): Vec3 => {
    const frame = from + index;
    const resolved = evalPerspectiveCamera(camera, frame);
    const { forward } = stageCameraBasis(resolved);
    return [
      resolved.position[0] + forward[0] * depth,
      resolved.position[1] + forward[1] * depth,
      resolved.position[2] + forward[2] * depth,
    ];
  });
  const scale = depth / REFERENCE_DEPTH;
  return {
    position: positions[0], autoOrient: 'camera',
    scale: [scale * widthScale, scale, 1],
    anchor: [0, (yPx - DRILL_SIZE.height / 2) / drillTeardownPixelsPerUnit(DRILL_SIZE.height), 0],
    tracks: positionTracks(from, positions),
  };
}

const CALLOUTS = [
  ['hook', timeline.hook.from, timeline.hook.to, '15,360 RPM: FASTER THAN AN F1 ENGINE'],
  ['motor', timeline.motor.from, timeline.motor.to, '01 MOTOR: COILS PULL MAGNETS'],
  ['planetary', timeline.planetary.from, timeline.planetary.to, '02 PLANETARY GEARS: 16X TORQUE'],
  ['clutch', timeline.clutch.from, slip - 1, '03 CLUTCH: TIGHTER SPRING = MORE FORCE'],
  ['slip', slip, timeline.clutch.to, 'SAFETY SLIP: PROTECTS WRIST AND MOTOR'],
  ['chuck', timeline.chuck.from, timeline.chuck.to, '04 CHUCK: 3 JAWS CLAMP BIT TRUE'],
  ['power', timeline.power.from, timeline.power.to, '05 POWER: 18V PACK, VARIABLE TRIGGER, CHIP'],
  ['settle', timeline.settle.from, timeline.settle.to, '2KG HANDHELD ENGINEERING'],
] as const;

export function buildDrillTeardownFilmDoc(opts?: { mode?: DrillTakeMode }): FilmDoc {
  const mode = opts?.mode ?? 'take_a_pixel';
  const hero = HERO[mode];
  const cameras: PerspectiveCameraSpec[] = [];
  const shots: FilmShot[] = Object.entries(timeline).map(([name, { id, from, to }]) => {
    const perspectiveCamera = orbitCamera(from, to, MOVES[name as keyof typeof timeline]);
    for (let frame = from; frame <= to; frame++) cameras.push(perspectiveCamera);
    const { position, target, fovDeg } = perspectiveCamera;
    return {
      id, fromFrame: from, toFrame: to, cartridgeId: hero, transition: 'HARD_CUT', perspectiveCamera,
      camera: { id: 'drill_camera', name: 'Cordless drill stage camera', position, target, fov: fovDeg, handheldShake: 0, rollDeg: 0 },
    };
  });

  const grid = gridPlate();
  const layers: StageLayerSpec[] = [
    {
      id: 'backdrop_grid', kind: 'photo_plate', zIndex: 0, transform: screenPlane(cameras, 10, 960),
      plate: { path: 'visual.environments.drill_blueprint_grid', ...DRILL_SIZE, inputSha256: grid.inputSha256, ai_generated_pixels: 0, keyMode: 'none' },
    },
    {
      id: 'drill_internals', kind: 'mesh_cartridge', zIndex: 1, cartridgeId: hero,
      subject: { kind: 'vault_cast', castRef: INTERNALS },
      transform: { position: [0, 0, 0] },
    },
    {
      id: 'drill_shell', kind: 'mesh_cartridge', zIndex: 2, cartridgeId: ACCENT,
      subject: { kind: 'vault_cast', castRef: SHELL },
      transform: {
        position: [0, 0, 0],
        tracks: {
          opacity: Array.from({ length: durationFrames }, (_, frame) => ({
            frame, value: 0.84 - 0.64 * evalDrillKinematics(frame).housingPeel01,
          })),
        },
      },
    },
    {
      id: 'hud_telemetry', kind: 'hud_overlay', zIndex: 3,
      // The stock HUD draws at the bottom of its source. Shift the full plane into the safe top band.
      transform: screenPlane(cameras, 1, -350, 0, durationFrames - 1, 0.95),
      hud: { showTimeline: true, showWaveform: true, showCartridgeCode: false, showFrameCounter: true, accentHex: 'BE805F', glowIntensity: 0 },
    },
    ...CALLOUTS.map(([id, fromFrame, toFrame, text]): StageLayerSpec => {
      const lowerThird = screenPlane(cameras, 1, 1420, fromFrame, toFrame);
      return {
        id: `callout_${id}`, kind: 'kinetic_text', zIndex: 4, fromFrame, toFrame, text,
        fontRef: 'editorial_mono', behavior: 'static', colorHex: 'F7F3EA', sizePx: 28,
        transform: {
          ...lowerThird,
          tracks: { ...lowerThird.tracks, opacity: [{ frame: fromFrame, value: 0 }, { frame: fromFrame + 7, value: 1 }] },
        },
      };
    }),
  ];

  const doc: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: `drill-teardown-${mode.replaceAll('_', '-')}`, title: 'CORDLESS DRILL TEARDOWN', fps, aspect: '9:16', durationFrames },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    output: { ...DRILL_SIZE, fps },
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
          ...DRILL_CLUTCH_CLICK_FRAMES.map((frame) => ({ id: `clutch-${frame}`, frame, cueRef: 'audio.foley.clutch_ratchet_click' })),
          ...DRILL_CHUCK_CLICK_FRAMES.map((frame) => ({ id: `chuck-${frame}`, frame, cueRef: 'audio.foley.chuck_jaw_ratchet' })),
        ],
        duckHitPoints: [slip],
        impactHitPoints: [slip],
      },
      stage: {
        layers,
        signalDrivers: [
          { id: 'clutch-optic-pulse', sourceLayerId: DRILL_AUDIO.clutch, channel: 'audio_transient', targetLayerId: 'drill_internals', targetParam: 'optic_pulse', gain: 0.045 },
          { id: 'motor-opacity', sourceLayerId: DRILL_AUDIO.motor, channel: 'audio_rms', targetLayerId: 'drill_internals', targetParam: 'opacity', gain: 0.16, bias: 0.84 },
        ],
      },
    },
  };
  assertValid(FilmDoc, doc);
  return doc;
}
