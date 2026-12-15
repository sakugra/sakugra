import { buildAssetPullSheet, p5 } from '@sakugra/asset-vault';
import {
  FILM_SCHEMA_VERSION, FilmDoc, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS, assertValid,
  canonicalJson, sha256Hex, utf8,
  type AudioHitMarkerSpec, type FilmShot, type PerspectiveCameraSpec, type StageLayerSpec, type SubjectBriefSpec, type Transform3DSpec,
} from '@sakugra/contracts';
import type { DecodedPlateSource } from '@sakugra/pixel-renderer';
import { inferSubjectBriefFromIdea, renderBriefSubjectGbuffer } from '@sakugra/rig-core';
import { styleCartridgeIdForCode } from './filmTimeline.ts';

export interface FlagshipFilmOptions {
  width?: number;
  height?: number;
  /** Delivery frame rate. The FilmDoc and hit-point audio keep the shared 60 fps clock. */
  fps?: number;
}

export function buildFlagshipAssetPullSheet() {
  return buildAssetPullSheet([
    { need: 'foley:paper_crumple' },
    { need: 'foley:brush_swatter' },
    { need: 'foley:landing_thump' },
    { need: 'foley:pen_on_paper' },
    { need: 'impact:sub_drop' },
    { need: 'prop:founder_atelier_bust' },
    { need: 'prop:peony_stem' },
    { need: 'prop:penrose_totem' },
    { need: 'subject:leaping_caped_figure', bespoke: true },
  ]);
}

// Find the AI pixel: curiosity -> tension -> exposed craft.
// Paper-crumple kick, brush riser and landing-thump/sub press drop. Climax at 9 1/3 s.
// HUD: suspense -> sudden signal -> afterimage. Brush riser and press drop at 4 s.
const PAPER = 'audio.foley.paper_crumple';
const BRUSH = 'audio.foley.brush_swatter';
const THUMP = 'audio.foley.landing_thump';
const PEN = 'audio.foley.pen_scratch';
const HIT_SOURCE = 'film_hits';

const camera: PerspectiveCameraSpec = { position: [0, 0, 6], target: [0, 0, 0], fovDeg: 38, near: 0.05, far: 32 };
const billboard: Transform3DSpec = { position: [0, 0, 0], autoOrient: 'camera' };
const castPrompt = 'A leaping caped figure drives across the frame, cape trailing behind the takeoff.';
const capedFigure = (): SubjectBriefSpec => inferSubjectBriefFromIdea(castPrompt)!;

function shot(id: string, code: string, fromFrame: number, toFrame: number, perspectiveCamera = camera): FilmShot {
  const { position, target, fovDeg } = perspectiveCamera;
  return {
    id, fromFrame, toFrame, cartridgeId: styleCartridgeIdForCode(code)!, transition: 'HARD_CUT',
    camera: { id: 'stage_camera', name: 'Atelier stage camera', position, target, fov: fovDeg, handheldShake: 0, rollDeg: 0 },
    perspectiveCamera,
  };
}

type FilmLanes = FilmDoc['lanes'];

function buildFilm(
  slug: string, title: string, aspect: FilmDoc['header']['aspect'],
  output: NonNullable<FilmDoc['output']>, opts: FlagshipFilmOptions,
  shots: FilmShot[], lanes: Partial<FilmLanes>, bpm?: number,
): FilmDoc {
  const film: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug, title, fps: VIDEO_FPS, aspect, durationFrames: shots.at(-1)!.toFrame + 1, ...(bpm !== undefined && { bpm }) },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    output: { width: opts.width ?? output.width, height: opts.height ?? output.height, fps: opts.fps ?? output.fps },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      surface: {}, comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [] },
      shots, ...lanes,
    },
  };
  assertValid(FilmDoc, film);
  return film;
}

const FIND_STYLES = [
  [0, 'B06', 'Copperplate engraving'],
  [46, 'B07', 'Maritime stipple'],
  [93, 'C11', 'Sobel ASCII'],
  [138, 'A01', 'Chrome sigil'],
  [183, 'A03', 'Haunted phosphor'],
  [228, 'B09', 'Chiaroscuro'],
  [274, 'C13', 'Causal datamosh'],
  [319, 'D16', 'Raymarched noir'],
  [364, 'D18', 'Comic halftone'],
  [409, 'E21', 'Mixed collage'],
  [454, 'E25', 'Depth relight'],
  [560, 'F31', 'Vector surrealism'],
] as const;

