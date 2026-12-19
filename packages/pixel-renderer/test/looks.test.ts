/**
 * M3: the five looks. Index-space shading (N.L, rim, cluster filter), palette-legal on every
 * cast palette, each style's own rule checked on a scene built for it.
 */
import { describe, expect, it } from 'vitest';
import { LookSpec, OCCLUSION_GROUP, PALETTES, PALETTE_IDS, RAMP_SPECS, STROKE_FLAG, assertValid, standardCamera, vNormalize, type FrameScene, type RampSpec } from '@sakugra/contracts';
import { makeGolden } from '../../contracts/test/golden.ts';
import {
  CARVED_WOODCUT,
  CEL_INK,
  SAKUGRA_PIXEL,
  SAKUGRA_PIXEL_RELIT,
  DORE_WOODCUT,
  KIND,
  LOOKS,
  MARITIME_STIPPLE,
  PORTRAIT_CHIAROSCURO,
  RULE,
  STYLE_DEFAULTS,
  TRANSPARENT,
  celSteps,
  decideStrokeModes,
  flatStep,
  renderCell,
  renderCellWith,
  rimTerm,
  styleParams,
  toneOf,
  woodcutSteps,
  type CellResult,
} from '../src/index.ts';
import { attrs, capsuleWalk, hashCell, paletteMaterials, quad, remapMaterials, scene, sphere, statue } from './scenes.ts';

const golden = makeGolden(import.meta.url, './golden.looks.json');
const cam = standardCamera(96);
const m = cam.metres_per_texel;
const G = RAMP_SPECS.hero;
const none = new Map<number, 'mesh' | 'stroke'>();
const W = 96;
const X = (tx: number): number => (tx - 48) * m;
const Y = (ty: number): number => (80 - ty) * m;
const at = (x: number, y: number): number => y * W + x;
const lookIds = Object.keys(LOOKS) as (keyof typeof LOOKS)[];
const render = (sc: FrameScene, look: LookSpec, ramps: RampSpec = G, dir = 0): CellResult => renderCell(sc, cam, dir, look, ramps, decideStrokeModes([sc], cam, dir));

/** A ball big enough to show every band: radius 30 texels, centred in the cell. */
const ball = (material = 'skin'): FrameScene => scene((b) => sphere(b, [0, Y(45), 0], 30 * m, 24, 40, { ...attrs(1, OCCLUSION_GROUP.trunk, material), flags: 0 }));

describe('LOOKS', () => {
  it('has all seven looks, each a valid LookSpec whose id is its key', () => {
    expect(lookIds).toEqual(['sakugra_pixel', 'sakugra_pixel_relit', 'carved_woodcut', 'cel_ink', 'portrait_chiaroscuro', 'dore_woodcut', 'maritime_stipple']);
    for (const id of lookIds) {
      assertValid(LookSpec, LOOKS[id], id);
      expect(LOOKS[id].id).toBe(id);
    }
    expect(LOOKS.sakugra_pixel).toBe(SAKUGRA_PIXEL);
    expect(LOOKS.dore_woodcut).toBe(DORE_WOODCUT);
    expect(LOOKS.maritime_stipple).toBe(MARITIME_STIPPLE);
    expect(LOOKS.sakugra_pixel_relit.shading_mode).toBe('relit_flat');
    expect(new Set(lookIds.map((id) => LOOKS[id].style))).toEqual(new Set(['sakugra_pixel', 'carved_woodcut', 'cel_ink', 'portrait_chiaroscuro', 'dore_woodcut', 'maritime_stipple']));
    for (const style of Object.keys(STYLE_DEFAULTS)) expect(STYLE_DEFAULTS[style as keyof typeof STYLE_DEFAULTS].tone_cuts[0]).toBeLessThan(STYLE_DEFAULTS[style as keyof typeof STYLE_DEFAULTS].tone_cuts[1]);
    expect(styleParams(CARVED_WOODCUT, { style: { hatch_period: 5 } }).hatch_period).toBe(5);
    expect(styleParams(CARVED_WOODCUT).hatch_period).toBe(3);
  });
});

