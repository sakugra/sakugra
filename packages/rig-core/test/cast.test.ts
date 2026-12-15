import { describe, expect, it } from 'vitest';
import { ANCHOR, FrameSceneBuilder, HUMANOID_BONES, PALETTES, RAMP_SPECS, RigPreset, cameraBasis, projectPoint, standardCamera, validate, validateFrameScene, type FrameScene } from '@sakugra/contracts';
import { CAST_IDS, CAST_PRESETS, PART, appendShell, castExtras, clothAnchors, gameplayClip, loftRings, poseTrack, presetScale, restClip, type CastExtras, type CastId } from '../src/index.ts';
import { renderRows, sceneOf } from './kit/cells.ts';
import { fitsCell } from './kit/extent.ts';

const RAMP_OF: Record<CastId, string> = {
  hero_vagabond: 'hero',
  hero_child: 'hero',
  hero_youth: 'hero',
  sage_human: 'sage',
  hero_cloak: 'jane',
  scout: 'scout',
  smith: 'smith',
  water_wraith: 'drowned',
  plate_armor_set: 'hero',
};
const CELL_OF: Record<CastId, number> = {
  hero_vagabond: 96,
  hero_child: 64,
  hero_youth: 64,
  sage_human: 80,
  hero_cloak: 64,
  scout: 80,
  smith: 96,
  water_wraith: 80,
  plate_armor_set: 96,
};

const headTop = (id: CastId): number => {
  const p = CAST_PRESETS[id]();
  const clip = restClip(gameplayClip('idle_unarmed', { preset: p }));
  const sc = sceneOf(p, clip, 0);
  const i = Array.from(sc.anchorId).indexOf(ANCHOR.head_top);
  return sc.anchorData[i * 6 + 1];
};

