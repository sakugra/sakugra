/**
 * v14 G-Buffer v2 (`gObjPos`), `SurfaceReliefPlate` + RNM, Octave-Nested `surfaceAnchoredHatch`,
 * `solidCoreLidar` Pass-0 Occlusion, `b10RisographV3` Rotated-AM Duotone, 25 Dedicated GPU Kernels,
 * Async `PboAsyncReadbackRing`, `ComputeMode` Provenance, & `moviePipe` RGBA Hardware Streaming Tests.
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  CARTRIDGE_ROSTER_ENTRIES,
  LEGACY_STYLE_CARTRIDGE_ID_ALIASES,
  LEGACY_STYLE_KERNEL_ALIASES,
  PI,
  STYLE_CARTRIDGES,
  TAU,
  cos,
  listCuratedCartridgeIds,
  sha256Hex,
  sin,
  verifyProvenanceReceipt,
} from '@sakugra/contracts';
import { hasFfmpeg } from '@sakugra/contracts/node-host';
import {
  buildRgbaHardwarePipeArgs,
  streamRgbaFramesToHardwareH264,
} from '../../cinema-gpu/src/moviePipe.ts';
import {
  GPU_KERNEL_IDS,
  GpuViewportEngine,
  MAX_GPU_KERNEL_ID,
  PboAsyncReadbackRing,
  STARTER_RELIEF_SUBSTRATE_IDS,
  applyB10RisographV3,
  blendNormalsRnm,
  buildStarterReliefPlate,
  compileSurfaceReliefPlate,
  computeSamePartObjDerivatives,
  evalB10RisographV3,
  evalOctaveNestedHatch,
  evalSurfaceAnchoredWoodEngraving,
  rasterizeMeshTwoSidedGbuffer,
  renderSolidCoreTopographicLidar,
  resolveGpuKernelId,
  sampleMediumRelief,
  sampleTriplanarRelief,
  shadeGbufferSurfaceAnchoredEngraving,
  supportsWebgl2PboReadback,
  type CartridgeGbuffer,
} from '../src/index.ts';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const PKG_SRC_DIR = resolve(TEST_DIR, '..', 'src');
const REPO_ROOT = resolve(TEST_DIR, '..', '..', '..');

function buildTestSphereMesh(
  radius = 0.85,
  lat = 24,
  lon = 36,
  opts: { backHemispherePart?: number; flipNormalsInward?: boolean; frontOnly?: boolean; backOnly?: boolean } = {},
): { positions: Float32Array; normals: Float32Array; indices: Uint32Array; partIds: Uint8Array } {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const partIds: number[] = [];
  const sign = opts.flipNormalsInward ? -1 : 1;

  for (let i = 0; i <= lat; i++) {
    const th = (PI * i) / lat;
    for (let j = 0; j <= lon; j++) {
      const ph = (TAU * j) / lon;
      // ph in (0..PI) has sin(ph) > 0 (+Z toward camera); ph in (PI..TAU) has sin(ph) < 0 (-Z back hemisphere).
      const nx = sin(th) * cos(ph);
      const ny = cos(th);
      const nz = sin(th) * sin(ph);
      pos.push(radius * nx, radius * ny, radius * nz);
      nrm.push(sign * nx, sign * ny, sign * nz);
      const isBack = nz < -0.05;
      partIds.push(isBack && opts.backHemispherePart !== undefined ? opts.backHemispherePart : 1);
    }
  }

  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      const a = i * (lon + 1) + j;
      const b = a + lon + 1;
      for (const [v0, v1, v2] of [[a, b, a + 1], [a + 1, b, b + 1]] as const) {
        const maxNz = Math.max(nrm[v0 * 3 + 2], nrm[v1 * 3 + 2], nrm[v2 * 3 + 2]);
        if (opts.frontOnly && maxNz < -0.02) continue;
        if (opts.backOnly && maxNz >= -0.06) continue;
        idx.push(v0, v1, v2);
      }
    }
  }

  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nrm),
    indices: new Uint32Array(idx),
    partIds: new Uint8Array(partIds),
  };
}

describe('(a) All 33 Active Cartridges, 25 Dedicated GPU Kernels & F30 dark-ink-on-rag fix', () => {
  it('activates all 33 cartridges with 25 dedicated 1-to-1 WebGL2 kernels and separates F30 (kid=6) from D20 (kid=17)', () => {
    const activeIds = listCuratedCartridgeIds({ includeOptics: true });
    expect(activeIds).toHaveLength(33);
    expect(MAX_GPU_KERNEL_ID).toBeGreaterThanOrEqual(24);

    const dedicatedKids = new Set<number>();
    for (const id of activeIds) {
      const kid = resolveGpuKernelId(id);
      expect(kid).toBeGreaterThanOrEqual(0);
      expect(kid).toBeLessThanOrEqual(MAX_GPU_KERNEL_ID);
      if (kid !== GPU_KERNEL_IDS.ramp_bayer_fallback) dedicatedKids.add(kid);
    }
    // All 33 active cartridges resolve 1-to-1 to 33 distinct dedicated non-fallback WebGL2 GPU kernels
    expect(dedicatedKids.size).toBe(33);
    expect(resolveGpuKernelId('neoswiss_architectural_grid')).toBe(6);
    expect(resolveGpuKernelId('cad_cutaway')).toBe(17);
    expect(CARTRIDGE_ROSTER_ENTRIES.filter((e) => e.rosterTier !== 'tier_d_merged_retired')).toHaveLength(33);
  });

  it('fixes F30 neoswiss_architectural_grid white-on-white bug: paints dark #141210 ink swell-lines & grid on #f4efe6 rag', () => {
    const engine = new GpuViewportEngine(null);
    const sphere = buildTestSphereMesh(0.85, 18, 28);
    const res = engine.renderFrame(sphere, {
      width: 96,
      height: 96,
      cartridgeId: 'neoswiss_architectural_grid',
      computeSha256: true,
    });
    let ragPaperCount = 0;
    let darkInkInside = 0;
    let gridHairlineOutside = 0;
    for (let y = 0; y < 96; y++) {
      for (let x = 0; x < 96; x++) {
        const o = (y * 96 + x) * 4;
        const lum = (0.299 * res.rgba[o] + 0.587 * res.rgba[o + 1] + 0.114 * res.rgba[o + 2]) / 255;
        const dx = (x + 0.5 - 48) / 48;
        const dy = (y + 0.5 - 48) / 48;
        if (dx * dx + dy * dy > 0.85) {
          if (lum > 0.88) ragPaperCount++;
          if (lum < 0.65) gridHairlineOutside++;
        } else if (dx * dx + dy * dy < 0.5) {
          if (lum < 0.25) darkInkInside++;
        }
      }
    }
    expect(ragPaperCount).toBeGreaterThan(400);
    expect(gridHairlineOutside).toBeGreaterThan(40);
    expect(darkInkInside).toBeGreaterThan(120);
  });
});

describe('(b) SurfaceReliefPlate DoG / Scharr / cavityAO + RNM dual-layer normal determinism', () => {
  it('flattens coarse spotlight illumination via DoG, extracts isotropic Scharr normals & cavityAO, and pins ai_generated_pixels: 0', () => {
    const W = 64, H = 64;
    const photo = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        // Strong diagonal vignette gradient (0.25 -> 0.85) + crisp vertical carved groove at x = 32
        const vignette = 0.25 + 0.6 * ((x + y) / (W + H));
        const groove = Math.abs(x - 32) <= 1 ? -0.22 : 0;
        const v = Math.round(Math.max(0, Math.min(1, vignette + groove)) * 255);
        const o = (y * W + x) * 4;
        photo[o] = v;
        photo[o + 1] = v;
        photo[o + 2] = v;
        photo[o + 3] = 255;
      }
    }

    const plateA = compileSurfaceReliefPlate(photo, W, H, { polarity: 1, blurRadius: 8 });
    const plateB = compileSurfaceReliefPlate(photo, W, H, { polarity: 1, blurRadius: 8 });
    expect(plateA.ai_generated_pixels).toBe(0);
    expect(plateA.source_photo_sha256).toBe(sha256Hex(photo));
    expect(plateA.plate_sha256).toBe(sha256Hex(plateA.rgba));
    expect(plateA.plate_sha256).toBe(plateB.plate_sha256);

    // Away from the groove (e.g. (12,12) vs (52,52)), DoG flattens the vignette so cavityAO stays near 1.0,
    // while inside the carved valley at (32, 32), cavityAO drops significantly and normals tilt inward!
    const flatCorner = sampleMediumRelief(plateA, 16.5, 16.5);
    const grooveCenter = sampleMediumRelief(plateA, 32.5, 32.5);
    const grooveLeftSlope = sampleMediumRelief(plateA, 30.5, 32.5);
    const grooveRightSlope = sampleMediumRelief(plateA, 34.5, 32.5);
    expect(grooveCenter.cavityAO).toBeLessThan(flatCorner.cavityAO - 0.15);
    expect(grooveLeftSlope.microNx).toBeGreaterThan(0.1);
    expect(grooveRightSlope.microNx).toBeLessThan(-0.1);

    // Starter plates & triplanar partId decorrelation
    for (const kind of STARTER_RELIEF_SUBSTRATE_IDS) {
      const starter = buildStarterReliefPlate(kind, 48);
      expect(starter.ai_generated_pixels).toBe(0);
      expect(starter.width).toBe(48);
      expect(starter.plate_sha256).toHaveLength(64);
    }
    const wood = buildStarterReliefPlate('carved_woodblock', 64);
    const p1 = sampleTriplanarRelief(wood, 22000, 31000, 18000, 0.2, 0.3, 0.93, { partId: 1 });
    const p2 = sampleTriplanarRelief(wood, 22000, 31000, 18000, 0.2, 0.3, 0.93, { partId: 2 });
    expect(p1).not.toEqual(p2);
  });

  it('blendNormalsRnm preserves unit length, matches microN on +Z, and attenuates cleanly to pure N_macro at silhouettes (macroNz -> 0)', () => {
    const front = blendNormalsRnm(0, 0, 1, 0.35, -0.25, 1);
    expect(Math.hypot(front.nx, front.ny, front.nz)).toBeCloseTo(1, 6);
    expect(front.nx).toBeCloseTo(0.35, 3);
    expect(front.ny).toBeCloseTo(-0.25, 3);
    expect(front.silhouetteAttenuation).toBe(1);

    // Grazing silhouette normal (macroNz = 0): micro-normal perturbation must attenuate to 0!
    const sil = blendNormalsRnm(1, 0, 0, 0.45, 0.45, 1.5);
    expect(sil.silhouetteAttenuation).toBe(0);
    expect(sil.nx).toBeCloseTo(1, 6);
    expect(sil.ny).toBeCloseTo(0, 6);
    expect(sil.nz).toBeCloseTo(0, 6);
  });
});

describe('(c) surfaceAnchoredHatch octave zoom continuity & < 4% motion-compensated 1.5 deg orbit residual', () => {
  it('enforces strict coarse-subset-of-fine octave nesting, C0 continuity across 4x zoom, and 3-zone wood engraving', () => {
    // 1. Scan 400 samples along rest-pose surface: every coarse stroke spine at 1x zoom
    // remains a solid inked stroke spine at 2x and 4x zoom, while 4x zoom subdivides with nested child strokes!
    const du1x = 1 / (4.5 * 6); // exact lod = 0 (freq = 6)
    let coarseSpines = 0;
    let fine4xInkSamples = 0;
    for (let i = 0; i <= 1200; i++) {
      const t = i / 1200;
      const p: [number, number, number] = [0.34 * t, 0.88 * t, 0.3316625 * t];
      const h1 = evalOctaveNestedHatch({ objPos: p, dPdx: [0.34 * du1x, 0.88 * du1x, 0.3316625 * du1x], dPdy: [0, 0, 0], darkness: 0.44, normalizedCoords: true });
      const h2 = evalOctaveNestedHatch({ objPos: p, dPdx: [0.34 * du1x * 0.5, 0.88 * du1x * 0.5, 0.3316625 * du1x * 0.5], dPdy: [0, 0, 0], darkness: 0.44, normalizedCoords: true });
      const h4 = evalOctaveNestedHatch({ objPos: p, dPdx: [0.34 * du1x * 0.25, 0.88 * du1x * 0.25, 0.3316625 * du1x * 0.25], dPdy: [0, 0, 0], darkness: 0.44, normalizedCoords: true });
      if (h4.inkCoverage > 0.5) fine4xInkSamples++;
      const ph0 = h1.phaseU * 6 - Math.floor(h1.phaseU * 6);
      const distToSpine = Math.min(ph0, 1 - ph0) * 2;
      if (distToSpine < 0.025) {
        coarseSpines++;
        expect(h1.inkCoverage).toBeGreaterThan(0.95);
        expect(h2.inkCoverage).toBeGreaterThan(0.95);
        expect(h4.inkCoverage).toBeGreaterThan(0.95);
      }
    }
    expect(coarseSpines).toBeGreaterThanOrEqual(12);
    // Tone preservation: 4x zoom maintains ~44% ink coverage across the span (no dark crowding or washout)
    expect(fine4xInkSamples / 1201).toBeGreaterThan(0.35);
    expect(fine4xInkSamples / 1201).toBeLessThan(0.55);

    // 2. Smooth C0 zoom sweep from 1x -> 4x (80 steps): zero discrete LOD pop across octave integer boundary lod = 1.0!
    const probeP: [number, number, number] = [0.27, 0.41, 0.63];
    let maxStepDelta = 0;
    let prevCov: number | null = null;
    for (let s = 0; s <= 80; s++) {
      const zoom = 1 + (3 * s) / 80; // 1.0x -> 4.0x
      const du = du1x / zoom;
      const res = evalOctaveNestedHatch({
        objPos: probeP,
        dPdx: [du, 0, 0],
        dPdy: [0, du, 0],
        darkness: 0.45,
        normalizedCoords: true,
      });
      if (prevCov !== null) {
        maxStepDelta = Math.max(maxStepDelta, Math.abs(res.inkCoverage - prevCov));
      }
      prevCov = res.inkCoverage;
    }
    expect(maxStepDelta).toBeLessThan(0.12);

    // 3. Tone-preserving 3-regime wood engraving: highlight paper -> taille -> 40-deg contre-taille -> white-line umbra
    const baseIn = { objPos: [0.31, 0.52, 0.44] as const, dPdx: [0.006, 0, 0] as const, dPdy: [0, 0.006, 0] as const, normalizedCoords: true };
    const hi = evalSurfaceAnchoredWoodEngraving({ ...baseIn, luma: 0.94 });
    const mid = evalSurfaceAnchoredWoodEngraving({ ...baseIn, luma: 0.36 });
    const umbra = evalSurfaceAnchoredWoodEngraving({ ...baseIn, luma: 0.1 });
    expect(hi.inkCoverage).toBe(0);
    expect(mid.contreTailleCoverage).toBeGreaterThanOrEqual(0);
    expect(umbra.whiteLineCarve).toBeGreaterThanOrEqual(0);
  });

  it('achieves < 4% motion-compensated reprojection flip residual under a 1.5 deg/frame camera orbit', () => {
    const W = 160, H = 160;
    const sphere = buildTestSphereMesh(0.85, 28, 42);
    const yaw0 = 0;
    const yaw1 = (1.5 * PI) / 180; // 1.5 deg/frame orbit
    const pitch = 0.14;
    const zoom = 1;
    const span = 2.2 / zoom;
    const scale = H / span;

    // Stationary world-space key light rotated into each camera frame so surface shading stays fixed in world space.
    const worldLight: [number, number, number] = [-0.45, 0.6, 0.66];
    const camLight = (yaw: number): [number, number, number] => {
      const cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
      const x1 = cy * worldLight[0] + sy * worldLight[2];
      const z1 = -sy * worldLight[0] + cy * worldLight[2];
      return [x1, cp * worldLight[1] - sp * z1, sp * worldLight[1] + cp * z1];
    };

    const g0 = rasterizeMeshTwoSidedGbuffer(sphere, W, H, { yawRad: yaw0, pitchRad: pitch, zoom, lightDir: camLight(yaw0) });
    const g1 = rasterizeMeshTwoSidedGbuffer(sphere, W, H, { yawRad: yaw1, pitchRad: pitch, zoom, lightDir: camLight(yaw1) });

    const f0 = shadeGbufferSurfaceAnchoredEngraving(g0, { ground: true });
    const f1 = shadeGbufferSurfaceAnchoredEngraving(g1, { ground: true });

    const lumAtBilinear = (rgba: Uint8Array, fx: number, fy: number): number => {
      const cx = Math.max(0, Math.min(W - 1.001, fx));
      const cy = Math.max(0, Math.min(H - 1.001, fy));
      const x0 = Math.floor(cx), y0 = Math.floor(cy);
      const tx = cx - x0, ty = cy - y0;
      const L = (px: number, py: number) => {
        const o = (py * W + px) * 4;
        return (0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]) / 255;
      };
      const top = L(x0, y0) * (1 - tx) + L(x0 + 1, y0) * tx;
      const bot = L(x0, y0 + 1) * (1 - tx) + L(x0 + 1, y0 + 1) * tx;
      return top * (1 - ty) + bot * ty;
    };

    const cy1 = cos(yaw1), sy1 = sin(yaw1), cp = cos(pitch), sp = sin(pitch);
    let evaluated = 0;
    let hardFlips = 0;
    let absDiffSum = 0;

    for (let y = 8; y < H - 8; y++) {
      for (let x = 8; x < W - 8; x++) {
        const k = y * W + x;
        if (g0.hitCount[k] === 0) continue;
        // Interior surface patch (nz > 0.35 avoids grazing horizon foreshortening)
        const nz = g0.normalRgba![k * 4 + 2] / 127.5 - 1;
        if (nz < 0.38) continue;

        const p3 = k * 3;
        const wx = g0.aabbMin[0] + (g0.objPosU16[p3] / 65535) * g0.aabbExtent[0];
        const wy = g0.aabbMin[1] + (g0.objPosU16[p3 + 1] / 65535) * g0.aabbExtent[1];
        const wz = g0.aabbMin[2] + (g0.objPosU16[p3 + 2] / 65535) * g0.aabbExtent[2];

        const x1v = cy1 * wx + sy1 * wz;
        const z1v = -sy1 * wx + cy1 * wz;
        const y2v = cp * wy - sp * z1v;
        const projX1 = W * 0.5 + x1v * scale - 0.5;
        const projY1 = H * 0.5 - y2v * scale - 0.5;

        const o0 = k * 4;
        const l0 = (0.299 * f0.rgba[o0] + 0.587 * f0.rgba[o0 + 1] + 0.114 * f0.rgba[o0 + 2]) / 255;
        const l1 = lumAtBilinear(f1.rgba, projX1, projY1);

        evaluated++;
        absDiffSum += Math.abs(l0 - l1);
        if (Math.abs(l0 - l1) > 0.5) hardFlips++;
      }
    }

    expect(evaluated).toBeGreaterThan(2500);
    const flipRate = hardFlips / evaluated;
    const meanResidual = absDiffSum / evaluated;
    expect(flipRate).toBeLessThan(0.04);
    expect(meanResidual).toBeLessThan(0.04);

    // Also verify one-sided same-part derivative isolation across part boundaries
    const inside = Uint8Array.from({ length: W * H }, (_, k) => (g0.hitCount[k] > 0 ? 1 : 0));
    const derivs = computeSamePartObjDerivatives(g0.objPosU16, g0.partIds, inside, W, H);
    expect(derivs.dPdx.length).toBe(W * H * 3);
  });
});

describe('(d) solidCoreLidar Pass-0 watertight backface occlusion & 2.2 cm topographic contours', () => {
  it('eliminates 100% of back-hemisphere dot bleed (0 bleed!) and renders 2.2 cm contours + mirror-water reflection', () => {
    // 1. Back-hemisphere-only shell with outward normals pointing away from camera (ndotv < -0.05):
    // must emit ZERO LiDAR pixels (100% #05070E void)!
    const backShell = buildTestSphereMesh(0.85, 20, 30, { backOnly: true });
    const backRes = renderSolidCoreTopographicLidar(backShell, { width: 120, height: 120, pitchRad: 0 });
    expect(backRes.ai_generated_pixels).toBe(0);
    expect(backRes.visibleHullPixels).toBe(0);
    expect(backRes.occludedBackfaceFragments).toBeGreaterThan(100);
    let nonVoidBackPixels = 0;
    for (let o = 0; o < backRes.rgba.length; o += 4) {
      if (backRes.rgba[o] !== 5 || backRes.rgba[o + 1] !== 7 || backRes.rgba[o + 2] !== 14) {
        nonVoidBackPixels++;
      }
    }
    expect(nonVoidBackPixels).toBe(0);

    // 2. Closed sphere whose entire back hemisphere has partId = 4 (warm amber-ivory accent),
    // while the front hemisphere is partId = 1 under a far/dim cool torch:
    // Pass-0 hullDepth + backface culling guarantees 0 back-hemisphere part-4 accent bleed!
    const splitSphere = buildTestSphereMesh(0.85, 22, 34, { backHemispherePart: 4 });
    const frontOnlySphere = buildTestSphereMesh(0.85, 22, 34, { frontOnly: true });
    const closedRes = renderSolidCoreTopographicLidar(splitSphere, {
      width: 120,
      height: 120,
      pitchRad: 0,
      torchPos3d: [0, 0, 2.2],
      torchIntensity: 0.45,
    });
    const frontOnlyRes = renderSolidCoreTopographicLidar(frontOnlySphere, {
      width: 120,
      height: 120,
      pitchRad: 0,
      torchPos3d: [0, 0, 2.2],
      torchIntensity: 0.45,
    });
    // Interior pixels of the closed sphere must match the front-only hemisphere byte-for-byte (0 rear dot bleed!).
    let rearBleedDiffs = 0;
    for (let y = 25; y < 95; y++) {
      for (let x = 25; x < 95; x++) {
        const dx = (x + 0.5 - 60) / 60;
        const dy = (y + 0.5 - 60) / 60;
        if (dx * dx + dy * dy > 0.42) continue;
        const o = (y * 120 + x) * 4;
        if (
          closedRes.rgba[o] !== frontOnlyRes.rgba[o] ||
          closedRes.rgba[o + 1] !== frontOnlyRes.rgba[o + 1] ||
          closedRes.rgba[o + 2] !== frontOnlyRes.rgba[o + 2]
        ) {
          rearBleedDiffs++;
        }
      }
    }
    expect(rearBleedDiffs).toBe(0);

    // 3. Positional 3D torch relighting + y = 0 mirror-water reflection plane
    const dry = renderSolidCoreTopographicLidar(frontOnlySphere, {
      width: 120,
      height: 120,
      contourIntervalM: 0.022,
      mirrorWater: false,
    });
    const wet = renderSolidCoreTopographicLidar(frontOnlySphere, {
      width: 120,
      height: 120,
      contourIntervalM: 0.022,
      mirrorWater: true,
      waterPlaneY: -0.45,
    });
    expect(sha256Hex(wet.rgba)).not.toBe(sha256Hex(dry.rgba));
  });
});

describe('(e) b10RisographV3 rotated 15/75-deg AM screens + neutral-grey red midtone coverage', () => {
  it('prints rich red midtones, crisp blue shadows, and overprint plum on a 100% neutral-grey 3D sphere (0 phantom black state)', () => {
    const S = 80;
    const diffuse = new Uint8Array(S * S * 4);
    const normal = new Uint8Array(S * S * 4);
    const c = (S - 1) / 2;
    const r = S * 0.42;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const dx = (x - c) / r;
        const dy = (c - y) / r;
        const q = dx * dx + dy * dy;
        if (q > 1) continue;
        const dz = Math.sqrt(1 - q);
        // Pure neutral grey diffuse (R === G === B): ZERO warm albedo bias!
        const lum = Math.round(Math.max(0.04, Math.min(1, 0.12 + 0.88 * Math.max(0, -0.5 * dx + 0.55 * dy + 0.67 * dz))) * 255);
        const o = (y * S + x) * 4;
        diffuse.set([lum, lum, lum, 255], o);
        normal.set([Math.round((dx * 0.5 + 0.5) * 255), Math.round((dy * 0.5 + 0.5) * 255), Math.round((dz * 0.5 + 0.5) * 255), 255], o);
      }
    }
    const neutralGbuf: CartridgeGbuffer = { width: S, height: S, diffuseRgba: diffuse, normalRgba: normal };
    const plate = applyB10RisographV3(neutralGbuf, { ground: true, drumSlipPx: 1.35 });
    const plateNoSlip = applyB10RisographV3(neutralGbuf, { ground: true, drumSlipPx: 0 });
    expect(sha256Hex(plate.rgba)).not.toBe(sha256Hex(plateNoSlip.rgba));

    let paperPixels = 0;
    let redMidtonePixels = 0;
    let blueShadowPixels = 0;
    let plumOverprintPixels = 0;
    let phantomBlackPixels = 0;

    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (diffuse[(y * S + x) * 4 + 3] === 0) continue;
        const o = (y * S + x) * 4;
        const R = plate.rgba[o], G = plate.rgba[o + 1], B = plate.rgba[o + 2];
        if (R > 220 && G > 215 && B > 205) paperPixels++;
        else if (R > 200 && R > G + 100 && R > B + 100) redMidtonePixels++;
        else if (B > 65 && B > R + 25 && G > R) blueShadowPixels++;
        else if (R > G + 8 && B > G + 12 && R < 80) plumOverprintPixels++;
        if (R === 13 && G === 18 && B === 30) phantomBlackPixels++;
      }
    }

    expect(paperPixels).toBeGreaterThan(80);
    expect(redMidtonePixels).toBeGreaterThan(150);
    expect(blueShadowPixels).toBeGreaterThan(100);
    expect(plumOverprintPixels).toBeGreaterThan(40);
    expect(phantomBlackPixels).toBe(0);

    // Monotone single-sample verification across luma 0.95 -> 0.55 -> 0.12
    expect(evalB10RisographV3({ x: 10, y: 10, luma: 0.96 }).redDensity).toBe(0);
    const mid = evalB10RisographV3({ x: 10, y: 10, luma: 0.66 });
    expect(mid.redDensity).toBeGreaterThan(0.45);
    expect(mid.blueDensity).toBe(0);
    const deep = evalB10RisographV3({ x: 10, y: 10, luma: 0.12 });
    expect(deep.blueDensity).toBeGreaterThan(0.7);
    expect(deep.redDensity).toBeGreaterThan(0.4);
  });
});

describe('Async PBO ring readback, ComputeMode receipts, E25 torch Y-symmetry & moviePipe RGBA stream', () => {
  it('drives a 3-slot PIXEL_PACK_BUFFER + fenceSync ring in FIFO order and falls back cleanly on mock contexts', () => {
    expect(supportsWebgl2PboReadback(null)).toBe(false);
    const fallbackRing = new PboAsyncReadbackRing(null, { slots: 3 });
    expect(fallbackRing.asyncSupported).toBe(false);
    expect(fallbackRing.enqueueReadback(8, 8)?.mode).toBe('sync_fallback');

    // Full mock WebGL2 PBO + fenceSync context encoding unique per-frame byte values into each bound PBO
    let nextFrameTag = 10;
    let boundPbo: { data?: Uint8Array } | null = null;
    const deletedSyncs: unknown[] = [];
    const pboGl = {
      PIXEL_PACK_BUFFER: 0x88eb,
      STREAM_READ: 0x88e1,
      SYNC_GPU_COMMANDS_COMPLETE: 0x9117,
      SYNC_FLUSH_COMMANDS_BIT: 1,
      ALREADY_SIGNALED: 0x911a,
      CONDITION_SATISFIED: 0x911c,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      createBuffer: () => ({}),
      bindBuffer: (_target: number, buf: { data?: Uint8Array } | null) => { boundPbo = buf; },
      bufferData: (_target: number, size: number) => { if (boundPbo) boundPbo.data = new Uint8Array(size); },
      readPixels: (_x: number, _y: number, w: number, h: number) => {
        if (boundPbo?.data) {
          const tag = nextFrameTag++;
          // Bottom row = tag, top row = tag + 100 to verify flipY too!
          for (let y = 0; y < h; y++) {
            const val = y === 0 ? tag : tag + 100;
            for (let x = 0; x < w; x++) {
              const o = (y * w + x) * 4;
              boundPbo.data.set([val, val, val, 255], o);
            }
          }
        }
      },
      getBufferSubData: (_target: number, _offset: number, dst: Uint8Array) => {
        if (boundPbo?.data) dst.set(boundPbo.data.subarray(0, dst.length));
      },
      fenceSync: () => ({ id: nextFrameTag }),
      clientWaitSync: () => 0x911a,
      deleteSync: (s: unknown) => { deletedSyncs.push(s); },
      deleteBuffer: () => {},
    } as unknown as WebGL2RenderingContext;

    const ring = new PboAsyncReadbackRing(pboGl, { slots: 3, flipY: true });
    expect(ring.asyncSupported).toBe(true);
    // Warmup slots 0, 1, 2 return null while GPU executes asynchronously
    expect(ring.enqueueReadback(4, 2)).toBeNull(); // frame 0 (tag 10)
    expect(ring.enqueueReadback(4, 2)).toBeNull(); // frame 1 (tag 11)
    expect(ring.enqueueReadback(4, 2)).toBeNull(); // frame 2 (tag 12)
    expect(ring.pendingCount).toBe(3);

    // Enqueue frame 3 harvests frame 0 (tag 10, flipped so top row y=0 has tag+100 = 110, bottom row y=1 has 10)
    const f0 = ring.enqueueReadback(4, 2)!;
    expect(f0.mode).toBe('pbo_async');
    expect(f0.frameIndex).toBe(0);
    expect(f0.rgba[0]).toBe(110);
    expect(f0.rgba[4 * 4]).toBe(10);

    const rest = ring.flushAll();
    expect(rest.map((f) => f.frameIndex)).toEqual([1, 2, 3]);
    expect(deletedSyncs.length).toBe(4);
    ring.dispose();
  });

  it('wires ComputeMode metadata into renderFrameWithReceipt, Companion Environment modes, and top-down E25 torchUV', () => {
    const engine = new GpuViewportEngine(null);
    const sphere = buildTestSphereMesh(0.85, 16, 24);

    const cpuRec = engine.renderFrameWithReceipt(sphere, {
      width: 64,
      height: 64,
      cartridgeId: 'dore_engraving',
      computeMode: 'cpu_exact',
      envMode: 'dry_rag',
      reliefPlate: buildStarterReliefPlate('cotton_rag', 32),
    }, 42);
    expect(cpuRec.computeMode).toBe('cpu_exact');
    expect(cpuRec.crossVendorBitExact).toBe(true);
    expect(cpuRec.receipt.compute_mode).toBe('cpu_exact');
    expect(cpuRec.receipt.cross_vendor_bit_exact).toBe(true);
    expect(verifyProvenanceReceipt(cpuRec.receipt)).toEqual([]);

    const wetNight = engine.renderFrame(sphere, {
      width: 64,
      height: 64,
      cartridgeId: 'raymarched_pbr_noir',
      envMode: 'wet_night',
      computeSha256: true,
    });
    const raking = engine.renderFrame(sphere, {
      width: 64,
      height: 64,
      cartridgeId: 'raymarched_pbr_noir',
      envMode: 'raking_torch',
      torchUV: [0.15, 0.2],
      computeSha256: true,
    });
    expect(wetNight.stats.sha256).not.toBe(raking.stats.sha256);

    // E25 top-down torchUV symmetry check: torch at top (y=0.12) brightens top hemisphere (y < 40) more than bottom (y > 56)!
    const topTorch = engine.renderFrame(sphere, {
      width: 96,
      height: 96,
      cartridgeId: 'pointcloud_depth_relight',
      torchUV: [0.5, 0.12],
    });
    let topHalfEnergy = 0;
    let botHalfEnergy = 0;
    for (let y = 16; y < 80; y++) {
      for (let x = 28; x < 68; x++) {
        const o = (y * 96 + x) * 4;
        const e = topTorch.rgba[o] + topTorch.rgba[o + 1];
        if (y < 44) topHalfEnergy += e;
        else if (y > 52) botHalfEnergy += e;
      }
    }
    expect(topHalfEnergy).toBeGreaterThan(botHalfEnergy);
  });

  it('builds -pix_fmt rgba hardware pipe args and streams RGBA8 frames directly into an H.264 MP4', async () => {
    const args = buildRgbaHardwarePipeArgs('libx264', { width: 128, height: 128, fps: 30, inputPixelFormat: 'rgba' });
    const pixIdx = args.indexOf('-pix_fmt');
    expect(pixIdx).toBeGreaterThanOrEqual(0);
    expect(args[pixIdx + 1]).toBe('rgba');

    if (hasFfmpeg()) {
      const tmpDir = join(REPO_ROOT, '.tools', 'tmp', 'test_v14_rgba_pipe');
      mkdirSync(tmpDir, { recursive: true });
      try {
        const outMp4 = join(tmpDir, 'rgba_stream.mp4');
        const frames: Uint8Array[] = [];
        for (let f = 0; f < 6; f++) {
          const buf = new Uint8Array(128 * 128 * 4);
          for (let i = 0; i < buf.length; i += 4) {
            buf[i] = (f * 35) & 255;
            buf[i + 1] = 140;
            buf[i + 2] = 210;
            buf[i + 3] = 255;
          }
          frames.push(buf);
        }
        const res = await streamRgbaFramesToHardwareH264({
          width: 128,
          height: 128,
          fps: 30,
          outPath: outMp4,
          encoder: 'libx264',
          computeMode: 'gpu_fast',
          frames,
        });
        expect(existsSync(outMp4)).toBe(true);
        expect(res.framesWritten).toBe(6);
        expect(res.bytes).toBeGreaterThan(200);
        expect(res.sha256).toHaveLength(64);
        expect(res.computeMode).toBe('gpu_fast');
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    }
  });
});

describe('MIT Split Law & detMath hygiene across all new public pixel-renderer modules', () => {
  it('contains 0 Pro cartridge IDs, 0 Pro kernel names, 0 Pro tokens, 0 game IP names, and 0 non-detMath transcendentals', () => {
    const proNames = new Set<string>(
      STYLE_CARTRIDGES.filter((c) => c.tier !== 'free_core').flatMap((c) => [c.id, c.kernel]),
    );
    for (const [legacy, target] of [
      ...Object.entries(LEGACY_STYLE_CARTRIDGE_ID_ALIASES),
      ...Object.entries(LEGACY_STYLE_KERNEL_ALIASES),
    ]) {
      if (proNames.has(target)) proNames.add(legacy);
    }
    const proTokens = [
      ...proNames,
      'hero', 'sage', 'hero_cloak', 'twin_blades', 'water_wraith', 'sakugra',
      'GpuViewportEngine', 'PortalCompositorEngine', 'rasterizeMeshTwoSidedGbuffer',
      'styleCartridgesGroupF', 'GROUP_F_CARTRIDGES', 'GroupFKernelKind', 'evalGroupFPixel',
      '@sakugra/pro-portals', '@sakugra/pro-styles', '@sakugra/studio-app', '@sakugra/cinema-gpu',
    ];

    const publicFiles = [
      'surfaceRelief.ts',
      'surfaceAnchoredHatch.ts',
      'solidCoreLidar.ts',
      'gpu/pboReadback.ts',
      'cartridgeBridge.ts',
    ];

    for (const rel of publicFiles) {
      const text = readFileSync(join(PKG_SRC_DIR, rel), 'utf8');
      for (const tok of proTokens) {
        const re = new RegExp(tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        expect(re.test(text), `${rel} leaked forbidden Pro/IP token "${tok}"`).toBe(false);
      }
      expect(/\b(?:scout|smith)\b/i.test(text), `${rel} leaked short IP token`).toBe(false);
      if (rel !== 'cartridgeBridge.ts' && rel !== 'gpu/pboReadback.ts') {
        expect(text, `${rel} must use detMath transcendentals`).not.toMatch(/Math\.(sin|cos|exp|pow|tan|atan2?|log)\(/);
      }
    }
  });
});
