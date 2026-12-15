import {
  STYLE_CARTRIDGE_BY_ID,
  STYLE_CARTRIDGES,
  encodePng,
  getCartridgeRosterEntry,
  type RosterTier,
} from '@sakugra/contracts';
import {
  buildFacetedRelicRecipe,
  buildGothicLanternRecipe,
  compileSdfPropRecipe,
  lintSdfPropMesh,
  type SdfPropRecipe,
} from '@sakugra/rig-core';
import { composeSakugraPoster } from '../composePoster.ts';
import {
  SAKUGRA_ENGINE_METHODS,
  buildHumanMocapCoachingPlan,
  planCreativeIdea,
  recommendEngineMethods,
  type MocapMode,
} from '../coDirector.ts';
import { curateMethodRecommendations, curatePosterArgs } from '../director/restraintGuard.ts';
import {
  makeError,
  makeTextResult as result,
  studioMirrorTarget,
  verifyProvenanceArgs,
  type McpToolResult,
  type ToolCallContext,
} from '../mcpToolsSpec.ts';
import { SAKUGRA_APP_RESOURCE_URI } from '../mcpAppHtml.ts';
import { renderPackThumbs } from '../mcpPreviewSprites.ts';
import { runMeshImportMcpTool } from '../meshImportMcp.ts';
import { runXrayMcpTool } from '../xrayShowcaseMcp.ts';
import { GLB_SPRITE_TOOL, runGlbSpriteMcpTool } from '../glbSpriteMcp.ts';
import { withProvenanceReceipt } from './receiptMiddleware.ts';
import { REPO_ROOT } from '../server/proc.ts';
import { ATELIER_CARD, MOCAP_MODES } from '../mcpPluginTools.ts';
import { assetPullSheet, directShot, motionAudioPlate, previewCartridge } from '../mcpPluginHandlers.ts';

