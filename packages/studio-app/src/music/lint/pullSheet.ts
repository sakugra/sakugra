/**
 * Rule Set II 80/20 Asset Pull Sheet verification for Sakugra Music scores.
 *
 * Ensures >= 80% of music/audio asset references come from the Premade Asset Vault
 * (`vaultPct >= 80`, `ok: true`) and flags unknown or bespoke-heavy sheets (`> 20%` bespoke).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Score } from '@sakugra/contracts';
import type { LintIssue } from './s0.ts';

export const MIN_VAULT_PCT = 80;

const KNOWN_MUSIC_VAULT_PREFIXES = [
  'music.patches.',
  'music.props.',
  'music.wavetables.',
  'music.kits.',
  'music.stems.',
  'audio.foley.',
  'audio.impacts.',
  'audio.ir.',
  'audio.spaces.',
  'audio.sweeps.',
  'audio.ambience.',
  'visual.props.',
] as const;

export interface PullSheetOptions {
  /** Explicit set/list of valid vault asset IDs; when provided, membership is checked strictly. */
  readonly vaultIds?: ReadonlySet<string> | readonly string[];
  /** Optional path to `vault/index.json` when loading manifest IDs from disk. */
  readonly vaultIndexPath?: string;
}

export interface MusicPullSheetReport {
  readonly ok: boolean;
  readonly vaultPct: number;
  readonly vaultRefs: readonly string[];
  readonly bespokeRefs: readonly string[];
  readonly unknownRefs: readonly string[];
  readonly issues: readonly LintIssue[];
}

function loadVaultIdsFromIndex(indexPath?: string): Set<string> | null {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const candidates = [
      indexPath,
      process.env.SAKUGRA_REPO_ROOT ? resolve(process.env.SAKUGRA_REPO_ROOT, 'vault/index.json') : undefined,
      resolve(here, '../vault/index.json'),
      resolve(here, '../../vault/index.json'),
      resolve(here, '../../../../../vault/index.json'),
      resolve(process.cwd(), 'vault/index.json'),
    ];
    let raw: string | null = null;
    for (const c of candidates) {
      if (!c) continue;
      try {
        raw = readFileSync(c, 'utf8');
        break;
      } catch {
        // try next candidate
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { assets?: { id?: unknown }[] };
    if (!Array.isArray(parsed.assets)) return null;
    const ids = new Set<string>();
    for (let i = 0; i < parsed.assets.length; i++) {
      const id = parsed.assets[i]?.id;
      if (typeof id === 'string' && id.length > 0) ids.add(id);
    }
    return ids;
  } catch {
    return null;
  }
}

/** Return true if `id` matches one of the sanctioned Sakugra music/audio vault namespaces. */
export function hasVaultAssetPrefix(id: string): boolean {
  for (let i = 0; i < KNOWN_MUSIC_VAULT_PREFIXES.length; i++) {
    if (id.startsWith(KNOWN_MUSIC_VAULT_PREFIXES[i])) {
      return id.length > KNOWN_MUSIC_VAULT_PREFIXES[i].length;
    }
  }
  return false;
}

function isBespokeDeclared(id: string): boolean {
  return id.startsWith('bespoke.') || id.startsWith('bespoke:');
}

/** Collect deduplicated asset IDs referenced across tracks, hero briefs, and impact cue layers. */
export function collectScoreAssetRefs(score: Score): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (id: string): void => {
    const trimmed = id.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  for (let i = 0; i < score.brief.heroes.length; i++) {
    add(score.brief.heroes[i]);
  }
  for (let i = 0; i < score.song.tracks.length; i++) {
    add(score.song.tracks[i].instrument);
  }
  for (let i = 0; i < score.song.cues.length; i++) {
    const cue = score.song.cues[i];
    if (cue.kind === 'impact') {
      for (let l = 0; l < cue.layers.length; l++) {
        add(cue.layers[l]);
      }
    }
  }

  return out;
}

/** Evaluate the 80/20 asset pull-sheet law for `score`. */
export function lintPullSheet(score: Score, opts: PullSheetOptions = {}): MusicPullSheetReport {
  const refs = collectScoreAssetRefs(score);
  const explicitSet = opts.vaultIds
    ? opts.vaultIds instanceof Set
      ? opts.vaultIds
      : new Set(opts.vaultIds)
    : null;
  const diskSet = explicitSet ? null : loadVaultIdsFromIndex(opts.vaultIndexPath);

  const vaultRefs: string[] = [];
  const bespokeRefs: string[] = [];
  const unknownRefs: string[] = [];

  for (let i = 0; i < refs.length; i++) {
    const ref = refs[i];
    if (isBespokeDeclared(ref)) {
      bespokeRefs.push(ref);
      continue;
    }
    if (explicitSet) {
      if (explicitSet.has(ref)) vaultRefs.push(ref);
      else unknownRefs.push(ref);
      continue;
    }
    if ((diskSet && diskSet.has(ref)) || hasVaultAssetPrefix(ref)) {
      vaultRefs.push(ref);
    } else {
      unknownRefs.push(ref);
    }
  }

  const total = refs.length;
  const vaultPct = total > 0 ? Math.round((vaultRefs.length / total) * 10000) / 100 : 100;
  const issues: LintIssue[] = [];

  for (let i = 0; i < unknownRefs.length; i++) {
    issues.push({
      code: 'VAULT_UNKNOWN_ASSET',
      law: 'VAULT',
      severity: 'error',
      message: `Vault violation: asset "${unknownRefs[i]}" is neither a known vault asset nor declared bespoke.`,
      target: unknownRefs[i],
    });
  }

  if (vaultPct < MIN_VAULT_PCT) {
    issues.push({
      code: 'VAULT_BELOW_80_PCT',
      law: 'VAULT',
      severity: 'error',
      message: `Vault 80/20 violation: vault-sourced share is ${vaultPct}% (requires >= ${MIN_VAULT_PCT}%).`,
      target: 'pullSheet',
    });
  }

  const ok = unknownRefs.length === 0 && vaultPct >= MIN_VAULT_PCT;
  return { ok, vaultPct, vaultRefs, bespokeRefs, unknownRefs, issues };
}
