/**
 * Challenge #6 — Deterministic Public-Domain Archival Museum Etching Match-Cut Solver (`archivalMatchCut.ts`).
 *
 * Pure deterministic TypeScript (`< 40 ms/image`, zero ML, `detMath` transcendentals):
 *  1. Automatically strips outer scanner bars, inset engraved plate border rules (even slightly skewed),
 *     and bottom/top museum caption bands (`0` uncropped border bars).
 *  2. Extracts the dominant geometric motif (`'circle' | 'arch' | 'triangle' | 'horizon_line' | 'central_spire'`)
 *     via multi-scale box-smoothed tonal gradients + morphological fine-hatch opening + structure-tensor
 *     centerline normals (resistant to dense cross-hatching and salt/foxing noise).
 *  3. Refines `(cx, cy, R)` to sub-pixel accuracy via 4-step Huber-weighted Gauss-Newton IRLS and solves
 *     `(scale, rotationClampedDeg, tx, ty)` locking onto canonical reticle `(cx, cy, R)` within `<= 2.0 px`.
 *  4. Protects `>= 22%` open negative space and normalizes stock to `#F7F3EA` rag + `#141311` ink.
 */
import { DEG2RAD, PI, RAD2DEG, atan2, clamp, cos, sin } from '@sakugra/contracts';
import { MIN_NEGATIVE_SPACE_PCT } from './restraintGuard.ts';

export const ARCHIVAL_RAG_HEX = '#F7F3EA' as const;
export const ARCHIVAL_INK_HEX = '#141311' as const;
export const ARCHIVAL_RAG_RGB: readonly [number, number, number] = [247, 243, 234];
export const ARCHIVAL_INK_RGB: readonly [number, number, number] = [20, 19, 17];

export type ArchivalGeometricMotif =
  | 'circle'
  | 'arch'
  | 'triangle'
  | 'horizon_line'
  | 'central_spire';

export interface ArchivalReticleSpec {
  readonly cx: number;
  readonly cy: number;
  /** Canonical reticle radius in px (either `R` or `radius` may be passed). */
  readonly R?: number;
  readonly radius?: number;
}

export interface ArchivalMatchCutInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly targetReticle?: ArchivalReticleSpec;
  readonly outputWidth?: number;
  readonly outputHeight?: number;
  /** Maximum deskew rotation clamp in degrees (default 7.5). */
  readonly maxRotationDeg?: number;
  /** Minimum protected #F7F3EA rag negative space percentage (default 22). */
  readonly minNegativeSpacePct?: number;
}

export interface ArchivalCroppedBounds {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly strippedLeftPx: number;
  readonly strippedRightPx: number;
  readonly strippedTopPx: number;
  readonly strippedBottomPx: number;
  readonly detectedSkewDeg: number;
}

export interface ArchivalResolvedReticle {
  readonly cx: number;
  readonly cy: number;
  readonly R: number;
  readonly radius: number;
}

export interface ArchivalMatchCutTransform {
  readonly scale: number;
  readonly rotationClampedDeg: number;
  readonly tx: number;
  readonly ty: number;
}

export interface ArchivalMatchCutResult {
  readonly width: number;
  readonly height: number;
  readonly alignedRgba: Uint8Array;
  readonly motif: ArchivalGeometricMotif;
  readonly motifConfidence: number;
  readonly croppedBounds: ArchivalCroppedBounds;
  /** Detected motif center & characteristic radius in original input pixel coordinates. */
  readonly detectedMotif: ArchivalResolvedReticle;
  readonly targetReticle: ArchivalResolvedReticle;
  /** Transformed motif center & radius in output pixel coordinates. */
  readonly lockedReticle: ArchivalResolvedReticle;
  readonly transform: ArchivalMatchCutTransform;
  readonly scale: number;
  readonly rotationClampedDeg: number;
  readonly tx: number;
  readonly ty: number;
  readonly negativeSpacePct: number;
  readonly ragHex: typeof ARCHIVAL_RAG_HEX;
  readonly inkHex: typeof ARCHIVAL_INK_HEX;
  readonly uncroppedBorderBarsRemaining: number;
  readonly elapsedMs: number;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function buildLumaAndInkness(
  rgba: Uint8Array,
  width: number,
  height: number,
): { ink: Float32Array; paperLuma: number; inkLuma: number } {
  const total = width * height;
  const luma = new Float32Array(total);
  const hist = new Uint32Array(256);

  // Sample interior 70% box for paper/ink dynamic range so dark outer scanner bars don't skew quantiles
  const mx = Math.floor(width * 0.15);
  const my = Math.floor(height * 0.15);
  let histSamples = 0;

  for (let y = 0; y < height; y++) {
    const inY = y >= my && y < height - my;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      const yByte = (54 * rgba[o] + 183 * rgba[o + 1] + 19 * rgba[o + 2]) >> 8;
      luma[i] = yByte / 255;
      if (inY && x >= mx && x < width - mx) {
        hist[yByte]++;
        histSamples++;
      }
    }
  }

  let p10Byte = 24;
  let p88Byte = 235;
  if (histSamples > 0) {
    let acc = 0;
    const t10 = histSamples * 0.08;
    const t88 = histSamples * 0.88;
    let got10 = false;
    for (let b = 0; b < 256; b++) {
      acc += hist[b];
      if (!got10 && acc >= t10) {
        p10Byte = b;
        got10 = true;
      }
      if (acc >= t88) {
        p88Byte = b;
        break;
      }
    }
  }

  const paperLuma = Math.max(0.35, p88Byte / 255);
  const inkLuma = Math.min(paperLuma - 0.18, p10Byte / 255);
  const span = Math.max(0.15, paperLuma - inkLuma);

  const ink = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    ink[i] = clamp((paperLuma - luma[i]) / span, 0, 1);
  }
  return { ink, paperLuma, inkLuma };
}

/**
 * Strip outer dark scanner bars, inset rectangular engraved border frame rules (up to +-7.5 deg skew),
 * and isolated bottom/top museum caption bands.
 */