describe('the nine Sakugra cast presets', () => {
  it('are exactly the cast list', () => {
    expect([...CAST_IDS]).toEqual(['hero_vagabond', 'hero_child', 'hero_youth', 'sage_human', 'hero_cloak', 'scout', 'smith', 'water_wraith', 'plate_armor_set']);
    expect(Object.keys(CAST_PRESETS).sort()).toEqual([...CAST_IDS].sort());
  });

  it.each(CAST_IDS)('%s is a valid RigPreset at the shared scale, on its own palette, with every material resolved', (id) => {
    const p = CAST_PRESETS[id]();
    expect(validate(RigPreset, p)).toEqual([]);
    expect(p.id).toBe(id);
    expect(p.metres_per_texel).toBe(0.026);
    expect(p.ramp_spec).toBe(RAMP_OF[id]);
    expect(PALETTES[p.ramp_spec]).toBeDefined();
    expect(p.cell).toEqual([CELL_OF[id], CELL_OF[id]]);
    const ramps = RAMP_SPECS[p.ramp_spec].ramps;
    const x = castExtras(id);
    const used = [...p.layers.map((l) => l.material), ...p.strokes.map((s) => s.material), ...x.attachments.map((a) => a.material), ...x.glows.map((g) => g.material), ...p.tubes.flatMap((t) => t.rings.map((r) => r.material))];
    for (const m of used) expect(ramps[m], `material ${m}`).toBeDefined();
    // Only light sources use emissive ramps.
    for (const m of [...p.layers.map((l) => l.material), ...x.attachments.map((a) => a.material)]) expect(ramps[m].emissive).toBe(false);
    for (const g of x.glows) expect(ramps[g.material].emissive).toBe(true);
    // The same humanoid underneath: full skeleton, five welded tubes, 14 cloth capsules, cloth anchors.
    expect(p.skeleton.bones.map((b) => b.name).sort()).toEqual([...HUMANOID_BONES].sort());
    expect(p.tubes.map((t) => t.id)).toEqual(['trunk', 'arm_l', 'arm_r', 'leg_l', 'leg_r']);
    expect(p.tubes.map((t) => t.verts_per_ring)).toEqual([14, 12, 12, 12, 12]);
    expect(new Set(p.tubes.map((t) => t.occlusion_group)).size).toBe(5);
    expect(p.capsules).toHaveLength(14);
    const anchors = clothAnchors(p);
    expect(anchors.scarf.points).toHaveLength(2);
    expect(anchors.cloak.points).toHaveLength(5);
    expect(anchors.hair.points).toHaveLength(3);
    // Every shell and attachment layer has its geometry, and nothing is orphaned.
    for (const l of p.layers) {
      if (l.kind === 'shell') expect(x.shells.some((s) => s.id === l.id), l.id).toBe(true);
      if (l.kind === 'attachment') expect(x.attachments.some((a) => a.id === l.id), l.id).toBe(true);
    }
    expect(x.shells.length).toBe(p.layers.filter((l) => l.kind === 'shell').length);
    expect(x.attachments.length).toBe(p.layers.filter((l) => l.kind === 'attachment').length);
  });

  it('builds the same preset every time, and hands out copies', () => {
    for (const id of CAST_IDS) {
      const a = CAST_PRESETS[id]();
      const b = CAST_PRESETS[id]();
      expect(JSON.stringify(b)).toBe(JSON.stringify(a));
      a.layers.length = 0;
      a.tubes[0].rings[0].rx = 99;
      expect(JSON.stringify(CAST_PRESETS[id]())).toBe(JSON.stringify(b));
    }
  });

  it('stand in the right order of height at the shared metres_per_texel', () => {
    const h = Object.fromEntries(CAST_IDS.map((id) => [id, headTop(id)])) as Record<CastId, number>;
    expect(h.hero_vagabond).toBeCloseTo(1.8, 2);
    expect(h.plate_armor_set).toBeCloseTo(h.hero_vagabond, 9);
    expect(h.hero_child).toBeLessThan(h.hero_cloak);
    expect(h.hero_cloak).toBeLessThan(h.hero_youth);
    expect(h.hero_youth).toBeLessThan(h.scout);
    expect(h.scout).toBeLessThan(h.sage_human);
    expect(h.sage_human).toBeLessThan(h.hero_vagabond);
    // Smith is Hero's height within a few centimetres, but a good deal broader.
    expect(Math.abs(h.smith - h.hero_vagabond)).toBeLessThan(0.05);
    const waist = (id: CastId): number => Math.max(...CAST_PRESETS[id]().tubes[0].rings.filter((r) => r.bone === 'Spine').map((r) => r.rx));
    expect(waist('smith')).toBeGreaterThan(1.2 * waist('hero_vagabond'));
    // The husk is as tall as Sage on paper but never stands straight.
    expect(h.water_wraith).toBeLessThan(h.sage_human);
    expect(h.hero_child).toBeGreaterThan(0.95);
    expect(h.hero_child).toBeLessThan(1.2);
    // Weapons and gaits scale by leg length.
    expect(presetScale(CAST_PRESETS.hero_vagabond())).toBeCloseTo(1, 9);
    expect(presetScale(CAST_PRESETS.hero_child())).toBeLessThan(0.62);
  });

  it.each(CAST_IDS)('%s stays 2 px inside its cell in all 8 directions, idle and walking', (id) => {
    const p = CAST_PRESETS[id]();
    const cam = standardCamera(p.cell[0], p.cell[1], p.metres_per_texel);
    for (const state of ['idle_unarmed', 'walk_unarmed'] as const) {
      const clip = gameplayClip(state, { preset: p });
      expect(clip.cell).toEqual(p.cell);
      for (let k = 0; k < clip.keys.length; k++) {
        const sc = sceneOf(p, clip, k);
        expect(validateFrameScene(sc)).toEqual([]);
        expect(fitsCell(sc, cam, 2), `${id} ${state} key ${k}`).toBe(true);
      }
    }
  });

  it('the drowned husk is hunched in its rest pose and carries its own light', () => {
    const p = CAST_PRESETS.water_wraith();
    expect(Object.keys(p.rest_pose ?? {}).sort()).toEqual(['Chest', 'Head', 'Neck', 'Spine', 'UpperChest']);
    const x = castExtras('water_wraith');
    expect(x.glows.map((g) => g.id)).toEqual(['eye_l', 'eye_r', 'heart', 'spine']);
    const sc = sceneOf(p, gameplayClip('idle_unarmed', { preset: p }), 0);
    expect(sc.emissionKind.length).toBe(4);
    // The head hangs forward of the hips.
    const i = Array.from(sc.anchorId).indexOf(ANCHOR.head_top);
    expect(sc.anchorData[i * 6 + 2]).toBeGreaterThan(0.1);
    // Nobody else glows.
    for (const id of CAST_IDS) if (id !== 'water_wraith') expect(castExtras(id).glows).toEqual([]);
  });
});