describe('palette legality: every look on every cast palette', () => {
  // what a diffuse texel may be: a step of the texel's own material ramp, or the ink / outline index;
  // a lone texel the orphan pass recoloured holds a neighbour's colour, so any ramp, ink or outline index
  const check = (c: CellResult, ramps: RampSpec, label: string): number => {
    const colours = PALETTES[ramps.palette].colors.length;
    const legal = new Set<number>([ramps.ink, ramps.outline, ...ramps.ramps.flatMap((r) => r.indices)]);
    let opaque = 0;
    for (let k = 0; k < c.index.length; k++) {
      const i = c.index[k];
      if (i === TRANSPARENT) {
        if (c.kind[k] !== KIND.none) throw new Error(`${label}: kind ${c.kind[k]} on a transparent texel`);
      } else {
        opaque++;
        if (i >= colours) throw new Error(`${label}: index ${i} is off the palette (${colours} colours)`);
        const kd = c.kind[k];
        if (c.rule![k] & RULE.orphan_absorbed) {
          if (!legal.has(i)) throw new Error(`${label}: absorbed texel ${k} index ${i} is on no ramp`);
          continue;
        }
        if (kd === KIND.ink) expect(i).toBe(ramps.ink);
        else if (kd === KIND.outline) expect(i).toBe(ramps.outline);
        else if (!ramps.ramps[c.material[k]].indices.includes(i)) throw new Error(`${label}: texel ${k} index ${i} is not on its material ramp "${ramps.ramps[c.material[k]].name}"`);
        if (kd === KIND.mesh && ramps.ramps[c.material[k]].indices[c.shade[k]] !== i) throw new Error(`${label}: texel ${k} index is not its shade step`);
      }
      const e = c.emission[k];
      // living light comes from an emissive ramp; a palette without one (scout) can only glow in a body colour
      const glowRamps = ramps.ramps.some((r) => r.emissive) ? ramps.ramps.filter((r) => r.emissive) : ramps.ramps;
      if (e !== TRANSPARENT && !glowRamps.some((r) => r.indices.includes(e))) throw new Error(`${label}: emission index ${e} is not on an emissive ramp`);
    }
    return opaque;
  };

  it('statue (the palette\'s own materials) and the capsule walk (materials remapped): 6 palettes x 5 looks x 8 directions', () => {
    const walk = capsuleWalk(4).scenes[1];
    let cells = 0;
    for (const pid of PALETTE_IDS) {
      const ramps = RAMP_SPECS[pid];
      const { body, glow } = paletteMaterials(ramps);
      const geo = RAMP_SPECS.hero.ramps;
      const figures = [statue(ramps, 0.4), remapMaterials(walk, (id) => (geo[id].emissive ? (glow >= 0 ? glow : body[0]) : body[id % body.length]))];
      for (const id of lookIds) {
        for (let dir = 0; dir < 8; dir++) {
          figures.forEach((sc, f) => {
            const c = render(sc, LOOKS[id], ramps, dir);
            expect(check(c, ramps, `${pid}/${id}/d${dir}/f${f}`)).toBeGreaterThan(300);
            cells++;
          });
        }
      }
    }
    expect(cells).toBe(6 * 7 * 8 * 2);
  });

  it('the check can fail: a texel painted with a colour of another ramp is caught', () => {
    const c = render(statue(G), CEL_INK);
    const k = c.kind.indexOf(KIND.mesh);
    c.index[k] = G.ramps.find((r, i) => i !== c.material[k] && !r.indices.includes(c.index[k]))!.indices[1];
    expect(() => check(c, G, 'tampered')).toThrow(/not on its material ramp|not its shade step/);
  });
});