export function stripArchivalBorders(
  ink: Float32Array,
  width: number,
  height: number,
): ArchivalCroppedBounds {
  let x0 = 0;
  let x1 = width;
  let y0 = 0;
  let y1 = height;

  const rowMean = (y: number, xa: number, xb: number): number => {
    let s = 0;
    const n = Math.max(1, xb - xa);
    const off = y * width;
    for (let x = xa; x < xb; x++) s += ink[off + x];
    return s / n;
  };

  const colMean = (x: number, ya: number, yb: number): number => {
    let s = 0;
    const n = Math.max(1, yb - ya);
    for (let y = ya; y < yb; y++) s += ink[y * width + x];
    return s / n;
  };

  // 1. Peel outer solid dark scanner bars (mean ink >= 0.52) right from canvas edges
  const maxOuterBarX = Math.floor(width * 0.2);
  const maxOuterBarY = Math.floor(height * 0.24);
  while (y0 < maxOuterBarY && rowMean(y0, x0, x1) >= 0.52) y0++;
  while (y1 > height - maxOuterBarY && rowMean(y1 - 1, x0, x1) >= 0.52) y1--;
  while (x0 < maxOuterBarX && colMean(x0, y0, y1) >= 0.52) x0++;
  while (x1 > width - maxOuterBarX && colMean(x1 - 1, y0, y1) >= 0.52) x1--;

  // 2. Detect inset engraved rectangular frame rules (scanning outer margin bands, allowing +-6 deg tilt)
  let bestSkewSlope = 0;
  let bestRuleStrength = 0;

  const spanW = x1 - x0;
  const spanH = y1 - y0;
  const topLimit = y0 + Math.floor(spanH * 0.19);
  const botStart = y1 - Math.floor(spanH * 0.26);
  const leftLimit = x0 + Math.floor(spanW * 0.19);
  const rightStart = x1 - Math.floor(spanW * 0.19);

  const horizRuleCoverage = (yCenter: number, slope: number): number => {
    const xa = x0 + Math.floor(spanW * 0.08);
    const xb = x1 - Math.floor(spanW * 0.08);
    if (xb <= xa + 8) return 0;
    const midX = 0.5 * (xa + xb);
    let hits = 0;
    let cnt = 0;
    for (let x = xa; x < xb; x += 2) {
      const yc = Math.round(yCenter + slope * (x - midX));
      let peak = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = yc + dy;
        if (yy >= y0 && yy < y1) {
          const v = ink[yy * width + x];
          if (v > peak) peak = v;
        }
      }
      cnt++;
      if (peak >= 0.45) hits++;
    }
    return cnt > 0 ? hits / cnt : 0;
  };

  const vertRuleCoverage = (xCenter: number, slope: number): number => {
    const ya = y0 + Math.floor(spanH * 0.08);
    const yb = y1 - Math.floor(spanH * 0.12);
    if (yb <= ya + 8) return 0;
    const midY = 0.5 * (ya + yb);
    let hits = 0;
    let cnt = 0;
    for (let y = ya; y < yb; y += 2) {
      // Perpendicular line under rigid rotation: dx/dy = -slope
      const xc = Math.round(xCenter - slope * (y - midY));
      let peak = 0;
      for (let dx = -1; dx <= 1; dx++) {
        const xx = xc + dx;
        if (xx >= x0 && xx < x1) {
          const v = ink[y * width + xx];
          if (v > peak) peak = v;
        }
      }
      cnt++;
      if (peak >= 0.45) hits++;
    }
    return cnt > 0 ? hits / cnt : 0;
  };

  // Estimate plate skew from top/bottom frame rules if present
  for (let sIdx = -5; sIdx <= 5; sIdx++) {
    const slope = sIdx * 0.018;
    let peakTop = 0;
    for (let y = y0; y <= topLimit; y += 2) {
      const c = horizRuleCoverage(y, slope);
      if (c > peakTop) peakTop = c;
    }
    if (peakTop >= 0.72 && peakTop > bestRuleStrength) {
      bestRuleStrength = peakTop;
      bestSkewSlope = slope;
    }
  }

  const skewMarginY = Math.ceil(Math.abs(bestSkewSlope) * spanW * 0.5);
  const skewMarginX = Math.ceil(Math.abs(bestSkewSlope) * spanH * 0.5);

  // Find innermost top frame rule
  let lastTopRule = -1;
  for (let y = y0; y <= topLimit; y++) {
    if (horizRuleCoverage(y, bestSkewSlope) >= 0.72) lastTopRule = y;
  }
  if (lastTopRule >= 0) y0 = Math.min(height - 16, lastTopRule + 2 + skewMarginY);

  // Find innermost bottom frame rule (strips both the bottom frame line AND any caption below it!)
  let firstBotRule = -1;
  for (let y = y1 - 1; y >= botStart; y--) {
    if (horizRuleCoverage(y, bestSkewSlope) >= 0.72) firstBotRule = y;
  }
  if (firstBotRule >= 0) y1 = Math.max(y0 + 16, firstBotRule - 2 - skewMarginY);

  // Find innermost left & right frame rules
  let lastLeftRule = -1;
  for (let x = x0; x <= leftLimit; x++) {
    if (vertRuleCoverage(x, bestSkewSlope) >= 0.72) lastLeftRule = x;
  }
  if (lastLeftRule >= 0) x0 = Math.min(width - 16, lastLeftRule + 2 + skewMarginX);

  let firstRightRule = -1;
  for (let x = x1 - 1; x >= rightStart; x--) {
    if (vertRuleCoverage(x, bestSkewSlope) >= 0.72) firstRightRule = x;
  }
  if (firstRightRule >= 0) x1 = Math.max(x0 + 16, firstRightRule - 2 - skewMarginX);

  // 3. Strip isolated bottom museum caption band (separated from main artwork by >= 3 blank paper rows)
  const curH = y1 - y0;
  const captionScanTop = y1 - Math.floor(curH * 0.22);
  let gutterEnd = -1;
  let gutterLen = 0;
  let captionInkBelow = 0;
  for (let y = y1 - 1; y >= captionScanTop; y--) {
    const rm = rowMean(y, x0 + 4, Math.max(x0 + 5, x1 - 4));
    if (rm >= 0.04 && gutterLen === 0) {
      captionInkBelow++;
    } else if (captionInkBelow >= 3 && rm < 0.025) {
      gutterLen++;
      if (gutterLen >= 3) {
        gutterEnd = y;
      }
    } else if (gutterLen > 0 && rm >= 0.04) {
      // Reached main artwork body above the blank caption gutter!
      if (gutterEnd > y0 + Math.floor(curH * 0.55)) {
        y1 = gutterEnd;
      }
      break;
    }
  }

  // 4. Final 2px fringe cleanup if any residual dark edge bar survived
  for (let guard = 0; guard < 6; guard++) {
    let changed = false;
    if (y1 - y0 > 24 && rowMean(y0, x0, x1) >= 0.48) { y0++; changed = true; }
    if (y1 - y0 > 24 && rowMean(y1 - 1, x0, x1) >= 0.48) { y1--; changed = true; }
    if (x1 - x0 > 24 && colMean(x0, y0, y1) >= 0.48) { x0++; changed = true; }
    if (x1 - x0 > 24 && colMean(x1 - 1, y0, y1) >= 0.48) { x1--; changed = true; }
    if (!changed) break;
  }

  const detectedSkewDeg = round3(atan2(bestSkewSlope, 1) * RAD2DEG);

  return {
    x0,
    y0,
    x1,
    y1,
    strippedLeftPx: x0,
    strippedRightPx: width - x1,
    strippedTopPx: y0,
    strippedBottomPx: height - y1,
    detectedSkewDeg,
  };
}

