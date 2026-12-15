/**
 * Export recipes and the recipe registry. A recipe is a pure function from nothing to a
 * bundle of files, so the Node CLI and the browser Web Worker run exactly the same code and
 * must produce the same SHA-256 for every file (gate 2). This module must stay free of Node
 * and DOM imports.
 *
 * Adding recipes (Stage 3 adds the cast) needs no change to the worker, the CLI or the
 * server: call `registerRecipe` from a module listed in `recipePacks.ts`.
 *
 * A recipe may also offer a staged `plan(params)`. The plan splits the work into
 * "build the scenes" and "render the sheet", which lets the Render Kernel Worker stream
 * cells while a job runs, and it takes parameters. A parametrised export records its
 * canonical reference (`tracer?keys=8&weapon=0`) in `telemetry.recipe`; `resolveRecipe`
 * turns such a reference back into the same bytes, so gate 2 can re-run it unchanged.
 *
 * The registry itself lives in `registry.ts` and is re-exported here.
 */
import { DEG2RAD, ExportTelemetry, FrameSceneBuilder, LookSpec, PALETTES, RAMP_SPECS, RigPreset, SCHEMA_VERSION, assertValid, cos, hashFrameScene, paletteRgb, sha256Hex, sin, standardCamera, type FrameScene } from '@sakugra/contracts';
import { appendCloth, simulateCloth } from '@sakugra/cloth-sim';
import { denseToClip, pickKeysUniform, synthWalkDense } from '@sakugra/mocap-bridge';
import { SAKUGRA_PIXEL, DEFAULT_OPTIONS, cellRgba, exportSheet, jsonBytes, renderCell, renderCellWith, resolvePatches, type SheetJob, type StrokeModes } from '@sakugra/pixel-renderer';
import { CAPSULE_LEG, appendAnchors, appendBody, appendWeapon, capsuleManPreset, measureLimbRings, poseTrack, restClip, tracerBlade } from '@sakugra/rig-core';
import { cellPatchTarget } from './adapters/explainTexel.ts';
import { DEFAULT_LOOK, LOOK_IDS, getLook } from './adapters/looks.ts';
import { PATCHES_MAX_LENGTH, PATCHES_PATTERN, formatPatches, parsePatches } from './adapters/pixelPatch.ts';
import { MOCAP_WALK_TITLE, canonMocapWalkParams, mocapWalkParamSpecs, mocapWalkPlan, runMocapWalk } from './mocapRecipe.ts';
import { formatRecipeRef, normalizeParams, registerRecipe, runPlan, type ExportBundle, type ParamSpec, type RecipeParams, type RecipePlan } from './registry.ts';
import { POSE_OVERRIDES_PATTERN, applyPoseOverrides, parsePoseOverrides } from './tracerOverrides.ts';
import { tracerStreamer } from './tracerStreamer.ts';

export * from './registry.ts';
export { tracerStreamer } from './tracerStreamer.ts';
export { canonMocapWalkParams, mocapWalkPlan, runMocapWalk } from './mocapRecipe.ts';

// --------------------------------------------------------------------- tracer

const LIGHT_AZ_DEFAULT = -45;
const LIGHT_EL_DEFAULT = 55;

