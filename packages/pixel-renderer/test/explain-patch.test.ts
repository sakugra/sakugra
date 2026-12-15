/**
 * M5: explainTexel (why a texel looks the way it does) and PixelPatch (hand edits keyed to
 * the SHA-256 of the geometry they were painted on).
 */
import { describe, expect, it } from 'vitest';
import { DEG2RAD, EMISSION_KIND, OCCLUSION_GROUP, PALETTES, PART_CLASS, PixelPatch, RAMP_SPECS, STROKE_FLAG, assertValid, cos, hashFrameScene, sha256Hex, sin, standardCamera, type FrameScene, type LookSpec } from '@sakugra/contracts';
import {
  SAKUGRA_PIXEL,
  KIND,
  PORTRAIT_CHIAROSCURO,
  RULE,
  TRANSPARENT,
  applyPixelPatch,
  checkPixelPatch,
  confettiIslands,
  decideStrokeModes,
  explainTexel,
  exportSheet,
  orphanTexels,
  patchTarget,
  renderCell,
  renderCellPatched,
  renderCellWith,
  renderSheet,
  type CellResult,
} from '../src/index.ts';
import { attrs, capsuleWalk, hashCell, mat, quad, scene, statue, walkJob } from './scenes.ts';

const cam = standardCamera(96);
const m = cam.metres_per_texel;
const look = SAKUGRA_PIXEL;
const G = RAMP_SPECS.hero;
const P = PALETTES.hero;
const none = new Map<number, 'mesh' | 'stroke'>();
const W = 96;
const X = (tx: number): number => (tx - 48) * m;
const Y = (ty: number): number => (80 - ty) * m;
const at = (x: number, y: number): number => y * W + x;
const bare: LookSpec = { ...look, outline_mode: 'none' };

