/**
 * Summarises the gate reports that `bake.ts matrix --gate` and `bake.ts gate` leave in
 * packages/rig-core/out/reports (Node only), and checks that every gated file still has the
 * SHA-256 pinned in the golden files.
 *   node packages/rig-core/scripts/gatesum.ts
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '..', 'out');
const TEST = resolve(HERE, '..', 'test');

interface Gate {
  id: number;
  name: string;
  status: 'pass' | 'fail' | 'skip';
  metrics: Record<string, unknown>;
}
interface Report {
  pass: boolean;
  gates: Gate[];
}

const dir = join(OUT, 'reports');
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
const reports = files.map((f) => ({ name: f.slice(0, -5), report: JSON.parse(readFileSync(join(dir, f), 'utf8')) as Report }));
console.log(`${reports.length} reports, ${reports.filter((r) => r.report.pass).length} pass`);
for (const r of reports) if (!r.report.pass) console.log(`  NOT PASSING: ${r.name}`);

const num = (g: Gate, k: string): number => Number(g.metrics[k] ?? NaN);
for (let id = 1; id <= 8; id++) {
  const rows = reports.map((r) => ({ name: r.name, g: r.report.gates.find((x) => x.id === id)! })).filter((x) => x.g);
  const n = (s: string): number => rows.filter((x) => x.g.status === s).length;
  let extra = '';
  if (id === 1) extra = `emission sheets ${rows.filter((x) => String(x.g.metrics.emission_sheet) === 'true').length}`;
  if (id === 3) extra = `max orphans ${Math.max(...rows.map((x) => num(x.g, 'orphans')))}, max border texels ${Math.max(...rows.map((x) => num(x.g, 'border_texels')))}`;
  if (id === 4) {
    const worst = [...rows].sort((a, b) => num(a.g, 'min_width_ratio') - num(b.g, 'min_width_ratio')).slice(0, 3);
    extra = `worst width ${worst.map((x) => `${num(x.g, 'min_width_ratio')} ${x.name}`).join('; ')}; max seam texels ${Math.max(...rows.map((x) => num(x.g, 'interior_seam_texels')))}`;
  }
  if (id === 5) {
    const worst = [...rows].sort((a, b) => num(a.g, 'least_changed') - num(b.g, 'least_changed')).slice(0, 3);
    extra = `least changed ${worst.map((x) => `${num(x.g, 'least_changed')} ${x.name}`).join('; ')}`;
  }
  if (id === 6) extra = `skipped: ${rows.filter((x) => x.g.status === 'skip').map((x) => x.name.replace(/^rig__/, '')).join(', ')}`;
  if (id === 7) extra = `max confetti islands ${Math.max(...rows.map((x) => num(x.g, 'confetti_islands')))}`;
  console.log(`gate ${id} ${rows[0]?.g.name ?? ''}: pass ${n('pass')}, skip ${n('skip')}, fail ${n('fail')}${extra ? '  (' + extra + ')' : ''}`);
}

let match = 0;
let differ = 0;
const absent: string[] = [];
for (const f of readdirSync(TEST).filter((n) => /^golden\..*\.json$/.test(n)).sort()) {
  const d = JSON.parse(readFileSync(join(TEST, f), 'utf8')) as Record<string, string>;
  for (const k of Object.keys(d)) {
    const p = join(OUT, k);
    if (!existsSync(p)) {
      absent.push(k);
      continue;
    }
    if (createHash('sha256').update(readFileSync(p)).digest('hex') === d[k]) match++;
    else {
      differ++;
      console.log(`  DIFFERS FROM PIN: ${k}`);
    }
  }
}
console.log(`pinned files on disk: ${match} match, ${differ} differ, ${absent.length} not on disk`);
for (const k of absent) console.log(`  not on disk: ${k}`);
