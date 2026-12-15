import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  brushedSteelFinish, depthAoKernel, filmic, newDepthAoResult, newFinishResult,
  plateFinish, sampleDepthAo, sampleWatchStudioEnv, satinFinish, schlickF, schlickGrazing,
} from '../src/optics/index.ts';
import {
  HERO_BOUND_RADIUS, HERO_CENTER_X, HERO_CENTER_Y, HERO_CENTER_Z,
  buildCrownOfAshUniforms, clearSdfMarchCache, createSdfScratch,
  evalCrownOfAshDist, evalCrownOfAshScene, evalShapeScalar,
  renderCrownOfAshSdfGbuffer, sdBoxFrame, sdOcta, sdRoundBox, sdTorus,
} from '../src/sdf/index.ts';

const sha = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex');

describe('SDF zero-allocation scalar primitives and beat-morphing scene', () => {
  it('evaluates sdRoundBox, sdOcta, sdBoxFrame, and sdTorus accurately', () => {
    expect(sdRoundBox(0, 0, 0, 1, 1, 1, 0.1)).toBeCloseTo(-1.1, 6);
    expect(sdRoundBox(2, 0, 0, 1, 1, 1, 0.1)).toBeCloseTo(0.9, 6);

    expect(sdOcta(0, 0, 0, 1.5)).toBeLessThan(0);
    expect(sdOcta(2, 0, 0, 1.5)).toBeGreaterThan(0);

    // Center of hollow box frame is outside the struts (positive distance)
    expect(sdBoxFrame(0, 0, 0, 1.34, 1.34, 1.34, 0.11)).toBeGreaterThan(0);
    // Strut interior is inside the frame (negative distance)
    expect(sdBoxFrame(1.30, 1.30, 0, 1.34, 1.34, 1.34, 0.11)).toBeLessThan(0);

    expect(sdTorus(1.46, 0, 0, 1.46, 0.10)).toBeCloseTo(-0.10, 6);
    expect(sdTorus(0, 0, 0, 1.46, 0.10)).toBeCloseTo(1.36, 6);
  });

  it('produces distinct geometries for all 4 beat-morphing shapes and matches evalCrownOfAshDist', () => {
    const u0 = buildCrownOfAshUniforms({ frame: 10, kick: 0.8, bass: 0.6, rms: 0.7 });
    const u1 = buildCrownOfAshUniforms({ frame: 70, kick: 0.8, bass: 0.6, rms: 0.7 });
    const u2 = buildCrownOfAshUniforms({ frame: 125, kick: 0.8, bass: 0.6, rms: 0.7 });
    const u3 = buildCrownOfAshUniforms({ frame: 180, kick: 0.8, bass: 0.6, rms: 0.7 });

    expect(u0.currShape).toBe(0);
    expect(u1.currShape).toBe(1);
    expect(u2.currShape).toBe(2);
    expect(u3.currShape).toBe(3);

    const d0 = evalShapeScalar(0, 1.34, 1.34, 0, 1.34, u0);
    const d1 = evalShapeScalar(1, 0.0, 0.7, 0.0, 0.7, u1);
    const d2 = evalShapeScalar(2, 1.46, 0.0, 0.0, 0.0, u2);
    const d3 = evalShapeScalar(3, 1.5, 0.0, 0.0, 0.0, u3);
    expect(Number.isFinite(d0)).toBe(true);
    expect(Number.isFinite(d1)).toBe(true);
    expect(Number.isFinite(d2)).toBe(true);
    expect(Number.isFinite(d3)).toBe(true);
    expect(d3).toBeLessThan(0); // inside X beam of Shape 3

    const hit = createSdfScratch();
    // Point inside bounding sphere
    evalCrownOfAshScene(0.2, 0.5, 5.2, u2, hit);
    expect(hit.d).toBeCloseTo(evalCrownOfAshDist(0.2, 0.5, 5.2, u2), 12);

    // Point outside hero bounding sphere (radius 3.6 around (0, 0.26, 5.6))
    const farX = HERO_CENTER_X + HERO_BOUND_RADIUS + 1.5;
    const farY = HERO_CENTER_Y + 2.0;
    const farZ = HERO_CENTER_Z;
    evalCrownOfAshScene(farX, farY, farZ, u2, hit);
    expect(hit.mat).toBe(0);
    expect(hit.d).toBeCloseTo(evalCrownOfAshDist(farX, farY, farZ, u2), 12);
    expect(hit.d).toBeGreaterThan(0.05);
  });

  it('renders bit-exact CartridgeGbuffer across cold runs and caches by quantized beat/morph key', () => {
    clearSdfMarchCache();
    const g1 = renderCrownOfAshSdfGbuffer({
      frame: 250,
      kick: 0.72,
      bass: 0.55,
      rms: 0.64,
      width: 180,
      height: 320,
      bypassCache: true,
    });
    const g2 = renderCrownOfAshSdfGbuffer({
      frame: 250,
      kick: 0.72,
      bass: 0.55,
      rms: 0.64,
      width: 180,
      height: 320,
      bypassCache: true,
    });
    expect(sha(g1.diffuseRgba)).toBe(sha(g2.diffuseRgba));
    expect(sha(g1.normalRgba)).toBe(sha(g2.normalRgba));
    expect(sha(g1.partIds)).toBe(sha(g2.partIds));

    // Quantized cache hit returns same cached G-buffer instance
    const c1 = renderCrownOfAshSdfGbuffer({ frame: 250, kick: 0.72, bass: 0.55, rms: 0.64, width: 180, height: 320 });
    const c2 = renderCrownOfAshSdfGbuffer({ frame: 250, kick: 0.721, bass: 0.551, rms: 0.641, width: 180, height: 320 });
    expect(c1).toBe(c2);
  });
});