export const nativeHandlers: Readonly<Record<string, (args: Record<string, unknown>, ctx: ToolCallContext) => Promise<McpToolResult>>> = {
  async sakugra_open_atelier(args) {
    const idea = typeof args.idea === 'string' ? args.idea : '';
    return result(
      { kind: 'atelier', ok: true, resourceUri: SAKUGRA_APP_RESOURCE_URI, cartridges: STYLE_CARTRIDGES.length, idea, card: ATELIER_CARD },
      `${ATELIER_CARD}\nOpened ${SAKUGRA_APP_RESOURCE_URI}${idea ? ` for: ${idea}` : ''}`,
    );
  },
  async sakugra_direct(args, ctx) {
    return await directShot(args, ctx);
  },
  async sakugra_motion_audio_plate(args, ctx) {
    return await motionAudioPlate(args, ctx);
  },
  async sakugra_asset_pull_sheet(args) {
    return await assetPullSheet(args);
  },
  async sakugra_verify_vault() {
    const { verifyVaultIntegrity } = await import('../../../asset-vault/src/node.ts');
    return result({ kind: 'vault', ...verifyVaultIntegrity(REPO_ROOT) });
  },
  async sakugra_submit_feedback(args) {
    const { feedbackProblem, saveFeedback } = await import('../feedback/feedbackStore.ts');
    const problem = feedbackProblem(args);
    if (problem) return makeError(problem);
    const { entry: { replyTo: _private, ...entry }, ...saved } = saveFeedback(args);
    return result({ kind: 'feedback', ...saved, entry }, `Saved ${entry.id} locally. File it: ${saved.ticket.issueUrl.slice(0, 120)}...`);
  },
  async sakugra_plan_idea(args) {
    if (typeof args.idea !== 'string' || !args.idea.trim()) return makeError('idea (non-empty string) is required');
    const plan = args.allowRawOverride !== undefined
      ? planCreativeIdea(args.idea, { allowRawOverride: args.allowRawOverride === true })
      : planCreativeIdea(args.idea);
    return result({
      kind: 'plan',
      ok: true,
      plan,
      curated: plan.restraint.curated,
      trimmedParams: plan.restraint.trimmedParams,
      whyWeTrimmedThis: plan.restraint.whyWeTrimmedThis,
      restraint: plan.restraint,
    });
  },
  async sakugra_direct_human_mocap(args) {
    const mode = MOCAP_MODES.includes(args.mode as MocapMode) ? (args.mode as MocapMode) : undefined;
    const coaching = buildHumanMocapCoachingPlan({
      idea: typeof args.idea === 'string' ? args.idea : undefined,
      mode,
      cartridgeId: typeof args.cartridgeId === 'string' ? args.cartridgeId : undefined,
    });
    return result({ kind: 'mocap', ok: true, coaching }, coaching.script);
  },
  async sakugra_recommend_methods(args) {
    if (typeof args.idea !== 'string' || !args.idea.trim()) return makeError('idea (non-empty string) is required');
    const recommended = recommendEngineMethods(args.idea);
    const restraint = curateMethodRecommendations(args.idea, recommended, { allowRawOverride: args.allowRawOverride === true });
    const catalog = SAKUGRA_ENGINE_METHODS.map(({ id, layer, title }) => ({ id, layer, title }));
    return result({
      kind: 'methods',
      ok: true,
      idea: args.idea,
      recommended,
      catalog,
      restraint,
      curated: restraint.curated,
      trimmedParams: restraint.trimmedParams,
      whyWeTrimmedThis: restraint.whyWeTrimmedThis,
    });
  },
  async sakugra_list_cartridges(args) {
    const tierFilter = typeof args.tier === 'string' ? args.tier : undefined;
    const rosterTierFilter = typeof args.rosterTier === 'string' ? (args.rosterTier as RosterTier) : undefined;
    const activeOnly = args.activeOnly === true;
    const cartridges = STYLE_CARTRIDGES.filter((c) => {
      if (tierFilter && c.tier !== tierFilter) return false;
      const re = getCartridgeRosterEntry(c.id);
      if (rosterTierFilter && re?.rosterTier !== rosterTierFilter) return false;
      if (activeOnly && re && !re.activeInDefaultPicker) return false;
      return true;
    }).map((c) => {
      const re = getCartridgeRosterEntry(c.id);
      return {
        index: c.index,
        id: c.id,
        title: c.title,
        shortCode: c.shortCode,
        group: c.group,
        tier: c.tier,
        kernel: c.kernel,
        paletteRamp: c.paletteRamp,
        rosterTier: re?.rosterTier ?? 'tier_b_still_web',
        motionSuitability: re?.motionSuitability ?? 'still_poster_only',
        activeInDefaultPicker: re?.activeInDefaultPicker ?? true,
        canonicalReplacementId: re?.canonicalReplacementId ?? null,
        recommendedPairId: re?.recommendedPairId ?? null,
        mediumSummary: re?.mediumSummary ?? '',
      };
    });
    return result({ kind: 'cartridges', ok: true, count: cartridges.length, cartridges });
  },
  async sakugra_sculpt_prop(args) {
    const resGrid = typeof args.resolution === 'number' ? Math.max(48, Math.min(96, Math.round(args.resolution))) : 48;
    const cartridgeId = typeof args.cartridgeId === 'string' && STYLE_CARTRIDGE_BY_ID[args.cartridgeId] ? args.cartridgeId : 'dore_engraving';
    let recipe: SdfPropRecipe;
    if (args.recipe && typeof args.recipe === 'object' && !Array.isArray(args.recipe)) {
      recipe = args.recipe as SdfPropRecipe;
    } else if (args.preset === 'faceted_relic') {
      recipe = buildFacetedRelicRecipe(resGrid);
    } else {
      recipe = buildGothicLanternRecipe(resGrid);
    }
    const compiled = compileSdfPropRecipe(recipe);
    const lint = lintSdfPropMesh(compiled);
    const vertexCount = compiled.positions.length / 3;
    const triangleCount = compiled.indices.length / 3;
    const partIds = new Uint8Array(vertexCount);
    for (let t = 0; t < triangleCount; t++) {
      const mat = compiled.triMaterialIds[t];
      partIds[compiled.indices[t * 3]] = mat;
      partIds[compiled.indices[t * 3 + 1]] = mat;
      partIds[compiled.indices[t * 3 + 2]] = mat;
    }
    const [bMin, bMax] = compiled.bounds;
    const cx = 0.5 * (bMin[0] + bMax[0]), cy = 0.5 * (bMin[1] + bMax[1]), cz = 0.5 * (bMin[2] + bMax[2]);
    const fitScale = 2.4 / Math.max(1e-4, bMax[0] - bMin[0], bMax[1] - bMin[1], bMax[2] - bMin[2]);
    const normPos = new Float32Array(compiled.positions.length);
    for (let v = 0; v < vertexCount; v++) {
      normPos[v * 3] = (compiled.positions[v * 3] - cx) * fitScale;
      normPos[v * 3 + 1] = (compiled.positions[v * 3 + 1] - cy) * fitScale;
      normPos[v * 3 + 2] = (compiled.positions[v * 3 + 2] - cz) * fitScale;
    }
    const { GpuViewportEngine } = await import('@sakugra/pixel-renderer');
    const engine = new GpuViewportEngine(null);
    const w = 480, h = 360;
    const frame = engine.renderFrame(
      {
        positions: normPos,
        normals: Float32Array.from(compiled.normals),
        indices: compiled.indices,
        partIds,
      },
      { width: w, height: h, cartridgeId, timeSec: 0.6 },
    );
    const png = encodePng(w, h, frame.rgba);
    const path = `sdf-prop-${recipe.id}-${cartridgeId}.png`;
    const { receipt, verified } = withProvenanceReceipt({
      bundleId: `sakugra-sculpt-prop-${recipe.id}-${cartridgeId}`,
      seed: resGrid,
      styleCartridges: [cartridgeId],
      kernels: ['rig-core/compileSdfPropRecipe', `cartridge/${cartridgeId}`],
      computeMode: 'cpu_exact',
      renderBackend: 'cpu_detmath',
      crossVendorBitExact: true,
    }, [{ path, buffer: png, dimensions: [w, h], format: 'png' }]);
    const sha256 = receipt.assets[0].sha256;
    return result(
      {
        kind: 'sculpt_prop',
        ok: lint.ok && verified,
        propId: recipe.id,
        cartridgeId,
        vertexCount,
        triangleCount,
        sockets: compiled.sockets,
        lint,
        width: w,
        height: h,
        sha256,
        verified,
        receipt,
      },
      `Sculpted ${recipe.id} (${triangleCount} tris, lint ${lint.ok ? 'PASS' : 'WARN'}) in ${cartridgeId} · sha256 ${sha256} · 0 AI pixels`,
      png,
    );
  },
  async sakugra_preview_cartridge(args) {
    return await previewCartridge(args);
  },
  async sakugra_compose_poster(args) {
    const { args: curatedArgs, restraint } = curatePosterArgs(args);
    const p = await composeSakugraPoster(curatedArgs);
    const { cartridgeId, subject, width, height, sha256, verified, layers, receipt } = p;
    const text = `Poster ${cartridgeId} / ${subject} ${width}x${height} · sha256 ${sha256} · ${verified ? 'receipt verified' : 'receipt NOT verified'} · ${receipt.zero_ai_attestation.ai_generated_pixels} AI pixels · layers: ${layers.join(', ')}`;
    return result(
      {
        kind: 'poster',
        ok: true,
        cartridgeId,
        subject,
        width,
        height,
        sha256,
        verified,
        layers,
        receipt,
        curated: restraint.curated,
        trimmedParams: restraint.trimmedParams,
        whyWeTrimmedThis: restraint.whyWeTrimmedThis,
        restraint,
      },
      text,
      p.png,
    );
  },
  async sakugra_app_pack_thumbs() {
    // The base64 rides in structuredContent only; echoing it as text would double the payload.
    const packed = renderPackThumbs();
    return result(packed, `${packed.count} showcase thumbnails, ${packed.width}x${packed.height} PNG`);
  },
  async sakugra_import_mesh(args, ctx) {
    return await runMeshImportMcpTool('sakugra_import_mesh', args, ctx);
  },
  async sakugra_render_xray_showcase(args, ctx) {
    return await runXrayMcpTool('sakugra_render_xray_showcase', args, ctx, () => studioMirrorTarget(ctx));
  },
  async [GLB_SPRITE_TOOL](args, ctx) {
    return await runGlbSpriteMcpTool(GLB_SPRITE_TOOL, args, ctx);
  },
  async sakugra_verify_provenance(args) {
    return verifyProvenanceArgs(args);
  },
};