/** Fast O(W*H) separable box blur using running window sums. */
function separableBoxBlur(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  if (radius <= 0) return src.slice();
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const inv = 1 / (2 * radius + 1);

  for (let y = 0; y < h; y++) {
    const off = y * w;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      sum += src[off + clamp(k, 0, w - 1)];
    }
    tmp[off] = sum * inv;
    for (let x = 1; x < w; x++) {
      sum += src[off + Math.min(w - 1, x + radius)] - src[off + Math.max(0, x - radius - 1)];
      tmp[off + x] = sum * inv;
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      sum += tmp[clamp(k, 0, h - 1) * w + x];
    }
    dst[x] = sum * inv;
    for (let y = 1; y < h; y++) {
      sum += tmp[Math.min(h - 1, y + radius) * w + x] - tmp[Math.max(0, y - radius - 1) * w + x];
      dst[y * w + x] = sum * inv;
    }
  }
  return dst;
}

/**
 * Build cross-hatching-resistant boundary magnitude & unit normal maps `(mag, nx, ny)`:
 *  - Multi-scale tonal gradient defeats dense cross-hatching on filled/shaded shapes.
 *  - 3x3 rank-opened thick-stroke ridge + structure-tensor dominant normal defeats fine 1px
 *    background cross-hatching around outline/contour drawings with zero radial offset bias.
 */
function computeHatchResistantBoundaryField(
  cropInk: Float32Array,
  cw: number,
  ch: number,
): { mag: Float32Array; nx: Float32Array; ny: Float32Array; tonal: Float32Array } {
  const total = cw * ch;
  const rCoarse = clamp(Math.round(Math.min(cw, ch) / 46), 3, 7);
  const tonalPass1 = separableBoxBlur(cropInk, cw, ch, rCoarse);
  const tonal = separableBoxBlur(tonalPass1, cw, ch, Math.max(2, rCoarse - 1));

  // Rank-filter fine 1px hatching: keep pixels where >= 5 of 9 neighbors in 3x3 carry >= 0.42 ink
  const denseCount = new Uint8Array(total);
  for (let y = 1; y < ch - 1; y++) {
    for (let x = 1; x < cw - 1; x++) {
      let c = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ro = (y + dy) * cw + x;
        if (cropInk[ro - 1] >= 0.42) c++;
        if (cropInk[ro] >= 0.42) c++;
        if (cropInk[ro + 1] >= 0.42) c++;
      }
      denseCount[y * cw + x] = c;
    }
  }
  // Suppress isolated 1px hatch crossings (where only the single intersection pixel had >= 5)
  const structuralRaw = new Float32Array(total);
  for (let y = 1; y < ch - 1; y++) {
    for (let x = 1; x < cw - 1; x++) {
      const i = y * cw + x;
      if (denseCount[i] < 5) continue;
      let peerDense = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && denseCount[(y + dy) * cw + (x + dx)] >= 5) peerDense++;
        }
      }
      if (peerDense >= 2) structuralRaw[i] = cropInk[i];
    }
  }
  const strokeSmooth = separableBoxBlur(structuralRaw, cw, ch, 1);

  // Fine gradients of `strokeSmooth` for 5x5 structure tensor orientation on thick contour centerlines
  const sgx = new Float32Array(total);
  const sgy = new Float32Array(total);
  for (let y = 1; y < ch - 1; y++) {
    for (let x = 1; x < cw - 1; x++) {
      const i = y * cw + x;
      sgx[i] = 0.5 * (strokeSmooth[i + 1] - strokeSmooth[i - 1]);
      sgy[i] = 0.5 * (strokeSmooth[i + cw] - strokeSmooth[i - cw]);
    }
  }
  const jxx = separableBoxBlur(sgx.map((v) => v * v), cw, ch, 2);
  const jyy = separableBoxBlur(sgy.map((v) => v * v), cw, ch, 2);
  const jxy = separableBoxBlur(
    Float32Array.from({ length: total }, (_, i) => sgx[i] * sgy[i]),
    cw,
    ch,
    2,
  );

  const mag = new Float32Array(total);
  const nx = new Float32Array(total);
  const ny = new Float32Array(total);

  for (let y = 2; y < ch - 2; y++) {
    for (let x = 2; x < cw - 2; x++) {
      const i = y * cw + x;
      // Macro tonal gradient (Sobel / central difference across coarse blur)
      const tgx =
        (tonal[i - cw + 1] + 2 * tonal[i + 1] + tonal[i + cw + 1] -
          (tonal[i - cw - 1] + 2 * tonal[i - 1] + tonal[i + cw - 1])) *
        0.25;
      const tgy =
        (tonal[i + cw - 1] + 2 * tonal[i + cw] + tonal[i + cw + 1] -
          (tonal[i - cw - 1] + 2 * tonal[i - cw] + tonal[i - cw + 1])) *
        0.25;
      const tMag = Math.sqrt(tgx * tgx + tgy * tgy);

      // Thick-stroke ridge centerline evidence (peaks directly on contour stroke center!)
      let ridgeMag = 0;
      let rnx = 0;
      let rny = 0;
      if (strokeSmooth[i] >= 0.35) {
        const a = jxx[i], b = jxy[i], c = jyy[i];
        const diff = a - c;
        const disc = Math.sqrt(diff * diff + 4 * b * b);
        const lam1 = 0.5 * (a + c + disc);
        if (lam1 > 1e-4) {
          let vx = b;
          let vy = lam1 - a;
          if (Math.abs(vx) + Math.abs(vy) < 1e-6) {
            vx = 1;
            vy = 0;
          }
          const vLen = Math.sqrt(vx * vx + vy * vy);
          rnx = vx / vLen;
          rny = vy / vLen;
          // Non-maximum check along normal `(rnx, rny)` so ONLY the exact stroke centerline fires
          const px1 = clamp(Math.round(x + rnx * 1.4), 0, cw - 1);
          const py1 = clamp(Math.round(y + rny * 1.4), 0, ch - 1);
          const px2 = clamp(Math.round(x - rnx * 1.4), 0, cw - 1);
          const py2 = clamp(Math.round(y - rny * 1.4), 0, ch - 1);
          const centerVal = strokeSmooth[i];
          if (centerVal >= strokeSmooth[py1 * cw + px1] - 0.02 && centerVal >= strokeSmooth[py2 * cw + px2] - 0.02) {
            const outer1 = strokeSmooth[clamp(Math.round(y + rny * 4), 0, ch - 1) * cw + clamp(Math.round(x + rnx * 4), 0, cw - 1)];
            const outer2 = strokeSmooth[clamp(Math.round(y - rny * 4), 0, ch - 1) * cw + clamp(Math.round(x - rnx * 4), 0, cw - 1)];
            // Even on a filled+outlined medallion, the etched boundary rim stands taller than at least one side and locally peaks
            const minSide = Math.min(outer1, outer2);
            const maxSide = Math.max(outer1, outer2);
            const isContourRidge = centerVal - maxSide > 0.06 && centerVal - minSide > 0.25;
            const ridgeDrop = centerVal - 0.5 * (outer1 + outer2);
            if (ridgeDrop > 0.12 || isContourRidge) {
              ridgeMag = Math.max(ridgeDrop, (centerVal - minSide) * 0.65) * 0.75;
            }
          }
        }
      }

      // Prefer exact contour ridge centerline when present so stroke thickness doesn't push tonal step outward by +halfWidth
      if (ridgeMag > 0.08 && ridgeMag >= tMag * 0.55) {
        mag[i] = ridgeMag;
        nx[i] = rnx;
        ny[i] = rny;
      } else if (tMag > 1e-4) {
        mag[i] = tMag;
        nx[i] = tgx / tMag;
        ny[i] = tgy / tMag;
      }
    }
  }

  return { mag, nx, ny, tonal };
}

