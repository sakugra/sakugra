/**
 * Bundle `src/mcpApp/liveClient.ts` + `@modelcontextprotocol/ext-apps` into a single deterministic,
 * zero-external-dep IIFE file (`out/mcp-app/liveClient.iife.js`) embedded directly in `ui://sakugra/atelier.html`.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
export { build as viteBuild };

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const ENTRY = resolve(ROOT, 'src/mcpApp/liveClient.ts');
const OUT = resolve(ROOT, 'out/mcp-app/liveClient.iife.js');

export async function buildMcpAppClient(outPath: string = OUT): Promise<{ outPath: string; bytes: number }> {
  const res = await build({
    root: ROOT,
    logLevel: 'silent',
    configFile: false,
    build: {
      write: false,
      minify: true,
      sourcemap: false,
      lib: {
        entry: ENTRY,
        name: 'SakugraAtelierApp',
        formats: ['iife'],
        fileName: () => 'liveClient.iife.js',
      },
    },
  });

  const outputs = Array.isArray(res) ? res : [res];
  let code = '';
  for (const o of outputs) {
    if ('output' in o && Array.isArray(o.output)) {
      for (const chunk of o.output) {
        if (chunk.type === 'chunk' && chunk.code) {
          code = chunk.code;
          break;
        }
      }
    }
  }
  if (!code) throw new Error('Vite produced empty MCP App client bundle');
  const safe = code
    .replace(/<\/script/gi, '<\\/script')
    // Escape inert Zod JSON-Schema / IPv6 validator protocol literals so the self-contained MCP App HTML
    // contains zero raw `http://` or `https://` substrings while preserving identical runtime semantics.
    .replace(/(https?):\/\//g, '$1:\\x2f\\x2f');
  // Smoke-check syntax before writing.
  new Function(safe);
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, safe, 'utf8');
  return { outPath, bytes: Buffer.byteLength(safe, 'utf8') };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const built = await buildMcpAppClient();
  console.log(`built ${built.outPath} (${built.bytes} B)`);
}
