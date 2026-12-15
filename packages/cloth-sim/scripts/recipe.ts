/**
 * cloth-sim's own bake recipe: the Capsule-Man walk of the Phase 0.5 tracer wearing real
 * Phase 1 cloth (dual throat-scarf streamers, a 5 x 6 cloak, three Hair B tufts), assembled
 * into a full export bundle the same way studio-app's tracer recipe is. Pure: no Node or DOM
 * imports, so Stage 3 can lift it into a recipe registry as it stands.
 *
 * The rig, the walk and the renderer are the other workstreams' Stage 1 code, used as it is.
 */
import {
  ExportTelemetry,
  FrameSceneBuilder,
  PALETTES,
  RAMP_SPECS,
  SCHEMA_VERSION,
  assertValid,
  materialId,
  paletteRgb,
  sha256Hex,
  standardCamera,
  type CameraSpec,
  type ClothSpec,
  type ExportManifest,
  type FrameScene,
  type PosedRigTrack,
} from '@sakugra/contracts';
import { denseToClip, pickKeysUniform, synthWalkDense } from '../../mocap-bridge/src/index.ts';
import { SAKUGRA_PIXEL, cellRgba, exportSheet, jsonBytes, renderCell, type StrokeModes } from '../../pixel-renderer/src/index.ts';
import { CAPSULE_LEG, appendAnchors, appendBody, appendWeapon, capsuleManPreset, measureLimbRings, poseTrack, restClip, tracerBlade } from '../../rig-core/src/index.ts';
import { appendClothPiece, cloak, hairTufts, simulateClothSet, strokeHandover, throatScarf, withCapsules, type ClothExt, type ClothGeometryOptions, type ClothPiece, type ClothSetResult, type StrokeHandover } from '../src/index.ts';

export interface ClothBundle {
  dir: string;
  files: Record<string, Uint8Array>;
  manifest: ExportManifest;
  telemetry: ExportTelemetry;
  hashes: Record<string, string>;
  /** Extras for tests and review (not part of the export). */
  cloth: ClothSetResult;
  handover: StrokeHandover;
  scenes: FrameScene[];
  camera: CameraSpec;
  track: PosedRigTrack;
}

export type Wardrobe = 'scarf' | 'cloak' | 'hair';

export interface ClothWalkOptions {
  /** Which pieces the figure wears. Default: all three. */
  wear?: Wardrobe[];
  /** Key frames in the sheet (even, dividing the 120 ticks of the walk). Default 4. */
  keys?: number;
  /** Travel speed in m/s along +Z (the cloth sees its negative as wind). Default 1.2. */
  speed?: number;
  anim?: string;
  /** Add thigh capsules to the track's own (default true). */
  leg_capsules?: boolean;
  /** Dev only: overrides merged into every piece whose id starts with the key (spec fields one level deep, and ext). */
  tune?: Record<string, { spec?: Record<string, unknown>; ext?: Partial<ClothExt> }>;
}

function tuned(pieces: ClothPiece[], tune: ClothWalkOptions['tune']): ClothPiece[] {
  if (!tune) return pieces;
  return pieces.map((p) => {
    let out = p;
    for (const key of Object.keys(tune)) {
      if (!p.spec.id.startsWith(key)) continue;
      const over = (tune[key].spec ?? {}) as Partial<ClothSpec>;
      out = {
        spec: { ...out.spec, ...over, aero: { ...out.spec.aero, ...over.aero }, rest_hang: { ...out.spec.rest_hang, ...over.rest_hang }, collision: { ...out.spec.collision, ...over.collision }, wind: { ...out.spec.wind, ...over.wind }, render: { ...out.spec.render, ...over.render } },
        ext: { ...out.ext, ...tune[key].ext },
      };
    }
    return out;
  });
}

const M = (name: string): number => materialId(RAMP_SPECS.hero, name);

/** Render-side options per piece id prefix. */
export function geometryFor(id: string): ClothGeometryOptions {
  return id.startsWith('scarf') ? { tip_taper: 0.45 } : {};
}

/** The Capsule-Man wardrobe at scale 1, hung from the preset's nape and crown. */
export function capsuleManWardrobe(wear: Wardrobe[] = ['scarf', 'cloak', 'hair']): ClothPiece[] {
  const out: ClothPiece[] = [];
  if (wear.includes('cloak')) out.push(...cloak({ material_front: M('cloth_ash'), material_back: M('tunic_charcoal'), anchor: { bone: 'Spine', pos: [0, 0.27, -0.16] } }));
  if (wear.includes('scarf')) out.push(...throatScarf({ material_front: M('scarf_crimson'), material_back: M('blood'), anchor: { bone: 'Spine', pos: [0, 0.285, -0.175] } }));
  if (wear.includes('hair')) out.push(...hairTufts({ material_front: M('hair'), anchor: { bone: 'Head', pos: [0, 0.2, -0.1] } }));
  return out;
}

