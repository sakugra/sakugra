import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sin } from '@sakugra/contracts';
import {
  STAR_ECLIPSE_THRESHOLD,
  compositeSurfaceOccluder,
  evalForeshortenedWaterShimmer,
  evalMuddledWaterReflection,
  evalSpineFinsStrands,
  waterRgba,
  type SpineFinsStrands,
} from '../src/index.ts';
import { showcaseView } from '../../studio-app/src/showcases/showcaseOptions.ts';
import { SHOWCASE as A01 } from '../../studio-app/src/showcases/a01_cybersigil_chrome.ts';
import { SHOWCASE as B10 } from '../../studio-app/src/showcases/b10_risograph_2ink.ts';
import { SHOWCASE as E23 } from '../../studio-app/src/showcases/e23_sfumato_violet_portal.ts';

const SHIMMER = { horizonY: 100, bottomY: 200, waveSpeedT: 1.3, emitterX: 160, emitterRadius: 40 };
const grid = (fn: (u: number, v: number) => void): void => {
  for (let v = 0; v <= 240; v += 3) for (let u = 0; u <= 320; u += 3) fn(u, v);
};

describe('evalForeshortenedWaterShimmer', () => {
  it('follows the perspective phase and sub-bass-widened lateral ripple formulas', () => {
    const u = 131, v = 150, depth = 0.5;
    const s = evalForeshortenedWaterShimmer({ ...SHIMMER, u, v });
    const wave = sin(24 / (0.08 + depth) - 1.3 + 2.5 * sin(u * 0.05));
    expect(s.depth).toBe(depth);
    expect(s.wave).toBe(wave);
    expect(s.rippleU).toBe(u + wave * (1.2 + 4.5 * depth));
    const loud = evalForeshortenedWaterShimmer({ ...SHIMMER, u, v, subBass: 1 });
    expect(loud.rippleU - u).toBeCloseTo((s.rippleU - u) * 1.25, 12);
  });

  it('paints pure Warm-White cores, Fluorescent-Red crests and never leaves blue un-carved under red', () => {
    let cores = 0, crests = 0;
    grid((u, v) => {
      if (v < SHIMMER.horizonY) return;
      const s = evalForeshortenedWaterShimmer({ ...SHIMMER, u, v });
      expect(s).toEqual(evalForeshortenedWaterShimmer({ ...SHIMMER, u, v }));
      expect(s.red >= 0.36 && s.blue > 0.85).toBe(false);
      if (s.core) {
        cores++;
        expect([s.blue, s.red, s.clarity]).toEqual([0, 0.28, 1]);
        expect([...waterRgba(s)]).toEqual([0xfa, 0xf6, 0xee, 255]);
      } else if (s.red > 0.9 && s.blue < 0.2) {
        crests++;
        const [r, g, b] = waterRgba(s);
        expect(r).toBeGreaterThan(g + 80);
        expect(r).toBeGreaterThan(b + 80);
      }
      if (Math.abs(u - 160) > 120) expect(s.core).toBe(false);
    });
    expect(cores).toBeGreaterThan(5);
    expect(crests).toBeGreaterThan(5);
  });

  it('full Soy-Blue density composites to the blue ink over paper', () => {
    const [r, g, b] = waterRgba({ blue: 1, red: 0, clarity: 0 });
    expect(b).toBeGreaterThan(r + 40);
    expect(Math.max(r, g, b)).toBeLessThan(100);
  });
});

