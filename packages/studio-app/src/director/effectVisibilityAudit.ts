/**
 * Differential Effect-Obfuscation Detector (`effectVisibilityAudit.ts`).
 *
 * Audits post-quantization rendered RGBA frames against per-layer/accent ablation
 * frames (or G-buffer masks + effect parameter footprints) so enabled effects that
 * silently vanish (< 1.5% visible perceptual delta) due to dark basalt crush,
 * paper highlight clipping, coarse cell quantization, or camera frustum occlusion
 * are caught immediately with a 1-line parameter recovery fix.
 */
import { clamp } from '@sakugra/contracts';

export const MIN_VISIBLE_EFFECT_SHARE_PCT = 1.5;
/** Minimum per-pixel perceptual contrast (9/255 ≈ 3.53%) to register above 8-bit dither/quantization floor. */
export const PERCEPTUAL_PIXEL_JND_01 = 9 / 255;

export type EffectObfuscationCulprit =
  | 'dark_basalt_crush'
  | 'highlight_paper_clip'
  | 'coarse_cell_quantization'
  | 'camera_frustum_occluded';

export interface EffectAuditLayerSpec {
  readonly id: string;
  readonly enabled?: boolean;
  /** Rendered RGBA frame with ONLY this effect ablated (disabled). */
  readonly withoutEffectRgba?: Uint8Array;
  /** Optional screen-space footprint mask (`width * height`; `> 0` where effect was projected). */
  readonly footprintMask?: Uint8Array | Uint8ClampedArray | readonly number[];
  /** Optional G-buffer depth-occlusion mask (`width * height`; `> 0` where nearer geometry hides the effect). */
  readonly depthOccludedMask?: Uint8Array | Uint8ClampedArray | readonly number[];
  /** Optional effect cell quantization size in px (e.g. ASCII/halftone/quadtree cell size). */
  readonly cellQuantizationPx?: number;
  /** Optional effect parameter snapshot for tailored recovery suggestions. */
  readonly params?: Readonly<Record<string, number | string | boolean>>;
}

export interface EffectVisibilityAuditInput {
  readonly width: number;
  readonly height: number;
  /** Final rendered post-quantization RGBA frame (`width * height * 4`). */
  readonly withEffectsRgba: Uint8Array;
  /** Optional shared baseline RGBA frame with all audited effects disabled. */
  readonly baseWithoutEffectsRgba?: Uint8Array;
  /** Global cartridge/stage cell quantization size in px (1 = full resolution). */
  readonly cellQuantizationPx?: number;
  /** Minimum visible perceptual delta share percentage before flagging `OBFUSCATED_EFFECT` (default 1.5). */
  readonly minVisibleDeltaPct?: number;
  readonly effects: readonly EffectAuditLayerSpec[];
}

export interface EffectVisibilityLayerReport {
  readonly id: string;
  readonly enabled: boolean;
  readonly code: 'OK' | 'OBFUSCATED_EFFECT' | 'DISABLED';
  readonly obfuscated: boolean;
  /** 95th percentile Rec.709 luminance delta in `[0..1]` across the effect's active region (or full frame). */
  readonly deltaLumaP95: number;
  /** Percentage `[0..100]` of frame pixels with >= JND post-quantization perceptual change. */
  readonly visiblePixelSharePct: number;
  /** Mean absolute RGB channel delta in `[0..255]` across the frame. */
  readonly meanDeltaRgb: number;
  readonly culprit: EffectObfuscationCulprit | null;
  readonly recoverySuggestion: string | null;
}

