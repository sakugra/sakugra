/**
 * Bake the cloth walk and run the eight gates on it (Node only).
 *   node packages/cloth-sim/scripts/gate.ts [same options as bake.ts]
 *
 * The export is written by one fresh Node process and hashed again by two more, each running
 * this package's own bake (the gate tool's built-in re-run only knows the studio recipes). The
 * browser leg of gate 2 is not run here and is reported as skipped, never as a pass.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatReport, runGates, type HashRun } from '../../../tools/sakugra-gate/src/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const bake = join(here, 'bake.ts');
const rest = process.argv.slice(2);

const run = (args: string[]): { ok: boolean; out: string; err: string } => {
  const r = spawnSync(process.execPath, [bake, ...args], { encoding: 'utf8', windowsHide: true });
  return { ok: r.status === 0, out: r.stdout ?? '', err: (r.stderr ?? '') + (r.error ? String(r.error) : '') };
};

const exported = run(['export', ...rest]);
if (!exported.ok) {
  console.error(exported.err || exported.out);
  process.exit(1);
}
console.log(exported.out.trimEnd());
const m = /wrote \d+ files to (.+)/.exec(exported.out);
if (!m) {
  console.error('could not find the export directory in the bake output');
  process.exit(1);
}
const dir = resolve(m[1].trim());

const hashRun = (label: string): HashRun => {
  const r = run(['hash', ...rest]);
  if (!r.ok) return { label, error: r.err.trim().slice(0, 300) || 'bake failed' };
  try {
    return { label, hashes: JSON.parse(r.out) as Record<string, string> };
  } catch {
    return { label, error: `unparseable output: ${r.out.slice(0, 200)}` };
  }
};
const hashRuns: HashRun[] = [hashRun('node run 1'), hashRun('node run 2'), { label: 'browser worker', skipped: true }];

const report = await runGates(dir, { hashRuns, writeReport: true });
console.log(formatReport(report));
process.exit(report.pass ? 0 : 1);
