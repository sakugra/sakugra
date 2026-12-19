/**
 * Two-Tier Asset Vault: Optional External CC0 Asset Packs (`packs.ts`).
 *
 * Keeps core `vault/` recipes small and git-fast (`<= 32 KB`) while letting artists and LLM agents
 * install optional verified CC0-1.0 binary packs (`vault/packs/` or `~/.local/share/sakugra/packs/`)
 * containing rigged `.glb` meshes, multi-second foley stems, and `.sf2`/`.sfz` SoundFonts that
 * verify by SHA-256 and count cleanly toward 80/20 pull sheets.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildAssetPullSheet, type AssetPullSheet, type AssetPullSpec } from './vault.ts';

export interface ExternalPackAssetEntry {
  readonly id: string;
  readonly domain: 'visual' | 'audio';
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly license: 'CC0-1.0' | 'MIT' | 'GPL-3.0-or-later';
  readonly provides: readonly string[];
  readonly summary?: string;
}

export interface ExternalAssetPackManifest {
  readonly schema: 'sakugra.pack/1.0';
  readonly packId: string;
  readonly version: string;
  readonly license: 'CC0-1.0' | 'MIT' | 'GPL-3.0-or-later';
  readonly ai_generated_pixels: 0;
  readonly ai_generated_samples: 0;
  readonly assets: readonly ExternalPackAssetEntry[];
}

export interface DiscoveredPack {
  readonly dir: string;
  readonly manifestPath: string;
  readonly manifest: ExternalAssetPackManifest;
  readonly verified: boolean;
  readonly errors: readonly string[];
}

export function defaultExternalPackRoots(repoRoot: string = process.cwd()): string[] {
  return [
    resolve(repoRoot, 'vault', 'packs'),
    join(homedir(), '.local', 'share', 'sakugra', 'packs'),
  ];
}

/** Verify every binary file listed in a CC0 pack manifest against its recorded SHA-256 and Zero-AI attestation. */
export function verifyExternalPackDir(packDir: string): DiscoveredPack | null {
  const manifestPath = join(packDir, 'pack.json');
  if (!existsSync(manifestPath)) return null;
  const errors: string[] = [];
  let manifest: ExternalAssetPackManifest;
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ExternalAssetPackManifest;
  } catch (err) {
    return null;
  }
  if (manifest.schema !== 'sakugra.pack/1.0') errors.push(`Invalid pack schema: ${String(manifest.schema)}`);
  if (manifest.ai_generated_pixels !== 0 || manifest.ai_generated_samples !== 0) {
    errors.push('Zero-AI law violation: external pack must attest ai_generated_pixels: 0 and ai_generated_samples: 0');
  }
  for (const a of manifest.assets ?? []) {
    const abs = resolve(packDir, a.path);
    if (!abs.startsWith(resolve(packDir))) {
      errors.push(`Asset ${a.id} escapes pack root`);
      continue;
    }
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      errors.push(`Asset ${a.id} missing at ${a.path}`);
      continue;
    }
    const bytes = readFileSync(abs);
    if (bytes.byteLength !== a.bytes) errors.push(`Asset ${a.id} byte length mismatch (${bytes.byteLength} != ${a.bytes})`);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (digest !== a.sha256) errors.push(`Asset ${a.id} SHA-256 mismatch`);
  }
  return { dir: packDir, manifestPath, manifest, verified: errors.length === 0, errors };
}

/** Scan standard external CC0 pack roots and return verified manifests. */
export function discoverExternalPacks(roots: readonly string[] = defaultExternalPackRoots()): DiscoveredPack[] {
  const found: DiscoveredPack[] = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pack = verifyExternalPackDir(join(root, entry.name));
      if (pack) found.push(pack);
    }
  }
  return found;
}

/** Run an 80/20 pull sheet across core `vault/` + verified external CC0 binary packs. */
export function buildLayeredPullSheet(
  specs: readonly AssetPullSpec[],
  packRoots: readonly string[] = defaultExternalPackRoots(),
): AssetPullSheet & { readonly externalPackHits: readonly { readonly need: string; readonly packId: string; readonly assetId: string }[] } {
  const packs = discoverExternalPacks(packRoots).filter((p) => p.verified);
  const packIndex = new Map<string, { packId: string; assetId: string }>();
  for (const p of packs) {
    for (const a of p.manifest.assets) {
      for (const cap of a.provides) {
        if (!packIndex.has(cap)) packIndex.set(cap, { packId: p.manifest.packId, assetId: a.id });
      }
    }
  }

  const base = buildAssetPullSheet(specs);
  if (base.vault_gaps.length === 0 || packIndex.size === 0) return { ...base, externalPackHits: [] };

  const externalPackHits: { need: string; packId: string; assetId: string }[] = [];
  const remainingGaps: string[] = [];
  for (const gap of base.vault_gaps) {
    const hit = packIndex.get(gap);
    if (hit) externalPackHits.push({ need: gap, ...hit });
    else remainingGaps.push(gap);
  }
  const stagedCount = base.vault_hits.length + externalPackHits.length;
  const total = Math.max(1, specs.length);
  const stagingPct = Math.round((stagedCount / total) * 10000) / 100;
  const ok = stagingPct >= 80 && remainingGaps.length === 0 && base.rejected.length === 0;
  return {
    ...base,
    ok,
    stagingPct,
    vault_gaps: remainingGaps,
    externalPackHits,
  };
}
