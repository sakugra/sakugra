/** desktop and desktop-install commands of cli.ts (moved verbatim; each ends in process.exit). */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export interface CliCtx {
  rest: string[];
  positional: string[];
  flags: Set<string>;
  values: Record<string, string>;
  usage: (message?: string) => never;
}

export async function runDesktop({ rest, flags, values, usage: u }: CliCtx): Promise<never> {
  const usage: CliCtx['usage'] = u;
  const port = values['--port'] === undefined ? undefined : Number(values['--port']);
  if (port !== undefined && (!Number.isInteger(port) || port < 0 || port > 65535)) usage('--port must be 0..65535');
  const { APP_DIR, PKG_ROOT, REPO_ROOT, buildApp } = await import('./server/proc.ts');
  const { computeStudioBuildId, defaultConfigDir, desktopUrl, launchDetachedDesktop, probeHealthInfo, readLiveInstance, runDesktopApp, stopStaleDaemon } = await import('./desktop/desktopApp.ts');
  const { readdirSync, statSync } = await import('node:fs');
  const sessionFile = join(REPO_ROOT, '.tools', 'run', 'studio-session.json'); // = DEFAULT_SESSION_FILE in mcp.ts, without loading the MCP stack
  const asJson = flags.has('--json');
  const headless = flags.has('--headless-check');
  const log = (line: string): void => (asJson ? console.error(line) : console.log(line));
  // the installed launcher passes --no-build: still rebuild when the page is missing or older than its sources
  const pageStale = (): boolean => {
    const page = join(APP_DIR, 'index.html');
    if (!existsSync(page)) return true;
    const built = statSync(page).mtimeMs;
    const watchedRoots = [
      join(PKG_ROOT, 'index.html'),
      ...['contracts', 'pixel-renderer', 'asset-vault', 'rig-core', 'cloth-sim', 'cinema-gpu', 'studio-app'].map((pkg) =>
        join(REPO_ROOT, 'packages', pkg, 'src'),
      ),
    ];
    for (const rootPath of watchedRoots) {
      if (!existsSync(rootPath)) continue;
      const st = statSync(rootPath);
      if (st.isFile()) {
        if (st.mtimeMs > built) return true;
        continue;
      }
      for (const entry of readdirSync(rootPath, { recursive: true, withFileTypes: true })) {
        if (entry.isFile() && statSync(join(entry.parentPath, entry.name)).mtimeMs > built) return true;
      }
    }
    return false;
  };
  // build before looking at a running instance, so a rebuilt page is what decides whether that instance is stale
  if (!flags.has('--no-build') || pageStale()) {
    log('building the studio page...');
    await buildApp();
  }
  const wantBuildId = computeStudioBuildId(APP_DIR);
  const running = await readLiveInstance(defaultConfigDir());
  const needFreshDaemon = !running || (await probeHealthInfo(running.port))?.buildId !== wantBuildId;
  // a plain launch (the installed launcher) starts a background --daemon and exits, so no terminal stays open
  if (needFreshDaemon && !headless && !flags.has('--foreground') && !flags.has('--daemon')) {
    if (running) {
      log(`Sakugra Atelier build updated -> ${wantBuildId}; restarting background daemon...`);
      await stopStaleDaemon(running.pid, running.port);
    }
    const live = await launchDetachedDesktop([process.argv[1], 'desktop', '--no-build', ...rest]);
    if (!live) {
      console.error('Sakugra Atelier did not start within 5 s; run `desktop --foreground` to see why');
      process.exit(1);
    }
    log(`Sakugra Atelier opened at ${desktopUrl(live.port)} (server auto-closes when you close the window)`);
    process.exit(0);
  }
  let res;
  try {
    res = await runDesktopApp({
      port,
      headlessCheck: headless,
      server: { exportRoot: values['--export-root'] ? resolve(values['--export-root']) : undefined, sessionFile: headless ? null : sessionFile },
      log,
    });
  } catch (e) {
    console.error(`could not start Sakugra Atelier: ${(e as Error).message}`);
    process.exit(1);
  }
  if (asJson) console.log(JSON.stringify(res, null, 2));
  else for (const c of res.checks) console.log(`  ${c.ok ? 'PASS' : 'FAIL'} ${c.name}  (${c.detail})`);
  if (!asJson && headless) console.log(`${res.ok ? 'PASS' : 'FAIL'} desktop headless check on 127.0.0.1:${res.port}${res.reused ? ' (running instance)' : ''}`);
  process.exit(res.ok ? 0 : 1);
}

export async function runDesktopInstall({ flags, values }: CliCtx): Promise<never> {
  const { desktopInstallPlan, installDesktopApp, uninstallDesktopApp } = await import('./desktop/desktopInstaller.ts');
  const { runProc } = await import('./server/proc.ts');
  const uninstall = flags.has('--uninstall');
  const opts = { prefix: values['--prefix'] ? resolve(values['--prefix']) : undefined };
  const shortcuts = async (script: string | null, remove: boolean): Promise<void> => {
    if (!script || process.platform !== 'win32' || !existsSync(script)) return;
    const r = await runProc('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...(remove ? ['-Remove'] : [])], { timeoutMs: 60000 });
    if (r.code !== 0) console.error(`shortcut script failed: ${(r.error ?? r.stderr).trim().slice(0, 300)}`);
  };
  let res;
  if (uninstall) {
    await shortcuts(desktopInstallPlan(opts).shortcutScript, true);
    res = uninstallDesktopApp(opts);
  } else {
    res = installDesktopApp(opts);
    await shortcuts(res.shortcutScript, false);
  }
  if (flags.has('--json')) console.log(JSON.stringify({ ok: true, uninstall, ...res }, null, 2));
  else {
    console.log(`${uninstall ? 'removed' : 'installed'} Sakugra Atelier (${res.platform}) ${uninstall ? 'from' : 'into'} ${res.prefix}`);
    for (const f of res.files) console.log(`  ${f}`);
    if (!uninstall) console.log(`launch: ${res.launcher}`);
  }
  process.exit(0);
}
