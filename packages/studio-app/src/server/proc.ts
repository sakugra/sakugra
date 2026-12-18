/**
 * Child processes the studio starts (Node only): the gate CLI, a fresh Node run of a recipe,
 * and the Vite build of the app. Nothing here opens a network connection.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GateReport, validate } from '@sakugra/contracts';

export const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const REPO_ROOT = resolve(PKG_ROOT, '../..');
export const GATE_CLI = join(REPO_ROOT, 'tools', 'sakugra-gate', 'src', 'cli.ts');
export const STUDIO_CLI = join(PKG_ROOT, 'src', 'cli.ts');
/** The app build the studio server serves. `dist/` is left to the gate, which rebuilds it on every browser run. */
export const APP_DIR = join(PKG_ROOT, 'out', 'app');
export const DEFAULT_EXPORT_ROOT = join(PKG_ROOT, 'out', 'exports');
export const DEFAULT_VENDOR_ROOT = join(REPO_ROOT, 'packages', 'mocap-bridge', 'vendor', 'mediapipe');

export interface ProcResult {
  code: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

export function runProc(cmd: string, args: string[], opts: { cwd?: string; timeoutMs?: number; inherit?: boolean } = {}): Promise<ProcResult> {
  return new Promise((done) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const finish = (r: ProcResult): void => {
      if (!settled) {
        settled = true;
        done(r);
      }
    };
    let child;
    try {
      child = spawn(cmd, args, { cwd: opts.cwd ?? REPO_ROOT, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', opts.inherit ? 'inherit' : 'pipe'] });
    } catch (e) {
      finish({ code: null, stdout, stderr, error: String(e) });
      return;
    }
    const ms = opts.timeoutMs ?? 300000;
    const timer = setTimeout(() => {
      child.kill();
      finish({ code: null, stdout, stderr, error: `timed out after ${ms} ms` });
    }, ms);
    child.stdout?.on('data', (b: Buffer) => (stdout += b.toString('utf8')));
    child.stderr?.on('data', (b: Buffer) => (stderr += b.toString('utf8')));
    child.on('error', (e) => {
      clearTimeout(timer);
      finish({ code: null, stdout, stderr, error: e.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      finish({ code, stdout, stderr });
    });
  });
}

export interface GateRun {
  /** Exit code of the gate CLI: 0 only when no gate failed on any export. */
  code: number | null;
  reports: GateReport[];
  error?: string;
}
export type GateRunner = (dirs: string[], opts: { browser: boolean }) => Promise<GateRun>;

/**
 * Run the real `sakugra-gate` CLI on export directories (it writes `gate_report.json`
 * next to each). The gate package depends on this one, so it is started as a process
 * rather than imported.
 */
export const runGateCli: GateRunner = async (dirs, opts) => {
  if (!existsSync(GATE_CLI)) return { code: null, reports: [], error: `gate CLI not found at ${GATE_CLI}` };
  const r = await runProc(process.execPath, [GATE_CLI, ...dirs, '--json', ...(opts.browser ? [] : ['--no-browser'])], { timeoutMs: 600000 });
  if (r.error) return { code: r.code, reports: [], error: r.error };
  // The report array is the last JSON document on stdout (tools may print lines before it).
  const start = r.stdout.indexOf('[\n');
  let parsed: unknown;
  try {
    parsed = JSON.parse(r.stdout.slice(start >= 0 ? start : 0));
  } catch {
    return { code: r.code, reports: [], error: `gate CLI exit ${r.code}: ${(r.stderr || r.stdout).trim().slice(-400)}` };
  }
  if (!Array.isArray(parsed)) return { code: r.code, reports: [], error: 'gate CLI printed no report list' };
  for (const rep of parsed) {
    const errs = validate(GateReport, rep);
    if (errs.length) return { code: r.code, reports: [], error: `gate CLI printed an invalid report: ${errs[0]}` };
  }
  return { code: r.code, reports: parsed as GateReport[] };
};

/** One fresh Node process running a recipe through the studio CLI; returns its file hashes. */
export async function nodeHashRecipe(recipe: string): Promise<Record<string, string>> {
  const r = await runProc(process.execPath, [STUDIO_CLI, 'hash', recipe], { timeoutMs: 120000 });
  if (r.error || r.code !== 0) throw new Error(r.error ?? `exit ${r.code}: ${r.stderr.trim().slice(0, 300)}`);
  return JSON.parse(r.stdout) as Record<string, string>;
}

/**
 * Build the studio page with Vite into `outDir`. Vite only reads local files.
 * `--bypass-lock`: Vite 8 refuses a second build of one project while another runs. Builds
 * started here each write their own `outDir`, so they may overlap, and without a lock record
 * they also never block the gate's own build of `dist/`.
 */
export async function buildApp(outDir: string = APP_DIR): Promise<void> {
  const vite = join(PKG_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(vite)) throw new Error('vite is not installed (run pnpm install)');
  const r = await runProc(process.execPath, [vite, 'build', '--config', join(PKG_ROOT, 'vite.config.ts'), '--outDir', outDir, '--emptyOutDir', '--bypass-lock'], { cwd: PKG_ROOT, timeoutMs: 300000 });
  if (r.error || r.code !== 0) throw new Error(`vite build failed: ${r.error ?? (r.stderr || r.stdout).trim().slice(-600)}`);
  if (!existsSync(join(outDir, 'index.html'))) throw new Error(`vite build produced no index.html in ${outDir}`);
  const mcpBuild = join(PKG_ROOT, 'scripts', 'buildMcpApp.ts');
  if (existsSync(mcpBuild)) {
    const mr = await runProc(process.execPath, [mcpBuild], { cwd: PKG_ROOT, timeoutMs: 120000 });
    if (mr.error || mr.code !== 0) throw new Error(`mcp app build failed: ${mr.error ?? (mr.stderr || mr.stdout).trim().slice(-400)}`);
  }
}
