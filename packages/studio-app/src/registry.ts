/**
 * The recipe registry: parameter specs, canonical recipe references and the table of
 * registered recipes. `recipes.ts` re-exports all of it, so callers keep importing from there.
 * This module must stay free of Node and DOM imports.
 *
 * A recipe is a pure function from nothing to a bundle of files. A recipe may also offer a
 * staged `plan(params)`, which splits the work into "build the scenes" and "render the
 * sheet"; a parametrised export records its canonical reference (`tracer?keys=8&weapon=0`) in
 * `telemetry.recipe`, and `resolveRecipe` turns such a reference back into the same bytes.
 */
import { type ExportManifest, type ExportTelemetry, type MotionClip, type PosedRigTrack, type RigPreset } from '@sakugra/contracts';
import { type DenseTrack } from '@sakugra/mocap-bridge';
import { exportSheet, type SheetJob } from '@sakugra/pixel-renderer';

export interface ExportBundle {
  /** Export-relative directory, e.g. `capsule_man/walk`. */
  dir: string;
  files: Record<string, Uint8Array>;
  manifest: ExportManifest;
  telemetry: ExportTelemetry;
  /** SHA-256 of every file, keyed by file name (sorted). */
  hashes: Record<string, string>;
}

// ------------------------------------------------------------------ parameters

export type ParamValue = number | boolean | string;
export type RecipeParams = Record<string, ParamValue>;

/** Longest text parameter unless its spec says otherwise. */
export const TEXT_PARAM_MAX = 2000;

export interface ParamSpec {
  /** `[a-z][a-z0-9_]*` */
  key: string;
  label: string;
  group: 'anatomy' | 'attire' | 'weapon' | 'motion' | 'look';
  kind: 'number' | 'boolean' | 'choice' | 'text';
  default: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  choices?: string[];
  /** Text parameters: the whole value must match this pattern source. */
  pattern?: string;
  /** Text parameters: longest value accepted (default `TEXT_PARAM_MAX`). */
  max_length?: number;
  /** Anatomy factors: the rest widths this factor scales, for the texel read-out (width * value / metres_per_texel). */
  widths_m?: { label: string; width_m: number }[];
}

const PARAM_KEY = /^[a-z][a-z0-9_]*$/;
const RECIPE_ID = /^[a-z0-9][a-z0-9_]*$/;

/** Fill in defaults and check every value. Throws on an unknown key or a value out of range (never clamps). */
export function normalizeParams(specs: readonly ParamSpec[], given: RecipeParams): RecipeParams {
  const out: RecipeParams = {};
  for (const s of specs) out[s.key] = s.default;
  for (const key of Object.keys(given)) {
    const s = specs.find((x) => x.key === key);
    if (!s) throw new Error(`unknown parameter "${key}"`);
    const v = given[key];
    if (s.kind === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`parameter ${key} must be a finite number`);
      if ((s.min !== undefined && v < s.min) || (s.max !== undefined && v > s.max)) throw new Error(`parameter ${key} = ${v} is outside ${s.min}..${s.max}`);
    } else if (s.kind === 'boolean') {
      if (typeof v !== 'boolean') throw new Error(`parameter ${key} must be a boolean`);
    } else if (s.kind === 'choice') {
      if (typeof v !== 'string' || !(s.choices ?? []).includes(v)) throw new Error(`parameter ${key} must be one of ${(s.choices ?? []).join(', ')}`);
    } else {
      const max = s.max_length ?? TEXT_PARAM_MAX;
      if (typeof v !== 'string' || v.length > max) throw new Error(`parameter ${key} must be a string of at most ${max} characters`);
      if (s.pattern && !new RegExp(`^(?:${s.pattern})$`).test(v)) throw new Error(`parameter ${key} has a bad format`);
    }
    out[key] = v;
  }
  return out;
}

