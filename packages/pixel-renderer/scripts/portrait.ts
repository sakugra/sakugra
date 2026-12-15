// Portrait review: the synthetic 468-landmark face through the portrait entry.
//   node packages/pixel-renderer/scripts/portrait.ts [palette id] [scale] [yaws, e.g. -30,0,30] [look ids, comma separated] [cell]
// Writes packages/pixel-renderer/out/portrait/board_<palette>.png (one row per look, one column per yaw)
// and plate_<palette>_<floor>.png (2-up 12x: frontal and the last yaw).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTES, RAMP_SPECS, encodePng } from '@sakugra/contracts';
import { LOOKS, contactSheet, plateSet, renderPortrait, syntheticFaceLandmarks, type CellResult } from '../src/index.ts';

const [paletteId = 'hero', scaleArg = '6', yawArg = '-30,0,30', lookArg = 'portrait_chiaroscuro', cellArg = '96'] = process.argv.slice(2);
const ramps = RAMP_SPECS[paletteId];
const palette = PALETTES[paletteId];
if (!ramps) throw new Error(`unknown palette "${paletteId}"`);
const lm = syntheticFaceLandmarks();
const yaws = yawArg.split(',').map(Number);
const cell = Number(cellArg);
const rows: CellResult[][] = [];
for (const id of lookArg.split(',')) {
  const look = LOOKS[id as keyof typeof LOOKS];
  if (!look) throw new Error(`unknown look "${id}"`);
  rows.push(
    yaws.map((yaw) => {
      const t0 = performance.now();
      const p = renderPortrait(lm, ramps, { yaw_deg: yaw, look, cell });
      console.log(id, `yaw ${yaw}`, `${(performance.now() - t0).toFixed(1)} ms`, JSON.stringify({ ...p.report, skipped: p.report.skipped.length }));
      return p.cell;
    }),
  );
}
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'out', 'portrait');
mkdirSync(out, { recursive: true });
const sheet = contactSheet(rows, palette, { scale: Number(scaleArg) });
const file = join(out, `board_${paletteId}.png`);
writeFileSync(file, encodePng(sheet.width, sheet.height, sheet.rgba));
console.log(file, `${sheet.width}x${sheet.height}`);
for (const p of plateSet(rows[0][yaws.indexOf(0) >= 0 ? yaws.indexOf(0) : 0], rows[0][yaws.length - 1], palette)) {
  const f = join(out, `plate_${paletteId}_${p.floor}.png`);
  writeFileSync(f, encodePng(p.width, p.height, p.rgba));
  console.log(f, `${p.width}x${p.height}`);
}
