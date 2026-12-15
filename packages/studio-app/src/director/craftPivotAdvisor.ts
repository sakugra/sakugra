/**
 * Tool-Native Proportion, Silhouette Seam-Leak & Iteration-Spin Pivot Engine (`craftPivotAdvisor.ts`).
 *
 * Zero pre-prompting geometric & cinematographic self-correction:
 *  1. `analyzeActorProportions`: checks per-`partId`/actor 3D & projected 2D bounding-box
 *     aspect ratios (`widthToHeight`, `depthToHeight`, `sminLateralBloatPct`) against
 *     canonical physical envelopes (`humanoid_standing`, `automobile_coupe`, `portrait_bust`,
 *     `greatsword_blade`, `cathedral_arch`).
 *  2. `analyzeSilhouetteMystery`: measures `interiorExposureRatio` and internal normal/shade
 *     `jointSeamVisibility` inside dark/noir/backlit silhouettes (flagging midtone fill > 0.18
 *     exposing raw capsule joints).
 *  3. `adviseCreativePivot`: detects >= 3-iteration geometry spin or high joint-seam leaks and
 *     proposes medium-native Cinematographer's Obfuscation Pivots (`lostEdgeShadowSink`,
 *     `groundMistOcclusion`, `rakingBacklightShift`, `foregroundOpticVeil`) with ready-to-apply
 *     parameter diffs.
 */
import { clamp } from '@sakugra/contracts';
import type { DirectorTuple } from './directorCorpusLogger.ts';

export type CanonicalEnvelopeKind =
  | 'humanoid_standing'
  | 'automobile_coupe'
  | 'portrait_bust'
  | 'greatsword_blade'
  | 'cathedral_arch';

export interface PhysicalEnvelopeSpec {
  readonly kind: CanonicalEnvelopeKind;
  readonly widthToHeight: readonly [number, number];
  readonly depthToHeight: readonly [number, number];
  readonly maxSminLateralBloatPct: number;
  readonly label: string;
}

export const CANONICAL_PHYSICAL_ENVELOPES: Readonly<Record<CanonicalEnvelopeKind, PhysicalEnvelopeSpec>> = {
  humanoid_standing: {
    kind: 'humanoid_standing',
    widthToHeight: [0.22, 0.68],
    depthToHeight: [0.12, 0.52],
    maxSminLateralBloatPct: 12,
    label: 'Standing humanoid figure (upright ~1.75m)',
  },
  automobile_coupe: {
    kind: 'automobile_coupe',
    widthToHeight: [1.05, 1.85],
    depthToHeight: [2.1, 4.25],
    maxSminLateralBloatPct: 14,
    label: 'Sports/GT automobile coupe (~1.85m W x 1.30m H x 4.5m L)',
  },
  portrait_bust: {
    kind: 'portrait_bust',
    widthToHeight: [0.55, 1.18],
    depthToHeight: [0.42, 1.08],
    maxSminLateralBloatPct: 10,
    label: 'Sculpted head, neck & shoulder portrait bust',
  },
  greatsword_blade: {
    kind: 'greatsword_blade',
    widthToHeight: [0.05, 0.34],
    depthToHeight: [0.01, 0.16],
    maxSminLateralBloatPct: 8,
    label: 'Upright longsword / greatsword relic',
  },
  cathedral_arch: {
    kind: 'cathedral_arch',
    widthToHeight: [0.26, 0.88],
    depthToHeight: [0.14, 1.5],
    maxSminLateralBloatPct: 12,
    label: 'Soaring Gothic / Romanesque portal arch',
  },
};

export const MAX_NOIR_MIDTONE_FILL = 0.18;
export const MAX_JOINT_SEAM_VISIBILITY = 0.2;
export const SPIN_ITERATION_THRESHOLD = 3;

export interface ActorBounds3D {
  readonly width: number;
  readonly height: number;
  readonly depth?: number;
  /** Unblended hard-primitive lateral width before polynomial `smin` smooth union. */
  readonly unblendedWidth?: number;
}