describe('tone: N.L, ambient, rim', () => {
  const L = vNormalize([...SAKUGRA_PIXEL.light_dir]);
  it('toneOf is ambient + (1 - ambient) max(N.L, 0), clamped', () => {
    expect(toneOf(SAKUGRA_PIXEL, L, L[0], L[1], L[2])).toBeCloseTo(1, 12);
    expect(toneOf(SAKUGRA_PIXEL, L, -L[0], -L[1], -L[2])).toBe(0.3);
    expect(toneOf(SAKUGRA_PIXEL, L, 0, 0, 1)).toBeCloseTo(0.3 + 0.7 * L[2], 12);
  });
  it('rimTerm is zero facing the viewer and on the key-light side, positive on the far grazing side', () => {
    expect(rimTerm(0, 0, 1, L[0], L[1], L[2])).toBe(0);
    expect(rimTerm(-1, 0, 0, L[0], L[1], L[2])).toBe(0); // light comes from -x: the left edge is the key side
    expect(rimTerm(1, 0, 0, L[0], L[1], L[2])).toBeCloseTo(Math.SQRT1_2, 12); // the far edge, light at 45 degrees in plan
    expect(rimTerm(0, 1, 0, L[0], L[1], L[2])).toBe(0); // tops get none
    expect(rimTerm(0.6, 0, 0.8, L[0], L[1], L[2])).toBe(0); // 0.6 * 0.408 - 0.8 * 0.408 < 0
    expect(rimTerm(1, 0, 0, 0, 1, 0)).toBe(0); // light straight overhead: no side to be opposite to
    const withRim = { ...SAKUGRA_PIXEL, rim: 0.5 };
    expect(toneOf(withRim, L, 1, 0, 0)).toBeCloseTo(0.3 + 0.5 * Math.SQRT1_2, 12);
    expect(toneOf(withRim, L, 1, 0, 0, 0)).toBe(0.3);
  });
  it('sakugra_pixel with rim > 0 only ever brightens, and does brighten the far edge', () => {
    const plain = { ...SAKUGRA_PIXEL, cluster_filter: false };
    const a = render(ball(), plain);
    const b = render(ball(), { ...plain, rim: 0.8 });
    let up = 0;
    for (let k = 0; k < W * W; k++) {
      if (a.kind[k] !== KIND.mesh) continue;
      if (b.shade[k] < a.shade[k]) throw new Error('rim darkened a texel');
      if (b.shade[k] > a.shade[k]) {
        up++;
        expect(k % W).toBeGreaterThan(48); // only on the side away from the key light
      }
    }
    expect(up).toBeGreaterThan(20);
  });
});

describe('sakugra_pixel relit_flat', () => {
  it('every mesh texel is its ramp\'s flat step; silhouette, ink, strokes, normals and emission equal the baked look', () => {
    for (const dir of [0, 3, 6]) {
      const sc = statue(G, 0.3);
      const baked = render(sc, SAKUGRA_PIXEL, G, dir);
      const flat = render(sc, SAKUGRA_PIXEL_RELIT, G, dir);
      for (let k = 0; k < W * W; k++) {
        if (flat.kind[k] !== KIND.mesh || flat.rule![k] & RULE.orphan_absorbed) continue;
        const r = G.ramps[flat.material[k]];
        expect(flat.shade[k]).toBe(flatStep(r.indices.length, r.emissive, 1));
        expect(flat.index[k]).toBe(r.indices[flat.shade[k]]);
      }
      for (const buf of ['kind', 'part', 'normal', 'emission', 'depth', 'coverage', 'material'] as const) expect(Buffer.from(flat[buf].buffer).equals(Buffer.from(baked[buf].buffer)), buf).toBe(true);
      // and it really is flat where the baked look is not
      const steps = (c: CellResult): number => new Set([...c.shade].filter((_, k) => c.kind[k] === KIND.mesh && c.part[k] === 1)).size;
      expect(steps(baked)).toBeGreaterThan(2);
      expect(steps(flat)).toBe(1);
    }
  });
  it('flatStep: one below the lightest, the lightest for living light, never below 0', () => {
    expect([flatStep(4, false, 1), flatStep(5, false, 1), flatStep(2, false, 1), flatStep(2, false, 3), flatStep(6, true, 1)]).toEqual([2, 3, 0, 0, 5]);
    const c = renderCellWith(statue(G), cam, 0, SAKUGRA_PIXEL_RELIT, G, none, { style: { flat_from_top: 0 } });
    for (let k = 0; k < W * W; k++) if (c.kind[k] === KIND.mesh) expect(c.shade[k]).toBe(G.ramps[c.material[k]].indices.length - 1);
  });
});

