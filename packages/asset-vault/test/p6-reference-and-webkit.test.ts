import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderContourSparkRevealFrame } from '@sakugra/pixel-renderer';
import { describe, expect, it } from 'vitest';
import * as vault from '../src/index.ts';
import { MAX_VAULT_FILE_BYTES, verifyVaultIntegrity } from '../src/node.ts';

const { VAULT_ASSET_COUNT, VAULT_CATALOG, buildAssetPullSheet, p6 } = vault;
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DEG = Math.PI / 180;
const P6_KITS = ['visual.vfx.p6_master_strokes', 'visual.vfx.p6_intent_conductor', 'visual.vfx.p6_deterministic_webkit'];
const FOLEY = ['pen_scratch', 'brush_swatter', 'paper_crumple', 'landing_thump'];

/** Deterministic hash noise in [-1, 1). */
const noise = (i: number, s: number): number => {
  let h = Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(s + 7, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (((h ^ (h >>> 13)) >>> 0) / 4294967296) * 2 - 1;
};

/** A non-artist redraw of a master: rotated, scaled, translated, tremor noise, uneven human timing with a whip. */
function messyGesture(points: Float32Array, closed: boolean, rotDeg: number, seed = 1): vault.p6.GesturePoint[] {
  const src = p6.resampleArc(points, closed, 90), n = src.length / 2, c = Math.cos(rotDeg * DEG), s = Math.sin(rotDeg * DEG), out: vault.p6.GesturePoint[] = [];
  for (let i = 0; i < n; i++) {
    const x = (src[i * 2] - 0.5) * 300, y = (src[i * 2 + 1] - 0.5) * 300, u = i / (n - 1);
    out.push({ x: 640 + x * c - y * s + 9 * noise(i, seed), y: 360 + x * s + y * c + 9 * noise(i, seed + 99), t: 0.2 + 1.4 * (u + (0.8 * Math.sin(2 * Math.PI * u)) / (2 * Math.PI)), pinch: u < 0.1 ? 0.1 : u < 0.85 ? 0.9 : 0.05 });
  }
  return out;
}

describe('p6 strokes: master curves + subject contours', () => {
  it('builds the 5 master strokes with analytic width profiles', () => {
    const strokes = p6.masterStrokes();
    expect(strokes.map((s) => s.id)).toEqual([...p6.MASTER_STROKE_IDS]);
    expect(p6.masterStrokes()).toBe(strokes);
    for (const st of strokes) {
      expect(st.points.length).toBe(st.widths.length * 2);
      for (const v of st.points) expect(v >= 0 && v <= 1).toBe(true);
      for (const w of st.widths) expect(w).toBeGreaterThanOrEqual(0);
      expect(st.length).toBeGreaterThan(0.5);
    }
    const oval = p6.getMasterStroke('copperplate_oval')!;
    for (const i of [0, 17, 64, 101]) expect(oval.widths[i]).toBeCloseTo(0.07 * Math.abs(Math.sin((i / 128) * 2 * Math.PI - 30 * DEG)), 6);
    expect(p6.copperplateWidth(30 * DEG, 1)).toBeCloseTo(0, 12);
    expect(p6.copperplateWidth(120 * DEG, 2)).toBeCloseTo(2, 12);
    expect(p6.burinSwell(0.5, 3)).toBeCloseTo(3, 9);
    expect(p6.burinSwell(0.25)).toBeCloseTo(Math.pow(Math.sin(Math.PI / 4), 0.7), 9);
    expect(p6.burinSwell(0)).toBeLessThan(1e-3);
    const burin = p6.getMasterStroke('burin_swell')!;
    expect(burin.widthAt(0.5)).toBeCloseTo(0.05, 3);
    expect(burin.widthAt(0)).toBeLessThan(1e-3);
  });

  it.each([...p6.SUBJECT_IDS])('builds a cached, renderer-compatible %s contour set', (id) => {
    const set = p6.subjectContours(id, 96);
    expect(p6.subjectContours(id, 96)).toBe(set);
    expect(set.w).toBe(96);
    expect(set.polylines.length).toBeGreaterThan(id === 'gothic_vault' ? 5 : 2);
    let total = 0;
    for (let i = 0; i < set.polylines.length; i++) {
      const p = set.polylines[i];
      if (i) expect(p.focusDist).toBeGreaterThanOrEqual(set.polylines[i - 1].focusDist);
      expect(p.cum[0]).toBe(0);
      expect(p.length).toBeCloseTo(p.cum[p.cum.length - 1], 3);
      for (const v of p.points) expect(v >= -0.5 && v <= 96.5).toBe(true);
      total += p.length;
    }
    expect(set.totalLength).toBeCloseTo(total, 2);
    const shaded = new Uint8Array(96 * 96 * 4).fill(200);
    const frame = renderContourSparkRevealFrame({ contours: set, shadedRgba: shaded, progress: 0.5, background: [0, 0, 0, 255] });
    expect(frame.some((v, k) => k % 4 !== 3 && v > 0)).toBe(true);
  });
});

describe('p6 conductor: non-artist intent snapping', () => {
  it('snaps a messy squiggle onto the copperplate oval within ±20° and inside the 9:16 safe zone', () => {
    const oval = p6.getMasterStroke('copperplate_oval')!;
    const r = p6.snapGestureToReference(messyGesture(oval.points, true, 12));
    expect(r.matchedId).toBe('copperplate_oval');
    expect(Math.abs(r.rotationRad)).toBeLessThanOrEqual(p6.MAX_SNAP_ROTATION_RAD);
    expect(r.rotationRad / DEG).toBeCloseTo(-12, -0.7); // within ~2.5°
    expect(r.cosine).toBeGreaterThan(0.95);
    expect(r.l2).toBeCloseTo(Math.sqrt(2 - 2 * r.cosine), 9);
    const z = p6.SAFE_ZONE_9X16;
    expect([r.polylines.w, r.polylines.h]).toEqual([1080, 1920]);
    for (const p of r.polylines.polylines) for (let i = 0; i < p.points.length; i += 2) {
      expect(p.points[i]).toBeGreaterThanOrEqual(z.x0 - 1e-3);
      expect(p.points[i]).toBeLessThanOrEqual(z.x1 + 1e-3);
      expect(p.points[i + 1]).toBeGreaterThanOrEqual(z.y0 - 1e-3);
      expect(p.points[i + 1]).toBeLessThanOrEqual(z.y1 + 1e-3);
    }
    expect(r.widthProfile(0.25)).toBeGreaterThanOrEqual(0);
  });

  it.each([...p6.MASTER_STROKE_IDS])('recovers master %s from a rotated noisy redraw', (id) => {
    const st = p6.getMasterStroke(id)!;
    const r = p6.snapGestureToReference(messyGesture(st.points, st.closed, -9, id.length), { aspect: '16:9' });
    expect(r.matchedId).toBe(id);
    expect(Math.abs(r.rotationRad)).toBeLessThanOrEqual(p6.MAX_SNAP_ROTATION_RAD + 1e-12);
    expect([r.polylines.w, r.polylines.h]).toEqual([1920, 1080]);
    expect(r.safeZone).toBe(p6.SAFE_ZONE_16X9);
  });

  it('clamps the Protractor rotation to exactly ±20° for a far-rotated gesture', () => {
    const swan = p6.getMasterStroke('swan_neck_s')!;
    const r = p6.snapGestureToReference(messyGesture(swan.points, false, 50), { targetSubject: 'swan_neck_s' });
    expect(r.rotationFreeRad / DEG).toBeCloseTo(-50, -0.7);
    expect(r.rotationRad).toBeCloseTo(-p6.MAX_SNAP_ROTATION_RAD, 12);
    expect(p6.MAX_SNAP_ROTATION_RAD).toBeCloseTo(0.349, 3);
  });

  it('keeps the human timing curve, chord / sweep and pinch gates as the expressive signals', () => {
    const oval = p6.getMasterStroke('copperplate_oval')!;
    const pts = messyGesture(oval.points, true, 0);
    const r = p6.snapGestureToReference(pts, { tags: ['copperplate'] });
    const sig = r.signals;
    for (let i = 1; i < sig.timing.s.length; i++) expect(sig.timing.s[i]).toBeGreaterThanOrEqual(sig.timing.s[i - 1]);
    expect(r.evalProgressAtTime(0)).toBe(0);
    expect(r.evalProgressAtTime(0.2)).toBe(0);
    expect(r.evalProgressAtTime(5)).toBe(1);
    // human rhythm survives: slow settle at the ends, whip through the middle (s(t) is not linear in t)
    const tQuarter = 0.2 + 1.4 * (0.25 + 0.8 / (2 * Math.PI));
    expect(Math.abs(r.evalProgressAtTime(tQuarter) - 0.25)).toBeLessThan(0.03);
    expect((tQuarter - 0.2) / 1.4 - r.evalProgressAtTime(tQuarter)).toBeGreaterThan(0.1);
    expect(r.evalProgressAtTime(0.9)).toBeCloseTo(0.5, 1);
    expect(Math.abs(sig.sweepRad)).toBeGreaterThan(5); // a full loop turns ~2π
    expect(sig.curvatureSign).not.toBe(0);
    expect(sig.gates.map((g) => g.state)).toEqual(['release', 'pinch', 'release']);
    const kinds = sig.foleyMarkers.map((m) => m.kind);
    expect(kinds).toContain('pinch');
    expect(kinds).toContain('release');
    expect(kinds).toContain('whip');
    for (const m of sig.foleyMarkers) expect(m.need).toBe(p6.FOLEY_FOR_MARKER[m.kind]);
    expect(r.ranking[0].score).toBeGreaterThan(r.ranking[0].cosine); // tag bonus applied
  });

  it('detects a snap-stop and a whip on a flick that slams to rest', () => {
    const pts: vault.p6.GesturePoint[] = [];
    for (let i = 0; i <= 40; i++) pts.push({ x: i < 30 ? i * i * 0.4 : 360 + (i - 30) * 0.2, y: 0, t: i / 60 });
    const sig = p6.extractGestureSignals(pts);
    expect(sig.foleyMarkers.some((m) => m.kind === 'snap_stop' && m.need === 'foley:landing_thump')).toBe(true);
    expect(sig.foleyMarkers.some((m) => m.kind === 'whip')).toBe(true);
    expect(sig.chordAngleRad).toBeCloseTo(0, 6);
    expect(sig.curvatureSign).toBe(0);
  });

  it('honours targetSubject and returns the whole subject contour set', () => {
    const crane = p6.subjectContours('swallow_crane');
    const main = p6.principalPolyline(crane)!;
    const pts = Array.from({ length: main.points.length / 2 }, (_, i) => ({ x: main.points[i * 2] + noise(i, 5), y: main.points[i * 2 + 1] + noise(i, 6), t: i / 60 }));
    const r = p6.snapGestureToReference(pts, { targetSubject: 'swallow_crane' });
    expect(r.matchedId).toBe('swallow_crane');
    expect(r.kind).toBe('subject');
    expect(r.polylines.polylines.length).toBe(crane.polylines.length);
    expect(() => p6.snapGestureToReference(pts, { targetSubject: 'nope' })).toThrow(/unknown targetSubject/);
  });
});

describe('p6 webKit: tokens, archetypes, scroll techniques, website raster', () => {
  it('passes the AA token audit and flags --verm as unsafe small text', () => {
    const css = p6.toCss();
    expect(css).toContain('--rag: #F7F3EA;');
    expect(css).toContain('--hair: 1px;');
    const a = p6.auditWebTokens(p6.WEB_TOKENS, css);
    expect(a.violations).toEqual([]);
    expect(a.ok).toBe(true);
    const ratio = (fg: string, bg: string): vault.p6.WebAuditPair => a.pairs.find((p) => p.fg === fg && p.bg === bg)!;
    expect(ratio('--ink', '--rag').ratio).toBeCloseTo(16.8, 0);
    expect(ratio('--proof-white', '--verm').ratio).toBeGreaterThanOrEqual(4.5);
    expect(ratio('--verm', '--rag').smallTextSafe).toBe(false);
    expect(p6.contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 9);
    expect(p6.contrastRatio('#777777', '#777777')).toBe(1);
  });

  it('enforces the vermilion law, zero stripes, 1px plates, zero offset shadows and the 50 KB budget', () => {
    const good = `.btn-primary{background:var(--verm);border-color:var(--verm)}.eyebrow::before{background:var(--verm)}
      .drum[data-drum="vermilion"][aria-pressed="true"] .disc{background:var(--verm)}
      .plate{border:var(--hair) solid var(--ink);box-shadow:0 0 0 1px var(--ink), 0 0 0 4px var(--plate)}
      .scrub input::-webkit-slider-runnable-track{background:repeating-linear-gradient(90deg,var(--ink) 0 1px,transparent 1px 10%)}`;
    const ok = p6.auditWebTokens(p6.WEB_TOKENS, good);
    expect(ok.violations).toEqual([]);
    expect(ok.vermRoles).toEqual(['primary_cta', 'registration_tick', 'vermilion_drum']);
    const bad = `.lede{color:var(--verm)}body{background:repeating-linear-gradient(0deg,#000 0 4px,transparent 4px 8px)}
      .card{box-shadow:4px 4px 0 rgba(0,0,0,0.2)}.plate{border:2px solid var(--ink)}.tag{border:1px solid var(--verm)}`;
    const v = p6.auditWebTokens(p6.WEB_TOKENS, bad).violations.join('\n');
    expect(v).toMatch(/\.lede.*text/);
    expect(v).toMatch(/background stripe/);
    expect(v).toMatch(/offset box-shadow/);
    expect(v).toMatch(/\.plate border must be the 1px hairline/);
    expect(v).toMatch(/\.tag.*outside its 3 roles/);
    expect(p6.auditWebTokens(p6.WEB_TOKENS, `/*${'x'.repeat(51 * 1024)}*/`).violations.join()).toMatch(/page budget/);
    expect(p6.auditWebTokens({ ...p6.WEB_TOKENS, '--ink-2': '#9A958C' }).ok).toBe(false);
  });

  it('lays out mobile_above_fold with 100% of the 360x270 plate above y=844', () => {
    const b = p6.layoutWebArchetype('mobile_above_fold', 390, 844);
    const at = (id: string): vault.p6.WebBox => b.find((x) => x.id === id)!;
    expect(at('stage')).toMatchObject({ x: 15, y: 292, w: 360, h: 270 });
    expect(at('stage').y + at('stage').h).toBeLessThanOrEqual(844);
    expect(at('header_rule').y).toBe(52);
    expect([at('cta').y, at('cta').h, at('cta').fill]).toEqual([230, 44, '--verm']);
    expect([at('h1_a').y, at('h1_b').y + at('h1_b').h]).toEqual([92, 160]);
    expect(at('switcher').y).toBe(570);
    expect(at('drum_C').x + at('drum_C').w).toBe(375);
    expect(at('scrub').y).toBe(618);
    expect(at('act_I').y).toBe(766);
    expect(b.filter((x) => x.fill === '--verm' && x.role === 'pill')).toHaveLength(1);
  });

  it('lays out desktop_editorial_split on the §5.2 12-column 5/7 grid', () => {
    for (const [W, H, sx, sw, top, g] of [[1280, 800, 550, 690, 104, 40], [1440, 900, 620, 760, 112, 60]] as const) {
      const b = p6.layoutWebArchetype('desktop_editorial_split', W, H);
      const at = (id: string): vault.p6.WebBox => b.find((x) => x.id === id)!;
      expect(at('stage').x).toBeCloseTo(sx, 9);
      expect(at('stage').w).toBeCloseTo(sw, 9);
      expect(at('stage').h).toBeCloseTo(sw * 0.75, 9);
      expect(at('stage').y).toBe(top);
      expect(at('h1_a').x).toBe(g);
      expect(at('h1_a').w).toBeLessThanOrEqual(440);
      expect(at('cta').h).toBe(48);
      const copyMid = (at('tick').y - 7.5 + at('cta').y + 48) / 2;
      expect(copyMid).toBeCloseTo(top + (sw * 0.75) / 2, 6);
    }
    expect(p6.layoutWebArchetype('desktop_editorial_split', 1280, 800).find((x) => x.id === 'eyebrow')!.y).toBeCloseTo(206, 0);
  });

  it.each([...p6.WEB_ARCHETYPES])('lays out %s inside the viewport with >= 44px pill actions', (id) => {
    for (const [W, H] of [[1080, 1920], [1920, 1080], [390, 844]] as const) {
      const b = p6.layoutWebArchetype(id, W, H);
      expect(b.length).toBeGreaterThan(3);
      for (const x of b) {
        expect(Number.isFinite(x.x + x.y + x.w + x.h)).toBe(true);
        expect(x.x).toBeGreaterThanOrEqual(0);
        expect(x.x + x.w).toBeLessThanOrEqual(W + 1e-9);
        if (x.role === 'pill' || x.role === 'disc') expect(x.h).toBeGreaterThanOrEqual(44);
      }
    }
    expect(() => p6.layoutWebArchetype('nope' as vault.p6.WebArchetypeId, 10, 10)).toThrow();
  });

  it('A: integer-px stepped drum registration, exactly 0,0 at rest', () => {
    const A = (p: number, exit = false): vault.p6.ScrollTechniqueState => p6.evalScrollTechnique('A', p, 0, { exit });
    expect([A(0).cobalt, A(0).vermilion]).toEqual([[-5, 5], [6, -6]]);
    expect([A(0.2).cobalt, A(0.2).vermilion]).toEqual([[-4, 4], [5, -5]]);
    expect([A(0.5).cobalt, A(0.5).vermilion]).toEqual([[-3, 3], [3, -3]]);
    const rest = A(1);
    expect(Object.is(rest.cobalt![0], 0) && Object.is(rest.cobalt![1], 0) && Object.is(rest.vermilion![0], 0) && Object.is(rest.vermilion![1], 0)).toBe(true);
    expect(rest.key).toEqual([0, 0]);
    for (let i = 0; i <= 100; i++) for (const v of [...A(i / 100).cobalt!, ...A(i / 100).vermilion!]) expect(Number.isInteger(v)).toBe(true);
    expect([A(0, true).cobalt, A(1, true).cobalt, A(1, true).vermilion]).toEqual([[0, 0], [-5, 5], [6, -6]]);
  });

  it('B: burin loupe path and 16-keyframe raking-light weights', () => {
    const b0 = p6.evalScrollTechnique('B', 0, 0), b1 = p6.evalScrollTechnique('B', 1, 0);
    expect(b0.loupeUV).toEqual([0.2, 0.35]);
    expect(b0.loupeTranslatePct![0]).toBeCloseTo(16.67, 2);
    expect(b0.loupeTranslatePct![1]).toBeCloseTo(37.5, 9);
    expect(b0.lensTranslatePct![0]).toBeCloseTo(-12.5, 9);
    expect(b0.lensTranslatePct![1]).toBeCloseTo(-25, 9);
    expect(b1.loupeTranslatePct![0]).toBeCloseTo(216.67, 2);
    expect(b1.loupeTranslatePct![1]).toBeCloseTo(87.5, 9);
    expect(b1.lensTranslatePct![0]).toBeCloseTo(-72.5, 9);
    expect(b1.lensTranslatePct![1]).toBeCloseTo(-45, 9);
    const cos22 = Math.cos(22 * DEG);
    expect(b0.lightAngleDeg).toBe(150);
    expect(b0.weights!.xn).toBeCloseTo(Math.cos(30 * DEG) * cos22, 9);
    expect(b0.weights!.yp).toBeCloseTo(0.5 * cos22, 9);
    expect(b0.weights!.xp).toBe(0);
    expect(b0.weights!.z).toBeCloseTo(Math.sin(22 * DEG) * 0.6, 9);
    expect(b1.lightAngleDeg).toBe(30);
    expect(b1.weights!.xp).toBeCloseTo(Math.cos(30 * DEG) * cos22, 9);
    const mid = p6.evalScrollTechnique('B', 1 / 32, 0), k0 = p6.rakingWeights(150), k1 = p6.rakingWeights(142.5);
    expect(mid.weights!.yp).toBeCloseTo((k0.yp + k1.yp) / 2, 12);
    expect(Math.abs(mid.weights!.yp - mid.analyticWeights!.yp)).toBeLessThan(0.005);
  });

  it('C: steps(12, end) peg-bar flipbook with a hold cel and integer translates', () => {
    const C = (p: number): vault.p6.ScrollTechniqueState => p6.evalScrollTechnique('C', p, 0);
    expect([C(0).cel, C(0).translatePx]).toEqual([0, 0]);
    expect([C(0.5).cel, C(0.5).translatePx]).toEqual([6, -2160]);
    expect(C(0.999).cel).toBe(11);
    expect(C(1).cel).toBe(12);
    expect(C(1).stripTranslatePct).toBeCloseTo((-100 * 12) / 13, 12);
    expect(p6.evalScrollTechnique('C', 0.25, 0, { windowW: 300 }).translatePx).toBe(-900);
  });

  it('D: flick regY <= 2px, exactly 0 at rest, with the dirty threshold', () => {
    const D = (v: number, o = {}): vault.p6.ScrollTechniqueState => p6.evalScrollTechnique('D', 0.5, v, o);
    expect(Object.is(D(0).regY, 0)).toBe(true);
    expect(D(0).live).toBe(false);
    expect(D(0.003).regY).toBe(0);
    expect(D(0.034).regY).toBeCloseTo(1, 12);
    expect(D(5).regY).toBe(2);
    expect(D(-5).regY).toBe(-2);
    expect(D(0, { lastProgress: 0.50005, lastRegY: 0 }).dirty).toBe(false);
    expect(D(0, { lastProgress: 0.6, lastRegY: 0 }).dirty).toBe(true);
    expect(D(5, { lastProgress: 0.5, lastRegY: 0 }).dirty).toBe(true);
  });

  it('E: stable svh progress immune to dynamic toolbar jumps (< 0.01)', () => {
    const E = (innerHeight: number, o = {}): number => p6.evalScrollTechnique('E', 0, 0, { plateTop: 300, innerHeight, ...o }).t!;
    const base = E(664);
    for (const ih of [660, 700, 750, 783]) expect(Math.abs(E(ih) - base)).toBeLessThan(0.01);
    expect(base).toBeGreaterThan(0);
    expect(base).toBeLessThan(1);
    expect(E(900)).not.toBeCloseTo(base, 2); // a >= 120px change (rotation / split view) re-measures
    expect(E(664, { reducedMotion: true })).toBe(1);
    expect(p6.evalScrollTechnique('E', 0, 0).t).toBe(0);
    expect(p6.evalScrollTechnique('E', 1, 0).t).toBe(1);
  });

  it('rasterizes a crisp, deterministic, scroll-reactive website showcase', () => {
    const digest = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
    for (const [W, H] of [[270, 480], [480, 270]] as const) {
      const rgba = p6.rasterizeWebShowcaseRgba({ width: W, height: H, scrollProgress: 0, scrollVelocity: 0 });
      expect(rgba.length).toBe(W * H * 4);
      expect(digest(p6.rasterizeWebShowcaseRgba({ width: W, height: H, scrollProgress: 0, scrollVelocity: 0 }))).toBe(digest(rgba));
      const colours = new Set<number>();
      let verm = 0, ink = 0;
      for (let i = 0; i < W * H; i++) {
        const [r, g, b, a] = [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2], rgba[i * 4 + 3]];
        expect(a).toBe(255);
        colours.add((r << 16) | (g << 8) | b);
        if (r > 180 && g < 110 && b < 90) verm++;
        if (r < 60 && g < 60 && b < 60) ink++;
      }
      expect(colours.size).toBeGreaterThan(24);
      expect(verm).toBeGreaterThan(20);
      expect(ink).toBeGreaterThan(200);
    }
    const base = { width: 270, height: 480, scrollVelocity: 0 };
    const top = digest(p6.rasterizeWebShowcaseRgba({ ...base, scrollProgress: 0 }));
    expect(digest(p6.rasterizeWebShowcaseRgba({ ...base, scrollProgress: 0.5 }))).not.toBe(top);
    expect(digest(p6.rasterizeWebShowcaseRgba({ ...base, scrollProgress: 0, scrollVelocity: 1 }))).not.toBe(top);
    expect(digest(p6.rasterizeWebShowcaseRgba({ ...base, scrollProgress: 0, cursorUV: [0.5, 0.5] }))).not.toBe(top);
    const plate = new Uint8Array(8 * 6 * 4).fill(30);
    expect(digest(p6.rasterizeWebShowcaseRgba({ ...base, scrollProgress: 0, heroPlateRgba: plate, heroPlateW: 8, heroPlateH: 6 }))).not.toBe(top);
    // Non-4:3 heroPlateRgba + edge cursorUV: area/bilinear scaling preserves aspect and loupe clips to stage.
    const sq = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) { sq[i * 4] = 20; sq[i * 4 + 1] = 80; sq[i * 4 + 2] = 160; sq[i * 4 + 3] = 255; }
    const withEdgeLoupe = p6.rasterizeWebShowcaseRgba({ width: 480, height: 270, scrollProgress: 0, scrollVelocity: 0, heroPlateRgba: sq, heroPlateW: 64, heroPlateH: 64, cursorUV: [0.02, 0.5] });
    expect(withEdgeLoupe.length).toBe(480 * 270 * 4);
    expect(() => p6.rasterizeWebShowcaseRgba({ width: 0, height: 10, scrollProgress: 0, scrollVelocity: 0 })).toThrow();
  });
});

