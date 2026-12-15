/**
 * Bake a clip made by this package's pipeline through the real rig, cloth and renderer, the
 * same way the studio's tracer recipe does, and write the full export directory.
 *
 *   node packages/mocap-bridge/scripts/bake.ts <walk|slash|walk_noisy> [--out <dir>]   write the export
 *   node packages/mocap-bridge/scripts/bake.ts <name> --hash                           print file hashes as JSON
 *
 * The motion is a synthetic ground-truth actor filmed by the synthetic camera (there is no
 * recorded footage on the build machine), solved onto Capsule-Man.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ExportTelemetry, FrameSceneBuilder, PALETTES, RAMP_SPECS, SCHEMA_VERSION, assertValid, paletteRgb, qRotate, sha256Hex, standardCamera,
  type FrameScene, type MotionClip, type Quat, type Vec3, type WeaponSpec,
} from '@sakugra/contracts';
import { appendCloth, simulateCloth } from '../../cloth-sim/src/index.ts';
import { SAKUGRA_PIXEL, cellRgba, exportSheet, jsonBytes, renderCell, type StrokeModes } from '../../pixel-renderer/src/index.ts';
import { appendAnchors, appendBody, appendWeapon, capsuleManPreset, measureLimbRings, poseTrack, restClip, tracerBlade } from '../../rig-core/src/index.ts';
import { tracerStreamer } from '../../studio-app/src/recipes.ts';
import { captureLandmarks, deriveClip, runPipeline, synthSlashTruth, synthWalkTruth, type PipelineOptions, type PipelineResult } from '../src/index.ts';

export interface BakeBundle {
  dir: string;
  files: Record<string, Uint8Array>;
  hashes: Record<string, string>;
  clip: MotionClip;
  result: PipelineResult;
  /** Ticks the renderer vetoed because the body hid the whole weapon from one direction. */
  excluded: number[];
}

/** A weapon's tip and blade base in the local frame of its socket bone. */
export function weaponOnBone(w: WeaponSpec): { bone: string; tip: Vec3; base: Vec3 } {
  const at = (p: readonly number[]): Vec3 => {
    const r = qRotate(w.socket.rot as Quat, [p[0], p[1], p[2]]);
    return [w.socket.pos[0] + r[0], w.socket.pos[1] + r[1], w.socket.pos[2] + r[2]];
  };
  return { bone: w.socket.bone, tip: at(w.tip), base: at(w.shafts[0]?.a ?? [0, 0, 0]) };
}

export const BAKES: Record<string, () => PipelineResult> = {
  walk: () => {
    const preset = capsuleManPreset();
    const truth = synthWalkTruth({ armed: true });
    return runPipeline(captureLandmarks(truth, { duration_ms: 2400, view_yaw_deg: 45 }), preset.skeleton, { id: 'walk', rest_pose: preset.rest_pose, weapon: weaponOnBone(tracerBlade()) });
  },
  walk_noisy: () => {
    const preset = capsuleManPreset();
    const truth = synthWalkTruth({ armed: true });
    const noise = { seed: 7, white_px: 2, corr_px: 2, world_m: 0.01, dropout_rate: 0.004, dropout_frames: 3, swap_rate: 0.01, swap_frames: 3 };
    return runPipeline(captureLandmarks(truth, { duration_ms: 2400, view_yaw_deg: 45, noise }), preset.skeleton, { id: 'walk_noisy', rest_pose: preset.rest_pose, weapon: weaponOnBone(tracerBlade()) });
  },
  slash: () => {
    const preset = capsuleManPreset();
    const truth = synthSlashTruth();
    // an overhead blade needs the 160 cell: the 96 cell has 2.0 m of headroom, the raised tip reaches 2.8 m
    const opts: Partial<PipelineOptions> & { id: string } = { id: 'slash', cell: [160, 160], rest_pose: preset.rest_pose, weapon: weaponOnBone(tracerBlade()), filter: { cutoff_hz: 12 }, cartoon: { sigma_ms: 50 } };
    return runPipeline(captureLandmarks(truth, { duration_ms: 900, fps: 60 }), preset.skeleton, opts);
  },
};

/**
 * Bake, look at the real emission sheet, and if a freely picked key hides the whole weapon
 * from some direction, exclude that tick and derive the clip again (stages 6 to 8 only).
 */
