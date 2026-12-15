/**
 * Sakugra Cut Intention & Restraint Critique (`intentionCritique.ts`).
 *
 * Pure TypeScript (no `node:*` imports) that scores whether a Cinema/Stage/Poster
 * configuration honors single-cartridge clarity, <= 2 active FX passes,
 * >= 22% open negative space, and a >= 4-frame settle hold beat.
 */
import type { CinemaSceneDoc, FxParamKey, StageSceneDoc } from '@sakugra/contracts';
import {
  MIN_NEGATIVE_SPACE_PCT,
  NOISY_STAGE_FX_KEYS,
  T2_OPTIC_KEYS,
  auditDirectorContinuity,
  buildPerceivedEffortDetails,
  type ContinuityReport,
  type ContinuityShot,
  type PerceivedEffortDetail,
} from './restraintGuard.ts';

export interface IntentionCritiqueReport {
  readonly intentional: boolean;
  readonly score: number;
  readonly negativeSpacePct: number;
  readonly activeFxCount: number;
  readonly cartridgeCount: number;
  readonly hasSettleHoldBeat: boolean;
  readonly curated: boolean;
  readonly rawOverride: boolean;
  readonly trimmedParams: readonly string[];
  readonly whyWeTrimmedThis: string;
  readonly findings: readonly string[];
  readonly perceivedEffortChecklist: readonly PerceivedEffortDetail[];
  /** Present when shots were given or the cut is a short-form vertical reel. */
  readonly continuity?: ContinuityReport;
}

export interface IntentionCritiqueInput {
  readonly cinemaDoc?: CinemaSceneDoc;
  readonly stageDoc?: StageSceneDoc;
  readonly optics?: Record<string, unknown>;
  readonly cartridgeId?: string;
  readonly cartridgeIds?: readonly string[];
  readonly allowRawOverride?: boolean;
  /** Per-shot framing metrics for the continuity guard; defaults to the doc's camera cuts for vertical reels. */
  readonly shots?: readonly ContinuityShot[];
  readonly verticalShortForm?: boolean;
}

const CONTINUITY_PENALTY: Record<string, number> = { floating_head_push_in: 15, vfx_face_occlusion: 10, micro_insert_cut: 5 };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function hasTimeWarpHold(points: readonly { t: number; simTime: number }[], fps: number): boolean {
  const minDt = 4 / Math.max(12, fps);
  for (let i = 1; i < points.length; i++) {
    const dt = points[i].t - points[i - 1].t;
    if (dt >= minDt && Math.abs((points[i].simTime - points[i - 1].simTime) / dt) <= 0.25) {
      return true;
    }
  }
  return false;
}

