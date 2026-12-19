/**
 * Real Multi-Frame Animated Scene MP4 Exporter & C2PA v2-Compatible Content Credentials Manifest
 * (`v4ExportAndC2pa.ts`).
 *
 * Replaces static-still repeated MP4s with true frame-by-frame perspective animation rendering
 * for `UnifiedSceneDoc` and `sakugra_eval` `buildFrame(t, frame, ctx)` scripts, paired with
 * deterministic audio, optional `exactCpuProof` replay verification, and C2PA JSON-LD manifests.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  STYLE_CARTRIDGE_BY_ID,
  canonicalJson,
  createProvenanceReceipt,
  encodePng,
  sha256Hex,
  verifyProvenanceReceipt,
  type SakugraProvenanceReceipt,
} from '@sakugra/contracts';
import { createRgbaHardwareH264Stream } from '@sakugra/cinema-gpu/node';
import { encodeStereoWav16, synthesizeStarterBreakcoreStereo } from '@sakugra/mocap-bridge';
import {
  renderUnifiedScene,
  type UnifiedMeshAssetData,
  type UnifiedSceneDoc,
} from '@sakugra/pixel-renderer';
import { vibeProfileFor } from '../director/humanTasteTranslator.ts';
import type { HumanSession } from '../humanSessionStore.ts';
import { makeError, makeTextResult, type McpToolResult } from '../mcpToolsSpec.ts';
import { confine } from '../server/paths.ts';
import { auditVisualReadabilityGate10 } from './readabilityGate.ts';
import { runSakugraEvalScript } from './v4EvalSandbox.ts';
import { emitSessionEvent, registerSessionMedia } from './sessionRuntime.ts';

export interface C2paManifestOptions {
  readonly assetPath: string;
  readonly assetSha256: string;
  readonly mimeType: string;
  readonly title: string;
  readonly receipt: SakugraProvenanceReceipt;
  readonly scriptSha256?: string;
  readonly sceneSha256?: string;
  readonly exactCpuProofVerified?: boolean;
}

/** Build a deterministic C2PA v2-structured Content Credentials manifest attesting Zero-AI deterministic synthesis. */
export function buildC2paManifest(opts: C2paManifestOptions): Record<string, unknown> {
  const claimId = `urn:uuid:sakugra-${opts.assetSha256.slice(0, 8)}-${opts.assetSha256.slice(8, 12)}-4000-8000-${opts.assetSha256.slice(12, 24)}`;
  return {
    '@context': 'https://c2pa.org/specifications/specifications/2.1/specs/C2PA_Specification.html',
    manifest_format: 'sakugra.c2pa-jsonld/2.1',
    claim_generator: 'Sakugra Atelier v4.0 (Deterministic Zero-AI Engine)',
    instance_id: claimId,
    title: opts.title,
    format: opts.mimeType,
    assertions: [
      {
        label: 'c2pa.actions.v2',
        data: {
          actions: [
            {
              action: 'c2pa.created',
              softwareAgent: 'Sakugra Atelier Deterministic Renderer',
              digitalSourceType: 'http://cv.iptc.org/newscodes/digitalsourcetype/digitalCreation',
              parameters: {
                trainedAlgorithmicMedia: false,
                ai_generated_pixels: 0,
                ai_generated_samples: 0,
                deterministic_reproducible: true,
                style_cartridges: opts.receipt.style_cartridges,
                kernels: opts.receipt.kernels,
              },
            },
          ],
        },
      },
      {
        label: 'c2pa.hash.data',
        data: {
          alg: 'sha256',
          hash: opts.assetSha256,
          name: basename(opts.assetPath),
        },
      },
      {
        label: 'org.sakugra.deterministic_replay',
        data: {
          receipt_version: opts.receipt.receipt_version,
          schema_version: opts.receipt.schema_version,
          tree_sha256: opts.receipt.tree_sha256,
          seed: opts.receipt.seed,
          compute_mode: opts.receipt.compute_mode,
          ...(opts.sceneSha256 ? { scene_sha256: opts.sceneSha256 } : {}),
          ...(opts.scriptSha256 ? { script_sha256: opts.scriptSha256 } : {}),
          exact_cpu_proof_verified: opts.exactCpuProofVerified === true,
        },
      },
    ],
  };
}