export function buildFindTheAiPixelFilmDoc(opts: FlagshipFilmOptions = {}): FilmDoc {
  const subject = capedFigure();
  const end = 839;
  const peelStart = 600;
  const receiptStart = 724;
  const climax = FIND_STYLES.at(-1)![0];
  const cameraMove: PerspectiveCameraSpec = {
    ...camera,
    tracks: {
      'position.x': [{ frame: 0, value: -0.55 }, { frame: 330, value: 0.48 }, { frame: climax, value: 0.68 }, { frame: 710, value: 0 }],
      'position.z': [{ frame: 0, value: 6.15 }, { frame: 260, value: 6.7 }, { frame: climax, value: 5.6 }, { frame: 710, value: 6.2 }],
      'target.y': [{ frame: 0, value: -0.08 }, { frame: 21, value: 0.16 }, { frame: 45, value: -0.08 }, { frame: end, value: 0 }],
      rollDeg: [{ frame: 0, value: -4 }, { frame: 319, value: 4 }, { frame: climax, value: -3 }, { frame: 710, value: 0 }],
    },
  };
  const cuts = FIND_STYLES.map(([from, code], i) => ({
    ...shot(code.toLowerCase(), code, from, (FIND_STYLES[i + 1]?.[0] ?? end + 1) - 1, cameraMove),
    subject,
  }));
  const shots: FilmShot[] = cuts.map((cut) => cut.fromFrame === climax ? {
    ...cut, peel: { fromFrame: peelStart, toFrame: 708, direction: 'styled_to_rig', wipeAxis: 'x' },
  } : cut);
  const hitMarkers: AudioHitMarkerSpec[] = [
    ...cuts.map(({ id, fromFrame }, i): AudioHitMarkerSpec => ({
      id: `kick-${id}`, kind: 'style_swap_kick', frame: fromFrame, gainDb: i === cuts.length - 1 ? -8 : -1 + i * 0.32, cueRef: PAPER,
    })),
    { id: 'tension', kind: 'riser', frame: 478, cueRef: BRUSH },
    { id: 'vacuum', kind: 'silence_vacuum', frame: climax, vacuumSamples: 5760 },
    { id: 'press-drop', kind: 'drop', frame: climax, cueRef: THUMP },
    ...[peelStart, 627, 654, 681, 708].map((frame, i): AudioHitMarkerSpec =>
      ({ id: `peel-${i}`, kind: 'rig_peel_low', frame, gainDb: -5 - i * 0.7 })),
    { id: 'seal', kind: 'print_thunk', frame: receiptStart + 8, gainDb: -3, cueRef: THUMP },
  ];
  return buildFilm('find-the-ai-pixel', 'Find the AI pixel', '9:16', { width: 1080, height: 1920, fps: 60 }, opts, shots, {
    model: { castRefs: ['hero_cloak'], propRefs: [] },
    motion: { poseClipRefs: ['brief_leap'], clothClipRefs: ['brief_cape_verlet'], mocapClipRefs: [] },
    stage: { layers: [{
      id: 'leaping-figure', kind: 'mesh_cartridge', zIndex: 0, subject,
      transform: { ...billboard, scale: [1.55, 1.55, 1], tracks: {
        'scale.x': [{ frame: 0, value: 1.55 }, { frame: climax, value: 1.55 }, { frame: peelStart, value: 1 }],
        'scale.y': [{ frame: 0, value: 1.55 }, { frame: climax, value: 1.55 }, { frame: peelStart, value: 1 }],
      } },
    }] },
    edit: {
      captions: [
        ...FIND_STYLES.map(([fromFrame, code, name], i) => ({
          id: `style-${code.toLowerCase()}`, text: `${code} / ${name}`,
          fromFrame, toFrame: (FIND_STYLES[i + 1]?.[0] ?? peelStart) - 1,
          style: 'editorial' as const,
        })),
        { id: 'rig-proof', fromFrame: peelStart, toFrame: receiptStart - 1, text: 'Welded rig / Verlet cloth / Zero AI pixels', style: 'editorial' },
      ],
      receiptCard: { fromFrame: receiptStart, toFrame: end, showHash: true, showZeroAiBadge: true, scope: 'film' },
    },
    sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [climax], hitMarkers },
  });
}