export function bake(name: string): BakeBundle {
  const make = BAKES[name];
  if (!make) throw new Error(`unknown bake ${name} (have: ${Object.keys(BAKES).join(', ')})`);
  let result = make();
  const excluded: number[] = [];
  for (let round = 0; round < 6; round++) {
    const b = bakeResult(name, result);
    const hidden = b.hiddenWeaponKeys.filter((k) => !result.keys.keys[k].pinned);
    if (hidden.length === 0) return { ...b, excluded };
    for (const k of hidden) excluded.push(result.keys.keys[k].tick);
    const options = { ...result.options, keys: { ...result.options.keys, exclude_ticks: [...(result.options.keys.exclude_ticks ?? []), ...hidden.map((k) => result.keys.keys[k].tick)] } };
    result = { ...result, ...deriveClip(result.cache, options), options };
  }
  return { ...bakeResult(name, result), excluded };
}

function bakeResult(name: string, result: PipelineResult): Omit<BakeBundle, 'excluded'> & { hiddenWeaponKeys: number[] } {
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
  const exp = exportSheet({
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
  });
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
    recipe: `mocap_${name}`,
    limb_rings: measureLimbRings(preset, track, rest),
    ink_pairs: exp.sheet.inkPairs,
    flagged_texels: exp.sheet.flaggedTexels,
    stroke_modes: exp.sheet.strokeModes,
    cloth: cloth ? [{ spec_id: streamer.id, ...cloth.bake.telemetry }] : [],
    loop: cloth ? { frame0_after_T_sha256: frame0(cloth.loop.afterT), frame0_after_2T_sha256: frame0(cloth.loop.after2T), residual_2T_texels: cloth.loop.residual_2T_texels } : null,
    motion_n_min: 12,
  };
  assertValid(ExportTelemetry, telemetry, 'telemetry');
  const files: Record<string, Uint8Array> = { ...exp.files, 'telemetry.json': jsonBytes(telemetry), 'clip.json': jsonBytes(clip) };
  const hashes: Record<string, string> = {};
  for (const f of Object.keys(files).sort()) hashes[f] = sha256Hex(files[f]);
  // keys (columns) in which some direction's cell shows no emissive texel at all
  const hiddenWeaponKeys: number[] = [];
  const [cw, ch] = clip.cell;
  for (let col = 0; col < scenes.length; col++) {
    let hidden = false;
    for (let row = 0; row < 8 && !hidden; row++) {
      let any = false;
      for (let y = 0; y < ch && !any; y++) for (let x = 0; x < cw && !any; x++) if (exp.sheet.emissionRgba[((row * ch + y) * exp.sheet.width + col * cw + x) * 4 + 3] !== 0) any = true;
      if (!any) hidden = true;
    }
    if (hidden) hiddenWeaponKeys.push(col);
  }
  return { dir: `${preset.id}/${clip.id}`, files, hashes, clip, result, hiddenWeaponKeys };
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [name, ...rest] = process.argv.slice(2);
  if (!name || !BAKES[name]) {
    console.error(`usage: bake.ts <${Object.keys(BAKES).join('|')}> [--out <dir>] [--hash]`);
    process.exit(2);
  }
  const b = bake(name);
  if (rest.includes('--hash')) console.log(JSON.stringify(b.hashes));
  else {
    const o = rest.indexOf('--out');
    const here = dirname(fileURLToPath(import.meta.url));
    const root = resolve(o >= 0 ? rest[o + 1] : join(here, '..', 'out'));
    const dir = join(root, b.dir);
    mkdirSync(dir, { recursive: true });
    for (const f of Object.keys(b.files)) writeFileSync(join(dir, f), b.files[f]);
    console.log(`wrote ${Object.keys(b.files).length} files to ${dir}`);
    const r = b.result;
    console.log(`keys ${b.clip.keys.map((k) => `${k.t_ms}x${k.rel_duration}${k.flags.smear ? 'S' : ''}${k.flags.hit ? 'H' : ''}`).join(' ')}  fps ${b.clip.fps}  proxy min change ${r.keys.min_change}  vetoed ticks [${b.excluded.join(', ')}]`);
  }
}