/** Thigh capsules for the cloak: the preset only carries torso and head. */
export function capsuleManLegCapsules(): PosedRigTrack['capsules'] {
  return (['Left', 'Right'] as const).map((side) => ({ id: `thigh_${side.toLowerCase()}`, bone: `${side}UpperLeg`, a: [0, 0.03, 0] as [number, number, number], b: [0, CAPSULE_LEG.upper, 0] as [number, number, number], radius: 0.075 }));
}

export function runClothWalk(o: ClothWalkOptions = {}): ClothBundle {
  const preset = capsuleManPreset();
  const weapon = tracerBlade();
  const camera = standardCamera(96);
  const look = SAKUGRA_PIXEL;
  const palette = PALETTES.hero;
  const ramps = RAMP_SPECS.hero;
  const anim = o.anim ?? 'walk';

  const dense = synthWalkDense(600);
  const clip = denseToClip(dense, pickKeysUniform(dense, o.keys ?? 4), { id: anim, cell: [96, 96], metres_per_texel: camera.metres_per_texel, nominal_velocity: [0, 0, o.speed ?? 1.2], leg: CAPSULE_LEG });
  const track = poseTrack(preset, clip);
  const rest = poseTrack(preset, restClip(clip));

  const wardrobe = tuned(capsuleManWardrobe(o.wear), o.tune);
  const cloth = simulateClothSet(wardrobe, withCapsules(track, o.leg_capsules === false ? [] : capsuleManLegCapsules()), camera.metres_per_texel);
  const handover = strokeHandover(cloth.pieces, camera, geometryFor);

  const scene = (frame: number, tick: number, particles: (pi: number) => ArrayLike<number>): FrameScene => {
    const b = new FrameSceneBuilder(frame, tick * track.tick_ms);
    appendBody(b, preset, track, tick);
    appendWeapon(b, weapon, track, tick, 100);
    cloth.pieces.forEach((p, pi) => appendClothPiece(b, p.spec, particles(pi), 200 + pi, geometryFor(p.spec.id)));
    appendAnchors(b, preset, track, tick);
    return b.finish();
  };
  const keyParticles = (k: number) => (pi: number): ArrayLike<number> => {
    const p = cloth.pieces[pi];
    const n = p.spec.rows * p.spec.cols * 3;
    return p.bake.positions.subarray(k * n, (k + 1) * n);
  };
  const scenes = track.key_ticks.map((tick, k) => scene(k, tick, keyParticles(k)));
  const exp = exportSheet({
    character: preset.id,
    anim,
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
    seed: wardrobe.length ? wardrobe[0].spec.wind.seed : 0,
  });
  // Loop closure proof: frame 0 re-rendered from the cloth state after +T and +2T.
  const rgb = paletteRgb(palette);
  const frame0 = (pick: 'afterT' | 'after2T'): string[] => {
    const sc = scene(0, track.key_ticks[0], (pi) => cloth.pieces[pi].loop![pick]);
    const out: string[] = [];
    for (let row = 0; row < 8; row++) {
      const modes: StrokeModes = new Map(Object.keys(exp.sheet.strokeModes).map((g) => [Number(g), exp.sheet.strokeModes[g][row]]));
      out.push(sha256Hex(cellRgba(renderCell(sc, camera, row, look, ramps, modes), rgb)));
    }
    return out;
  };
  let residual2T = 0;
  for (const p of cloth.pieces) residual2T = Math.max(residual2T, p.loop ? p.loop.residual_2T_texels : 0);
  const telemetry: ExportTelemetry = {
    schema_version: SCHEMA_VERSION,
    recipe: 'cloth_walk',
    limb_rings: measureLimbRings(preset, track, rest),
    ink_pairs: exp.sheet.inkPairs,
    flagged_texels: exp.sheet.flaggedTexels,
    stroke_modes: exp.sheet.strokeModes,
    cloth: cloth.pieces.map((p) => ({ spec_id: p.spec.id, ...p.bake.telemetry })),
    loop: cloth.pieces.length ? { frame0_after_T_sha256: frame0('afterT'), frame0_after_2T_sha256: frame0('after2T'), residual_2T_texels: residual2T } : null,
    motion_n_min: 12,
  };
  assertValid(ExportTelemetry, telemetry, 'telemetry');
  const files: Record<string, Uint8Array> = { ...exp.files, 'telemetry.json': jsonBytes(telemetry) };
  const hashes: Record<string, string> = {};
  for (const name of Object.keys(files).sort()) hashes[name] = sha256Hex(files[name]);
  return { dir: `${preset.id}/${anim}`, files, manifest: exp.manifest, telemetry, hashes, cloth, handover, scenes, camera, track };
}
