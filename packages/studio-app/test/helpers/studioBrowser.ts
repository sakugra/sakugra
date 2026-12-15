/**
 * Shared set-up for the browser tests: build the studio page once, serve it with the real
 * studio server on an OS-picked port, and open it in the installed Edge (Chromium) through
 * playwright-core. Headless, profile and temp files under `.tools/tmp`, nothing downloaded.
 * Every request the page or its workers make is recorded, and any request to a host that is
 * not loopback is aborted and listed in `blocked`.
 */
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BrowserContext, type Page } from 'playwright-core';
import { hasLocalBrowser, isolatedToolEnv, resolveBrowserLaunch } from '@sakugra/contracts/node-host';
import { REPO_ROOT, buildApp, type GateRunner } from '../../src/server/proc.ts';
import { startStudioServer, type StudioServer, type StudioServerOptions } from '../../src/server/server.ts';

export const edgeInstalled = (): boolean => hasLocalBrowser();

const PKG = fileURLToPath(new URL('../..', import.meta.url));
const TOOLS = join(REPO_ROOT, '.tools');

export interface Studio {
  server: StudioServer;
  context: BrowserContext;
  page: Page;
  /** Directory holding this run's export root. */
  sandbox: string;
  /** The built page this run serves. */
  appDir: string;
  /** URLs of requests to non-loopback hosts (all aborted). */
  blocked: string[];
  /** Every request URL the page and its workers made. */
  requests: string[];
  pageErrors: string[];
  consoleErrors: string[];
  close: () => Promise<void>;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function isLoopbackUrl(url: string): boolean {
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) return true;
  try {
    return LOOPBACK.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

export interface OpenOptions {
  name: string;
  runGate?: GateRunner;
  server?: Partial<StudioServerOptions>;
  /** Extra Chromium switches. */
  args?: string[];
  viewport?: { width: number; height: number };
}

export async function openStudio(opts: OpenOptions): Promise<Studio> {
  const appDir = join(PKG, 'out', `e2e-app-${opts.name}-${process.pid}`);
  const sandbox = join(PKG, 'out', `e2e-${opts.name}-${process.pid}`);
  await buildApp(appDir);
  const server = await startStudioServer({ port: 0, appRoot: appDir, exportRoot: join(sandbox, 'exports'), runGate: opts.runGate, ...(opts.server ?? {}) });
  const env = isolatedToolEnv(REPO_ROOT);
  const tmp = env.TMPDIR ?? join(TOOLS, 'tmp');
  const profile = join(tmp, `st-${opts.name}-${process.pid}`);
  mkdirSync(profile, { recursive: true });
  const browserChoice = resolveBrowserLaunch();
  if (!browserChoice) {
    await server.close();
    throw new Error('no local Chromium/Edge browser found (set CF_BROWSER_EXECUTABLE or CF_BROWSER_CHANNEL)');
  }
  const { chromium } = await import('playwright-core');
  let context: BrowserContext;
  try {
    context = await chromium.launchPersistentContext(profile, {
      ...(browserChoice.executablePath ? { executablePath: browserChoice.executablePath } : { channel: browserChoice.channel }),
      headless: true,
      env,
      viewport: opts.viewport ?? { width: 1440, height: 900 },
      permissions: ['camera'],
      args: ['--no-first-run', '--disable-sync', '--disable-extensions', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...browserChoice.extraArgs, ...(opts.args ?? [])],
    });
  } catch (e) {
    await server.close();
    throw e;
  }
  const blocked: string[] = [];
  const requests: string[] = [];
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  await context.route('**/*', (route) => {
    const url = route.request().url();
    requests.push(url);
    if (isLoopbackUrl(url)) return route.continue();
    blocked.push(url);
    return route.abort('blockedbyclient');
  });
  const page = context.pages()[0] ?? (await context.newPage());
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  return {
    server,
    context,
    page,
    sandbox,
    appDir,
    blocked,
    requests,
    pageErrors,
    consoleErrors,
    close: async () => {
      await context.close().catch(() => {});
      await server.close();
      for (const dir of [profile, appDir, sandbox]) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