function tracerParamSpecs(base: RecipeParams): ParamSpec[] {
  const p = capsuleManPreset();
  const width = (tube: string, bone: string): { label: string; width_m: number } => {
    let rx = 0;
    for (const t of p.tubes) if (t.id === tube) for (const r of t.rings) if (r.bone === bone && r.rx > rx) rx = r.rx;
    return { label: bone, width_m: 2 * rx };
  };
  const scale = (key: string, label: string, widths: { label: string; width_m: number }[]): ParamSpec => ({ key, label, group: 'anatomy', kind: 'number', default: 1, min: 0.7, max: 1.3, step: 0.05, widths_m: widths });
  const specs: ParamSpec[] = [
    scale('trunk_scale', 'Trunk width', [width('trunk', 'Spine'), width('trunk', 'Hips')]),
    scale('head_scale', 'Head size', [width('trunk', 'Head')]),
    scale('arm_scale', 'Arm thickness', [width('arm_r', 'RightUpperArm'), width('arm_r', 'RightLowerArm')]),
    scale('leg_scale', 'Leg thickness', [width('leg_r', 'RightUpperLeg'), width('leg_r', 'RightLowerLeg')]),
    { key: 'weapon', label: 'Light blade', group: 'weapon', kind: 'boolean', default: true },
    { key: 'scarf', label: 'Throat streamer', group: 'attire', kind: 'boolean', default: true },
    { key: 'keys', label: 'Key poses', group: 'motion', kind: 'choice', default: '4', choices: ['4', '8'] },
    { key: 'ov', label: 'Key overrides', group: 'motion', kind: 'text', default: '', pattern: POSE_OVERRIDES_PATTERN },
    { key: 'look', label: 'Look', group: 'look', kind: 'choice', default: DEFAULT_LOOK, choices: [...LOOK_IDS] },
    { key: 'light_az', label: 'Light azimuth (deg)', group: 'look', kind: 'number', default: LIGHT_AZ_DEFAULT, min: -180, max: 180, step: 5 },
    { key: 'light_el', label: 'Light elevation (deg)', group: 'look', kind: 'number', default: LIGHT_EL_DEFAULT, min: 0, max: 85, step: 5 },
    { key: 'outline', label: 'Outline', group: 'look', kind: 'choice', default: 'outside', choices: ['outside', 'inside', 'none'] },
    { key: 'px', label: 'PixelPatch', group: 'look', kind: 'text', default: '', pattern: PATCHES_PATTERN, max_length: PATCHES_MAX_LENGTH },
  ];
  return specs.map((s) => (s.key in base ? { ...s, default: base[s.key] } : s));
}

/** Capsule-Man with anatomy factors applied. A factor of exactly 1 leaves every number untouched. */
function scaledCapsuleMan(trunk: number, head: number, arm: number, leg: number): RigPreset {
  const preset = capsuleManPreset();
  if (trunk === 1 && head === 1 && arm === 1 && leg === 1) return preset;
  const factor = (tube: string, bone: string): number => (tube === 'trunk' ? (bone === 'Head' ? head : trunk) : tube.startsWith('arm') ? arm : leg);
  const out: RigPreset = {
    ...preset,
    skeleton: {
      ...preset.skeleton,
      // the shoulder joints ride on the trunk surface
      bones: preset.skeleton.bones.map((b) => (trunk !== 1 && (b.name === 'LeftUpperArm' || b.name === 'RightUpperArm') ? { ...b, rest_pos: [b.rest_pos[0] * trunk, b.rest_pos[1], b.rest_pos[2]] as [number, number, number] } : b)),
    },
    tubes: preset.tubes.map((t) => ({
      ...t,
      rings: t.rings.map((r) => {
        const k = factor(t.id, r.bone);
        return k === 1 ? r : { ...r, rx: r.rx * k, rz: r.rz * k, offset: [r.offset[0] * k, r.offset[1] * k] as [number, number] };
      }),
    })),
    capsules: preset.capsules.map((c) => (c.id === 'torso' && trunk !== 1 ? { ...c, radius: c.radius * trunk } : c.id === 'head' && head !== 1 ? { ...c, radius: c.radius * head } : c)),
  };
  assertValid(RigPreset, out, 'capsule_man (scaled)');
  return out;
}

interface TracerVariant {
  /** Recipe id and clip id of this variant. */
  id: string;
  anim: string;
  specs: ParamSpec[];
}

/**
 * The Phase 0.5 tracer as a staged plan: Capsule-Man + light blade + 4-rung streamer +
 * cyclic walk. With default parameters every step and every number is exactly the Stage 1
 * tracer (the golden hashes pin that).
 */
/** One spelling per patch list: cells sorted, edits sorted, the last write of a texel kept. */
function canonTracerParams(params: RecipeParams): RecipeParams {
  const px = params.px as string;
  return px === '' ? params : { ...params, px: formatPatches(parsePatches(px, 'walk')) };
}

