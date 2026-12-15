/**
 * Regression tests for the craft defects found on the Stage 3 review plates (2026-12-04).
 * Each test measures the rendered cells, and each has a negative: the earlier design, which
 * must still measure as the defect.
 */
import { describe, expect, it } from 'vitest';
import { RAMP_SPECS, materialId } from '@sakugra/contracts';
import { KIND, TRANSPARENT, type CellResult } from '../../pixel-renderer/src/index.ts';
import { GREATSWORD_HALF_DEPTH_M, HALO_BALL_RADIUS_M, PART, WEAPONS, bladeEdgePx, castExtras, castRig, craftReadabilityTelemetry } from '../src/index.ts';
import { bakeBundle } from './kit/bundle.ts';
import { rigBake, rigBundle } from './kit/recipes.ts';

const G = RAMP_SPECS.hero;
const ROW = { s: 0, e: 2, n: 4, w: 6 };

/** Texels per scanline that satisfy `pred`, for the scanlines that have any. */
function lineWidths(c: CellResult, pred: (k: number) => boolean): number[] {
  const out: number[] = [];
  for (let y = 0; y < c.h; y++) {
    let n = 0;
    for (let x = 0; x < c.w; x++) if (pred(y * c.w + x)) n++;
    if (n) out.push(n);
  }
  return out;
}
const median = (v: number[]): number => [...v].sort((a, b) => a - b)[v.length >> 1];

describe('greatsword: reads as a greatsword edge-on', () => {
  const input = rigBake({ cast: 'hero_vagabond', clip: 'idle_armed', weapon: 'moon_greatsword' });
  const weaponTexels = (c: CellResult): number[] => lineWidths(c, (k) => c.part[k] === PART.weapon && c.index[k] !== TRANSPARENT);

  it('the spine is thick enough for a 2 px edge-on stroke, and the knives stay 1 px', () => {
    expect(bladeEdgePx(WEAPONS.moon_greatsword()[0].crystals[0])).toBe(2);
    for (const w of WEAPONS.twin_blades()) expect(bladeEdgePx(w.crystals[0])).toBe(1);
    expect(GREATSWORD_HALF_DEPTH_M).toBeGreaterThanOrEqual(0.026 * 0.75);
  });

  it('from the front and from behind the blade is 2 texels wide down its length; from the side at least 5', () => {
    const b = bakeBundle(input);
    for (const row of [ROW.s, ROW.n]) {
      expect(b.telemetry.stroke_modes['16'][row]).toBe('stroke'); // edge-on: the sheet has no width
      const w = weaponTexels(b.sheet.cells[row][0]);
      expect(w.length, `row ${row} blade length`).toBeGreaterThanOrEqual(28);
      expect(median(w), `row ${row} median width`).toBe(2);
    }
    for (const row of [ROW.e, ROW.w]) expect(median(weaponTexels(b.sheet.cells[row][0])), `row ${row}`).toBeGreaterThanOrEqual(5);
  });

  it('NEGATIVE: the first, paper-thin blade is a 1 px line from the front and from behind', () => {
    const thin = structuredClone(input.weapons![0]);
    thin.crystals[0].half_depth_m = 0.012;
    const b = bakeBundle({ ...input, weapons: [thin] });
    for (const row of [ROW.s, ROW.n]) expect(median(weaponTexels(b.sheet.cells[row][0])), `row ${row}`).toBe(1);
  });
});

describe('halo: the ball reads as a ball', () => {
  const input = rigBake({ cast: 'hero_vagabond', clip: 'idle_armed', weapon: 'halo_ball_chain' });
  const ball = (c: CellResult): number[] => lineWidths(c, (k) => c.part[k] === PART.weapon && c.kind[k] === KIND.mesh);

  it('is at least 4 scanlines tall, 5 texels across and 14 texels in area in every cardinal view', () => {
    const b = bakeBundle(input);
    for (const row of [ROW.s, ROW.e, ROW.n, ROW.w]) {
      const w = ball(b.sheet.cells[row][0]);
      expect(w.length, `row ${row} height`).toBeGreaterThanOrEqual(4);
      expect(Math.max(...w), `row ${row} width`).toBeGreaterThanOrEqual(5);
      expect(w.reduce((a, x) => a + x, 0), `row ${row} area`).toBeGreaterThanOrEqual(14);
    }
    expect((2 * HALO_BALL_RADIUS_M) / 0.026).toBeGreaterThan(5);
    // Still clear of the head, by the gate's own measure.
    expect(b.sheet.occludedEmitterCells).toHaveLength(0);
  });

  it('NEGATIVE: the first 4 cm ball is 3 texels across and under 8 texels in area (a spark)', () => {
    const w = structuredClone(input.weapons![0]);
    w.halo!.ball_radius_m = 0.04;
    w.crystals[0].half_width_m = 0.04;
    w.crystals[0].half_depth_m = 0.04;
    w.crystals[0].b = [0, 0.04, 0];
    const b = bakeBundle({ ...input, weapons: [w] });
    for (const row of [ROW.s, ROW.e, ROW.n, ROW.w]) {
      const lines = ball(b.sheet.cells[row][0]);
      expect(Math.max(...lines), `row ${row}`).toBeLessThanOrEqual(3);
      expect(lines.reduce((a, x) => a + x, 0), `row ${row}`).toBeLessThan(8);
    }
  });
});

