/**
 * Sakugra Next-Gen (v3) shared contracts across GPU WebGL2 G-Buffer, Rigged glTF 2.0
 * Sprite Importer, < 15 KB Semantic Web Section Compiler, Video-to-Keypose Mocap Solver,
 * Unified SakugraSceneDoc v3 + Visual Audio Stem Timeline, and Pure-TS ISOBMFF MP4 Muxer.
 *
 * Pure TypeScript, zero external dependencies, deterministic UTF-8 LF.
 */
import type { AudioModEvalState } from './audioEnvelopes.ts';
import type { PortalPassMode, PortalWindowLayerSpec } from './portalCompositor.ts';
import { arr, bool, lit, num, obj, opt, str, type Infer } from './schema.ts';

// ------------------------------------------------------------------ Case 1: GPU WebGL2 Pipeline

export type GpuBackendKind = 'webgl2' | 'cpu_fallback';

export interface GpuRenderOptions {
  width: number;
  height: number;
  cartridgeId: string;
  passMode?: PortalPassMode;
  lightDir?: [number, number, number];
  timeSec?: number;
  torchUV?: [number, number] | null;
  bgHex?: string;
  inkHex?: string;
  accentHex?: string;
  rampHexes?: string[];
  cellScale?: number;
  contrast?: number;
  invert?: boolean;
  gridOpacity?: number;
  portalLayers?: PortalWindowLayerSpec[];
  computeSha256?: boolean;
  audioMod?: AudioModEvalState;
  drumSlipPx?: number;
  clarity?: number;
}

export interface GpuFrameStats {
  backend: GpuBackendKind;
  width: number;
  height: number;
  frameTimeMs: number;
  cartridgeId: string;
  sha256?: string;
  ai_generated_pixels: 0;
}

// ------------------------------------------------------------------ Case 2: Rigged glTF 2.0 Importer & Baker

export type GlbInterpMode = 'STEP' | 'LINEAR' | 'CUBICSPLINE';
export type GlbTargetPath = 'translation' | 'rotation' | 'scale';

export interface GlbJointNode {
  index: number;
  name: string;
  parentIndex: number;
  translation: [number, number, number];
  rotation: [number, number, number, number];
  scale: [number, number, number];
  children: number[];
}

export interface GlbAnimChannelSpec {
  nodeIndex: number;
  path: GlbTargetPath;
  interpolation: GlbInterpMode;
  times: Float32Array;
  values: Float32Array;
}

export interface GlbAnimationClip {
  name: string;
  durationSec: number;
  channels: GlbAnimChannelSpec[];
}

export interface GlbAutoRigMap {
  rightHand: number;
  leftHand: number;
  head: number;
  neck: number;
  spine: number;
  leftFoot: number;
  rightFoot: number;
}

export interface GlbSocketBinding {
  jointIndex?: number;
  jointName?: string;
  weaponId: string;
  scale?: number;
  smearOnStrike?: boolean;
  offset?: [number, number, number];
}

export interface GlbClothBinding {
  pinJointIndex?: number;
  pinJointName?: string;
  kind: 'scarf' | 'cape';
  lengthMetres?: number;
  rungs?: number;
  colorHex?: string;
}

export interface GlbPartBox {
  dir: string;
  frameIndex: number;
  hurtbox: [number, number, number, number] | null;
  weaponHitbox: [number, number, number, number] | null;
  weaponAnchor: [number, number] | null;
}

export interface GlbSpriteBakeOptions {
  clipName?: string;
  keyCount?: number;
  cellSize?: number;
  cartridgeId?: string;
  socket?: GlbSocketBinding;
  cloth?: GlbClothBinding;
  loop?: boolean;
}

export interface GlbSpriteBakeResult {
  width: number;
  height: number;
  cols: number;
  rows: number;
  cellSize: number;
  dirs: readonly string[];
  keyCount: number;
  diffuseRgba: Uint8Array;
  normalRgba: Uint8Array;
  diffusePng: Uint8Array;
  normalPng: Uint8Array;
  diffuseSha256: string;
  normalSha256: string;
  boxes: GlbPartBox[];
  godotTres: string;
  ai_generated_pixels: 0;
}