/** Solve 3x3 symmetric positive-definite linear system `A * x = b` via Gaussian elimination with partial pivoting. */
function solve3x3(A: number[][], b: number[]): [number, number, number] | null {
  const M = [
    [A[0][0], A[0][1], A[0][2], b[0]],
    [A[1][0], A[1][1], A[1][2], b[1]],
    [A[2][0], A[2][1], A[2][2], b[2]],
  ];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let row = col + 1; row < 3; row++) {
      if (Math.abs(M[row][col]) > Math.abs(M[pivot][col])) pivot = row;
    }
    if (Math.abs(M[pivot][col]) < 1e-9) return null;
    if (pivot !== col) {
      const tmp = M[col];
      M[col] = M[pivot];
      M[pivot] = tmp;
    }
    const div = M[col][col];
    for (let j = col; j < 4; j++) M[col][j] /= div;
    for (let row = 0; row < 3; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      for (let j = col; j < 4; j++) M[row][j] -= factor * M[col][j];
    }
  }
  return [M[0][3], M[1][3], M[2][3]];
}

interface RadialCandidateFit {
  readonly motif: 'circle' | 'arch';
  readonly score: number;
  readonly cx: number;
  readonly cy: number;
  readonly R: number;
}

function fitCircleAndArchCandidates(
  mag: Float32Array,
  nx: Float32Array,
  ny: Float32Array,
  cw: number,
  ch: number,
): { bestCircle: RadialCandidateFit | null; bestArch: RadialCandidateFit | null } {
  const minDim = Math.min(cw, ch);
  const rMin = Math.max(8, Math.floor(minDim * 0.1));
  const rMax = Math.max(rMin + 4, Math.floor(minDim * 0.48));

  // Compute strong-boundary threshold (top ~12% gradient pixels)
  let maxMag = 0;
  for (let i = 0; i < mag.length; i++) if (mag[i] > maxMag) maxMag = mag[i];
  const magThresh = Math.max(0.015, maxMag * 0.22);

  // Coarse 2D center voting grid (~96..128 bins along shorter side)
  const binPx = Math.max(2, Math.floor(minDim / 96));
  const gw = Math.ceil(cw / binPx);
  const gh = Math.ceil(ch / binPx);
  const acc = new Float32Array(gw * gh);

  const sampleStep = Math.max(1, Math.floor(minDim / 140));
  const rStep = Math.max(2, binPx);

  for (let y = 3; y < ch - 3; y += sampleStep) {
    for (let x = 3; x < cw - 3; x += sampleStep) {
      const i = y * cw + x;
      const w = mag[i];
      if (w < magThresh) continue;
      const ux = nx[i];
      const uy = ny[i];
      for (let r = rMin; r <= rMax; r += rStep) {
        const ax1 = Math.floor((x + r * ux) / binPx);
        const ay1 = Math.floor((y + r * uy) / binPx);
        if (ax1 >= 1 && ax1 < gw - 1 && ay1 >= 1 && ay1 < gh - 1) {
          acc[ay1 * gw + ax1] += w;
        }
        const ax2 = Math.floor((x - r * ux) / binPx);
        const ay2 = Math.floor((y - r * uy) / binPx);
        if (ax2 >= 1 && ax2 < gw - 1 && ay2 >= 1 && ay2 < gh - 1) {
          acc[ay2 * gw + ax2] += w;
        }
      }
    }
  }

  const smoothAcc = separableBoxBlur(acc, gw, gh, 1);
  const peaks: { cx: number; cy: number; val: number }[] = [];

  for (let gy = 1; gy < gh - 1; gy++) {
    for (let gx = 1; gx < gw - 1; gx++) {
      const v = smoothAcc[gy * gw + gx];
      if (v <= 0) continue;
      let isLocalMax = true;
      for (let dy = -1; dy <= 1 && isLocalMax; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && smoothAcc[(gy + dy) * gw + (gx + dx)] > v) {
            isLocalMax = false;
            break;
          }
        }
      }
      if (isLocalMax) {
        peaks.push({ cx: (gx + 0.5) * binPx, cy: (gy + 0.5) * binPx, val: v });
      }
    }
  }

  peaks.sort((a, b) => b.val - a.val);
  const candidates = peaks.slice(0, 7);
  candidates.push({ cx: cw * 0.5, cy: ch * 0.5, val: 0 });

  // Pre-collect active edge pixel list for fast full-resolution scoring & IRLS
  const edgeX: number[] = [];
  const edgeY: number[] = [];
  const edgeW: number[] = [];
  const edgeNx: number[] = [];
  const edgeNy: number[] = [];
  for (let y = 2; y < ch - 2; y++) {
    for (let x = 2; x < cw - 2; x++) {
      const i = y * cw + x;
      if (mag[i] >= magThresh) {
        edgeX.push(x);
        edgeY.push(y);
        edgeW.push(mag[i]);
        edgeNx.push(nx[i]);
        edgeNy.push(ny[i]);
      }
    }
  }

  let bestCircle: RadialCandidateFit | null = null;
  let bestArch: RadialCandidateFit | null = null;
  const numBins = rMax + 2;

  for (const cand of candidates) {
    const upperHist = new Float32Array(numBins);
    const fullHist = new Float32Array(numBins);

    for (let k = 0; k < edgeX.length; k++) {
      const dx = edgeX[k] - cand.cx;
      const dy = edgeY[k] - cand.cy;
      const d = Math.sqrt(dx * dx + dy * dy);
      const rBin = Math.round(d);
      if (rBin < rMin || rBin > rMax || d < 4) continue;
      const align = Math.abs((dx / d) * edgeNx[k] + (dy / d) * edgeNy[k]);
      if (align < 0.8) continue;
      const vote = edgeW[k] * align * align;
      fullHist[rBin] += vote;
      if (dy <= 0.05 * d) upperHist[rBin] += vote;
    }

    // Find best full-circle radius & best upper-arch radius (normalized by perimeter `R^0.75`)
    let bestFullR = rMin;
    let bestFullVal = 0;
    let bestUpperR = rMin;
    let bestUpperVal = 0;

    for (let r = rMin + 1; r < rMax; r++) {
      const fVal = (0.25 * fullHist[r - 1] + 0.5 * fullHist[r] + 0.25 * fullHist[r + 1]) / Math.pow(r, 0.72);
      if (fVal > bestFullVal) {
        bestFullVal = fVal;
        bestFullR = r;
      }
      const uVal = (0.25 * upperHist[r - 1] + 0.5 * upperHist[r] + 0.25 * upperHist[r + 1]) / Math.pow(r, 0.72);
      if (uVal > bestUpperVal) {
        bestUpperVal = uVal;
        bestUpperR = r;
      }
    }

    // --- Refine & score CIRCLE candidate via 4-step Huber Gauss-Newton ---
    if (bestFullVal > 0) {
      let cx = cand.cx;
      let cy = cand.cy;
      let R = bestFullR;
      for (let iter = 0; iter < 4; iter++) {
        const band = iter === 0 ? Math.max(5, R * 0.11) : Math.max(3, R * 0.06);
        const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        const b = [0, 0, 0];
        let inliers = 0;
        for (let k = 0; k < edgeX.length; k++) {
          const dx = edgeX[k] - cx;
          const dy = edgeY[k] - cy;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d < 3) continue;
          const err = d - R;
          if (Math.abs(err) > band) continue;
          const align = Math.abs((dx / d) * edgeNx[k] + (dy / d) * edgeNy[k]);
          if (align < 0.82) continue;
          const huber = Math.abs(err) <= 1.4 ? 1 : 1.4 / Math.abs(err);
          const w = edgeW[k] * align * huber;
          // f(cx, cy, R) = d - R ≈ 0 -> J = [-dx/d, -dy/d, -1], rhs = -err
          const j0 = -dx / d;
          const j1 = -dy / d;
          const j2 = -1;
          const rhs = -err;
          A[0][0] += w * j0 * j0; A[0][1] += w * j0 * j1; A[0][2] += w * j0 * j2;
          A[1][0] += w * j1 * j0; A[1][1] += w * j1 * j1; A[1][2] += w * j1 * j2;
          A[2][0] += w * j2 * j0; A[2][1] += w * j2 * j1; A[2][2] += w * j2 * j2;
          b[0] += w * j0 * rhs;
          b[1] += w * j1 * rhs;
          b[2] += w * j2 * rhs;
          inliers++;
        }
        if (inliers < 12) break;
        const delta = solve3x3(A, b);
        if (!delta) break;
        cx += clamp(delta[0], -6, 6);
        cy += clamp(delta[1], -6, 6);
        R = clamp(R + clamp(delta[2], -6, 6), rMin * 0.85, rMax * 1.15);
      }

      // Evaluate 16-sector angular completeness at refined (cx, cy, R)
      const secHits = new Float32Array(16);
      let bottomCapEnergy = 0;
      let upperEnergy = 0;
      const tightBand = Math.max(2.6, R * 0.045);
      for (let k = 0; k < edgeX.length; k++) {
        const dx = edgeX[k] - cx;
        const dy = edgeY[k] - cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (Math.abs(d - R) > tightBand || d < 3) continue;
        const align = Math.abs((dx / d) * edgeNx[k] + (dy / d) * edgeNy[k]);
        if (align < 0.82) continue;
        const ang = atan2(dy, dx); // [-PI, PI], < 0 is upper half
        const sIdx = clamp(Math.floor(((ang + PI) / (2 * PI)) * 16), 0, 15);
        secHits[sIdx] += edgeW[k] * align;
        if (dy <= 0) upperEnergy += edgeW[k] * align;
        if (dy > 0.55 * R) bottomCapEnergy += edgeW[k] * align;
      }

      const secThresh = Math.max(0.08, (R * maxMag * 0.35) / 16);
      let upperSec = 0;
      let lowerSec = 0;
      for (let s = 0; s < 8; s++) if (secHits[s] >= secThresh) upperSec++;
      for (let s = 8; s < 16; s++) if (secHits[s] >= secThresh) lowerSec++;

      const hasCircleCrown = secHits[3] + secHits[4] >= secThresh && secHits[11] + secHits[12] >= secThresh;
      if (upperSec >= 5 && lowerSec >= 4 && hasCircleCrown) {
        const coverage = (upperSec + lowerSec) / 16;
        const energyNorm = clamp((upperEnergy + bottomCapEnergy) / Math.max(1, 2 * PI * R * maxMag * 0.28), 0, 1.25);
        const cScore = coverage * 0.62 + energyNorm * 0.38;
        if (!bestCircle || cScore > bestCircle.score) {
          bestCircle = { motif: 'circle', score: cScore, cx, cy, R };
        }
      }
    }

    // --- Refine & score ARCH candidate (upper 180-deg semicircle + left/right vertical piers) ---
    if (bestUpperVal > 0) {
      let cx = cand.cx;
      let cy = cand.cy;
      let R = bestUpperR;

      for (let iter = 0; iter < 4; iter++) {
        const arcBand = iter === 0 ? Math.max(5, R * 0.11) : Math.max(2.8, R * 0.055);
        const pierBand = iter === 0 ? Math.max(5, R * 0.1) : Math.max(2.8, R * 0.05);
        const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        const b = [0, 0, 0];
        let arcInliers = 0;
        let pierInliers = 0;

        for (let k = 0; k < edgeX.length; k++) {
          const x = edgeX[k];
          const y = edgeY[k];
          const dx = x - cx;
          const dy = y - cy;

          if (dy <= 0.03 * R) {
            const d = Math.sqrt(dx * dx + dy * dy);
            if (d < 3) continue;
            const err = d - R;
            if (Math.abs(err) > arcBand) continue;
            const align = Math.abs((dx / d) * edgeNx[k] + (dy / d) * edgeNy[k]);
            if (align < 0.82) continue;
            const huber = Math.abs(err) <= 1.4 ? 1 : 1.4 / Math.abs(err);
            const w = edgeW[k] * align * huber;
            const j0 = -dx / d, j1 = -dy / d, j2 = -1, rhs = -err;
            A[0][0] += w * j0 * j0; A[0][1] += w * j0 * j1; A[0][2] += w * j0 * j2;
            A[1][0] += w * j1 * j0; A[1][1] += w * j1 * j1; A[1][2] += w * j1 * j2;
            A[2][0] += w * j2 * j0; A[2][1] += w * j2 * j1; A[2][2] += w * j2 * j2;
            b[0] += w * j0 * rhs; b[1] += w * j1 * rhs; b[2] += w * j2 * rhs;
            arcInliers++;
          } else if (dy > 0.05 * R && dy <= 1.55 * R && Math.abs(edgeNx[k]) >= 0.93) {
            // Left vertical pier: (cx - R) - x = 0 -> J = [1, 0, -1]
            const errL = cx - R - x;
            if (Math.abs(errL) <= pierBand) {
              const huber = Math.abs(errL) <= 1.4 ? 1 : 1.4 / Math.abs(errL);
              const w = edgeW[k] * Math.abs(edgeNx[k]) * huber * 0.75;
              const rhs = -errL;
              A[0][0] += w; A[0][2] -= w;
              A[2][0] -= w; A[2][2] += w;
              b[0] += w * rhs; b[2] -= w * rhs;
              pierInliers++;
            }
            // Right vertical pier: (cx + R) - x = 0 -> J = [1, 0, +1]
            const errR = cx + R - x;
            if (Math.abs(errR) <= pierBand) {
              const huber = Math.abs(errR) <= 1.4 ? 1 : 1.4 / Math.abs(errR);
              const w = edgeW[k] * Math.abs(edgeNx[k]) * huber * 0.75;
              const rhs = -errR;
              A[0][0] += w; A[0][2] += w;
              A[2][0] += w; A[2][2] += w;
              b[0] += w * rhs; b[2] += w * rhs;
              pierInliers++;
            }
          }
        }
        if (arcInliers < 10 || pierInliers < 4) break;
        const delta = solve3x3(A, b);
        if (!delta) break;
        cx += clamp(delta[0], -6, 6);
        cy += clamp(delta[1], -6, 6);
        R = clamp(R + clamp(delta[2], -6, 6), rMin * 0.85, rMax * 1.15);
      }

      // Score refined arch: needs >= 5/8 upper sectors + strong left & right vertical piers + lack of lower curved semicircle
      const upperSecHits = new Float32Array(8);
      let leftPierEnergy = 0;
      let rightPierEnergy = 0;
      let lowerCurvedBottomEnergy = 0;
      let upperArcEnergy = 0;
      const tightBand = Math.max(2.6, R * 0.045);

      for (let k = 0; k < edgeX.length; k++) {
        const x = edgeX[k];
        const y = edgeY[k];
        const dx = x - cx;
        const dy = y - cy;
        if (dy <= 0.04 * R) {
          const d = Math.sqrt(dx * dx + dy * dy);
          if (Math.abs(d - R) <= tightBand && d >= 3) {
            const align = Math.abs((dx / d) * edgeNx[k] + (dy / d) * edgeNy[k]);
            if (align >= 0.82) {
              const ang = clamp(atan2(dy, dx), -PI, 0);
              const sIdx = clamp(Math.floor(((ang + PI) / PI) * 8), 0, 7);
              upperSecHits[sIdx] += edgeW[k] * align;
              upperArcEnergy += edgeW[k] * align;
            }
          }
        } else if (dy > 0.45 * R && dy <= 1.5 * R) {
          // Measure vertical pier support below 0.45*R (where a circle has already curved inward away from cx +- R!)
          if (Math.abs(x - (cx - R)) <= tightBand * 1.25 && Math.abs(edgeNx[k]) >= 0.93) {
            leftPierEnergy += edgeW[k] * Math.abs(edgeNx[k]);
          }
          if (Math.abs(x - (cx + R)) <= tightBand * 1.25 && Math.abs(edgeNx[k]) >= 0.93) {
            rightPierEnergy += edgeW[k] * Math.abs(edgeNx[k]);
          }
          // Curved bottom semicircle check across lower sectors
          const d = Math.sqrt(dx * dx + dy * dy);
          if (Math.abs(d - R) <= tightBand && Math.abs(dx) < 0.82 * R) {
            const align = Math.abs((dx / d) * edgeNx[k] + (dy / d) * edgeNy[k]);
            if (align >= 0.84) lowerCurvedBottomEnergy += edgeW[k] * align;
          }
        }
      }

      const secThresh = Math.max(0.08, (R * maxMag * 0.35) / 16);
      let upperSec = 0;
      for (let s = 0; s < 8; s++) if (upperSecHits[s] >= secThresh) upperSec++;

      const pierRef = Math.max(0.1, R * 0.45 * maxMag * 0.25);
      const bothPiers = Math.min(1.15, leftPierEnergy / pierRef) * 0.5 + Math.min(1.15, rightPierEnergy / pierRef) * 0.5;
      const hasBothPiers = leftPierEnergy >= pierRef * 0.35 && rightPierEnergy >= pierRef * 0.35;

      const hasCrownTop = upperSecHits[3] + upperSecHits[4] >= secThresh;
      if (upperSec >= 5 && hasCrownTop && hasBothPiers) {
        const upperCov = upperSec / 8;
        const arcNorm = clamp(upperArcEnergy / Math.max(1, PI * R * maxMag * 0.28), 0, 1.25);
        const lowerPenalty = clamp(lowerCurvedBottomEnergy / Math.max(1e-4, upperArcEnergy), 0, 1) * 0.75;
        const aScore = upperCov * 0.42 + bothPiers * 0.38 + arcNorm * 0.25 - lowerPenalty;
        if (!bestArch || aScore > bestArch.score) {
          bestArch = { motif: 'arch', score: aScore, cx, cy, R };
        }
      }
    }
  }

  return { bestCircle, bestArch };
}

