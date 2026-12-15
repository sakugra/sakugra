/**
 * Callable MCP Recipe v2 Builder & Validator (`music/recipeV2.ts`).
 *
 * Single-call deterministic music-video recipe (§5.3) that inlines the frozen integer `Score`
 * (`sakugra.score/1`) alongside expected canonical SHA-256 hashes (`score_sha256`,
 * `master_pcm_sha256`) and Zero-AI attestations (`ai_generated_pixels: 0`,
 * `ai_generated_samples: 0`), while preserving v1 visual recipes untouched.
 */
import { validateScore, type Score } from '@sakugra/contracts';

const HEX64_RE = /^[0-9a-f]{64}$/;

export interface SakugraMusicRecipeV2 {
  readonly recipeVersion: 2;
  readonly tool: 'sakugra_render_music_video';
  readonly args: {
    readonly score: Score;
    readonly visualCartridgeId: string;
    readonly aspect: string;
    readonly profile: 'master' | 'social';
  };
  readonly expect: {
    readonly score_sha256: string;
    readonly master_pcm_sha256: string;
  };
  readonly ai_generated_pixels: 0;
  readonly ai_generated_samples: 0;
}

export interface SakugraRecipeV1 {
  readonly recipeVersion?: 1;
  readonly tool: string;
  readonly args: Record<string, unknown>;
  readonly ai_generated_pixels: 0;
}

export type ParsedSakugraRecipe =
  | { readonly version: 1; readonly recipe: SakugraRecipeV1 }
  | { readonly version: 2; readonly recipe: SakugraMusicRecipeV2 };

export interface BuildMusicRecipeV2Input {
  readonly score: Score;
  readonly visualCartridgeId: string;
  readonly aspect?: string;
  readonly profile?: 'master' | 'social';
  readonly scoreSha256: string;
  readonly masterPcmSha256: string;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Build a §5.3 Callable MCP Recipe v2 object with an inlined frozen `Score` and pinned hashes.
 */
export function buildMusicRecipeV2Json(input: BuildMusicRecipeV2Input): SakugraMusicRecipeV2 {
  const scoreErrors = validateScore(input.score);
  if (scoreErrors.length > 0) {
    throw new Error(`buildMusicRecipeV2Json: invalid score: ${scoreErrors.join('; ')}`);
  }
  const visualCartridgeId = input.visualCartridgeId.trim();
  if (!visualCartridgeId) {
    throw new Error('buildMusicRecipeV2Json: visualCartridgeId must be a non-empty string');
  }
  const aspect = (input.aspect ?? '9:16').trim() || '9:16';
  const profile = input.profile ?? 'master';
  if (profile !== 'master' && profile !== 'social') {
    throw new Error(`buildMusicRecipeV2Json: profile must be "master" or "social", got "${String(profile)}"`);
  }
  if (!HEX64_RE.test(input.scoreSha256)) {
    throw new Error('buildMusicRecipeV2Json: scoreSha256 must be 64 lowercase hex characters');
  }
  if (!HEX64_RE.test(input.masterPcmSha256)) {
    throw new Error('buildMusicRecipeV2Json: masterPcmSha256 must be 64 lowercase hex characters');
  }

  return {
    recipeVersion: 2,
    tool: 'sakugra_render_music_video',
    args: {
      score: input.score,
      visualCartridgeId,
      aspect,
      profile,
    },
    expect: {
      score_sha256: input.scoreSha256,
      master_pcm_sha256: input.masterPcmSha256,
    },
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
  };
}

/**
 * Parse and validate either a Callable MCP Recipe v2 (music-video) or a legacy v1 visual recipe.
 * Preserves v1 recipes untouched while strictly validating v2 schema, hashes, and Zero-AI fields.
 */
export function parseMusicRecipeV2(raw: unknown): ParsedSakugraRecipe {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch (err) {
      throw new Error(`parseMusicRecipeV2: invalid JSON (${(err as Error).message})`);
    }
  }
  if (!isPlainObject(obj)) {
    throw new Error('parseMusicRecipeV2: recipe must be a JSON object');
  }