function tracerVariantPlan(variant: TracerVariant, given: RecipeParams): RecipePlan {
  const params = canonTracerParams(normalizeParams(variant.specs, given));
  const ref = formatRecipeRef(variant.id, variant.specs, params);
  const preset = scaledCapsuleMan(params.trunk_scale as number, params.head_scale as number, params.arm_scale as number, params.leg_scale as number);
  const weapon = params.weapon ? tracerBlade() : null;
  const camera = standardCamera(96);
  // pixel-renderer LOOKS; LOOKS.sakugra_pixel is the SAKUGRA_PIXEL object itself
  const baseLook = params.look === DEFAULT_LOOK ? SAKUGRA_PIXEL : getLook(params.look as string);
  let look = baseLook;
  const relit = params.light_az !== LIGHT_AZ_DEFAULT || params.light_el !== LIGHT_EL_DEFAULT;
  if (relit || params.outline !== 'outside') {
    // an outline left at its default keeps the look's own outline, except on the Stage 1 look, where "outside" is that look's outline
    look = params.outline !== 'outside' || baseLook === SAKUGRA_PIXEL ? { ...baseLook, outline_mode: params.outline as LookSpec['outline_mode'] } : { ...baseLook };
    if (relit) {
      // camera space: x right, y up, z toward the viewer; azimuth turns from +z toward +x
      const az = (params.light_az as number) * DEG2RAD;
      const el = (params.light_el as number) * DEG2RAD;
      look.light_dir = [sin(az) * cos(el), sin(el), cos(az) * cos(el)];
    }
    assertValid(LookSpec, look, 'look');
  }
  const palette = PALETTES.hero;
  const ramps = RAMP_SPECS.hero;

  // 1. mocap-bridge: dense track -> cyclic keys (optionally with key-pose overrides)
  const dense0 = synthWalkDense(600);
  const keyTicks = pickKeysUniform(dense0, Number(params.keys));
  const overrides = parsePoseOverrides(params.ov as string);
  const dense = applyPoseOverrides(dense0, keyTicks, overrides);
  const clip = denseToClip(dense, keyTicks, { id: variant.anim, cell: [96, 96], metres_per_texel: camera.metres_per_texel, nominal_velocity: [0, 0, 1.2], leg: CAPSULE_LEG });
  // 2. rig-core: FK on the shared C1 law
  const track = poseTrack(preset, clip);
  const rest = poseTrack(preset, restClip(clip));
  // 3. cloth-sim: one-way, driven by the PosedRigTrack
  const streamer = params.scarf ? tracerStreamer() : null;
  const cloth = streamer ? simulateCloth(streamer, track, camera.metres_per_texel) : null;
  const nPart = streamer ? streamer.rows * streamer.cols * 3 : 0;
  // 4. FrameScene per key
  const scene = (frame: number, tick: number, particles: ArrayLike<number> | null): FrameScene => {
    const b = new FrameSceneBuilder(frame, tick * track.tick_ms);
    appendBody(b, preset, track, tick);
    if (weapon) appendWeapon(b, weapon, track, tick, 100);
    if (streamer && particles) appendCloth(b, streamer, particles, 200);
    appendAnchors(b, preset, track, tick);
    return b.finish();
  };
  const scenes = track.key_ticks.map((tick, k) => scene(k, tick, cloth ? cloth.bake.positions.subarray(k * nPart, (k + 1) * nPart) : null));
  // 5. pixel-renderer: 8-row sheets. Hand-painted texels (the `px` parameter) are drawn by the kernel.
  const patches = parsePatches(params.px as string, clip.id);
  const job: SheetJob = {
    character: preset.id,
    anim: clip.id,
    weapon: weapon ? weapon.id : null,
    camera,
    look,
    palette,
    ramps,
    scenes,
    fps: clip.fps,
    loop: clip.periodic,
    base_tick_ms: clip.base_tick_ms,
    rel_durations: clip.keys.map((k) => k.rel_duration),
    key_flags: clip.keys.map((k) => k.flags),
    seed: streamer ? streamer.wind.seed : 0,
  };
  if (patches.length > 0) job.patches = patches;
  const finish = (exp: ReturnType<typeof exportSheet>): ExportBundle => {
    // 6. loop closure proof: frame 0 re-rendered from the cloth state after +T and +2T
    const rgb = paletteRgb(palette);
    // The texels painted on frame 0 of the sheet belong to frame 0, so the proof carries the same edits.
    const frame0Hash = patches.length > 0 ? hashFrameScene(scenes[0]) : '';
    const frame0 = (particles: ArrayLike<number> | null): string[] => {
      const sc = scene(0, track.key_ticks[0], particles);
      const out: string[] = [];
      for (let row = 0; row < 8; row++) {
        const modes: StrokeModes = new Map(Object.keys(exp.sheet.strokeModes).map((g) => [Number(g), exp.sheet.strokeModes[g][row]]));
        const edits = patches.length > 0 ? resolvePatches(patches, cellPatchTarget(job, row, 0, frame0Hash)).edits : [];
        out.push(sha256Hex(cellRgba(edits.length > 0 ? renderCellWith(sc, camera, row, look, ramps, modes, { ...DEFAULT_OPTIONS, edits }) : renderCell(sc, camera, row, look, ramps, modes), rgb)));
      }
      return out;
    };
    const telemetry: ExportTelemetry = {
      schema_version: SCHEMA_VERSION,
      recipe: ref,
      limb_rings: measureLimbRings(preset, track, rest),
      ink_pairs: exp.sheet.inkPairs,
      flagged_texels: exp.sheet.flaggedTexels,
      stroke_modes: exp.sheet.strokeModes,
      cloth: streamer && cloth ? [{ spec_id: streamer.id, ...cloth.bake.telemetry }] : [],
      loop: cloth
        ? { frame0_after_T_sha256: frame0(cloth.loop.afterT), frame0_after_2T_sha256: frame0(cloth.loop.after2T), residual_2T_texels: cloth.loop.residual_2T_texels }
        : { frame0_after_T_sha256: frame0(null), frame0_after_2T_sha256: frame0(null), residual_2T_texels: 0 },
      motion_n_min: 12,
    };
    assertValid(ExportTelemetry, telemetry, 'telemetry');
    const files: Record<string, Uint8Array> = { ...exp.files, 'telemetry.json': jsonBytes(telemetry) };
    const hashes: Record<string, string> = {};
    for (const name of Object.keys(files).sort()) hashes[name] = sha256Hex(files[name]);
    return { dir: `${preset.id}/${clip.id}`, files, manifest: exp.manifest, telemetry, hashes };
  };
  return { ref, dir: `${preset.id}/${clip.id}`, job, finish, preview: { preset, clip, track, dense, dense_source: dense0, key_ticks: keyTicks } };
}

