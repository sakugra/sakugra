import { describe, expect, it } from 'vitest';
import { CAST_IDS, CAST_PRESETS, CRITIQUE_LIMITS, JAVELIN_THRUST_YAW_DEG, WEAPONS, clipWeaponScale, critiqueLoop, critiqueSheet, gameplayClip, measureCell, stateCell, type CritiqueSheet, type Finding } from '../src/index.ts';
import { bakeBundle } from './kit/bundle.ts';
import { critiqueBundle, sheetOf } from './kit/critique.ts';
import { gateFailures } from './kit/gates.ts';
import { bakeMatrix, recipeId, rigBundle } from './kit/recipes.ts';

/** A blank sheet of `rows` x `columns` cells and a painter for it. */
function blank(cell: [number, number], columns: number, rows: number, emission = false): { sheet: CritiqueSheet; put: (row: number, col: number, x: number, y: number, rgb?: [number, number, number]) => void; light: (row: number, col: number, x: number, y: number) => void } {
  const w = cell[0] * columns;
  const h = cell[1] * rows;
  const diffuse = { width: w, height: h, rgba: new Uint8Array(w * h * 4) };
  const em = emission ? { width: w, height: h, rgba: new Uint8Array(w * h * 4) } : null;
  const sheet: CritiqueSheet = { cell, columns, rows, diffuse, emission: em, lit: emission };
  const set = (im: { width: number; rgba: Uint8Array }, row: number, col: number, x: number, y: number, rgb: [number, number, number]): void => {
    const o = ((row * cell[1] + y) * im.width + col * cell[0] + x) * 4;
    im.rgba.set([rgb[0], rgb[1], rgb[2], 255], o);
  };
  return { sheet, put: (row, col, x, y, rgb = [90, 60, 40]) => set(diffuse, row, col, x, y, rgb), light: (row, col, x, y) => set(em!, row, col, x, y, [200, 220, 255]) };
}

/** A small figure: a 6x6 body in three colours on two 2-wide legs, different in every row and column. */
function figure(p: ReturnType<typeof blank>, row: number, col: number, o: { dx?: number; legs?: boolean; mark?: number } = {}): void {
  const x0 = 12 + (o.dx ?? 0);
  for (let y = 8; y < 14; y++) for (let x = 0; x < 6; x++) p.put(row, col, x0 + x, y, y < 10 ? [200, 160, 130] : x < 3 ? [60, 60, 70] : [90, 60, 40]);
  for (let y = 14; y < 20; y++) {
    if (o.legs === false) for (let x = 1; x < 5; x++) p.put(row, col, x0 + x, y);
    else for (const x of [0, 1, 4, 5]) p.put(row, col, x0 + x, y);
  }
  // A per-direction, per-frame mark so that no two cells are alike.
  const m = o.mark ?? row * 5 + col;
  for (let i = 0; i < 14; i++) p.put(row, col, 4 + ((m * 3 + i) % 8), 2 + ((m + i * 5) % 5), [20 + m * 9, 200, 40]);
}

describe('silhouette critique: measures', () => {
  it('measures area, bounding box, margin, negative space, leg runs, colours and light of a cell', () => {
    const p = blank([32, 32], 1, 1, true);
    for (let y = 8; y < 14; y++) for (let x = 12; x < 18; x++) p.put(0, 0, x, y, y < 10 ? [200, 160, 130] : [60, 60, 70]);
    for (let y = 14; y < 20; y++) for (const x of [12, 13, 16, 17]) p.put(0, 0, x, y);
    p.light(0, 0, 20, 5);
    p.light(0, 0, 21, 5);
    const m = measureCell(p.sheet, 0, 0);
    expect(m.area).toBe(36 + 24);
    expect(m.bbox).toEqual([12, 8, 17, 19]);
    expect(m.margin).toBe(8);
    // Six leg scanlines each have a 2-texel gap inside a 6-texel span.
    expect(m.negative).toBeCloseTo(12 / 72, 10);
    expect(m.leg_runs).toBe(2);
    expect(m.colours).toBe(3);
    expect(m.light).toBe(2);
    expect(m.cx).toBeCloseTo(14.5, 10);
  });

  it('a clean synthetic sheet has no findings', () => {
    const p = blank([32, 32], 2, 8);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 2; col++) figure(p, row, col);
    const rep = critiqueSheet({ ...p.sheet, loop: true, locomotion: true });
    expect(rep.findings).toEqual([]);
    expect(rep.summary.profile_leg_runs).toBe(2);
  });

  it('refuses a sheet whose size does not match its cells', () => {
    const p = blank([32, 32], 2, 8);
    expect(() => critiqueSheet({ ...p.sheet, columns: 3 })).toThrow(/expected/);
  });
});

