/**
 * The `mocap_walk` recipe: a capture solved onto Capsule-Man by mocap-bridge `runPipeline`,
 * then posed, dressed with the tracer's streamer and rendered like every other recipe.
 * It is what the Mocap & Curve Lab works on: the raw and filtered curves it shows are this
 * run's stage 4 and stage 5 output, and the keys moved in the lab are the `ko` parameter,
 * applied by mocap-bridge `applyKeyOverrides`.
 *
 * The capture is mocap-bridge's synthetic walking actor filmed by its synthetic camera
 * (there is no recorded footage on the build machine); the scene assembly follows
 * `packages/mocap-bridge/scripts/bake.ts`. Pure, no Node or DOM imports.
 */
import { ExportTelemetry, FrameSceneBuilder, PALETTES, RAMP_SPECS, SCHEMA_VERSION, assertValid, paletteRgb, qRotate, sha256Hex, standardCamera, type FrameScene, type Quat, type Vec3, type WeaponSpec } from '@sakugra/contracts';
import { appendCloth, simulateCloth } from '@sakugra/cloth-sim';
import { type PipelineResult } from '@sakugra/mocap-bridge';
import { SAKUGRA_PIXEL, cellRgba, exportSheet, jsonBytes, renderCell, type SheetJob, type StrokeModes } from '@sakugra/pixel-renderer';
import { appendAnchors, appendBody, appendWeapon, capsuleManPreset, measureLimbRings, poseTrack, restClip, tracerBlade } from '@sakugra/rig-core';
import { KEY_OVERRIDES_PATTERN, formatKeyOverrides, overridePipeline, parseKeyOverrides } from './adapters/keyOverrides.ts';
import { CAPTURE_KINDS, captureNote, pipelinePreview, solveCapture, syntheticWalkCapture, type CaptureKind } from './adapters/mocapPipeline.ts';
import { formatRecipeRef, normalizeParams, runPlan, type ExportBundle, type ParamSpec, type RecipeParams, type RecipePlan } from './registry.ts';
import { tracerStreamer } from './tracerStreamer.ts';

export const MOCAP_WALK_ID = 'mocap_walk';
export const MOCAP_WALK_TITLE = 'Capsule-Man walk solved from a (synthetic) capture by the mocap pipeline';

export function mocapWalkParamSpecs(): ParamSpec[] {
  return [
    { key: 'capture', label: 'Capture', group: 'motion', kind: 'choice', default: 'clean', choices: [...CAPTURE_KINDS] },
    { key: 'ko', label: 'Key overrides', group: 'motion', kind: 'text', default: '', pattern: KEY_OVERRIDES_PATTERN },
  ];
}

/** A weapon's tip and blade base in the local frame of its socket bone. */
function weaponOnBone(w: WeaponSpec): { bone: string; tip: Vec3; base: Vec3 } {
  const at = (p: readonly number[]): Vec3 => {
    const r = qRotate(w.socket.rot as Quat, [p[0], p[1], p[2]]);
    return [w.socket.pos[0] + r[0], w.socket.pos[1] + r[1], w.socket.pos[2] + r[2]];
  };
  return { bone: w.socket.bone, tip: at(w.tip), base: at(w.shafts[0]?.a ?? [0, 0, 0]) };
}

// Stages 1 to 5 depend on the capture alone and are pure, so one run per capture kind is kept.
const solved = new Map<CaptureKind, PipelineResult>();

function solve(kind: CaptureKind): PipelineResult {
  let r = solved.get(kind);
  if (!r) {
    const preset = capsuleManPreset();
    r = solveCapture(syntheticWalkCapture(kind), preset.skeleton, { id: MOCAP_WALK_ID, rest_pose: preset.rest_pose, weapon: weaponOnBone(tracerBlade()) });
    solved.set(kind, r);
  }
  return r;
}

