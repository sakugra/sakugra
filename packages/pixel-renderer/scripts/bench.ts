// Sheet benchmark: 8 keys x 8 directions at 96x96.
//   node packages/pixel-renderer/scripts/bench.ts [runs]
// Prints best / median of `runs` for renderSheet (kernel only) and exportSheet (kernel + 3 PNG encodes + manifest).
import { exportSheet, renderSheet } from '../src/index.ts';
import { benchJobs } from '../test/scenes.ts';

const runs = Number(process.argv[2] ?? 15);
const stat = (f: () => void): { best: number; median: number } => {
  const t: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    f();
    t.push(performance.now() - t0);
  }
  t.sort((a, b) => a - b);
  return { best: t[0], median: t[t.length >> 1] };
};
for (const { label, job } of benchJobs()) {
  renderSheet(job); // warm-up
  const r = stat(() => renderSheet(job));
  const e = stat(() => exportSheet(job));
  const tris = job.scenes[0].indices.length / 3;
  console.log(`${label}: ${job.scenes.length} keys x 8 dirs, ${tris} triangles/key  renderSheet best ${r.best.toFixed(1)} ms median ${r.median.toFixed(1)} ms  exportSheet best ${e.best.toFixed(1)} ms median ${e.median.toFixed(1)} ms`);
}