export interface ActorBbox3DMinMax {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface ActorBounds2D {
  readonly widthPx: number;
  readonly heightPx: number;
  readonly unblendedWidthPx?: number;
}

export interface ActorProportionInput {
  readonly actorId: string;
  readonly partId?: string;
  readonly envelope?: CanonicalEnvelopeKind;
  readonly bounds3d?: ActorBounds3D;
  readonly bbox3d?: ActorBbox3DMinMax;
  readonly bounds2d?: ActorBounds2D;
  /** Optional raster mask (`frameWidth * frameHeight`) to measure projected 2D bounding box directly. */
  readonly partMask?: Uint8Array | Uint8ClampedArray | readonly number[];
  readonly frameWidth?: number;
  readonly frameHeight?: number;
  /** Smooth-union `smin` radius `k` in world units (used to estimate lateral bloat when `unblendedWidth` is omitted). */
  readonly sminRadius?: number;
  /** Explicit measured lateral bloat percentage if already computed by the SDF mesher. */
  readonly sminLateralBloatPct?: number;
}

export interface ActorProportionFinding {
  readonly actorId: string;
  readonly partId: string | null;
  readonly envelope: CanonicalEnvelopeKind;
  readonly ok: boolean;
  readonly widthToHeight: number;
  readonly projected2dWidthToHeight: number | null;
  readonly depthToHeight: number | null;
  readonly sminLateralBloatPct: number;
  readonly violations: readonly string[];
  readonly fixSuggestion: string | null;
}

export interface ActorProportionReport {
  readonly ok: boolean;
  readonly actors: readonly ActorProportionFinding[];
  readonly failures: readonly string[];
}

export interface SilhouetteMysteryInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly subjectMask?: Uint8Array | Uint8ClampedArray | readonly number[];
  /** Optional G-buffer normal pass (`width * height * 4`). */
  readonly normalRgba?: Uint8Array;
  /** Optional per-pixel `partId` map (`width * height`; distinct IDs > 0 denote separate rig capsules/parts). */
  readonly partIdMap?: Uint8Array | Uint16Array | Int32Array | readonly number[];
  /** Width of the outer rim band (in px) excluded from interior dark-core exposure measurement (default 2). */
  readonly rimBandPx?: number;
  /** Maximum permitted interior midtone exposure in dark/noir/backlit cuts (default 0.18). */
  readonly maxInteriorExposure?: number;
  /** Maximum permitted internal capsule joint seam visibility in `[0..1]` (default 0.20). */
  readonly maxJointSeamVisibility?: number;
}

export interface SilhouetteMysteryReport {
  readonly ok: boolean;
  readonly interiorExposureRatio: number;
  readonly rimLuminanceMean: number;
  readonly jointSeamVisibility: number;
  readonly overexposedInterior: boolean;
  readonly jointSeamLeak: boolean;
  readonly findings: readonly string[];
}

export type CinematographerPivotKind =
  | 'lostEdgeShadowSink'
  | 'groundMistOcclusion'
  | 'rakingBacklightShift'
  | 'foregroundOpticVeil';

export interface CinematographerObfuscationPivot {
  readonly kind: CinematographerPivotKind;
  readonly title: string;
  readonly rationale: string;
  readonly paramDiff: Readonly<Record<string, number | string | boolean | Readonly<Record<string, unknown>>>>;
}

export interface PivotIterationSample {
  readonly iteration?: number;
  readonly subject?: string;
  readonly actorId?: string;
  readonly seamScore?: number;
  readonly silhouetteScore?: number;
  readonly proportionError?: number;
  readonly jointSeamVisibility?: number;
  readonly interiorExposureRatio?: number;
  readonly geometryChanged?: boolean;
  readonly params?: Readonly<Record<string, unknown>>;
}

export interface CreativePivotInput {
  readonly subject: string;
  readonly actorId?: string;
  readonly cartridgeId?: string;
  /** Explicit iteration metrics on the active subject/actor. */
  readonly prevRenders?: readonly PivotIterationSample[];
  /** Optional `DirectorTuple[]` episode corpus history for automatic spin extraction. */
  readonly episodes?: readonly Pick<
    DirectorTuple,
    'id' | 'subject' | 'cartridgeId' | 'params' | 'qa' | 'deltaFromPrevId' | 'paramDelta'
  >[];
  readonly currentMystery?: SilhouetteMysteryReport;
  readonly currentProportions?: ActorProportionReport;
  readonly jointSeamVisibility?: number;
  readonly interiorExposureRatio?: number;
  /** Minimum per-step score gain required to avoid counting an iteration as spinning (default 0.03). */
  readonly minImprovementDelta?: number;
}

