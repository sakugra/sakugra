import { describe, expect, it } from 'vitest';
import { sha256Hex, type SakugaKeyposeKind } from '@sakugra/contracts';
import {
  bakeSakugaKeyposes8Dir,
  closePoseLoopSeamC1,
  extractSakugaKeyposes,
  LM,
  regularizeMonocularDepth,
  synthPoseLandmarkClip,
} from '../src/index.ts';

const VALID_KINDS = new Set<SakugaKeyposeKind>([
  'anticipation',
  'contact',
  'impact',
  'passing',
  'settle',
]);

describe('Wave 1D: monocular depth regularizer, C1 loop closer, Sakuga keypose extractor & 8-dir bridge', () => {
  it('regularizes +0.85 m monocular Z spikes, closes C1 loop seam, extracts 8 keyposes with 0 mm skate, and bakes 7x8 sheet after toggling', () => {
    const clip = synthPoseLandmarkClip({ frames: 90, fps: 60, kind: 'walk', cadenceHz: 1 });
    // Inject severe +0.85 m monocular Z excursions (and a Z-inversion spike) on distal & mid limbs.
    const spikeFrames = [14, 29, 45, 61, 76];
    for (const f of spikeFrames) {
      clip[f][LM.left_wrist][2] += 0.85;
      clip[f][LM.right_ankle][2] -= 0.85;
      clip[f][LM.left_elbow][2] += 0.65;
    }

    const reg = regularizeMonocularDepth(clip);
    expect(reg.frames).toHaveLength(90);
    expect(reg.maxDepthClampDelta).toBeGreaterThan(0.3);
    expect(reg.maxBoneLengthErrorPct).toBeLessThan(8);

    const extracted = extractSakugaKeyposes(clip, {
      targetKeys: 8,
      loopClip: true,
      fps: 60,
    });

    expect(extracted.regularizedFrames).toHaveLength(90);
    expect(extracted.maxDepthClampDelta).toBeGreaterThan(0.3);
    expect(extracted.summary.maxBoneLengthErrorPct).toBeLessThan(8);
    expect(extracted.keyposes).toHaveLength(8);

    for (let i = 0; i < extracted.keyposes.length; i++) {
      const k = extracted.keyposes[i];
      expect(k.keyIndex).toBe(i);
      expect(VALID_KINDS.has(k.kind)).toBe(true);
      expect([1, 2, 3]).toContain(k.holdWeight);
      expect(k.enabled).toBe(true);
      expect(Number.isFinite(k.salienceScore)).toBe(true);
      if (i > 0) expect(k.sourceFrame).toBeGreaterThan(extracted.keyposes[i - 1].sourceFrame);
    }

    expect(extracted.summary.loopClosed).toBe(true);
    expect(extracted.summary.loopSeamPositionDelta).toBeLessThan(0.02);
    expect(extracted.summary.loopSeamVelocityDelta).toBeLessThan(0.02);
    expect(extracted.summary.footSkateMm).toBeLessThan(0.5);
    expect(extracted.summary.totalInputFrames).toBe(90);

    // Toggle one keypose disabled in Studio and bake 7-col x 8-row sheet deterministically.
    extracted.keyposes[3].enabled = false;
    const sheetA = bakeSakugaKeyposes8Dir(extracted, { cellSize: 48, cartridge: 'carved_linocut' });
    const sheetB = bakeSakugaKeyposes8Dir(extracted, { cellSize: 48, cartridge: 'carved_linocut' });

    expect(sheetA.cols).toBe(7);
    expect(sheetA.rows).toBe(8);
    expect(sheetA.width).toBe(7 * 48);
    expect(sheetA.height).toBe(8 * 48);
    expect(sheetA.frameIndices).toHaveLength(7);
    expect(sheetA.frameIndices).not.toContain(extracted.keyposes[3].sourceFrame);
    expect(sha256Hex(sheetA.rgba)).toBe(sha256Hex(sheetB.rgba));
  });

  it('prevents Z-inversion on multi-frame side-turn bursts and preserves bilateral symmetry', () => {
    const spin = synthPoseLandmarkClip({ frames: 64, fps: 60, kind: 'spin', turns: 1 });
    for (let f = 20; f <= 21; f++) {
      spin[f][LM.right_wrist][2] += 0.9;
      spin[f][LM.left_knee][2] -= 0.85;
    }
    const reg = regularizeMonocularDepth(spin, {
      maxForeshortenRatio: 0.98,
      bilateralSymmetryWeight: 0.95,
    });
    expect(reg.maxDepthClampDelta).toBeGreaterThan(0.5);
    expect(reg.maxBoneLengthErrorPct).toBeLessThan(8);
  });

  it('closes C1 seam position & velocity deltas on open non-cyclic clips and clamps targetKeys to 4..12', () => {
    const clip = synthPoseLandmarkClip({ frames: 75, fps: 60, kind: 'walk', cadenceHz: 1 });
    const closed = closePoseLoopSeamC1(clip, 10);
    expect(closed.frames).toHaveLength(75);
    expect(closed.seamPositionDelta).toBeLessThan(0.02);
    expect(closed.seamVelocityDelta).toBeLessThan(0.02);

    const low = extractSakugaKeyposes(clip, { targetKeys: 2, loopClip: false });
    expect(low.keyposes).toHaveLength(4);
    expect(low.summary.loopClosed).toBe(false);

    const high = extractSakugaKeyposes(clip, { targetKeys: 20, loopClip: false });
    expect(high.keyposes).toHaveLength(12);
    expect(high.keyposes.some((k) => k.kind === 'contact')).toBe(true);

    for (const k of high.keyposes) k.enabled = false;
    expect(() => bakeSakugaKeyposes8Dir(high)).toThrow(/enabled keypose/);
  });
});
