/**
 * cloth-sim bake CLI (Node only).
 *   node packages/cloth-sim/scripts/bake.ts export [--out <dir>] [--wear scarf,cloak,hair] [--keys 4] [--speed 1.2] [--anim walk]
 *   node packages/cloth-sim/scripts/bake.ts hash   [same options]      print file hashes as JSON
 * Dev only: --tune '{"cloak":{"spec":{"damping":5},"ext":{"hem_flare":0.2}}}' overrides pieces by id prefix.
 * `export` writes a full export directory under packages/cloth-sim/out/ (git-ignored).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runClothWalk, type ClothWalkOptions, type Wardrobe } from './recipe.ts';

const [cmd, ...rest] = process.argv.slice(2);
const arg = (name: string): string | undefined => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};
if (cmd !== 'export' && cmd !== 'hash') {
  console.error('usage: bake.ts export|hash [--out <dir>] [--wear scarf,cloak,hair] [--keys 4] [--speed 1.2] [--anim walk]');
  process.exit(2);
}
const opts: ClothWalkOptions = {
  wear: arg('wear') ? (arg('wear')!.split(',') as Wardrobe[]) : undefined,
  keys: arg('keys') ? Number(arg('keys')) : undefined,
  speed: arg('speed') ? Number(arg('speed')) : undefined,
  anim: arg('anim'),
  tune: arg('tune') ? JSON.parse(arg('tune')!) : undefined,
};
const bundle = runClothWalk(opts);
if (cmd === 'hash') {
  console.log(JSON.stringify(bundle.hashes));
} else {
  const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const dir = join(resolve(arg('out') ?? join(pkg, 'out', 'walk')), bundle.dir);
  mkdirSync(dir, { recursive: true });
  for (const f of Object.keys(bundle.files)) writeFileSync(join(dir, f), bundle.files[f]);
  console.log(`wrote ${Object.keys(bundle.files).length} files to ${dir}`);
  for (const f of Object.keys(bundle.hashes)) console.log(`  ${bundle.hashes[f]}  ${f}`);
  for (const p of bundle.cloth.pieces) {
    const t = p.bake.telemetry;
    console.log(`  ${p.spec.id}: cycles ${t.cycles} residual ${t.residual_texels.toExponential(2)} damping x${t.damping_scale.toFixed(3)} 2T ${t.period_doubling_detected} nyquist ${(t.tip_nyquist_ratio * 100).toFixed(2)}% substeps ${t.substeps_per_tick} converged ${p.telemetry.converged}`);
  }
  for (const h of bundle.handover.pieces) console.log(`  handover ${h.spec_id}: ${h.mode.map((m, i) => `${bundle.handover.dirs[i]}=${m[0]}${h.width_px[i].toFixed(2)}`).join(' ')}`);
}
