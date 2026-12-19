/**
 * Sakugra v4.1 Multi-Shot Cinema Sequencer Types & Cross-Slice Interfaces (`cinemaSequenceTypes.ts`).
 *
 * Pure browser-safe TypeScript, zero host built-in imports, `detMath` only, LF-only.
 */
import type { CompanionEnvironmentMode } from './computeMode.ts';
import type { Vec3 } from './detMath.ts';
import { VIDEO_FPS } from './music/time.ts';

export const CINEMA_SEQUENCE_SCHEMA_VERSION = 'sakugra.cinema-seq/1' as const;
export const CINEMA_SHOT_MERKLE_VERSION = 'sakugra.cinema-seq-shot/1' as const;
export const CINEMA_MIN_HERO_SETTLE_FRAMES = 4 as const;
export const CINEMA_MAX_ACCENT_CARTRIDGES = 2 as const;

export const CINEMA_SHOT_BACKENDS = [
  'unified_scene',
  'eval_script',
  'blender_aov',
  'rig_cloth',
  'proof_plate',
] as const;
export type CinemaShotBackend = (typeof CINEMA_SHOT_BACKENDS)[number];

export const CINEMA_TRANSITIONS = [
  'HARD_CUT',
  'WHIP_BLUR',
  'NEGATIVE_FLASH',
  'FLASH_CUT',
  'ASCII_LOCK',
  'AOV_PEEL',
  'CARTRIDGE_MORPH',
] as const;
export type CinemaTransitionKind = (typeof CINEMA_TRANSITIONS)[number];

/** Default entry transition window length in 60 fps frames. */
export const CINEMA_TRANSITION_DEFAULT_FRAMES: Readonly<Record<CinemaTransitionKind, number>> = {
  HARD_CUT: 0,
  NEGATIVE_FLASH: 3,
  FLASH_CUT: 4,
  WHIP_BLUR: 8,
  ASCII_LOCK: 8,
  AOV_PEEL: 18,
  CARTRIDGE_MORPH: 14,
};

export type CinemaCameraEase = 'c2_spline' | 'minimum_jerk' | 'ease_in_out' | 'hold';

export interface CinemaCameraKeyframe {
  /** Local frame index within the shot (`0..shotFrames - 1`). */
  readonly frame: number;
  readonly pos: Vec3;
  readonly target: Vec3;
  readonly fovDeg?: number;
  readonly rollDeg?: number;
  readonly ease?: CinemaCameraEase;
}

export interface CinemaCameraTrack {
  readonly keyframes: readonly CinemaCameraKeyframe[];
  /** Terminal frames locked on the final keypose (`>= 4` enforced on `heroReveal` shots). */
  readonly settleHoldFrames?: number;
  /** Optional subtle overshoot fraction (`0..0.12`) before settling onto the final keyframe. */
  readonly overshootPct?: number;
  readonly up?: Vec3;
}

export interface EvaluatedCinemaSequenceCamera {
  readonly localFrame: number;
  readonly pos: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly fovDeg: number;
  readonly rollDeg: number;
  readonly inSettleHold: boolean;
}

export interface CinemaTransitionSpec {
  readonly kind: CinemaTransitionKind;
  readonly durationFrames?: number;
  readonly wipeAxis?: 'x' | 'y' | 'radial';
  readonly outgoingBlend?: boolean;
}

export interface CinemaInlineAssetRef {
  readonly assetId: string;
  readonly kind: 'sdf_prop' | 'obj' | 'glb';
  readonly path?: string;
  readonly sdfRecipe?: Record<string, unknown>;
}

export interface CinemaUnifiedSceneSource {
  readonly backend: 'unified_scene';
  readonly scene: Record<string, unknown>;
  readonly assets?: readonly CinemaInlineAssetRef[];
  readonly syncCameraTrack?: boolean;
}

export interface CinemaEvalScriptSource {
  readonly backend: 'eval_script';
  readonly code: string;
  readonly seed?: number;
  readonly baseScene?: Record<string, unknown>;
}