describe('p6 vault registration + human foley', () => {
  it('passes vault integrity with the p6 kits and 4 trimmed human foley stems', () => {
    const r = verifyVaultIntegrity(REPO);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.checked).toBe(VAULT_ASSET_COUNT);
    expect(VAULT_CATALOG).toHaveLength(VAULT_ASSET_COUNT);
  });

  it('registers the p6 kits with exports that resolve to real p6 values', () => {
    for (const id of P6_KITS) {
      const a = VAULT_CATALOG.find((c) => c.id === id)!;
      expect(a.module_source).toMatch(/^packages\/asset-vault\/src\/p6\//);
      for (const e of a.exports!) {
        const [ns, name] = e.split('.');
        expect(ns).toBe('p6');
        expect((p6 as Record<string, unknown>)[name], e).toBeDefined();
      }
    }
  });

  it('stores each foley stem as a <= 24 KB mono 48 kHz / 24-bit human recording', () => {
    for (const name of FOLEY) {
      const a = VAULT_CATALOG.find((c) => c.id === `audio.foley.${name}`)!;
      expect(a.origin).toBe('human_recording');
      expect(a.license).toBe('LicenseRef-Sakugra-Studio-Original');
      expect(a.provides).toContain(`foley:${name}`);
      expect(a.zero_ai_attestation).toMatchObject({ ai_generated_pixels: 0, ai_generated_samples: 0 });
      const wav = readFileSync(join(REPO, a.path));
      expect(wav.length).toBeLessThanOrEqual(24 * 1024);
      expect(statSync(join(REPO, a.path)).size).toBeLessThanOrEqual(MAX_VAULT_FILE_BYTES);
      const v = new DataView(wav.buffer, wav.byteOffset);
      expect(wav.toString('latin1', 0, 4) + wav.toString('latin1', 8, 12)).toBe('RIFFWAVE');
      expect([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true)]).toEqual([1, 1, 48000, 24]);
      let peak = 0;
      for (let o = 44; o + 3 <= wav.length; o += 3) peak = Math.max(peak, Math.abs(wav.readIntLE(o, 3)));
      expect(peak).toBeGreaterThan(2 ** 23 * 0.01); // a real transient, not silence
    }
  });

  it('stages the IRL demo v4 pull sheet from the vault with 0 gaps', () => {
    const needs = ['foley:pen_scratch', 'foley:brush_swatter', 'foley:paper_crumple', 'foley:landing_thump', 'impact_layer:body', 'impact:sub_drop', 'ir:stone_room',
      'mocap:intent_snap', 'stroke:copperplate_oval', 'contours:swallow_crane', 'web:showcase_raster', 'web:scroll_techniques'];
    const sheet = buildAssetPullSheet([...needs.map((need) => ({ need })), { need: 'hero:irl_hand_plate', bespoke: true }, { need: 'hero:founder_vo', bespoke: true }]);
    expect(sheet.vault_gaps).toEqual([]);
    expect(sheet.rejected).toEqual([]);
    expect(sheet.ok).toBe(true);
    expect(sheet.stagingPct).toBeGreaterThanOrEqual(85);
    for (const name of FOLEY) expect(sheet.vault_hits).toContainEqual({ need: `foley:${name}`, assetId: `audio.foley.${name}` });
    // A foley marker from the conductor resolves straight to a real recording.
    for (const need of Object.values(p6.FOLEY_FOR_MARKER)) expect(vault.queryVaultAssets({ provides: need })[0].origin).toBe('human_recording');
  });
});
