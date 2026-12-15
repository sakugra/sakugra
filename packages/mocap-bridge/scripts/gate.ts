/**
 * Run the 8 gates on a baked export of this package.
 *   node packages/mocap-bridge/scripts/gate.ts <walk|slash|walk_noisy>
 * Gate 2 gets two fresh Node processes of `bake.ts <name> --hash`; the browser leg is
 * reported as skipped (the browser worker belongs to the studio).
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatReport, runGates, type HashRun } from '../../../tools/sakugra-gate/src/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const name = process.argv[2];
if (!name) {
  console.error('usage: gate.ts <bake name>');
  process.exit(2);
}
const bakeScript = join(here, 'bake.ts');
const write = spawnSync(process.execPath, [bakeScript, name], { encoding: 'utf8' });
if (write.status !== 0) {
  console.error(write.stderr);
  process.exit(1);
}
const dirLine = /wrote \d+ files to (.+)/.exec(write.stdout);
if (!dirLine) {
  console.error(`bake printed no directory:\n${write.stdout}`);
  process.exit(1);
}
const dir = dirLine[1].trim();
const hashRun = (label: string): HashRun => {
  const r = spawnSync(process.execPath, [bakeScript, name, '--hash'], { encoding: 'utf8' });
  if (r.status !== 0) return { label, error: `exit ${r.status}: ${r.stderr.trim().slice(0, 300)}` };
  try {
    return { label, hashes: JSON.parse(r.stdout) as Record<string, string> };
  } catch {
    return { label, error: `unparseable output: ${r.stdout.slice(0, 200)}` };
  }
};
const hashRuns: HashRun[] = [hashRun('node run 1'), hashRun('node run 2'), { label: 'browser worker', skipped: true }];
const report = await runGates(dir, { hashRuns, writeReport: true });
console.log(write.stdout.trim());
console.log(formatReport(report));
process.exit(report.pass ? 0 : 1);