export interface CreativePivotAdvice {
  readonly shouldPivot: boolean;
  readonly iterationSpinDetected: boolean;
  readonly consecutiveSpinIterations: number;
  readonly highJointSeamLeak: boolean;
  readonly reason: string;
  readonly recommendedPivot: CinematographerObfuscationPivot | null;
  readonly pivots: readonly CinematographerObfuscationPivot[];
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

function inferEnvelopeKind(actorId: string, partId?: string): CanonicalEnvelopeKind {
  const s = `${actorId} ${partId ?? ''}`.toLowerCase();
  if (/(car|coupe|vehicle|sedan|auto|chassis)/.test(s)) return 'automobile_coupe';
  if (/(bust|head|portrait|face|statue_head)/.test(s)) return 'portrait_bust';
  if (/(sword|blade|katana|dagger|greatsword|claymore)/.test(s)) return 'greatsword_blade';
  if (/(arch|portal|doorway|nave|vault|cathedral)/.test(s)) return 'cathedral_arch';
  return 'humanoid_standing';
}

function measure2DBoundsFromMask(
  mask: Uint8Array | Uint8ClampedArray | readonly number[],
  w: number,
  h: number,
): ActorBounds2D | null {
  let minX = w, maxX = -1, minY = h, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { widthPx: maxX - minX + 1, heightPx: maxY - minY + 1 };
}

/**
 * Audit per-actor / per-part 3D & projected 2D bounding-box aspect ratios and `smin` lateral bloat
 * against canonical physical envelopes. Catches a `2.38:1` wide pancake coupe on frame 1.
 */
export function analyzeActorProportions(
  input: ActorProportionInput | readonly ActorProportionInput[],
): ActorProportionReport {
  const list: readonly ActorProportionInput[] = Array.isArray(input)
    ? (input as readonly ActorProportionInput[])
    : [input as ActorProportionInput];
  const actors: ActorProportionFinding[] = [];
  const failures: string[] = [];

  for (const item of list) {
    const envKind = item.envelope ?? inferEnvelopeKind(item.actorId, item.partId);
    const spec = CANONICAL_PHYSICAL_ENVELOPES[envKind];

    let b3 = item.bounds3d ?? null;
    if (!b3 && item.bbox3d) {
      b3 = {
        width: Math.max(1e-6, item.bbox3d.max[0] - item.bbox3d.min[0]),
        height: Math.max(1e-6, item.bbox3d.max[1] - item.bbox3d.min[1]),
        depth: Math.max(1e-6, item.bbox3d.max[2] - item.bbox3d.min[2]),
      };
    }

    let b2 = item.bounds2d ?? null;
    if (!b2 && item.partMask && item.frameWidth && item.frameHeight) {
      b2 = measure2DBoundsFromMask(item.partMask, item.frameWidth, item.frameHeight);
    }

    const ratio3d = b3 ? b3.width / Math.max(1e-6, b3.height) : null;
    const ratio2d = b2 ? b2.widthPx / Math.max(1e-6, b2.heightPx) : null;
    const widthToHeight = round4(ratio3d ?? ratio2d ?? 1);
    const projected2dWidthToHeight = ratio2d !== null ? round4(ratio2d) : null;
    const depthToHeight =
      b3 && typeof b3.depth === 'number' ? round4(b3.depth / Math.max(1e-6, b3.height)) : null;

    let bloatPct = 0;
    if (typeof item.sminLateralBloatPct === 'number') {
      bloatPct = item.sminLateralBloatPct;
    } else if (b3?.unblendedWidth && b3.unblendedWidth > 0) {
      bloatPct = ((b3.width - b3.unblendedWidth) / b3.unblendedWidth) * 100;
    } else if (b2?.unblendedWidthPx && b2.unblendedWidthPx > 0) {
      bloatPct = ((b2.widthPx - b2.unblendedWidthPx) / b2.unblendedWidthPx) * 100;
    } else if (typeof item.sminRadius === 'number' && item.sminRadius > 0) {
      const refW = b3?.width ?? 1.5;
      const baseW = Math.max(0.1, refW - 0.7 * item.sminRadius);
      bloatPct = ((0.7 * item.sminRadius) / baseW) * 100;
    }
    const sminLateralBloatPct = round2(Math.max(0, bloatPct));

    const violations: string[] = [];
    const [minWH, maxWH] = spec.widthToHeight;

    if (widthToHeight > maxWH) {
      violations.push(
        `PROPORTION_PANCAKE_WIDE: ${item.actorId} widthToHeight=${widthToHeight}:1 exceeds ${envKind} upper envelope ${maxWH}:1.`,
      );
    } else if (widthToHeight < minWH) {
      violations.push(
        `PROPORTION_PINCHED_NARROW: ${item.actorId} widthToHeight=${widthToHeight}:1 is narrower than ${envKind} lower envelope ${minWH}:1.`,
      );
    }

    if (
      projected2dWidthToHeight !== null &&
      ratio3d !== null &&
      projected2dWidthToHeight > maxWH * 1.18
    ) {
      violations.push(
        `PROJECTED_2D_PANCAKE_WIDE: ${item.actorId} projected 2D widthToHeight=${projected2dWidthToHeight}:1 exceeds screen envelope ${(maxWH * 1.18).toFixed(2)}:1.`,
      );
    }

    if (depthToHeight !== null) {
      const [minDH, maxDH] = spec.depthToHeight;
      if (depthToHeight < minDH || depthToHeight > maxDH) {
        violations.push(
          `PROPORTION_DEPTH_SKEW: ${item.actorId} depthToHeight=${depthToHeight}:1 falls outside ${envKind} [${minDH}..${maxDH}].`,
        );
      }
    }

    if (sminLateralBloatPct > spec.maxSminLateralBloatPct) {
      violations.push(
        `SMIN_LATERAL_BLOAT: ${item.actorId} polynomial smin bloat ${sminLateralBloatPct}% exceeds ${spec.maxSminLateralBloatPct}% ceiling.`,
      );
    }

    let fixSuggestion: string | null = null;
    if (violations.length > 0) {
      const targetMidWH = 0.5 * (minWH + maxWH);
      const scaleW = round2(targetMidWH / Math.max(0.05, widthToHeight));
      fixSuggestion =
        widthToHeight > maxWH
          ? `Scale "${item.actorId}" lateral X half-extents by ${scaleW}x (or raise vertical Y height by ${round2(1 / Math.max(0.1, scaleW))}x) and clamp smin blend radius so widthToHeight lands near ${round2(targetMidWH)}:1.`
          : sminLateralBloatPct > spec.maxSminLateralBloatPct
            ? `Reduce "${item.actorId}" smin smooth-union radius k by 45% or subtract k*0.35 from lateral capsule half-widths.`
            : `Adjust "${item.actorId}" bounding extents into ${envKind} widthToHeight [${minWH}..${maxWH}] and depthToHeight [${spec.depthToHeight[0]}..${spec.depthToHeight[1]}].`;
      failures.push(...violations);
    }

    actors.push({
      actorId: item.actorId,
      partId: item.partId ?? null,
      envelope: envKind,
      ok: violations.length === 0,
      widthToHeight,
      projected2dWidthToHeight,
      depthToHeight,
      sminLateralBloatPct,
      violations,
      fixSuggestion,
    });
  }

  return {
    ok: failures.length === 0,
    actors,
    failures,
  };
}

function erodeBinaryMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  let curr = mask;
  for (let r = 0; r < radius; r++) {
    const next = new Uint8Array(width * height);
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (curr[i] && curr[i - 1] && curr[i + 1] && curr[i - width] && curr[i + width]) {
          next[i] = 1;
        }
      }
    }
    curr = next;
  }
  return curr;
}

