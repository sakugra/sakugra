/**
 * Deterministic CPU proof renderer for the 7 plain-English Sakugra human verbs.
 * Split from `humanMcpVerbs.ts` so every source module stays cleanly under 35 KB.
 */
import {
  STYLE_CARTRIDGE_BY_ID,
  createProvenanceReceipt,
  decodePng,
  encodePng,
  sha256Hex,
  verifyProvenanceReceipt,
} from '@sakugra/contracts';
import {
  applyCompanionEnvRgbTint,
  applyDetailToCartridgePlate,
  applyStyleCartridgeToGbuffer,
  gradePlateForDetail,
  liftSketchToGbuffer,
} from '@sakugra/pixel-renderer';
import {
  inferSubjectBriefFromIdea,
  renderBriefSubjectGbuffer,
  type SubjectBriefSpec,
} from '@sakugra/rig-core';
import { composeSakugraPoster } from './composePoster.ts';
import { isGroundedArchetype, renderGroundedArchetypeProof } from './director/narrativeStageProofs.ts';
import { curatePosterArgs } from './director/restraintGuard.ts';
import type { HumanSession } from './humanSessionStore.ts';
import { renderCartridgePreview } from './mcpPreviewSprites.ts';

export const HUMAN_ASPECTS: Readonly<Record<string, readonly [number, number]>> = {
  '9:16': [540, 960],
  '16:9': [960, 540],
  '1:1': [720, 720],
  '4:3': [800, 600],
};

export interface HumanProof {
  png: Uint8Array;
  width: number;
  height: number;
  rgba: Uint8Array;
  sha256: string;
  receipt: ReturnType<typeof createProvenanceReceipt>;
  verified: boolean;
}

const noise = (x: number, y: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5;
};

