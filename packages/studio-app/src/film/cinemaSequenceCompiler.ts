/**
 * Sakugra v4.1 Multi-Shot Cinema Sequencer Hybrid Shot Compiler (`cinemaSequenceCompiler.ts`).
 * Dispatches all 5 deterministic backends (`unified_scene`, `eval_script`, `blender_aov`, `rig_cloth`,
 * `proof_plate`) into a unified `CinemaRenderedPasses` RGBA + AOV (`Base Tone`, `Normals`, `Shadow`,
 * `partIds`, `depthRgba`, `clayRgba`) contract with Restraint Law, C2 cameras, signal coupling,
 * 7 transitions, and hybrid memory+disk Merkle caching.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CINEMA_MAX_ACCENT_CARTRIDGES, CINEMA_TRANSITION_DEFAULT_FRAMES, STYLE_CARTRIDGE_BY_ID,
  canonicalJson, clamp, drawGroteskTextRgba, drawVectorTextRgba, evalCinemaCameraTrack,
  hashCinemaSequenceDoc, hashCinemaSequenceShot, locateCinemaSequenceShot, measureGroteskText,
  measureVectorTextWidth, paintSdfRgba, renderSakugraDividersMarkRgba, resolveSequenceCartridgeCode,
  sha256Hex, utf8,
  type CinemaCameraTrack, type CinemaEvalScriptSource, type CinemaFrameRenderOpts,
  type CinemaInlineAssetRef, type CinemaProofPlateSource, type CinemaRenderedPasses,
  type CinemaSequenceDoc, type CinemaSequenceShot, type CinemaShotRendererFn,
  type CinemaUnifiedSceneSource, type EvaluatedCinemaSequenceCamera, type PosterRgb,
} from '@sakugra/contracts';
import {
  renderUnifiedScene, type UnifiedCameraSpec, type UnifiedLightSpec, type UnifiedMeshAssetData,
  type UnifiedSceneDoc, type UnifiedSceneNode, type UnifiedStyleSpec,
} from '@sakugra/pixel-renderer';
import { compileSdfPropRecipe, parseGlbMesh, parseObjMesh, type SdfPropRecipe } from '@sakugra/rig-core';
import { runSakugraEvalScript } from '../mcp/v4EvalSandbox.ts';
import {
  CinemaSequenceShotCache, applyAccentOpticPass, applyCinemaSequenceTransition, applySignalModToFrame,
  deriveShadowAndClayPasses, evalCinemaSignalModulation, extractPartIdsFromMaskRgba,
} from './cinemaSequenceTransitions.ts';
import { renderBlenderAovShotPasses, renderRigClothShotPasses, type CinemaBackendRenderCtx } from './cinemaSequenceRigBlender.ts';
import { FILM_COBALT, FILM_INK, FILM_PAPER, FILM_VERMILION } from './filmTimeline.ts';
import { renderReceiptCardFrame } from './receiptCardRender.ts';
import { renderShotPeelFrame, type ShotPeelPasses } from './shotPeel.ts';

export {
  CinemaSequenceShotCache, applyAccentOpticPass, applyCinemaSequenceTransition, evalCinemaSignalModulation,
} from './cinemaSequenceTransitions.ts';

const FILM_CREAM: PosterRgb = [0xef, 0xe9, 0xdc];
const ASSET_CACHE = new Map<string, UnifiedMeshAssetData>();
const SEAL_CACHE = new Map<number, Uint8Array>();

export interface CinemaSequenceCompiler {
  readonly renderFrame: (doc: CinemaSequenceDoc, frame: number, opts?: CinemaFrameRenderOpts) => Promise<CinemaRenderedPasses>;
  readonly renderShotFrames: (doc: CinemaSequenceDoc, shotIndex: number, opts?: CinemaFrameRenderOpts & { readonly frames?: readonly number[] }) => Promise<CinemaRenderedPasses[]>;
  readonly cache: CinemaSequenceShotCache;
}

function getSeal(size: number): Uint8Array {
  const s = clamp(Math.round(size), 16, 256);
  let hit = SEAL_CACHE.get(s);
  if (!hit) {
    const rgba = renderSakugraDividersMarkRgba(s).slice(), r2 = (s * 0.46) ** 2, c = s * 0.5;
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) if ((x + 0.5 - c) ** 2 + (y + 0.5 - c) ** 2 > r2) rgba[(y * s + x) * 4 + 3] = 0;
    SEAL_CACHE.set(s, (hit = rgba));
  }
  return hit;
}

function blitAlpha(dst: Uint8Array, dw: number, dh: number, src: Uint8Array, sw: number, sh: number, dx: number, dy: number): void {
  for (let y = 0; y < sh; y++) {
    const ty = dy + y; if (ty < 0 || ty >= dh) continue;
    for (let x = 0; x < sw; x++) {
      const tx = dx + x; if (tx < 0 || tx >= dw) continue;
      const so = (y * sw + x) * 4, sa = src[so + 3] / 255; if (sa <= 0) continue;
      const d = (ty * dw + tx) * 4;
      for (let c = 0; c < 3; c++) dst[d + c] = Math.round(dst[d + c] + (src[so + c] - dst[d + c]) * sa);
      dst[d + 3] = 255;
    }
  }
}

function blitFit(dst: Uint8Array, dw: number, dh: number, src: Uint8Array, sw: number, sh: number, rx: number, ry: number, rw: number, rh: number): void {
  for (let y = 0; y < rh; y++) {
    const ty = ry + y; if (ty < 0 || ty >= dh) continue;
    const sy = Math.min(sh - 1, Math.floor((y * sh) / Math.max(1, rh)));
    for (let x = 0; x < rw; x++) {
      const tx = rx + x; if (tx < 0 || tx >= dw) continue;
      const so = (sy * sw + Math.min(sw - 1, Math.floor((x * sw) / Math.max(1, rw)))) * 4, d = (ty * dw + tx) * 4;
      dst[d] = src[so]; dst[d + 1] = src[so + 1]; dst[d + 2] = src[so + 2]; dst[d + 3] = 255;
    }
  }
}

function fillRect(rgba: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, rgb: PosterRgb): void {
  const ax = Math.max(0, Math.round(x0)), ay = Math.max(0, Math.round(y0)), bx = Math.min(w, Math.round(x1)), by = Math.min(h, Math.round(y1));
  for (let y = ay; y < by; y++) for (let x = ax; x < bx; x++) { const o = (y * w + x) * 4; rgba[o] = rgb[0]; rgba[o + 1] = rgb[1]; rgba[o + 2] = rgb[2]; rgba[o + 3] = 255; }
}

const hairlineRect = (rgba: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, rgb: PosterRgb): void => {
  paintSdfRgba(rgba, w, h, x0 - 2, y0 - 2, x1 + 2, y1 + 2, (px, py) => Math.abs(Math.max(x0 - px, px - x1, y0 - py, py - y1)) - 0.5, rgb);
};

const fitGrotesk = (text: string, want: number, maxW: number): number => {
  const tw = measureGroteskText(text, { capHeightPx: want }).widthPx;
  return tw <= maxW ? want : Math.max(6, Math.floor((want * maxW) / Math.max(1, tw)));
};

function resolveShotStyle(shot: CinemaSequenceShot, take: 'A' | 'B') {
  const b = take === 'B' ? shot.takeB : undefined;
  const res = resolveSequenceCartridgeCode(b?.cartridgeId ?? shot.cartridgeId) ?? { id: 'dore_engraving', code: 'B06' };
  const accents = (shot.accentCartridgeIds ?? []).slice(0, CINEMA_MAX_ACCENT_CARTRIDGES).map((a) => resolveSequenceCartridgeCode(a)?.id).filter((x): x is string => Boolean(x));
  return {
    cartridgeId: res.id, cartridgeCode: res.code, accentCartridgeIds: accents,
    detail: clamp(b?.detail ?? shot.detail ?? 58, 0, 100), grit: clamp(b?.grit ?? shot.grit ?? 0, 0, 100),
    environmentMode: b?.environmentMode ?? shot.environmentMode, characterOnly: shot.characterOnly === true,
  };
}

function resolveShotCamera(shot: CinemaSequenceShot, localFrame: number, shotFrames: number, impulse: number): { camera: EvaluatedCinemaSequenceCamera; evalLocalFrame: number } {
  const track: CinemaCameraTrack = shot.camera ?? { keyframes: [{ frame: 0, pos: [0, 1.45, 4.1], target: [0, 0.85, 0], fovDeg: 42 }] };
  const hold = Math.max(0, Math.min(Math.max(0, shotFrames - 1), Math.round(track.settleHoldFrames ?? 0)));
  const camera = evalCinemaCameraTrack(track, localFrame, shotFrames, impulse);
  return { camera, evalLocalFrame: camera.inSettleHold ? Math.max(0, shotFrames - 1 - hold) : localFrame };
}

function compileInlineAssets(refs: readonly CinemaInlineAssetRef[] | undefined, opts?: CinemaFrameRenderOpts): Map<string, UnifiedMeshAssetData> {
  const map = new Map<string, UnifiedMeshAssetData>();
  if (!refs?.length) return map;
  for (const ref of refs) {
    const key = sha256Hex(utf8(canonicalJson(ref)));
    let asset = ASSET_CACHE.get(key) ?? null;
    if (!asset) {
      if (ref.kind === 'sdf_prop' && ref.sdfRecipe) {
        const raw = ref.sdfRecipe as Record<string, unknown>;
        const recipe: SdfPropRecipe = {
          id: typeof raw.id === 'string' ? raw.id : ref.assetId,
          resolution: (raw.resolution as SdfPropRecipe['resolution']) ?? 28,
          bounds: Array.isArray(raw.bounds) && raw.bounds.length === 2 ? (raw.bounds as SdfPropRecipe['bounds']) : [[-1, -1, -1], [1, 1, 1]],
          root: (raw.root as SdfPropRecipe['root']) ?? { op: 'rrect_prism', halfSize: [0.45, 0.45, 0.45], cornerRadius: 0.12, material: 2 },
          ...(typeof raw.creaseAngleDeg === 'number' ? { creaseAngleDeg: raw.creaseAngleDeg } : {}),
        };
        const c = compileSdfPropRecipe(recipe);
        asset = { id: ref.assetId, name: c.id, positions: Float32Array.from(c.positions), normals: Float32Array.from(c.normals), indices: Uint32Array.from(c.indices), partIds: Uint8Array.from(c.triMaterialIds) };
      } else if ((ref.kind === 'obj' || ref.kind === 'glb') && ref.path) {
        const found = [ref.path, ...(opts?.workDir ? [resolve(opts.workDir, ref.path)] : []), ...(opts?.repoRoot ? [resolve(opts.repoRoot, ref.path)] : [])].find((p) => existsSync(p));
        if (found) {
          const m = ref.kind === 'obj' ? parseObjMesh(readFileSync(found, 'utf8'), { name: ref.assetId }) : parseGlbMesh(new Uint8Array(readFileSync(found)), { name: ref.assetId });
          asset = { id: ref.assetId, name: m.name, positions: m.positions, normals: m.normals, uvs: m.uvs, vertexColors: m.vertexColors, baseToneTexture: m.baseToneTexture, indices: m.indices, partIds: m.partIds };
        }
      }
      if (asset) ASSET_CACHE.set(key, asset);
    }
    if (asset) map.set(ref.assetId, asset);
  }
  return map;
}

function defaultSculptNodes(seed: number): UnifiedSceneNode[] {
  return [
    { kind: 'primitive', id: 'pedestal', shape: 'box', pos: [0, 0.22, 0], size: [1.3, 0.44, 1.3], material: { baseToneHex: '#847E73', roughness: 0.7, partId: 1 } },
    { kind: 'primitive', id: 'totem_core', shape: 'prism', pos: [0, 1, 0], radius: 0.44, height: 1.15, segments: 6, motion: { spinDegPerSec: [0, 22, 0] }, material: { baseToneHex: (seed & 1) === 0 ? '#D8D1C4' : '#C9D2DC', roughness: 0.38, metallic: 0.25, partId: 2 } },
    { kind: 'primitive', id: 'crown_ring', shape: 'torus', pos: [0, 1.38, 0], radius: 0.62, innerRadius: 0.055, rotDeg: [66, 0, 15], motion: { spinDegPerSec: [0, -34, 14] }, material: { baseToneHex: '#D6361F', roughness: 0.32, metallic: 0.42, partId: 4 } },
  ];
}

function normalizeUnifiedDoc(raw: Record<string, unknown>, ctx: CinemaBackendRenderCtx, syncCam: boolean, injectDefault: boolean): UnifiedSceneDoc {
  const p = raw as Partial<UnifiedSceneDoc>;
  const baseLights: readonly UnifiedLightSpec[] = p.lights?.length ? p.lights : [
    { kind: 'directional', dir: [-0.45, 0.7, 0.58], colorHex: '#FFF6E8', intensity: 1.1 },
    { kind: 'rim', dir: [0.56, 0.36, -0.74], colorHex: '#92C2FF', intensity: 0.52 },
    { kind: 'ambient', colorHex: '#C8D0DC', intensity: 0.26 },
  ];
  const lights = baseLights.map((l) => l.kind === 'rim' && ctx.signalMod.rimLight !== 0 ? { ...l, intensity: Math.max(0.1, (l.intensity ?? 0.5) + ctx.signalMod.rimLight * 0.55) } : l);
  const camera: UnifiedCameraSpec = syncCam || !p.camera ? { pos: ctx.camera.pos, target: ctx.camera.target, up: ctx.camera.up, fovDeg: ctx.camera.fovDeg, rollDeg: ctx.camera.rollDeg } : p.camera;
  const rs = (p.style ?? {}) as Partial<UnifiedStyleSpec>;
  return {
    schema: 'sakugra.scene/4.0', id: typeof p.id === 'string' && p.id ? p.id : `seq_${ctx.shotId}`, title: p.title ?? ctx.shotId,
    width: ctx.width, height: ctx.height, fps: ctx.fps, durationFrames: ctx.shotFrames, seed: typeof p.seed === 'number' ? p.seed : ctx.seed,
    mode: p.mode ?? 'ship', backgroundHex: p.backgroundHex ?? '#141311',
    ...(p.skyHorizonHex ? { skyHorizonHex: p.skyHorizonHex } : {}), ...(p.groundGrid ? { groundGrid: p.groundGrid } : {}), ...(p.fog ? { fog: p.fog } : {}),
    camera, lights,
    style: {
      ...rs, cartridgeId: ctx.cartridgeId,
      detail: clamp(ctx.detail + ctx.signalMod.inkWeight * 12 + ctx.signalMod.halftoneEnergy * 10, 0, 100),
      grit: clamp(ctx.grit + ctx.signalMod.grit * 25, 0, 100),
      environmentMode: ctx.environmentMode ?? rs.environmentMode, characterOnly: ctx.characterOnly || rs.characterOnly === true,
    },
    nodes: p.nodes?.length ? p.nodes : injectDefault ? defaultSculptNodes(ctx.seed) : [],
    ...(p.audioSync ? { audioSync: p.audioSync } : {}),
  };
}

function finalizeUnified(
  doc: UnifiedSceneDoc, assets: ReadonlyMap<string, UnifiedMeshAssetData> | undefined,
  backend: 'unified_scene' | 'eval_script', ctx: CinemaBackendRenderCtx, evalFrame: number, evalLocal: number,
): CinemaRenderedPasses {
  const r = renderUnifiedScene(doc, { frame: evalLocal, width: ctx.width, height: ctx.height, assets, capturePasses: true });
  const partIds = extractPartIdsFromMaskRgba(r.partMaskRgba, r.depthRgba, ctx.width, ctx.height);
  const { shadowMask, clayRgba } = deriveShadowAndClayPasses(r.baseToneRgba, r.normalRgba, partIds, ctx.width, ctx.height);
  let finalRgba = applySignalModToFrame(r.finalRgba, r.normalRgba, partIds, ctx.width, ctx.height, evalFrame, ctx.seed, ctx.signalMod);
  const accents = ctx.accentCartridgeIds.slice(0, CINEMA_MAX_ACCENT_CARTRIDGES);
  for (const acc of accents) finalRgba = applyAccentOpticPass(finalRgba, { width: ctx.width, height: ctx.height, baseToneRgba: r.baseToneRgba, normalRgba: r.normalRgba, shadowMask, partIds }, acc, { frame: evalFrame, seed: ctx.seed, energy: Math.max(0.25, ctx.signalMod.rimLight + ctx.signalMod.bloom) });
  return {
    width: ctx.width, height: ctx.height, frame: ctx.frame, shotId: ctx.shotId, shotIndex: ctx.shotIndex,
    backend, cartridgeId: r.cartridgeId, cartridgeCode: ctx.cartridgeCode, accentCartridgeIds: accents,
    finalRgba, baseToneRgba: r.baseToneRgba, normalRgba: r.normalRgba, shadowMask, partIds,
    ...(r.depthRgba ? { depthRgba: r.depthRgba } : {}), clayRgba, shotMerkleHash: ctx.shotMerkleHash, cacheHit: false, ai_generated_pixels: 0,
  };
}

function renderEvalShot(source: CinemaEvalScriptSource, ctx: CinemaBackendRenderCtx, evalFrame: number, evalLocal: number, hasCam: boolean, opts?: CinemaFrameRenderOpts): CinemaRenderedPasses {
  const env = opts?.audioEnvelopes;
  const extraCtx = {
    camera: ctx.camera,
    audio: { subBass: env?.subBass?.[evalFrame] ?? 0, transient: env?.transient?.[evalFrame] ?? 0, rms: env?.rms?.[evalFrame] ?? 0, beatPhase: env?.beatPhase?.[evalFrame] ?? 0 },
    signals: ctx.signalMod, inSettleHold: ctx.camera.inSettleHold,
  };
  const stripped = source.code.replace(/^\s*export\s+(?=(?:function|const|let|var)\b)/gm, '');
  const wrapped = [
    `const __cinemaExtra = ${canonicalJson(extraCtx)};`,
    'const __inner = (function() {',
    '  const cinemaCamera = __cinemaExtra.camera, audioEnvelope = __cinemaExtra.audio, signalMod = __cinemaExtra.signals;',
    stripped,
    '  return { bf: typeof buildFrame === "function" ? buildFrame : null, res: typeof result !== "undefined" ? result : undefined };',
    '})();',
    'var buildFrame = __inner.bf ? function(t, f, c) { return __inner.bf(t, f, Object.assign({}, c, __cinemaExtra)); } : undefined;',
    'var result = __inner.res;',
  ].join('\n');
  const ev = runSakugraEvalScript({
    code: wrapped, seed: source.seed ?? ctx.seed, frame: evalLocal, width: ctx.width, height: ctx.height, fps: ctx.fps, durationFrames: ctx.shotFrames,
    baseScene: source.baseScene ? normalizeUnifiedDoc(source.baseScene, ctx, hasCam, false) : undefined,
  });
  return finalizeUnified(normalizeUnifiedDoc(ev.scene as unknown as Record<string, unknown>, ctx, hasCam && !source.code.includes('.camera('), ev.scene.nodes.length === 0), ev.createdAssets, 'eval_script', ctx, evalFrame, evalLocal);
}

// ------------------------------------------------------------------ Proof Plate Backend (4 Modes)

function shadowVisualRgba(shadowMask: Uint8Array, partIds: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let k = 0; k < w * h; k++) {
    const o = k * 4, v = partIds[k] ? shadowMask[k] / 255 : 1;
    for (let c = 0; c < 3; c++) out[o + c] = Math.round(FILM_INK[c] + (FILM_PAPER[c] - FILM_INK[c]) * v);
    out[o + 3] = 255;
  }
  return out;
}

function renderCopperplateCard(source: CinemaProofPlateSource, doc: CinemaSequenceDoc, w: number, h: number): Uint8Array {
  const rgba = new Uint8Array(w * h * 4), u = Math.min(w, h), m = Math.max(8, Math.round(u * 0.055)), gap = Math.max(3, Math.round(u * 0.012));
  fillRect(rgba, w, h, 0, 0, w, h, FILM_PAPER);
  fillRect(rgba, w, h, m + gap * 2, m + gap * 2, w - m - gap * 2, h - m - gap * 2, FILM_CREAM);
  hairlineRect(rgba, w, h, m, m, w - m, h - m, FILM_COBALT);
  hairlineRect(rgba, w, h, m + gap, m + gap, w - m - gap, h - m - gap, FILM_COBALT);
  const x0 = Math.round(m + gap * 2 + u * 0.05), colW = Math.max(40, Math.round(w - x0 * 2 - (source.showSeal !== false ? u * 0.22 : 0)));
  let y = Math.round(m + gap * 2 + u * 0.06);
  const badge = (source.badgeText ?? 'SAKUGRA // ZERO-AI ATELIER PLATE').toUpperCase(), sCap = Math.max(7, Math.round(u * 0.024));
  drawGroteskTextRgba(rgba, w, h, x0, y, badge, FILM_COBALT, { capHeightPx: fitGrotesk(badge, sCap, colW) });
  y += sCap + Math.round(u * 0.04);
  const title = source.title ?? doc.title, tCap = fitGrotesk(title, Math.round(u * 0.085), colW);
  drawGroteskTextRgba(rgba, w, h, x0, y, title, FILM_INK, { capHeightPx: tCap });
  y += tCap + Math.round(u * 0.03);
  fillRect(rgba, w, h, x0, y, x0 + colW, y + Math.max(2, Math.round(u * 0.005)), FILM_VERMILION);
  y += Math.round(u * 0.04);
  if (source.subtitle) { const sc = fitGrotesk(source.subtitle, Math.round(u * 0.042), colW); drawGroteskTextRgba(rgba, w, h, x0, y, source.subtitle, FILM_INK, { capHeightPx: sc }); y += sc + Math.round(u * 0.035); }
  const lCap = Math.max(7, Math.round(u * 0.032));
  for (const line of source.lines ?? []) { if (y + lCap > h - m - gap * 3) break; drawGroteskTextRgba(rgba, w, h, x0, y, line, FILM_INK, { capHeightPx: fitGrotesk(line, lCap, colW) }); y += lCap + Math.round(u * 0.025); }
  if (source.showSeal !== false) { const sz = clamp(Math.round(u * 0.24), 24, 160); blitAlpha(rgba, w, h, getSeal(sz), sz, sz, w - m - gap * 2 - sz - Math.round(u * 0.03), Math.round((h - sz) * 0.5)); }
  const fCap = Math.max(6, Math.round(u * 0.02));
  drawVectorTextRgba(rgba, w, h, x0, h - m - gap * 2 - fCap - 6, (source.footerText ?? `SHA-256 ${hashCinemaSequenceDoc(doc).slice(0, 16)} // AI PIXELS: 0`).toUpperCase(), FILM_COBALT, { capHeightPx: fCap, weightFrac: 0.14 });
  return rgba;
}

function renderExploded4Up(src: CinemaRenderedPasses, source: CinemaProofPlateSource, doc: CinemaSequenceDoc, w: number, h: number): Uint8Array {
  const rgba = new Uint8Array(w * h * 4), u = Math.min(w, h), pad = Math.max(6, Math.round(u * 0.025));
  const hdrH = Math.max(22, Math.round(h * 0.095)), ftrH = Math.max(16, Math.round(h * 0.06));
  const cellW = Math.max(16, Math.floor((w - pad * 3) / 2)), cellH = Math.max(16, Math.floor((h - hdrH - ftrH - pad * 3) / 2));
  const lblH = Math.max(12, Math.round(u * 0.036)), lblCap = Math.max(6, Math.round(lblH * 0.56)), tCap = Math.max(7, Math.min(16, Math.round(hdrH * 0.42)));
  fillRect(rgba, w, h, 0, 0, w, h, FILM_PAPER);
  hairlineRect(rgba, w, h, 3, 3, w - 4, h - 4, FILM_COBALT);
  drawVectorTextRgba(rgba, w, h, pad + 4, Math.round((hdrH - tCap) * 0.5), (source.title ?? `${doc.title} // 4-PASS AOV PROOF`).toUpperCase(), FILM_INK, { capHeightPx: tCap, weightFrac: 0.14 });
  if (source.showSeal !== false) { const ss = Math.max(16, hdrH - 6); blitAlpha(rgba, w, h, getSeal(ss), ss, ss, w - pad - ss, 3); }
  const panels: readonly [string, Uint8Array][] = [
    ['01 BASE TONE', src.baseToneRgba], ['02 NORMALS', src.normalRgba],
    ['03 SHADOW', shadowVisualRgba(src.shadowMask, src.partIds, src.width, src.height)], [`04 PRINT // ${src.cartridgeCode}`, src.finalRgba],
  ];
  panels.forEach(([label, buf], idx) => {
    const ox = pad + (idx % 2) * (cellW + pad), oy = hdrH + pad + Math.floor(idx / 2) * (cellH + pad);
    fillRect(rgba, w, h, ox, oy, ox + cellW, oy + cellH, FILM_CREAM);
    hairlineRect(rgba, w, h, ox, oy, ox + cellW, oy + cellH, FILM_COBALT);
    fillRect(rgba, w, h, ox + 1, oy + 1, ox + 5, oy + lblH, idx === 3 ? FILM_VERMILION : FILM_COBALT);
    drawVectorTextRgba(rgba, w, h, ox + 8, oy + Math.round((lblH - lblCap) * 0.5), label, FILM_INK, { capHeightPx: lblCap, weightFrac: 0.14 });
    blitFit(rgba, w, h, buf, src.width, src.height, ox + 2, oy + lblH + 1, Math.max(4, cellW - 4), Math.max(4, cellH - lblH - 3));
  });
  const fCap = Math.max(6, Math.min(11, Math.round(ftrH * 0.48)));
  drawVectorTextRgba(rgba, w, h, pad + 4, h - ftrH + Math.round((ftrH - fCap) * 0.5), (source.footerText ?? `ZERO-AI PROOF // SHA-256 ${sha256Hex(src.finalRgba).slice(0, 16)} // AI PIXELS: 0`).toUpperCase(), FILM_COBALT, { capHeightPx: fCap, weightFrac: 0.14 });
  return rgba;
}

async function renderProofShot(
  source: CinemaProofPlateSource, doc: CinemaSequenceDoc, shot: CinemaSequenceShot, ctx: CinemaBackendRenderCtx,
  evalFrame: number, evalLocal: number, renderOther: (f: number) => Promise<CinemaRenderedPasses>, visited: ReadonlySet<number>,
): Promise<CinemaRenderedPasses> {
  const w = ctx.width, h = ctx.height;
  let ref: CinemaRenderedPasses | null = null;
  if (source.sourceShotId) {
    const refIdx = doc.shots.findIndex((s) => s.id === source.sourceShotId);
    if (refIdx >= 0 && !visited.has(refIdx)) {
      const rs = doc.shots[refIdx], rf = rs.toFrame - rs.fromFrame + 1;
      ref = await renderOther(rs.fromFrame + clamp(Math.floor((evalLocal / Math.max(1, ctx.shotFrames)) * rf), 0, rf - 1));
    }
  }
  ref ??= finalizeUnified(normalizeUnifiedDoc(source.inlineScene ?? { id: `proof_${ctx.shotId}` }, ctx, false, true), undefined, 'unified_scene', ctx, evalFrame, evalLocal);

  let finalRgba: Uint8Array;
  if (source.mode === 'copperplate_card') {
    finalRgba = renderCopperplateCard(source, doc, w, h);
  } else if (source.mode === 'provenance_plate') {
    const card = renderReceiptCardFrame({
      spec: { fromFrame: shot.fromFrame, toFrame: shot.toFrame, title: source.title ?? doc.title, showHash: source.showSha256 !== false, showZeroAiBadge: source.showSeal !== false },
      width: w, height: h, frame: evalFrame, proofDigest: hashCinemaSequenceDoc(doc),
      cartridgeIds: doc.shots.map((s) => resolveSequenceCartridgeCode(s.cartridgeId)?.id ?? 'dore_engraving'),
      title: source.title ?? doc.title, ai_generated_pixels: 0,
    });
    finalRgba = card.image.rgba.slice();
    const u = Math.min(w, h);
    const bx = Math.round(u * 0.12), cap = Math.max(5, Math.round(u * 0.019)), by = h - Math.round(u * 0.095) - cap - 6;
    if (source.subtitle) {
      const sub = source.subtitle.toUpperCase(), sCap = Math.max(5, Math.round(u * 0.026));
      drawGroteskTextRgba(finalRgba, w, h, bx, by - sCap - Math.max(4, Math.round(u * 0.016)), sub, FILM_VERMILION, { capHeightPx: fitGrotesk(sub, sCap, Math.max(40, w - bx * 2 - Math.round(u * 0.18))) });
    }
    if (source.showC2pa !== false) {
      const tag = 'C2PA 2.1 CONTENT CREDENTIALS // ZERO-AI DETERMINISTIC';
      const tw = measureVectorTextWidth(tag, { capHeightPx: cap, weightFrac: 0.14 });
      if (tw + 12 < w - bx * 2) { fillRect(finalRgba, w, h, bx, by, bx + tw + 12, by + cap + 6, FILM_COBALT); drawVectorTextRgba(finalRgba, w, h, bx + 6, by + 3, tag, FILM_PAPER, { capHeightPx: cap, weightFrac: 0.14 }); }
    }
    if (source.showSeal !== false) { const ss = clamp(Math.round(u * 0.13), 20, 88); blitAlpha(finalRgba, w, h, getSeal(ss), ss, ss, w - Math.round(u * 0.085) - ss, h - Math.round(u * 0.085) - ss); }
  } else if (source.mode === 'exploded_4up') {
    finalRgba = renderExploded4Up(ref, source, doc, w, h);
  } else {
    const n = ref.width * ref.height, silBase = ref.baseToneRgba.slice();
    let anySub = false;
    for (let k = 0; k < n; k++) if (ref.partIds[k]) { anySub = true; break; }
    if (anySub) for (let k = 0; k < n; k++) silBase[k * 4 + 3] = ref.partIds[k] ? 255 : 0;
    const peelPasses: ShotPeelPasses = { width: ref.width, height: ref.height, baseToneRgba: silBase, normalRgba: ref.normalRgba, shadowMask: ref.shadowMask, partIds: ref.partIds, cartridgeRgba: ref.finalRgba };
    finalRgba = renderShotPeelFrame(peelPasses, { fromFrame: 0, toFrame: Math.max(1, ctx.shotFrames - 1), direction: source.peelDirection ?? 'rig_to_styled', wipeAxis: source.peelAxis ?? 'x', stages: ['cartridge', 'normals_shadow', 'base_tone', 'bare_rig'] }, evalLocal + 0.5, { marks: true }).rgba;
    if (source.title || source.badgeText) {
      const cap = Math.max(7, Math.min(14, Math.round(Math.min(w, h) * 0.032))), txt = (source.title ?? source.badgeText ?? 'AOV 4-PASS PEEL').toUpperCase();
      const tw = measureVectorTextWidth(txt, { capHeightPx: cap, weightFrac: 0.14 });
      fillRect(finalRgba, w, h, 8, 8, 20 + tw, 16 + cap, FILM_PAPER); hairlineRect(finalRgba, w, h, 8, 8, 20 + tw, 16 + cap, FILM_COBALT);
      drawVectorTextRgba(finalRgba, w, h, 14, 12, txt, FILM_INK, { capHeightPx: cap, weightFrac: 0.14 });
    }
    if (source.showSeal !== false) { const ss = clamp(Math.round(Math.min(w, h) * 0.12), 20, 72); blitAlpha(finalRgba, w, h, getSeal(ss), ss, ss, w - ss - 10, 10); }
  }
  let proofPartIds = ref.partIds;
  if (source.mode === 'copperplate_card' || source.mode === 'provenance_plate' || source.mode === 'exploded_4up') {
    proofPartIds = new Uint8Array(w * h);
    for (let k = 0; k < w * h; k++) {
      const o = k * 4, r = finalRgba[o], g = finalRgba[o + 1], b = finalRgba[o + 2];
      const dPaper = Math.abs(r - FILM_PAPER[0]) + Math.abs(g - FILM_PAPER[1]) + Math.abs(b - FILM_PAPER[2]);
      const dCream = Math.abs(r - FILM_CREAM[0]) + Math.abs(g - FILM_CREAM[1]) + Math.abs(b - FILM_CREAM[2]);
      proofPartIds[k] = Math.min(dPaper, dCream) > 28 ? 1 : 0;
    }
  }
  return {
    width: w, height: h, frame: ctx.frame, shotId: ctx.shotId, shotIndex: ctx.shotIndex,
    backend: 'proof_plate', cartridgeId: ctx.cartridgeId, cartridgeCode: ctx.cartridgeCode, accentCartridgeIds: ctx.accentCartridgeIds,
    finalRgba, baseToneRgba: ref.baseToneRgba, normalRgba: ref.normalRgba, shadowMask: ref.shadowMask, partIds: proofPartIds,
    ...(ref.depthRgba ? { depthRgba: ref.depthRgba } : {}), ...(ref.clayRgba ? { clayRgba: ref.clayRgba } : {}),
    shotMerkleHash: ctx.shotMerkleHash, cacheHit: false, ai_generated_pixels: 0,
  };
}

/** Create a stateful cinema sequence compiler backed by memory (`FilmShotCache`) and optional disk Merkle cache. */
export function createCinemaSequenceCompiler(cache: CinemaSequenceShotCache = new CinemaSequenceShotCache()): CinemaSequenceCompiler {
  async function renderInternal(doc: CinemaSequenceDoc, frame: number, opts: CinemaFrameRenderOpts | undefined, visited: ReadonlySet<number>): Promise<CinemaRenderedPasses> {
    const { shot, shotIndex, localFrame, shotFrames } = locateCinemaSequenceShot(doc, frame);
    const width = Math.max(64, Math.round(opts?.width ?? doc.width)), height = Math.max(64, Math.round(opts?.height ?? doc.height));
    const take: 'A' | 'B' = opts?.take === 'B' ? 'B' : 'A';
    const shotHash = hashCinemaSequenceShot(doc, shotIndex, { width, height, take, audioEnvelopes: opts?.audioEnvelopes });
    const cached = cache.getFrame(shotHash, localFrame, opts?.cacheDir);
    if (cached) return cached.frame === frame ? cached : { ...cached, frame, cacheHit: true };

    const style = resolveShotStyle(shot, take);
    const probeCam = resolveShotCamera(shot, localFrame, shotFrames, 0), evalFrame = shot.fromFrame + probeCam.evalLocalFrame;
    const signalMod = evalCinemaSignalModulation(doc, shot.id, evalFrame, probeCam.camera.inSettleHold, opts?.audioEnvelopes);
    const { camera, evalLocalFrame } = resolveShotCamera(shot, localFrame, shotFrames, signalMod.cameraImpulse);
    const shotSeed = (doc.seed ^ Math.imul(shotIndex + 1, 2654435761)) >>> 0;
    const ctx: CinemaBackendRenderCtx = {
      width, height, frame, localFrame: evalLocalFrame, shotFrames, fps: doc.fps, seed: shotSeed, shotId: shot.id, shotIndex,
      cartridgeId: STYLE_CARTRIDGE_BY_ID[style.cartridgeId]?.id ?? style.cartridgeId, cartridgeCode: style.cartridgeCode,
      accentCartridgeIds: style.accentCartridgeIds, detail: style.detail, grit: style.grit, environmentMode: style.environmentMode,
      characterOnly: style.characterOnly, camera, signalMod, shotMerkleHash: shotHash, workDir: opts?.workDir, repoRoot: opts?.repoRoot,
    };

    const nextVisited = new Set(visited); nextVisited.add(shotIndex);
    let incoming: CinemaRenderedPasses;
    switch (shot.source.backend) {
      case 'unified_scene': incoming = finalizeUnified(normalizeUnifiedDoc(shot.source.scene, ctx, Boolean(shot.camera) && shot.source.syncCameraTrack !== false, true), compileInlineAssets(shot.source.assets, opts), 'unified_scene', ctx, evalFrame, evalLocalFrame); break;
      case 'eval_script': incoming = renderEvalShot(shot.source, ctx, evalFrame, evalLocalFrame, Boolean(shot.camera), opts); break;
      case 'blender_aov': incoming = renderBlenderAovShotPasses(shot.source, ctx); break;
      case 'rig_cloth': incoming = renderRigClothShotPasses(shot.source, ctx); break;
      case 'proof_plate': incoming = await renderProofShot(shot.source, doc, shot, ctx, evalFrame, evalLocalFrame, (f) => renderInternal(doc, f, opts, nextVisited), nextVisited); break;
    }

    let finalPasses = incoming;
    if (shotIndex > 0 && shot.transition.kind !== 'HARD_CUT') {
      const transWin = Math.min(shotFrames, Math.max(0, Math.round(shot.transition.durationFrames ?? CINEMA_TRANSITION_DEFAULT_FRAMES[shot.transition.kind])));
      if (localFrame < transWin) {
        const outgoing = shot.transition.outgoingBlend !== false && !nextVisited.has(shotIndex - 1) ? await renderInternal(doc, doc.shots[shotIndex - 1].toFrame, opts, nextVisited) : undefined;
        finalPasses = applyCinemaSequenceTransition(incoming, outgoing, shot.transition, localFrame, shotSeed);
      }
    }
    cache.setFrame(shotHash, localFrame, finalPasses, opts?.cacheDir);
    return { ...finalPasses, cacheHit: false };
  }

  const renderFrame = (doc: CinemaSequenceDoc, frame: number, opts?: CinemaFrameRenderOpts) => renderInternal(doc, frame, opts, new Set<number>());
  const renderShotFrames = async (doc: CinemaSequenceDoc, shotIndex: number, opts?: CinemaFrameRenderOpts & { readonly frames?: readonly number[] }): Promise<CinemaRenderedPasses[]> => {
    if (!Number.isInteger(shotIndex) || shotIndex < 0 || shotIndex >= doc.shots.length) throw new RangeError(`renderShotFrames: shotIndex ${shotIndex} out of range`);
    const shot = doc.shots[shotIndex];
    const list = opts?.frames ? opts.frames.map((f) => clamp(Math.round(f), shot.fromFrame, shot.toFrame)) : Array.from({ length: shot.toFrame - shot.fromFrame + 1 }, (_, i) => shot.fromFrame + i);
    const out: CinemaRenderedPasses[] = [];
    for (const f of list) out.push(await renderFrame(doc, f, opts));
    return out;
  };
  return { renderFrame, renderShotFrames, cache };
}

/** Render one deterministic 60 fps frame from any `CinemaSequenceDoc` across all 5 backends. */
export const renderCinemaSequenceFrame: CinemaShotRendererFn = async (doc, frame, opts) =>
  createCinemaSequenceCompiler(new CinemaSequenceShotCache({ cacheDir: opts?.cacheDir })).renderFrame(doc, frame, opts);
