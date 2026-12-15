/**
 * First launch into an empty export folder: a premade tracer export (sprite sheets, normal map,
 * manifest) so Pro buyers have a working sheet in Exports / the Review deck right away.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveRecipe } from '../recipePacks.ts';

export const STARTER_EXPORT_DIR = 'starter_capsule_walk';

/** Writes `<exportRoot>/starter_capsule_walk/` unless the folder already holds anything; returns whether it seeded. */
export function seedStarterExport(exportRoot: string): boolean {
  if (existsSync(exportRoot) && readdirSync(exportRoot).length > 0) return false;
  const dir = join(exportRoot, STARTER_EXPORT_DIR);
  mkdirSync(dir, { recursive: true });
  for (const [name, bytes] of Object.entries(resolveRecipe('tracer').run().files)) writeFileSync(join(dir, name), bytes);
  return true;
}
