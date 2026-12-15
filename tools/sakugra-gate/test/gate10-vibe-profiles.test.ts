import { describe, expect, it } from 'vitest';
import {
  GATE10_VIBE_PROFILES,
  GATE10_VIBE_PROFILE_IDS,
  auditVisualReadabilityGate10,
  resolveGate10VibeProfile,
} from '../src/gate10Readability.ts';
import {
  approveWorkflowStage,
  createInitialWorkflowState,
  inferWorkflowKindFromIdea,
  validateSketchDocument,
  validateWorkflowStageState,
} from '@sakugra/contracts';

function makePlate(
  width: number,
  height: number,
  grainRate: number,
  fgRgb: [number, number, number] = [215, 224, 196],
  bgRgb: [number, number, number] = [18, 22, 18],
): { rgba: Uint8Array; mask: Uint8Array } {
  const rgba = new Uint8Array(width * height * 4);
  const mask = new Uint8Array(width * height);
  const x0 = Math.floor(width * 0.3);
  const x1 = Math.floor(width * 0.7);
  const y0 = Math.floor(height * 0.25);
  const y1 = Math.floor(height * 0.75);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      const inside = x >= x0 && x < x1 && y >= y0 && y < y1;
      mask[i] = inside ? 1 : 0;
      let r = inside ? fgRgb[0] : bgRgb[0];
      let g = inside ? fgRgb[1] : bgRgb[1];
      let b = inside ? fgRgb[2] : bgRgb[2];
      // Deterministic controlled interior analog grain
      const h = ((x * 73856093) ^ (y * 19349663)) >>> 0;
      if (inside && (h % 1000) / 1000 < grainRate) {
        r = Math.max(0, r - 95);
        g = Math.max(0, g - 80);
        b = Math.max(0, b - 95);
      }
      rgba[o] = r;
      rgba[o + 1] = g;
      rgba[o + 2] = b;
      rgba[o + 3] = 255;
    }
  }
  return { rgba, mask };
}

describe('Gate 10 vibe profiles & Phase 0 workflow/sketch contracts', () => {
  it('registers all 5 MIT-safe vibe profiles cleanly', () => {
    expect(GATE10_VIBE_PROFILE_IDS).toHaveLength(5);
    for (const id of GATE10_VIBE_PROFILE_IDS) {
      const spec = resolveGate10VibeProfile(id);
      expect(spec?.id).toBe(id);
      expect(GATE10_VIBE_PROFILES[id].thresholds.minNegativeSpacePct).toBeGreaterThanOrEqual(18);
    }
  });

  it('allows intentional analog grain under analog_grit while clean_technical flags excessive speckle', () => {
    const { rgba, mask } = makePlate(96, 96, 0.08);
    const cleanRep = auditVisualReadabilityGate10({ width: 96, height: 96, rgba, subjectMask: mask, vibeProfile: 'clean_technical' });
    const gritRep = auditVisualReadabilityGate10({ width: 96, height: 96, rgba, subjectMask: mask, vibeProfile: 'analog_grit' });
    expect(cleanRep.backfaceOrSaltPepperBleedScore).toBeGreaterThan(0.035);
    expect(cleanRep.status).toBe('fail');
    expect(gritRep.status).toBe('pass');
  });

  it('still fails hard technical regressions (zero separation and temporal luma pop) under analog_grit', () => {
    const { rgba, mask } = makePlate(64, 64, 0.01, [20, 22, 20], [18, 22, 18]);
    const mudRep = auditVisualReadabilityGate10({ width: 64, height: 64, rgba, subjectMask: mask, vibeProfile: 'analog_grit' });
    expect(mudRep.status).toBe('fail');
    expect(mudRep.failures.some((f) => f.includes('LOW_FG_BG_SEPARATION'))).toBe(true);

    const frame0 = makePlate(64, 64, 0.01, [90, 90, 90], [18, 22, 18]);
    const frame1 = makePlate(64, 64, 0.01, [250, 250, 250], [190, 190, 190]);
    const popRep = auditVisualReadabilityGate10({
      width: 64,
      height: 64,
      frames: [frame0.rgba, frame1.rgba],
      subjectMask: frame0.mask,
      vibeProfile: 'analog_grit',
    });
    expect(popRep.status).toBe('fail');
    expect(popRep.failures.some((f) => f.includes('TEMPORAL_LUMA_POP'))).toBe(true);
  });

  it('advances and validates WorkflowStageState and SketchDocument deterministically', () => {
    expect(inferWorkflowKindFromIdea('60fps beat drop music reel')).toBe('motion_reel');
    expect(inferWorkflowKindFromIdea('8-dir walk cycle sprite sheet')).toBe('sprite_sheet');
    expect(inferWorkflowKindFromIdea('rough tablet sketch silhouette lift')).toBe('sketch_lift');
    expect(inferWorkflowKindFromIdea('bold brutalist exhibition poster')).toBe('still_poster');

    const init = createInitialWorkflowState('motion_reel', {
      candidates: [
        { id: 'A', label: 'Faithful', cartridgeId: 'dore_engraving', summary: 'Primary' },
        { id: 'B', label: 'Wildcard', cartridgeId: 'sobel_ascii', summary: 'Counter-pitch' },
      ],
      grit: 72,
    });
    const after1 = approveWorkflowStage(init, { pick: 'B' });
    expect(after1.activeStageIndex).toBe(1);
    expect(after1.selectedCandidate).toBe('B');
    expect(after1.lockedStages).toEqual(['mood_and_beat']);
    expect(validateWorkflowStageState(after1)?.grit).toBe(72);

    const doc = validateSketchDocument({
      width: 320,
      height: 240,
      craftAssist: 80,
      symmetryX: true,
      guideMode: 'head_loomis',
      strokes: [{ id: 's1', layer: 'silhouette', closed: true, widthPx: 5, points: [{ x: 0.4, y: 0.2, pressure: 0.8, tMs: 0 }, { x: 0.6, y: 0.7, pressure: 0.9, tMs: 16 }] }],
    });
    expect(doc?.strokes).toHaveLength(1);
    expect(doc?.symmetryX).toBe(true);
  });
});
