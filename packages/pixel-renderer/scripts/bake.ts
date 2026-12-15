// Bake one recipe.
//   node packages/pixel-renderer/scripts/bake.ts <recipe>            write packages/pixel-renderer/out/bake/<recipe>/
//   node packages/pixel-renderer/scripts/bake.ts <recipe> --hash     write nothing, print {file: sha256} as JSON
//   node packages/pixel-renderer/scripts/bake.ts --list
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RECIPE_NAMES, bake } from './recipes.ts';

export const OUT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'out', 'bake');
export const dirOf = (name: string): string => join(OUT_ROOT, name.replace(/[^a-z0-9_.]/g, '_'));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [name, flag] = process.argv.slice(2);
  if (!name || name === '--list') {
    console.log(RECIPE_NAMES.join('\n'));
  } else {
    const b = bake(name);
    if (flag === '--hash') {
      console.log(JSON.stringify(b.hashes));
    } else {
      const dir = dirOf(name);
      mkdirSync(dir, { recursive: true });
      for (const [n, bytes] of Object.entries(b.files)) writeFileSync(join(dir, n), bytes);
      console.log(dir);
    }
  }
}