describe('long skirts cover the legs (REGRESSION: thighs and shins showed through robes and dresses)', () => {
  /** Leg texels drawn above the top of the hem, summed over the 8 cameras. */
  const legsThroughSkirt = (id: CastId, state: 'idle_unarmed' | 'walk_unarmed', extras?: CastExtras): number => {
    const p = CAST_PRESETS[id]();
    const x = extras ?? castExtras(id);
    const clip = gameplayClip(state, { preset: p });
    const track = poseTrack(p, clip);
    const cam = standardCamera(p.cell[0], p.cell[1], p.metres_per_texel);
    const trunk = p.tubes[0];
    const layer = p.layers.find((l) => l.kind === 'shell')!;
    const params = x.shells.find((s) => s.id === layer.id)!;
    let through = 0;
    for (let k = 0; k < clip.keys.length; k++) {
      const tick = track.key_ticks[k];
      const sc: FrameScene = sceneOf(p, clip, k, { extras: x, noAnchors: true });
      const sb = new FrameSceneBuilder(0, 0);
      appendShell(sb, p, layer, params, trunk, loftRings(p, trunk, track, tick), track, tick);
      const shell = sb.finish();
      const rows = renderRows(sc, p, p.cell as [number, number]);
      for (let row = 0; row < 8; row++) {
        // Top of the hem ring on screen (the first loop of the shell is the hem).
        const basis = cameraBasis(cam, row);
        let hemTop = Infinity;
        for (let v = 0; v < trunk.verts_per_ring; v++) hemTop = Math.min(hemTop, projectPoint(cam, basis, [shell.positions[v * 3], shell.positions[v * 3 + 1], shell.positions[v * 3 + 2]])[1]);
        const cell = rows[row];
        for (let y = 0; y < Math.floor(hemTop) - 1; y++) {
          for (let xx = 0; xx < cell.w; xx++) {
            const part = cell.part[y * cell.w + xx];
            if (part === PART.leg_l || part === PART.leg_r || part === PART.foot_l || part === PART.foot_r) through++;
          }
        }
      }
    }
    return through;
  };

  it.each(['sage_human', 'scout'] as CastId[])('%s: not one leg texel above the hem, standing or walking', (id) => {
    expect(legsThroughSkirt(id, 'idle_unarmed')).toBe(0);
    expect(legsThroughSkirt(id, 'walk_unarmed')).toBe(0);
  });

  it('NEGATIVE: a robe that does not drape over the legs lets them through when walking', () => {
    const x = structuredClone(castExtras('sage_human'));
    x.shells[0].drape_over = [];
    expect(legsThroughSkirt('sage_human', 'walk_unarmed', x)).toBeGreaterThan(20);
  });
});

describe('hats and helms close over the skull (REGRESSION: scalp showed through the smith hat and the helm)', () => {
  const topFill = (id: CastId, extras?: CastExtras): { skin: number; cover: number } => {
    const p = CAST_PRESETS[id]();
    const ramps = RAMP_SPECS[p.ramp_spec].ramps;
    const skin = ramps.findIndex((r) => r.name === 'skin');
    const clip = restClip(gameplayClip('idle_unarmed', { preset: p }));
    const rows = renderRows(sceneOf(p, clip, 0, { noAnchors: true, ...(extras ? { extras } : {}) }), p, p.cell as [number, number]);
    let nSkin = 0, nCover = 0;
    for (const cell of rows) {
      // The three topmost filled rows of the figure.
      let seen = 0;
      for (let y = 0; y < cell.h && seen < 3; y++) {
        let any = false;
        for (let x = 0; x < cell.w; x++) {
          const k = y * cell.w + x;
          if (cell.part[k] <= 0 || cell.kind[k] === 0) continue;
          if (!ramps.some((r) => r.indices.includes(cell.index[k]))) continue;
          if (cell.material[k] === skin) nSkin++;
          else nCover++;
          any = true;
        }
        if (any) seen++;
      }
    }
    return { skin: nSkin, cover: nCover };
  };

  it.each(['smith', 'plate_armor_set'] as CastId[])('%s: the top of the head is metal from all 8 cameras', (id) => {
    const t = topFill(id);
    expect(t.skin).toBe(0);
    expect(t.cover).toBeGreaterThan(8 * 3);
  });

  it('NEGATIVE: the first, shallow smith crown leaves the skull cap showing', () => {
    const x = structuredClone(castExtras('smith'));
    const crown = x.attachments.find((a) => a.id === 'smith_crown')!;
    const h = crown.size[0] / 0.115;
    crown.pos = [0, 0.15 * h, 0];
    crown.size = [0.108 * h, 0.1 * h, 0.118 * h];
    expect(topFill('smith', x).skin).toBeGreaterThan(0);
  });
});