export interface SceneMp4ExportOptions {
  readonly sessionId: string;
  readonly scene: UnifiedSceneDoc;
  readonly assets?: ReadonlyMap<string, UnifiedMeshAssetData>;
  readonly evalScript?: { readonly code: string; readonly sha256: string; readonly seed: number; readonly hasBuildFrame: boolean };
  readonly outPath: string;
  readonly width?: number;
  readonly height?: number;
  readonly fps?: number;
  readonly durationFrames?: number;
  readonly bpm?: number;
  readonly wavPath?: string;
  readonly exactCpuProof?: boolean;
}

/** Render a real multi-frame animated H.264 MP4 from a `UnifiedSceneDoc` or `sakugra_eval` script with SHA-256 + C2PA receipts. */
export async function renderUnifiedSceneMp4(opts: SceneMp4ExportOptions) {
  const width = ((opts.width ?? opts.scene.width) & ~1) || 640;
  const height = ((opts.height ?? opts.scene.height) & ~1) || 480;
  const fps = Math.max(1, Math.min(60, Math.round(opts.fps ?? opts.scene.fps ?? 30)));
  const totalFrames = Math.max(2, Math.min(1800, Math.round(opts.durationFrames ?? opts.scene.durationFrames ?? fps * 3)));
  const bpm = opts.bpm ?? opts.scene.audioSync?.bpm ?? 120;
  const sceneSha = sha256Hex(new TextEncoder().encode(canonicalJson(opts.scene)));

  const renderAt = (f: number): Uint8Array => {
    if (opts.evalScript?.hasBuildFrame) {
      const ev = runSakugraEvalScript({
        code: opts.evalScript.code,
        seed: opts.evalScript.seed,
        frame: f,
        width,
        height,
        fps,
        durationFrames: totalFrames,
        existingAssets: opts.assets,
      });
      const mergedAssets = new Map<string, UnifiedMeshAssetData>(opts.assets ?? []);
      for (const [k, v] of ev.createdAssets) mergedAssets.set(k, v);
      return renderUnifiedScene(ev.scene, { frame: f, width, height, assets: mergedAssets }).finalRgba;
    }
    return renderUnifiedScene(opts.scene, { frame: f, width, height, assets: opts.assets }).finalRgba;
  };

  const dir = dirname(opts.outPath);
  mkdirSync(dir, { recursive: true });
  const staging = mkdtempSync(join(dir, '.scene-mp4-'));
  const tmpWav = opts.wavPath ?? join(staging, 'bed.wav');
  const frameHashes: string[] = [];
  let firstFrameRgba: Uint8Array | null = null;
  let lastFrameRgba: Uint8Array | null = null;

  try {
    if (!opts.wavPath) {
      const pcm = synthesizeStarterBreakcoreStereo(totalFrames / fps, 44100, { seed: opts.scene.seed, bpm });
      writeFileSync(tmpWav, encodeStereoWav16(pcm.left, pcm.right, pcm.sampleRate));
    }
    const stream = createRgbaHardwareH264Stream({
      width, height, fps, outPath: opts.outPath, wavPath: tmpWav,
      encoder: 'libx264', inputPixelFormat: 'rgba', computeMode: 'cpu_exact',
    });
    try {
      for (let f = 0; f < totalFrames; f++) {
        const rgba = renderAt(f);
        frameHashes.push(sha256Hex(rgba));
        if (f === 0) firstFrameRgba = rgba;
        if (f === totalFrames - 1) lastFrameRgba = rgba;
        await stream.writeFrame(rgba);
        if (f === 0 || f === Math.floor(totalFrames / 2) || f === totalFrames - 1) {
          emitSessionEvent(opts.sessionId, {
            type: 'tool_progress',
            tool: 'sakugra_export',
            phase: 'encoding_mp4',
            progressPct: Math.round(((f + 1) / totalFrames) * 90),
            message: `Rendered animated frame ${f + 1}/${totalFrames} (${width}x${height} @ ${fps}fps)`,
          });
        }
      }
      await stream.finish();
    } catch (err) {
      stream.abort(err instanceof Error ? err : new Error(String(err)));
      throw err;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }

  let exactCpuProofVerified = false;
  if (opts.exactCpuProof) {
    const checkFrames = [0, Math.floor(totalFrames / 2), totalFrames - 1];
    exactCpuProofVerified = checkFrames.every((f) => sha256Hex(renderAt(f)) === frameHashes[f]);
    if (!exactCpuProofVerified) throw new Error('exactCpuProof failed: re-rendered frame hash diverged');
  }

  const mp4Bytes = new Uint8Array(readFileSync(opts.outPath));
  const mp4Sha = sha256Hex(mp4Bytes);
  const relPath = `scene/${basename(opts.outPath)}`;
  const uniqueFrameCount = new Set(frameHashes).size;
  const receipt = createProvenanceReceipt({
    bundleId: `sakugra-scene-mp4-${opts.scene.id}`,
    seed: opts.scene.seed,
    styleCartridges: [opts.scene.style.cartridgeId ?? 'dore_engraving'],
    kernels: [
      'pixel-renderer/unifiedSceneRenderer',
      ...(opts.evalScript ? [`studio-app/v4EvalSandbox:${opts.evalScript.sha256.slice(0, 12)}`] : []),
      'cinema-gpu/libx264_crf_bitexact',
    ],
    assets: [{ path: relPath, bytes: mp4Bytes.byteLength, sha256: mp4Sha, dimensions: [width, height], format: 'mp4' }],
    computeMode: 'cpu_exact',
    renderBackend: 'unified-scene-v4',
  });
  const verified = verifyProvenanceReceipt(receipt, { [relPath]: mp4Bytes }).length === 0;
  const c2pa = buildC2paManifest({
    assetPath: opts.outPath,
    assetSha256: mp4Sha,
    mimeType: 'video/mp4',
    title: opts.scene.title ?? opts.scene.id,
    receipt,
    sceneSha256: sceneSha,
    scriptSha256: opts.evalScript?.sha256,
    exactCpuProofVerified,
  });
  const c2paPath = `${opts.outPath}.c2pa.json`;
  writeFileSync(c2paPath, `${JSON.stringify(c2pa, null, 2)}\n`, 'utf8');

  if (mp4Bytes.byteLength <= 8 * 1024 * 1024) {
    registerSessionMedia(opts.sessionId, { tool: 'sakugra_export', mimeType: 'video/mp4', bytes: mp4Bytes, passName: 'video_mp4', label: `Animated MP4 (${totalFrames}f)` });
  }
  const thumbPng = firstFrameRgba ? encodePng(width, height, firstFrameRgba) : undefined;
  return {
    outPath: opts.outPath,
    c2paPath,
    sha256: mp4Sha,
    bytes: mp4Bytes.byteLength,
    width,
    height,
    fps,
    frames: totalFrames,
    uniqueFrameCount,
    hasRealMotion: uniqueFrameCount > 1,
    firstFrameSha256: frameHashes[0],
    lastFrameSha256: frameHashes[frameHashes.length - 1],
    exactCpuProofVerified,
    receipt,
    c2pa,
    verified,
    thumbPng,
    lastFrameRgba,
  };
}

/** Export a session's `UnifiedSceneDoc` as PNG or real multi-frame animated MP4 with SHA-256 + C2PA manifests. */
export async function exportUnifiedSessionPiece(opts: {
  session: HumanSession;
  format: 'png' | 'mp4';
  args: Record<string, unknown>;
  root: string;
  name: string;
  receiptMode: 'standard' | 'social-safe';
  profile: 'master' | 'social';
}): Promise<McpToolResult> {
  const { session, format, args, root, name, receiptMode, profile } = opts;
  const scene = session.unifiedScene!;
  const approved = session.store.get().workflowState.status === 'locked';
  const cartId = scene.style.cartridgeId ?? 'dore_engraving';
  const vibeProfile = vibeProfileFor(cartId);
  const usesCartGround = !scene.style.bypassCartridge && !scene.style.characterOnly && !(scene.style.maskPartIds && scene.style.maskPartIds.length > 0);
  const bgHex = usesCartGround && STYLE_CARTRIDGE_BY_ID[cartId] ? `#${STYLE_CARTRIDGE_BY_ID[cartId].bgHex}` : (scene.backgroundHex ?? '#141311');

  if (format === 'mp4') {
    const fps = typeof args.fps === 'number' ? args.fps : scene.fps;
    const durFrames = typeof args.durationSec === 'number' ? Math.max(2, Math.round(args.durationSec * fps)) : scene.durationFrames;
    const outPath = confine(root, `_human/${name}.mp4`);
    const v = await renderUnifiedSceneMp4({
      sessionId: session.id,
      scene,
      assets: session.sceneAssets,
      evalScript: session.evalScript,
      outPath,
      width: typeof args.width === 'number' ? args.width : scene.width,
      height: typeof args.height === 'number' ? args.height : scene.height,
      fps,
      durationFrames: durFrames,
      bpm: typeof args.bpm === 'number' ? args.bpm : undefined,
      exactCpuProof: args.exactCpuProof === true,
    });
    writeFileSync(confine(root, `_human/${name}.mp4.receipt.json`), `${JSON.stringify(v.receipt, null, 2)}\n`);
    const gate = v.lastFrameRgba
      ? auditVisualReadabilityGate10({ width: v.width, height: v.height, rgba: v.lastFrameRgba, bgHex, vibeProfile })
      : null;
    const structured: Record<string, unknown> = {
      kind: 'export', ok: v.verified, sessionId: session.id, format, cartridgeId: cartId, ai_generated_pixels: 0,
      allStagesApproved: approved, receiptMode, profile, path: v.outPath, c2paPath: v.c2paPath,
      sha256: v.sha256, bytes: v.bytes, width: v.width, height: v.height, fps: v.fps, frames: v.frames,
      uniqueFrameCount: v.uniqueFrameCount, hasRealMotion: v.hasRealMotion,
      exactCpuProof: args.exactCpuProof === true ? v.exactCpuProofVerified : undefined,
      exactCpuProofVerified: v.exactCpuProofVerified, verified: v.verified, receipt: v.receipt, c2pa: v.c2pa,
      ...(gate ? { gate10: { status: gate.status, vibeProfile, subjectMaskedNegativeSpacePct: gate.subjectMaskedNegativeSpacePct } } : {}),
    };
    return makeTextResult(
      structured,
      `Exported real animated ${v.frames}-frame (${v.uniqueFrameCount} unique frames) ${v.width}x${v.height} @ ${v.fps}fps MP4 -> ${v.outPath} + C2PA manifest ${v.c2paPath}. Zero AI pixels.${args.exactCpuProof ? ` Exact CPU proof verified: ${v.exactCpuProofVerified}.` : ''}`,
      v.thumbPng,
    );
  }

  const r = renderUnifiedScene(scene, { frame: 0, assets: session.sceneAssets });
  const png = encodePng(r.width, r.height, r.finalRgba);
  const sha = sha256Hex(png);
  const exact = args.exactCpuProof === true
    ? sha256Hex(encodePng(r.width, r.height, renderUnifiedScene(scene, { frame: 0, assets: session.sceneAssets }).finalRgba)) === sha
    : null;
  if (exact === false) return makeError('exactCpuProof failed: second unified scene render diverged');
  const file = confine(root, `_human/${name}.png`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, png);
  const receipt = createProvenanceReceipt({
    bundleId: `sakugra-scene-png-${scene.id}`,
    seed: scene.seed,
    styleCartridges: [r.cartridgeId],
    kernels: ['pixel-renderer/unifiedSceneRenderer'],
    assets: [{ path: `_human/${name}.png`, bytes: png.byteLength, sha256: sha, dimensions: [r.width, r.height], format: 'png' }],
  });
  const verified = verifyProvenanceReceipt(receipt, { [`_human/${name}.png`]: png }).length === 0;
  const c2pa = buildC2paManifest({
    assetPath: file, assetSha256: sha, mimeType: 'image/png', title: scene.title ?? scene.id,
    receipt, sceneSha256: sha256Hex(new TextEncoder().encode(canonicalJson(scene))),
    scriptSha256: session.evalScript?.sha256, exactCpuProofVerified: exact === true,
  });
  const c2paPath = `${file}.c2pa.json`;
  writeFileSync(confine(root, `_human/${name}.receipt.json`), `${JSON.stringify(receipt, null, 2)}\n`);
  writeFileSync(c2paPath, `${JSON.stringify(c2pa, null, 2)}\n`);
  const gate = auditVisualReadabilityGate10({ width: r.width, height: r.height, rgba: r.finalRgba, bgHex, vibeProfile });
  return makeTextResult(
    {
      kind: 'export', ok: verified, sessionId: session.id, format, cartridgeId: r.cartridgeId, ai_generated_pixels: 0,
      allStagesApproved: approved, receiptMode, profile, path: file, c2paPath, sha256: sha, verified, receipt, c2pa,
      ...(exact === null ? {} : { exactCpuProof: exact }),
      gate10: { status: gate.status, vibeProfile, subjectMaskedNegativeSpacePct: gate.subjectMaskedNegativeSpacePct },
    },
    `Saved deterministic scene PNG to ${file} + C2PA manifest ${c2paPath}. Zero AI pixels. Readability check: ${gate.status}.`,
    png,
  );
}
