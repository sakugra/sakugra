/**
 * Sakugra Atelier v4 Render, Spatial Inspection & Default-Surface Audio handlers
 * (`v4RenderInspectAudio.ts`). Split from `v4SceneTools.ts` to stay strictly under 35 KB.
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  FilmDoc,
  STYLE_CARTRIDGE_BY_ID,
  assertValid,
  drawVectorTextRgba,
  encodePng,
  sha256Hex,
} from '@sakugra/contracts';
import {
  renderUnifiedScene,
  type UnifiedMeshAssetData,
} from '@sakugra/pixel-renderer';
import { buildAssetPullSheet, type AssetPullSpec } from '@sakugra/asset-vault';
import { probeSoundfontRenderers, renderMidiViaSoundfont, type SoundfontNoteEvent } from '@sakugra/sfx-foley/soundfont';
import { vibeProfileFor } from '../director/humanTasteTranslator.ts';
import { renderDeclarativeAlchemyFrame } from '../film/alchemyPipeline.ts';
import { type HumanSession } from '../humanSessionStore.ts';
import { dispatchMcpMusicTool, getCachedMusicRender } from '../mcpMusicTools.ts';
import { makeError, type McpToolResult, type ToolCallContext } from '../mcpToolsSpec.ts';
import { auditVisualReadabilityGate10 } from './readabilityGate.ts';
import { registerSessionMedia } from './sessionRuntime.ts';
import { runSakugraEvalScript } from './v4EvalSandbox.ts';

export function okWithImages(
  text: string,
  structured: Record<string, unknown>,
  pngs: readonly Uint8Array[] = [],
): McpToolResult {
  return {
    content: [
      { type: 'text', text },
      ...pngs
        .filter((b) => b.byteLength <= 750 * 1024)
        .map((png) => ({ type: 'image' as const, mimeType: 'image/png', data: Buffer.from(png).toString('base64') })),
    ],
    structured,
  };
}

export function safeWorkspaceFile(rawPath: string, ctx: ToolCallContext): string | null {
  const abs = resolve(rawPath);
  const root = resolve(ctx.exportRoot ?? process.cwd());
  if (abs.startsWith(root) || abs.startsWith(resolve(process.cwd())) || abs.startsWith('/tmp/')) return abs;
  return null;
}

export function evalSceneAtFrame(session: HumanSession, frame: number, w?: number, h?: number) {
  if (session.evalScript?.hasBuildFrame) {
    const ev = runSakugraEvalScript({
      code: session.evalScript.code,
      seed: session.evalScript.seed,
      frame,
      width: w ?? session.unifiedScene?.width ?? 720,
      height: h ?? session.unifiedScene?.height ?? 540,
      fps: session.unifiedScene?.fps ?? 30,
      durationFrames: session.unifiedScene?.durationFrames ?? 90,
      existingAssets: session.sceneAssets,
    });
    const merged = new Map<string, UnifiedMeshAssetData>(session.sceneAssets ?? []);
    for (const [k, v] of ev.createdAssets) merged.set(k, v);
    return { scene: ev.scene, assets: merged };
  }
  return { scene: session.unifiedScene!, assets: session.sceneAssets };
}

export function composeGridSheet(
  tiles: readonly { rgba: Uint8Array; width: number; height: number; label: string }[],
  cols: number,
): { width: number; height: number; rgba: Uint8Array } {
  const tw = tiles[0].width;
  const th = tiles[0].height;
  const rows = Math.ceil(tiles.length / cols);
  const pad = 6;
  const hdr = 18;
  const W = cols * tw + (cols + 1) * pad;
  const H = rows * (th + hdr) + (rows + 1) * pad;
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = 20; rgba[i * 4 + 1] = 19; rgba[i * 4 + 2] = 17; rgba[i * 4 + 3] = 255;
  }
  tiles.forEach((tile, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    const ox = pad + c * (tw + pad);
    const oy = pad + r * (th + hdr + pad);
    drawVectorTextRgba(rgba, W, H, ox + 2, oy + 3, tile.label, [247, 243, 234], { capHeightPx: 11, weightFrac: 0.15, trackingFrac: 0.14 });
    for (let y = 0; y < th; y++) {
      const srcOff = y * tw * 4;
      const dstOff = ((oy + hdr + y) * W + ox) * 4;
      rgba.set(tile.rgba.subarray(srcOff, srcOff + tw * 4), dstOff);
    }
  });
  return { width: W, height: H, rgba };
}

export async function handleV4RenderTool(
  session: HumanSession,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  const sessionId = session.id;
  const action = String(args.action ?? 'still');
  if (action === 'film_frame') {
    const rawDoc = args.filmDoc ?? session.filmDoc;
    if (!rawDoc) return makeError('No FilmDoc provided or active in session.');
    assertValid(FilmDoc, rawDoc);
    const f = typeof args.frame === 'number' ? args.frame : 0;
    const w = typeof args.width === 'number' ? args.width : 540;
    const h = typeof args.height === 'number' ? args.height : 540;
    const res = renderDeclarativeAlchemyFrame(rawDoc, f, { width: w, height: h, allowMissingSubjects: true });
    const png = encodePng(res.width, res.height, res.rgba);
    const sha = sha256Hex(png);
    registerSessionMedia(sessionId, { tool: 'sakugra_render', mimeType: 'image/png', bytes: png, passName: 'scene_preview', label: `FilmDoc F${f}` });
    return okWithImages(`Rendered single FilmDoc frame F${f} (${res.width}x${res.height}, sha256 ${sha.slice(0, 12)}, 0 AI pixels).`, {
      kind: 'render_film_frame', ok: true, sessionId, frame: f, width: res.width, height: res.height, png_sha256: sha, ai_generated_pixels: 0,
    }, [png]);
  }

  if (!session.unifiedScene) return makeError('No active UnifiedSceneDoc. Start with sakugra_scene create or sakugra_eval.');
  const sc = session.unifiedScene;
  const w = typeof args.width === 'number' ? args.width : sc.width;
  const h = typeof args.height === 'number' ? args.height : sc.height;

  if (action === 'still') {
    const f = typeof args.frame === 'number' ? args.frame : 0;
    const { scene, assets } = evalSceneAtFrame(session, f, w, h);
    const r = renderUnifiedScene(scene, { frame: f, width: w, height: h, assets });
    session.lastInspection = r.inspection;
    const png = encodePng(r.width, r.height, r.finalRgba);
    const sha = sha256Hex(png);
    registerSessionMedia(sessionId, { tool: 'sakugra_render', mimeType: 'image/png', bytes: png, passName: 'final', label: `F${f}` });
    return okWithImages(`Rendered still F${f} (${r.width}x${r.height}, sha256 ${sha.slice(0, 12)}, 0 AI pixels).`, {
      kind: 'render_still', ok: true, sessionId, frame: f, width: r.width, height: r.height, png_sha256: sha, inspection: r.inspection, ai_generated_pixels: 0,
    }, [png]);
  }

  if (action === 'contact_sheet' || action === 'microburst') {
    const total = Math.max(2, sc.durationFrames);
    const count = action === 'microburst' ? 12 : Math.max(2, Math.min(12, typeof args.count === 'number' ? args.count : 6));
    const frameList = Array.isArray(args.frames) && args.frames.length >= 2
      ? (args.frames as number[]).slice(0, 12)
      : Array.from({ length: count }, (_, i) => Math.round((i / (count - 1)) * (total - 1)));
    const tw = Math.min(360, Math.max(180, Math.round(w * 0.5)));
    const th = Math.max(120, Math.round((tw * h) / w));
    const tiles: { rgba: Uint8Array; width: number; height: number; label: string }[] = [];
    const frameHashes: string[] = [];
    for (const f of frameList) {
      const { scene, assets } = evalSceneAtFrame(session, f, tw, th);
      const r = renderUnifiedScene(scene, { frame: f, width: tw, height: th, assets });
      frameHashes.push(sha256Hex(r.finalRgba));
      tiles.push({ rgba: r.finalRgba, width: tw, height: th, label: `F${f} ${(f / Math.max(1, sc.fps)).toFixed(2)}S` });
    }
    const cols = action === 'microburst' ? 4 : count <= 4 ? 2 : 3;
    const sheet = composeGridSheet(tiles, cols);
    const png = encodePng(sheet.width, sheet.height, sheet.rgba);
    const sha = sha256Hex(png);
    const passName = action === 'microburst' ? 'microburst' : 'contact_sheet';
    registerSessionMedia(sessionId, { tool: 'sakugra_render', mimeType: 'image/png', bytes: png, passName, label: `${action} (${frameList.length}f)` });
    return okWithImages(
      `Rendered ${action} (${frameList.length} frames: [${frameList.join(', ')}], ${new Set(frameHashes).size} distinct frames, ${sheet.width}x${sheet.height}, 0 AI pixels).`,
      {
        kind: `render_${action}`, ok: true, sessionId, frames: frameList, distinctFrames: new Set(frameHashes).size,
        width: sheet.width, height: sheet.height, png_sha256: sha, ai_generated_pixels: 0,
      },
      [png],
    );
  }

  if (action === 'pass_peel') {
    const f = typeof args.frame === 'number' ? args.frame : 0;
    const { scene, assets } = evalSceneAtFrame(session, f, w, h);
    const r = renderUnifiedScene(scene, { frame: f, width: w, height: h, assets, capturePasses: true });
    const passes: [string, string, Uint8Array][] = [
      ['base_tone', 'BASE TONE', r.baseToneRgba],
      ['normal', 'NORMAL', r.normalRgba],
      ['depth', 'DEPTH', r.depthRgba!],
      ['final', `FINAL ${r.cartridgeId.toUpperCase()}`, r.finalRgba],
    ];
    const passRefs = passes.map(([pn, label, buf]) => {
      const pPng = encodePng(r.width, r.height, buf);
      const ref = registerSessionMedia(sessionId, { tool: 'sakugra_render', mimeType: 'image/png', bytes: pPng, passName: pn, label });
      return { passName: pn, mediaId: ref.mediaId, sha256: ref.sha256 };
    });
    const tw = Math.min(360, r.width);
    const th = Math.round((tw * r.height) / r.width);
    const small = renderUnifiedScene(scene, { frame: f, width: tw, height: th, assets, capturePasses: true });
    const sheet = composeGridSheet([
      { rgba: small.baseToneRgba, width: tw, height: th, label: '1 BASE TONE' },
      { rgba: small.normalRgba, width: tw, height: th, label: '2 NORMAL' },
      { rgba: small.depthRgba!, width: tw, height: th, label: '3 DEPTH' },
      { rgba: small.finalRgba, width: tw, height: th, label: '4 FINAL CARTRIDGE' },
    ], 2);
    const sheetPng = encodePng(sheet.width, sheet.height, sheet.rgba);
    return okWithImages('Streamed 4 AOV passes (Base Tone, Normal, Depth, Final) into Live Viewer and composed 2x2 pass peel plate (0 AI pixels).', {
      kind: 'render_pass_peel', ok: true, sessionId, frame: f, passes: passRefs, ai_generated_pixels: 0,
    }, [sheetPng]);
  }

  if (action === 'ab_wipe') {
    const keyA = String(args.takeA ?? 'A');
    const keyB = String(args.takeB ?? 'B');
    const scA = session.sceneTakes?.[keyA] ?? sc;
    const scB = session.sceneTakes?.[keyB] ?? { ...sc, style: { ...sc.style, cartridgeId: sc.style.cartridgeId === 'risograph_2ink' ? 'dore_engraving' : 'risograph_2ink' } };
    const f = typeof args.frame === 'number' ? args.frame : 0;
    const rA = renderUnifiedScene(scA, { frame: f, width: w, height: h, assets: session.sceneAssets });
    const rB = renderUnifiedScene(scB, { frame: f, width: w, height: h, assets: session.sceneAssets });
    const pA = encodePng(rA.width, rA.height, rA.finalRgba);
    const pB = encodePng(rB.width, rB.height, rB.finalRgba);
    registerSessionMedia(sessionId, { tool: 'sakugra_render', mimeType: 'image/png', bytes: pA, passName: 'take_a', label: `Take ${keyA}` });
    registerSessionMedia(sessionId, { tool: 'sakugra_render', mimeType: 'image/png', bytes: pB, passName: 'take_b', label: `Take ${keyB}` });
    const tw = Math.min(360, w), th = Math.round((tw * h) / w);
    const sA = renderUnifiedScene(scA, { frame: f, width: tw, height: th, assets: session.sceneAssets });
    const sB = renderUnifiedScene(scB, { frame: f, width: tw, height: th, assets: session.sceneAssets });
    const sheet = composeGridSheet([
      { rgba: sA.finalRgba, width: tw, height: th, label: `TAKE ${keyA}: ${sA.cartridgeId}` },
      { rgba: sB.finalRgba, width: tw, height: th, label: `TAKE ${keyB}: ${sB.cartridgeId}` },
    ], 2);
    return okWithImages(`Rendered forked Take ${keyA} vs Take ${keyB} into Live Viewer A|B Split Wipe (0 AI pixels).`, {
      kind: 'render_ab_wipe', ok: true, sessionId, takeA: keyA, takeB: keyB, shaA: sha256Hex(pA), shaB: sha256Hex(pB), ai_generated_pixels: 0,
    }, [encodePng(sheet.width, sheet.height, sheet.rgba)]);
  }

  return makeError(`Unknown sakugra_render action "${action}"`);
}

export async function handleV4InspectTool(
  session: HumanSession,
  args: Record<string, unknown>,
): Promise<McpToolResult> {
  if (!session.unifiedScene) return makeError('No active UnifiedSceneDoc to inspect. Create one via sakugra_scene or sakugra_eval first.');
  const f = typeof args.frame === 'number' ? args.frame : 0;
  const w = typeof args.width === 'number' ? args.width : session.unifiedScene.width;
  const h = typeof args.height === 'number' ? args.height : session.unifiedScene.height;
  const { scene, assets } = evalSceneAtFrame(session, f, w, h);
  const r = renderUnifiedScene(scene, { frame: f, width: w, height: h, assets, captureDebugOverlay: args.includeOverlayPng !== false });
  session.lastInspection = r.inspection;
  const cartSpec = STYLE_CARTRIDGE_BY_ID[r.cartridgeId];
  const usesCartGround = !scene.style.bypassCartridge && !scene.style.characterOnly && !(scene.style.maskPartIds && scene.style.maskPartIds.length > 0);
  const bgHex = usesCartGround && cartSpec ? `#${cartSpec.bgHex}` : (scene.backgroundHex ?? (cartSpec ? `#${cartSpec.bgHex}` : '#141311'));
  const gate10 = auditVisualReadabilityGate10({
    width: r.width,
    height: r.height,
    rgba: r.finalRgba,
    bgHex,
    vibeProfile: vibeProfileFor(r.cartridgeId),
  });
  const pngs: Uint8Array[] = [];
  let overlayMediaId: string | undefined;
  if (r.debugOverlayRgba) {
    const ovPng = encodePng(r.width, r.height, r.debugOverlayRgba);
    overlayMediaId = registerSessionMedia(session.id, {
      tool: 'sakugra_inspect', mimeType: 'image/png', bytes: ovPng, passName: 'debug_overlay', label: `Spatial Debug F${f}`,
    }).mediaId;
    pngs.push(ovPng);
  }
  const visCount = r.inspection.nodes.filter((n) => n.visible).length;
  return okWithImages(
    `Spatial Inspection F${f}: ${visCount}/${r.inspection.nodes.length} nodes visible, negSpace=${r.inspection.negativeSpacePct}%, collisions=${r.inspection.collisions.length}, Gate 10=${gate10.status}. Warnings: ${r.inspection.warnings.join(' | ') || 'none'}.`,
    {
      kind: 'inspect', ok: true, sessionId: session.id, inspection: r.inspection, gate10, overlayMediaId, ai_generated_pixels: 0,
    },
    pngs,
  );
}

export async function handleV4AudioTool(
  session: HumanSession,
  args: Record<string, unknown>,
  ctx: ToolCallContext,
): Promise<McpToolResult> {
  const sessionId = session.id;
  const action = String(args.action ?? 'compose');
  if (action === 'pull_sheet') {
    const specs = Array.isArray(args.specs) ? (args.specs as AssetPullSpec[]) : [];
    const sheet = buildAssetPullSheet(specs);
    return okWithImages(`Audio/Asset pull sheet: ${sheet.ok ? 'PASS' : 'BLOCKED'} (${sheet.stagingPct}% vault staged).`, {
      kind: 'audio_pull_sheet', ok: true, sessionId, sheet, ai_generated_samples: 0,
    });
  }
  if (action === 'soundfont_render') {
    const probe = probeSoundfontRenderers();
    const notes = Array.isArray(args.notes) ? (args.notes as SoundfontNoteEvent[]) : [
      { midi: 60, startSec: 0, durationSec: 0.5, velocity: 92 },
      { midi: 64, startSec: 0.4, durationSec: 0.5, velocity: 88 },
      { midi: 67, startSec: 0.8, durationSec: 0.8, velocity: 96 },
    ];
    if (!probe.fluidsynth || !probe.defaultSf2) {
      return okWithImages('FluidSynth or default .sf2 not found on host; returning probe status.', { kind: 'audio_soundfont', ok: false, probe, ai_generated_samples: 0 });
    }
    const outDir = resolve(ctx.exportRoot ?? join(process.cwd(), 'out', 'audio'));
    mkdirSync(outDir, { recursive: true });
    const outWav = typeof args.outPath === 'string'
      ? (safeWorkspaceFile(args.outPath, ctx) ?? join(outDir, `sf_${sessionId}.wav`))
      : join(outDir, `sf_${sessionId}_${Date.now().toString(36)}.wav`);
    const res = renderMidiViaSoundfont({
      notes, outWavPath: outWav,
      bpm: typeof args.bpm === 'number' ? args.bpm : 120,
      program: typeof args.program === 'number' ? args.program : 0,
    });
    return okWithImages(res.ok ? `Rendered SoundFont WAV (${res.bytes} B, 0 AI samples) -> ${outWav}` : `SoundFont render failed: ${res.error}`, {
      kind: 'audio_soundfont', sessionId, ...res,
    });
  }
  if (action === 'compose') {
    const res = await dispatchMcpMusicTool('sakugra_compose_score', {
      arc: typeof args.arc === 'string' ? args.arc : 'ink dries, breath held, bell breaks',
      ...(typeof args.mood === 'string' ? { mood: args.mood } : {}),
      ...(typeof args.sonicCartridge === 'string' ? { sonicCartridge: args.sonicCartridge } : {}),
      ...(args.snapToPicture !== undefined ? { snapToPicture: args.snapToPicture } : {}),
      durationFrames: typeof args.durationFrames === 'number' ? args.durationFrames : (session.unifiedScene?.durationFrames ?? 900),
      seed: typeof args.seed === 'number' ? args.seed : 2718,
      sessionId,
    }, ctx);
    if (!res.isError && session.unifiedScene) {
      const bpm = typeof res.structured.bpm === 'number' ? res.structured.bpm : 120;
      const dropFrame = typeof res.structured.dropFrame === 'number' ? res.structured.dropFrame : undefined;
      const framesPerBeat = Math.max(1, Math.round((session.unifiedScene.fps * 60) / bpm));
      const beatFrames: number[] = [];
      for (let f = 0; f < session.unifiedScene.durationFrames; f += framesPerBeat) beatFrames.push(f);
      session.unifiedScene = { ...session.unifiedScene, audioSync: { bpm, beatFrames, dropFrame } };
    }
    return res;
  }
  if (action === 'arrange') {
    return await dispatchMcpMusicTool('sakugra_arrange_score', {
      ...(typeof args.scoreRef === 'string' ? { scoreRef: args.scoreRef } : {}),
      instruction: typeof args.instruction === 'string' ? args.instruction : 'more air',
      sessionId,
    }, ctx);
  }
  if (action === 'render') {
    return await dispatchMcpMusicTool('sakugra_render_audio', {
      ...(typeof args.scoreRef === 'string' ? { scoreRef: args.scoreRef } : {}),
      sessionId,
    }, ctx);
  }
  if (action === 'gate9_plate') {
    if (typeof args.wavRelPath !== 'string') {
      const music = (session as unknown as { music?: { activeRenderRef?: string } }).music;
      const cached = music?.activeRenderRef ? getCachedMusicRender(sessionId, music.activeRenderRef) : null;
      if (cached?.plateUri) {
        const platePath = cached.plateUri.replace(/^file:\/\//, '');
        if (existsSync(platePath)) {
          const png = new Uint8Array(readFileSync(platePath));
          registerSessionMedia(sessionId, { tool: 'sakugra_audio', mimeType: 'image/png', bytes: png, passName: 'gate9_plate', label: 'Gate 9 Sight Plate' });
          return okWithImages(
            `Gate 9 Acoustic Sight Plate ready for ${cached.ref} (0 AI samples) -> ${platePath}. Inspect by eye.`,
            { kind: 'audio_gate9_plate', ok: true, sessionId, renderRef: cached.ref, platePath, wavPath: cached.masterUri.replace(/^file:\/\//, ''), ai_generated_samples: 0 },
            [png],
          );
        }
      }
    }
    const { nativeHandlers } = await import('./nativeHandlers.ts');
    return await nativeHandlers.sakugra_motion_audio_plate(
      typeof args.wavRelPath === 'string' ? { wavRelPath: args.wavRelPath } : {},
      ctx,
    );
  }
  return makeError(`Unknown sakugra_audio action "${action}"`);
}
