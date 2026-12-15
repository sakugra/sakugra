import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  DISPERSION_IOR_B,
  DISPERSION_IOR_G,
  DISPERSION_IOR_R,
  acesFilmic,
  beerLambertAtten,
  createChromaticRefractScratch,
  createFoldScratch,
  createRefractScratch,
  evalChromaticDispersion,
  foldBoxScalar,
  foldPolarAngle,
  foldSphereInversion,
  fresnelSchlick,
  refractScalar,
  sminPoly,
} from '../src/sdf/opticsKernel.ts';
import {
  clearRefractionChamberCache,
  renderRefractionChamberGbuffer,
} from '../src/sdf/refractionChamberScene.ts';
import {
  REGISTERED_SDF_SCENES,
  renderRegisteredSdfScene,
} from '../src/sdf/sceneRegistry.ts';

const sha = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex');
const depthSha = (d: Float32Array) => sha(new Uint8Array(d.buffer, d.byteOffset, d.byteLength));

describe('opticsKernel deterministic scalar primitives', () => {
  it('evaluates sminPoly, fresnelSchlick, beerLambertAtten, and acesFilmic accurately', () => {
    expect(sminPoly(1.0, 1.0, 0.4)).toBeLessThan(1.0);
    expect(sminPoly(1.0, 5.0, 0.4)).toBeCloseTo(1.0, 6);
    expect(sminPoly(2.0, 1.0, 0)).toBe(1.0);

    expect(fresnelSchlick(1.0, 0.04)).toBeCloseTo(0.04, 6);
    expect(fresnelSchlick(0.0, 0.04)).toBeCloseTo(1.0, 6);

    expect(beerLambertAtten(0, 0.5)).toBe(1);
    expect(beerLambertAtten(2, 0.5)).toBeCloseTo(Math.exp(-1), 6);

    expect(acesFilmic(0)).toBe(0);
    expect(acesFilmic(1)).toBeGreaterThan(0.75);
    expect(acesFilmic(100)).toBeLessThanOrEqual(1);
  });

  it('computes Snell refraction and 3-channel RGB chromatic dispersion without allocations', () => {
    const r = createRefractScratch();
    const ok = refractScalar(0.5, 0, Math.sqrt(0.75), 0, 0, -1, 1 / DISPERSION_IOR_G, r);
    expect(ok).toBe(true);
    expect(r.tir).toBe(false);
    expect(r.x).toBeCloseTo(0.5 / DISPERSION_IOR_G, 6);
    expect(Math.sqrt(r.x * r.x + r.y * r.y + r.z * r.z)).toBeCloseTo(1, 6);

    // Total internal reflection when exiting glass at steep grazing angle
    const tirOk = refractScalar(0.95, 0, Math.sqrt(1 - 0.95 * 0.95), 0, 0, 1, DISPERSION_IOR_B, r);
    expect(tirOk).toBe(false);
    expect(r.tir).toBe(true);

    const chrom = createChromaticRefractScratch();
    evalChromaticDispersion(0.5, 0.2, 0.8426, 0, 0, -1, 1.0, false, r, chrom);
    expect(Math.abs(chrom.rx - chrom.bx)).toBeGreaterThan(0.005);
    expect(DISPERSION_IOR_R).toBe(1.48);
    expect(DISPERSION_IOR_G).toBe(1.52);
    expect(DISPERSION_IOR_B).toBe(1.57);
  });

  it('computes non-Euclidean polar, sphere-inversion, and box folding transforms', () => {
    const fold = createFoldScratch();
    foldPolarAngle(1.0, 1.0, 6, fold);
    const rBefore = Math.sqrt(2);
    const rAfter = Math.sqrt(fold.x * fold.x + fold.z * fold.z);
    expect(rAfter).toBeCloseTo(rBefore, 6);

    fold.scale = 1;
    foldSphereInversion(0.2, 0, 0, 0.25, 1.0, fold);
    expect(fold.scale).toBeCloseTo(4.0, 6);
    expect(fold.x).toBeCloseTo(0.8, 6);

    expect(foldBoxScalar(1.4, 1.0)).toBeCloseTo(0.6, 6);
    expect(foldBoxScalar(-1.4, 1.0)).toBeCloseTo(-0.6, 6);
    expect(foldBoxScalar(0.5, 1.0)).toBe(0.5);
  });
});