/** Deterministic CPU proof with the session's sketch, sprite, posed subject or library plate. */
export async function renderHumanProof(
  session: HumanSession,
  cartridgeId: string,
  subject: string | SubjectBriefSpec | null = session.subject,
  frame?: number,
): Promise<HumanProof> {
  const cart = STYLE_CARTRIDGE_BY_ID[cartridgeId];
  if (!cart) throw new Error(`unknown style "${cartridgeId}"`);
  const s = session.store.get();
  let baseImg: { width: number; height: number; rgba: Uint8Array };
  let kernels: readonly string[];
  let baseOk: boolean;
  const hasLiftableSketch = Boolean(s.sketchDoc?.strokes.some((st) => st.layer === 'silhouette' || st.layer === 'crease'));
  if (hasLiftableSketch && s.sketchDoc && subject !== 'sprite') {
    const lifted = liftSketchToGbuffer(s.sketchDoc);
    const sunlitMask = new Uint8Array(lifted.shadowMask.length);
    for (let i = 0; i < sunlitMask.length; i++) sunlitMask[i] = 255 - lifted.shadowMask[i];
    const shaded = applyStyleCartridgeToGbuffer(
      cart.id,
      {
        width: lifted.width,
        height: lifted.height,
        diffuseRgba: lifted.diffuseRgba,
        normalRgba: lifted.normalRgba,
        partIds: lifted.partIds,
        shadowMask: sunlitMask,
      },
      { ground: true, grid: false, detail: s.detail, lightDir: [-0.45, 0.55, 0.7] },
    );
    baseImg = { width: lifted.width, height: lifted.height, rgba: shaded.rgba };
    kernels = ['pixel-renderer/sketchLift', `cartridge/${cart.kernel}`];
    baseOk = lifted.ai_generated_pixels === 0;
  } else if (subject === 'sprite') {
    const r = await renderCartridgePreview({ cartridgeId, subject: 'sprite' });
    if ('error' in r) throw new Error(r.error);
    [baseImg, kernels, baseOk] = [decodePng(r.png), (r.structured.receipt as { kernels: readonly string[] }).kernels, r.structured.verified === true];
  } else {
    const [width, height] = HUMAN_ASPECTS[session.aspect];
    const brief = s.sketchDoc ? null : (typeof subject === 'string' ? inferSubjectBriefFromIdea(subject) : subject)
      ?? inferSubjectBriefFromIdea(session.idea);
    if (brief) {
      const defaultFrame = brief.action === 'leap' ? 18 : brief.action === 'slash' ? 10 : 0;
      const posed = renderBriefSubjectGbuffer(brief, width, height, frame ?? defaultFrame);
      const shaded = applyStyleCartridgeToGbuffer(
        cart.id,
        { ...posed, diffuseRgba: posed.baseToneRgba, depth: posed.depthBuffer },
        { ground: true, grid: false, detail: s.detail, lightDir: [-0.45, 0.55, 0.7] },
      );
      baseImg = { width, height, rgba: shaded.rgba };
      kernels = ['rig-core/briefSubjectRig', `cartridge/${cart.kernel}`];
      baseOk = posed.ai_generated_pixels === 0;
    } else if (typeof subject === 'string' && isGroundedArchetype(subject)) {
      const grounded = renderGroundedArchetypeProof(subject, cart.id, width, height, cart.index * 1000 + s.detail);
      baseImg = { width: grounded.width, height: grounded.height, rgba: grounded.rgba };
      kernels = ['director/narrativeStageProofs', `cartridge/${cart.kernel}`];
      baseOk = true;
    } else {
      const posterSubject = typeof subject === 'string' && subject;
      const p = await composeSakugraPoster(curatePosterArgs({ cartridgeId, width, height, ...(posterSubject ? { subject: posterSubject } : {}) }).args);
      [baseImg, kernels, baseOk] = [decodePng(p.png), p.receipt.kernels, p.verified];
    }
  }
  const img = applyDetailToCartridgePlate(gradePlateForDetail(baseImg, s.detail), undefined, { detail: s.detail });
  const { width: w, height: h } = img;
  const rgba = new Uint8Array(w * h * 4);
  const bg = [img.rgba[0], img.rgba[1], img.rgba[2]];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sx = Math.floor((x - w / 2) / session.zoom + w / 2);
      const sy = Math.floor((y - h / 2) / session.zoom + h / 2);
      const k = sx >= 0 && sy >= 0 && sx < w && sy < h ? (sy * w + sx) * 4 : -1;
      const src: [number, number, number] = k < 0 ? [bg[0], bg[1], bg[2]] : [img.rgba[k], img.rgba[k + 1], img.rgba[k + 2]];
      const inside = Math.abs(src[0] - bg[0]) + Math.abs(src[1] - bg[1]) + Math.abs(src[2] - bg[2]) > 24;
      const c = applyCompanionEnvRgbTint(src, inside, s.environmentMode, y / h, (0.2126 * src[0] + 0.7152 * src[1] + 0.0722 * src[2]) / 255);
      const flare = session.warmFlare ? Math.max(0, 1 - Math.hypot((x - w) / w, y / h) * 1.4) : 0;
      const grain = noise(x, y) * s.grit * 0.4;
      const out = (y * w + x) * 4;
      for (let i = 0; i < 3; i++) rgba[out + i] = Math.max(0, Math.min(255, Math.round(c[i] + flare * [96, 44, 4][i] + grain)));
      rgba[out + 3] = 255;
    }
  }
  const png = encodePng(w, h, rgba);
  const sha256 = sha256Hex(png);
  const path = `human/${cartridgeId}.png`;
  const receipt = createProvenanceReceipt({
    bundleId: `sakugra-human-${cartridgeId}`,
    seed: cart.index * 1000 + s.detail,
    styleCartridges: [cartridgeId],
    kernels: [...kernels, 'pixel-renderer/gradePlateForDetail', 'studio-app/humanProofFinish'],
    assets: [{ path, bytes: png.byteLength, sha256, dimensions: [w, h], format: 'png' }],
  });
  const verified = baseOk && receipt.zero_ai_attestation.ai_generated_pixels === 0 && verifyProvenanceReceipt(receipt, { [path]: png }).length === 0;
  return { png, width: w, height: h, rgba, sha256, receipt, verified };
}
