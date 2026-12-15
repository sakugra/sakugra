/**
 * Test and bake kit: assembles a full export bundle (sheets, manifest, telemetry) for a cast
 * preset and a clip, the same way a Stage 3 recipe will. Pure: no Node or DOM imports, so two
 * fresh processes must hash identically (gate 2). The renderer is another workstream's
 * package and is imported by relative path, read-only.
 */
import {
  ExportTelemetry,
  FrameSceneBuilder,
  PALETTES,
  RAMP_SPECS,
  SCHEMA_VERSION,
  assertValid,
  paletteRgb,
  sha256Hex,
  standardCamera,
  type ExportManifest,
  type FrameScene,
  type MotionClip,
  type RigPreset,
  type WeaponSpec,
} from '@sakugra/contracts';
import { SAKUGRA_PIXEL, cellRgba, exportSheet, jsonBytes, renderCell, type SheetResult, type StrokeModes } from '../../../pixel-renderer/src/index.ts';
import { appendCharacter, limbRingTelemetry, poseTrack, restClip, sampleTrack, smearSubframes, type CastExtras, type CharacterOptions, type LoftOptions } from '../../src/index.ts';

export interface ExportBundle {
  dir: string;
  files: Record<string, Uint8Array>;
  manifest: ExportManifest;
  telemetry: ExportTelemetry;
  hashes: Record<string, string>;
  sheet: SheetResult;
  scenes: FrameScene[];
}

export interface BakeInput {
  preset: RigPreset;
  clip: MotionClip;
  recipe: string;
  weapons?: WeaponSpec[];
  /** Blade growth per key (manifest clips). */
  weaponScale?: number[];
  loft?: LoftOptions;
  bare?: boolean;
  motion_n_min?: number;
  /** Export directory name of the character (defaults to the preset id). */
  character?: string;
  /** Attire geometry override (defaults to the cast registry entry of the preset). */
  extras?: CastExtras;
}

/** FrameScene of key `k` of a clip, posed from an arbitrary FK track tick. */
export function keyScene(i: BakeInput, track: ReturnType<typeof poseTrack>, tick: number, k: number): FrameScene {
  const key = i.clip.keys[k];
  const weapons = i.weapons ?? [];
  const b = new FrameSceneBuilder(k, key.t_ms);
  const o: CharacterOptions = {
    weapons,
    weaponScale: i.weaponScale?.[k],
    t_ms: key.t_ms,
    period_ms: i.clip.period_ms,
    loft: i.loft,
    bare: i.bare,
    extras: i.extras,
    hit: key.flags.hit,
    smears: key.flags.smear && weapons.length ? smearSubframes(i.preset, i.clip, weapons, k, undefined, i.weaponScale) : undefined,
  };
  appendCharacter(b, i.preset, track, tick, o);
  return b.finish();
}

export function bakeBundle(i: BakeInput): ExportBundle {
  const { preset, clip } = i;
  const camera = standardCamera(clip.cell[0], clip.cell[1], preset.metres_per_texel);
  const look = SAKUGRA_PIXEL;
  const palette = PALETTES[preset.ramp_spec];
  const ramps = RAMP_SPECS[preset.ramp_spec];
  const track = poseTrack(preset, clip);
  const rest = poseTrack(preset, restClip(clip));
  const scenes = track.key_ticks.map((tick, k) => keyScene(i, track, tick, k));
  const exp = exportSheet({
    character: i.character ?? preset.id,
    anim: clip.id,
    weapon: i.weapons?.length ? i.weapons[0].id : null,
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
    seed: 1,
  });
  // Loop closure proof for looping clips: key 0 re-posed from the shared spline one and two
  // periods later, re-rendered, and compared with the cell on disk by the gate.
  let loop: ExportTelemetry['loop'] = null;
  if (clip.periodic) {
    const rgb = paletteRgb(palette);
    const later = sampleTrack(preset, clip, [clip.period_ms, 2 * clip.period_ms]);
    const frame0 = (tick: number): string[] => {
      const sc = keyScene(i, later, tick, 0);
      const out: string[] = [];
      for (let row = 0; row < 8; row++) {
        const modes: StrokeModes = new Map(Object.keys(exp.sheet.strokeModes).map((g) => [Number(g), exp.sheet.strokeModes[g][row]]));
        out.push(sha256Hex(cellRgba(renderCell(sc, camera, row, look, ramps, modes), rgb)));
      }
      return out;
    };
    let residual = 0;
    const nb = track.bones.length;
    for (let j = 0; j < nb * 3; j++) residual = Math.max(residual, Math.abs(later.pos[nb * 3 + j] - track.pos[j]) / preset.metres_per_texel);
    loop = { frame0_after_T_sha256: frame0(0), frame0_after_2T_sha256: frame0(1), residual_2T_texels: residual };
  }
  const telemetry: ExportTelemetry = {
    schema_version: SCHEMA_VERSION,
    recipe: i.recipe,
    limb_rings: limbRingTelemetry(preset, track, rest, i.loft),
    ink_pairs: exp.sheet.inkPairs,
    flagged_texels: exp.sheet.flaggedTexels,
    stroke_modes: exp.sheet.strokeModes,
    cloth: [],
    loop,
    motion_n_min: i.motion_n_min ?? 12,
  };
  assertValid(ExportTelemetry, telemetry, 'telemetry');
  const files: Record<string, Uint8Array> = { ...exp.files, 'telemetry.json': jsonBytes(telemetry) };
  const hashes: Record<string, string> = {};
  for (const name of Object.keys(files).sort()) hashes[name] = sha256Hex(files[name]);
  return { dir: `${i.character ?? preset.id}/${clip.id}`, files, manifest: exp.manifest, telemetry, hashes, sheet: exp.sheet, scenes };
}