// ------------------------------------------------------------------ Case 3: < 15 KB Semantic Web Section Compiler

export const WEB_SECTION_MAX_BYTES = 15_360;

export const WEB_SECTION_ARCHETYPES = [
  'editorial_hero',
  'split_ledger',
  'pricing_press',
  'bento_spec',
  'manifesto_scroll',
  'sunlit_portal_hero',
  'catalogue_plate',
] as const;
export type WebSectionArchetypeId = (typeof WEB_SECTION_ARCHETYPES)[number];

export const WEB_SECTION_SUBJECTS = [
  'zeus_bust',
  'winged_victory',
  'penrose_totem',
  'swallow_crane',
  'dividers_seal',
  'calligraphy_strokes',
] as const;
export type WebSectionSubjectId = (typeof WEB_SECTION_SUBJECTS)[number];

export const WebSectionSpec = obj({
  archetype: lit(...WEB_SECTION_ARCHETYPES),
  theme: lit('vellum', 'obsidian'),
  eyebrow: opt(str()),
  headlineItalic: str({ min: 1 }),
  headlineRoman: str({ min: 1 }),
  subcopy: str({ min: 1 }),
  primaryCtaLabel: str({ min: 1 }),
  primaryCtaHref: opt(str()),
  secondaryCtaLabel: opt(str()),
  secondaryCtaHref: opt(str()),
  subject: lit(...WEB_SECTION_SUBJECTS),
  cartridgeId: str({ min: 1 }),
  plateMode: opt(lit('svg_burin', 'canvas_plate')),
  priceLabel: opt(str()),
});
export type WebSectionSpec = Infer<typeof WebSectionSpec>;

export interface WebSectionExportBundle {
  html: string;
  css: string;
  js: string;
  standaloneHtml: string;
  standaloneBytes: number;
  withinBudget: boolean;
  maxBudgetBytes: number;
  wcagPass: boolean;
  minContrastRatio: number;
  domChromeUnwarped: true;
  plateSha256: string;
  standaloneSha256: string;
  provenance: {
    schema_version: string;
    ai_generated_pixels: 0;
    standalone_sha256: string;
    plate_sha256: string;
    bytes: number;
  };
}

// ------------------------------------------------------------------ Case 4: Video-to-Keypose Mocap Solver

export type SakugaKeyposeKind = 'anticipation' | 'contact' | 'impact' | 'passing' | 'settle';

export interface SakugaKeypose {
  keyIndex: number;
  sourceFrame: number;
  timeSec: number;
  kind: SakugaKeyposeKind;
  holdWeight: 1 | 2 | 3;
  salienceScore: number;
  contactLeft: boolean;
  contactRight: boolean;
  maxDepthClampDelta: number;
  enabled: boolean;
}

export interface KeyposeExtractOptions {
  targetKeys?: number;
  minFrameGap?: number;
  loopClip?: boolean;
  loopBlendFrames?: number;
  maxForeshortenRatio?: number;
  bilateralSymmetryWeight?: number;
  fps?: number;
}

export interface KeyposeExtractResult {
  keyposes: SakugaKeypose[];
  loopClosed: boolean;
  loopSeamPositionDelta: number;
  loopSeamVelocityDelta: number;
  maxBoneLengthErrorPct: number;
  footSkateMm: number;
  totalInputFrames: number;
}

// ------------------------------------------------------------------ Case 5: SakugraSceneDoc v3 & Visual Audio Stems

export const SCENE_V3_CAMERA_MODES = ['orbit', 'cut', 'reverse_zoom_3act'] as const;
export type SceneV3CameraMode = (typeof SCENE_V3_CAMERA_MODES)[number];