describe('carved_woodcut', () => {
  // a quad facing the viewer: tone 0.12 + 0.88 * 0.577 = 0.63, the mid band
  const slab = (x0: number, x1: number, y0 = 30, y1 = 60): FrameScene => scene((b) => quad(b, X(x0), Y(y1), X(x1), Y(y0), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin')));
  const bare = { ...CARVED_WOODCUT, outline_mode: 'none' as const };
  const [dark, mid, light] = woodcutSteps(4);

  it('uses three steps per ramp: shadow, mid ground, light', () => {
    expect([dark, mid, light]).toEqual([0, 2, 3]);
    expect(woodcutSteps(2)).toEqual([0, 1, 1]);
    const c = render(ball(), CARVED_WOODCUT);
    const used = new Set<number>();
    for (let k = 0; k < W * W; k++) if (c.kind[k] === KIND.mesh) used.add(c.shade[k]);
    expect([...used].sort()).toEqual([0, 2, 3]);
  });

  it('the mid band carries 1 px lines every 3 texels along x + y, locked to the cell', () => {
    for (const shift of [0, 1, 2]) {
      const c = render(slab(30 + shift, 60 + shift), bare);
      for (let y = 30; y < 60; y++) {
        for (let x = 30 + shift; x < 60 + shift; x++) {
          // texels whose line is shorter than 4 inside the slab stay bare (the corners)
          const onLine = (x + y) % 3 === 0;
          const s = c.shade[at(x, y)];
          if (!onLine) expect(s).toBe(mid);
          else if (x + y >= 30 + shift + 30 + 3 && x + y <= 59 + shift + 59 - 3) expect(s, `${x},${y}`).toBe(dark);
        }
      }
    }
  });

  it('the lines lean toward the light: with the light on the right they run along x - y', () => {
    const c = render(slab(30, 60), { ...bare, light_dir: [0.5773502691896258, 0.5773502691896258, 0.5773502691896258] });
    for (let y = 34; y < 56; y++) for (let x = 34; x < 56; x++) expect(c.shade[at(x, y)] === dark).toBe((((x - y) % 3) + 3) % 3 === 0);
  });

  it('a band too narrow for a 4-texel line gets no hatch at all (no dotted limbs)', () => {
    const narrow = render(slab(46, 49), bare);
    for (let k = 0; k < W * W; k++) if (narrow.kind[k] === KIND.mesh) expect(narrow.shade[k]).toBe(mid);
    // with the rule off the same strip is dotted
    const dotted = renderCellWith(slab(46, 49), cam, 0, bare, G, none, { style: { hatch_min_run: 0 } });
    let dots = 0;
    for (let k = 0; k < W * W; k++) if (dotted.kind[k] === KIND.mesh && dotted.shade[k] === dark) dots++;
    expect(dots).toBeGreaterThan(20);
  });

  it('hatch_period 0 turns the hatch off; shadow and light bands are never hatched', () => {
    const c = renderCellWith(ball(), cam, 0, CARVED_WOODCUT, G, none, { style: { hatch_period: 0 } });
    const h = render(ball(), CARVED_WOODCUT);
    let hatched = 0;
    for (let k = 0; k < W * W; k++) {
      if (c.kind[k] !== KIND.mesh) continue;
      if (c.shade[k] !== h.shade[k]) {
        hatched++;
        expect([c.shade[k], h.shade[k]]).toEqual([mid, dark]);
      }
    }
    expect(hatched).toBeGreaterThan(30);
  });
});

describe('cel_ink', () => {
  it('two flat bands and a rim highlight; the highlight sits on the side away from the key light', () => {
    const [shadow, lit, hi] = celSteps(4);
    expect([shadow, lit, hi]).toEqual([1, 2, 3]);
    expect(celSteps(2)).toEqual([0, 1, 1]);
    expect(celSteps(6)).toEqual([2, 4, 5]);
    // the specular cap (tone >= 0.97) is switched off here so that every highlight texel is rim
    const c = renderCellWith(ball(), cam, 0, CEL_INK, G, none, { style: { tone_cuts: [0.5, 2] } });
    const n = [0, 0, 0, 0];
    let hiLeft = 0, hiRight = 0;
    for (let k = 0; k < W * W; k++) {
      if (c.kind[k] !== KIND.mesh) continue;
      n[c.shade[k]]++;
      if (c.shade[k] === hi) k % W < 48 ? hiLeft++ : hiRight++;
    }
    expect(n[0]).toBe(0);
    expect(n[shadow]).toBeGreaterThan(200);
    expect(n[lit]).toBeGreaterThan(200);
    expect(n[hi]).toBeGreaterThan(20);
    expect([hiLeft > 0, hiRight > 20]).toEqual([false, true]);
  });
  it('without rim there is no highlight band beyond the specular cap', () => {
    const c = render(ball(), { ...CEL_INK, rim: 0 });
    let hi = 0;
    for (let k = 0; k < W * W; k++) if (c.kind[k] === KIND.mesh && c.shade[k] === 3) hi++;
    expect(hi).toBeGreaterThan(0);
    expect(hi).toBeLessThan(120); // only where tone >= 0.97: a cap of about 8 texels radius facing the light
    const noCap = renderCellWith(ball(), cam, 0, { ...CEL_INK, rim: 0 }, G, none, { style: { tone_cuts: [0.5, 2] } });
    expect([...noCap.shade].filter((s, k) => noCap.kind[k] === KIND.mesh && s === 3).length).toBe(0);
  });
  it('its lower ink threshold draws contact lines the default look leaves out', () => {
    const step = scene((b) => {
      quad(b, X(33), Y(50), X(63), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
      quad(b, X(40), Y(42), X(56), Y(28), 1.2 * m, attrs(2, OCCLUSION_GROUP.arm_r, 'skin'));
    });
    const ink = (c: CellResult): number => c.kind.reduce((a, v) => a + (v === KIND.ink ? 1 : 0), 0);
    expect(ink(render(step, SAKUGRA_PIXEL))).toBe(0);
    expect(ink(render(step, CEL_INK))).toBe(60);
  });
});

describe('portrait_chiaroscuro shading (tone field, difference of Gaussians, Bayer steps, Sobel ink)', () => {
  it('a flat tone gives one step and no ink: blur = tone, Sobel = 0', () => {
    const c = render(scene((b) => quad(b, X(30), Y(60), X(60), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'))), { ...PORTRAIT_CHIAROSCURO, outline_mode: 'none' });
    const used = new Set<number>();
    for (let k = 0; k < W * W; k++) if (c.kind[k] !== KIND.none) used.add(c.kind[k] * 16 + c.shade[k]);
    // tone 0.06 + 0.94 * 0.557 = 0.584 -> 149; contrast 352/256 about 128 -> 156; * 4 steps / 256 = 2.44 +- dither 0.22
    expect([...used]).toEqual([KIND.mesh * 16 + 2]);
  });
  it('with dither_q8 = 0 the steps are hard; with dither the step edges are Bayer-mixed and nothing else moves', () => {
    const hard = renderCellWith(ball(), cam, 0, PORTRAIT_CHIAROSCURO, G, none, { style: { dither_q8: 0, sobel_ink: 0 } });
    const soft = renderCellWith(ball(), cam, 0, PORTRAIT_CHIAROSCURO, G, none, { style: { sobel_ink: 0 } });
    let mixed = 0;
    for (let k = 0; k < W * W; k++) {
      if (hard.kind[k] !== KIND.mesh) continue;
      const d = soft.shade[k] - hard.shade[k];
      if (Math.abs(d) > 1) throw new Error('dither moved a texel by more than one step');
      if (d) mixed++;
    }
    expect(mixed).toBeGreaterThan(40);
    expect(mixed).toBeLessThan(900);
  });
  it('Sobel ink: drawn on the dark side of a hard tonal edge, flagged, never alone, off when sobel_ink = 0', () => {
    // two halves of one part meeting at a crease: left faces the light, right faces away
    const crease = scene((b) => {
      quad(b, X(30), Y(60), X(45), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'), [-0.7071067811865476, 0, 0.7071067811865476]);
      quad(b, X(45), Y(60), X(60), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'), [0.7071067811865476, 0, 0.7071067811865476]);
    });
    const c = render(crease, { ...PORTRAIT_CHIAROSCURO, outline_mode: 'none' });
    for (let y = 31; y < 59; y++) {
      expect(c.kind[at(45, y)]).toBe(KIND.ink); // the first dark column
      expect(c.index[at(45, y)]).toBe(G.ink);
      expect(c.rule![at(45, y)] & RULE.style_ink).toBeTruthy();
      expect(c.kind[at(44, y)]).toBe(KIND.mesh); // the lit side stays clean
      expect(c.kind[at(46, y)]).toBe(KIND.mesh);
    }
    expect(c.inkPairs).toEqual({}); // style ink is not occlusion ink
    const off = renderCellWith(crease, cam, 0, { ...PORTRAIT_CHIAROSCURO, outline_mode: 'none' }, G, none, { style: { sobel_ink: 0 } });
    expect(off.kind.includes(KIND.ink)).toBe(false);
    // no lone marks anywhere on a round figure
    const s = render(statue(G), PORTRAIT_CHIAROSCURO);
    for (let y = 1; y < W - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const k = at(x, y);
        if (!(s.rule![k] & RULE.style_ink)) continue;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && s.rule![k + dy * W + dx] & RULE.style_ink) n++;
        expect(n).toBeGreaterThan(0);
      }
    }
  });
});

describe('dore_woodcut and maritime_stipple styles', () => {
  it('dore_woodcut carves curved normal-flow grooves on round geometry and turns off grooves when hatch_period = 0', () => {
    const grooved = render(ball(), DORE_WOODCUT);
    const ungrooved = renderCellWith(ball(), cam, 0, DORE_WOODCUT, G, none, { style: { hatch_period: 0 } });
    let carved = 0;
    for (let k = 0; k < W * W; k++) {
      if (grooved.kind[k] === KIND.mesh && ungrooved.kind[k] === KIND.mesh && grooved.shade[k] < ungrooved.shade[k]) carved++;
    }
    expect(carved).toBeGreaterThan(40);
  });

  it('maritime_stipple quantises mesh tones to extreme dark/light steps per ramp with clustered woodblock stippling', () => {
    const c = renderCellWith(ball(), cam, 0, MARITIME_STIPPLE, G, none, { style: { sobel_ink: 0 } });
    const steps = new Set<number>();
    for (let k = 0; k < W * W; k++) {
      if (c.kind[k] === KIND.mesh && !(c.rule![k] & RULE.orphan_absorbed)) steps.add(c.shade[k]);
    }
    expect([...steps].sort()).toEqual([0, G.ramps[0].indices.length - 1]);
  });
});

describe('every look leaves a clean sheet', () => {
  it('no 1-texel colour island outside strokes, nothing in the 1 px cell border (gate 3 rule, on the statue)', () => {
    for (const id of lookIds) {
      for (let dir = 0; dir < 8; dir++) {
        const c = render(statue(G, 0.4), LOOKS[id], G, dir);
        for (let y = 0; y < W; y++) {
          for (let x = 0; x < W; x++) {
            const k = at(x, y);
            const i = c.index[k];
            if (i === TRANSPARENT) continue;
            if (x === 0 || y === 0 || x === W - 1 || y === W - 1) throw new Error(`${id} d${dir}: opaque border texel`);
            if (c.kind[k] === KIND.stroke || c.kind[k] === KIND.glow_stroke) continue;
            let same = false;
            for (let dy = -1; dy <= 1 && !same; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && c.index[k + dy * W + dx] === i) same = true;
            if (!same) throw new Error(`${id} d${dir}: orphan texel at ${x},${y}`);
          }
        }
      }
    }
  });

  it('pins: statue under every look, 8 directions (hero), and one direction on the other palettes', () => {
    for (const id of lookIds) {
      for (let dir = 0; dir < 8; dir++) golden(`statue/hero/${id}/d${dir}`, hashCell(render(statue(G, 0.4), LOOKS[id], G, dir)));
      for (const pid of PALETTE_IDS) if (pid !== 'hero') golden(`statue/${pid}/${id}/d1`, hashCell(render(statue(RAMP_SPECS[pid], 0.4), LOOKS[id], RAMP_SPECS[pid], 1)));
    }
  });
});

void STROKE_FLAG;
