/**
 * Messages between the page and the Render Kernel Worker. Plain data and typed arrays only.
 *
 * Two generations share the channel:
 *  - Stage 1 (`BakeRequest` -> `BakeReply`, no `type` field): what `window.cfRunRecipe` and
 *    gate 2 use. Its shape and behaviour are frozen.
 *  - Phase 1 (`KernelRequest` -> `KernelEvent`, with a `type` field): live jobs that stream
 *    cells, cancel, the Texel Inspector, plates, preset previews, PixelPatch previews, the
 *    ring GIF and portraits.
 */
import { type PixelPatch } from '@sakugra/contracts';
import { type TexelExplanation } from '../adapters/explainTexel.ts';
import { type AdapterStatus } from '../adapters/status.ts';
import { type CastPresetEntry } from '../adapters/castPresets.ts';
import { type LookEntry } from '../adapters/looks.ts';
import { type PatchReport } from '../adapters/pixelPatch.ts';
import { type PortraitHeadPreset, type PortraitReport } from '../adapters/portrait.ts';
import { type PipelinePreview } from '../registry.ts';
import { type ParamSpec, type RecipeParams } from '../recipes.ts';

// ------------------------------------------------------------------- Stage 1

export interface BakeRequest {
  id: number;
  recipe: string;
  withFiles: boolean;
}
export interface BakeReply {
  id: number;
  ok: boolean;
  error?: string;
  /** Global scope class name: `DedicatedWorkerGlobalScope` proves this ran in a worker. */
  scope: string;
  hashes?: Record<string, string>;
  dir?: string;
  files?: Record<string, Uint8Array>;
  ms?: number;
}

// ------------------------------------------------------------------- Phase 1

export interface RecipeInfo {
  id: string;
  title: string;
  staged: boolean;
  params: ParamSpec[];
}

export interface JobRequest {
  type: 'job';
  id: number;
  /** Recipe reference: an id, optionally with parameters. */
  recipe: string;
  /** Cell to enlarge while the job runs. */
  focus?: { row: number; col: number };
  /** Integer enlargement of the focus view. Default 12. */
  scale?: number;
  /** Floor tone (rrggbb) behind the enlarged view. */
  floor?: string;
  /** Return the exported files with the final event. */
  withFiles?: boolean;
}
export interface CancelRequest {
  type: 'cancel';
  id: number;
}
export interface DescribeRequest {
  type: 'describe';
  id: number;
}
export interface InspectRequest {
  type: 'inspect';
  id: number;
  recipe: string;
  row: number;
  col: number;
  x: number;
  y: number;
}
export interface PlateRequest {
  type: 'plate';
  id: number;
  a: { w: number; h: number; rgba: Uint8Array };
  b: { w: number; h: number; rgba: Uint8Array };
  /** rrggbb per palette index: every opaque texel of A and B must be one of these colours. */
  palette: string[];
  /** Integer enlargement, 12 to 14 (default 12). */
  scale?: number;
  floor?: string;
}
export interface PresetRequest {
  type: 'preset';
  id: number;
  preset: string;
  /** `rest` (default) or a gameplay state of rig-core. */
  state?: string;
  /** Key column of the state to pose (default 0). */
  key?: number;
  /** Look id of pixel-renderer LOOKS (default sakugra_pixel). */
  look?: string;
}
/** Editor preview of one cell with a PixelPatch painted on it (pixel-renderer applyPixelPatch). */
export interface PatchPreviewRequest {
  type: 'patch_preview';
  id: number;
  /** Recipe reference on the bench. Its own `px` patches are ignored: the preview starts from the unpatched cell. */
  recipe: string;
  row: number;
  col: number;
  /** The patch to preview, or null for the unpatched cell. */
  patch: PixelPatch | null;
}
export interface RingGifRequest {
  type: 'ring_gif';
  id: number;
  recipe: string;
  /** Integer enlargement (default 2). */
  scale?: number;
  floor?: string;
  layout?: 'ring' | 'turn';
}
export interface PortraitRequest {
  type: 'portrait';
  id: number;
  look?: string;
  ramp_spec?: string;
  preset?: PortraitHeadPreset;
  /** Face landmarks of a capture: x, y, z per landmark in tracker form. Omitted = the synthetic face. */
  points?: Float32Array;
  aspect?: number;
  yaw_deg?: number;
  pitch_deg?: number;
  roll_deg?: number;
  cheek_hollow?: number;
  brow_veil?: number;
  jaw_stubble?: number;
  cranium_hair?: boolean;
  mocap_blend?: number;
  photo_luma?: Uint8Array;
  photo_w?: number;
  photo_h?: number;
  with_dialogue_pack?: boolean;
}
export type KernelRequest = JobRequest | CancelRequest | DescribeRequest | InspectRequest | PlateRequest | PresetRequest | PatchPreviewRequest | RingGifRequest | PortraitRequest;