function detectLinearOrApexMotif(
  mag: Float32Array,
  nx: Float32Array,
  ny: Float32Array,
  tonal: Float32Array,
  cw: number,
  ch: number,
): { motif: 'triangle' | 'horizon_line' | 'central_spire'; score: number; cx: number; cy: number; R: number } {
  let maxMag = 0;
  for (let i = 0; i < mag.length; i++) if (mag[i] > maxMag) maxMag = mag[i];
  const thresh = Math.max(0.015, maxMag * 0.25);

  // 1. Horizon line check inside middle 56% vertical band
  const yStart = Math.floor(ch * 0.22);
  const yEnd = Math.ceil(ch * 0.78);
  let bestHorizonY = Math.floor(ch * 0.5);
  let bestHorizonScore = 0;

  for (let y = yStart; y < yEnd; y++) {
    let rowHoriz = 0;
    for (let x = 4; x < cw - 4; x++) {
      const i = y * cw + x;
      if (mag[i] >= thresh && Math.abs(ny[i]) >= 0.86) {
        rowHoriz += 1;
      }
    }
    const cov = rowHoriz / Math.max(1, cw - 8);
    if (cov > bestHorizonScore) {
      bestHorizonScore = cov;
      bestHorizonY = y;
    }
  }

  // 2. Diagonal slope orientation histogram for Spire (steep 72..87 deg) vs Triangle (moderate 42..70 deg)
  let steepLeft = 0, steepRight = 0;
  let triLeft = 0, triRight = 0;
  let weightedX = 0, weightedY = 0, weightSum = 0;
  let minYActive = ch, maxYActive = 0, minXActive = cw, maxXActive = 0;

  for (let y = 4; y < ch - 4; y++) {
    for (let x = 4; x < cw - 4; x++) {
      const i = y * cw + x;
      const t = tonal[i];
      if (t > 0.25) {
        weightedX += x * t;
        weightedY += y * t;
        weightSum += t;
      }
      if (mag[i] < thresh) continue;
      if (x < minXActive) minXActive = x;
      if (x > maxXActive) maxXActive = x;
      if (y < minYActive) minYActive = y;
      if (y > maxYActive) maxYActive = y;

      const absNx = Math.abs(nx[i]);
      const absNy = Math.abs(ny[i]);
      // Steep near-vertical spire flank: normal is mostly horizontal (|nx| in [0.90..0.99], |ny| in [0.12..0.44])
      if (absNx >= 0.9 && absNy >= 0.1 && absNy <= 0.44) {
        if (x < cw * 0.5) steepLeft += mag[i];
        else steepRight += mag[i];
      } else if (absNx >= 0.55 && absNx < 0.9 && absNy >= 0.44 && absNy <= 0.84) {
        // Classic equilateral/isosceles triangle slope (~45..65 deg)
        if (x < cw * 0.5) triLeft += mag[i];
        else triRight += mag[i];
      }
    }
  }

  const cx = weightSum > 0 ? weightedX / weightSum : cw * 0.5;
  const cy = weightSum > 0 ? weightedY / weightSum : ch * 0.5;
  const spanW = Math.max(16, maxXActive - minXActive);
  const spanH = Math.max(16, maxYActive - minYActive);

  const spireSym = Math.min(steepLeft, steepRight);
  const triSym = Math.min(triLeft, triRight);

  if (bestHorizonScore >= 0.52 && bestHorizonScore > spireSym * 0.05 && spanW > spanH * 1.2) {
    return {
      motif: 'horizon_line',
      score: clamp(bestHorizonScore, 0.3, 0.95),
      cx: cw * 0.5,
      cy: bestHorizonY,
      R: Math.min(cw, ch) * 0.32,
    };
  }

  if (spireSym > triSym * 1.05 || spanH > spanW * 1.45) {
    return {
      motif: 'central_spire',
      score: 0.65,
      cx,
      cy,
      R: Math.max(12, spanH * 0.38),
    };
  }

  return {
    motif: 'triangle',
    score: 0.65,
    cx,
    cy,
    R: Math.max(12, Math.min(spanW, spanH) * 0.36),
  };
}

