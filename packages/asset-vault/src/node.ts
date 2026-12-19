/**
 * Node-only side of the vault: deterministic vault file generation, `vault/index.json` integrity
 * verification, and (re-exported from `pool.ts`) the worker_threads frame-slice render pool from P1.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { encodeStereoWav16AtRate } from '@sakugra/sfx-foley/browser';
import { SRAVE_VAULT_PATCHES } from '../../sfx-foley/src/music/engine/inst/sravePatches.ts';
import { VELVET_CLOUD_VAULT_PATCHES } from '../../sfx-foley/src/music/engine/inst/velvetCloudSuite.ts';
import { WAVETABLE_RECIPES } from '../../sfx-foley/src/music/engine/inst/wavetableRecipes.ts';
import { renderStoneChamberIr, renderSubDrop } from './audio.ts';
import { renderChuckJawRatchet, renderClutchRatchetClick, renderDcMotorWhine } from './mechanicalAudio.ts';
import { renderEscapementTripleTick, renderFreehubPawlSnap, renderMainspringWindRatchet } from './mechanismBeatAudio.ts';
import { GODOT_SHADER_FILES } from './p3/index.ts';
import { VAULT_CATALOG, type VaultAsset } from './vault.ts';

export * from './pool.ts';
export * from './packs.ts';

export const VAULT_INDEX_PATH = 'vault/index.json';
/** Rule Set II: keep the repo nimble (32 KB, under the repo-wide 35 KB file cap in AGENTS.md). */
export const MAX_VAULT_FILE_BYTES = 32 * 1024;

const sha256 = (b: Uint8Array | string): string => createHash('sha256').update(b).digest('hex');
const json = (v: unknown): Uint8Array => new TextEncoder().encode(`${JSON.stringify(v, null, 2)}\n`);

/** 1-channel 16-bit PCM WAV: the stereo encoder's frames with the right channel dropped. */
function encodeMonoWav16(x: Float32Array, sampleRate: number): Uint8Array {
  const st = new DataView(encodeStereoWav16AtRate(x, x, sampleRate).buffer);
  const out = new Uint8Array(44 + x.length * 2);
  const v = new DataView(out.buffer);
  for (let i = 0; i < 44; i++) out[i] = st.getUint8(i);
  v.setUint32(4, 36 + x.length * 2, true);
  v.setUint16(22, 1, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) v.setInt16(44 + i * 2, st.getInt16(44 + i * 4, true), true);
  return out;
}

/** Code payload embedded in a recipe JSON: wavetable `recipe` or vaulted patch/kit `instrument` + `patch`. */
function assetPayload(a: VaultAsset): Record<string, unknown> {
  const name = a.id.slice(a.id.lastIndexOf('.') + 1);
  if (a.category === 'wavetables' && Object.hasOwn(WAVETABLE_RECIPES, name)) return { recipe: WAVETABLE_RECIPES[name] };
  if (a.category === 'patches' && Object.hasOwn(SRAVE_VAULT_PATCHES, name)) return { ...SRAVE_VAULT_PATCHES[name as keyof typeof SRAVE_VAULT_PATCHES] };
  if ((a.category === 'patches' || a.category === 'kits') && Object.hasOwn(VELVET_CLOUD_VAULT_PATCHES, name)) {
    return { ...VELVET_CLOUD_VAULT_PATCHES[name as keyof typeof VELVET_CLOUD_VAULT_PATCHES] };
  }
  return {};
}

/** Bytes of one asset file, regenerated from code (recipes pin their module source by SHA-256). */
function assetBytes(a: VaultAsset, repoRoot: string): Uint8Array {
  if (a.path.endsWith('.gdshader')) return new TextEncoder().encode(GODOT_SHADER_FILES[a.path.split('/').pop()!]);
  if (a.id === 'audio.impacts.sub_drop_85_30') return encodeMonoWav16(renderSubDrop(), 48000);
  if (a.id === 'audio.ir.small_stone_chamber') {
    const ir = renderStoneChamberIr();
    return encodeStereoWav16AtRate(ir.l, ir.r, 48000);
  }
  if (a.id === 'audio.foley.dc_motor_whine') return encodeMonoWav16(renderDcMotorWhine(), 48000);
  if (a.id === 'audio.foley.clutch_ratchet_click') return encodeMonoWav16(renderClutchRatchetClick(), 48000);
  if (a.id === 'audio.foley.chuck_jaw_ratchet') return encodeMonoWav16(renderChuckJawRatchet(), 48000);
  if (a.id === 'audio.foley.freehub_pawl_snap') return encodeMonoWav16(renderFreehubPawlSnap(), 48000);
  if (a.id === 'audio.foley.escapement_triple_tick') return encodeMonoWav16(renderEscapementTripleTick(), 48000);
  if (a.id === 'audio.foley.mainspring_wind_ratchet') return encodeMonoWav16(renderMainspringWindRatchet(), 48000);
  // Real recordings are ingested as-is: their bytes are the file under vault/, pinned by the index SHA-256.
  if (a.origin === 'human_recording' || a.origin === 'cc0_recording') return new Uint8Array(readFileSync(join(repoRoot, a.path)));
  if (a.path.endsWith('.json') && a.module_source) return json({ ...a, ...assetPayload(a), module_sha256:sha256(readFileSync(join(repoRoot, a.module_source))) });
  throw new Error(`asset-vault: no generator for ${a.id}`);
}