/**
 * Measure interior shadow mystery (`interiorExposureRatio`) and internal capsule/part
 * `jointSeamVisibility` inside dark/noir/backlit silhouettes.
 */
export function analyzeSilhouetteMystery(input: SilhouetteMysteryInput): SilhouetteMysteryReport {
  const {
    width,
    height,
    rgba,
    normalRgba,
    partIdMap,
    rimBandPx = 2,
    maxInteriorExposure = MAX_NOIR_MIDTONE_FILL,
    maxJointSeamVisibility = MAX_JOINT_SEAM_VISIBILITY,
  } = input;

  const total = width * height;
  if (rgba.length !== total * 4) {
    throw new Error(`analyzeSilhouetteMystery rgba length ${rgba.length} !== ${total * 4}`);
  }

  const mask = new Uint8Array(total);
  if (input.subjectMask) {
    for (let i = 0; i < total; i++) mask[i] = input.subjectMask[i] > 0 ? 1 : 0;
  } else if (partIdMap) {
    for (let i = 0; i < total; i++) mask[i] = partIdMap[i] > 0 ? 1 : 0;
  } else {
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      mask[i] = rgba[o + 3] >= 16 && luma01(rgba[o], rgba[o + 1], rgba[o + 2]) > 0.03 ? 1 : 0;
    }
  }

  const effectiveErode = Math.max(1, Math.min(rimBandPx, Math.floor(Math.min(width, height) / 8)));
  const interior = erodeBinaryMask(mask, width, height, effectiveErode);

  const lumas = new Float32Array(total);
  let interiorSum = 0;
  let interiorCnt = 0;
  let rimSum = 0;
  let rimCnt = 0;

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const yVal = luma01(rgba[o], rgba[o + 1], rgba[o + 2]);
    lumas[i] = yVal;
    if (interior[i]) {
      interiorSum += yVal;
      interiorCnt++;
    } else if (mask[i]) {
      rimSum += yVal;
      rimCnt++;
    }
  }

  const interiorExposureRatio = interiorCnt > 0 ? round4(interiorSum / interiorCnt) : 0;
  const rimLuminanceMean = rimCnt > 0 ? round4(rimSum / rimCnt) : 0;

  const normalStepAt = (a: number, b: number): number => {
    if (!normalRgba) return 0;
    const ao = a * 4, bo = b * 4;
    const ax = normalRgba[ao] / 127.5 - 1, ay = normalRgba[ao + 1] / 127.5 - 1, az = normalRgba[ao + 2] / 127.5 - 1;
    const bx = normalRgba[bo] / 127.5 - 1, by = normalRgba[bo + 1] / 127.5 - 1, bz = normalRgba[bo + 2] / 127.5 - 1;
    return Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2);
  };

  let seamAccum = 0;
  let seamPairs = 0;
  let hasExplicitPartSeams = false;

  if (partIdMap) {
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const p = y * width + x;
        if (!interior[p] || partIdMap[p] <= 0) continue;
        for (const q of [p + 1, p + width]) {
          if (!interior[q] || partIdMap[q] <= 0 || partIdMap[p] === partIdMap[q]) continue;
          hasExplicitPartSeams = true;
          seamPairs++;
          const localLight = Math.max(lumas[p], lumas[q]);
          // If submerged in deep basalt shadow (<= 0.11), the joint seam is hidden from the eye
          const exposureGate = clamp((localLight - 0.1) / 0.22, 0, 1);
          const dLuma = Math.abs(lumas[p] - lumas[q]);
          const dNorm = normalStepAt(p, q);
          const rawCrease = Math.max(dLuma * 3.2, dNorm * 0.85, 0.35);
          seamAccum += clamp(exposureGate * rawCrease, 0, 1);
        }
      }
    }
  }

  if (!hasExplicitPartSeams) {
    // Fallback without partIdMap: detect lit interior shade cliffs / V-groove capsule creases
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const p = y * width + x;
        if (!interior[p]) continue;
        for (const q of [p + 1, p + width]) {
          if (!interior[q]) continue;
          const dLuma = Math.abs(lumas[p] - lumas[q]);
          const dNorm = normalStepAt(p, q);
          if (dLuma < 0.045 && dNorm < 0.18) continue;
          seamPairs++;
          const localLight = Math.max(lumas[p], lumas[q]);
          const exposureGate = clamp((localLight - 0.11) / 0.22, 0, 1);
          const creaseStrength = Math.max(dLuma * 3.0, dNorm * 0.8);
          seamAccum += clamp(exposureGate * creaseStrength, 0, 1);
        }
      }
    }
  }

  // Scale seam visibility by both mean seam contrast and interior midtone exposure
  const rawSeamMean = seamPairs > 0 ? seamAccum / seamPairs : 0;
  const jointSeamVisibility = round4(clamp(rawSeamMean, 0, 1));

  const overexposedInterior = interiorExposureRatio > maxInteriorExposure;
  const jointSeamLeak = jointSeamVisibility > maxJointSeamVisibility;
  const findings: string[] = [];

  if (overexposedInterior) {
    findings.push(
      `INTERIOR_MIDTONE_OVEREXPOSED: interiorExposureRatio=${interiorExposureRatio} exceeds noir ceiling ${maxInteriorExposure}, destroying silhouette mystery.`,
    );
  }
  if (jointSeamLeak) {
    findings.push(
      `CAPSULE_JOINT_SEAM_LEAK: internal jointSeamVisibility=${jointSeamVisibility} exceeds ${maxJointSeamVisibility}; midtone fill exposes raw primitive intersections.`,
    );
  }

  return {
    ok: !overexposedInterior && !jointSeamLeak,
    interiorExposureRatio,
    rimLuminanceMean,
    jointSeamVisibility,
    overexposedInterior,
    jointSeamLeak,
    findings,
  };
}