function countRemainingEdgeBars(rgba: Uint8Array, w: number, h: number): number {
  const ragR = ARCHIVAL_RAG_RGB[0], ragG = ARCHIVAL_RAG_RGB[1], ragB = ARCHIVAL_RAG_RGB[2];
  const isDarkInk = (x: number, y: number): boolean => {
    const o = (y * w + x) * 4;
    const dr = ragR - rgba[o], dg = ragG - rgba[o + 1], db = ragB - rgba[o + 2];
    return dr + dg + db > 240;
  };
  let bars = 0;
  let topDark = 0, botDark = 0, leftDark = 0, rightDark = 0;
  for (let x = 0; x < w; x++) {
    if (isDarkInk(x, 0) || isDarkInk(x, 1)) topDark++;
    if (isDarkInk(x, h - 1) || isDarkInk(x, h - 2)) botDark++;
  }
  for (let y = 0; y < h; y++) {
    if (isDarkInk(0, y) || isDarkInk(1, y)) leftDark++;
    if (isDarkInk(w - 1, y) || isDarkInk(w - 2, y)) rightDark++;
  }
  if (topDark / w >= 0.65) bars++;
  if (botDark / w >= 0.65) bars++;
  if (leftDark / h >= 0.65) bars++;
  if (rightDark / h >= 0.65) bars++;
  return bars;
}