const MEDIA_SIZE = 112;
const ESSAY_END = 149;
const videoFrames = () => Array.from({ length: (ESSAY_END + 1) / 5 }, (_, i) =>
  renderBriefSubjectGbuffer(capedFigure(), MEDIA_SIZE, MEDIA_SIZE, i * 3, { yawDeg: 22 + i * 2.2 }).baseToneRgba);
const videoHash = (frames: readonly Uint8Array[]) => sha256Hex(utf8(canonicalJson({
  width: MEDIA_SIZE, height: MEDIA_SIZE, fps: 12, frameSha256: frames.map(sha256Hex),
})));

let thermalSource: Extract<DecodedPlateSource, { kind: 'video_plate' }> | undefined;

function essayPlate() {
  if (thermalSource) return thermalSource;
  const frames = videoFrames();
  thermalSource = {
    kind: 'video_plate', ai_generated_pixels: 0, inputSha256: videoHash(frames),
    width: MEDIA_SIZE, height: MEDIA_SIZE, worldWidth: 2.6, worldHeight: 2.6,
    frameAt: (frame) => frames[frame]?.slice(),
  };
  return thermalSource;
}

const RING_PROPS = [
  ['bust', 'visual.props.founder_atelier_bust', [1.05, 0, 0], p5.rasterizeFounderBustGbuffer],
  ['peony', 'visual.props.botanical_peony_stem', [-0.525, 0, 0.909], p5.rasterizePeonyGbuffer],
  ['totem', 'visual.props.isometric_penrose_totem', [-0.525, 0, -0.909], p5.renderPenroseTotemGbuffer],
] as const;

type Photo = Extract<DecodedPlateSource, { kind: 'photo_plate' }>;
let ringSources: Record<string, Photo> | undefined;
function ringPlates() {
  return ringSources ??= Object.fromEntries(RING_PROPS.map(([id, , , rasterize]) => {
    const width = 24;
    const { diffuseRgba: rgba } = rasterize(width, width);
    return [id, {
      kind: 'photo_plate', ai_generated_pixels: 0, width, height: width, worldWidth: 0.72, worldHeight: 0.72,
      filter: 'nearest', inputSha256: sha256Hex(rgba), rgba,
    }];
  }));
}

