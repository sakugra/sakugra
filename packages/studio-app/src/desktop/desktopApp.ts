/**
 * Sakugra Atelier desktop shell. No bundled browser runtime: the studio server runs on loopback
 * and the OS's installed Chromium-family browser shows it as a chromeless `--app` window with its
 * own profile (the system browser is the fallback).
 *
 *  - One instance per user: `<configDir>/instance.json` names the running server. A launch whose
 *    record has a live PID and a healthy `/api/healthz` (same PID) only opens a window onto it,
 *    unless that server reports another `buildId`: then it is stopped and replaced by this build.
 *  - `headlessCheck`: start (or find) the server, prove `/?desktop=1`, `/atelier` and the lock,
 *    tear down, return. Normal mode waits on the window process (dedicated profile) or on
 *    SIGINT/SIGTERM, then closes the server and releases the lock.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { APP_DIR } from '../server/proc.ts';
import { startStudioServer, type StudioServer, type StudioServerOptions } from '../server/server.ts';

/** Fixed by default so the window's origin (and its localStorage) survives restarts; `serve` keeps 5185. */
export const DESKTOP_PORT = 5187;
/** = the `.desktop` basename, so KDE Plasma Wayland matches Chromium's app_id to the launcher icon. */
export const WM_CLASS = 'sakugra-atelier';
/** What `/api/healthz` reports as `app`. */
export const HEALTH_APP = 'sakugra-studio';

type Env = Record<string, string | undefined>;
export type WindowOutcome = 'closed' | 'detached' | 'failed';

export interface InstanceRecord {
  pid: number;
  port: number;
  url: string;
  started_at: string;
  buildId?: string;
}

export interface WindowPlan {
  engine: string;
  cmd: string;
  args: string[];
  /** True when the process lives exactly as long as the window (own profile), so it can be waited on. */
  dedicated: boolean;
}

export interface DesktopOptions {
  /** Explicit port (0 = OS-picked). Default DESKTOP_PORT, or any free port when that one is taken. */
  port?: number;
  configDir?: string;
  headlessCheck?: boolean;
  /** Passed through to startStudioServer (appRoot, exportRoot, sessionFile, ...); `port` is ignored. */
  server?: StudioServerOptions;
  /** Opens the window; default plans and spawns the best engine for this OS. */
  openWindow?: (url: string) => Promise<WindowOutcome>;
  log?: (line: string) => void;
  /** Chromium `--window-size` (`W,H`); default the compact 560x820 Companion, 1440x900 for a `?beta=1` / `?workbench=1` url. */
  windowSize?: string;
}

export interface DesktopCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface DesktopResult {
  ok: boolean;
  mode: 'started' | 'focused' | 'headless-check';
  /** True when another live instance served this launch. */
  reused: boolean;
  url: string;
  port: number;
  configDir: string;
  exportRoot: string | null;
  checks: DesktopCheck[];
}

export function defaultConfigDir(platform: NodeJS.Platform = process.platform, env: Env = process.env, home = homedir()): string {
  if (env.SAKUGRA_ATELIER_CONFIG_DIR) return env.SAKUGRA_ATELIER_CONFIG_DIR;
  if (platform === 'win32') return win32.join(env.APPDATA || win32.join(home, 'AppData', 'Roaming'), 'SakugraAtelier');
  if (platform === 'darwin') return posix.join(home, 'Library', 'Application Support', 'SakugraAtelier');
  return posix.join(env.XDG_CONFIG_HOME || posix.join(home, '.config'), 'sakugra-atelier');
}

export const instanceFile = (configDir: string): string => join(configDir, 'instance.json');

/** 16 hex of sha256(server.ts + `<appRoot>/index.html` + `<appRoot>/assets` names and sizes): changes with any rebuild. */
export function computeStudioBuildId(appRoot: string = APP_DIR): string {
  const h = createHash('sha256').update(readFileSync(new URL('../server/server.ts', import.meta.url)));
  const page = join(appRoot, 'index.html');
  if (existsSync(page)) h.update(readFileSync(page));
  const assets = join(appRoot, 'assets');
  // Vite content-hashes asset names, so names + sizes stand in for hashing megabytes of wasm
  if (existsSync(assets)) for (const n of readdirSync(assets).sort()) h.update(`\0${n}:${statSync(join(assets, n)).size}`);
  return h.digest('hex').slice(0, 16);
}
export const desktopUrl = (port: number): string => `http://127.0.0.1:${port}/?desktop=1`;
/** Compact second-screen Companion Live Viewer, sized to sit beside Blender 5.3. */
export const DESKTOP_WINDOW_SIZE = '560,820';

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'; // alive, owned by someone else
  }
}