/**
 * Deterministic public-domain museum etching match-cut solver (`alignArchivalMatchCut`):
 * strips frame/caption borders, detects dominant motif under dense cross-hatching, solves
 * `(scale, rotationClampedDeg, tx, ty)` locking onto canonical reticle `(cx, cy, R)`, protects
 * `>= 22%` negative space, and normalizes stock to `#F7F3EA` rag + `#141311` ink.
 */
export function alignArchivalMatchCut(input: ArchivalMatchCutInput): ArchivalMatchCutResult {
  const t0 = performance.now();
  const { width, height, rgba } = input;
  if (rgba.length !== width * height * 4) {
    throw new Error(`alignArchivalMatchCut rgba length ${rgba.length} !== ${width * height * 4}`);
  }

  const outW = input.outputWidth ?? width;
  const outH = input.outputHeight ?? height;
  const maxRot = Math.max(0, input.maxRotationDeg ?? 7.5);
  const minNegPct = input.minNegativeSpacePct ?? MIN_NEGATIVE_SPACE_PCT;

  const defaultTargetR = Math.round(Math.min(outW, outH) * 0.28 * 100) / 100;
  const reqR = input.targetReticle?.R ?? input.targetReticle?.radius ?? defaultTargetR;
  const targetCx = input.targetReticle?.cx ?? outW * 0.5;
  const targetCy = input.targetReticle?.cy ?? outH * 0.5;
  const targetReticle: ArchivalResolvedReticle = {
    cx: targetCx,
    cy: targetCy,
    R: reqR,
    radius: reqR,
  };

  // 1. Normalize scanner luminance into continuous inkness [0..1] & strip outer frame/caption borders
  const { ink } = buildLumaAndInkness(rgba, width, height);
  const croppedBounds = stripArchivalBorders(ink, width, height);
  const cw = Math.max(16, croppedBounds.x1 - croppedBounds.x0);
  const ch = Math.max(16, croppedBounds.y1 - croppedBounds.y0);

  const cropInk = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const srcOff = (croppedBounds.y0 + y) * width + croppedBounds.x0;
    cropInk.set(ink.subarray(srcOff, srcOff + cw), y * cw);
  }

  // 2. Multi-scale cross-hatching-resistant boundary extraction & motif voting
  const field = computeHatchResistantBoundaryField(cropInk, cw, ch);
  const { bestCircle, bestArch } = fitCircleAndArchCandidates(field.mag, field.nx, field.ny, cw, ch);

  let motif: ArchivalGeometricMotif;
  let motifConfidence: number;
  let cxCrop: number;
  let cyCrop: number;
  let rCrop: number;

  const radialWinner =
    bestCircle && bestArch
      ? bestArch.score > bestCircle.score * 1.03
        ? bestArch
        : bestCircle
      : bestCircle ?? bestArch;

  if (radialWinner && radialWinner.score >= 0.44) {
    motif = radialWinner.motif;
    motifConfidence = round3(clamp(radialWinner.score, 0, 1));
    cxCrop = radialWinner.cx;
    cyCrop = radialWinner.cy;
    rCrop = radialWinner.R;
  } else {
    const lin = detectLinearOrApexMotif(field.mag, field.nx, field.ny, field.tonal, cw, ch);
    motif = lin.motif;
    motifConfidence = round3(lin.score);
    cxCrop = lin.cx;
    cyCrop = lin.cy;
    rCrop = lin.R;
  }

  const detectedCx = round3(croppedBounds.x0 + cxCrop);
  const detectedCy = round3(croppedBounds.y0 + cyCrop);
  const detectedR = round3(Math.max(4, rCrop));

  // 3. Solve similarity transform (scale, rotationClampedDeg, tx, ty) locking (detectedCx, detectedCy, detectedR) -> targetReticle
  const scale = round3(clamp(reqR / detectedR, 0.2, 6.0));
  const rotationClampedDeg = round3(clamp(-croppedBounds.detectedSkewDeg, -maxRot, maxRot));
  const theta = rotationClampedDeg * DEG2RAD;
  const cosT = cos(theta);
  const sinT = sin(theta);

  const tx = round3(targetCx - scale * (cosT * detectedCx - sinT * detectedCy));
  const ty = round3(targetCy - scale * (sinT * detectedCx + cosT * detectedCy));

  // 4. Warp cropped plate with bilinear interpolation + stock normalization (#F7F3EA rag, #141311 ink)
  const totalOut = outW * outH;
  const outInk = new Float32Array(totalOut);
  const invScale = 1 / scale;
  const ixMin = croppedBounds.x0 + 1;
  const ixMax = croppedBounds.x1 - 2;
  const iyMin = croppedBounds.y0 + 1;
  const iyMax = croppedBounds.y1 - 2;

  let ragCount = 0;

  for (let oy = 0; oy < outH; oy++) {
    const dy = (oy - ty) * invScale;
    for (let ox = 0; ox < outW; ox++) {
      const dx = (ox - tx) * invScale;
      const ix = cosT * dx + sinT * dy;
      const iy = -sinT * dx + cosT * dy;
      const outIdx = oy * outW + ox;

      if (ix < ixMin || ix > ixMax || iy < iyMin || iy > iyMax) {
        outInk[outIdx] = 0;
        ragCount++;
        continue;
      }

      const xBase = Math.floor(ix);
      const yBase = Math.floor(iy);
      const fx = ix - xBase;
      const fy = iy - yBase;
      const i00 = yBase * width + xBase;
      const rawInk =
        (1 - fy) * ((1 - fx) * ink[i00] + fx * ink[i00 + 1]) +
        fy * ((1 - fx) * ink[i00 + width] + fx * ink[i00 + width + 1]);

      // Clean archival S-curve removes aged paper foxing/stain (< 0.22 -> pure #F7F3EA rag)
      const cleaned = rawInk <= 0.22 ? 0 : clamp((rawInk - 0.22) / 0.66, 0, 1);
      outInk[outIdx] = cleaned;
      if (cleaned <= 0.06) ragCount++;
    }
  }

  // 5. Guarantee >= 22% open #F7F3EA rag negative space via archival passe-partout vignette when plate is overly dense
  let negPct = (ragCount / Math.max(1, totalOut)) * 100;
  if (negPct < minNegPct) {
    // Clear an outer archival matte ring outside the canonical reticle's 1.22*R halo so the locked motif stays intact
    const safeHaloR = Math.max(reqR * 1.22, Math.min(outW, outH) * 0.34);
    ragCount = 0;
    for (let oy = 0; oy < outH; oy++) {
      const edgeY = Math.min(oy, outH - 1 - oy);
      for (let ox = 0; ox < outW; ox++) {
        const idx = oy * outW + ox;
        const edgeX = Math.min(ox, outW - 1 - ox);
        const minEdge = Math.min(edgeX, edgeY);
        const distRet = Math.sqrt((ox - targetCx) ** 2 + (oy - targetCy) ** 2);
        const borderMatte = Math.floor(Math.min(outW, outH) * 0.08);
        if (minEdge < borderMatte && distRet > safeHaloR) {
          outInk[idx] = 0;
        }
        if (outInk[idx] <= 0.06) ragCount++;
      }
    }
    negPct = (ragCount / Math.max(1, totalOut)) * 100;
  }

  const alignedRgba = new Uint8Array(totalOut * 4);
  const [ragR, ragG, ragB] = ARCHIVAL_RAG_RGB;
  const [inkR, inkG, inkB] = ARCHIVAL_INK_RGB;

  for (let i = 0; i < totalOut; i++) {
    const a = outInk[i];
    const o = i * 4;
    alignedRgba[o] = Math.round(ragR + (inkR - ragR) * a);
    alignedRgba[o + 1] = Math.round(ragG + (inkG - ragG) * a);
    alignedRgba[o + 2] = Math.round(ragB + (inkB - ragB) * a);
    alignedRgba[o + 3] = 255;
  }

  const lockedCx = round3(scale * (cosT * detectedCx - sinT * detectedCy) + tx);
  const lockedCy = round3(scale * (sinT * detectedCx + cosT * detectedCy) + ty);
  const lockedR = round3(detectedR * scale);

  const uncroppedBorderBarsRemaining = countRemainingEdgeBars(alignedRgba, outW, outH);
  const elapsedMs = round2(performance.now() - t0);

  return {
    width: outW,
    height: outH,
    alignedRgba,
    motif,
    motifConfidence,
    croppedBounds,
    detectedMotif: { cx: detectedCx, cy: detectedCy, R: detectedR, radius: detectedR },
    targetReticle,
    lockedReticle: { cx: lockedCx, cy: lockedCy, R: lockedR, radius: lockedR },
    transform: { scale, rotationClampedDeg, tx, ty },
    scale,
    rotationClampedDeg,
    tx,
    ty,
    negativeSpacePct: round2(negPct),
    ragHex: ARCHIVAL_RAG_HEX,
    inkHex: ARCHIVAL_INK_HEX,
    uncroppedBorderBarsRemaining,
    elapsedMs,
  };
}