/** Canonical recipe reference: the id, plus the non-default parameters sorted by key. */
export function formatRecipeRef(id: string, specs: readonly ParamSpec[], params: RecipeParams): string {
  const full = normalizeParams(specs, params);
  const parts: string[] = [];
  for (const s of [...specs].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    const v = full[s.key];
    if (v === s.default) continue;
    parts.push(`${s.key}=${typeof v === 'boolean' ? (v ? '1' : '0') : typeof v === 'number' ? String(v) : encodeURIComponent(v)}`);
  }
  return parts.length ? `${id}?${parts.join('&')}` : id;
}

/** Split a recipe reference into its id and raw (string) parameter values. */
export function splitRecipeRef(ref: string): { id: string; raw: Record<string, string> } {
  const q = ref.indexOf('?');
  const id = q >= 0 ? ref.slice(0, q) : ref;
  const raw: Record<string, string> = {};
  if (q >= 0 && q < ref.length - 1) {
    for (const part of ref.slice(q + 1).split('&')) {
      const e = part.indexOf('=');
      const key = e >= 0 ? part.slice(0, e) : part;
      if (!PARAM_KEY.test(key) || e < 0) throw new Error(`bad parameter "${part}" in recipe reference`);
      if (key in raw) throw new Error(`parameter ${key} is given twice`);
      try {
        raw[key] = decodeURIComponent(part.slice(e + 1));
      } catch {
        throw new Error(`parameter ${key} is not valid percent-encoding`);
      }
    }
  }
  return { id, raw };
}

function typedParams(specs: readonly ParamSpec[], raw: Record<string, string>): RecipeParams {
  const out: RecipeParams = {};
  for (const key of Object.keys(raw)) {
    const s = specs.find((x) => x.key === key);
    if (!s) throw new Error(`unknown parameter "${key}"`);
    const v = raw[key];
    if (s.kind === 'number') {
      if (!/^-?\d+(\.\d+)?(e-?\d+)?$/.test(v)) throw new Error(`parameter ${key} must be a number`);
      out[key] = Number(v);
    } else if (s.kind === 'boolean') {
      if (v !== '1' && v !== '0') throw new Error(`parameter ${key} must be 1 or 0`);
      out[key] = v === '1';
    } else out[key] = v;
  }
  return out;
}

// -------------------------------------------------------------------- registry

/** One end-effector axis of a capture: the curve before and after the cartoon filter, metres per dense tick. */
export interface PipelineChannel {
  raw: Float64Array;
  filtered: Float64Array;
}

/** What a recipe built on mocap-bridge `runPipeline` shows in the Curve Lab. Preview only. */
export interface PipelinePreview {
  /** Dense tick length (ms) and number of dense ticks of the loop or one-shot. */
  tick_ms: number;
  n_ticks: number;
  periodic: boolean;
  /** `<effector>.<x|y|z>` -> raw (stage 4) and filtered (stage 5) position, metres. */
  channels: Record<string, PipelineChannel>;
  /** The picked keys, in clip order, on the dense tick axis. */
  keys: { tick: number; pinned: boolean; reason: string; moved: boolean; rel_duration: number }[];
  /** Automatic pins a hand-made pin crowded out. */
  dropped_pins: { tick: number; reason: string }[];
  /** Smallest silhouette change between consecutive keys, texels. */
  min_change: number;
  symmetric: boolean;
  /** One sentence per stage, from the pipeline's own diagnostics. */
  stages: string[];
  /** Where the capture came from. */
  capture: string;
}

/** Preview-only data for the studio (3D viewport, Curve Lab). It never reaches an exported file. */
export interface RecipePreview {
  preset: RigPreset;
  clip: MotionClip;
  track: PosedRigTrack;
  /** The dense track the keys were picked from, when the recipe has one. */
  dense: DenseTrack | null;
  /** The same track before key-pose overrides were written into it. */
  dense_source: DenseTrack | null;
  key_ticks: number[];
  /** Set by recipes whose clip comes from mocap-bridge `runPipeline`. */
  pipeline?: PipelinePreview;
}