describe('Extracted Tourbillon PBR optics modules & MIT Split detMath hygiene', () => {
  it('evaluates tonemap, studioEnv, metalFresnel, depthAo, and finishes cleanly', () => {
    expect(filmic(0)).toBe(0);
    expect(filmic(1)).toBeGreaterThan(0.7);
    expect(filmic(10)).toBeLessThan(1.05);

    const env = sampleWatchStudioEnv(-0.42, 0.52, 0.8, 0.5);
    expect(env[0]).toBeGreaterThan(env[2]);

    const fres = schlickGrazing(0.2);
    expect(fres).toBeCloseTo(0.8 ** 4, 12);
    expect(schlickF(0.98, fres)).toBeGreaterThan(0.98);

    const kernel = depthAoKernel(1080);
    const aoOut = newDepthAoResult();
    const depth = new Float32Array(16).fill(1.0);
    depth[0] = 0.5; // neighbor closer to camera
    const rgba = new Uint8Array(16 * 4).fill(255);
    sampleDepthAo(aoOut, kernel, depth, rgba, 4, 4, 1, 1);
    expect(aoOut.ao).toBeGreaterThanOrEqual(0.34);
    expect(aoOut.ao).toBeLessThanOrEqual(1);

    const fin = newFinishResult();
    plateFinish(fin, 0.25, 0.15);
    expect(fin.finishMod).toBeGreaterThan(0.6);
    satinFinish(fin, 0.25, 0.15, 0.1);
    expect(fin.finishMod).toBeGreaterThan(0.8);
    brushedSteelFinish(fin, 0.25, 0.15, 0.1);
    expect(fin.finishMod).toBeGreaterThan(0.85);
  });

  it('uses detMath transcendentals only and zero non-deterministic Math trig in sdf/ and optics/', () => {
    for (const dir of ['sdf', 'optics']) {
      const base = join(import.meta.dirname, '..', 'src', dir);
      for (const file of readdirSync(base)) {
        if (!file.endsWith('.ts')) continue;
        const src = readFileSync(join(base, file), 'utf8');
        expect(src, `${dir}/${file} must use detMath transcendentals`).not.toMatch(/Math\.(sin|cos|exp|pow|tan|atan2?|log)\(/);
      }
    }
  });
});