export const ReverseZoomActSpec = obj({
  act1EndSec: num({ min: 0.1, max: 60 }),
  act2EndSec: num({ min: 0.2, max: 60 }),
  durationSec: num({ min: 0.5, max: 120 }),
  hotSwapCartridges: opt(arr(str({ min: 1 }), { max: 16 })),
});
export type ReverseZoomActSpec = Infer<typeof ReverseZoomActSpec>;

export const SceneV3ActorKeyframe = obj({
  tSec: num({ min: 0 }),
  pos: arr(num(), { min: 3, max: 3 }),
  yawDeg: num(),
  scale: num({ min: 0.05, max: 20 }),
});
export type SceneV3ActorKeyframe = Infer<typeof SceneV3ActorKeyframe>;

export const SceneV3ActorTrack = obj({
  id: str({ min: 1 }),
  kind: lit('shinobi', 'capsule_man', 'rigged_glb', 'static_mesh'),
  label: str({ min: 1 }),
  cartridgeId: str({ min: 1 }),
  weaponId: opt(str()),
  clothKind: opt(lit('none', 'scarf', 'cape')),
  keyframes: arr(SceneV3ActorKeyframe, { min: 1, max: 256 }),
});
export type SceneV3ActorTrack = Infer<typeof SceneV3ActorTrack>;

export const SCENE_V3_AUDIO_CUE_KINDS = ['riser', 'vacuum', 'crispy_hit', 'sub_drop', 'foley_wav'] as const;
export type SceneV3AudioCueKind = (typeof SCENE_V3_AUDIO_CUE_KINDS)[number];

export const SceneV3AudioCueMarker = obj({
  id: str({ min: 1 }),
  tSec: num({ min: 0 }),
  durationSec: num({ min: 0.02, max: 30 }),
  kind: lit(...SCENE_V3_AUDIO_CUE_KINDS),
  label: str({ min: 1 }),
  communicates: str({ min: 1 }),
  vaultAssetId: opt(str()),
  wavRelPath: opt(str()),
  gainDb: opt(num({ min: -48, max: 12 })),
});
export type SceneV3AudioCueMarker = Infer<typeof SceneV3AudioCueMarker>;

export interface SakugraSceneDocV3 {
  version: '3.0';
  id: string;
  title: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  background: {
    kind: 'vellum_grid' | 'obsidian_stage' | 'web_plate' | 'group_f_poster';
    cartridgeId: string;
  };
  actors: SceneV3ActorTrack[];
  portals: PortalWindowLayerSpec[];
  camera: {
    mode: SceneV3CameraMode;
    reverseZoom?: ReverseZoomActSpec;
  };
  audioCues: SceneV3AudioCueMarker[];
  enabled?: boolean;
}

export const SCENE_V3_ENABLED_FLAG = bool();

// ------------------------------------------------------------------ Case 6: Pure-TS ISOBMFF MP4 Muxer & WebCodecs

export interface Mp4VideoSample {
  /** Raw H.264 NAL units in Annex-B (00 00 00 01) or length-prefixed AVCC format. */
  data: Uint8Array;
  durationTicks: number;
  isKeyframe: boolean;
}

export interface Mp4AudioTrackSpec {
  sampleRate: number;
  channels: number;
  /** Optional AAC raw access units (`mp4a` / `esds`). */
  aacFrames?: Uint8Array[];
  aacAudioSpecificConfig?: Uint8Array;
  /** Optional 16-bit signed PCM fallback (`sowt` / `ipcm` or synthesized silence/AAC). */
  pcmInt16Interleaved?: Int16Array;
}

export interface Mp4MuxInput {
  width: number;
  height: number;
  fps: number;
  sps: Uint8Array;
  pps: Uint8Array;
  samples: Mp4VideoSample[];
  audio?: Mp4AudioTrackSpec;
}

export interface Mp4MuxResult {
  mp4Bytes: Uint8Array;
  sha256: string;
  durationSec: number;
  frameCount: number;
  boxes: string[];
  ai_generated_pixels: 0;
  ai_generated_samples: 0;
}