/** PID and buildId (null from a pre-buildId server) the studio on `port` reports, or null when nothing healthy answers there. */
export async function probeHealthInfo(port: number, timeoutMs = 1500): Promise<{ pid: number; buildId: string | null } | null> {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/healthz`, { signal: AbortSignal.timeout(timeoutMs) });
    const b = (await r.json()) as { ok?: unknown; app?: unknown; pid?: unknown; buildId?: unknown };
    if (!r.ok || b.ok !== true || b.app !== HEALTH_APP || typeof b.pid !== 'number') return null;
    return { pid: b.pid, buildId: typeof b.buildId === 'string' ? b.buildId : null };
  } catch {
    return null;
  }
}

/** The PID the studio on `port` reports, or null when nothing healthy answers there. */
export async function probeHealth(port: number, timeoutMs = 1500): Promise<number | null> {
  return (await probeHealthInfo(port, timeoutMs))?.pid ?? null;
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** SIGTERM another studio process and wait until it and its port are gone; SIGKILL after `timeoutMs`. */
export async function stopStaleDaemon(pid: number, port: number, timeoutMs = 2500): Promise<void> {
  if (!(pid > 0 && pid !== process.pid && pidAlive(pid))) return;
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return; // not ours to signal
  }
  for (const t0 = Date.now(); Date.now() - t0 < timeoutMs; await sleep(50)) {
    if (!pidAlive(pid) && (await probeHealth(port, 300)) === null) return;
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    return;
  }
  for (const t0 = Date.now(); Date.now() - t0 < 500 && pidAlive(pid); await sleep(50));
}

/** The running instance `instance.json` names, or null. A stale or unreadable record is removed. */
export async function readLiveInstance(configDir: string): Promise<InstanceRecord | null> {
  const file = instanceFile(configDir);
  if (!existsSync(file)) return null;
  try {
    const rec = JSON.parse(readFileSync(file, 'utf8')) as InstanceRecord;
    if (pidAlive(rec.pid) && Number.isInteger(rec.port) && (await probeHealth(rec.port)) === rec.pid) return rec;
  } catch {
    // unreadable: treated as stale
  }
  rmSync(file, { force: true });
  return null;
}

/**
 * Claim the lock for `rec`. The record is written whole to a temp file and hard-linked into place,
 * so a reader never sees a half-written lock and two racing launches cannot both win.
 * False when another live instance holds it.
 */
export async function acquireInstanceLock(configDir: string, rec: InstanceRecord): Promise<boolean> {
  mkdirSync(configDir, { recursive: true });
  const file = instanceFile(configDir);
  const tmp = `${file}.${rec.pid}.${rec.port}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(rec, null, 2)}\n`, { mode: 0o600 });
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        linkSync(tmp, file);
        return true;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
        if (await readLiveInstance(configDir)) return false; // a stale record is removed here, so the retry can win
      }
    }
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

/** Remove the lock only if it is ours (same PID and port). */
export function releaseInstanceLock(configDir: string, port: number, pid = process.pid): void {
  try {
    const rec = JSON.parse(readFileSync(instanceFile(configDir), 'utf8')) as InstanceRecord;
    if (rec.pid === pid && rec.port === port) rmSync(instanceFile(configDir), { force: true });
  } catch {
    // nothing to release
  }
}

const LINUX_BROWSERS = ['chromium', 'chromium-browser', 'brave', 'brave-browser', 'vivaldi-stable', 'vivaldi', 'google-chrome-stable', 'google-chrome', 'microsoft-edge-stable'];
const MAC_BROWSERS = ['Google Chrome', 'Chromium', 'Brave Browser', 'Microsoft Edge', 'Vivaldi'];
const WIN_BROWSERS = [
  ['Microsoft', 'Edge', 'Application', 'msedge.exe'],
  ['Google', 'Chrome', 'Application', 'chrome.exe'],
  ['BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'],
];

/** The best chromeless window engine for `platform`, with a dedicated profile under `configDir`. */
export function planWindow(
  url: string,
  o: { configDir: string; platform?: NodeJS.Platform; env?: Env; home?: string; exists?: (p: string) => boolean; windowSize?: string },
): WindowPlan {
  const platform = o.platform ?? process.platform;
  const env = o.env ?? process.env;
  const exists = o.exists ?? existsSync;
  const profile = (platform === 'win32' ? win32 : posix).join(o.configDir, 'desktop-window');
  const size = o.windowSize ?? (/[?&](beta|workbench)=1\b/.test(url) ? '1440,900' : DESKTOP_WINDOW_SIZE);
  const appArgs = [`--app=${url}`, `--user-data-dir=${profile}`, '--new-window', '--no-first-run', '--no-default-browser-check', `--window-size=${size}`];
  if (platform === 'win32') {
    const roots = [env.LOCALAPPDATA, env['ProgramFiles(x86)'], env.ProgramFiles ?? env.PROGRAMFILES].filter((r): r is string => !!r);
    for (const rel of WIN_BROWSERS) {
      for (const root of roots) {
        const p = win32.join(root, ...rel);
        if (exists(p)) return { engine: rel[rel.length - 1], cmd: p, args: appArgs, dedicated: true };
      }
    }
    return { engine: 'default-browser', cmd: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url], dedicated: false };
  }
  if (platform === 'darwin') {
    const home = o.home ?? homedir();
    for (const app of MAC_BROWSERS) {
      if (exists(`/Applications/${app}.app`) || exists(posix.join(home, 'Applications', `${app}.app`))) {
        // `open` returns at once and the browser outlives its last window on macOS: wait on signals instead
        return { engine: app, cmd: 'open', args: ['-na', app, '--args', ...appArgs], dedicated: false };
      }
    }
    return { engine: 'default-browser', cmd: 'open', args: [url], dedicated: false };
  }
  for (const name of LINUX_BROWSERS) {
    for (const dir of (env.PATH ?? '').split(':').filter(Boolean)) {
      const p = posix.join(dir, name);
      if (exists(p)) return { engine: name, cmd: p, args: [...appArgs, `--class=${WM_CLASS}`, '--ozone-platform-hint=auto'], dedicated: true };
    }
  }
  return { engine: 'xdg-open', cmd: 'xdg-open', args: [url], dedicated: false };
}

/** Spawn the planned window. A dedicated window that exits within 3 s handed off to a browser already using the profile. */
export function spawnWindow(plan: WindowPlan): Promise<WindowOutcome> {
  return new Promise((done) => {
    const t0 = Date.now();
    let child;
    try {
      child = spawn(plan.cmd, plan.args, { stdio: 'ignore', detached: !plan.dedicated });
    } catch {
      done('failed');
      return;
    }
    child.once('error', () => done('failed'));
    if (!plan.dedicated) {
      child.unref();
      child.once('spawn', () => done('detached'));
      return;
    }
    child.once('exit', () => done(Date.now() - t0 < 3000 ? 'detached' : 'closed'));
  });
}

async function startOnPort(o: DesktopOptions): Promise<StudioServer> {
  try {
    return await startStudioServer({ ...o.server, port: o.port ?? DESKTOP_PORT });
  } catch (e) {
    // the default desktop port is taken (a `serve`, another app): any free port will do
    if (o.port === undefined && (e as NodeJS.ErrnoException).code === 'EADDRINUSE') return startStudioServer({ ...o.server, port: 0 });
    throw e;
  }
}

async function checkGet(name: string, url: string): Promise<DesktopCheck> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
    const bytes = (await r.arrayBuffer()).byteLength;
    return { name: `GET ${name}`, ok: r.status === 200 && bytes > 0, detail: `HTTP ${r.status}, ${bytes} B` };
  } catch (e) {
    return { name: `GET ${name}`, ok: false, detail: (e as Error).message };
  }
}

function waitForStop(open: Promise<WindowOutcome>, log: (l: string) => void, url: string): Promise<void> {
  return new Promise((done) => {
    const stop = (): void => {
      process.off('SIGINT', stop);
      process.off('SIGTERM', stop);
      done();
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    void open.then((r) => {
      if (r === 'closed') stop();
      else if (r === 'failed') log(`no window engine started; open ${url} in a browser. Ctrl+C stops the studio.`);
      else log('window opened; Ctrl+C stops the studio.');
    });
  });
}

/**
 * Re-run this launch (`argv` = script + its args) as a detached `--daemon` so no terminal stays open;
 * resolves with the live instance once its server answers, or null after `timeoutMs`.
 */
export async function launchDetachedDesktop(argv: readonly string[], configDir = defaultConfigDir(), timeoutMs = 5000): Promise<InstanceRecord | null> {
  spawn(process.execPath, [...process.execArgv, ...argv, '--daemon'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  for (const t0 = Date.now(); Date.now() - t0 < timeoutMs; await new Promise((r) => setTimeout(r, 150))) {
    const live = await readLiveInstance(configDir);
    if (live) return live;
  }
  return null;
}

export async function runDesktopApp(o: DesktopOptions = {}): Promise<DesktopResult> {
  const configDir = o.configDir ?? defaultConfigDir();
  const log = o.log ?? ((): void => {});
  const open = o.openWindow ?? ((url: string): Promise<WindowOutcome> => spawnWindow(planWindow(url, { configDir, windowSize: o.windowSize })));
  const wantBuildId = computeStudioBuildId(o.server?.appRoot);
  let live = await readLiveInstance(configDir);
  if (live && !o.headlessCheck && live.pid !== process.pid) {
    const info = await probeHealthInfo(live.port);
    if ((info?.buildId ?? live.buildId ?? null) !== wantBuildId) {
      log(`Sakugra Atelier build updated (${info?.buildId ?? 'legacy'} -> ${wantBuildId}); restarting background daemon...`);
      await stopStaleDaemon(live.pid, live.port);
      rmSync(instanceFile(configDir), { force: true });
      live = null;
    }
  }
  if (live && !o.headlessCheck) {
    log(`Sakugra Atelier is already running on 127.0.0.1:${live.port}; opening a window onto it`);
    const r = await open(desktopUrl(live.port));
    return { ok: r !== 'failed', mode: 'focused', reused: true, url: desktopUrl(live.port), port: live.port, configDir, exportRoot: null, checks: [] };
  }

  let server: StudioServer | null = null;
  let port = live ? live.port : 0;
  if (!live) {
    server = await startOnPort(o);
    port = server.port;
    const rec = { pid: process.pid, port, url: `http://127.0.0.1:${port}/`, started_at: new Date().toISOString(), buildId: server.buildId };
    if (!(await acquireInstanceLock(configDir, rec))) {
      await server.close(); // another launch won the race between our check and our listen: defer to it
      return runDesktopApp(o);
    }
  }
  const url = desktopUrl(port);
  const exportRoot = server ? server.exportRoot : null;
  const teardown = async (): Promise<void> => {
    if (!server) return;
    releaseInstanceLock(configDir, port);
    await server.close();
  };

  if (o.headlessCheck) {
    const checks: DesktopCheck[] = [];
    try {
      checks.push(await checkGet('/?desktop=1', url));
      checks.push(await checkGet('/atelier', `http://127.0.0.1:${port}/atelier`));
      const rec = await readLiveInstance(configDir);
      checks.push({ name: 'single-instance lock', ok: rec?.port === port, detail: rec ? `instance.json: pid ${rec.pid}, port ${rec.port}` : 'no live instance.json' });
    } finally {
      await teardown();
    }
    if (server) checks.push({ name: 'lock released on teardown', ok: !existsSync(instanceFile(configDir)), detail: instanceFile(configDir) });
    return { ok: checks.every((c) => c.ok), mode: 'headless-check', reused: !server, url, port, configDir, exportRoot, checks };
  }

  log(`Sakugra Atelier: ${url}  (exports go to ${exportRoot})`);
  try {
    await waitForStop(open(url), log, url);
  } finally {
    await teardown();
  }
  return { ok: true, mode: 'started', reused: false, url, port, configDir, exportRoot, checks: [] };
}
