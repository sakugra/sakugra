/**
 * Installs the Sakugra Live-Link Blender add-on into `<configHome>/blender/<ver>/scripts/addons/`.
 * Default configHome: `$XDG_CONFIG_HOME` or `~/.config` (Linux), `~/Library/Application Support`
 * (macOS), `%APPDATA%/Blender Foundation` (Windows; its case-insensitive FS resolves `blender`).
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sha256Hex } from '@sakugra/contracts';
import { REPO_ROOT } from './proc.ts';

export const BLENDER_ADDON_SOURCE = join(REPO_ROOT, 'tools', 'blender-sakugra-bridge', 'sakugra_blender_bridge.py');
export const BLENDER_ADDON_COMPANION = join(REPO_ROOT, 'tools', 'blender-sakugra-bridge', 'sakugra_live.py');
const ADDON_MODULE = 'sakugra_blender_bridge';

export interface InstallBlenderAddonResult {
  ok: true;
  addonPath: string;
  bytes: number;
  sha256: string;
  enabled: boolean;
}

function defaultConfigHome(): string {
  if (process.platform === 'win32') return join(process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'), 'Blender Foundation');
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
}

export function installBlenderAddon(
  opts: { configHome?: string; blenderVersion?: string; enablePref?: boolean } = {},
): InstallBlenderAddonResult {
  const ver = opts.blenderVersion ?? '5.3';
  if (!/^\d{1,2}\.\d{1,2}$/.test(ver)) throw new Error(`blenderVersion must look like 5.3, got ${JSON.stringify(ver)}`);
  const verDir = join(opts.configHome ?? defaultConfigHome(), 'blender', ver);
  const addonsDir = join(verDir, 'scripts', 'addons');
  const addonPath = join(addonsDir, `${ADDON_MODULE}.py`);
  mkdirSync(addonsDir, { recursive: true });
  copyFileSync(BLENDER_ADDON_SOURCE, addonPath);
  if (existsSync(BLENDER_ADDON_COMPANION)) {
    copyFileSync(BLENDER_ADDON_COMPANION, join(addonsDir, 'sakugra_live.py'));
  }
  const bytes = readFileSync(addonPath);

  let enabled = false;
  if (opts.enablePref) {
    // Blender 5.x ignores BLENDER_USER_CONFIG when saving prefs; BLENDER_USER_RESOURCES pins config/ + scripts/ to verDir.
    // On Linux, prepend /usr/bin:/bin and set PYTHONHOME=/usr when system /usr/bin/blender is used so uv/venv Python 3.14 never shadows Blender's embedded Python.
    const cleanEnv: NodeJS.ProcessEnv = { ...process.env, BLENDER_USER_RESOURCES: verDir };
    delete cleanEnv.PYTHONPATH;
    delete cleanEnv.VIRTUAL_ENV;
    if (process.platform === 'linux' && existsSync('/usr/bin/blender')) {
      cleanEnv.PYTHONHOME = '/usr';
      cleanEnv.PATH = `/usr/bin:/bin${cleanEnv.PATH ? `:${cleanEnv.PATH}` : ''}`;
    } else {
      delete cleanEnv.PYTHONHOME;
    }
    const pyExpr = [
      'import addon_utils, bpy',
      `m = ${JSON.stringify(ADDON_MODULE)}`,
      'assert all(addon_utils.check(m)) or addon_utils.enable(m, default_set=True)',
      'bpy.ops.wm.save_userpref()',
    ].join('; ');
    const r = spawnSync(
      'blender',
      ['-b', '--python-exit-code', '1', '--python-expr', pyExpr],
      { env: cleanEnv, encoding: 'utf8', timeout: 60_000 },
    );
    if (r.status !== 0) throw new Error(`blender failed to enable ${ADDON_MODULE}: ${r.error?.message ?? r.stderr?.slice(-400) ?? ''}`);
    enabled = existsSync(join(verDir, 'config', 'userpref.blend'));
  }
  return { ok: true, addonPath, bytes: bytes.byteLength, sha256: sha256Hex(new Uint8Array(bytes)), enabled };
}
