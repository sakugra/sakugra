/**
 * Rewrites the pin table in packages/rig-core/STATE.md from the golden files (Node only).
 *   node packages/rig-core/scripts/pins.ts
 * Lists the SHA-256 of every diffuse sheet and every .glb pinned in test/golden.*.json,
 * between the `<!-- pins:start -->` and `<!-- pins:end -->` markers.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const TEST = resolve(HERE, '..', 'test');
const STATE = resolve(HERE, '..', 'STATE.md');

const rows: string[] = [];
for (const f of readdirSync(TEST).filter((n) => /^golden\..*\.json$/.test(n)).sort()) {
  const d = JSON.parse(readFileSync(join(TEST, f), 'utf8')) as Record<string, string>;
  for (const k of Object.keys(d).sort()) {
    const sheet = k.endsWith('.png') && !k.endsWith('_n.png') && !k.endsWith('_e.png');
    if (sheet || k.endsWith('.glb')) rows.push(`| \`${k}\` | \`${d[k]}\` | \`${f}\` |`);
  }
}
const START = '<!-- pins:start -->';
const END = '<!-- pins:end -->';
const s = readFileSync(STATE, 'utf8');
const a = s.indexOf(START);
const b = s.indexOf(END);
if (a < 0 || b < a) throw new Error('pin markers not found in STATE.md');
const body = `| Fixture | SHA-256 | Golden file |\n|---|---|---|\n${rows.join('\n')}\n`;
writeFileSync(STATE, s.slice(0, a) + START + '\n' + body + s.slice(b));
console.log(`${rows.length} pins`);