const TRACER: TracerVariant = { id: 'tracer', anim: 'walk', specs: tracerParamSpecs({}) };
const TRACER_WALK8: TracerVariant = { id: 'tracer_walk8', anim: 'walk8', specs: tracerParamSpecs({ keys: '8' }) };

/** Staged tracer. `tracerPlan()` with no parameters is the Phase 0.5 tracer bullet. */
export function tracerPlan(params: RecipeParams = {}): RecipePlan {
  return tracerVariantPlan(TRACER, params);
}

/** Phase 0.5 tracer bullet: Capsule-Man + light blade + 4-rung streamer + 4-key cyclic walk. */
export function runTracer(): ExportBundle {
  return runPlan(tracerPlan());
}

/** The same walk sampled at 8 keys: a second registered recipe, so "every recipe" is more than one. */
export function runTracerWalk8(): ExportBundle {
  return runPlan(tracerVariantPlan(TRACER_WALK8, {}));
}

registerRecipe({ id: 'tracer', title: 'Capsule-Man tracer: 4-key walk, light blade, streamer', run: runTracer, params: TRACER.specs, plan: tracerPlan, canon: canonTracerParams });
registerRecipe({ id: 'tracer_walk8', title: 'Capsule-Man tracer: 8-key walk', run: runTracerWalk8, params: TRACER_WALK8.specs, plan: (p) => tracerVariantPlan(TRACER_WALK8, p), canon: canonTracerParams });
registerRecipe({ id: 'mocap_walk', title: MOCAP_WALK_TITLE, run: runMocapWalk, params: mocapWalkParamSpecs(), plan: mocapWalkPlan, canon: canonMocapWalkParams });