export interface CinemaBlenderAovSource {
  readonly backend: 'blender_aov';
  readonly blendPath?: string;
  readonly pythonRecipe?: string;
  readonly engine?: 'BLENDER_EEVEE' | 'CYCLES';
  readonly beautyPath?: string;
  readonly normalPath?: string;
  readonly shadowPath?: string;
  readonly charMaskPath?: string;
  readonly clayPath?: string;
  readonly showClayBreakdown?: boolean;
  readonly claySplitFrac?: number;
  readonly characterOnly?: boolean;
  readonly look?: string;
  readonly fallbackScene?: Record<string, unknown>;
}

export interface CinemaRigClothSource {
  readonly backend: 'rig_cloth';
  readonly rigPreset: 'shadow_shinobi' | 'capsule_hero' | 'atelier_sentinel';
  readonly clipId: string;
  readonly clothPreset?: 'scarf_obi' | 'cloak_cape' | 'banner_ribbon';
  readonly windVec?: Vec3;
  readonly weaponId?: string;
  readonly lipSyncAudioPath?: string;
  readonly lipSyncPhrase?: string;
  readonly turntableDegPerSec?: number;
  readonly backgroundHex?: string;
  readonly propAssetIds?: readonly string[];
}

export interface CinemaProofPlateSource {
  readonly backend: 'proof_plate';
  readonly mode: 'aov_4pass_peel' | 'copperplate_card' | 'provenance_plate' | 'exploded_4up';
  readonly title?: string;
  readonly subtitle?: string;
  readonly lines?: readonly string[];
  readonly badgeText?: string;
  readonly footerText?: string;
  readonly showSeal?: boolean;
  readonly showSha256?: boolean;
  readonly showC2pa?: boolean;
  readonly peelDirection?: 'styled_to_rig' | 'rig_to_styled';
  readonly peelAxis?: 'x' | 'y' | 'radial';
  readonly sourceShotId?: string;
  readonly inlineScene?: Record<string, unknown>;
}

export type CinemaShotSource =
  | CinemaUnifiedSceneSource
  | CinemaEvalScriptSource
  | CinemaBlenderAovSource
  | CinemaRigClothSource
  | CinemaProofPlateSource;

export type CinemaShotMotionProfile = 'cinema_60fps' | 'stepped_card' | 'web_ui' | 'proof_still';

export interface CinemaSequenceShot {
  readonly id: string;
  readonly label?: string;
  readonly act?: string;
  readonly fromFrame: number;
  /** Inclusive end frame on the global 60 fps clock. Next shot starts at `toFrame + 1`. */
  readonly toFrame: number;
  readonly source: CinemaShotSource;
  /** Hero Style Cartridge code (`B06`) or canonical ID (`dore_engraving`). */
  readonly cartridgeId: string;
  /** Max 2 medium-harmonious accent cartridges (Restraint Law). */
  readonly accentCartridgeIds?: readonly string[];
  readonly motionProfile?: CinemaShotMotionProfile;
  readonly heroReveal?: boolean;
  readonly detail?: number;
  readonly grit?: number;
  readonly environmentMode?: CompanionEnvironmentMode;
  readonly characterOnly?: boolean;
  readonly camera?: CinemaCameraTrack;
  readonly transition: CinemaTransitionSpec;
  readonly verticalPanX?: number;
  readonly takeB?: {
    readonly cartridgeId?: string;
    readonly detail?: number;
    readonly grit?: number;
    readonly environmentMode?: CompanionEnvironmentMode;
  };
}

export interface CinemaBeatGrid {
  readonly bpm: number;
  readonly timeSigNumerator?: number;
  readonly timeSigDenominator?: number;
  readonly offsetFrames?: number;
  readonly climaxDropFrame: number;
  readonly beatFrames?: readonly number[];
  readonly barFrames?: readonly number[];
}

export const CINEMA_HIT_MARKER_KINDS = [
  'riser',
  'silence_vacuum',
  'hero_impact',
  'drop',
  'style_swap_kick',
  'print_thunk',
  'rig_peel_low',
  'l_cut_bridge',
  'j_cut_prelap',
  'custom',
] as const;
export type CinemaHitMarkerKind = (typeof CINEMA_HIT_MARKER_KINDS)[number];

