/**
 * Sakugra Atelier batch CLI.
 *
 *   node packages/studio-app/src/cli.ts list [--json]
 *   node packages/studio-app/src/cli.ts hash <recipe>
 *   node packages/studio-app/src/cli.ts export <recipe>... | --all [--out <dir>] [--gate] [--no-browser] [--json]
 *   node packages/studio-app/src/cli.ts gate <export dir | root>... [--no-browser]
 *   node packages/studio-app/src/cli.ts build
 *   node packages/studio-app/src/cli.ts serve [--port <n>] [--export-root <dir>] [--no-build]
 *   node packages/studio-app/src/cli.ts mcp [--export-root <dir>]
 *   node packages/studio-app/src/cli.ts agent <tool> ['<json-args>'] [--export-root <dir>]
 *
 * A recipe is an id from `list`, optionally with parameters: `tracer?keys=8&weapon=0`.
 * `hash` prints the SHA-256 of every file as one JSON object (gate 2 parses it).
 * Exit code: 0 on success, 1 when a recipe, a write or a gate failed, 2 on a usage error.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { type GateReport } from '@sakugra/contracts';
interface CliCtx { rest: string[]; positional: string[]; flags: Set<string>; values: Record<string, string>; usage: (message?: string) => never; }
import { listRecipes, resolveRecipe } from './recipePacks.ts';
import { type ExportBundle, type ResolvedRecipe } from './recipes.ts';

const USAGE = `usage: cli.ts <command>
  list [--json]                                   registered recipes and their parameters
  hash <recipe>                                   SHA-256 of every file, as JSON
  export <recipe>... | --all [--out <dir>]        write export bundles
         [--gate] [--no-browser] [--json]         then run sakugra-gate on them
  gate <dir>... [--no-browser]                    run sakugra-gate on export directories
  build                                           build the studio page
  serve [--port <n>] [--export-root <dir>] [--no-build]   start the studio on 127.0.0.1 and [::1]
  mcp [--export-root <dir>]                       start the Frontier-Model MCP stdio server
  mcp-plugin [--export-root <dir>]                start the Sakugra Co-Director + SEP-1865 MCP App stdio server
  agent <tool> ['<json>' | --args-file <path> | --stdin] [--export-root <dir>]
                                                  invoke a Sakugra MCP tool directly from CLI
  doctor [--json] [--no-probe]                    inspect Node, vault, FFmpeg, Blender & SoundFont health
  site-build [--out <dir>] [--json]               validate & bundle the flagship sakugra.com live-drawn webpage
  init-workspace <dir> [--json]                   initialize a clean Sakugra workspace (exports/, ready/, .mcp.json, AGENTS.md)
  install-blender-addon [--blender-version <ver>] [--no-enable] [--json]
                                                  install & enable sakugra_blender_bridge.py in Blender 5.3 scripts/addons
  film render <seq.json> [--out <dir>] [--width <w>] [--height <h>] [--vertical] [--workers <n>]
              [--contact-sheet] [--microburst] [--exact-cpu-proof] [--json]
                                                  render a CinemaSequenceDoc to master MP4, optional 9:16 cutdown & C2PA receipts
recipes: ${listRecipes().map((r) => r.id).join(', ')}`;

const VALUE_FLAGS = new Set(['--out', '--port', '--export-root', '--args-file', '--out-root', '--audit', '--dest', '--repo-root', '--target', '--platform', '--format', '--aspect', '--slug', '--blender-version', '--name', '--receipt-mode', '--width', '--height', '--workers']);
const BOOL_FLAGS = new Set(['--all', '--gate', '--no-browser', '--json', '--no-build', '--stdin', '--with-ident', '--vaapi', '--no-probe', '--check', '--dry-run', '--no-enable', '--vertical', '--contact-sheet', '--microburst', '--exact-cpu-proof']);

function usage(message?: string): never {
  if (message) console.error(`error: ${message}`);
  console.error(USAGE);
  process.exit(2);
}

function parseArgs(argv: string[]): { positional: string[]; flags: Set<string>; values: Record<string, string> } {
  const positional: string[] = [];
  const flags = new Set<string>();
  const values: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE_FLAGS.has(a)) {
      if (i + 1 >= argv.length) usage(`${a} needs a value`);
      values[a] = argv[++i];
    } else if (BOOL_FLAGS.has(a)) flags.add(a);
    else if (a.startsWith('--')) usage(`unknown option ${a}`);
    else positional.push(a);
  }
  return { positional, flags, values };
}

function resolveOrUsage(ref: string): ResolvedRecipe {
  try {
    return resolveRecipe(ref);
  } catch (e) {
    usage((e as Error).message);
  }
}

function formatReport(r: GateReport): string {
  const lines = [`${r.pass ? 'PASS' : 'FAIL'} ${r.target}`];
  for (const g of r.gates) {
    const metrics = Object.keys(g.metrics).map((k) => `${k}=${g.metrics[k]}`).join(' ');
    lines.push(`  gate ${g.id} ${g.name}: ${g.status.toUpperCase()}${metrics ? `  (${metrics})` : ''}`);
    for (const f of g.failures) lines.push(`      ${f}`);
  }
  return lines.join('\n');
}

/** Run the real gate CLI on `dirs`; prints the reports; true only when every export passed. */
async function gate(dirs: string[], browser: boolean, asJson: boolean): Promise<{ pass: boolean; reports: GateReport[] }> {
  const { runGateCli } = await import('./server/proc.ts');
  const run = await runGateCli(dirs, { browser });
  if (run.error) {
    console.error(`gate did not run: ${run.error}`);
    return { pass: false, reports: [] };
  }
  if (!asJson) {
    for (const r of run.reports) console.log(formatReport(r));
    const skipped = run.reports.flatMap((r) => r.gates.filter((g) => g.status === 'skip').map((g) => `gate ${g.id}`));
    console.log(`${run.reports.filter((r) => r.pass).length} of ${run.reports.length} exports pass all gates${skipped.length ? ` (skipped, not passed: ${[...new Set(skipped)].join(', ')})` : ''}`);
  }
  const pass = run.code === 0 && run.reports.length === dirs.length && run.reports.every((r) => r.pass);
  return { pass, reports: run.reports };
}