/** Preview-only data: the skeleton over the clip, the dense track and the lofted key meshes. */
export interface PlanPreview {
  preset_id: string;
  clip_id: string;
  bones: string[];
  /** Parent index per bone, -1 for the root. */
  parents: number[];
  tick_ms: number;
  n_ticks: number;
  period_ms: number;
  periodic: boolean;
  fps: number;
  key_ticks: number[];
  rel_durations: number[];
  key_flags: { contact_l: boolean; contact_r: boolean; hit: boolean; smear: boolean }[];
  /** World joint positions, n_ticks * bones * 3, metres. */
  pos: Float64Array;
  /** World joint rotations (x, y, z, w), n_ticks * bones * 4. */
  rot: Float64Array;
  /** Bone lengths in metres; a bone runs along its local +Y. */
  lengths: number[];
  dense: { tick_ms: number; period_ms: number; channels: Record<string, Float64Array> } | null;
  /** The dense track before key-pose overrides (the curve the keys were picked from). */
  dense_source: { tick_ms: number; period_ms: number; channels: Record<string, Float64Array> } | null;
  /** One triangle mesh per key column for the 3D viewport: positions (metres), indices, RGB per triangle. */
  meshes: { positions: Float32Array; indices: Uint32Array; colors: Uint8Array }[];
  /** Curves, keys and stage diagnostics of a recipe built on mocap-bridge runPipeline; null for the others. */
  pipeline: PipelinePreview | null;
}

/** What the renderer said about one PixelPatch of a job. */
export interface PatchOutcome extends PatchReport {
  dir: string;
  frame: number;
  edits: number;
}

export type KernelEvent =
  | { type: 'described'; id: number; scope: string; recipes: RecipeInfo[]; adapters: AdapterStatus[]; presets: CastPresetEntry[]; preset_states: string[]; looks: LookEntry[]; plate_scales: number[] }
  | { type: 'stage'; id: number; stage: 'plan' | 'cells' | 'export' | 'verify' }
  | {
      type: 'planned';
      id: number;
      ref: string;
      dir: string;
      params: RecipeParams;
      cell: [number, number];
      columns: number;
      metres_per_texel: number;
      palette_id: string;
      /** rrggbb per palette index. */
      palette: string[];
      geometry: string[];
      anim: string;
      preview: PlanPreview;
    }
  | { type: 'cell'; id: number; row: number; col: number; w: number; h: number; rgba: Uint8Array; seq: number; total: number }
  | { type: 'view'; id: number; row: number; col: number; scale: number; w: number; h: number; rgba: Uint8Array }
  | {
      type: 'done';
      id: number;
      ok: true;
      scope: string;
      ref: string;
      dir: string;
      hashes: Record<string, string>;
      files?: Record<string, Uint8Array>;
      /** Every streamed cell equals the same cell of the exported diffuse sheet. */
      cells_match_export: boolean;
      /** One entry per PixelPatch of the recipe, as the exported sheet reported it. */
      patch_reports: PatchOutcome[];
      cells: number;
      ms: number;
      ms_plan: number;
      ms_cells: number;
      ms_export: number;
    }
  | { type: 'cancelled'; id: number; after_cells: number }
  | { type: 'error'; id: number; error: string }
  | { type: 'inspected'; id: number; texel: TexelExplanation; ref: string }
  | { type: 'plated'; id: number; w: number; h: number; rgba: Uint8Array; /** Texel rectangle [x, y, w, h] both panels show; it may reach outside the cell. */ crop: [number, number, number, number]; scale: number; right_x: number; diff: number }
  | {
      type: 'preset_cells';
      id: number;
      preset: string;
      state: string;
      key: number;
      keys: number;
      look: string;
      cell: [number, number];
      metres_per_texel: number;
      palette_id: string;
      weapon: string | null;
      weapon_note: string;
      /** Triangles and strokes of the scene: the dressed character has more than the bare body. */
      triangles: number;
      strokes: number;
      cells: { row: number; w: number; h: number; rgba: Uint8Array; opaque: number }[];
      widths_tx: { tube: string; bone: string; width_tx: number }[];
    }
  | {
      type: 'patch_previewed';
      id: number;
      ref: string;
      row: number;
      col: number;
      w: number;
      h: number;
      /** 1x RGBA of the cell with the patch painted on it (the unpatched cell when the patch did not apply). */
      rgba: Uint8Array;
      /** The renderer's verdict, or null when no patch was given. */
      report: PatchReport | null;
      /** After an applied patch: what the gates would count on this cell. */
      checks: { orphans: number; border: number; confetti: number } | null;
    }
  | { type: 'ring_gif'; id: number; ref: string; bytes: Uint8Array; width: number; height: number; frames: number; delays_cs: number[]; scale: number; layout: 'ring' | 'turn'; sha256: string }
  | {
      type: 'portrait';
      id: number;
      w: number;
      h: number;
      rgba: Uint8Array;
      source: 'capture' | 'synthetic' | 'sculpt';
      look: string;
      ramp_spec: string;
      palette_id: string;
      report: PortraitReport;
      chiaroscuro_score: number;
      sha256: string;
      bust?: { w: number; h: number; rgba: Uint8Array };
      talk_strip?: { w: number; h: number; rgba: Uint8Array };
    };

export type KernelEventOf<T extends KernelEvent['type']> = Extract<KernelEvent, { type: T }>;
