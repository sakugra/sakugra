// Bake recipes and run the eight gates on each bake.
//   node packages/pixel-renderer/scripts/gate.ts [recipe ...]     (no names = every recipe)
// Gate 2 gets two fresh Node processes of the bake (`bake.ts <recipe> --hash`). No browser run is
// made here, so gate 2's browser leg is reported as skipped by the gate.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runGates, type HashRun } from '../../../tools/sakugra-gate/src/index.ts';
import { dirOf } from './bake.ts';
import { RECIPE_NAMES, bake } from './recipes.ts';

const here = dirname(fileURLToPath(import.meta.url));
const freshRun = (name: string, label: string): HashRun => {
  try {
    const out = execFileSync(process.execPath, [join(here, 'bake.ts'), name, '--hash'], { encoding: 'utf8' });
    return { label, hashes: JSON.parse(out) as Record<string, string> };
  } catch (e) {
    return { label, error: String(e) };
  }
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : RECIPE_NAMES;
let bad = 0;
for (const name of names) {
  const b = bake(name);
  const dir = dirOf(name);
  mkdirSync(dir, { recursive: true });
  for (const [n, bytes] of Object.entries(b.files)) writeFileSync(join(dir, n), bytes);
  const hashRuns: HashRun[] = [freshRun(name, 'node run 1'), freshRun(name, 'node run 2'), { label: 'browser worker', skipped: true }];
  const report = await runGates(dir, { hashRuns, writeReport: false });
  const line = report.gates.map((g) => `${g.id}:${g.status}`).join(' ');
  console.log(`${name}  ${line}`);
  for (const g of report.gates) {
    if (g.status === 'fail') {
      bad++;
      console.log(`  gate ${g.id} ${g.name}: ${g.failures.length} failure(s)`);
      for (const f of g.failures.slice(0, 6)) console.log(`    ${f}`);
    } else if (g.status !== 'pass') {
      console.log(`  gate ${g.id} ${g.name}: ${g.status}${g.metrics.skipped ? ` (${String(g.metrics.skipped)})` : ''}`);
    }
    if (process.env.CF_GATE_METRICS) console.log(`  gate ${g.id} metrics ${JSON.stringify(g.metrics)}`);
  }
}
process.exitCode = bad ? 1 : 0;