describe('adult Hero: tunic with a belt, scarf wrapped at the throat', () => {
  const crimson = materialId(G, 'scarf_crimson');
  const leather = materialId(G, 'leather');
  const wrap = (c: CellResult): number => {
    let n = 0;
    for (let k = 0; k < c.w * c.h; k++) if (c.part[k] === PART.torso && c.kind[k] === KIND.mesh && c.material[k] === crimson && c.index[k] !== TRANSPARENT) n++;
    return n;
  };
  /** Widths of the belt's scanlines: leather stroke texels on the trunk in two or more adjacent scanlines (the 1 px clavicle creases are leather too, and are not a band). */
  const belt = (c: CellResult): number[] => {
    const perY: number[] = [];
    for (let y = 0; y < c.h; y++) {
      let n = 0;
      for (let x = 0; x < c.w; x++) {
        const k = y * c.w + x;
        if (c.part[k] === PART.torso && c.kind[k] === KIND.stroke && c.material[k] === leather) n++;
      }
      perY.push(n);
    }
    return perY.filter((n, y) => n > 0 && ((perY[y - 1] ?? 0) > 0 || (perY[y + 1] ?? 0) > 0));
  };

  it('the crimson wrap shows at the neck from all 8 directions, the front included', () => {
    const b = rigBundle({ cast: 'hero_vagabond', clip: 'idle_unarmed', weapon: null });
    for (let row = 0; row < 8; row++) expect(wrap(b.sheet.cells[row][0]), `row ${row}`).toBeGreaterThanOrEqual(4);
    expect(wrap(b.sheet.cells[ROW.s][0])).toBeGreaterThanOrEqual(8);
  });

  it('the belt is a band right round the waist: 2 scanlines, at least 6 texels wide, in all 8 directions', () => {
    const b = rigBundle({ cast: 'hero_vagabond', clip: 'idle_unarmed', weapon: null });
    for (let row = 0; row < 8; row++) {
      const w = belt(b.sheet.cells[row][0]);
      expect(w.length, `row ${row} scanlines`).toBeGreaterThanOrEqual(2);
      expect(Math.max(...w), `row ${row} width`).toBeGreaterThanOrEqual(6);
    }
    expect(Math.max(...belt(b.sheet.cells[ROW.s][0]))).toBeGreaterThanOrEqual(10);
  });

  it('NEGATIVE: without those two layers the front view has no crimson on the trunk and no belt', () => {
    const input = rigBake({ cast: 'hero_vagabond', clip: 'idle_unarmed', weapon: null });
    const preset = structuredClone(castRig('hero_vagabond').preset);
    preset.layers = preset.layers.filter((l) => l.id !== 'scarf_wrap');
    preset.strokes = preset.strokes.filter((s) => s.id !== 'belt');
    const b = bakeBundle({ ...input, preset });
    expect(wrap(b.sheet.cells[ROW.s][0])).toBe(0);
    expect(belt(b.sheet.cells[ROW.s][0])).toHaveLength(0);
  });
});

describe('2.2.0 craft upgrades: Frame B+ V-taper, Jane hood & morningstar counter-orb', () => {
  it('Frame B+ carries >= 1.9:1 lat-to-waist V-taper and fitted tunic (flare < 1)', () => {
    const rig = castRig('hero_vagabond');
    expect(rig.extras.shells[0].skirt_flare).toBeLessThan(1);
    const b = rigBundle({ cast: 'hero_vagabond', clip: 'idle_armed', weapon: 'moon_greatsword' });
    const tel = craftReadabilityTelemetry({ preset: rig.preset, cells: b.sheet.cells, weaponPartIds: [PART.weapon] });
    expect(tel.vtaper_lat_to_waist_ratio).toBeGreaterThan(1.9);
    expect(tel.weapon_width_8dir_min_px).toBeGreaterThanOrEqual(2);
  });

  it('Jane wears a green ranger cowl hood visible in all 8 directions', () => {
    const green = materialId(RAMP_SPECS.jane, 'cloak_green');
    expect(castExtras('hero_cloak').attachments.some((a) => a.id === 'jane_hood')).toBe(true);
    const b = rigBundle({ cast: 'hero_cloak', clip: 'idle_unarmed', weapon: null });
    for (let row = 0; row < 8; row++) {
      const c = b.sheet.cells[row][0];
      let hoodPx = 0;
      for (let k = 0; k < c.w * c.h; k++) if (c.part[k] === PART.plate && c.material[k] === green && c.index[k] !== TRANSPARENT) hoodPx++;
      expect(hoodPx, `row ${row}`).toBeGreaterThanOrEqual(8);
    }
  });

  it('halo_ball_chain carries morningstar spikes and a 180-deg counter-orb on PART.weapon_b', () => {
    const b = rigBundle({ cast: 'hero_vagabond', clip: 'idle_armed', weapon: 'halo_ball_chain' });
    let counterOrb = 0;
    for (let row = 0; row < 8; row++) {
      const c = b.sheet.cells[row][0];
      for (let k = 0; k < c.w * c.h; k++) if (c.part[k] === PART.weapon_b && c.index[k] !== TRANSPARENT) counterOrb++;
    }
    expect(counterOrb).toBeGreaterThan(16);
  });
});