function buildObfuscationPivots(cartridgeId?: string): readonly CinematographerObfuscationPivot[] {
  const id = cartridgeId ?? 'raymarched_pbr_noir';
  return [
    {
      kind: 'lostEdgeShadowSink',
      title: 'Lost-Edge Tenebrist Shadow Sink',
      rationale: `Drop interior midtone fill below 0.08 so raw capsule joints sink into #141311 velvet umbra while preserving a razor 2px rim carve on ${id}.`,
      paramDiff: {
        ambientFill: 0.05,
        shadowFloorCrush: 0.88,
        lostEdgeRatio: 0.8,
        rimContrastBoost: 1.3,
      },
    },
    {
      kind: 'rakingBacklightShift',
      title: '158-Deg Raking Backlight Silhouette Shift',
      rationale: 'Swing the key light behind the actor at 158 deg azimuth so front-lit primitive seams become pure graphic counterchange.',
      paramDiff: {
        keyLightAzimuthDeg: 158,
        keyLightElevationDeg: 22,
        fillToKeyRatio: 0.06,
        rimHighlightWidthPx: 2,
      },
    },
    {
      kind: 'groundMistOcclusion',
      title: 'Ankle/Chassis Volumetric Ground-Mist Occlusion',
      rationale: 'Float a low depth-anchored mist plane across the lower 26% of the stage to mask foot-ground contact seams and wheel-well gaps.',
      paramDiff: {
        groundMistDensity: 0.62,
        groundMistHeightFrac: 0.26,
        depthFogStart: 0.35,
      },
    },
    {
      kind: 'foregroundOpticVeil',
      title: 'Single-Accent Refractive Foreground Optic Veil',
      rationale: 'Place 1 disciplined medium-harmonious fluted-glass / umbra framing veil across the joint transition zone (honoring <= 2 accent Restraint Law).',
      paramDiff: {
        optics: { flutedGlass: { strength: 0.48, columnPitchPx: 14 } },
        foregroundShadowFrameFrac: 0.16,
      },
    },
  ];
}

