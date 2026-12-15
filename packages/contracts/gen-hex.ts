// Regenerate packages/contracts/palettes/*.hex from the embedded palettes.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PALETTES, formatHex } from './src/index.ts';

for (const id of Object.keys(PALETTES)) {
  writeFileSync(fileURLToPath(new URL(`./palettes/${id}.hex`, import.meta.url)), formatHex(PALETTES[id].colors));
  console.log(id, PALETTES[id].colors.length);
}
