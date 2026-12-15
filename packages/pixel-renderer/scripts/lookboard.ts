// Look board: one figure under every look, for judging by eye.
//   node packages/pixel-renderer/scripts/lookboard.ts [palette id] [scale] [figure: statue|walk] [dirs, e.g. 0,1] [rows|cols] [look ids]
// Writes packages/pixel-renderer/out/look/board_<figure>_<palette>.png: one row per look, columns = directions s, se, e, ne, n.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTES, RAMP_SPECS, encodePng, standardCamera, type FrameScene } from '@sakugra/contracts';
import { LOOKS, contactSheet, decideStrokeModes, renderCellWith, type CellResult } from '../src/index.ts';
import { capsuleWalk, paletteMaterials, remapMaterials, statue } from '../test/scenes.ts';

const [paletteId = 'hero', scaleArg = '5', figure = 'statue', dirsArg = '0,1,2,3,4', layout = 'rows', only = ''] = process.argv.slice(2);
const ramps = RAMP_SPECS[paletteId];
const palette = PALETTES[paletteId];
if (!ramps) throw new Error(`unknown palette "${paletteId}"`);
const cam = standardCamera(96);
let sc: FrameScene;
if (figure === 'walk') {
  const { body } = paletteMaterials(ramps);
  sc = capsuleWalk(8).scenes[2];
  if (paletteId !== 'hero') sc = remapMaterials(sc, (id) => body[id % body.length]);
} else sc = statue(ramps, 0.5);
const rows: CellResult[][] = [];
for (const look of Object.values(LOOKS)) {
  if (only && !only.split(',').includes(look.id)) continue;
  const row: CellResult[] = [];
  for (const dir of dirsArg.split(',').map(Number)) row.push(renderCellWith(sc, cam, dir, look, ramps, decideStrokeModes([sc], cam, dir), {}));
  rows.push(row);
}
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'out', 'look');
mkdirSync(out, { recursive: true });
// layout 'cols': one column per look
const grid = layout === 'cols' ? rows[0].map((_, d) => rows.map((r) => r[d])) : rows;
const sheet = contactSheet(grid, palette, { scale: Number(scaleArg), crop: [18, 0, 60, 92] });
const file = join(out, `board_${figure}_${paletteId}_${layout}${dirsArg.replace(/,/g, '')}${only ? '_' + only.replace(/,/g, '+') : ''}.png`);
writeFileSync(file, encodePng(sheet.width, sheet.height, sheet.rgba));
console.log(file, `${sheet.width}x${sheet.height}`, Object.keys(LOOKS).join(' / '));