function extractSamplesFromEpisodes(
  subject: string,
  episodes: readonly Pick<
    DirectorTuple,
    'id' | 'subject' | 'cartridgeId' | 'params' | 'qa' | 'deltaFromPrevId' | 'paramDelta'
  >[],
): PivotIterationSample[] {
  const matching = episodes.filter((e) => e.subject === subject);
  return matching.map((ep, idx) => {
    const p = ep.params ?? {};
    const seamVis = typeof p.jointSeamVisibility === 'number' ? p.jointSeamVisibility : undefined;
    const silScore =
      typeof p.silhouetteScore === 'number'
        ? p.silhouetteScore
        : ep.qa?.visualPass === true
          ? 0.9
          : 0.45;
    return {
      iteration: idx,
      subject: ep.subject,
      silhouetteScore: silScore,
      jointSeamVisibility: seamVis,
      geometryChanged: ep.deltaFromPrevId !== null || idx === 0,
    };
  });
}

function sampleQualityScore(s: PivotIterationSample): number {
  if (typeof s.silhouetteScore === 'number') return s.silhouetteScore;
  const seamPenalty = s.jointSeamVisibility ?? s.seamScore ?? 0;
  const propPenalty = s.proportionError ?? 0;
  const expPenalty =
    typeof s.interiorExposureRatio === 'number' && s.interiorExposureRatio > MAX_NOIR_MIDTONE_FILL
      ? s.interiorExposureRatio - MAX_NOIR_MIDTONE_FILL
      : 0;
  return clamp(1 - seamPenalty - propPenalty - expPenalty, 0, 1);
}

/**
 * Track consecutive geometry iterations on the same subject/actor; when `>= 3` iterations spin
 * without improving silhouette/seam scores (or when `jointSeamVisibility` is high), recommend
 * medium-native Cinematographer's Obfuscation Pivots with ready-to-apply `paramDiff`s.
 */