export interface CinemaAudioHitMarker {
  readonly id: string;
  readonly frame: number;
  readonly kind: CinemaHitMarkerKind;
  readonly durationFrames?: number;
  readonly vacuumMs?: number;
  readonly riserMs?: number;
  readonly bloomMs?: number;
  readonly gainDb?: number;
  readonly pan?: number;
  readonly pitchCents?: number;
  readonly cueRef?: string;
  readonly communicates: string;
}

export interface CinemaAudioBridge {
  readonly shotId: string;
  readonly kind: 'l_cut' | 'j_cut';
  readonly offsetFrames: number;
  readonly crossfadeFrames?: number;
  readonly stemRef?: string;
}

export interface CinemaSoundBriefHeroSound {
  readonly name: string;
  readonly vaultAssetId: string;
  readonly role: string;
}

export interface CinemaPullSheetNeed {
  readonly need: string;
  readonly bespoke?: boolean;
  readonly substitute?: string;
  readonly pitchCents?: number;
}

export type CinemaGate9Profile =
  | 'cinematic_impact'
  | 'ambient_chamber'
  | 'electronic_rave'
  | 'warm_nocturne'
  | 'horror_quiet';

export interface CinemaSoundBrief {
  readonly emotionalArc: string;
  readonly heroSounds: readonly CinemaSoundBriefHeroSound[];
  readonly climaxDropFrame: number;
  readonly sonicCartridgeId: string;
  readonly accentSonicCartridgeId?: string;
  readonly gate9Profile?: CinemaGate9Profile;
  readonly pullSheetSpecs: readonly CinemaPullSheetNeed[];
}

export interface CinemaAudioNote {
  readonly midi: number;
  readonly startBeat: number;
  readonly durationBeats: number;
  readonly velocity?: number;
}

export interface CinemaAudioStemTrack {
  readonly id: string;
  readonly kind: 'vault_foley' | 'soundfont_midi' | 'synth_score' | 'room_bed';
  readonly vaultAssetId?: string;
  readonly program?: number;
  readonly channel?: number;
  readonly ostinato?: boolean;
  readonly gainDb?: number;
  readonly pan?: number;
  readonly startFrame?: number;
  readonly endFrame?: number;
  readonly notes?: readonly CinemaAudioNote[];
}

export type CinemaSignalSource = 'sub_bass' | 'transient' | 'rms' | 'beat_phase';
export type CinemaSignalTarget = 'ink_weight' | 'halftone_energy' | 'rim_light' | 'camera_impulse' | 'grit' | 'bloom';

export interface CinemaSignalCouplingRule {
  readonly id: string;
  readonly source: CinemaSignalSource;
  readonly target: CinemaSignalTarget;
  readonly gain: number;
  readonly bias?: number;
  readonly threshold?: number;
  readonly shotIds?: readonly string[];
}

export interface CinemaAudioSignalEnvelope {
  readonly fps: number;
  readonly totalFrames: number;
  readonly subBass: readonly number[];
  readonly transient: readonly number[];
  readonly rms: readonly number[];
  readonly beatPhase: readonly number[];
}

export interface CinemaVerticalCutdownSpec {
  readonly enabled: boolean;
  readonly width: number;
  readonly height: number;
  readonly safeZoneMarginFrac?: number;
  readonly perShotPanX?: Readonly<Record<string, number>>;
}

export interface CinemaSequenceDoc {
  readonly schema_version: typeof CINEMA_SEQUENCE_SCHEMA_VERSION;
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly seed: number;
  readonly fps: typeof VIDEO_FPS;
  readonly width: number;
  readonly height: number;
  readonly durationFrames: number;
  readonly aspect: '16:9' | '9:16' | '1:1';
  readonly verticalCutdown?: CinemaVerticalCutdownSpec;
  readonly soundBrief: CinemaSoundBrief;
  readonly beatGrid: CinemaBeatGrid;
  readonly shots: readonly CinemaSequenceShot[];
  readonly audioStems?: readonly CinemaAudioStemTrack[];
  readonly hitMarkers: readonly CinemaAudioHitMarker[];
  readonly audioBridges?: readonly CinemaAudioBridge[];
  readonly signalCoupling?: readonly CinemaSignalCouplingRule[];
}