export function critiqueCutIntention(input: IntentionCritiqueInput): IntentionCritiqueReport {
  const allowRawOverride = input.allowRawOverride === true;
  const rawIds = input.cartridgeIds?.length ? input.cartridgeIds : input.cartridgeId ? [input.cartridgeId] : [];
  const uniqueCartridges = Array.from(
    new Set(rawIds.map((id) => String(id ?? '').trim()).filter(Boolean)),
  );
  const cartridgeCount = uniqueCartridges.length > 0 ? uniqueCartridges.length : 1;
  const heroCartridgeId = uniqueCartridges[0] ?? 'single_cartridge';

  const findings: string[] = [];
  const trimmedParams: string[] = [];
  let activeFxCount = 0;
  let score = 100;

  if (cartridgeCount > 1) {
    findings.push(`Stacked ${cartridgeCount} cartridges (${uniqueCartridges.join(', ')}); lock to 1 hero cartridge per cut.`);
    if (!allowRawOverride) {
      for (const extra of uniqueCartridges.slice(1)) {
        trimmedParams.push(`extraCartridge:${extra}`);
      }
    }
    score -= (cartridgeCount - 1) * 20;
  }

  if (input.stageDoc) {
    const activeStageKeys: FxParamKey[] = [];
    for (const key of NOISY_STAGE_FX_KEYS) {
      const spec = input.stageDoc.fxRack.params[key];
      if (spec && (spec.base > 0.05 || Math.abs(spec.modDepth) > 0.05)) {
        activeStageKeys.push(key);
      }
    }
    activeFxCount += activeStageKeys.length;
    if (activeStageKeys.length > 2) {
      findings.push(
        `Stage FX rack has ${activeStageKeys.length} active noisy channels (${activeStageKeys.join(', ')}); cap at <= 2.`,
      );
      if (!allowRawOverride) {
        for (const extra of activeStageKeys.slice(2)) {
          trimmedParams.push(`fxRack.${extra}`);
        }
      }
    }
  }

  if (isPlainObject(input.optics)) {
    const activeOptics = T2_OPTIC_KEYS.filter((k) => Boolean(input.optics![k]));
    activeFxCount += activeOptics.length;
    if (activeOptics.length > 2) {
      findings.push(`Poster optics stack ${activeOptics.length} passes (${activeOptics.join(', ')}); cap at <= 2.`);
    }
    if (!allowRawOverride) {
      for (const extra of activeOptics.slice(2)) {
        trimmedParams.push(`optics.${extra}`);
      }
      for (const kept of activeOptics.slice(0, 2)) {
        const val = input.optics[kept];
        if (isPlainObject(val)) {
          const over = ['strength', 'intensity', 'amount', 'bloom'].some((f) => {
            const n = val[f];
            return typeof n === 'number' && n > 0.75;
          });
          if (over) {
            findings.push(`Optic ${kept} intensity exceeds 0.75; clamp to 0.65 to preserve plate clarity.`);
            trimmedParams.push(`optics.${kept}.intensity_clamped`);
            score -= 5;
          }
        }
      }
    }
  }

  let postFxPenalty = 0;
  if (input.cinemaDoc?.postFx) {
    const pfx = input.cinemaDoc.postFx as unknown as Record<string, unknown>;
    const bloom = Number(pfx.bloomIntensity ?? pfx.bloom ?? 0);
    const chroma = Number(pfx.chromaticAberration ?? pfx.chromaticDispersion ?? 0);
    const grain = Number(pfx.filmGrain ?? 0);

    if (bloom > 0.75) {
      activeFxCount += 1;
      postFxPenalty += 5;
      findings.push(`Cinema postFx bloom (${bloom.toFixed(2)}) exceeds 0.75; dial back to <= 0.75.`);
      if (!allowRawOverride) trimmedParams.push('postFx.bloomIntensity');
    }
    if (chroma > 0.45) {
      activeFxCount += 1;
      postFxPenalty += 5;
      findings.push(`Cinema postFx chromatic dispersion (${chroma.toFixed(2)}) exceeds 0.45; reduce edge split.`);
      if (!allowRawOverride) trimmedParams.push('postFx.chromaticDispersion');
    }
    if (grain > 0.35) {
      activeFxCount += 1;
      postFxPenalty += 5;
      findings.push(`Cinema postFx film grain (${grain.toFixed(2)}) exceeds 0.35; protect crisp ink edges.`);
      if (!allowRawOverride) trimmedParams.push('postFx.filmGrain');
    }
  }
  score -= postFxPenalty;

  if (activeFxCount > 2) {
    score -= (activeFxCount - 2) * 15;
  }

  let hasSettleHoldBeat = true;
  if (input.stageDoc) {
    const fps = input.stageDoc.fps || 60;
    const minFramesOk = input.stageDoc.duration >= 4 / fps;
    const hasHoldCut = input.stageDoc.cameraCuts.some(
      (c) => c.beatSyncMode === 'narrative_hold' || c.end - c.start >= 0.32,
    );
    hasSettleHoldBeat = minFramesOk && hasHoldCut;
  } else if (input.cinemaDoc) {
    const fps = input.cinemaDoc.fps || 60;
    const minFramesOk = input.cinemaDoc.duration >= 4 / fps;
    const hasHoldBeat =
      hasTimeWarpHold(input.cinemaDoc.timeWarp, fps) ||
      input.cinemaDoc.cameraCuts.some((c) => c.end - c.start >= 0.32);
    hasSettleHoldBeat = minFramesOk && hasHoldBeat;
  }

  if (!hasSettleHoldBeat) {
    findings.push('Missing >= 4-frame (67ms at 60fps) settle hold beat in camera cuts or timeWarp.');
    score -= 15;
  }

  const fxSpacePenalty = activeFxCount <= 1 ? activeFxCount * 2 : activeFxCount * 3;
  const negativeSpacePct = Math.max(8, 30 - fxSpacePenalty - (cartridgeCount - 1) * 4);
  if (negativeSpacePct < MIN_NEGATIVE_SPACE_PCT) {
    findings.push(
      `Estimated open negative space (${negativeSpacePct}%) fell below ${MIN_NEGATIVE_SPACE_PCT}%; trim excess FX or cartridges.`,
    );
    if (!allowRawOverride && !trimmedParams.includes('negativeSpace.reclaim')) {
      trimmedParams.push('negativeSpace.reclaim');
    }
    score -= 12;
  }

  const cuts = input.stageDoc?.cameraCuts ?? input.cinemaDoc?.cameraCuts;
  const shots = input.shots ?? (input.verticalShortForm && cuts ? cuts.map((c) => ({ start: c.start, end: c.end })) : undefined);
  const continuity = shots ? auditDirectorContinuity(shots, { verticalShortForm: input.verticalShortForm }) : undefined;
  if (continuity) {
    findings.push(...continuity.findings);
    for (const f of continuity.flags) score -= CONTINUITY_PENALTY[f.kind];
  }

  const clampedScore = Math.max(0, Math.min(100, Math.round(score)));
  const intentional =
    (continuity?.ok ?? true) &&
    clampedScore >= 75 &&
    cartridgeCount <= 1 &&
    activeFxCount <= 2 &&
    negativeSpacePct >= MIN_NEGATIVE_SPACE_PCT;

  const whyWeTrimmedThis = allowRawOverride
    ? 'Raw override enabled (allowRawOverride: true): reported restraint metrics without auto-trimming.'
    : trimmedParams.length > 0
      ? `Trimmed or flagged ${trimmedParams.length} competing element(s) so the cut honors 1 hero cartridge, <= 2 FX passes, a 4-frame settle hold, and >= ${MIN_NEGATIVE_SPACE_PCT}% negative space.`
      : `Cut satisfies intentional restraint (${clampedScore}/100, ${negativeSpacePct}% negative space, ${activeFxCount} active FX pass(es)).`;

  return {
    intentional,
    score: clampedScore,
    negativeSpacePct,
    activeFxCount,
    cartridgeCount,
    hasSettleHoldBeat,
    curated: !allowRawOverride,
    rawOverride: allowRawOverride,
    trimmedParams,
    whyWeTrimmedThis,
    findings,
    perceivedEffortChecklist: buildPerceivedEffortDetails(heroCartridgeId),
    ...(continuity ? { continuity } : {}),
  };
}