describe('silhouette critique: each rule has a sheet that trips it (NEGATIVE)', () => {
  const rules = (fs: Finding[]): string[] => [...new Set(fs.map((f) => f.rule))].sort();
  const full = (o: Parameters<typeof figure>[3] = {}, emission = false): ReturnType<typeof blank> => {
    const p = blank([32, 32], 2, 8, emission);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 2; col++) figure(p, row, col, o);
    return p;
  };

  it('NEGATIVE: an empty cell is an error', () => {
    const p = blank([32, 32], 2, 8);
    for (let row = 0; row < 8; row++) figure(p, row, 0);
    for (let row = 0; row < 7; row++) figure(p, row, 1);
    const rep = critiqueSheet(p.sheet);
    expect(rep.findings.filter((f) => f.rule === 'empty_cell').map((f) => [f.row, f.col])).toEqual([[7, 1]]);
    expect(rep.errors).toBe(1);
  });

  it('NEGATIVE: art one texel from the cell edge is an error; two texels is allowed', () => {
    const p = full();
    p.put(3, 1, 1, 16);
    const rep = critiqueSheet(p.sheet);
    expect(rep.findings.filter((f) => f.rule === 'near_border').map((f) => [f.row, f.col, f.value])).toEqual([[3, 1, 1]]);
    const q = full();
    q.put(3, 1, 2, 16);
    expect(critiqueSheet(q.sheet).findings.filter((f) => f.rule === 'near_border')).toEqual([]);
  });

  it('NEGATIVE: two directions that draw the same picture are reported as twins', () => {
    const p = blank([32, 32], 1, 8);
    for (let row = 0; row < 8; row++) figure(p, row, 0, { mark: row === 5 ? 1 : row });
    const twins = critiqueSheet(p.sheet).findings.filter((f) => f.rule === 'direction_twins');
    expect(twins.map((f) => [f.row, f.col])).toEqual([[1, 0]]);
    expect(twins[0].message).toMatch(/row se frame 0: looks the same as row nw/);
  });

  it('NEGATIVE: a lit sheet with a dark cell is an error, with a faint cell a warning', () => {
    const p = full({}, true);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 2; col++) if (!(row === 4 && col === 1)) for (let i = 0; i < (row === 2 && col === 0 ? 2 : 6); i++) p.light(row, col, 20 + i, 5);
    const rep = critiqueSheet(p.sheet);
    expect(rep.findings.filter((f) => f.rule === 'dark_cell').map((f) => [f.row, f.col, f.level])).toEqual([[4, 1, 'error']]);
    expect(rep.findings.filter((f) => f.rule === 'dim_light').map((f) => [f.row, f.col, f.value, f.level])).toEqual([[2, 0, 2, 'warn']]);
    // The same sheet not declared lit raises neither.
    expect(rules(critiqueSheet({ ...p.sheet, lit: false }).findings)).toEqual([]);
  });

  it('NEGATIVE: a stepping clip whose legs stay together in profile is reported, row by row', () => {
    const p = blank([32, 32], 2, 8);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 2; col++) figure(p, row, col, { legs: !(row === 2) });
    const rep = critiqueSheet({ ...p.sheet, locomotion: true });
    expect(rep.findings.filter((f) => f.rule === 'legs_never_part').map((f) => [f.row, f.col])).toEqual([[2, -1]]);
    expect(critiqueSheet({ ...p.sheet, locomotion: false }).findings.filter((f) => f.rule === 'legs_never_part')).toEqual([]);
  });

  it('NEGATIVE: a frame that repeats its neighbour is frozen; a figure that wanders in a loop drifts; a one-colour figure is flat', () => {
    const frozen = blank([32, 32], 2, 8);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 2; col++) figure(frozen, row, col, { mark: row });
    expect(rules(critiqueSheet({ ...frozen.sheet, loop: true }).findings)).toEqual(['frozen']);

    const drift = blank([32, 32], 2, 8);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 2; col++) figure(drift, row, col, { dx: row === 6 && col === 1 ? 9 : 0 });
    const d = critiqueSheet({ ...drift.sheet, loop: true }).findings.filter((f) => f.rule === 'drifts');
    expect(d.map((f) => f.row)).toEqual([6]);
    expect(d[0].value).toBeGreaterThan(CRITIQUE_LIMITS.drift_px);
    // A one-shot may travel: the same sheet without `loop` does not report drift.
    expect(critiqueSheet({ ...drift.sheet, loop: false }).findings.filter((f) => f.rule === 'drifts')).toEqual([]);

    const flat = blank([32, 32], 1, 1);
    for (let y = 8; y < 20; y++) for (let x = 12; x < 18; x++) flat.put(0, 0, x, y);
    expect(rules(critiqueSheet(flat.sheet).findings)).toEqual(['flat_colour']);
  });
});