export interface EffectVisibilityAuditReport {
  readonly pass: boolean;
  readonly obfuscatedCount: number;
  readonly layers: readonly EffectVisibilityLayerReport[];
  readonly findings: readonly string[];
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function luma01(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function percentile(values: number[], p01: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = clamp(Math.floor(p01 * (sorted.length - 1)), 0, sorted.length - 1);
  return sorted[idx];
}

/**
 * Estimate whether `rgba` exhibits coarse macro-cell / low-palette quantization
 * (e.g. 1-bit stipple, 2-drum risograph, or >= 4px mosaic/ASCII cells).
 */
function measureQuantizationCoarseness(
  rgba: Uint8Array,
  width: number,
  height: number,
  regionIndices: readonly number[],
): { uniqueSampledColors: number; macroBlockIdenticalRatio: number } {
  const colorSet = new Set<number>();
  const step = Math.max(1, Math.floor(regionIndices.length / 1024));
  for (let k = 0; k < regionIndices.length; k += step) {
    const o = regionIndices[k] * 4;
    // Quantize top 6 bits per channel to ignore 1-LSB rounding jitter
    const packed = ((rgba[o] >> 2) << 12) | ((rgba[o + 1] >> 2) << 6) | (rgba[o + 2] >> 2);
    colorSet.add(packed);
  }

  let pairs = 0;
  let exactMatches = 0;
  for (let y = 0; y + 1 < height; y += 2) {
    for (let x = 0; x + 1 < width; x += 2) {
      const a = (y * width + x) * 4;
      const b = (y * width + (x + 1)) * 4;
      const c = ((y + 1) * width + x) * 4;
      pairs += 2;
      if (rgba[a] === rgba[b] && rgba[a + 1] === rgba[b + 1] && rgba[a + 2] === rgba[b + 2]) exactMatches++;
      if (rgba[a] === rgba[c] && rgba[a + 1] === rgba[c + 1] && rgba[a + 2] === rgba[c + 2]) exactMatches++;
    }
  }
  return {
    uniqueSampledColors: colorSet.size,
    macroBlockIdenticalRatio: pairs > 0 ? exactMatches / pairs : 0,
  };
}

function recoveryForCulprit(id: string, culprit: EffectObfuscationCulprit): string {
  switch (culprit) {
    case 'dark_basalt_crush':
      return `Raise "${id}" exposure/key plane gain (+0.35) or lift shadow floor separation above #141311 dark basalt crush.`;
    case 'highlight_paper_clip':
      return `Switch "${id}" to contrasting vermilion (#D6361F) or cobalt (#1E3F73) ink drum separation instead of additive highlight clip on #F7F3EA rag.`;
    case 'coarse_cell_quantization':
      return `Raise detail >= 70 (finer cell pitch) or increase "${id}" local contrast above the cartridge quantization step width.`;
    case 'camera_frustum_occluded':
      return `Bring "${id}" emitter/plane inside the active camera frustum and pull Z-offset clear of foreground depth occluders.`;
  }
}

function diagnoseObfuscationCulprit(opts: {
  readonly layer: EffectAuditLayerSpec;
  readonly globalCellPx: number;
  readonly width: number;
  readonly height: number;
  readonly withEffectsRgba: Uint8Array;
  readonly unoccludedFootprintSharePct: number | null;
  readonly depthOccludedFraction: number;
  readonly nonzeroRawSharePct: number;
  readonly regionIndices: readonly number[];
  readonly regionMeanLuma: number;
}): EffectObfuscationCulprit {
  const {
    layer,
    globalCellPx,
    width,
    height,
    withEffectsRgba,
    unoccludedFootprintSharePct,
    depthOccludedFraction,
    nonzeroRawSharePct,
    regionIndices,
    regionMeanLuma,
  } = opts;

  const cellPx = Math.max(globalCellPx, layer.cellQuantizationPx ?? 1, Number(layer.params?.cellSize ?? 1));

  // 1. Explicit camera frustum / foreground depth occlusion
  if (
    depthOccludedFraction >= 0.85 ||
    (unoccludedFootprintSharePct !== null && unoccludedFootprintSharePct < MIN_VISIBLE_EFFECT_SHARE_PCT) ||
    layer.params?.inFrustum === false
  ) {
    return 'camera_frustum_occluded';
  }

  // 2. Dark basalt crush (#141311 ink/basalt luma ≈ 0.075)
  if (regionMeanLuma <= 0.2) {
    // Unless literally 0 pixels changed AND footprint wasn't dark-clamped
    if (nonzeroRawSharePct > 0 || unoccludedFootprintSharePct !== null || cellPx < 4) {
      return 'dark_basalt_crush';
    }
  }

  // 3. Highlight paper clip (#F7F3EA warm cotton rag luma ≈ 0.954)
  if (regionMeanLuma >= 0.82) {
    if (nonzeroRawSharePct > 0 || unoccludedFootprintSharePct !== null || cellPx < 4) {
      return 'highlight_paper_clip';
    }
  }

  // 4. Coarse cell / binary ink quantization
  if (cellPx >= 4) {
    return 'coarse_cell_quantization';
  }

  const quant = measureQuantizationCoarseness(withEffectsRgba, width, height, regionIndices);
  if (nonzeroRawSharePct === 0 && quant.uniqueSampledColors > 16 && quant.macroBlockIdenticalRatio < 0.88) {
    return 'camera_frustum_occluded';
  }
  if (quant.uniqueSampledColors <= 10 || quant.macroBlockIdenticalRatio >= 0.88) {
    return 'coarse_cell_quantization';
  }
  if (nonzeroRawSharePct === 0) {
    return 'camera_frustum_occluded';
  }
  return regionMeanLuma < 0.5 ? 'dark_basalt_crush' : 'highlight_paper_clip';
}

/**
 * Measure post-quantization perceptual impact of each enabled effect and flag `OBFUSCATED_EFFECT`
 * whenever visible pixel impact falls below `minVisibleDeltaPct` (default `1.5%`).
 */
export function auditEffectVisibility(input: EffectVisibilityAuditInput): EffectVisibilityAuditReport {
  const {
    width,
    height,
    withEffectsRgba,
    baseWithoutEffectsRgba,
    cellQuantizationPx = 1,
    minVisibleDeltaPct = MIN_VISIBLE_EFFECT_SHARE_PCT,
    effects,
  } = input;

  const totalPx = width * height;
  const expectedBytes = totalPx * 4;
  if (withEffectsRgba.length !== expectedBytes) {
    throw new Error(`withEffectsRgba length ${withEffectsRgba.length} !== ${expectedBytes}`);
  }
  if (baseWithoutEffectsRgba && baseWithoutEffectsRgba.length !== expectedBytes) {
    throw new Error(`baseWithoutEffectsRgba length ${baseWithoutEffectsRgba.length} !== ${expectedBytes}`);
  }

  const layers: EffectVisibilityLayerReport[] = [];
  const findings: string[] = [];
  let obfuscatedCount = 0;

  for (const layer of effects) {
    const enabled = layer.enabled !== false;
    if (!enabled) {
      layers.push({
        id: layer.id,
        enabled: false,
        code: 'DISABLED',
        obfuscated: false,
        deltaLumaP95: 0,
        visiblePixelSharePct: 0,
        meanDeltaRgb: 0,
        culprit: null,
        recoverySuggestion: null,
      });
      continue;
    }

    const refRgba = layer.withoutEffectRgba ?? baseWithoutEffectsRgba ?? null;
    if (refRgba && refRgba.length !== expectedBytes) {
      throw new Error(`Effect "${layer.id}" withoutEffectRgba length ${refRgba.length} !== ${expectedBytes}`);
    }

    const fp = layer.footprintMask;
    const occ = layer.depthOccludedMask;
    let fpTotal = 0;
    let fpUnoccluded = 0;
    const footprintIndices: number[] = [];

    if (fp) {
      if (fp.length !== totalPx) {
        throw new Error(`Effect "${layer.id}" footprintMask length ${fp.length} !== ${totalPx}`);
      }
      for (let i = 0; i < totalPx; i++) {
        if (fp[i] > 0) {
          fpTotal++;
          const isOcc = occ ? occ[i] > 0 : false;
          if (!isOcc) {
            fpUnoccluded++;
            footprintIndices.push(i);
          }
        }
      }
    } else if (occ) {
      for (let i = 0; i < totalPx; i++) {
        fpTotal++;
        if (occ[i] === 0) {
          fpUnoccluded++;
          footprintIndices.push(i);
        }
      }
    }

    const unoccludedFootprintSharePct =
      fp || occ ? (fpUnoccluded / Math.max(1, totalPx)) * 100 : null;
    const depthOccludedFraction =
      fpTotal > 0 && occ ? (fpTotal - fpUnoccluded) / fpTotal : 0;

    let visiblePx = 0;
    let nonzeroRawPx = 0;
    let sumAbsRgb = 0;
    const scopedDeltaLumas: number[] = [];
    const touchedDeltaLumas: number[] = [];
    const touchedIndices: number[] = [];

    if (refRgba) {
      for (let i = 0; i < totalPx; i++) {
        if (fp && fp[i] === 0) continue;
        const o = i * 4;
        const r1 = withEffectsRgba[o], g1 = withEffectsRgba[o + 1], b1 = withEffectsRgba[o + 2];
        const r0 = refRgba[o], g0 = refRgba[o + 1], b0 = refRgba[o + 2];
        const dr = Math.abs(r1 - r0);
        const dg = Math.abs(g1 - g0);
        const db = Math.abs(b1 - b0);
        const rawSum = dr + dg + db;
        sumAbsRgb += rawSum / 3;

        const dY = Math.abs(luma01(r1, g1, b1) - luma01(r0, g0, b0));
        const dChroma01 = Math.sqrt((dr * dr + dg * dg + db * db) / 3) / 255;
        const percep01 = Math.max(dY, dChroma01);

        if (fp) scopedDeltaLumas.push(dY);
        if (rawSum > 0) {
          nonzeroRawPx++;
          touchedIndices.push(i);
          touchedDeltaLumas.push(dY);
        }
        if (percep01 >= PERCEPTUAL_PIXEL_JND_01) {
          visiblePx++;
        }
      }
    } else {
      // Mask + parameter footprint fallback (no ablation buffer available):
      // compare unoccluded footprint pixels against surrounding non-footprint reference tone.
      let bgLumaSum = 0;
      let bgCnt = 0;
      for (let i = 0; i < totalPx; i += Math.max(1, Math.floor(totalPx / 2048))) {
        if (fp && fp[i] > 0) continue;
        const o = i * 4;
        bgLumaSum += luma01(withEffectsRgba[o], withEffectsRgba[o + 1], withEffectsRgba[o + 2]);
        bgCnt++;
      }
      const refBgLuma = bgCnt > 0 ? bgLumaSum / bgCnt : 0.5;
      const activeList = footprintIndices.length > 0 ? footprintIndices : [];
      for (const i of activeList) {
        const o = i * 4;
        const y1 = luma01(withEffectsRgba[o], withEffectsRgba[o + 1], withEffectsRgba[o + 2]);
        const dY = Math.abs(y1 - refBgLuma);
        scopedDeltaLumas.push(dY);
        sumAbsRgb += dY * 255;
        if (dY > 0.004) {
          nonzeroRawPx++;
          touchedDeltaLumas.push(dY);
        }
        if (dY >= PERCEPTUAL_PIXEL_JND_01) visiblePx++;
      }
    }

    const visiblePixelSharePct = round2((visiblePx / Math.max(1, totalPx)) * 100);
    const lumaSamplePool = fp ? scopedDeltaLumas : touchedDeltaLumas;
    const deltaLumaP95 = round4(percentile(lumaSamplePool, 0.95));
    const meanDeltaRgb = round2(sumAbsRgb / Math.max(1, totalPx));

    const obfuscated = visiblePixelSharePct < minVisibleDeltaPct;

    if (!obfuscated) {
      layers.push({
        id: layer.id,
        enabled: true,
        code: 'OK',
        obfuscated: false,
        deltaLumaP95,
        visiblePixelSharePct,
        meanDeltaRgb,
        culprit: null,
        recoverySuggestion: null,
      });
      continue;
    }

    obfuscatedCount++;
    const regionIndices =
      footprintIndices.length > 0
        ? footprintIndices
        : touchedIndices.length > 0
          ? touchedIndices
          : Array.from({ length: Math.min(totalPx, 1024) }, (_, k) =>
              Math.min(totalPx - 1, Math.floor((k / 1024) * totalPx)),
            );

    let lumaSum = 0;
    for (const idx of regionIndices) {
      const o = idx * 4;
      lumaSum += luma01(withEffectsRgba[o], withEffectsRgba[o + 1], withEffectsRgba[o + 2]);
    }
    const regionMeanLuma = regionIndices.length > 0 ? lumaSum / regionIndices.length : 0.5;

    const culprit = diagnoseObfuscationCulprit({
      layer,
      globalCellPx: cellQuantizationPx,
      width,
      height,
      withEffectsRgba,
      unoccludedFootprintSharePct,
      depthOccludedFraction,
      nonzeroRawSharePct: (nonzeroRawPx / Math.max(1, totalPx)) * 100,
      regionIndices,
      regionMeanLuma,
    });
    const recoverySuggestion = recoveryForCulprit(layer.id, culprit);

    layers.push({
      id: layer.id,
      enabled: true,
      code: 'OBFUSCATED_EFFECT',
      obfuscated: true,
      deltaLumaP95,
      visiblePixelSharePct,
      meanDeltaRgb,
      culprit,
      recoverySuggestion,
    });
    findings.push(
      `OBFUSCATED_EFFECT [${layer.id} -> ${culprit}]: visiblePixelSharePct=${visiblePixelSharePct}% (< ${minVisibleDeltaPct}%), deltaLumaP95=${deltaLumaP95}. ${recoverySuggestion}`,
    );
  }

  return {
    pass: obfuscatedCount === 0,
    obfuscatedCount,
    layers,
    findings,
  };
}