/** Every vault file (assets + index.json) as repo-relative path -> bytes. Deterministic. */
export function buildVaultFiles(repoRoot: string): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const assets = VAULT_CATALOG.map((a) => {
    const bytes = assetBytes(a, repoRoot);
    files.set(a.path, bytes);
    return { ...a, sha256: sha256(bytes), bytes: bytes.length };
  });
  files.set(VAULT_INDEX_PATH, json({ schema: 'sakugra.vault.index/1', generated_by: '@sakugra/asset-vault/node buildVaultFiles', count: assets.length, assets }));
  return files;
}

export function writeVault(repoRoot: string): string[] {
  const files = buildVaultFiles(repoRoot);
  for (const [rel, bytes] of files) {
    mkdirSync(dirname(join(repoRoot, rel)), { recursive: true });
    writeFileSync(join(repoRoot, rel), bytes);
  }
  return [...files.keys()];
}

export interface VaultIntegrityReport {
  ok: boolean;
  checked: number;
  errors: string[];
}

interface IndexedAsset extends VaultAsset {
  sha256: string;
  bytes: number;
}

/**
 * Every `vault/index.json` entry must exist on disk with a matching SHA-256 and size, stay under
 * 32 KB, carry an SPDX license and a zero-AI attestation with 0 AI pixels / 0 AI samples, and (for
 * recipes) pin a module source whose current SHA-256 still matches. Index ids must equal the catalog.
 */
export function verifyVaultIntegrity(repoRoot: string): VaultIntegrityReport {
  const errors: string[] = [];
  const indexFile = join(repoRoot, VAULT_INDEX_PATH);
  if (!existsSync(indexFile)) return { ok: false, checked: 0, errors: [`missing ${VAULT_INDEX_PATH}`] };
  const index = JSON.parse(readFileSync(indexFile, 'utf8')) as { assets: IndexedAsset[] };
  const ids = new Set(index.assets.map((a) => a.id));
  for (const a of VAULT_CATALOG) if (!ids.has(a.id)) errors.push(`${a.id}: in VAULT_CATALOG but not in index.json`);
  for (const a of index.assets) {
    if (!VAULT_CATALOG.some((c) => c.id === a.id)) errors.push(`${a.id}: in index.json but not in VAULT_CATALOG`);
    if (!a.path.startsWith('vault/') || a.path.includes('..')) {
      errors.push(`${a.id}: path ${a.path} escapes vault/`);
      continue;
    }
    const z = a.zero_ai_attestation;
    if (!z || z.ai_generated_pixels !== 0 || z.ai_generated_samples !== 0) errors.push(`${a.id}: zero_ai_attestation must have ai_generated_pixels: 0 and ai_generated_samples: 0`);
    if (!a.license) errors.push(`${a.id}: missing SPDX license`);
    const file = join(repoRoot, a.path);
    if (!existsSync(file)) {
      errors.push(`${a.id}: missing file ${a.path}`);
      continue;
    }
    const bytes = readFileSync(file);
    if (sha256(bytes) !== a.sha256) errors.push(`${a.id}: SHA-256 mismatch for ${a.path}`);
    if (bytes.length !== a.bytes) errors.push(`${a.id}: size ${bytes.length} != indexed ${a.bytes}`);
    if (bytes.length > MAX_VAULT_FILE_BYTES) errors.push(`${a.id}: ${bytes.length} B exceeds ${MAX_VAULT_FILE_BYTES} B`);
    if (a.path.endsWith('.json') && a.module_source) {
      const pinned = (JSON.parse(bytes.toString('utf8')) as { module_sha256?: string }).module_sha256;
      const src = join(repoRoot, a.module_source);
      if (!existsSync(src) || sha256(readFileSync(src)) !== pinned) errors.push(`${a.id}: module ${a.module_source} changed since promotion; re-run the vault writer after QA`);
    }
  }
  return { ok: errors.length === 0, checked: index.assets.length, errors };
}