describe('evalMuddledWaterReflection (5 rules)', () => {
  const disc = (u: number, v: number): number => Math.sqrt((u - 160) ** 2 + (v - 160) ** 2) - 40;
  const crimson = (u: number, v: number) => ({ sdf: disc(u, v), tint: 1 });

  it('leaves open water untouched, with C = 0 everywhere and no eclipse', () => {
    const s = evalMuddledWaterReflection({ u: 20, v: 20, t: 0.4, field: disc });
    expect(s.presence).toBe(0);
    expect(s.starEclipse).toBe(0);
    expect(s.clarity).toBe(0);
    expect(s.red).toBe(0.08);
    expect(s.blue).toBeGreaterThan(0.87);
  });

  it('rule 3: refraction bends the sampled form by a few px (never more than ~5.5)', () => {
    let maxBend = 0;
    grid((u, v) => evalMuddledWaterReflection({ u, v, t: 0.7, turb: 0.4, field: (uu) => { maxBend = Math.max(maxBend, Math.abs(uu - u)); return 1; } }));
    expect(maxBend).toBeGreaterThan(2.5);
    expect(maxBend).toBeLessThanOrEqual(5.5);
  });

  it('rules 1, 2, 4: feathered body, blue veiled into 0.28..0.68, crimson carves blue into 0.30..0.54', () => {
    grid((u, v) => {
      for (const field of [disc, crimson]) {
        const s = evalMuddledWaterReflection({ u, v, t: 1.1, field });
        expect(s.clarity).toBe(0);
        expect(s.red >= 0.36 && s.blue > 0.85).toBe(false);
        if (disc(u, v) < -30) {
          // Spine-protected core stays continuous even in wave troughs.
          expect(s.blue).toBeGreaterThanOrEqual(0.28);
          expect(s.blue).toBeLessThanOrEqual(0.68);
          expect(s.starEclipse).toBeGreaterThan(STAR_ECLIPSE_THRESHOLD);
          if (field === crimson) {
            expect(s.red).toBeGreaterThanOrEqual(0.36);
            expect(s.blue).toBeGreaterThanOrEqual(0.3);
            expect(s.blue).toBeLessThanOrEqual(0.54);
          }
        }
      }
    });
  });

  it('rule 1: the feather width is clamped to 9..16 px and has no hard rim', () => {
    const at = (featherPx: number) => evalMuddledWaterReflection({ u: 160, v: 160, t: 0, field: () => -12, featherPx }).presence;
    expect(at(2)).toBe(at(9));
    expect(at(40)).toBe(at(16));
    expect(at(16)).toBeLessThan(at(9));
    const rim = evalMuddledWaterReflection({ u: 160, v: 160, t: 0, field: () => -0.5 });
    expect(rim.presence).toBeLessThan(0.03);
  });

  it('spine + fins + strands descriptor matches the equivalent callback and reaches fins/strands', () => {
    const d: SpineFinsStrands = {
      spine: [{ x: 100, y: 100, r: 10 }, { x: 160, y: 100, r: 20 }, { x: 220, y: 100, r: 6 }],
      fins: [{ rx: 160, ry: 110, ux: 0, uy: 1, L: 50, halfAng: 0.6, rays: 9 }, { rx: 222, ry: 100, ux: 1, uy: 0, L: 40, halfAng: 0.9, rays: 13, forked: true }],
      strands: [{ x0: 100, y0: 95, r0: 3, x1: 70, y1: 70, r1: 1, tint: 0.9 }],
      tint: 0.5,
    };
    const viaFn = (u: number, v: number) => evalSpineFinsStrands(d, u, v, 0.3);
    grid((u, v) => expect(evalMuddledWaterReflection({ u, v, t: 0.3, field: d })).toEqual(evalMuddledWaterReflection({ u, v, t: 0.3, field: viaFn })));
    expect(evalSpineFinsStrands(d, 160, 100).sdf).toBeCloseTo(-20, 9);
    expect(evalSpineFinsStrands(d, 160, 140).fin).toBeGreaterThan(0.5);
    expect(evalSpineFinsStrands(d, 85, 82).strand).toBeGreaterThan(0.3);
    expect(evalSpineFinsStrands(d, 160, 300)).toMatchObject({ fin: 0, strand: 0 });
  });

  it('rule 5: sharp C = 1 surface occluder wins only where its mask is set', () => {
    const water = evalMuddledWaterReflection({ u: 160, v: 160, t: 0, field: disc });
    expect(compositeSurfaceOccluder(water, { blue: 1, red: 0.5 }, 0.2)).toBe(water);
    expect(compositeSurfaceOccluder(water, { blue: 1, red: 0.5 }, 0.9)).toEqual({ blue: 0.85, red: 0.5, clarity: 1 });
  });

  it('stays free of transcendental Math calls', () => {
    const src = readFileSync(new URL('../src/waterOptics.ts', import.meta.url), 'utf8');
    expect(/\bMath\.(sin|cos|exp|pow|atan2)\b/.test(src)).toBe(false);
  });
});