describe('Refraction Chamber deterministic CPU SDF scene', () => {
  it('produces identical SHA-256 across diffuseRgba, normalRgba, depth, and partIds on two cold renders', () => {
    clearRefractionChamberCache();
    const opts = {
      scene: 'refraction_chamber',
      frame: 140,
      kick: 0.78,
      bass: 0.62,
      rms: 0.68,
      width: 120,
      height: 160,
      marchWidth: 90,
      marchHeight: 120,
      bypassCache: true,
    } as const;

    const g1 = renderRefractionChamberGbuffer(opts);
    const g2 = renderRefractionChamberGbuffer(opts);

    expect(g1.width).toBe(120);
    expect(g1.height).toBe(160);
    expect(sha(g1.diffuseRgba)).toBe(sha(g2.diffuseRgba));
    expect(sha(g1.normalRgba)).toBe(sha(g2.normalRgba));
    expect(depthSha(g1.depth)).toBe(depthSha(g2.depth));
    expect(sha(g1.partIds)).toBe(sha(g2.partIds));
  });

  it('produces distinct RGB channel contrast near crystal refractions driven by dispersion', () => {
    clearRefractionChamberCache();
    const noDisp = renderRefractionChamberGbuffer({
      frame: 90,
      kick: 0.55,
      bass: 0.5,
      rms: 0.6,
      width: 120,
      height: 160,
      bypassCache: true,
      sceneParams: { foldAmount: 0.25, dispersion: 0, portalTwist: 0.1 },
    });
    const highDisp = renderRefractionChamberGbuffer({
      frame: 90,
      kick: 0.55,
      bass: 0.5,
      rms: 0.6,
      width: 120,
      height: 160,
      bypassCache: true,
      sceneParams: { foldAmount: 0.25, dispersion: 2.5, portalTwist: 0.1 },
    });

    let crystalCount = 0;
    let maxRBContrast = 0;
    let dispDeltaSum = 0;
    for (let i = 0; i < highDisp.partIds.length; i++) {
      if (highDisp.partIds[i] === 1) {
        crystalCount++;
        const o = i * 4;
        const rbDiff = Math.abs(highDisp.diffuseRgba[o] - highDisp.diffuseRgba[o + 2]);
        if (rbDiff > maxRBContrast) maxRBContrast = rbDiff;
        dispDeltaSum += Math.abs(highDisp.diffuseRgba[o] - noDisp.diffuseRgba[o])
          + Math.abs(highDisp.diffuseRgba[o + 1] - noDisp.diffuseRgba[o + 1])
          + Math.abs(highDisp.diffuseRgba[o + 2] - noDisp.diffuseRgba[o + 2]);
      }
    }

    expect(crystalCount).toBeGreaterThan(200);
    expect(maxRBContrast).toBeGreaterThan(20);
    expect(dispDeltaSum / crystalCount).toBeGreaterThan(2);
  });

  it('visibly transforms geometry and depth when foldAmount changes', () => {
    clearRefractionChamberCache();
    const unfolded = renderRefractionChamberGbuffer({
      frame: 110,
      kick: 0.6,
      bass: 0.4,
      rms: 0.5,
      width: 120,
      height: 160,
      bypassCache: true,
      sceneParams: { foldAmount: 0, dispersion: 1.2, portalTwist: 0 },
    });
    const folded = renderRefractionChamberGbuffer({
      frame: 110,
      kick: 0.6,
      bass: 0.4,
      rms: 0.5,
      width: 120,
      height: 160,
      bypassCache: true,
      sceneParams: { foldAmount: 1.5, dispersion: 1.2, portalTwist: 0 },
    });

    expect(depthSha(unfolded.depth)).not.toBe(depthSha(folded.depth));
    expect(sha(unfolded.diffuseRgba)).not.toBe(sha(folded.diffuseRgba));

    let depthDiffCount = 0;
    for (let i = 0; i < unfolded.depth.length; i++) {
      if (Math.abs(unfolded.depth[i] - folded.depth[i]) > 0.05) {
        depthDiffCount++;
      }
    }
    expect(depthDiffCount).toBeGreaterThan(300);
  });

  it('caches by quantized beat/param key and clears on clearRefractionChamberCache()', () => {
    clearRefractionChamberCache();
    const a = renderRefractionChamberGbuffer({
      frame: 100,
      kick: 0.5,
      bass: 0.5,
      rms: 0.5,
      width: 96,
      height: 128,
    });
    const b = renderRefractionChamberGbuffer({
      frame: 100,
      kick: 0.501,
      bass: 0.501,
      rms: 0.501,
      width: 96,
      height: 128,
    });
    expect(a).toBe(b);

    clearRefractionChamberCache();
    const c = renderRefractionChamberGbuffer({
      frame: 100,
      kick: 0.5,
      bass: 0.5,
      rms: 0.5,
      width: 96,
      height: 128,
    });
    expect(c).not.toBe(a);
    expect(sha(c.diffuseRgba)).toBe(sha(a.diffuseRgba));
  });
});

describe('SDF sceneRegistry', () => {
  it('dispatches both crown_of_ash_monolith and refraction_chamber cleanly', () => {
    expect(REGISTERED_SDF_SCENES).toEqual(['crown_of_ash_monolith', 'refraction_chamber']);

    const crown = renderRegisteredSdfScene({
      scene: 'crown_of_ash_monolith',
      frame: 40,
      kick: 0.6,
      bass: 0.5,
      rms: 0.5,
      width: 90,
      height: 120,
      bypassCache: true,
    });
    const chamber = renderRegisteredSdfScene({
      scene: 'refraction_chamber',
      frame: 40,
      kick: 0.6,
      bass: 0.5,
      rms: 0.5,
      width: 90,
      height: 120,
      bypassCache: true,
      sceneParams: { foldAmount: 0.8, dispersion: 1.4, xrayScan: 0 },
    });

    expect(crown.cacheKey).toContain('crown_of_ash_monolith');
    expect(chamber.cacheKey).toContain('refraction_chamber');
    expect(sha(crown.diffuseRgba)).not.toBe(sha(chamber.diffuseRgba));
    expect(() =>
      renderRegisteredSdfScene({
        scene: 'nonexistent_scene',
        frame: 1,
        kick: 0,
        bass: 0,
        rms: 0,
        width: 64,
        height: 64,
      }),
    ).toThrow(/Unknown SDF scene/);
  });
});
