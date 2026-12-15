// Bake recipes for this package's own gate runs. A recipe is a pure function from its name to
// a full export directory (manifest.json, telemetry.json, <anim>.png, <anim>_n.png, <anim>_e.png).
//
//   name = <scene>.<look id>[.<palette id>][+clean]
//   scene: walk4 (the tracer figure), walk8, walk8d (walk8 with every triangle split in 4)
//   +clean: RenderOptions.strokeCornerClean
import { PALETTES, RAMP_SPECS, SCHEMA_VERSION, assertValid, ExportTelemetry, paletteRgb, sha256Hex, type ExportManifest } from '@sakugra/contracts';
import { LOOKS, cellRgba, exportSheet, jsonBytes, renderCellWith, type RenderOptions, type SheetJob, type SheetResult, type StrokeModes } from '../src/index.ts';
import { capsuleWalk, subdivide, walkJob } from '../test/scenes.ts';

export interface Bake {
  name: string;
  files: Record<string, Uint8Array>;
  hashes: Record<string, string>;
  manifest: ExportManifest;
  telemetry: ExportTelemetry;
  sheet: SheetResult;
  job: SheetJob;
}

export const RECIPE_NAMES = [
  'walk4.sakugra_pixel',
  'walk8.sakugra_pixel',
  'walk8.sakugra_pixel_relit',
  'walk8.carved_woodcut',
  'walk8.cel_ink',
  'walk8.portrait_chiaroscuro',
  'walk8d.sakugra_pixel',
  'walk8.sakugra_pixel+clean',
];

export function bake(name: string): Bake {
  const clean = name.endsWith('+clean');
  const [sceneId, lookId = 'sakugra_pixel', paletteId = 'hero'] = (clean ? name.slice(0, -6) : name).split('.');
  const look = LOOKS[lookId as keyof typeof LOOKS];
  if (!look) throw new Error(`unknown look "${lookId}"`);
  if (!PALETTES[paletteId]) throw new Error(`unknown palette "${paletteId}"`);
  const m = /^walk(\d+)(d?)$/.exec(sceneId);
  if (!m) throw new Error(`unknown scene "${sceneId}"`);
  const w = capsuleWalk(Number(m[1]));
  const dense = m[2] === 'd';
  const prep = dense ? (s: (typeof w.scenes)[number]) => subdivide(s, 1) : (s: (typeof w.scenes)[number]) => s;
  const options: RenderOptions = clean ? { strokeCornerClean: true } : {};
  const job = walkJob(w, { look, palette: PALETTES[paletteId], ramps: RAMP_SPECS[paletteId], scenes: w.scenes.map(prep), options });
  const exp = exportSheet(job);
  // loop closure proof: frame 0 re-rendered from the cloth state after +T and +2T
  const rgb = paletteRgb(job.palette);
  const frame0 = (particles: ArrayLike<number>): string[] => {
    const sc = prep(w.sceneFrom(0, particles));
    const out: string[] = [];
    for (let row = 0; row < 8; row++) {
      const modes: StrokeModes = new Map(Object.keys(exp.sheet.strokeModes).map((g) => [Number(g), exp.sheet.strokeModes[g][row]]));
      out.push(sha256Hex(cellRgba(renderCellWith(sc, job.camera, row, look, job.ramps, modes, options), rgb)));
    }
    return out;
  };
  const telemetry: ExportTelemetry = {
    schema_version: SCHEMA_VERSION,
    recipe: `pixel-renderer:${name}`,
    limb_rings: w.limbRings,
    ink_pairs: exp.sheet.inkPairs,
    flagged_texels: exp.sheet.flaggedTexels,
    stroke_modes: exp.sheet.strokeModes,
    cloth: [{ spec_id: w.cloth.bake.spec_id, ...w.cloth.bake.telemetry }],
    loop: { frame0_after_T_sha256: frame0(w.cloth.loop.afterT), frame0_after_2T_sha256: frame0(w.cloth.loop.after2T), residual_2T_texels: w.cloth.loop.residual_2T_texels },
    motion_n_min: 12,
  };
  assertValid(ExportTelemetry, telemetry, 'telemetry');
  const files: Record<string, Uint8Array> = { ...exp.files, 'telemetry.json': jsonBytes(telemetry) };
  const hashes: Record<string, string> = {};
  for (const n of Object.keys(files).sort()) hashes[n] = sha256Hex(files[n]);
  return { name, files, hashes, manifest: exp.manifest, telemetry, sheet: exp.sheet, job };
}
