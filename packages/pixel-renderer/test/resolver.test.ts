/**
 * M2: the resolver, the StrokeSpec pass and the ink rules, each checked against the math in
 * ARCHITECTURE Section 4 (Workstream 4) on scenes built for the purpose.
 *
 * Camera facts used below (96 px cell, direction s): texel x = 48 + X / m, texel y = 80 - Y / m,
 * depth in texels = Z / m, with m = 0.026 metres per texel.
 */
import { describe, expect, it } from 'vitest';
import { DEG2RAD, FrameSceneBuilder, OCCLUSION_GROUP, PART_CLASS, RAMP_SPECS, STROKE_FLAG, Xoshiro128, cos, sin, standardCamera, type FrameScene, type LookSpec } from '@sakugra/contracts';
import { SAKUGRA_PIXEL, KIND, RULE, TRANSPARENT, decideStrokeModes, guidedOcclusionD, pixelCleanLine, renderCell, renderCellWith, type CellResult } from '../src/index.ts';
import { attrs, capsuleWalk, cylinder, mat, quad, scene } from './scenes.ts';

const cam = standardCamera(96);
const m = cam.metres_per_texel;
const look = SAKUGRA_PIXEL;
const ramps = RAMP_SPECS.hero;
const none = new Map<number, 'mesh' | 'stroke'>();
const W = 96;
/** World X of texel coordinate tx, world Y of texel coordinate ty (continuous). */
const X = (tx: number): number => (tx - 48) * m;
const Y = (ty: number): number => (80 - ty) * m;
const at = (c: CellResult, x: number, y: number): number => y * c.w + x;
const count = (c: CellResult, k: number): number => c.kind.reduce((n, v) => n + (v === k ? 1 : 0), 0);
const noOutline: LookSpec = { ...look, outline_mode: 'none' };