export function buildMixedMediaEssayFilmDoc(opts: FlagshipFilmOptions = {}): FilmDoc {
  const { inputSha256, width, height } = essayPlate();
  const size = opts.width ?? 640;
  const celHeight = opts.height ?? 360;
  const celPoints = (points: [number, number][]): [number, number][] =>
    points.map(([x, y]) => [x * size, y * celHeight]);
  const perspectiveCamera: PerspectiveCameraSpec = {
    ...camera,
    tracks: { 'position.x': [{ frame: 0, value: -0.65 }, { frame: ESSAY_END, value: 0.55 }] },
  };
  return buildFilm('mixed-media-essay', 'Afterimage Study', '16:9', { width: 640, height: 360, fps: 60 }, opts,
    [shot('shared-stage', 'E21', 0, ESSAY_END, perspectiveCamera)], {
      model: { castRefs: ['hero_cloak'], propRefs: RING_PROPS.map(([, ref]) => ref) },
      stage: {
        nullRigs: [{ id: 'prop-ring', position: [1.05, 0.15, 1.45], rotationDeg: [16, 20, -12], orbitSpeedDegPerSec: 95 }],
        layers: [
          {
            id: 'thermal-silhouette', kind: 'video_plate', zIndex: 0,
            plate: { path: 'plates/thermal-silhouette.rgba-sequence', width, height, fps: 12, inputSha256, ai_generated_pixels: 0, keyMode: 'silhouette' },
            transform: { ...billboard, position: [-0.72, 0.12, 0] },
            operators: [{ op: 'GradientMap', stops: [
              { pos: 0, hex: '1E3F73' }, { pos: 0.28, hex: '915578' }, { pos: 0.51, hex: 'D6361F' }, { pos: 1, hex: 'F7F3EA' },
            ] }],
          },
          ...RING_PROPS.map(([id, ref, position]): StageLayerSpec => {
            const { inputSha256, width, height } = ringPlates()[id];
            return {
              id, kind: 'photo_plate', zIndex: 1,
              plate: { path: ref, inputSha256, width, height, ai_generated_pixels: 0, keyMode: 'silhouette' },
              transform: { position: [...position], parentNullId: 'prop-ring', autoOrient: 'camera' },
            };
          }),
          {
            id: 'typed-line', kind: 'kinetic_text', zIndex: 3, text: 'AFTERIMAGE STUDY',
            fontRef: 'editorial_mono', behavior: 'cursor_block', sizePx: size * 0.044, colorHex: 'F7F3EA',
            transform: { ...billboard, position: [0, -1.18, 1.25] },
          },
          {
            id: 'graphite-cels', kind: 'cel_overlay', zIndex: 4,
            transform: { ...billboard, position: [0, 0.05, 1.5] },
            cel: { fps: 12, mode: 'strokes', strokes: [
              { fromFrame: 0, toFrame: ESSAY_END, colorHex: 'EFE9DC', widthPx: size * 0.008,
                points: celPoints([[0.18, 0.51], [0.29, 0.38], [0.36, 0.39], [0.43, 0.30]]) },
              { fromFrame: 30, toFrame: 94, colorHex: 'D6361F', widthPx: size * 0.01,
                points: celPoints([[0.63, 0.56], [0.73, 0.44], [0.82, 0.45]]) },
              { fromFrame: 95, toFrame: ESSAY_END, colorHex: 'F7F3EA', widthPx: size * 0.008,
                points: celPoints([[0.59, 0.49], [0.70, 0.44], [0.83, 0.54]]) },
            ] },
          },
        ],
      },
      sound: {
        impactHitPoints: [], duckHitPoints: [],
        foleyCues: [{ id: 'graphite', frame: 30, cueRef: PEN, gainDb: -5, pan: -0.2 }],
      },
    });
}

const HUD_DOWNBEATS = [120, 240] as const;
const HUD_END = 359;

export function buildDiegeticHudBlackoutFilmDoc(opts: FlagshipFilmOptions = {}): FilmDoc {
  const subject = { ...capedFigure(), action: 'run' as const };
  const shots = [
    shot('riser', 'C14', 0, 59),
    shot('scan-motion', 'C14', 60, 119),
    shot('signal-loss', 'A02', 120, 239, { ...camera, position: [0.38, 0.18, 5.7] }),
    shot('signal-return', 'D18', 240, HUD_END, { ...camera, position: [-0.4, 0.1, 6.3] }),
  ];
  return buildFilm('diegetic-hud-blackout', 'Signal Interrupted', '16:9', { width: 640, height: 360, fps: 60 }, opts, shots, {
    stage: {
      layers: [
        {
          id: 'runner', kind: 'mesh_cartridge', zIndex: 0, subject, fromFrame: 60,
          transform: billboard,
          operators: [
            { op: 'VerticalCRTColumns', pitchPx: 2, strength: 0.4, phosphorTint: 'B6CFD4' },
            { op: 'SelectiveBloom', threshold: 0.47, radiusPx: 2.5, intensity: 0.55 },
          ],
        },
        {
          id: 'scope', kind: 'hud_overlay', zIndex: 1, fromFrame: 60, blendMode: 'Screen',
          transform: { ...billboard, position: [0, 0, 0.5] },
          hud: { showTimeline: true, showWaveform: true, showCartridgeCode: true, showFrameCounter: true, accentHex: 'F7F3EA', glowIntensity: 0.76 },
          operators: [{ op: 'AnamorphicFlare', threshold: 0.52, streakLengthPx: 16, intensity: 0.55, tintHex: 'C49C72', trackLayerId: 'runner' }],
        },
      ],
      signalDrivers: [{
        id: 'hit-pulse', sourceLayerId: HIT_SOURCE, channel: 'audio_transient',
        targetLayerId: 'scope', targetParam: 'optic_pulse', gain: 0.045,
      }],
    },
    edit: { events: [
      { kind: 'blackout_vacuum', fromFrame: 0, toFrame: 59 },
      ...HUD_DOWNBEATS.map((fromFrame) => ({
        kind: 'blackout_punch' as const, fromFrame, durationFrames: 20,
        trigger: { audioSourceId: HIT_SOURCE, minTransient: 0.015 },
      })),
    ] },
    sound: {
      foleyCues: [], duckHitPoints: [], impactHitPoints: [240],
      hitMarkers: [
        { id: 'opening-riser', kind: 'riser', frame: 0, durationFrames: 53, cueRef: BRUSH, gainDb: -4 },
        { id: 'opening-vacuum', kind: 'silence_vacuum', frame: 53, durationFrames: 7 },
        { id: 'scan-in', kind: 'style_swap_kick', frame: 60, cueRef: PAPER },
        { id: 'downbeat-one', kind: 'print_thunk', frame: 120, cueRef: THUMP },
        { id: 'build', kind: 'riser', frame: 168, cueRef: BRUSH },
        { id: 'downbeat-vacuum', kind: 'silence_vacuum', frame: 240, vacuumSamples: 5760 },
        { id: 'downbeat-two', kind: 'drop', frame: 240, cueRef: THUMP },
      ],
    },
  }, 120);
}

