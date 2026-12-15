/**
 * Multi-Variant Deterministic Score Generator (`compose/variants.ts`).
 *
 * Generates `1..5` distinct deterministic `Score` variants from a single `ComposeScoreOptions`
 * request using identity-keyed salt derivation (`deriveMusicSeed`) with guaranteed distinct
 * melodic hook interval fingerprints and canonical SHA-256 digests.
 */
import { deriveMusicSeed, type Score } from '@sakugra/contracts';
import type { SyncSolveResult } from '../syncSolve.ts';
import { hookIntervalFingerprint } from './hook.ts';
import { composeScore, type ComposeScoreOptions } from './index.ts';

export const MIN_SCORE_VARIANTS = 1 as const;
export const MAX_SCORE_VARIANTS = 5 as const;

const VARIANT_LABELS = ['Take A', 'Take B', 'Take C', 'Take D', 'Take E'] as const;

export interface ScoreVariant {
  readonly variantIndex: number;
  readonly label: string;
  readonly salt: string;
  readonly score: Score;
  readonly scoreSha256: string;
  readonly sync: SyncSolveResult;
  readonly hookFingerprint: string;
}

export interface ComposeVariantsResult {
  readonly variants: readonly ScoreVariant[];
  readonly distinctFingerprints: number;
}

function toHex8(n: number): string {
  return (n >>> 0).toString(16).padStart(8, '0');
}

/** Extract the transposition-invariant melodic interval+rhythm fingerprint of a Score's primary hook. */
export function extractScoreHookFingerprint(score: Score): string {
  const hookPat =
    score.song.patterns.find((p) => p.id === 'p_hook_theme') ??
    score.song.patterns.find((p) => p.id === 'p_v2_lead_theme' && p.notes && p.notes.length >= 2) ??
    score.song.patterns.find((p) => p.id === 'p_v2_lead_drop' && p.notes && p.notes.length >= 2) ??
    score.song.patterns.find(
      (p) =>
        (p.id.startsWith('p_hook_') || p.id.startsWith('p_v2_lead_') || p.id.startsWith('p_v2_sup_')) &&
        p.notes &&
        p.notes.length >= 2,
    );
  if (hookPat?.notes) {
    return hookIntervalFingerprint(hookPat.notes);
  }
  const combined = score.song.patterns
    .filter((p) => (p.id.startsWith('p_v2_lead_') || p.id.startsWith('p_v2_sup_')) && p.notes)
    .flatMap((p) => p.notes ?? []);
  return combined.length >= 2 ? hookIntervalFingerprint(combined) : '';
}

/**
 * Compose `count` (`1..5`, default `3`) distinct deterministic `Score` variants.
 * Each variant derives its own deterministic salt via `deriveMusicSeed` and guarantees
 * a strictly unique hook interval fingerprint and canonical `scoreSha256`.
 */
export function composeScoreVariants(
  opts: ComposeScoreOptions,
  count = 3,
): ComposeVariantsResult {
  if (!Number.isInteger(count) || count < MIN_SCORE_VARIANTS || count > MAX_SCORE_VARIANTS) {
    throw new Error(
      `composeScoreVariants: count must be an integer in ${MIN_SCORE_VARIANTS}..${MAX_SCORE_VARIANTS}, got ${count}`,
    );
  }

  const variants: ScoreVariant[] = [];
  const usedFingerprints = new Set<string>();
  const usedHashes = new Set<string>();

  for (let v = 0; v < count; v++) {
    let chosen: ScoreVariant | null = null;

    for (let attempt = 0; attempt < 24; attempt++) {
      const saltTag = toHex8(
        deriveMusicSeed({
          salt: opts.salt,
          seed: opts.seed,
          trackId: 'variants',
          bar: v,
          step: attempt,
          purpose: 'variant_salt',
        }),
      );
      const variantSalt = `${opts.salt}:v${v}:${saltTag}`;
      const variantSeed =
        attempt === 0
          ? opts.seed
          : (deriveMusicSeed({
              salt: variantSalt,
              seed: opts.seed,
              trackId: 'variants',
              bar: v,
              step: attempt,
              purpose: 'variant_seed',
            }) &
              0x7fffffff);

      const composed = composeScore({
        ...opts,
        seed: variantSeed,
        salt: variantSalt,
      });
      const fp = extractScoreHookFingerprint(composed.score);

      const uniqueFp = fp.length > 0 && !usedFingerprints.has(fp);
      const uniqueHash = !usedHashes.has(composed.scoreSha256);

      if (uniqueFp && uniqueHash) {
        chosen = {
          variantIndex: v,
          label: VARIANT_LABELS[v] ?? `Take ${v + 1}`,
          salt: variantSalt,
          score: composed.score,
          scoreSha256: composed.scoreSha256,
          sync: composed.sync,
          hookFingerprint: fp,
        };
        usedFingerprints.add(fp);
        usedHashes.add(composed.scoreSha256);
        break;
      }
    }

    if (chosen === null) {
      throw new Error(`composeScoreVariants: failed to derive distinct variant ${v} after 24 attempts`);
    }
    variants.push(chosen);
  }

  return {
    variants,
    distinctFingerprints: usedFingerprints.size,
  };
}
