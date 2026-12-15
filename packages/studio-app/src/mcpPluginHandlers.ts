/**
 * Sakugra MCP plugin tool handlers (`mcpPluginHandlers.ts`): cartridge preview, motion/audio plate, asset pull sheet,
 * and the Prompt-First `sakugra_direct` macro with its loopback Studio calls.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  COMPANION_ENVIRONMENT_MODES,
  COMPUTE_MODES,
  DETAIL_DEFAULT,
  STYLE_CARTRIDGE_BY_ID,
  clampDetail,
  compileDetailProfile,
  decodePng,
  encodePng,
  routeCartridgeForIntent,
  sha256Hex,
  type CompanionEnvironmentMode,
  type ComputeMode,
  type RenderIntentKind,
} from '@sakugra/contracts';
import { DEFAULT_ANTI_REPEAT_HISTORY } from './director/antiRepeatHistory.ts';
import { adviseCreativePivot } from './director/craftPivotAdvisor.ts';
import { logDirectorTuple } from './director/directorCorpusLogger.ts';
import { compileTasteConstraints, loadDirectorEpisodesFromDisk, lookupTastePrior } from './director/tasteCompiler.ts';
import { buildFaithfulAndWildcardPitches, planMotionMicroBurst } from './director/wildcardCounterPitch.ts';
import { saveSessionCoach } from './mcp/coachResource.ts';
import { withProvenanceReceipt } from './mcp/receiptMiddleware.ts';
import { auditVisualReadabilityGate10 } from './mcp/readabilityGate.ts';
import { ACTIVE_PASSES, type DirectorLiveState } from './server/directorStateApi.ts';
import { composeSakugraPoster } from './composePoster.ts';
import { planCreativeIdea } from './coDirector.ts';
import { curatePosterArgs } from './director/restraintGuard.ts';
import type { McpToolResult } from './mcp.ts';
import {
  makeError,
  makeTextResult as result,
  studioMirrorTarget,
  type ToolCallContext,
} from './mcpToolsSpec.ts';
import { renderCartridgePreview } from './mcpPreviewSprites.ts';
import { resolveRepoAudioPath } from './server/paths.ts';
import { DEFAULT_EXPORT_ROOT, REPO_ROOT } from './server/proc.ts';
import { ASPECT_SIZE, DIRECT_SUBJECTS } from './mcpPluginTools.ts';

export async function previewCartridge(args: Record<string, unknown>): Promise<McpToolResult> {
  const r = await renderCartridgePreview(args);
  return 'error' in r ? makeError(r.error) : result(r.structured, JSON.stringify(r.structured, null, 2), r.png);
}

export async function motionAudioPlate(args: Record<string, unknown>, ctx: ToolCallContext): Promise<McpToolResult> {
  // Lazy: the render stack is heavy and only this tool needs it.
  const { renderMotionAudioPlate } = await import('./director/motionAudioDiagnostics.ts');
  const { decodeWav, renderAcousticSightPlate } = await import('./mcp/acousticSight.ts');
  const str = (k: string): string | undefined => (typeof args[k] === 'string' && args[k] ? (args[k] as string) : undefined);
  const wav = str('wavRelPath');
  const mp4 = str('mp4RelPath');
  const plate = renderMotionAudioPlate({
    cinemaDoc: args.cinemaDoc as NonNullable<Parameters<typeof renderMotionAudioPlate>[0]>['cinemaDoc'],
    mp4Path: mp4 ? resolveRepoAudioPath(REPO_ROOT, mp4) : null,
    focusSec: args.focusSec !== undefined ? Number(args.focusSec) : undefined,
    repoRoot: REPO_ROOT,
  });
  const sight = renderAcousticSightPlate(wav ? decodeWav(readFileSync(resolveRepoAudioPath(REPO_ROOT, wav))) : plate.audio, { title: wav ?? plate.telemetry.slug });
  const name = (str('name') ?? plate.telemetry.slug).replace(/[^A-Za-z0-9_.-]/g, '_').replace(/^\.+/, '') || 'plate';
  const dir = join(resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT), '_diagnostics', 'sakugra-audio', name);
  mkdirSync(dir, { recursive: true });
  const sightPath = join(dir, 'acoustic_sight_plate.png');
  const motionPath = join(dir, 'motion_audio_plate.png');
  writeFileSync(sightPath, sight.png);
  writeFileSync(motionPath, plate.png);
  const r = sight.report;
  const pass = r.pass && plate.telemetry.pass;
  const structured = {
    kind: 'audio_plate',
    ok: true,
    pass,
    source: wav ?? `cinema:${plate.telemetry.slug}`,
    acoustic_sight_plate: sightPath,
    acoustic_sight_sha256: r.sha256,
    motion_audio_plate: motionPath,
    motion_audio_sha256: sha256Hex(plate.png),
    acoustic_sight: r,
    telemetry: plate.telemetry,
  };
  const text = [
    `Gate 9 ${pass ? 'numbers PASS' : 'numbers FAIL'} (${structured.source}): LUFS ${r.integratedLufs.toFixed(1)}, LRA ${r.lraLu.toFixed(1)} LU, <250 Hz ${r.sub250Pct.toFixed(0)}%, crest ${r.maxTransientCrestDb.toFixed(1)} dB, vacuums ${r.vacuumCount}, sub S/M ${r.subSideMidDb.toFixed(1)} dB, air S/M ${r.airSideMidDb.toFixed(1)} dB.`,
    ...r.failures.map((f) => `  FAIL ${f}`),
    `Inspect with read_file before passing: ${sightPath}`,
    `Motion plate: ${motionPath}`,
  ].join('\n');
  return result(structured, text);
}

export async function assetPullSheet(args: Record<string, unknown>): Promise<McpToolResult> {
  const { MAX_PITCH_CENTS, MIN_STAGING_PCT, buildAssetPullSheet, queryVaultAssets } = await import('../../asset-vault/src/vault.ts');
  const specs = args.specs;
  if (specs !== undefined && (!Array.isArray(specs) || !specs.every((s) => s && typeof s === 'object' && typeof s.need === 'string' && s.need.trim()))) {
    return makeError('specs must be an array of { need: string, bespoke?: boolean, substitute?: { assetId, pitchCents? } }');
  }
  if (args.query !== undefined && (typeof args.query !== 'object' || args.query === null)) return makeError('query must be an object');
  const sheet = specs ? buildAssetPullSheet(specs as Parameters<typeof buildAssetPullSheet>[0]) : null;
  const total = (specs as unknown[] | undefined)?.length ?? 0;
  const assets = queryVaultAssets((args.query ?? {}) as Parameters<typeof queryVaultAssets>[0]).map(({ id, domain, category, provides, tags, license, path }) => ({ id, domain, category, provides, tags, license, path }));
  return result({
    kind: 'pull_sheet',
    ok: sheet ? sheet.ok : true,
    sheet,
    bespokePct: sheet && total ? Math.round((sheet.bespoke.length / total) * 10000) / 100 : 0,
    law: { minStagingPct: MIN_STAGING_PCT, maxBespokePct: 100 - MIN_STAGING_PCT, maxPitchCents: MAX_PITCH_CENTS },
    count: assets.length,
    assets,
  });
}

// ------------------------------------------------------------------ sakugra_direct (Prompt-First one-call macro)

/** Loopback call to a live Studio (GET, or token-authenticated POST with `body`); `null` when none answers. Never throws. */
export async function studioFetch(ctx: ToolCallContext, path: string, body?: Record<string, unknown>): Promise<Response | null> {
  try {
    const target = studioMirrorTarget(ctx);
    if (!target) return null;
    const signal = AbortSignal.timeout(1500);
    if (!body) return await fetch(`${target.url}${path}`, { signal });
    const s = target.token ? null : ((await (await fetch(`${target.url}api/session`, { signal })).json()) as { token?: unknown });
    const token = target.token ?? (typeof s?.token === 'string' ? s.token : null);
    if (!token) return null;
    return await fetch(`${target.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sakugra-token': token }, body: JSON.stringify(body), signal });
  } catch {
    return null;
  }
}

export const studioJson = async (ctx: ToolCallContext, path: string, body?: Record<string, unknown>): Promise<Record<string, unknown> | null> => {
  const r = await studioFetch(ctx, path, body);
  return r?.ok ? ((await r.json().catch(() => null)) as Record<string, unknown> | null) : null;
};

export async function directShot(args: Record<string, unknown>, ctx: ToolCallContext): Promise<McpToolResult> {
  const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
  if (!prompt) return makeError('prompt (non-empty string) is required');
  if (args.detail !== undefined && !(typeof args.detail === 'number' && args.detail >= 0 && args.detail <= 100)) return makeError('detail must be a number 0..100');
  const oneOf = (k: string, allowed: readonly string[]): string | undefined | null =>
    args[k] === undefined ? undefined : allowed.includes(args[k] as string) ? (args[k] as string) : null;
  const subjectArg = oneOf('subject', DIRECT_SUBJECTS), passPeel = oneOf('passPeel', ACTIVE_PASSES), aspect = oneOf('aspect', Object.keys(ASPECT_SIZE));
  const envArg = oneOf('environmentMode', COMPANION_ENVIRONMENT_MODES) as CompanionEnvironmentMode | undefined | null;
  const computeArg = oneOf('computeMode', COMPUTE_MODES) as ComputeMode | undefined | null;
  const intentArg = oneOf('intent', ['motion_60fps', 'still_poster', 'web_hero', 'optic_accent', 'any'] as const) as RenderIntentKind | undefined | null;
  if (subjectArg === null) return makeError(`subject must be one of ${DIRECT_SUBJECTS.join(', ')}`);
  if (passPeel === null) return makeError(`passPeel must be one of ${ACTIVE_PASSES.join(', ')}`);
  if (aspect === null) return makeError(`aspect must be one of ${Object.keys(ASPECT_SIZE).join(', ')}`);
  if (envArg === null) return makeError(`environmentMode must be one of ${COMPANION_ENVIRONMENT_MODES.join(', ')}`);
  if (computeArg === null) return makeError(`computeMode must be one of ${COMPUTE_MODES.join(', ')}`);
  if (intentArg === null) return makeError('intent must be one of motion_60fps, still_poster, web_hero, optic_accent, any');
  if (args.cartridgeId !== undefined && !(typeof args.cartridgeId === 'string' && STYLE_CARTRIDGE_BY_ID[args.cartridgeId])) return makeError(`unknown cartridgeId "${String(args.cartridgeId)}"`);
  const allowRawOverride = args.allowRawOverride === true;

  // 1. Live Studio state: a user-set Detail wins unless overridden; the user's prompt note folds into the idea.
  const live = ((await studioJson(ctx, 'api/director-state'))?.state ?? null) as DirectorLiveState | null;
  const userLocked = live?.detailUpdatedBy === 'user' && args.overrideUserDetail !== true;
  const [detail, detailSource] = userLocked
    ? [live!.detail, 'user']
    : args.detail !== undefined ? [clampDetail(args.detail as number), 'llm'] : live ? [live.detail, 'studio'] : [DETAIL_DEFAULT, 'default'];
  const environmentMode: CompanionEnvironmentMode = envArg ?? live?.environmentMode ?? 'dry_rag';
  const requestedCompute: ComputeMode = computeArg ?? live?.computeMode ?? 'cpu_exact';
  const effectiveCompute: 'gpu_fast' | 'cpu_exact' = requestedCompute === 'gpu_fast' ? 'gpu_fast' : 'cpu_exact';
  const wildcardEnabled = args.wildcardCounterPitch === true || live?.wildcardCounterPitch === true;
  const profile = compileDetailProfile(detail);
  const idea = live?.userPromptNote ? `${prompt}. ${live.userPromptNote}` : prompt;

  // 2. Plan (5-cut anti-repeat), then render the base plate.
  const plan = planCreativeIdea(idea, { history: true, allowRawOverride, ...(intentArg ? { intent: intentArg } : {}) });
  let chosenId = (args.cartridgeId as string | undefined) ?? plan.cartridge.id;
  const rosterRouting = routeCartridgeForIntent(chosenId, intentArg ?? 'any', { allowRawOverride });
  if (intentArg && rosterRouting.rerouted && STYLE_CARTRIDGE_BY_ID[rosterRouting.effectiveId]) {
    chosenId = rosterRouting.effectiveId;
  }
  const cart = STYLE_CARTRIDGE_BY_ID[chosenId];
  const usePoster = subjectArg === 'founder_bust' || subjectArg === 'astrolabe' || (subjectArg === undefined && cart.group === 'F_POSTER_OPTICAL_SURREAL');
  let png: Uint8Array, subject: string, kernels: readonly string[], baseVerified: boolean;
  let whyWeTrimmedThis = plan.restraint.whyWeTrimmedThis;
  if (subjectArg === 'active_blender') {
    const name = (await studioJson(ctx, 'api/bridge/status'))?.lastAssetName;
    // Same slug rule as blenderBridgeApi `toSafeSlug`.
    const slug = typeof name === 'string' ? name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^[_-]+|[_-]+$/g, '').slice(0, 64) : '';
    const r = slug ? await studioFetch(ctx, `api/exports/_bridge/${slug}.png`) : null;
    if (!r?.ok) return makeError('subject "active_blender" needs a running Studio with a PNG pushed over the Blender bridge');
    png = new Uint8Array(await r.arrayBuffer());
    [subject, kernels, baseVerified] = ['active_blender', ['blender-bridge'], true];
  } else if (usePoster) {
    const [width, height] = ASPECT_SIZE[aspect ?? '4:3'];
    const { args: posterArgs, restraint } = curatePosterArgs({ cartridgeId: cart.id, width, height, allowRawOverride, ...(subjectArg ? { subject: subjectArg } : {}) });
    const p = await composeSakugraPoster(posterArgs);
    [png, subject, kernels, baseVerified, whyWeTrimmedThis] = [p.png, p.subject, p.receipt.kernels, p.verified, restraint.whyWeTrimmedThis];
  } else {
    const r = await renderCartridgePreview({ cartridgeId: cart.id, subject: subjectArg ?? 'kitsune' });
    if ('error' in r) return makeError(r.error);
    const receipt = r.structured.receipt as { kernels: readonly string[] };
    [png, subject, kernels, baseVerified] = [r.png, String(r.structured.subject), receipt.kernels, r.structured.verified === true];
  }

  // 3. Detail dial: tonal grade, then the 2x edge-tangent ink upscaler at >= 70.
  const { applyDetailToCartridgePlate, gradePlateForDetail } = await import('@sakugra/pixel-renderer');
  const base = decodePng(png);
  const out = applyDetailToCartridgePlate(gradePlateForDetail(base, detail), undefined, { detail });
  if (out !== base) png = encodePng(out.width, out.height, out.rgba);
  const upscaled = out.width === base.width * 2;

  // 4. Zero-AI receipt over the final bytes.
  const path = `sakugra-direct-${cart.id}-${subject}.png`;
  const includeComputeMeta = computeArg !== undefined || live?.computeMode !== undefined;
  const proof = withProvenanceReceipt({
    bundleId: `sakugra-direct-${cart.id}-${subject}-d${detail}`,
    seed: cart.index * 1000 + detail,
    styleCartridges: [cart.id],
    kernels: [...kernels, 'pixel-renderer/gradePlateForDetail', ...(upscaled ? ['pixel-renderer/upscaleInkEdgeTangent2x'] : [])],
    ...(includeComputeMeta
      ? {
          computeMode: effectiveCompute,
          renderBackend: effectiveCompute === 'gpu_fast' ? 'webgl2_v14' : 'cpu_detmath',
          crossVendorBitExact: effectiveCompute === 'cpu_exact',
        }
      : {}),
  }, [{ path, buffer: png, dimensions: [out.width, out.height], format: 'png' }]);
  const { receipt } = proof;
  const verified = baseVerified && proof.verified;
  const sha256 = receipt.assets[0].sha256;
  if (userLocked && args.detail !== undefined && args.detail !== detail) {
    whyWeTrimmedThis = `Kept the Studio Detail ${detail} the user set (asked ${String(args.detail)}); pass overrideUserDetail: true to change it. ${whyWeTrimmedThis}`;
  }
  if (intentArg && rosterRouting.rerouted && rosterRouting.reason) {
    whyWeTrimmedThis = `${rosterRouting.reason} ${whyWeTrimmedThis}`;
  }

  // 5. Tell the Studio what the LLM just did (a locked canvas only gets the step note), then log the tuple.
  const summary = `${cart.shortCode} · ${subject} · detail ${detail} (${profile.label})${upscaled ? ' · 2x ink upscale' : ''}`;
  const step = { tool: 'sakugra_direct', summary: summary.slice(0, 1000), whyWeTrimmedThis: whyWeTrimmedThis.slice(0, 1000) };
  const post = live
    ? {
        lastLlmStep: step,
        ...(live.canvasLocked
          ? {}
          : {
              cartridgeId: cart.id,
              ...(detailSource === 'llm' ? { detail, detailUpdatedBy: 'llm' } : {}),
              ...(passPeel ? { activePass: passPeel } : {}),
              ...(envArg ? { environmentMode: envArg } : {}),
              ...(computeArg ? { computeMode: computeArg } : {}),
              ...(args.wildcardCounterPitch !== undefined ? { wildcardCounterPitch: args.wildcardCounterPitch === true } : {}),
            }),
      }
    : null;
  const studioState = post ? ((await studioJson(ctx, 'api/director-state', post))?.state ?? null) : null;
  logDirectorTuple({
    sessionId: typeof args.sessionId === 'string' && args.sessionId ? args.sessionId.slice(0, 64) : 'mcp',
    subject, cartridgeId: cart.id, cameraMode: plan.camera.mode, detail, idea, mocapMode: plan.mocapMode,
    params: { aspect: aspect ?? null, passPeel: passPeel ?? null, detailSource, upscaled, environmentMode, computeMode: effectiveCompute },
    outputSha256: sha256, ai_generated_pixels: 0,
  });

  // 6. Tool-native Gate 10 Readability, Taste Priors, Iteration-Spin Pivot Advice & Optional Wildcard Counter-Pitch.
  const gate10Readability = auditVisualReadabilityGate10({
    width: out.width,
    height: out.height,
    rgba: out.rgba,
    bgHex: `#${cart.bgHex}`,
  });
  const episodes = loadDirectorEpisodesFromDisk();
  const tasteProfile = compileTasteConstraints(episodes);
  const tastePrior = lookupTastePrior(tasteProfile, { cartridgeId: cart.id, cameraMode: plan.camera.mode, subject });
  const pivotEpisodes = episodes.map((e) => ({
    id: e.id,
    subject: e.subject,
    cartridgeId: e.cartridgeId,
    params: (e.params ?? {}) as Record<string, string | number | boolean | null>,
    qa: e.qa ?? null,
    deltaFromPrevId: e.deltaFromPrevId,
    paramDelta: e.paramDelta ?? null,
  }));
  const craftSignals = adviseCreativePivot({ subject, cartridgeId: cart.id, episodes: pivotEpisodes });
  const wildcardPitch = wildcardEnabled
    ? buildFaithfulAndWildcardPitches(idea, cart.id, { subject, renderIntent: intentArg ?? 'any', allowRawOverride })
    : null;
  const motionMicroBurst = wildcardEnabled ? planMotionMicroBurst(180, [18, 84, 136]) : null;

  const alt = plan.alternatives.find((a) => a.id !== cart.id);
  const coaching = {
    effectiveDetail: detail,
    detailStop: profile.stop,
    detailSource,
    environmentMode,
    computeMode: effectiveCompute,
    rosterRouting,
    whyWeTrimmedThis,
    antiRepeatRecent: DEFAULT_ANTI_REPEAT_HISTORY.recent(),
    tasteRulesPrompt: tasteProfile.promptBlock,
    tastePriorAppliedRules: tastePrior.appliedRuleIds,
    creativePivotProposal: craftSignals.recommendedPivot,
    nextSuggestedPrompts: [
      detail < 70
        ? `sakugra_direct { prompt: ${JSON.stringify(prompt)}, detail: 80 } — Fine Burin with the 2x ink upscale`
        : `sakugra_direct { prompt: ${JSON.stringify(prompt)}, detail: 25 } — Block-In, more bare paper`,
      alt
        ? `sakugra_direct { prompt: ${JSON.stringify(prompt)}, cartridgeId: "${alt.id}", wildcardCounterPitch: true } — try ${alt.shortCode} + Director's Wildcard Counter-Pitch`
        : `sakugra_direct { prompt: ${JSON.stringify(prompt)}, wildcardCounterPitch: true } — generate Take A + Director's Wildcard Counter-Pitch`,
      'prompt sakugra-sound-gate9 — pull-sheet the sound and judge acoustic_sight_plate.png by eye',
    ],
  };
  const coachUri = saveSessionCoach(args.sessionId, 'direction', { prompt, idea, ...coaching, craftSignals, wildcardPitch, motionMicroBurst });
  const llmCoaching = {
    effectiveDetail: detail, detailStop: profile.stop, detailSource, environmentMode,
    computeMode: effectiveCompute, whyWeTrimmedThis, antiRepeatRecent: coaching.antiRepeatRecent,
    tastePriorAppliedRules: coaching.tastePriorAppliedRules,
    nextSuggestedPrompts: ['Adjust detail', 'Try a wildcard cut', 'Review sound'],
  };
  return result(
    {
      kind: 'direct', ok: true, prompt, idea, cartridgeId: cart.id, subject, width: out.width, height: out.height, sha256, verified, receipt,
      detail, detailStop: profile.stop, upscaled, activePass: passPeel ?? live?.activePass ?? 'cartridge_print', aspect: aspect ?? null,
      environmentMode, computeMode: effectiveCompute, rosterRouting,
      gate10Readability: {
        status: gate10Readability.status,
        subjectMaskedNegativeSpacePct: gate10Readability.subjectMaskedNegativeSpacePct,
        foregroundBackgroundSeparation: gate10Readability.foregroundBackgroundSeparation,
      },
      craftSignals: {
        shouldPivot: craftSignals.shouldPivot,
        iterationSpinDetected: craftSignals.iterationSpinDetected,
      },
      ...(wildcardPitch ? {
        wildcardPitch: {
          takeA: { heroCartridgeId: wildcardPitch.takeA.heroCartridgeId },
          takeB: { heroCartridgeId: wildcardPitch.takeB.heroCartridgeId },
        },
        motionMicroBurst,
      } : {}),
      plan: { cartridgeId: plan.cartridge.id, cameraMode: plan.camera.mode, mocapMode: plan.mocapMode, summary: plan.summary },
      studio: { live: live !== null, pushed: studioState !== null },
      llmCoaching, coachUri,
    },
    `${summary} · sha256 ${sha256} · ${verified ? 'receipt verified' : 'receipt NOT verified'} · 0 AI pixels · detail from ${detailSource} · Coach: ${coachUri}`,
    png,
  );
}