const POSTERS = [
  { id: 'bust', title: 'STONE / 01', vaultId: 'visual.props.founder_atelier_bust', render: p5.rasterizeFounderBustGbuffer },
  { id: 'peony', title: 'BLOOM / 02', vaultId: 'visual.props.botanical_peony_stem', render: p5.rasterizePeonyGbuffer },
] as const;

let posterSources: Record<string, Photo> | undefined;
function posterPlates() {
  return posterSources ??= Object.fromEntries(POSTERS.map(({ id, render }) => {
    const { diffuseRgba: rgba } = render(MEDIA_SIZE, MEDIA_SIZE);
    return [id, {
      kind: 'photo_plate', ai_generated_pixels: 0, width: MEDIA_SIZE, height: MEDIA_SIZE,
      worldWidth: 2.65, worldHeight: 2.65, inputSha256: sha256Hex(rgba), rgba,
    }];
  }));
}

export function buildRawToPosterAlchemyFilmDoc(opts: FlagshipFilmOptions = {}): FilmDoc {
  const sources = posterPlates();
  const size = opts.width ?? 640;
  const shots: FilmShot[] = [];
  const layers: StageLayerSpec[] = [];
  const hitMarkers: AudioHitMarkerSpec[] = [];
  for (const [i, { id, title }] of POSTERS.entries()) {
    const rawStart = i * 60;
    const fromFrame = rawStart + 30;
    const toFrame = rawStart + 59;
    shots.push(shot(`raw-${id}`, 'B06', rawStart, fromFrame - 1), shot(`poster-${id}`, 'B10', fromFrame, toFrame));
    const { width, height, inputSha256 } = sources[id];
    const plate = { path: `plates/${id}.rgba`, width, height, inputSha256, ai_generated_pixels: 0 as const, keyMode: 'silhouette' as const };
    layers.push(
      { id: `raw-${id}`, kind: 'photo_plate', zIndex: 0, fromFrame: rawStart, toFrame: fromFrame - 1, transform: billboard, plate },
      {
        id: `xerox-${id}`, kind: 'photo_plate', zIndex: 0, fromFrame, toFrame, plate, transform: billboard,
        operators: [
          { op: 'GaussianBlur', radiusPx: 1.6 },
          { op: 'Threshold', cutoff: 0.44, softness: 0.055, inkHex: '141311', paperHex: 'D6361F' },
        ],
      },
      {
        id: `knockout-${id}`, kind: 'solid_slab', zIndex: 1, fromFrame, toFrame, width: 2.5, height: 2.4, colorHex: '141311',
        transform: { ...billboard, position: [0, 0.04, 0.05] },
        mask: { kind: 'alpha_inverted', sourceLayerId: `xerox-${id}` },
      },
      {
        id: `press-rule-${id}`, kind: 'solid_slab', zIndex: 2, fromFrame, toFrame, width: 2.8, height: 0.07, colorHex: 'D6361F',
        transform: { ...billboard, position: [0.1, 0.18, 0.24] },
        operators: [{ op: 'LuminanceDisplace', sourceLayerId: `xerox-${id}`, maxOffsetPx: 7, axis: 'y' }],
      },
      {
        id: `grid-${id}`, kind: 'kinetic_text', zIndex: 2, fromFrame, toFrame, text: title,
        fontRef: 'grotesk_display', behavior: 'static', sizePx: size * 0.068, colorHex: '141311',
        editorial: { kind: 'swiss_grid', columns: 4, rows: 3, colorHex: 'D6361F' },
        transform: { ...billboard, position: [0, -1.43, 0.38], scale: [1, 0.46, 1] },
      },
      {
        id: `serial-${id}`, kind: 'kinetic_text', zIndex: 2, fromFrame, toFrame, text: 'ATELIER STUDIES',
        fontRef: 'editorial_mono', behavior: 'static', sizePx: size * 0.036, colorHex: '141311',
        editorial: { kind: 'serial_header', serialNo: `00${i + 1}`, colorHex: '141311' },
        transform: { ...billboard, position: [-1.85, 1.05, 0.4], scale: [0.32, 0.38, 1] },
      },
      {
        id: `barcode-${id}`, kind: 'kinetic_text', zIndex: 2, fromFrame, toFrame, text: ' ',
        fontRef: 'editorial_mono', behavior: 'static', sizePx: size * 0.02, colorHex: '141311',
        editorial: { kind: 'barcode', text: `SG0${i + 1}`, colorHex: '141311' },
        transform: { ...billboard, position: [1.98, -1.12, 0.4], scale: [0.34, 0.18, 1] },
      },
    );
    hitMarkers.push(
      { id: `raw-${id}`, frame: rawStart, kind: 'style_swap_kick', cueRef: PAPER },
      { id: `poster-${id}`, frame: fromFrame, kind: 'print_thunk', cueRef: THUMP },
    );
  }
  return buildFilm('raw-to-poster-alchemy', 'Stone and Bloom', '16:9', { width: 640, height: 360, fps: 60 }, opts, shots, {
    model: { castRefs: [], propRefs: POSTERS.map(({ vaultId }) => vaultId) },
    stage: {
      layers,
      signalDrivers: POSTERS.map(({ id }) => ({
        id: `photo-luminance-${id}`, sourceLayerId: `xerox-${id}`, channel: 'luma',
        targetLayerId: `press-rule-${id}`, targetParam: 'displace', gain: 7,
      })),
    },
    sound: { foleyCues: [], impactHitPoints: [], duckHitPoints: [], hitMarkers },
  }, 120);
}

export const flagshipFilmBuilders = {
  'find-the-ai-pixel': buildFindTheAiPixelFilmDoc,
  'mixed-media-essay': buildMixedMediaEssayFilmDoc,
  'diegetic-hud-blackout': buildDiegeticHudBlackoutFilmDoc,
  'raw-to-poster-alchemy': buildRawToPosterAlchemyFilmDoc,
};
export type FlagshipFilmKind = keyof typeof flagshipFilmBuilders;

/** Resolve the FilmDoc's pinned synthetic media through the existing stage plate decoder interface. */
export function flagshipPlateSources(kind: FlagshipFilmKind): Readonly<Record<string, DecodedPlateSource>> {
  switch (kind) {
    case 'mixed-media-essay': return { 'thermal-silhouette': essayPlate(), ...ringPlates() };
    case 'raw-to-poster-alchemy': return Object.fromEntries(Object.entries(posterPlates()).flatMap(([id, plate]) => [
      [`raw-${id}`, plate], [`xerox-${id}`, plate],
    ]));
    default: return {};
  }
}
