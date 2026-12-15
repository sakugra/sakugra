// Review plates: 2-up, 12x, on the three Sakugra floor tones.
//   node packages/pixel-renderer/scripts/plates.ts [figure: statue|walk] [look id] [palette id] [dir a] [dir b]
// Writes packages/pixel-renderer/out/plates/<figure>_<look>_<palette>_<a><b>_<floor>.png
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PALETTES, RAMP_SPECS, encodePng, standardCamera, type FrameScene } from '@sakugra/contracts';
import { LOOKS, decideStrokeModes, plateSet, renderCell } from '../src/index.ts';
import { capsuleWalk, paletteMaterials, remapMaterials, statue } from '../test/scenes.ts';

const [figure = 'statue', lookId = 'sakugra_pixel', paletteId = 'hero', da = '0', db = '1'] = process.argv.slice(2);
const look = LOOKS[lookId as keyof typeof LOOKS];
const ramps = RAMP_SPECS[paletteId];
if (!look || !ramps) throw new Error('unknown look or palette');
const cam = standardCamera(96);
let sc: FrameScene;
if (figure === 'walk') {
  const { body } = paletteMaterials(ramps);
  sc = capsuleWalk(8).scenes[2];
  if (paletteId !== 'hero') sc = remapMaterials(sc, (id) => body[id % body.length]);
} else sc = statue(ramps, 0.5);
const cell = (dir: number) => renderCell(sc, cam, dir, look, ramps, decideStrokeModes([sc], cam, dir));
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'out', 'plates');
mkdirSync(out, { recursive: true });
for (const p of plateSet(cell(Number(da)), cell(Number(db)), PALETTES[paletteId])) {
  const file = join(out, `${figure}_${lookId}_${paletteId}_${da}${db}_${p.floor}.png`);
  writeFileSync(file, encodePng(p.width, p.height, p.rgba));
  console.log(file, `${p.width}x${p.height}`, `ratio ${(p.width / p.height).toFixed(3)}`, `crop ${p.crop.join(',')}`);
}
