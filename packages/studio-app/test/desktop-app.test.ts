/**
 * Sakugra Atelier desktop shell: window-engine discovery, the single-instance lock over real
 * loopback servers, the headless check, "launch twice focuses the first", and the native
 * launchers for Linux / Windows / macOS written into a temp prefix (never ~/.local).
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decodePng } from '@sakugra/contracts';
import {
  DESKTOP_PORT,
  acquireInstanceLock,
  computeStudioBuildId,
  instanceFile,
  pidAlive,
  planWindow,
  readLiveInstance,
  releaseInstanceLock,
  runDesktopApp,
  type WindowOutcome,
} from '../src/desktop/desktopApp.ts';
import { defaultPrefix, desktopInstallPlan, iconCacheCommands, installDesktopApp, uninstallDesktopApp } from '../src/desktop/desktopInstaller.ts';
import { STUDIO_CLI, runProc } from '../src/server/proc.ts';
import { SAKUGRA_TOKEN_HEADER, startStudioServer } from '../src/server/server.ts';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const SANDBOX = join(PKG, 'out', `test-desktop-${process.pid}`);
const APP = join(SANDBOX, 'app');
const MARK = 'SAKUGRA-DESKTOP-TEST-PAGE';
let n = 0;
const fresh = (name: string): string => join(SANDBOX, `${name}-${n++}`);
const noWindow = (): Promise<WindowOutcome> => Promise.reject(new Error('a headless check must not open a window'));
const has = (cmd: string): boolean => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;

beforeAll(() => {
  mkdirSync(APP, { recursive: true });
  writeFileSync(join(APP, 'index.html'), `<!doctype html><title>${MARK}</title>\n`);
});
afterAll(() => rmSync(SANDBOX, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

describe('window engine discovery', () => {
  const url = 'http://127.0.0.1:5187/?desktop=1';
  it('Linux: the first Chromium-family browser on PATH, as a chromeless --app window with its own profile and WM class', () => {
    const p = planWindow(url, { configDir: '/cfg', platform: 'linux', env: { PATH: '/a:/usr/bin' }, exists: (f) => f === '/usr/bin/brave' || f === '/usr/bin/vivaldi' });
    expect(p).toMatchObject({ engine: 'brave', cmd: '/usr/bin/brave', dedicated: true });
    expect(p.args).toEqual(expect.arrayContaining([`--app=${url}`, '--class=sakugra-atelier', '--new-window', '--user-data-dir=/cfg/desktop-window']));
    const none = planWindow(url, { configDir: '/cfg', platform: 'linux', env: { PATH: '/usr/bin' }, exists: () => false });
    expect(none).toEqual({ engine: 'xdg-open', cmd: 'xdg-open', args: [url], dedicated: false });
  });

  it('Windows: msedge.exe with a dedicated profile, else the default browser', () => {
    const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
    const p = planWindow(url, { configDir: 'C:\\cfg', platform: 'win32', env: { 'ProgramFiles(x86)': 'C:\\Program Files (x86)' }, exists: (f) => f === edge });
    expect(p).toMatchObject({ engine: 'msedge.exe', cmd: edge, dedicated: true });
    expect(p.args).toContain('--user-data-dir=C:\\cfg\\desktop-window');
    expect(planWindow(url, { configDir: 'C:\\cfg', platform: 'win32', env: {}, exists: () => false })).toMatchObject({ cmd: 'rundll32.exe', dedicated: false });
  });

  it('macOS: open -na "Google Chrome" --args --app=..., else open', () => {
    const p = planWindow(url, { configDir: '/cfg', platform: 'darwin', home: '/Users/x', exists: (f) => f === '/Applications/Google Chrome.app' });
    expect(p.cmd).toBe('open');
    expect(p.args.slice(0, 4)).toEqual(['-na', 'Google Chrome', '--args', `--app=${url}`]);
    expect(planWindow(url, { configDir: '/cfg', platform: 'darwin', home: '/Users/x', exists: () => false })).toEqual({ engine: 'default-browser', cmd: 'open', args: [url], dedicated: false });
  });
});

describe('single-instance lock', () => {
  it('a record with a dead PID, junk, or a live PID with no healthy studio is stale and removed', async () => {
    const dir = fresh('stale');
    mkdirSync(dir, { recursive: true });
    const deadPid = spawnSync(process.execPath, ['-e', '']).pid;
    for (const body of [JSON.stringify({ pid: deadPid, port: 1 }), 'not json', JSON.stringify({ pid: process.pid, port: 1 })]) {
      writeFileSync(instanceFile(dir), body);
      expect(await readLiveInstance(dir)).toBeNull();
      expect(existsSync(instanceFile(dir))).toBe(false);
    }
  });

  it('claims once, refuses a second claim while live, and only its owner can release it', async () => {
    const dir = fresh('lock');
    const server = await startStudioServer({ port: 0, appRoot: APP });
    try {
      const health = (await (await fetch(`http://127.0.0.1:${server.port}/api/healthz`)).json()) as Record<string, unknown>;
      expect(health).toEqual({ ok: true, app: 'sakugra-studio', pid: process.pid, port: server.port, buildId: server.buildId });
      expect(server.buildId).toMatch(/^[0-9a-f]{16}$/);
      const rec = { pid: process.pid, port: server.port, url: server.url, started_at: '2026-12-05T00:00:00.000Z' };
      expect(await acquireInstanceLock(dir, rec)).toBe(true);
      expect(await readLiveInstance(dir)).toEqual(rec);
      expect(await acquireInstanceLock(dir, { ...rec, port: 1 })).toBe(false);
      releaseInstanceLock(dir, 1);
      expect(existsSync(instanceFile(dir))).toBe(true);
      releaseInstanceLock(dir, server.port);
      expect(existsSync(instanceFile(dir))).toBe(false);
    } finally {
      await server.close();
    }
  });
});

describe('loopback icon, manifest, project and export-delete routes', () => {
  it('serves the seal icons and the web manifest even when appRoot holds only index.html', async () => {
    const server = await startStudioServer({ port: 0, appRoot: APP });
    try {
      const get = (p: string): Promise<Response> => fetch(new URL(p, server.url));
      for (const size of [256, 512]) {
        const r = await get(`/icon-${size}.png`);
        expect([r.status, r.headers.get('content-type')]).toEqual([200, 'image/png']);
        const img = decodePng(new Uint8Array(await r.arrayBuffer()));
        expect([img.width, img.height]).toEqual([size, size]);
      }
      const svg = await get('/icon.svg');
      expect([svg.status, svg.headers.get('content-type')]).toEqual([200, 'image/svg+xml']);
      const text = await svg.text();
      expect(text.startsWith('<svg ')).toBe(true);
      expect(text.toLowerCase()).not.toContain('#ffe845');
      const mf = await get('/manifest.webmanifest');
      expect([mf.status, mf.headers.get('content-type')]).toEqual([200, 'application/manifest+json; charset=utf-8']);
      const manifest = (await mf.json()) as { name: string; start_url: string; icons: { src: string }[] };
      expect(manifest).toMatchObject({ name: 'Sakugra Atelier', start_url: '/?desktop=1', display: 'standalone' });
      expect(manifest.icons.map((i) => i.src)).toEqual(['/icon-256.png', '/icon-512.png', '/icon.svg']);
      expect(JSON.stringify(manifest).toLowerCase()).not.toContain('#ffe845');
    } finally {
      await server.close();
    }
  });

  it('round-trips /api/project and deletes only a confined export (plus its patches) via /api/export/delete', async () => {
    const exportRoot = fresh('exports');
    const server = await startStudioServer({ port: 0, appRoot: APP, exportRoot });
    const post = (p: string, body: unknown, token: string | null = server.token): Promise<Response> =>
      fetch(new URL(p, server.url), { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { [SAKUGRA_TOKEN_HEADER]: token } : {}) }, body: JSON.stringify(body) });
    try {
      expect(await (await fetch(new URL('/api/project', server.url))).json()).toEqual({ ok: true, project: null });
      expect((await post('/api/project', { project: { a: 1 } }, null)).status).toBe(401);
      expect((await post('/api/project', { project: [1] })).status).toBe(400);
      expect((await post('/api/project', { project: { blob: 'x'.repeat(2 * 1024 * 1024) } })).status).toBe(413);
      const saved = (await (await post('/api/project', { project: { name: 'walk cycle', frames: 12 } })).json()) as Record<string, unknown>;
      expect(saved).toMatchObject({ ok: true, path: '_project/project.json' });
      expect(saved.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(await (await fetch(new URL('/api/project', server.url))).json()).toEqual({ ok: true, project: { name: 'walk cycle', frames: 12 } });

      const exp = join(exportRoot, 'capsule_man', 'walk');
      const patches = join(exportRoot, '_patches', 'capsule_man', 'walk.patches.json');
      mkdirSync(exp, { recursive: true });
      mkdirSync(join(patches, '..'), { recursive: true });
      writeFileSync(join(exp, 'manifest.json'), '{}');
      writeFileSync(patches, '[]');
      expect((await post('/api/export/delete', { dir: 'capsule_man/walk' }, null)).status).toBe(401);
      for (const dir of ['../x', '_project', 'capsule_man/../..', 42]) expect((await post('/api/export/delete', { dir })).status, String(dir)).toBe(400);
      expect((await post('/api/export/delete', { dir: 'capsule_man/run' })).status).toBe(404);
      expect(await (await post('/api/export/delete', { dir: 'capsule_man/walk' })).json()).toEqual({ ok: true, dir: 'capsule_man/walk' });
      expect([existsSync(exp), existsSync(patches)]).toEqual([false, false]);
      expect(existsSync(join(exportRoot, '_project', 'project.json'))).toBe(true);
    } finally {
      await server.close();
    }
  });
});

describe('runDesktopApp', () => {
  it('replaces a running daemon that serves another buildId, serves the new build, then releases the lock', async () => {
    const dir = fresh('stale-build');
    const [appV1, appV2] = [fresh('app-v1'), fresh('app-v2')];
    for (const [d, v] of [[appV1, 'v1'], [appV2, 'v2']]) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'index.html'), `<!doctype html><title>${MARK} ${v}</title>\n`);
    }
    const [buildA, buildB] = [computeStudioBuildId(appV1), computeStudioBuildId(appV2)];
    expect(buildA).not.toBe(buildB);
    const mod = (p: string): string => JSON.stringify(new URL(p, import.meta.url).href);
    const script = [
      `const { startStudioServer } = await import(${mod('../src/server/server.ts')});`,
      `const { acquireInstanceLock } = await import(${mod('../src/desktop/desktopApp.ts')});`,
      `const s = await startStudioServer({ port: 0, appRoot: ${JSON.stringify(appV1)} });`,
      `await acquireInstanceLock(${JSON.stringify(dir)}, { pid: process.pid, port: s.port, url: s.url, started_at: 'x', buildId: s.buildId });`,
      "console.log('ready');",
    ].join('\n');
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
    try {
      await new Promise<void>((ok, bad) => {
        child.stdout.on('data', (d: Buffer) => d.toString().includes('ready') && ok());
        child.once('exit', (code) => bad(new Error(`daemon exited early (${code})`)));
      });
      const old = await readLiveInstance(dir);
      expect(old).toMatchObject({ pid: child.pid, buildId: buildA });
      let served: unknown = null;
      const lines: string[] = [];
      const r = await runDesktopApp({
        port: 0,
        configDir: dir,
        server: { appRoot: appV2 },
        log: (l) => lines.push(l),
        openWindow: async (url) => {
          served = await (await fetch(new URL('/api/healthz', url))).json();
          expect(await (await fetch(url)).text()).toContain(`${MARK} v2`);
          return 'closed';
        },
      });
      expect(r).toMatchObject({ ok: true, mode: 'started', reused: false });
      expect(served).toMatchObject({ pid: process.pid, buildId: buildB });
      expect(lines[0]).toBe(`Sakugra Atelier build updated (${buildA} -> ${buildB}); restarting background daemon...`);
      expect(pidAlive(child.pid!)).toBe(false);
      expect(existsSync(instanceFile(dir))).toBe(false);
    } finally {
      child.kill('SIGKILL');
    }
  }, 60000);

  it('--headless-check starts a live loopback server, serves /?desktop=1 and /atelier, holds the lock, then releases it', async () => {
    const dir = fresh('headless');
    const r = await runDesktopApp({ headlessCheck: true, port: 0, configDir: dir, server: { appRoot: APP }, openWindow: noWindow });
    expect(r.checks.filter((c) => !c.ok)).toEqual([]);
    expect(r).toMatchObject({ ok: true, mode: 'headless-check', reused: false, url: `http://127.0.0.1:${r.port}/?desktop=1` });
    expect(r.checks.map((c) => c.name)).toEqual(['GET /?desktop=1', 'GET /atelier', 'single-instance lock', 'lock released on teardown']);
    expect(r.port).not.toBe(DESKTOP_PORT);
    expect(existsSync(instanceFile(dir))).toBe(false);
    await expect(fetch(`http://127.0.0.1:${r.port}/api/healthz`)).rejects.toThrow(); // torn down
  });

  it('a second launch opens a window onto the running instance instead of spawning another server', async () => {
    const dir = fresh('twice');
    const opened: string[] = [];
    let closeFirst: () => void = () => {};
    const first = runDesktopApp({
      port: 0,
      configDir: dir,
      server: { appRoot: APP },
      openWindow: (url) => {
        opened.push(url);
        return new Promise((done) => (closeFirst = () => done('closed')));
      },
    });
    let live = null;
    for (let i = 0; i < 100 && !live; i++) {
      live = await readLiveInstance(dir);
      if (!live) await new Promise((r) => setTimeout(r, 50));
    }
    expect(live?.pid).toBe(process.pid);
    const page = await (await fetch(`http://127.0.0.1:${live!.port}/?desktop=1`)).text();
    expect(page).toContain(MARK);

    const second = await runDesktopApp({ port: 0, configDir: dir, server: { appRoot: APP }, openWindow: async (url) => (opened.push(url), 'detached') });
    expect(second).toMatchObject({ ok: true, mode: 'focused', reused: true, port: live!.port });
    expect(opened).toEqual([`http://127.0.0.1:${live!.port}/?desktop=1`, `http://127.0.0.1:${live!.port}/?desktop=1`]);

    const check = await runDesktopApp({ headlessCheck: true, configDir: dir, openWindow: noWindow });
    expect(check).toMatchObject({ ok: true, reused: true, port: live!.port });
    expect(existsSync(instanceFile(dir))).toBe(true); // a check against a running instance leaves its lock alone

    closeFirst();
    expect(await first).toMatchObject({ ok: true, mode: 'started', port: live!.port });
    expect(existsSync(instanceFile(dir))).toBe(false);
  });
});

describe('desktop-install', () => {
  const common = { repoRoot: '/opt/sakugra repo', nodePath: '/usr/bin/node' };

  it('Linux: executable bin wrapper, a valid Freedesktop entry and the hicolor SVG + 512/256/128/48 PNG seal icons', () => {
    const prefix = join(fresh('linux'), 'fake home', '.local');
    const r = installDesktopApp({ ...common, prefix, platform: 'linux' });
    const bin = join(prefix, 'bin', 'sakugra-atelier');
    expect(r.launcher).toBe(bin);
    expect(r.files).toHaveLength(7); // no Desktop shortcut: '<tmp>/fake home/Desktop' does not exist
    for (const f of r.files) expect(existsSync(f)).toBe(true);
    expect(statSync(bin).mode & 0o777).toBe(0o755);
    expect(readFileSync(bin, 'utf8')).toBe(
      "#!/bin/sh\n# Sakugra Atelier launcher, generated by `cli.ts desktop-install`\nexec '/usr/bin/node' '/opt/sakugra repo/packages/studio-app/src/cli.ts' desktop --no-build \"$@\"\n",
    );
    const desktopFile = join(prefix, 'share', 'applications', 'sakugra-atelier.desktop');
    const entry = readFileSync(desktopFile, 'utf8');
    const keys = Object.fromEntries(entry.split('\n').slice(1).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    expect(entry.startsWith('[Desktop Entry]\n')).toBe(true);
    expect(keys).toMatchObject({
      Type: 'Application',
      Name: 'Sakugra Atelier',
      Exec: `"${bin}"`,
      Icon: 'sakugra-atelier',
      Terminal: 'false',
      StartupWMClass: 'sakugra-atelier',
      Categories: 'Graphics;2DGraphics;3DGraphics;AudioVideo;',
    });
    expect(keys.Comment.length).toBeGreaterThan(10);
    if (has('desktop-file-validate')) {
      const v = spawnSync('desktop-file-validate', [desktopFile], { encoding: 'utf8' });
      expect(v.status, v.stdout + v.stderr).toBe(0);
    }
    const icons = join(prefix, 'share', 'icons', 'hicolor');
    const svg = readFileSync(join(icons, 'scalable', 'apps', 'sakugra-atelier.svg'), 'utf8');
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 512 512"/);
    expect(svg.toLowerCase()).not.toContain('#ffe845');
    for (const size of [512, 256, 128, 48]) {
      const img = decodePng(new Uint8Array(readFileSync(join(icons, `${size}x${size}`, 'apps', 'sakugra-atelier.png'))));
      expect([img.width, img.height]).toEqual([size, size]);
    }

    const u = uninstallDesktopApp({ ...common, prefix, platform: 'linux' });
    expect(u.files.sort()).toEqual([...r.files].sort());
    for (const f of r.files) expect(existsSync(f)).toBe(false);
    expect(uninstallDesktopApp({ ...common, prefix, platform: 'linux' }).files).toEqual([]);
  });

  it('Linux: a home with a Desktop folder also gets an executable Sakugra-Atelier.desktop shortcut; caches refresh only for the real default prefix', () => {
    const home = fresh('home');
    mkdirSync(join(home, 'Desktop'), { recursive: true });
    const prefix = join(home, '.local');
    const r = installDesktopApp({ ...common, prefix, home, platform: 'linux' });
    const shortcut = join(home, 'Desktop', 'Sakugra-Atelier.desktop');
    expect(r.files).toHaveLength(8);
    expect(r.files).toContain(shortcut);
    expect(statSync(shortcut).mode & 0o777).toBe(0o755);
    expect(readFileSync(shortcut, 'utf8')).toBe(readFileSync(join(prefix, 'share', 'applications', 'sakugra-atelier.desktop'), 'utf8'));
    expect(uninstallDesktopApp({ ...common, prefix, home, platform: 'linux' }).files.sort()).toEqual([...r.files].sort());
    expect(existsSync(shortcut)).toBe(false);
    // the same prefix without `home` derives it from '<home>/.local'
    expect(desktopInstallPlan({ ...common, prefix, platform: 'linux' }).files.map((f) => f.path)).toContain(shortcut);

    const plan = { platform: 'linux' as const, prefix: '/home/u/.local' };
    expect(iconCacheCommands(plan, { home: '/home/u', env: {} }).map(([cmd, args]) => [cmd, ...args])).toEqual([
      ['gtk-update-icon-cache', '-f', '-t', '/home/u/.local/share/icons/hicolor'],
      ['kbuildsycoca6', '--noincremental'],
    ]);
    expect(iconCacheCommands(plan, { home: '/home/u', env: {}, refreshCaches: false })).toEqual([]);
    expect(iconCacheCommands({ platform: 'linux', prefix }, { home: '/home/u', env: {} })).toEqual([]);
    expect(iconCacheCommands({ platform: 'darwin', prefix: '/home/u/Applications' }, { home: '/home/u', env: {} })).toEqual([]);
  });

  it('Linux: refuses a prefix the Desktop Entry Exec key cannot quote; defaults to ~/.local', () => {
    expect(() => desktopInstallPlan({ ...common, prefix: '/home/a"b/.local', platform: 'linux' })).toThrow(/cannot quote/);
    expect(defaultPrefix('linux', {}, '/home/u')).toBe('/home/u/.local');
    expect(defaultPrefix('darwin', {}, '/Users/u')).toBe('/Users/u/Applications');
    expect(defaultPrefix('win32', { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'C:\\Users\\u')).toBe('C:\\Users\\u\\AppData\\Local\\Programs\\SakugraAtelier');
  });

  it('Windows: a portable .cmd launcher, a PNG .ico and the PowerShell shortcut creator', () => {
    const prefix = 'C:\\Users\\u\\AppData\\Local\\Programs\\SakugraAtelier';
    const plan = desktopInstallPlan({ prefix, platform: 'win32', repoRoot: 'C:\\sakugra', nodePath: 'C:\\node\\node.exe' });
    expect(plan.files.map((f) => f.path)).toEqual([`${prefix}\\Sakugra-Atelier.cmd`, `${prefix}\\sakugra-atelier.ico`, `${prefix}\\install-shortcut.ps1`]);
    const [cmd, ico, shortcutPs] = plan.files.map((f) => f.data);
    expect(cmd).toContain('"C:\\node\\node.exe" "C:\\sakugra\\packages\\studio-app\\src\\cli.ts" desktop --no-build %*');
    const icoBytes = ico as Uint8Array;
    expect([...icoBytes.subarray(0, 8)]).toEqual([0, 0, 1, 0, 1, 0, 0, 0]);
    expect([...icoBytes.subarray(22, 26)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(shortcutPs).toContain('param([switch]$Remove)');
    expect(shortcutPs).toContain("$lnk.TargetPath = 'C:\\node\\node.exe'");
    expect(shortcutPs).toContain(`$lnk.IconLocation = '${prefix}\\sakugra-atelier.ico,0'`);
    expect(() => desktopInstallPlan({ prefix: 'C:\\100%', platform: 'win32' })).toThrow(/cannot quote/);
  });

  it('macOS: a Sakugra Atelier.app bundle with Info.plist, an executable launcher and an .icns', () => {
    const prefix = fresh('mac');
    const r = installDesktopApp({ ...common, prefix, platform: 'darwin' });
    const contents = join(prefix, 'Sakugra Atelier.app', 'Contents');
    expect(r.launcher).toBe(join(contents, 'MacOS', 'sakugra-atelier'));
    expect(statSync(r.launcher).mode & 0o777).toBe(0o755);
    const plist = readFileSync(join(contents, 'Info.plist'), 'utf8');
    for (const kv of ['<key>CFBundleExecutable</key><string>sakugra-atelier</string>', '<key>CFBundleIconFile</key><string>sakugra-atelier</string>', '<key>CFBundlePackageType</key><string>APPL</string>']) {
      expect(plist).toContain(kv);
    }
    const icns = readFileSync(join(contents, 'Resources', 'sakugra-atelier.icns'));
    expect(icns.subarray(0, 4).toString('latin1')).toBe('icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    expect(icns.subarray(8, 12).toString('latin1')).toBe('ic07');
    expect(icns.includes(Buffer.from('ic09'))).toBe(true);
    uninstallDesktopApp({ ...common, prefix, platform: 'darwin' });
    expect(existsSync(join(prefix, 'Sakugra Atelier.app'))).toBe(false);
  });

  it.runIf(process.platform === 'linux')('the real CLI installs into --prefix and --uninstall removes it, both as JSON', async () => {
    const prefix = join(fresh('cli'), '.local');
    const cli = (...a: string[]): ReturnType<typeof runProc> => runProc(process.execPath, [STUDIO_CLI, ...a], { timeoutMs: 120000 });
    const inst = await cli('desktop-install', '--prefix', prefix, '--json');
    expect(inst.code, inst.stderr).toBe(0);
    const ri = JSON.parse(inst.stdout) as { ok: boolean; uninstall: boolean; files: string[]; launcher: string };
    expect(ri).toMatchObject({ ok: true, uninstall: false, launcher: join(prefix, 'bin', 'sakugra-atelier') });
    expect(ri.files.every((f) => existsSync(f))).toBe(true);
    const un = await cli('desktop-install', '--prefix', prefix, '--uninstall', '--json');
    expect(un.code, un.stderr).toBe(0);
    expect((JSON.parse(un.stdout) as { files: string[] }).files.sort()).toEqual(ri.files.sort());
    expect(ri.files.some((f) => existsSync(f))).toBe(false);
    expect((await cli('desktop', '--port', '70000')).code).toBe(2);
  });
});