const [cmd, ...rest] = process.argv.slice(2);
const { positional, flags, values } = parseArgs(rest);
const ctx: CliCtx = { rest, positional, flags, values, usage };

/**
 * A re-export into a directory that already holds an export: remove the files the previous
 * manifest named and its gate report, when the new bundle does not write them. Without this a
 * variant with fewer sheets (no emission) leaves the old sheet behind and gate 2 rightly fails.
 * Only names the old manifest lists are touched; anything else in the directory is left alone.
 */
function removeStale(dir: string, keep: string[]): void {
  const manifestPath = join(dir, 'manifest.json');
  if (!existsSync(manifestPath)) return;
  const stale = new Set<string>(['gate_report.json', 'telemetry.json']);
  try {
    const old = JSON.parse(readFileSync(manifestPath, 'utf8')) as { files?: Record<string, { path?: unknown }> };
    for (const f of Object.values(old.files ?? {})) if (typeof f?.path === 'string' && /^[a-z0-9][a-z0-9_]*[.]png$/.test(f.path)) stale.add(f.path);
  } catch {
    // an unreadable old manifest is simply overwritten
  }
  for (const name of stale) if (!keep.includes(name)) rmSync(join(dir, name), { force: true });
}

if (cmd === 'list') {
  const recipes = listRecipes();
  if (flags.has('--json')) console.log(JSON.stringify(recipes.map((r) => ({ id: r.id, title: r.title, staged: !!r.plan, params: r.params })), null, 2));
  else {
    for (const r of recipes) {
      console.log(`${r.id}  ${r.title}`);
      for (const p of r.params) console.log(`    ${p.key}=${String(p.default)}  ${p.kind}${p.kind === 'number' ? ` ${p.min}..${p.max}` : p.kind === 'choice' ? ` ${(p.choices ?? []).join('|')}` : ''}  ${p.label}`);
    }
    console.log(`${recipes.length} recipes`);
  }
} else if (cmd === 'hash') {
  if (positional.length !== 1) usage('hash takes exactly one recipe');
  console.log(JSON.stringify(resolveOrUsage(positional[0]).run().hashes));
} else if (cmd === 'export') {
  const refs = flags.has('--all') ? listRecipes().map((r) => r.id) : positional;
  if (refs.length === 0) usage('export needs a recipe or --all');
  if (flags.has('--all') && positional.length > 0) usage('give either recipes or --all');
  const recipes = refs.map(resolveOrUsage);
  const root = resolve(values['--out'] ?? (recipes.length === 1 && !flags.has('--all') ? `out/${recipes[0].def.id}` : 'out/exports'));
  const asJson = flags.has('--json');
  const written: { recipe: string; dir: string; hashes: Record<string, string> }[] = [];
  let failed = false;
  const seen = new Map<string, string>();
  for (const recipe of recipes) {
    let bundle: ExportBundle;
    try {
      bundle = recipe.run();
      const clash = seen.get(bundle.dir);
      if (clash) throw new Error(`writes to ${bundle.dir}, which ${clash} already wrote in this run`);
      seen.set(bundle.dir, recipe.ref);
      const dir = join(root, bundle.dir);
      mkdirSync(dir, { recursive: true });
      removeStale(dir, Object.keys(bundle.files));
      for (const f of Object.keys(bundle.files)) writeFileSync(join(dir, f), bundle.files[f]);
      written.push({ recipe: recipe.ref, dir, hashes: bundle.hashes });
      if (!asJson) {
        console.log(`wrote ${Object.keys(bundle.files).length} files to ${dir}`);
        for (const f of Object.keys(bundle.hashes)) console.log(`  ${bundle.hashes[f]}  ${f}`);
      }
    } catch (e) {
      failed = true;
      console.error(`recipe ${recipe.ref} failed: ${(e as Error).message}`);
    }
  }
  let reports: GateReport[] = [];
  if (flags.has('--gate') && written.length > 0) {
    const g = await gate(written.map((w) => w.dir), !flags.has('--no-browser'), asJson);
    reports = g.reports;
    if (!g.pass) failed = true;
  }
  if (asJson) console.log(JSON.stringify({ ok: !failed, out: root, exports: written, gate: flags.has('--gate') ? reports : null }, null, 2));
  process.exit(failed ? 1 : 0);
} else if (cmd === 'gate') {
  if (positional.length === 0) usage('gate needs at least one export directory');
  const g = await gate(positional.map((d) => resolve(d)), !flags.has('--no-browser'), flags.has('--json'));
  if (flags.has('--json')) console.log(JSON.stringify(g.reports, null, 2));
  process.exit(g.pass ? 0 : 1);
} else if (cmd === 'build') {
  const { APP_DIR, buildApp } = await import('./server/proc.ts');
  await buildApp();
  console.log(`built the studio page into ${APP_DIR}`);
} else if (cmd === 'serve') {
  const { existsSync } = await import('node:fs');
  const { APP_DIR, buildApp } = await import('./server/proc.ts');
  const { DEFAULT_PORT, startStudioServer } = await import('./server/server.ts');
  const port = values['--port'] === undefined ? DEFAULT_PORT : Number(values['--port']);
  if (!Number.isInteger(port) || port < 1 || port > 65535) usage('--port must be 1..65535');
  if (!flags.has('--no-build') || !existsSync(join(APP_DIR, 'index.html'))) {
    console.log('building the studio page...');
    await buildApp();
  }
  let server;
  try {
    const { DEFAULT_SESSION_FILE } = await import('./mcp.ts');
    server = await startStudioServer({
      port,
      exportRoot: values['--export-root'] ? resolve(values['--export-root']) : undefined,
      sessionFile: DEFAULT_SESSION_FILE,
    });
  } catch (e) {
    console.error(`could not start the studio: ${(e as Error).message}`);
    process.exit(1);
  }
  console.log(`Sakugra Atelier studio: ${server.urls.join('  ')}`);
  console.log(`listening on ${server.addresses.map((a) => `${a.address}:${a.port}`).join(' and ')} only; exports go to ${server.exportRoot}`);
  console.log('Ctrl+C stops it.');
  const stop = (): void => void server.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
} else if (cmd === 'mcp') {
  const { startMcpStdioServer } = await import('./mcp.ts');
  startMcpStdioServer({ exportRoot: values['--export-root'] ? resolve(values['--export-root']) : undefined });
} else if (cmd === 'mcp-plugin') {
  const { startSakugraPluginStdioServer } = await import('./mcpPluginServer.ts');
  startSakugraPluginStdioServer({ exportRoot: values['--export-root'] ? resolve(values['--export-root']) : undefined });
} else if (cmd === 'doctor') {
  const { formatPortableDoctor, runPortableDoctor } = await import('./cliCommandsDoctor.ts');
  const rep = runPortableDoctor({ probe: !flags.has('--no-probe') });
  console.log(flags.has('--json') ? JSON.stringify(rep, null, 2) : formatPortableDoctor(rep));
  process.exit(rep.ok ? 0 : 1);
} else if (cmd === 'site-build') {
  const { buildSakugraSite } = await import('../site/buildSite.ts');
  const outDir = values['--out'] ? resolve(values['--out']) : undefined;
  const built = buildSakugraSite({ outDir });
  if (flags.has('--json')) console.log(JSON.stringify(built, null, 2));
  else console.log(`built sakugra.com flagship site (${built.totalBytes} B) -> ${built.outDir}`);
  process.exit(0);
} else if (cmd === 'agent') {
  const { SAKUGRA_PLUGIN_TOOLS, callSakugraPluginTool } = await import('./mcpPluginServer.ts');
  if (positional.length === 0 || positional[0] === 'list') {
    console.log(JSON.stringify(SAKUGRA_PLUGIN_TOOLS.map((t) => ({ name: t.name, description: t.description })), null, 2));
    process.exit(0);
  }
  const toolName = positional[0];
  let parsedArgs: Record<string, unknown> = {};
  const argsFile = values['--args-file'];
  if (argsFile) {
    try {
      const rawText = readFileSync(resolve(argsFile), 'utf8').replace(/^\uFEFF/, '');
      parsedArgs = JSON.parse(rawText) as Record<string, unknown>;
    } catch (e) {
      usage(`agent --args-file parse error: ${(e as Error).message}`);
    }
  } else if (flags.has('--stdin') || positional[1] === '-') {
    try {
      const rawText = readFileSync(0, 'utf8').replace(/^\uFEFF/, '');
      parsedArgs = (rawText.trim() ? JSON.parse(rawText) : {}) as Record<string, unknown>;
    } catch (e) {
      usage(`agent --stdin JSON parse error: ${(e as Error).message}`);
    }
  } else if (positional[1]) {
    try {
      parsedArgs = JSON.parse(positional[1]) as Record<string, unknown>;
    } catch (e) {
      usage(`agent JSON args parse error: ${(e as Error).message}`);
    }
  }
  if (values['--receipt-mode'] !== undefined) {
    if (values['--receipt-mode'] !== 'standard' && values['--receipt-mode'] !== 'social-safe') {
      usage('--receipt-mode must be standard or social-safe');
    }
    if (parsedArgs.receiptMode === undefined) parsedArgs.receiptMode = values['--receipt-mode'];
  }
  const res = await callSakugraPluginTool(toolName, parsedArgs, {
    exportRoot: values['--export-root'] ? resolve(values['--export-root']) : undefined,
  });
  console.log(JSON.stringify(res.structured, null, 2));
  process.exit(res.isError ? 1 : 0);
} else if (cmd === 'init-workspace') {
  if (positional.length !== 1) usage('init-workspace takes exactly one <dir>');
  const { runInitWorkspace } = await import('./cliCommandsWorkspace.ts');
  try {
    const res = runInitWorkspace(positional[0]);
    if (flags.has('--json')) console.log(JSON.stringify({ ok: true, ...res }, null, 2));
    else console.log(`initialized Sakugra workspace -> ${res.targetDir} (exports/, ready/, .mcp.json, AGENTS.md)`);
    process.exit(0);
  } catch (e) {
    console.error(`init-workspace failed: ${(e as Error).message}`);
    process.exit(1);
  }
} else if (cmd === 'film') {
  const { runFilmCommand } = await import('./cliCommandsFilm.ts');
  await runFilmCommand(ctx);
} else if (cmd === 'install-blender-addon') {
  const { installBlenderAddon } = await import('./server/installBlenderAddon.ts');
  const res = installBlenderAddon({
    blenderVersion: values['--blender-version'] ?? '5.3',
    enablePref: !flags.has('--no-enable'),
  });
  if (flags.has('--json')) console.log(JSON.stringify(res, null, 2));
  else console.log(`installed Sakugra Blender Live-Link add-on -> ${res.addonPath} (${res.bytes} B, sha256=${res.sha256.slice(0, 16)}…, enabled=${res.enabled})`);
  process.exit(0);
} else usage(cmd ? `unknown command ${cmd}` : undefined);