describe('ShowcaseRenderOptions', () => {
  it('maps every aspect with one uniform scale; 4:3 stays the legacy mapping', () => {
    expect(showcaseView(640, 480)).toEqual({ s: 0.5, ox: 0, oy: 0 });
    const tall = showcaseView(1080, 1920);
    expect(tall.s).toBe(240 / 1920);
    expect(tall.oy).toBe(0);
    expect(tall.ox + 540 * tall.s).toBe(160);
    const fit = showcaseView(1080, 1920, { aspectMode: 'contain' });
    expect(fit.s).toBe(320 / 1080);
    expect(fit.ox).toBe(0);
    const zoomed = showcaseView(640, 640, { cam: { zoom: 2, panX: 10, panY: -5 } });
    expect(zoomed.s).toBe(240 / 640 / 2);
    expect(zoomed.ox + 320 * zoomed.s).toBe(170);
    expect(zoomed.oy + 320 * zoomed.s).toBe(115);
  });

  it('E23 portal stays round at 9:16 (was a 0.42 squashed oval)', () => {
    const W = 90, H = 160, rgba = E23.render(W, H), { s, ox, oy } = showcaseView(W, H);
    const luma = (x: number, y: number): number => { const k = (y * W + x) * 4; return rgba[k] + rgba[k + 1] + rgba[k + 2]; };
    const cx = Math.round((160 - ox) / s - 0.5), cy = Math.round((90 - oy) / s - 0.5), pr = 54 / s;
    // Distance from the portal centre to the darkest point of the stone ring along a ray.
    const ring = (dx: number, dy: number): number => {
      let best = 0, bestL = Infinity;
      for (let d = Math.round(0.6 * pr); d <= Math.round(1.35 * pr); d++) { const L = luma(cx + dx * d, cy + dy * d); if (L < bestL) { bestL = L; best = d; } }
      return best;
    };
    const horiz = (ring(-1, 0) + ring(1, 0)) / 2, vert = ring(0, -1);
    expect(horiz / vert).toBeGreaterThan(0.8);
    expect(horiz / vert).toBeLessThan(1.25);
  });

  it('hud: false strips corner chrome and leaves the picture untouched (A01, B10)', () => {
    const a = A01.render(96, 72), aClean = A01.render(96, 72, { hud: false });
    expect([...a.subarray((6 * 96 + 6) * 4, (6 * 96 + 6) * 4 + 3)]).toEqual([214, 54, 31]);
    expect([...aClean.subarray((6 * 96 + 6) * 4, (6 * 96 + 6) * 4 + 3)]).not.toEqual([214, 54, 31]);
    expect(aClean.subarray((36 * 96 + 20) * 4, (36 * 96 + 60) * 4)).toEqual(a.subarray((36 * 96 + 20) * 4, (36 * 96 + 60) * 4));

    const b = B10.render(320, 240), bClean = B10.render(320, 240, { hud: false });
    let cornerDiff = 0;
    for (let y = 0; y < 240; y++) for (let x = 0; x < 320; x++) {
      const k = (y * 320 + x) * 4, inner = x >= 14 && x < 306 && y >= 12 && y < 228;
      const same = b[k] === bClean[k] && b[k + 1] === bClean[k + 1] && b[k + 2] === bClean[k + 2];
      if (inner) expect(same).toBe(true);
      else if (!same) cornerDiff++;
    }
    expect(cornerDiff).toBeGreaterThan(20);
  });

  it('B10 canal shimmer reacts to sub-bass and prints Warm-White, Soy-Blue and Fluorescent-Red', () => {
    const W = 320, H = 240, quiet = B10.render(W, H, { hud: false }), loud = B10.render(W, H, { hud: false, audioEnergy: { subBass: 1 } });
    let diff = 0, paper = 0, blue = 0, red = 0;
    for (let y = 210; y < 229; y++) for (let x = 147; x < 195; x++) {
      const k = (y * W + x) * 4, [r, g, b] = [quiet[k], quiet[k + 1], quiet[k + 2]];
      if (r !== loud[k] || g !== loud[k + 1] || b !== loud[k + 2]) diff++;
      if (r > 200 && g > 200 && b > 190) paper++;
      else if (b > r + 30) blue++;
      else if (r > g + 80 && r > b + 80) red++;
    }
    expect(diff).toBeGreaterThan(10); // only the glitter column under the lantern reacts
    expect(paper).toBeGreaterThan(10);
    expect(blue).toBeGreaterThan(10);
    expect(red).toBeGreaterThan(10);
  });
});