describe('the self-critique loop', () => {
  /** A toy candidate: how far a figure stands from the left edge. The remedy steps it inward. */
  const toy = (x: number): CritiqueSheet => {
    const p = blank([32, 32], 1, 8);
    for (let row = 0; row < 8; row++) {
      figure(p, row, 0);
      p.put(row, 0, x, 16);
    }
    return p.sheet;
  };

  it('bakes, critiques and remedies until the sheet is clean, and keeps every step', () => {
    const r = critiqueLoop({ start: 0, bake: toy, remedy: (x) => x + 1 });
    expect(r.clean).toBe(true);
    expect(r.stopped).toBe('clean');
    expect(r.final).toBe(2);
    expect(r.steps.map((s) => [s.candidate, s.report.errors])).toEqual([[0, 8], [1, 8], [2, 0]]);
  });

  it('NEGATIVE: it stops at its budget and does not call an unbaked candidate clean', () => {
    let bakes = 0;
    const r = critiqueLoop({ start: 0, bake: (x) => (bakes++, toy(Math.min(x, 1))), remedy: (x) => x + 1, budget: 4 });
    expect(r.clean).toBe(false);
    expect(r.stopped).toBe('budget');
    expect(bakes).toBe(4);
    expect(r.steps.length).toBe(4);
    // The candidate it returns is one it baked and critiqued.
    expect(r.final).toBe(r.steps[3].candidate);
  });

  it('NEGATIVE: it stops when the remedy has nothing left to try', () => {
    const r = critiqueLoop({ start: 0, bake: toy, remedy: () => null });
    expect(r.clean).toBe(false);
    expect(r.stopped).toBe('no_remedy');
    expect(r.steps.length).toBe(1);
  });

  it('can be asked to clear warnings as well as errors', () => {
    const dim = (n: number): CritiqueSheet => {
      const p = blank([32, 32], 1, 8, true);
      for (let row = 0; row < 8; row++) {
        figure(p, row, 0);
        for (let i = 0; i < n; i++) p.light(row, 0, 6 + i, 26);
      }
      return p.sheet;
    };
    expect(critiqueLoop({ start: 1, bake: dim, remedy: (n) => n + 1 }).final).toBe(1);
    expect(critiqueLoop({ start: 1, bake: dim, remedy: (n) => n + 1, blocking: (f) => f.rule === 'dim_light' }).final).toBe(CRITIQUE_LIMITS.light_px);
  });
});

