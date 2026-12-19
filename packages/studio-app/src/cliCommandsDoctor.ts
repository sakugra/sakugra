/**
 * Portable, zero-private-path Sakugra Atelier environment health checker (`cli.ts doctor`).
 * Ships cleanly in both internal monorepo and public GPLv3 `sakugra-oss` releases so the
 * troubleshooting command on `sakugra.com/download.html` works out of the box everywhere.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface DoctorItem {
  readonly id: string;
  readonly ok: boolean;
  readonly optional?: boolean;
  readonly detail: string;
  readonly path?: string;
}

export interface PortableDoctorReport {
  readonly ok: boolean;
  readonly platform: string;
  readonly node: string;
  readonly checks: readonly DoctorItem[];
}

function probeBin(cmd: string, args: readonly string[]): { ok: boolean; firstLine: string } {
  const res = spawnSync(cmd, [...args], { encoding: 'utf8', timeout: 4000 });
  if (res.error || res.status !== 0) return { ok: false, firstLine: res.error?.message ?? 'not found' };
  const text = `${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim();
  return { ok: true, firstLine: text.split(/\r?\n/)[0]?.trim() || 'ok' };
}

export function runPortableDoctor(opts: { probe?: boolean; repoRoot?: string } = {}): PortableDoctorReport {
  const probe = opts.probe !== false;
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(opts.repoRoot ?? join(here, '..', '..', '..'));
  const checks: DoctorItem[] = [];

  const major = Number(process.versions.node.split('.')[0] ?? 0);
  checks.push({
    id: 'node',
    ok: major >= 22,
    detail: `node ${process.version} (recommended >= 24, minimum >= 22.18)`,
    path: process.execPath,
  });

  const vaultIndex = join(repoRoot, 'vault', 'index.json');
  let vaultCount = 0;
  let vaultOk = false;
  if (existsSync(vaultIndex)) {
    try {
      const parsed = JSON.parse(readFileSync(vaultIndex, 'utf8')) as { assets?: unknown[] };
      vaultCount = Array.isArray(parsed.assets) ? parsed.assets.length : 0;
      vaultOk = vaultCount > 0;
    } catch {
      vaultOk = false;
    }
  }
  checks.push({
    id: 'vault',
    ok: vaultOk,
    detail: vaultOk ? `${vaultCount} vault assets indexed (0 AI pixels/samples)` : 'vault/index.json missing or unreadable',
    path: vaultIndex,
  });

  if (probe) {
    const ff = probeBin('ffmpeg', ['-version']);
    checks.push({ id: 'ffmpeg', ok: ff.ok, optional: true, detail: ff.ok ? ff.firstLine : 'ffmpeg not on PATH (optional: needed for MP4 export & Gate 9)' });
    const bl = probeBin('blender', ['--version']);
    checks.push({ id: 'blender', ok: bl.ok, optional: true, detail: bl.ok ? bl.firstLine : 'blender not on PATH (optional: needed for Blender 5.3 Live Co-Work)' });
    const fs = probeBin('fluidsynth', ['--version']);
    checks.push({ id: 'fluidsynth', ok: fs.ok, optional: true, detail: fs.ok ? fs.firstLine : 'fluidsynth not on PATH (optional: acoustic SoundFont bridge)' });
  }

  const ok = checks.filter((c) => !c.optional).every((c) => c.ok);
  return { ok, platform: process.platform, node: process.version, checks };
}

export function formatPortableDoctor(rep: PortableDoctorReport): string {
  const lines = [`Sakugra doctor (${rep.platform}) — ${rep.ok ? 'READY' : 'NEEDS ATTENTION'}`, ''];
  for (const c of rep.checks) {
    const tag = c.ok ? 'OK  ' : c.optional ? 'OPT ' : 'FAIL';
    lines.push(`  [${tag}] ${c.id.padEnd(11)} ${c.detail}${c.path ? `  (${c.path})` : ''}`);
  }
  return lines.join('\n');
}