export interface RecipePlan {
  /** Canonical reference that reproduces this plan (written to `telemetry.recipe`). */
  ref: string;
  dir: string;
  /** Everything the renderer needs: one FrameScene per key column, camera, look, palette. */
  job: SheetJob;
  /** Turn the rendered sheet into the final bundle (adds telemetry and hashes). */
  finish: (exp: ReturnType<typeof exportSheet>) => ExportBundle;
  preview: RecipePreview;
}

export interface RecipeDef {
  id: string;
  title: string;
  /** The canonical export with default parameters. */
  run: () => ExportBundle;
  params: ParamSpec[];
  /** Optional staged form: live streaming, the Texel Inspector and parameters need it. */
  plan?: (params: RecipeParams) => RecipePlan;
  /**
   * Optional: rewrite text parameters to their one canonical spelling, so two spellings of the
   * same value give one reference. Must be idempotent, and throws on a malformed value.
   */
  canon?: (params: RecipeParams) => RecipeParams;
}

/** Render a plan to its bundle. `plan.finish(exportSheet(plan.job))` is all a recipe run is. */
export function runPlan(plan: RecipePlan): ExportBundle {
  return plan.finish(exportSheet(plan.job));
}

const DEFS: Record<string, RecipeDef> = {};
/** Recipe id -> canonical run. Kept as a plain record: gate 2 and Stage 1 callers index it directly. */
export const RECIPES: Record<string, () => ExportBundle> = {};

export function registerRecipe(def: RecipeDef): void {
  if (!RECIPE_ID.test(def.id)) throw new Error(`recipe id "${def.id}" must match [a-z0-9][a-z0-9_]*`);
  if (DEFS[def.id]) throw new Error(`recipe "${def.id}" is already registered`);
  const keys = new Set<string>();
  for (const p of def.params) {
    if (!PARAM_KEY.test(p.key) || keys.has(p.key)) throw new Error(`recipe ${def.id}: bad or duplicate parameter key "${p.key}"`);
    keys.add(p.key);
  }
  if (def.params.length > 0 && !def.plan) throw new Error(`recipe ${def.id}: parameters need a plan`);
  DEFS[def.id] = def;
  RECIPES[def.id] = def.run;
}

/** Registered recipes, sorted by id. */
export function listRecipes(): RecipeDef[] {
  return Object.keys(DEFS).sort().map((id) => DEFS[id]);
}

export function getRecipe(id: string): RecipeDef | undefined {
  return Object.prototype.hasOwnProperty.call(DEFS, id) ? DEFS[id] : undefined;
}

export interface ResolvedRecipe {
  def: RecipeDef;
  /** Full parameter set (defaults filled in). */
  params: RecipeParams;
  /** Canonical reference. */
  ref: string;
  run: () => ExportBundle;
  plan: (() => RecipePlan) | null;
}

/** Resolve `id` or `id?key=value&...`. Throws `unknown recipe "..."` or a parameter error. */
export function resolveRecipe(ref: string): ResolvedRecipe {
  const { id, raw } = splitRecipeRef(ref);
  const def = getRecipe(id);
  if (!def) throw new Error(`unknown recipe "${ref}"`);
  let params: RecipeParams;
  try {
    params = normalizeParams(def.params, typedParams(def.params, raw));
    if (def.canon) params = def.canon(params);
  } catch (e) {
    throw new Error(`recipe ${id}: ${(e as Error).message}`);
  }
  const canonical = formatRecipeRef(id, def.params, params);
  const plan = def.plan ? (): RecipePlan => def.plan!(params) : null;
  // The bare id always runs the registered function itself.
  return { def, params, ref: canonical, run: canonical === id ? def.run : (): ExportBundle => runPlan(plan!()), plan };
}