describe('the loop on a real defect: the javelin thrust was hidden from the camera behind', () => {
  const preset = CAST_PRESETS.hero_vagabond();
  const bake = (yaw: number): CritiqueSheet => {
    const clip = gameplayClip('crystal_slash', { preset, weapon: 'war_javelin', javelinThrustYawDeg: yaw });
    return sheetOf(bakeBundle({ preset, clip, recipe: 'rig:hero_vagabond:crystal_slash:war_javelin', weapons: WEAPONS.war_javelin({ ramp_spec: preset.ramp_spec, scale: 1 }), weaponScale: clipWeaponScale('crystal_slash', 'war_javelin') }));
  };
  // A weapon's light has to be plain in every cell: twice the default floor.
  const limits = { ...CRITIQUE_LIMITS, light_px: 8 };
  const light = (f: Finding): boolean => f.rule === 'dark_cell' || f.rule === 'dim_light';

  it('REGRESSION and NEGATIVE: thrust straight ahead, the hit frame shows one lit texel from behind', () => {
    const rep = critiqueSheet(bake(0));
    const behind = rep.cells.filter((c) => c.row === 4).map((c) => c.light);
    expect(Math.min(...behind)).toBeLessThan(CRITIQUE_LIMITS.light_px);
    expect(rep.findings.filter(light).some((f) => f.row === 4)).toBe(true);
  });

  it('turning the thrust 7.5 degrees at a time, the loop settles on the shipped yaw with light in every cell', () => {
    const r = critiqueLoop({ start: 0, bake, remedy: (yaw) => (yaw > -45 ? yaw - 7.5 : null), blocking: light, limits, budget: 6 });
    expect(r.clean).toBe(true);
    expect(r.final).toBe(JAVELIN_THRUST_YAW_DEG);
    expect(r.steps.map((s) => s.candidate)).toEqual([0, -7.5, -15, -22.5]);
    expect(Math.min(...r.steps[3].report.cells.map((c) => c.light))).toBeGreaterThanOrEqual(8);
    expect(r.steps[3].report.errors).toBe(0);
  });
});

describe('the bake matrix under the critique', () => {
  // Both the halo's faint cells and the drowned husk's faint glow cells have been fixed: 0 warnings across the entire matrix.
  const KNOWN_DIM: Record<string, number> = {};

  it('no baked sheet has a critique error, and the only warnings are the known faint lights', () => {
    const seen: Record<string, number> = {};
    for (const r of bakeMatrix()) {
      const rep = critiqueBundle(rigBundle(r));
      expect(rep.errors, recipeId(r)).toBe(0);
      const other = rep.findings.filter((f) => f.rule !== 'dim_light');
      expect(other.map((f) => f.message), recipeId(r)).toEqual([]);
      if (rep.warnings) seen[recipeId(r)] = rep.warnings;
    }
    expect(seen).toEqual(KNOWN_DIM);
  }, 240000);
});

describe('prone_wake fits its cell for every cast (REGRESSION: five casts lay across the border of their own cell)', () => {
  it.each(CAST_IDS)('%s lies at least 2 px inside the cell and passes gates 3 to 7', (id) => {
    const b = rigBundle({ cast: id, clip: 'prone_wake', weapon: null });
    const preset = CAST_PRESETS[id]();
    expect(b.manifest.cell).toEqual(stateCell(preset, 'prone_wake'));
    expect(b.manifest.cell[0]).toBeGreaterThanOrEqual(preset.cell[0]);
    expect(critiqueBundle(b).findings.filter((f) => f.level === 'error').map((f) => f.message)).toEqual([]);
    expect(gateFailures(b)).toEqual([]);
  });

  it('the adults keep their own cell; only the casts that stand in a smaller cell are widened', () => {
    const cells = Object.fromEntries(CAST_IDS.map((id) => [id, stateCell(CAST_PRESETS[id](), 'prone_wake')[0]]));
    expect(cells).toEqual({ hero_vagabond: 96, hero_child: 64, hero_youth: 80, sage_human: 96, hero_cloak: 80, scout: 96, smith: 96, water_wraith: 96, plate_armor_set: 96 });
  });

  it("NEGATIVE: laid down on his own 64 cell, the youth's art reaches the border and gate 3 fails", () => {
    const preset = CAST_PRESETS.hero_youth();
    const clip = gameplayClip('prone_wake', { preset });
    const b = bakeBundle({ preset, clip: { ...clip, cell: [preset.cell[0], preset.cell[1]] }, recipe: 'rig:hero_youth:prone_wake:none' });
    expect(critiqueBundle(b).findings.filter((f) => f.rule === 'near_border').length).toBeGreaterThan(0);
    expect(gateFailures(b).some((f) => f.startsWith('gate 3'))).toBe(true);
  });
});