describe('cloth meets cloth, and the visor shows (REGRESSIONS found by looking at the turnarounds)', () => {
  /** Texels per camera of the resting figure that satisfy `pred`. */
  const count = (id: CastId, pred: (part: number, material: number, skin: number) => boolean, mutate?: (p: RigPreset) => void, extras?: CastExtras): number[] => {
    const p = CAST_PRESETS[id]();
    if (mutate) mutate(p);
    const skin = RAMP_SPECS[p.ramp_spec].ramps.findIndex((r) => r.name === 'skin');
    const clip = restClip(gameplayClip('idle_unarmed', { preset: p }));
    const rows = renderRows(sceneOf(p, clip, 0, { noAnchors: true, ...(extras ? { extras } : {}) }), p, p.cell as [number, number]);
    return rows.map((c) => {
      let n = 0;
      for (let k = 0; k < c.part.length; k++) if (c.kind[k] !== 0 && pred(c.part[k], c.material[k], skin)) n++;
      return n;
    });
  };
  /** Bare skin on the trunk: only the neck may show. */
  const trunkSkin = (part: number, material: number, skin: number): boolean => part === PART.torso && material === skin;
  const NECK_BUDGET = 16;

  it("REGRESSION: Hero's tunic reaches the neck, so no bare shoulders or chest show from any camera", () => {
    for (const n of count('hero_vagabond', trunkSkin)) expect(n).toBeLessThanOrEqual(NECK_BUDGET);
  });

  it('NEGATIVE: a tunic that stops below the shoulders bares the chest in every camera', () => {
    const bare = count('hero_vagabond', trunkSkin, (p) => {
      const l = p.layers.find((x) => x.id === 'tunic')!;
      l.u_range = [l.u_range![0], l.u_range![1] - 0.1];
      // The scarf wrap at the throat is a later layer; it is taken off so the measure is the tunic's own.
      p.layers = p.layers.filter((x) => x.id !== 'scarf_wrap');
    });
    for (const n of bare) expect(n).toBeGreaterThan(2 * NECK_BUDGET);
  });

  it("REGRESSION: Scout's shawl starts under the top of her dress, so no strip of skin shows between them", () => {
    for (const n of count('scout', trunkSkin)) expect(n).toBeLessThanOrEqual(NECK_BUDGET);
    const p = CAST_PRESETS.scout();
    const dress = p.layers.find((l) => l.id === 'dress')!;
    const shawl = p.layers.find((l) => l.id === 'shawl')!;
    expect(shawl.u_range![0]).toBeLessThan(dress.u_range![1]);
  });

  it('NEGATIVE: a shawl that starts above the dress leaves a band of skin', () => {
    const gap = count('scout', trunkSkin, (p) => {
      const l = p.layers.find((x) => x.id === 'shawl')!;
      l.u_range = [l.u_range![0] + 0.5 * (l.u_range![1] - l.u_range![0]), l.u_range![1]];
    });
    for (const n of gap) expect(n).toBeGreaterThan(NECK_BUDGET + 8);
  });

  const visor = (part: number): boolean => part === PART.plate + 5;

  it('REGRESSION: the plate visor is drawn on the face of the helm in the three front cameras and nowhere behind', () => {
    const n = count('plate_armor_set', visor);
    expect(n[0]).toBeGreaterThanOrEqual(3);
    expect(n[1]).toBeGreaterThanOrEqual(2);
    expect(n[7]).toBeGreaterThanOrEqual(2);
    expect(n[3] + n[4] + n[5]).toBe(0);
  });

  it('NEGATIVE: a visor that does not stand proud of the helm is buried in every camera', () => {
    const x = structuredClone(castExtras('plate_armor_set'));
    const v = x.attachments.find((a) => a.id === 'helm_visor')!;
    v.pos = [v.pos[0], v.pos[1], v.pos[2] * (0.095 / 0.118)];
    expect(count('plate_armor_set', visor, undefined, x).reduce((a, b) => a + b, 0)).toBe(0);
  });
});