  // Legacy v1 visual recipe: preserve untouched
  if (obj.recipeVersion === undefined || obj.recipeVersion === 1) {
    if (typeof obj.tool !== 'string' || obj.tool.trim().length === 0) {
      throw new Error('parseMusicRecipeV2: v1 recipe requires a non-empty tool name');
    }
    if (!isPlainObject(obj.args)) {
      throw new Error('parseMusicRecipeV2: v1 recipe requires an args object');
    }
    if (obj.ai_generated_pixels !== 0) {
      throw new Error('parseMusicRecipeV2: v1 recipe must attest ai_generated_pixels === 0');
    }
    const v1: SakugraRecipeV1 = {
      ...(obj.recipeVersion === 1 ? { recipeVersion: 1 as const } : {}),
      tool: obj.tool,
      args: { ...obj.args },
      ai_generated_pixels: 0,
    };
    return { version: 1, recipe: v1 };
  }

  if (obj.recipeVersion !== 2) {
    throw new Error(`parseMusicRecipeV2: unsupported recipeVersion "${String(obj.recipeVersion)}"`);
  }
  if (obj.tool !== 'sakugra_render_music_video') {
    throw new Error(`parseMusicRecipeV2: v2 recipe tool must be "sakugra_render_music_video", got "${String(obj.tool)}"`);
  }
  if (obj.ai_generated_pixels !== 0) {
    throw new Error('parseMusicRecipeV2: v2 recipe must attest ai_generated_pixels === 0');
  }
  if (obj.ai_generated_samples !== 0) {
    throw new Error('parseMusicRecipeV2: v2 recipe must attest ai_generated_samples === 0');
  }
  if (!isPlainObject(obj.args)) {
    throw new Error('parseMusicRecipeV2: v2 recipe requires an args object');
  }
  if (!isPlainObject(obj.expect)) {
    throw new Error('parseMusicRecipeV2: v2 recipe requires an expect object');
  }

  const args = obj.args;
  const expectObj = obj.expect;
  const scoreErrors = validateScore(args.score as Score);
  if (scoreErrors.length > 0) {
    throw new Error(`parseMusicRecipeV2: invalid inline score: ${scoreErrors.join('; ')}`);
  }
  if (typeof args.visualCartridgeId !== 'string' || args.visualCartridgeId.trim().length === 0) {
    throw new Error('parseMusicRecipeV2: args.visualCartridgeId must be a non-empty string');
  }
  const aspect = typeof args.aspect === 'string' && args.aspect.trim().length > 0 ? args.aspect.trim() : '9:16';
  const profile = args.profile ?? 'master';
  if (profile !== 'master' && profile !== 'social') {
    throw new Error(`parseMusicRecipeV2: args.profile must be "master" or "social", got "${String(profile)}"`);
  }
  if (typeof expectObj.score_sha256 !== 'string' || !HEX64_RE.test(expectObj.score_sha256)) {
    throw new Error('parseMusicRecipeV2: expect.score_sha256 must be 64 lowercase hex characters');
  }
  if (typeof expectObj.master_pcm_sha256 !== 'string' || !HEX64_RE.test(expectObj.master_pcm_sha256)) {
    throw new Error('parseMusicRecipeV2: expect.master_pcm_sha256 must be 64 lowercase hex characters');
  }

  const recipe: SakugraMusicRecipeV2 = {
    recipeVersion: 2,
    tool: 'sakugra_render_music_video',
    args: {
      score: args.score as Score,
      visualCartridgeId: args.visualCartridgeId.trim(),
      aspect,
      profile,
    },
    expect: {
      score_sha256: expectObj.score_sha256,
      master_pcm_sha256: expectObj.master_pcm_sha256,
    },
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
  };
  return { version: 2, recipe };
}