export function adviseCreativePivot(input: CreativePivotInput): CreativePivotAdvice {
  const minGain = input.minImprovementDelta ?? 0.03;
  const rawSamples: PivotIterationSample[] = [
    ...(input.prevRenders ?? []).filter(
      (s) =>
        (!s.subject || s.subject === input.subject) &&
        (!input.actorId || !s.actorId || s.actorId === input.actorId),
    ),
    ...(input.episodes ? extractSamplesFromEpisodes(input.subject, input.episodes) : []),
  ];

  const currentJointVis =
    input.jointSeamVisibility ??
    input.currentMystery?.jointSeamVisibility ??
    (rawSamples.length > 0 ? rawSamples[rawSamples.length - 1].jointSeamVisibility ?? 0 : 0);

  const currentExposure =
    input.interiorExposureRatio ??
    input.currentMystery?.interiorExposureRatio ??
    (rawSamples.length > 0 ? rawSamples[rawSamples.length - 1].interiorExposureRatio ?? 0 : 0);

  // Count trailing consecutive iterations without meaningful quality gain
  let consecutiveSpin = 0;
  if (rawSamples.length >= SPIN_ITERATION_THRESHOLD) {
    const scores = rawSamples.map(sampleQualityScore);
    let bestSoFar = scores[0];
    consecutiveSpin = 1;
    for (let i = 1; i < scores.length; i++) {
      const gain = scores[i] - bestSoFar;
      if (gain < minGain) {
        consecutiveSpin++;
      } else {
        consecutiveSpin = 1;
      }
      if (scores[i] > bestSoFar) bestSoFar = scores[i];
    }
  }

  const iterationSpinDetected = consecutiveSpin >= SPIN_ITERATION_THRESHOLD;
  const highJointSeamLeak =
    currentJointVis > MAX_JOINT_SEAM_VISIBILITY || currentExposure > MAX_NOIR_MIDTONE_FILL;
  const shouldPivot = iterationSpinDetected || highJointSeamLeak;

  const allPivots = buildObfuscationPivots(input.cartridgeId);
  if (!shouldPivot) {
    return {
      shouldPivot: false,
      iterationSpinDetected: false,
      consecutiveSpinIterations: consecutiveSpin,
      highJointSeamLeak: false,
      reason: `Subject "${input.subject}" has clean silhouette mystery (jointSeamVisibility=${round4(currentJointVis)}) with no geometry spin (${consecutiveSpin}/${SPIN_ITERATION_THRESHOLD}).`,
      recommendedPivot: null,
      pivots: [],
    };
  }

  // Rank pivots according to dominant defect
  const hasLowerChassisOrFootIssue =
    input.currentProportions?.actors.some((a) => !a.ok && a.envelope === 'automobile_coupe') ?? false;
  const ordered = [...allPivots].sort((a, b) => {
    const rank = (k: CinematographerPivotKind): number => {
      if (currentExposure > MAX_NOIR_MIDTONE_FILL && k === 'lostEdgeShadowSink') return 0;
      if (hasLowerChassisOrFootIssue && k === 'groundMistOcclusion') return 0;
      if (highJointSeamLeak && k === 'rakingBacklightShift') return 1;
      if (k === 'lostEdgeShadowSink') return 1;
      if (k === 'groundMistOcclusion') return 2;
      if (k === 'rakingBacklightShift') return 3;
      return 4;
    };
    return rank(a.kind) - rank(b.kind);
  });

  const reasonParts: string[] = [];
  if (iterationSpinDetected) {
    reasonParts.push(
      `${consecutiveSpin} consecutive geometry iterations on "${input.subject}" failed to improve silhouette/seam score by >= ${minGain}`,
    );
  }
  if (highJointSeamLeak) {
    reasonParts.push(
      `internal capsule seams are exposed (jointSeamVisibility=${round4(currentJointVis)}, interiorExposureRatio=${round4(currentExposure)})`,
    );
  }
  const reason = `Bail out of raw SDF/capsule micro-tweaking: ${reasonParts.join(' and ')}. Apply "${ordered[0].kind}" to solve readability cinematographically in 1 step.`;

  return {
    shouldPivot: true,
    iterationSpinDetected,
    consecutiveSpinIterations: consecutiveSpin,
    highJointSeamLeak,
    reason,
    recommendedPivot: ordered[0],
    pivots: ordered,
  };
}
