/**
 * Workspace bootstrap helper (`runInitWorkspace`): initializes an empty directory as a Sakugra
 * production workspace with `exports/`, `ready/`, UTF-8/LF `.mcp.json`, and concise `AGENTS.md`.
 */
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { STUDIO_CLI } from './server/proc.ts';

export interface InitWorkspaceOptions {
  /** Path to Sakugra's `packages/studio-app/src/cli.ts`. Defaults to local `STUDIO_CLI`. */
  readonly cliPath?: string;
  /** Executable used in `.mcp.json` (`command`). Defaults to `'node'`. */
  readonly nodeCommand?: string;
}

export interface InitWorkspaceResult {
  readonly targetDir: string;
  readonly exportsDir: string;
  readonly readyDir: string;
  readonly mcpConfigPath: string;
  readonly agentsMdPath: string;
  readonly files: readonly string[];
}

function buildAgentsMd(exportsDir: string, readyDir: string): string {
  const lines = [
    '# Sakugra Workspace Rules',
    '',
    '## Directories',
    `- Raw MCP exports and receipts: \`${exportsDir}\``,
    `- Approved social outputs: \`${readyDir}\``,
    '',
    '## Zero-AI Receipt Law',
    '- Every shipped pixel and audio sample must be deterministic (`ai_generated_pixels: 0`, `ai_generated_samples: 0`).',
    '- Never generate, inpaint, upscale, or synthesize media with diffusion or generative models.',
    '- Verify every export with a SHA-256 `provenance.json` receipt before moving files into `ready/`.',
    '- Render social receipt cards with `receiptMode: "social-safe"` (`100% PURE CODE`, `0 GENERATIVE`, `WEIGHTS`).',
    '',
    '## Host Execution',
    '- Prefix heavy CPU/GPU runs (`vitest`, `pytest`, `node`, `ffmpeg`, `blender`, `godot`) with `agy-run --` so `agent-heavy.slice` protects desktop frame pacing.',
    '',
  ];
  return lines.join('\n');
}

/**
 * Initialize a clean Sakugra workspace in `targetDir`.
 * Refuses non-empty directories and existing non-directory paths.
 */
export function runInitWorkspace(targetDir: string, opts: InitWorkspaceOptions = {}): InitWorkspaceResult {
  if (!targetDir || !targetDir.trim()) {
    throw new Error('runInitWorkspace: targetDir must be a non-empty path');
  }
  const dir = resolve(targetDir);
  if (existsSync(dir)) {
    const st = statSync(dir);
    if (!st.isDirectory()) {
      throw new Error(`runInitWorkspace: target exists and is not a directory: ${dir}`);
    }
    if (readdirSync(dir).length > 0) {
      throw new Error(`runInitWorkspace: refusing non-empty directory: ${dir}`);
    }
  } else {
    mkdirSync(dir, { recursive: true });
  }

  const exportsDir = join(dir, 'exports');
  const readyDir = join(dir, 'ready');
  mkdirSync(exportsDir, { recursive: true });
  mkdirSync(readyDir, { recursive: true });

  const cliPath = opts.cliPath ? resolve(opts.cliPath) : STUDIO_CLI;
  const mcpConfig = {
    mcpServers: {
      'sakugra-atelier': {
        command: opts.nodeCommand ?? 'node',
        args: [cliPath, 'mcp-plugin', '--export-root', exportsDir],
      },
    },
  };
  const mcpConfigPath = join(dir, '.mcp.json');
  const mcpText = `${JSON.stringify(mcpConfig, null, 2).replace(/\r\n/g, '\n')}\n`;
  writeFileSync(mcpConfigPath, mcpText, 'utf8');

  const agentsMdPath = join(dir, 'AGENTS.md');
  const agentsText = buildAgentsMd(exportsDir, readyDir).replace(/\r\n/g, '\n');
  writeFileSync(agentsMdPath, agentsText, 'utf8');

  return {
    targetDir: dir,
    exportsDir,
    readyDir,
    mcpConfigPath,
    agentsMdPath,
    files: [mcpConfigPath, agentsMdPath],
  };
}
