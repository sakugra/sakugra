#!/usr/bin/env node
/**
 * Zero-Clone Standalone Entrypoint for `npx -y github:sakugra/sakugra` / `@sakugra/mcp`.
 *
 * Automatically binds `SAKUGRA_APP_CLIENT_JS` to the sibling `liveClient.iife.js` bundle
 * so the real `@modelcontextprotocol/ext-apps` per-thread live preview works with zero
 * `node_modules` installed.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSakugraPluginStdioServer } from './mcpPluginServer.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
if (!process.env.SAKUGRA_REPO_ROOT) {
  process.env.SAKUGRA_REPO_ROOT = resolve(HERE, '..');
}
if (!process.env.SAKUGRA_APP_CLIENT_JS) {
  const bundledClient = resolve(HERE, 'liveClient.iife.js');
  if (existsSync(bundledClient)) process.env.SAKUGRA_APP_CLIENT_JS = bundledClient;
}

const args = process.argv.slice(2);
if (args.includes('--version') || args.includes('-v')) {
  process.stdout.write('sakugra-atelier-mcp 3.0.0\n');
  process.exit(0);
}
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(
    [
      'Sakugra Atelier MCP Server (v3.0.0, GNU GPLv3, 0 AI pixels)',
      'Usage: npx -y github:sakugra/sakugra [--export-root <dir>]',
      'Runs the stdio JSON-RPC MCP server with per-thread real-time preview (ui://sakugra/atelier.html).',
    ].join('\n') + '\n',
  );
  process.exit(0);
}

const exportIdx = args.indexOf('--export-root');
const exportRoot = exportIdx >= 0 && args[exportIdx + 1] ? resolve(args[exportIdx + 1]) : undefined;
startSakugraPluginStdioServer(exportRoot ? { exportRoot } : {});