describe('explainTexel', () => {
  const split = (cols: number, a: Parameters<typeof attrs>[3], b2: Parameters<typeof attrs>[3]): FrameScene =>
    scene((b) => {
      quad(b, X(45), Y(40), X(50 + cols / 8), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin', a));
      quad(b, X(50 + cols / 8), Y(40), X(55), Y(30), 0, attrs(2, OCCLUSION_GROUP.trunk, 'leather', b2));
    });

  it('names the owner and shows the arithmetic: samples x class weight, runner-up, coverage', () => {
    const e = explainTexel(split(3, { partClass: PART_CLASS.hand }, {}), cam, 0, bare, G, none, 50, 35);
    expect(e.kind).toBe('mesh');
    expect(e.part).toBe(1);
    expect(e.coverage).toEqual({ samples: 64, needed: 32, opaque: true });
    expect(e.candidates.map((c) => [c.part, c.samples, c.class_weight, c.score])).toEqual([[1, 24, 2, 48], [2, 40, 1, 40]]);
    expect(e.material_name).toBe('skin');
    expect(e.why[0]).toBe('coverage 64/64 >= 32: opaque. Owner is part 1: 24 samples x class weight 2 = 48, ahead of part 2 (40 x 1 = 40)');
    expect(e.shading).toEqual({ tone: expect.closeTo(0.3 + 0.7 * 0.4082482904638631, 9), step: e.shading!.step, steps: 4 });
    expect(e.index).toBe(G.ramps[mat('skin')].indices[e.shading!.step]);
    expect(e.normal).toEqual({ raw: [0, 0, 1], encoded: [128, 128, 255], neutral: true });
  });

  it('explains ties: layer priority first, then the lower part id', () => {
    expect(explainTexel(split(4, { layerPriority: 2 }, { layerPriority: 5 }), cam, 0, bare, G, none, 50, 35).why[0]).toContain('Owner is part 2: 32 samples x class weight 1 = 32, tied with part 1 on score and ahead on layer priority (5 over 2)');
    expect(explainTexel(split(4, {}, {}), cam, 0, bare, G, none, 50, 35).why[0]).toContain('tied with part 2 on score and layer priority; the lower part id wins');
  });

  it('a texel under the coverage threshold says so', () => {
    const e = explainTexel(scene((b) => quad(b, X(40), Y(40), X(50.4375), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'))), cam, 0, bare, G, none, 50, 35);
    expect([e.kind, e.index, e.part]).toEqual(['none', null, -1]);
    expect(e.coverage).toEqual({ samples: 24, needed: 32, opaque: false });
    expect(e.why[0]).toBe('coverage 24/64 is below the 32 the look needs (threshold 0.5): the mesh leaves it transparent');
    const empty = explainTexel(scene(() => {}), cam, 0, bare, G, none, 3, 3);
    expect(empty.why).toEqual(['no mesh sample falls in this texel', 'nothing else drew here: transparent']);
  });

  const step12 = scene((b) => {
    quad(b, X(33), Y(50), X(48), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'));
    quad(b, X(48), Y(50), X(63), Y(20), 0.12, attrs(2, OCCLUSION_GROUP.arm_l, 'skin'));
  });

  it('ink: the measure, the guiding normal, the threshold, and which texel of the pair takes it', () => {
    const far = explainTexel(step12, cam, 0, look, G, none, 47, 35);
    expect(far.kind).toBe('ink');
    expect(far.index).toBe(G.ink);
    expect(far.rules).toContain('ink_occlusion');
    expect(far.ink).toHaveLength(1);
    expect(far.ink[0]).toMatchObject({ side: 'right', neighbour: [48, 35], groups: [1, 2], marks: 'this', tau: 1.5, n_star: [0, 0, 1] });
    expect(far.ink[0].d_guided).toBeCloseTo(0.12 / m, 9); // 4.615 texels
    expect(far.ink[0].depth_step).toBeCloseTo(0.12 / m, 9);
    expect(far.why.some((s) => s.startsWith('occlusion ink: against the right neighbour (group 2 over group 1) D = |n* . dP| = 4.615 > tau 1.5') && s.endsWith('so it takes the ink'))).toBe(true);
    expect(far.normal.neutral).toBe(true);
    expect(far.history.map((h) => [h.pass, h.kind])).toEqual([['resolve', 'mesh'], ['ink', 'ink']]);
    // the near texel of the same pair
    const near = explainTexel(step12, cam, 0, look, G, none, 48, 35);
    expect(near.kind).toBe('mesh');
    expect(near.ink[0]).toMatchObject({ side: 'left', marks: 'neighbour' });
    expect(near.why.some((s) => s.includes('that neighbour is the farther texel and takes it'))).toBe(true);
  });

  it('ink: a 75 degree planar seam reports D = 0 against a depth step of 3.7 texels, and no ink', () => {
    const a = 75 * DEG2RAD;
    const n: [number, number, number] = [sin(a), 0, cos(a)];
    const sc = scene((b) => {
      const Pt = (u: number, y: number): [number, number, number] => [X(48) + u * m * cos(a), y, -u * m * sin(a)];
      for (const [u0, u1, part, group] of [[-15, 0, 1, OCCLUSION_GROUP.trunk], [0, 15, 2, OCCLUSION_GROUP.arm_l]] as const) {
        const v = [b.vertex(Pt(u0, Y(50)), n), b.vertex(Pt(u1, Y(50)), n), b.vertex(Pt(u1, Y(20)), n), b.vertex(Pt(u0, Y(20)), n)];
        b.quad(v[0], v[1], v[2], v[3], attrs(part, group, 'skin'));
      }
    });
    const c = renderCell(sc, cam, 0, look, G, none);
    let seam = -1;
    for (let x = 1; x < W; x++) if (c.part[at(x - 1, 35)] === 1 && c.part[at(x, 35)] === 2) seam = x;
    const e = explainTexel(sc, cam, 0, look, G, none, seam, 35);
    expect(e.kind).toBe('mesh');
    expect(e.ink).toHaveLength(1);
    expect(e.ink[0].d_guided).toBeLessThan(0.001); // not exactly 0: vertices are snapped to 1/256 texel
    expect(Math.abs(e.ink[0].depth_step)).toBeGreaterThan(3.5);
    expect(e.ink[0].marks).toBe('nothing');
    expect(e.why.some((s) => s.startsWith('no ink here: the largest D against a neighbour of another group is 0 <= tau 1.5'))).toBe(true);
  });

  it('a dropped lone ink mark is reported as dropped', () => {
    const sc = scene((b) => {
      quad(b, X(33), Y(50), X(48), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
      quad(b, X(48), Y(36), X(60), Y(35), 0.12, attrs(2, OCCLUSION_GROUP.arm_l, 'skin'));
    });
    const e = explainTexel(sc, cam, 0, bare, G, none, 47, 35);
    expect(e.kind).toBe('mesh');
    expect(e.rules).toContain('ink_dropped_lone');
    expect(e.why.some((s) => s.includes('no neighbouring texel was marked, so the lone mark was dropped'))).toBe(true);
  });

  it('strokes, outlines, emission and style ink each leave their sentence', () => {
    const sc = scene((b) => {
      quad(b, X(40), Y(50), X(56), Y(20), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
      b.stroke([X(30.5), Y(35.5), 0.01], [X(66.5), Y(35.5), 0.01], { ...attrs(9, OCCLUSION_GROUP.weapon, 'steel', { partClass: PART_CLASS.weapon, flags: STROKE_FLAG.depth_test }), widthPx: 1 });
      b.emission(EMISSION_KIND.core_segment, [X(60.5), Y(60.5), 0], [X(70.5), Y(60.5), 0], 1, 3, 1, mat('moon_silver'));
    });
    const onMesh = explainTexel(sc, cam, 0, look, G, none, 48, 35);
    expect(onMesh.kind).toBe('stroke');
    expect(onMesh.candidates[0].part).toBe(1); // the mesh under the stroke is still explained
    expect(onMesh.history.map((h) => [h.pass, h.kind, h.part])).toEqual([['resolve', 'mesh', 1], ['shade', 'mesh', 1], ['stroke', 'stroke', 9]]);
    expect(onMesh.why.some((s) => s.startsWith('stroke: part 9 draws over it'))).toBe(true);
    expect(onMesh.material_name).toBe('tunic_charcoal');
    const outline = explainTexel(sc, cam, 0, look, G, none, 39, 30);
    expect([outline.kind, outline.index, outline.part]).toEqual(['outline', G.outline, -1]);
    expect(outline.rules).toEqual(['outline']);
    expect(outline.why).toContain('outline (outside): an empty texel with a solid 4-neighbour takes the outline colour');
    expect(outline.why).toContain('normal map: neutral (128, 128, 255), because the texel is outline');
    const inside = explainTexel(sc, cam, 0, { ...look, outline_mode: 'inside' }, G, none, 40, 30);
    expect(inside.why).toContain('outline (inside): a mesh texel with an empty 4-neighbour takes the outline colour');
    const core = explainTexel(sc, cam, 0, look, G, none, 65, 60);
    expect(core.index).toBe(null);
    expect(core.why.some((s) => /^emission: palette index \d+ \(moon_silver, core\)$/.test(s))).toBe(true);
    expect(explainTexel(sc, cam, 0, look, G, none, 65, 59).why.some((s) => s.endsWith('(moon_silver, Bayer halo)'))).toBe(true);
    // style ink
    const crease = scene((b) => {
      quad(b, X(30), Y(60), X(45), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'), [-0.7071067811865476, 0, 0.7071067811865476]);
      quad(b, X(45), Y(60), X(60), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'), [0.7071067811865476, 0, 0.7071067811865476]);
    });
    const si = explainTexel(crease, cam, 0, PORTRAIT_CHIAROSCURO, G, none, 45, 40);
    expect(si.rules).toContain('style_ink');
    expect(si.why.some((s) => s.startsWith('style ink (portrait_chiaroscuro)'))).toBe(true);
  });

  it('agrees with the cell everywhere: final state, owner, and the ink rule (statue, three directions)', () => {
    const sc = statue(G, 0.4);
    let inked = 0, flagged = 0;
    for (const dir of [0, 1, 6]) {
      const modes = decideStrokeModes([sc], cam, dir);
      const c = renderCell(sc, cam, dir, look, G, modes);
      for (let y = 24; y < 60; y += 1) {
        for (let x = 34; x < 62; x += 2) {
          const k = at(x, y);
          const e = explainTexel(sc, cam, dir, look, G, modes, x, y);
          expect([KIND[e.kind], e.index ?? TRANSPARENT, e.emission ?? TRANSPARENT]).toEqual([c.kind[k], c.index[k], c.emission[k]]);
          expect(e.coverage.samples).toBe(c.coverage[k]);
          expect([...e.normal.encoded]).toEqual([...c.normal.subarray(k * 3, k * 3 + 3)]);
          if (e.coverage.opaque) {
            expect(e.candidates[0].part).toBe(e.part);
            expect(e.shading!.step).toBe(c.shade[k]);
            expect(e.depth).toBe(c.kind[k] === KIND.mesh || c.kind[k] === KIND.ink ? c.depth[k] : e.depth);
          }
          // the rule fired exactly where the recomputed measure says this texel takes ink
          const marked = e.ink.some((p) => p.marks === 'this');
          const ruled = (c.rule![k] & (RULE.ink_occlusion | RULE.ink_dropped_lone)) !== 0;
          if (marked !== ruled) throw new Error(`ink explanation disagrees with the kernel at ${x},${y} dir ${dir}`);
          if (marked) inked++;
          if (c.rule![k]) flagged++;
          expect(e.rules.length).toBe([1, 2, 4, 8, 16, 32, 64, 128].filter((b) => c.rule![k] & b).length);
          expect(e.why.length).toBeGreaterThan(0);
        }
      }
    }
    expect(inked).toBeGreaterThan(10);
    expect(flagged).toBeGreaterThan(30);
  });

  it('rejects texels outside the cell', () => {
    expect(() => explainTexel(step12, cam, 0, look, G, none, 96, 0)).toThrow(/outside the 96x96 cell/);
    expect(() => explainTexel(step12, cam, 0, look, G, none, 1.5, 0)).toThrow();
  });

  it('explaining does not disturb rendering: the cell before and after is byte-identical', () => {
    const before = hashCell(renderCell(step12, cam, 0, look, G, none));
    explainTexel(step12, cam, 0, look, G, none, 47, 35);
    expect(hashCell(renderCell(step12, cam, 0, look, G, none))).toBe(before);
  });
});

describe('PixelPatch', () => {
  const sc = statue(G, 0.4);
  const modes = decideStrokeModes([sc], cam, 0);
  const plain = renderCell(sc, cam, 0, look, G, modes);
  const target = patchTarget(sc, cam, 'idle', 0, 3, P);
  const skin = G.ramps[mat('skin')].indices;
  // two texels on the trunk, one erase on the trunk
  const body: [number, number][] = [];
  for (let y = 40; y < 60 && body.length < 3; y++) for (let x = 40; x < 56 && body.length < 3; x++) if (plain.kind[at(x, y)] === KIND.mesh && plain.kind[at(x + 1, y)] === KIND.mesh && plain.kind[at(x + 2, y)] === KIND.mesh && body.length === 0) body.push([x, y], [x + 1, y], [x + 2, y]);
  const patch: PixelPatch = {
    geometry_hash: hashFrameScene(sc),
    clip_id: 'idle',
    dir: 's',
    frame: 3,
    edits: [{ x: body[0][0], y: body[0][1], index: skin[3] }, { x: body[1][0], y: body[1][1], index: skin[3] }, { x: body[2][0], y: body[2][1], index: -1 }],
  };

  it('the fixture is a valid PixelPatch and the target carries the scene hash', () => {
    assertValid(PixelPatch, patch, 'patch');
    expect(target).toEqual({ clip_id: 'idle', dir: 's', frame: 3, geometry_hash: hashFrameScene(sc), cell_w: 96, cell_h: 96, palette_size: P.colors.length });
    expect(body).toHaveLength(3);
  });

  it('applies when clip, direction, frame and geometry hash all match: painted texels are KIND.patch with a neutral normal', () => {
    const { cell, reports } = renderCellPatched(sc, cam, 0, look, G, modes, [patch], target);
    expect(reports).toEqual([{ status: 'applied', applied: 3, reason: `geometry ${patch.geometry_hash.slice(0, 12)} matches` }]);
    for (const [i, [x, y]] of body.entries()) {
      const k = at(x, y);
      if (i < 2) {
        expect([cell.index[k], cell.kind[k]]).toEqual([skin[3], KIND.patch]);
        expect([...cell.normal.subarray(k * 3, k * 3 + 3)]).toEqual([128, 128, 255]);
      } else expect([cell.index[k], cell.kind[k], cell.part[k]]).toEqual([TRANSPARENT, KIND.none, -1]);
    }
    // nothing else on the diffuse layer moved
    let diff = 0;
    for (let k = 0; k < W * W; k++) if (cell.index[k] !== plain.index[k]) diff++;
    expect(diff).toBe(3);
    expect(Buffer.from(cell.emission).equals(Buffer.from(plain.emission))).toBe(true);
    // the kernel cleaned up after the patch: still no confetti
    expect(confettiIslands(cell)).toBe(0);
  });

  it('a stale patch (geometry changed) is reported and not applied: the cell is byte-identical to the unpatched one', () => {
    const moved = statue(G, 0.41);
    const t2 = patchTarget(moved, cam, 'idle', 0, 3, P);
    expect(t2.geometry_hash).not.toBe(target.geometry_hash);
    const { cell, reports } = renderCellPatched(moved, cam, 0, look, G, modes, [patch], t2);
    expect(reports[0].status).toBe('stale');
    expect(reports[0].applied).toBe(0);
    expect(reports[0].reason).toBe(`stale: painted on geometry ${patch.geometry_hash.slice(0, 12)}, the cell is now ${t2.geometry_hash.slice(0, 12)}; not applied`);
    expect(hashCell(cell)).toBe(hashCell(renderCell(moved, cam, 0, look, G, modes)));
    expect(cell.kind.includes(KIND.patch)).toBe(false);
    // one flipped hash character is enough
    const h = patch.geometry_hash;
    expect(checkPixelPatch({ ...patch, geometry_hash: (h[0] === '0' ? '1' : '0') + h.slice(1) }, target).status).toBe('stale');
  });

  it('a patch for another clip, direction or frame is not this cell\'s', () => {
    for (const other of [{ clip_id: 'walk' }, { dir: 'se' as const }, { frame: 2 }]) {
      const r = checkPixelPatch({ ...patch, ...other }, target);
      expect(r.status).toBe('other_cell');
      expect(r.applied).toBe(0);
    }
    // being for another cell is decided before staleness
    expect(checkPixelPatch({ ...patch, frame: 2, geometry_hash: sha256Hex(new Uint8Array(1)) }, target).status).toBe('other_cell');
  });

  it('a patch is all or nothing: one edit in the border, off the cell or off the palette rejects every edit', () => {
    for (const bad of [{ x: 0, y: 10, index: 3 }, { x: 95, y: 10, index: 3 }, { x: 10, y: 0, index: 3 }, { x: 10, y: 95, index: -1 }, { x: 200, y: 10, index: 3 }, { x: 10, y: 10, index: P.colors.length }]) {
      const p2 = { ...patch, edits: [...patch.edits, bad] };
      const { cell, reports } = renderCellPatched(sc, cam, 0, look, G, modes, [p2], target);
      expect(reports[0].status, JSON.stringify(bad)).toBe('invalid');
      expect(reports[0].applied).toBe(0);
      expect(hashCell(cell)).toBe(hashCell(plain));
    }
    expect(checkPixelPatch({ ...patch, edits: [{ x: 10, y: 10, index: P.colors.length - 1 }] }, target).status).toBe('applied');
  });

  it('patches are painted after the orphan pass and outside the figure too: a lone painted texel stays, and the checks count it', () => {
    const lone: PixelPatch = { ...patch, edits: [{ x: 5, y: 5, index: skin[2] }, { x: body[0][0], y: body[0][1], index: skin[3] }] };
    const { cell } = renderCellPatched(sc, cam, 0, look, G, modes, [lone], target);
    expect([cell.index[at(5, 5)], cell.kind[at(5, 5)]]).toEqual([skin[2], KIND.patch]);
    expect(cell.index[at(body[0][0], body[0][1])]).toBe(skin[3]);
    expect(orphanTexels(plain)).toEqual([0, 0]);
    expect(orphanTexels(cell)[0]).toBe(2); // not exempt: gate 3 would name both
  });

  it('later patches win on the same texel; reports come back in patch order', () => {
    const second: PixelPatch = { ...patch, edits: [{ x: body[0][0], y: body[0][1], index: skin[0] }] };
    const stale: PixelPatch = { ...patch, geometry_hash: sha256Hex(new Uint8Array(2)) };
    const { cell, reports } = renderCellPatched(sc, cam, 0, look, G, modes, [patch, stale, second], target);
    expect(reports.map((r) => r.status)).toEqual(['applied', 'stale', 'applied']);
    expect(cell.index[at(body[0][0], body[0][1])]).toBe(skin[0]);
  });

  it('applyPixelPatch (editor preview) never touches its input and matches the kernel path on the diffuse layer', () => {
    const before = hashCell(plain);
    const res = applyPixelPatch(plain, patch, target);
    expect(hashCell(plain)).toBe(before);
    expect(res.cell).not.toBe(plain);
    expect(res.report.status).toBe('applied');
    const kernel = renderCellPatched(sc, cam, 0, look, G, modes, [patch], target).cell;
    expect(Buffer.from(res.cell.index).equals(Buffer.from(kernel.index))).toBe(true);
    expect(Buffer.from(res.cell.kind).equals(Buffer.from(kernel.kind))).toBe(true);
    expect(res.checks).toEqual({ orphans: 0, border: 0, confetti: res.checks!.confetti });
    // not applied: the very same object comes back with no checks
    const staleRes = applyPixelPatch(plain, { ...patch, geometry_hash: sha256Hex(new Uint8Array(3)) }, target);
    expect(staleRes.cell).toBe(plain);
    expect([staleRes.report.status, staleRes.checks]).toEqual(['stale', null]);
  });

  it('explainTexel names a painted texel', () => {
    const edits = patch.edits.map((e) => ({ ...e }));
    const e = explainTexel(sc, cam, 0, look, G, modes, body[0][0], body[0][1], { edits });
    expect(e.kind).toBe('patch');
    expect(e.why).toContain(`pixel patch: painted with palette index ${skin[3]}`);
    expect(explainTexel(sc, cam, 0, look, G, modes, body[2][0], body[2][1], { edits }).why).toContain('pixel patch: erased');
    void renderCellWith;
  });

  describe('on a sheet', () => {
    const w = capsuleWalk(4);
    const job = walkJob(w);
    const base = renderSheet(job);
    // a mesh texel pair in row 2 (east), column 1
    const cell = base.cells[2][1];
    let px = -1, py = -1;
    for (let y = 30; y < 60 && px < 0; y++) for (let x = 30; x < 60 && px < 0; x++) if (cell.kind[at(x, y)] === KIND.mesh && cell.kind[at(x + 1, y)] === KIND.mesh) [px, py] = [x, y];
    const good: PixelPatch = { geometry_hash: hashFrameScene(w.scenes[1]), clip_id: 'walk', dir: 'e', frame: 1, edits: [{ x: px, y: py, index: skin[3] }, { x: px + 1, y: py, index: skin[3] }] };
    const stale: PixelPatch = { ...good, geometry_hash: hashFrameScene(w.scenes[2]) };
    const elsewhere: PixelPatch = { ...good, clip_id: 'run' };

    it('a matching patch lands in its cell only, with a neutral normal; reports are per patch', () => {
      const sheet = renderSheet({ ...job, patches: [good, stale, elsewhere] });
      expect(sheet.patchReports!.map((r) => r.status)).toEqual(['applied', 'stale', 'other_cell']);
      expect(sheet.patchReports![2].reason).toBe('no cell of this sheet is run e frame 1');
      const rgb = [parseInt(P.colors[skin[3]].slice(0, 2), 16), parseInt(P.colors[skin[3]].slice(2, 4), 16), parseInt(P.colors[skin[3]].slice(4, 6), 16)];
      let diff = 0;
      for (let o = 0; o < sheet.diffuseRgba.length; o += 4) {
        if (sheet.diffuseRgba[o] === base.diffuseRgba[o] && sheet.diffuseRgba[o + 1] === base.diffuseRgba[o + 1] && sheet.diffuseRgba[o + 2] === base.diffuseRgba[o + 2] && sheet.diffuseRgba[o + 3] === base.diffuseRgba[o + 3]) continue;
        diff++;
        const tx = (o / 4) % sheet.width, ty = Math.floor(o / 4 / sheet.width);
        expect([Math.floor(ty / 96), Math.floor(tx / 96), ty % 96]).toEqual([2, 1, py]);
        expect([...sheet.diffuseRgba.subarray(o, o + 3)]).toEqual(rgb);
        expect([...sheet.normalRgba.subarray(o, o + 4)]).toEqual([128, 128, 255, 255]);
      }
      expect(diff).toBe(2);
      expect(sheet.flaggedTexels).toEqual(base.flaggedTexels); // painted texels are not exempted from gate 3
      expect(base.patchReports).toBeUndefined();
    });

    it('an export with only stale or foreign patches is byte-identical to an export with none', () => {
      const a = exportSheet(job);
      const b = exportSheet({ ...job, patches: [stale, elsewhere] });
      expect(Object.keys(b.files)).toEqual(Object.keys(a.files));
      for (const n of Object.keys(a.files)) expect(sha256Hex(b.files[n]), n).toBe(sha256Hex(a.files[n]));
      expect(b.sheet.patchReports!.map((r) => r.status)).toEqual(['stale', 'other_cell']);
      const c = exportSheet({ ...job, patches: [good] });
      expect(sha256Hex(c.files['walk.png'])).not.toBe(sha256Hex(a.files['walk.png']));
    });
  });
});

void (null as CellResult | null);