export interface CinemaRenderedPasses {
  readonly width: number;
  readonly height: number;
  readonly frame: number;
  readonly shotId: string;
  readonly shotIndex: number;
  readonly backend: CinemaShotBackend;
  readonly cartridgeId: string;
  readonly cartridgeCode: string;
  readonly accentCartridgeIds: readonly string[];
  readonly finalRgba: Uint8Array;
  /** Albedo G-buffer pass, always labelled `Base Tone` (never Diffuse). */
  readonly baseToneRgba: Uint8Array;
  readonly normalRgba: Uint8Array;
  readonly shadowMask: Uint8Array;
  readonly partIds: Uint8Array;
  readonly depthRgba?: Uint8Array;
  readonly clayRgba?: Uint8Array;
  readonly shotMerkleHash: string;
  readonly cacheHit: boolean;
  readonly ai_generated_pixels: 0;
}

export interface CinemaFrameRenderOpts {
  readonly width?: number;
  readonly height?: number;
  readonly take?: 'A' | 'B';
  readonly audioEnvelopes?: CinemaAudioSignalEnvelope;
  readonly capturePasses?: boolean;
  readonly cacheDir?: string;
  readonly workDir?: string;
  readonly repoRoot?: string;
}

export type CinemaShotRendererFn = (
  doc: CinemaSequenceDoc,
  frame: number,
  opts?: CinemaFrameRenderOpts,
) => Promise<CinemaRenderedPasses> | CinemaRenderedPasses;

export interface CinemaCompiledAudioResult {
  readonly sampleRate: number;
  readonly durationFrames: number;
  readonly totalSamples: number;
  readonly wavPath: string;
  readonly sightPlatePath?: string;
  readonly pcmSha256: string;
  readonly wavSha256: string;
  readonly integratedLufs: number;
  readonly truePeakDbTp: number;
  readonly lraLu: number;
  readonly gate9Pass: boolean;
  readonly gate9Failures: readonly string[];
  readonly pullSheetOk: boolean;
  readonly stagingPct: number;
  readonly envelopes: CinemaAudioSignalEnvelope;
  readonly ai_generated_samples: 0;
}

export interface CinemaAudioCompileOpts {
  readonly outDir: string;
  readonly repoRoot?: string;
  readonly generateSightPlate?: boolean;
}

export type CinemaAudioCompilerFn = (
  doc: CinemaSequenceDoc,
  opts: CinemaAudioCompileOpts,
) => Promise<CinemaCompiledAudioResult>;

export interface CinemaSequenceTimelineSummary {
  readonly schema: typeof CINEMA_SEQUENCE_SCHEMA_VERSION;
  readonly id: string;
  readonly title: string;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly durationFrames: number;
  readonly bpm: number;
  readonly climaxDropFrame: number;
  readonly docSha256: string;
  readonly beatFrames: readonly number[];
  readonly barFrames: readonly number[];
  readonly shots: readonly {
    readonly id: string;
    readonly index: number;
    readonly label: string;
    readonly act?: string;
    readonly fromFrame: number;
    readonly toFrame: number;
    readonly backend: CinemaShotBackend;
    readonly cartridgeId: string;
    readonly cartridgeCode: string;
    readonly accentCartridgeIds: readonly string[];
    readonly transitionKind: CinemaTransitionKind;
    readonly transitionFrames: number;
    readonly heroReveal: boolean;
    readonly merkleHash: string;
    readonly hasTakeB: boolean;
  }[];
  readonly hitMarkers: readonly {
    readonly id: string;
    readonly frame: number;
    readonly kind: CinemaHitMarkerKind;
    readonly vacuumMs?: number;
    readonly communicates: string;
  }[];
  readonly audioStems: readonly {
    readonly id: string;
    readonly kind: CinemaAudioStemTrack['kind'];
    readonly startFrame: number;
    readonly endFrame: number;
    readonly label: string;
  }[];
  readonly audioBridges: readonly CinemaAudioBridge[];
  readonly sightPlateMediaId?: string;
  readonly wavMediaId?: string;
}