/** One spelling per override list (`pin:007` is `pin:7`). The order is kept: it is part of the meaning. */
export function canonMocapWalkParams(params: RecipeParams): RecipeParams {
  const ko = params.ko as string;
  return ko === '' ? params : { ...params, ko: formatKeyOverrides(parseKeyOverrides(ko)) };
}

export function mocapWalkPlan(given: RecipeParams = {}): RecipePlan {
  const specs = mocapWalkParamSpecs();
  const params = canonMocapWalkParams(normalizeParams(specs, given));
  const ref = formatRecipeRef(MOCAP_WALK_ID, specs, params);
  const kind = params.capture as CaptureKind;
  // mocap-bridge: capture -> clip, with the Curve Lab overrides applied by applyKeyOverrides
  const result = overridePipeline(solve(kind), parseKeyOverrides(params.ko as string));
  const clip = result.clip;
  const preset = capsuleManPreset();
  const weapon = tracerBlade();
  const camera = standardCamera(clip.cell[0], clip.cell[1]);
  const look = SAKUGRA_PIXEL;
  const palette = PALETTES.hero;
  const ramps = RAMP_SPECS.hero;
  const track = poseTrack(preset, clip);
  const rest = poseTrack(preset, restClip(clip));
  const streamer = tracerStreamer();
  const cloth = clip.periodic ? simulateCloth(streamer, track, camera.metres_per_texel) : null;
  const nPart = streamer.rows * streamer.cols * 3;
  const scene = (frame: number, tick: number, particles: ArrayLike<number> | null): FrameScene => {
    const b = new FrameSceneBuilder(frame, tick * track.tick_ms);
    appendBody(b, preset, track, tick);
    appendWeapon(b, weapon, track, tick, 100);
    if (particles) appendCloth(b, streamer, particles, 200);
    appendAnchors(b, preset, track, tick);
    return b.finish();
  };
  const scenes = track.key_ticks.map((tick, k) => scene(k, tick, cloth ? cloth.bake.positions.subarray(k * nPart, (k + 1) * nPart) : null));
  const job: SheetJob = {
    character: preset.id,
    anim: clip.id,
    weapon: weapon.id,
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
    seed: streamer.wind.seed,
  };
  const dir = `${preset.id}/${clip.id}`;
  const finish = (exp: ReturnType<typeof exportSheet>): ExportBundle => {
    const rgb = paletteRgb(palette);
    const frame0 = (particles: ArrayLike<number>): string[] => {
      const sc = scene(0, track.key_ticks[0], particles);
      const out: string[] = [];
      for (let row = 0; row < 8; row++) {
        const modes: StrokeModes = new Map(Object.keys(exp.sheet.strokeModes).map((g) => [Number(g), exp.sheet.strokeModes[g][row]]));
        out.push(sha256Hex(cellRgba(renderCell(sc, camera, row, look, ramps, modes), rgb)));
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
      cloth: cloth ? [{ spec_id: streamer.id, ...cloth.bake.telemetry }] : [],
      loop: cloth ? { frame0_after_T_sha256: frame0(cloth.loop.afterT), frame0_after_2T_sha256: frame0(cloth.loop.after2T), residual_2T_texels: cloth.loop.residual_2T_texels } : null,
      motion_n_min: 12,
    };
    assertValid(ExportTelemetry, telemetry, 'telemetry');
    const files: Record<string, Uint8Array> = { ...exp.files, 'telemetry.json': jsonBytes(telemetry) };
    const hashes: Record<string, string> = {};
    for (const name of Object.keys(files).sort()) hashes[name] = sha256Hex(files[name]);
    return { dir, files, manifest: exp.manifest, telemetry, hashes };
  };
  return { ref, dir, job, finish, preview: { preset, clip, track, dense: null, dense_source: null, key_ticks: [...track.key_ticks], pipeline: pipelinePreview(result, captureNote(kind)) } };
}

export function runMocapWalk(): ExportBundle {
  return runPlan(mocapWalkPlan());
}
