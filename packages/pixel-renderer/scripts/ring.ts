// Ring GIFs of a baked recipe, plus frame 0 of the ring as a PNG for looking at.
//   node packages/pixel-renderer/scripts/ring.ts [recipe] [scale]
// Writes packages/pixel-renderer/out/ring/<recipe>_ring.gif, _turn.gif and _ring_frame0.png
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng } from '@sakugra/contracts';
import { RING_SLOTS, contactSheet, ringCrop, ringGif, type CellResult } from '../src/index.ts';
import { bake } from './recipes.ts';

const [name = 'walk8.sakugra_pixel', scaleArg = '2'] = process.argv.slice(2);
const b = bake(name);
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'out', 'ring');
mkdirSync(out, { recursive: true });
const timing = { base_tick_ms: b.job.base_tick_ms, rel_durations: b.job.rel_durations };
const safe = name.replace(/[^a-z0-9_.]/g, '_');
const ring = ringGif(b.sheet.cells, b.job.palette, timing, { scale: Number(scaleArg) });
writeFileSync(join(out, `${safe}_ring.gif`), ring);
const turn = ringGif(b.sheet.cells, b.job.palette, timing, { layout: 'turn', scale: Number(scaleArg) * 2 });
writeFileSync(join(out, `${safe}_turn.gif`), turn);
// the same compass as a still, for a reviewer who cannot play a GIF
const grid: (CellResult | null)[][] = [[null, null, null], [null, null, null], [null, null, null]];
RING_SLOTS.forEach(([cx, cy], row) => (grid[cy][cx] = b.sheet.cells[row][0]));
const still = contactSheet(grid, b.job.palette, { scale: 4, crop: ringCrop(b.sheet.cells) });
writeFileSync(join(out, `${safe}_ring_frame0.png`), encodePng(still.width, still.height, still.rgba));
console.log(out, `ring ${ring.length} bytes, turn ${turn.length} bytes, still ${still.width}x${still.height}`);