describe('resolver rule 1: opaque at >= 50% coverage, or under a visible stroke', () => {
  // a quad from texel x = 40 to x = right, texel rows 30..40
  const strip = (right: number): FrameScene => scene((b) => quad(b, X(40), Y(40), X(right), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin')));

  it('32 of 64 samples is opaque, 24 of 64 is not; the right edge does not own a sample centre it passes through', () => {
    const half = renderCell(strip(50.5), cam, 0, noOutline, ramps, none);
    expect(half.coverage[at(half, 50, 35)]).toBe(32);
    expect(half.kind[at(half, 50, 35)]).toBe(KIND.mesh);
    // edge exactly on the centres of sample column 3 (50 + 3.5 / 8): top-left rule leaves them out
    const onCentre = renderCell(strip(50.4375), cam, 0, noOutline, ramps, none);
    expect(onCentre.coverage[at(onCentre, 50, 35)]).toBe(24);
    expect(onCentre.kind[at(onCentre, 50, 35)]).toBe(KIND.none);
    expect(onCentre.index[at(onCentre, 50, 35)]).toBe(TRANSPARENT);
    // one snapped unit further right the column is inside again
    const justPast = renderCell(strip(50.4375 + 1 / 256), cam, 0, noOutline, ramps, none);
    expect(justPast.coverage[at(justPast, 50, 35)]).toBe(32);
    // the left edge does own the centres it passes through
    const leftOn = renderCell(scene((b) => quad(b, X(40.5625), Y(40), X(45), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'))), cam, 0, noOutline, ramps, none);
    expect(leftOn.coverage[at(leftOn, 40, 35)]).toBe(32);
  });

  it('the threshold is the look value: 24 of 64 is opaque at 0.25 and 32 of 64 is not at 0.75', () => {
    const low = renderCell(strip(50.4375), cam, 0, { ...noOutline, coverage_threshold: 0.25 }, ramps, none);
    expect(low.kind[at(low, 50, 35)]).toBe(KIND.mesh);
    const high = renderCell(strip(50.5), cam, 0, { ...noOutline, coverage_threshold: 0.75 }, ramps, none);
    expect(high.kind[at(high, 50, 35)]).toBe(KIND.none);
  });

  it('a visible stroke makes texels opaque where the mesh covers nothing', () => {
    const c = renderCell(
      scene((b) => b.stroke([X(20.5), Y(20.5), 0], [X(30.5), Y(20.5), 0], { ...attrs(9, OCCLUSION_GROUP.weapon, 'steel', { partClass: PART_CLASS.weapon, flags: STROKE_FLAG.depth_test }), widthPx: 1 })),
      cam,
      0,
      noOutline,
      ramps,
      none,
    );
    for (let x = 20; x <= 30; x++) {
      expect(c.kind[at(c, x, 20)]).toBe(KIND.stroke);
      expect(c.coverage[at(c, x, 20)]).toBe(0);
      expect(c.index[at(c, x, 20)]).not.toBe(TRANSPARENT);
    }
    expect(count(c, KIND.stroke)).toBe(11);
  });
});

describe('resolver rule 2: owner = sample_count x class_weight, ties by layerPriority, never by depth', () => {
  // Texel column 50 split at sample column `cols`: part 1 owns the left `cols` columns, part 2 the rest.
  const split = (cols: number, a: Parameters<typeof attrs>[3], b2: Parameters<typeof attrs>[3], zA = 0, zB = 0): CellResult =>
    renderCell(
      scene((b) => {
        quad(b, X(45), Y(40), X(50 + cols / 8), Y(30), zA, attrs(1, OCCLUSION_GROUP.trunk, 'skin', a));
        quad(b, X(50 + cols / 8), Y(40), X(55), Y(30), zB, attrs(2, OCCLUSION_GROUP.trunk, 'leather', b2));
      }),
      cam,
      0,
      noOutline,
      ramps,
      none,
    );
  const owner = (c: CellResult): number => c.part[at(c, 50, 35)];

  it('24 hand samples (x2.0 = 48) beat 40 trunk samples (x1.0 = 40); 16 hand samples (32) lose to 48', () => {
    expect(owner(split(3, { partClass: PART_CLASS.hand }, { partClass: PART_CLASS.trunk }))).toBe(1);
    expect(owner(split(2, { partClass: PART_CLASS.hand }, { partClass: PART_CLASS.trunk }))).toBe(2);
    // without the weight the larger share wins
    expect(owner(split(3, { partClass: PART_CLASS.trunk }, { partClass: PART_CLASS.trunk }))).toBe(2);
    // the weights come from the look
    const flat: LookSpec = { ...noOutline, class_weights: [1, 1, 1, 1, 1, 1, 1, 1, 1] };
    const c = renderCell(
      scene((b) => {
        quad(b, X(45), Y(40), X(50.375), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin', { partClass: PART_CLASS.hand }));
        quad(b, X(50.375), Y(40), X(55), Y(30), 0, attrs(2, OCCLUSION_GROUP.trunk, 'leather'));
      }),
      cam,
      0,
      flat,
      ramps,
      none,
    );
    expect(owner(c)).toBe(2);
  });

  it('an exact 32 : 32 tie goes to the higher layerPriority, whichever part is nearer the camera', () => {
    for (const [zA, zB] of [[0, 0], [0.3, 0], [0, 0.3]] as const) {
      expect(owner(split(4, { layerPriority: 5 }, { layerPriority: 2 }, zA, zB))).toBe(1);
      expect(owner(split(4, { layerPriority: 2 }, { layerPriority: 5 }, zA, zB))).toBe(2);
    }
  });

  it('with equal priority too, the lower part id wins (a fixed, depth-free last resort)', () => {
    for (const [zA, zB] of [[0, 0], [0.3, 0], [0, 0.3]] as const) expect(owner(split(4, {}, {}, zA, zB))).toBe(1);
  });

  it('the owner supplies the texel: its material, its group, its mean depth over its own samples only', () => {
    const c = split(3, { partClass: PART_CLASS.hand }, { partClass: PART_CLASS.trunk }, 0.26, 0);
    const k = at(c, 50, 35);
    expect(c.material[k]).toBe(mat('skin'));
    expect(c.depth[k]).toBeCloseTo(10, 9); // 0.26 m = 10 texels: the trunk samples at depth 0 are not averaged in
    expect(c.coverage[k]).toBe(64);
  });
});

/** Stroke texels whose only same-part 4-neighbours are exactly one horizontal and one vertical. */
const corners2 = (c: CellResult, w: number): number => {
  let n = 0;
  const on = (k: number, p: number): boolean => k >= 0 && k < c.kind.length && c.kind[k] === KIND.stroke && c.part[k] === p;
  for (let k = 0; k < c.kind.length; k++) {
    if (c.kind[k] !== KIND.stroke) continue;
    const p = c.part[k];
    if (Number(on(k - 1, p)) + Number(on(k + 1, p)) === 1 && Number(on(k - w, p)) + Number(on(k + w, p)) === 1) n++;
  }
  return n;
};

describe('StrokeSpec pass', () => {
  it('pixelCleanLine never makes an L-corner and never skips: every step is a king move along the major axis', () => {
    const r = new Xoshiro128(77);
    for (let n = 0; n < 4000; n++) {
      const x0 = r.nextInt(96), y0 = r.nextInt(96), x1 = r.nextInt(96), y1 = r.nextInt(96);
      const pts: number[][] = [];
      pixelCleanLine(x0, y0, x1, y1, (x, y, t) => pts.push([x, y, t]));
      expect(pts[0].slice(0, 2)).toEqual([x0, y0]);
      expect(pts[pts.length - 1].slice(0, 2)).toEqual([x1, y1]);
      expect(pts.length).toBe(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) + 1);
      for (let i = 1; i < pts.length; i++) {
        const dx = Math.abs(pts[i][0] - pts[i - 1][0]), dy = Math.abs(pts[i][1] - pts[i - 1][1]);
        if (Math.max(dx, dy) !== 1) throw new Error(`gap in line ${x0},${y0} -> ${x1},${y1}`);
        // an L-corner would be two unit steps at right angles: two steps on, the offset is (1, 1)
        if (i >= 2 && Math.abs(pts[i][0] - pts[i - 2][0]) === 1 && Math.abs(pts[i][1] - pts[i - 2][1]) === 1) throw new Error(`L-corner in line ${x0},${y0} -> ${x1},${y1}`);
      }
    }
  });

  const shaft = (z: number, over: Partial<{ widthPx: number; dash: [number, number]; flags: number }> = {}): FrameScene =>
    scene((b) => {
      quad(b, X(40), Y(50), X(56), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
      b.stroke([X(30.5), Y(35.5), z], [X(66.5), Y(35.5), z], {
        ...attrs(9, OCCLUSION_GROUP.weapon, 'steel', { partClass: PART_CLASS.weapon, flags: over.flags ?? STROKE_FLAG.depth_test }),
        widthPx: over.widthPx ?? 1,
        dash: over.dash,
      });
    });

  it('depth test against the resolved depth with a 0.5 texel bias', () => {
    const drawnOverMesh = (z: number, flags?: number): number => {
      const c = renderCell(shaft(z, { flags }), cam, 0, noOutline, ramps, none);
      let n = 0;
      for (let x = 40; x < 56; x++) if (c.kind[at(c, x, 35)] === KIND.stroke) n++;
      return n;
    };
    expect(drawnOverMesh(0.3 * m)).toBe(16); // in front
    expect(drawnOverMesh(-0.4 * m)).toBe(16); // 0.4 texel behind: inside the bias, still drawn
    expect(drawnOverMesh(-0.6 * m)).toBe(0); // 0.6 texel behind: hidden
    expect(drawnOverMesh(-5 * m, 0)).toBe(16); // no depth_test flag: always on top
    // outside the mesh the stroke is drawn whatever its depth
    const c = renderCell(shaft(-5 * m), cam, 0, noOutline, ramps, none);
    expect(c.kind[at(c, 32, 35)]).toBe(KIND.stroke);
    expect(c.kind[at(c, 60, 35)]).toBe(KIND.stroke);
    expect(c.kind[at(c, 48, 35)]).toBe(KIND.mesh);
  });

  it('a nearer stroke wins over a farther one where they cross, whatever the draw order', () => {
    for (const order of [0, 1]) {
      const c = renderCell(
        scene((b) => {
          const far = (): void => b.stroke([X(30.5), Y(35.5), 0], [X(60.5), Y(35.5), 0], { ...attrs(8, OCCLUSION_GROUP.weapon, 'steel', { flags: STROKE_FLAG.depth_test }), widthPx: 1 });
          const near = (): void => b.stroke([X(45.5), Y(20.5), 0.2], [X(45.5), Y(50.5), 0.2], { ...attrs(9, OCCLUSION_GROUP.weapon_b, 'scarf_crimson', { flags: STROKE_FLAG.depth_test }), widthPx: 1 });
          if (order) {
            near();
            far();
          } else {
            far();
            near();
          }
        }),
        cam,
        0,
        noOutline,
        ramps,
        none,
      );
      expect(c.part[at(c, 45, 35)]).toBe(9);
    }
  });

  it('width 2 doubles the line across its minor axis; dotted strokes follow their on/off lengths', () => {
    const wide = renderCell(shaft(0.3 * m, { widthPx: 2 }), cam, 0, noOutline, ramps, none);
    expect(count(wide, KIND.stroke)).toBe(2 * 37);
    for (let x = 30; x <= 66; x++) expect(wide.kind[at(wide, x, 35)] === KIND.stroke && wide.kind[at(wide, x, 36)] === KIND.stroke).toBe(true);
    const dotted = renderCell(shaft(0.3 * m, { flags: STROKE_FLAG.depth_test | STROKE_FLAG.dotted, dash: [2, 1] }), cam, 0, noOutline, ramps, none);
    for (let x = 30; x <= 66; x++) expect(dotted.kind[at(dotted, x, 35)] === KIND.stroke).toBe((x - 30) % 3 < 2);
  });

  it('mesh or stroke per (clip, dir): the switch sits at 1.5 px mean projected width, decided over the whole clip', () => {
    // ribbon of width `w` texels in the XY plane, 20 texels long, with its centre-line stroke twin
    const ribbon = (w: number): FrameScene =>
      scene((b) => {
        const a = attrs(5, OCCLUSION_GROUP.cloth, 'scarf_crimson', { partClass: PART_CLASS.scarf, switchGroup: 3 });
        quad(b, X(48 - w / 2), Y(50), X(48 + w / 2), Y(30), 0, a);
        b.stroke([X(48), Y(50), 0], [X(48), Y(30), 0], { ...a, flags: STROKE_FLAG.depth_test, widthPx: 1 });
      });
    expect(decideStrokeModes([ribbon(1.45)], cam, 0).get(3)).toBe('stroke');
    expect(decideStrokeModes([ribbon(1.55)], cam, 0).get(3)).toBe('mesh');
    // one wide frame keeps the whole clip on the mesh: no flicker between frames
    expect(decideStrokeModes([ribbon(1.2), ribbon(3), ribbon(1.2)], cam, 0).get(3)).toBe('mesh');
    expect(decideStrokeModes([ribbon(1.2), ribbon(1.4), ribbon(1.2)], cam, 0).get(3)).toBe('stroke');
    // from the side (direction e) the same 3 px ribbon is edge-on: stroke
    expect(decideStrokeModes([ribbon(3)], cam, 2).get(3)).toBe('stroke');
    // exactly one representation is drawn, never both and never neither
    for (const dir of [0, 1, 2, 3, 4, 5, 6, 7]) {
      const sc = ribbon(3);
      const modes = decideStrokeModes([sc], cam, dir);
      const c = renderCell(sc, cam, dir, noOutline, ramps, modes);
      const mesh = count(c, KIND.mesh), stroke = count(c, KIND.stroke);
      expect(mesh > 0 !== stroke > 0, `dir ${dir}: mesh ${mesh}, stroke ${stroke}`).toBe(true);
      expect(modes.get(3)).toBe(mesh > 0 ? 'mesh' : 'stroke');
    }
  });

  describe('L-corner cleaning across segment joints (RenderOptions.strokeCornerClean)', () => {
    // a 1 px polyline with a right-angle joint over a mesh, as a cloth centre-line makes
    const bent = scene((b) => {
      quad(b, X(40), Y(50), X(56), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
      const a = { ...attrs(5, OCCLUSION_GROUP.cloth, 'scarf_crimson', { partClass: PART_CLASS.scarf, flags: STROKE_FLAG.depth_test }), widthPx: 1 };
      b.stroke([X(30.5), Y(35.5), 0.1], [X(48.5), Y(35.5), 0.1], a);
      b.stroke([X(48.5), Y(35.5), 0.1], [X(48.5), Y(55.5), 0.1], a);
      b.stroke([X(48.5), Y(55.5), 0.1], [X(60.5), Y(55.5), 0.1], a);
    });
    const corners = (c: CellResult): number[] => {
      const out: number[] = [];
      const on = (x: number, y: number): boolean => x >= 0 && x < W && y >= 0 && y < W && c.kind[at(c, x, y)] === KIND.stroke && c.part[at(c, x, y)] === 5;
      for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) if (on(x, y) && Number(on(x - 1, y)) + Number(on(x + 1, y)) === 1 && Number(on(x, y - 1)) + Number(on(x, y + 1)) === 1) out.push(at(c, x, y));
      return out;
    };

    it('default (Stage 1): the joints are L-corners', () => {
      const c = renderCell(bent, cam, 0, noOutline, ramps, none);
      expect(corners(c)).toEqual([at(c, 48, 35), at(c, 48, 55)]);
    });

    it('with the option the corner texels go back to what was under them and the line stays 8-connected', () => {
      const plain = renderCell(bent, cam, 0, noOutline, ramps, none);
      const c = renderCellWith(bent, cam, 0, noOutline, ramps, none, { strokeCornerClean: true });
      expect(corners(c)).toEqual([]);
      // corner over the mesh: mesh again, with the mesh colour and depth; corner over nothing: empty again
      const over = at(c, 48, 35), off = at(c, 48, 55);
      expect([c.kind[over], c.part[over], c.depth[over]]).toEqual([KIND.mesh, 1, 0]);
      expect(c.index[over]).toBe(c.index[at(c, 47, 34)]);
      expect([c.kind[off], c.index[off], c.part[off]]).toEqual([KIND.none, TRANSPARENT, -1]);
      expect(c.rule![over] & RULE.stroke_corner_cleaned).toBeTruthy();
      expect(count(c, KIND.stroke)).toBe(count(plain, KIND.stroke) - 2);
      // the neighbours of each removed corner still touch diagonally
      expect(c.kind[at(c, 47, 35)] === KIND.stroke && c.kind[at(c, 48, 36)] === KIND.stroke).toBe(true);
      expect(c.kind[at(c, 48, 54)] === KIND.stroke && c.kind[at(c, 49, 55)] === KIND.stroke).toBe(true);
      // every other texel is untouched
      let diff = 0;
      for (let k = 0; k < W * W; k++) if (c.index[k] !== plain.index[k]) diff++;
      expect(diff).toBe(2);
    });

    it('leaves 2 px strokes and single straight segments alone', () => {
      const wide = scene((b) => {
        const a = { ...attrs(5, OCCLUSION_GROUP.cloth, 'scarf_crimson', { flags: STROKE_FLAG.depth_test }), widthPx: 2 };
        b.stroke([X(30.5), Y(35.5), 0], [X(48.5), Y(35.5), 0], a);
        b.stroke([X(48.5), Y(35.5), 0], [X(48.5), Y(55.5), 0], a);
        b.stroke([X(20.5), Y(60.5), 0], [X(70.5), Y(71.5), 0], { ...a, partId: 6, widthPx: 1 });
      });
      const a = renderCell(wide, cam, 0, noOutline, ramps, none);
      const b2 = renderCellWith(wide, cam, 0, noOutline, ramps, none, { strokeCornerClean: true });
      expect(Buffer.from(a.index).equals(Buffer.from(b2.index))).toBe(true);
    });

    it('the capsule walk streamer has no L-corner at any joint, so the option changes nothing on it', () => {
      const w = capsuleWalk(4);
      let strokeTexels = 0;
      for (let dir = 0; dir < 8; dir++) {
        const modes = decideStrokeModes(w.scenes, w.camera, dir);
        for (const sc of w.scenes) {
          const a = renderCell(sc, w.camera, dir, look, ramps, modes);
          const b2 = renderCellWith(sc, w.camera, dir, look, ramps, modes, { strokeCornerClean: true });
          strokeTexels += count(a, KIND.stroke);
          expect(corners2(a, w.camera.cell_w)).toBe(0);
          expect(Buffer.from(a.index).equals(Buffer.from(b2.index))).toBe(true);
          expect(Buffer.from(a.normal).equals(Buffer.from(b2.normal))).toBe(true);
        }
      }
      expect(strokeTexels).toBeGreaterThan(0); // the streamer is drawn as a stroke in the side views
    });
  });
});

describe('silhouette outline', () => {
  const body = scene((b) => {
    quad(b, X(40), Y(50), X(56), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
    b.stroke([X(56.5), Y(30.5), 0], [X(70.5), Y(30.5), 0], { ...attrs(9, OCCLUSION_GROUP.weapon, 'steel', { flags: STROKE_FLAG.depth_test }), widthPx: 1 });
    b.stroke([X(20.5), Y(60.5), 0], [X(30.5), Y(60.5), 0], { ...attrs(10, OCCLUSION_GROUP.weapon, 'moon_silver', { flags: STROKE_FLAG.depth_test | STROKE_FLAG.emissive }), widthPx: 1 });
  });
  const solid = (c: CellResult, k: number): boolean => c.kind[k] === KIND.mesh || c.kind[k] === KIND.ink || c.kind[k] === KIND.stroke;

  it('outside: exactly the empty 4-neighbours of solid texels, in the outline colour, 1 px, around strokes too', () => {
    const c = renderCell(body, cam, 0, look, ramps, none);
    const bare = renderCell(body, cam, 0, noOutline, ramps, none);
    let n = 0;
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        const k = at(c, x, y);
        const want = bare.kind[k] === KIND.none && ((x > 0 && solid(bare, k - 1)) || (x < W - 1 && solid(bare, k + 1)) || (y > 0 && solid(bare, k - W)) || (y < W - 1 && solid(bare, k + W)));
        if ((c.kind[k] === KIND.outline) !== want) throw new Error(`outline wrong at ${x},${y}`);
        if (want) {
          n++;
          expect(c.index[k]).toBe(ramps.outline);
          expect(c.rule![k] & RULE.outline).toBeTruthy();
        } else expect(c.index[k]).toBe(bare.index[k]);
      }
    }
    // 16 x 30 quad: 2 * (16 + 30) = 92; the steel shaft adds 14 above + 14 below + 1 at its tip
    expect(n).toBe(92 - 1 + 29);
    // the glowing stroke is living light: it gets no dark outline
    for (let x = 19; x <= 31; x++) for (const y of [59, 61]) expect(c.kind[at(c, x, y)]).toBe(KIND.none);
  });

  it('inside: the silhouette does not grow; the rim texels of the mesh become the outline', () => {
    const c = renderCell(body, cam, 0, { ...look, outline_mode: 'inside' }, ramps, none);
    const bare = renderCell(body, cam, 0, noOutline, ramps, none);
    for (let k = 0; k < W * W; k++) expect(c.index[k] === TRANSPARENT).toBe(bare.index[k] === TRANSPARENT);
    // rim of the 16 x 30 quad, minus the one texel that touches the shaft
    expect(count(c, KIND.outline)).toBe(2 * (16 + 30) - 4 - 1);
    expect(c.kind[at(c, 40, 35)]).toBe(KIND.outline);
    expect(c.kind[at(c, 41, 35)]).toBe(KIND.mesh);
    expect(c.kind[at(c, 55, 30)]).toBe(KIND.mesh); // next to the shaft: not a silhouette edge
  });

  it('none: no outline texel at all', () => {
    expect(count(renderCell(body, cam, 0, noOutline, ramps, none), KIND.outline)).toBe(0);
  });
});

describe('guided normal-Z occlusion contours', () => {
  it('the measure: D = |n* . (P_B - P_A)| with n* the less grazing normal', () => {
    // n* is the one with the larger |n_z|, whichever side it is on
    expect(guidedOcclusionD([1, 0, 0], [0, 0, 1], [0, 0, 5], [1, 0, 2])).toBe(3);
    expect(guidedOcclusionD([0, 0, 1], [1, 0, 0], [0, 0, 5], [1, 0, 2])).toBe(3);
    expect(guidedOcclusionD([0.6, 0, 0.8], [0, 0.8, -0.6], [0, 0, 0], [1, 0, 0])).toBeCloseTo(0.6, 12);
  });

  it('architecture case 1: a flat quad tilted 75 degrees gives 0.000 between neighbouring texels (no false fill)', () => {
    const a = 75 * DEG2RAD;
    const n = [sin(a), 0, cos(a)];
    // two points one texel apart on screen, both on the plane n . P = 0: the depth step is tan(75 deg) = 3.73 texels
    const dz = -sin(a) / cos(a);
    expect(Math.abs(dz)).toBeGreaterThan(look.crease_tau_px); // a plain depth-difference test would ink this
    expect(guidedOcclusionD(n, n, [0, 0, 0], [1, 0, dz])).toBeLessThan(1e-12);
    expect(guidedOcclusionD(n, n, [0, 0, 0], [0, -1, 0])).toBe(0);
  });

  it('architecture case 2: a rounded arm 12 cm over a flat chest gives 4.62 texels, and the grazing normal alone would miss it', () => {
    const gap = 0.12 / m; // 4.615 texels
    const chest = [0, 0, 1];
    // arm silhouette texel A next to chest texel B: one texel apart on screen, B 12 cm farther
    const pA = [0, 0, gap], pB = [1, 0, 0];
    for (const tilt of [2, 8, 12.2, 20, 35]) {
      const arm = [cos(tilt * DEG2RAD), 0, sin(tilt * DEG2RAD)]; // arm normal near its silhouette: grazing
      const d = guidedOcclusionD(arm, chest, pA, pB);
      expect(d).toBeCloseTo(4.62, 2);
      expect(d).toBeGreaterThan(look.crease_tau_px);
    }
    // the bug the guide fixes: measured along the arm's own grazing normal the two terms cancel
    const arm = [cos(12.2 * DEG2RAD), 0, sin(12.2 * DEG2RAD)];
    const alongArm = Math.abs(arm[0] * (pB[0] - pA[0]) + arm[2] * (pB[2] - pA[2]));
    expect(alongArm).toBeLessThan(0.06);
  });

  const tilted = (deg: number, groupRight: number): FrameScene =>
    scene((b) => {
      // a 30 texel wide quad rotated about the vertical axis through its middle, split there into two groups
      const a = deg * DEG2RAD;
      const n: [number, number, number] = [sin(a), 0, cos(a)];
      const P = (u: number, y: number): [number, number, number] => [X(48) + u * m * cos(a), y, -u * m * sin(a)];
      const half = (u0: number, u1: number, part: number, group: number): void => {
        const v = [b.vertex(P(u0, Y(50)), n), b.vertex(P(u1, Y(50)), n), b.vertex(P(u1, Y(20)), n), b.vertex(P(u0, Y(20)), n)];
        b.quad(v[0], v[1], v[2], v[3], attrs(part, group, 'skin'));
      };
      half(-15, 0, 1, OCCLUSION_GROUP.trunk);
      half(0, 15, 2, groupRight);
    });

  it('rendered case 1: a planar seam between two occlusion groups on a 75 degree quad draws no ink at all', () => {
    for (const deg of [0, 30, 60, 75, -75]) {
      const c = renderCell(tilted(deg, OCCLUSION_GROUP.arm_l), cam, 0, look, ramps, none);
      expect(count(c, KIND.mesh), `tilt ${deg}`).toBeGreaterThan(100);
      expect(count(c, KIND.ink), `tilt ${deg}`).toBe(0);
      expect(c.inkPairs).toEqual({});
      // the case is live: across the seam the depth really steps by more than the threshold at 75 degrees
      if (Math.abs(deg) === 75) {
        let seam = -1;
        for (let x = 1; x < W; x++) if (c.part[at(c, x - 1, 35)] === 1 && c.part[at(c, x, 35)] === 2) seam = x;
        expect(seam).toBeGreaterThan(0);
        expect(Math.abs(c.depth[at(c, seam, 35)] - c.depth[at(c, seam - 1, 35)])).toBeGreaterThan(look.crease_tau_px);
      }
    }
  });

  it('the test above can fail: break the plane by 12 cm at the seam and the far side is inked', () => {
    const c = renderCell(
      scene((b) => {
        quad(b, X(33), Y(50), X(48), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'));
        quad(b, X(48), Y(50), X(63), Y(20), 0.12, attrs(2, OCCLUSION_GROUP.arm_l, 'skin'));
      }),
      cam,
      0,
      look,
      ramps,
      none,
    );
    expect(c.inkPairs).toEqual({ '1-2': 30 });
    for (let y = 20; y < 50; y++) {
      expect(c.kind[at(c, 47, y)]).toBe(KIND.ink); // the farther texel (part 1)
      expect(c.kind[at(c, 48, y)]).toBe(KIND.mesh);
      expect(c.index[at(c, 47, y)]).toBe(ramps.ink);
      expect(c.rule![at(c, 47, y)] & RULE.ink_occlusion).toBeTruthy();
    }
  });

  it('rendered case 2: a round arm 12 cm over a flat chest keeps 100% of its contact outline, inked on the chest', () => {
    const c = renderCell(
      scene((b) => {
        quad(b, X(30), Y(60), X(66), Y(15), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
        // axis 12 cm in front of the chest: the arm's silhouette points sit exactly 12 cm over it
        cylinder(b, [X(48), Y(52), 0.12], [X(48), Y(22), 0.12], 0.055, 16, attrs(2, OCCLUSION_GROUP.arm_l, 'skin', { partClass: PART_CLASS.limb, layerPriority: 2 }));
      }),
      cam,
      0,
      look,
      ramps,
      none,
    );
    let contact = 0;
    for (let y = 1; y < W - 1; y++) {
      for (let x = 1; x < W - 1; x++) {
        const k = at(c, x, y);
        if (c.part[k] !== 2 || c.kind[k] !== KIND.mesh) continue;
        for (const q of [k - 1, k + 1, k - W, k + W]) {
          if (c.part[q] === 2 && c.kind[q] === KIND.mesh) continue;
          // every texel that touches the arm from outside is chest ink
          contact++;
          if (c.kind[q] !== KIND.ink || c.part[q] !== 1) throw new Error(`contact outline broken at ${q % W},${Math.floor(q / W)}`);
        }
      }
    }
    expect(contact).toBeGreaterThan(60);
    expect(Object.keys(c.inkPairs)).toEqual(['1-2']);
    // ink is one texel wide: no chest ink texel is farther than one step from the arm
    for (let k = 0; k < W * W; k++) {
      if (c.kind[k] !== KIND.ink) continue;
      const near = [k - 1, k + 1, k - W, k + W].some((q) => c.part[q] === 2 && c.kind[q] === KIND.mesh);
      expect(near).toBe(true);
    }
  });

  it('the threshold: a 1.4 texel step draws nothing, a 1.6 texel step inks the far texel; tau comes from the look', () => {
    const step = (s: number, l: LookSpec = look): CellResult =>
      renderCell(
        scene((b) => {
          quad(b, X(33), Y(50), X(63), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
          quad(b, X(40), Y(42), X(56), Y(28), s * m, attrs(2, OCCLUSION_GROUP.arm_r, 'skin'));
        }),
        cam,
        0,
        l,
        ramps,
        none,
      );
    expect(count(step(1.4), KIND.ink)).toBe(0);
    const inked = step(1.6);
    expect(inked.inkPairs).toEqual({ '1-3': 2 * (16 + 14) });
    for (let k = 0; k < W * W; k++) if (inked.kind[k] === KIND.ink) expect(inked.part[k]).toBe(1);
    expect(count(step(1.6, { ...look, crease_tau_px: 2 }), KIND.ink)).toBe(0);
    expect(count(step(1.4, { ...look, crease_tau_px: 1 }), KIND.ink)).toBe(60);
  });

  it('never inks inside one occlusion group, however deep the step (gate 4: no trunk interior seams)', () => {
    const c = renderCell(
      scene((b) => {
        quad(b, X(33), Y(50), X(63), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
        quad(b, X(40), Y(42), X(56), Y(28), 0.5, attrs(2, OCCLUSION_GROUP.trunk, 'skin'));
      }),
      cam,
      0,
      look,
      ramps,
      none,
    );
    expect(count(c, KIND.ink)).toBe(0);
    const w = capsuleWalk(4);
    for (let dir = 0; dir < 8; dir++) {
      const modes = decideStrokeModes(w.scenes, w.camera, dir);
      for (const sc of w.scenes) for (const key of Object.keys(renderCell(sc, w.camera, dir, look, ramps, modes).inkPairs)) expect(key.split('-')[0]).not.toBe(key.split('-')[1]);
    }
  });

  it('a lone ink mark is dropped and flagged, a continuing one is kept', () => {
    // a 1 x 1 texel flap 12 cm in front of the chest on a different group, touching the chest's right edge:
    // only the chest texel to its left can be inked from the side, and it has no ink neighbour
    const c = renderCell(
      scene((b) => {
        quad(b, X(33), Y(50), X(48), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
        quad(b, X(48), Y(36), X(60), Y(35), 0.12, attrs(2, OCCLUSION_GROUP.arm_l, 'skin'));
      }),
      cam,
      0,
      noOutline,
      ramps,
      none,
    );
    const k = at(c, 47, 35);
    expect(c.rule![k] & RULE.ink_dropped_lone).toBeTruthy();
    expect(c.kind[k]).toBe(KIND.mesh);
    expect(count(c, KIND.ink)).toBe(0);
  });
});

void FrameSceneBuilder;
