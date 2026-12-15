import { describe, expect, it } from 'vitest';
import { FrameSceneBuilder, OCCLUSION_GROUP, PART_CLASS, RAMP_SPECS, RigPreset, STROKE_FLAG, TRI_FLAG, cameraBasis, standardCamera, validate, validateFrameScene, type AttireLayer, type FrameScene, type PosedRigTrack } from '@sakugra/contracts';
import {
  CAST_IDS,
  CAST_PRESETS,
  HEM_MIN_NOISE_PX,
  PART,
  RING_KIND,
  SHELL_MIN_OFFSET_TEXELS,
  appendCharacter,
  appendLoft,
  appendShell,
  attireShader,
  castExtras,
  drapeRadius,
  gameplayClip,
  hemProfile,
  loftRings,
  paintAt,
  poseTrack,
  restClip,
  shellCovers,
  shellTopU,
  surfacePoint,
  texelBudget,
  tortureClip,
  uAt,
} from '../src/index.ts';
import { cellDiff, renderRows } from './kit/cells.ts';

const preset = CAST_PRESETS.hero_vagabond();
const mpt = preset.metres_per_texel;
const trunk = preset.tubes.find((t) => t.id === 'trunk')!;
const restTrack = (p: RigPreset): PosedRigTrack => poseTrack(p, restClip(gameplayClip('idle_unarmed', { preset: p })));
const rest = restTrack(preset);
const body = (p: RigPreset, track: PosedRigTrack, tick: number, o: Parameters<typeof appendCharacter>[4] = {}): FrameScene => {
  const b = new FrameSceneBuilder(0, 0);
  appendCharacter(b, p, track, tick, o);
  return b.finish();
};
const trisOf = (sc: FrameScene, pred: (t: number) => boolean): number => {
  let n = 0;
  for (let t = 0; t < sc.triPartId.length; t++) if (pred(t)) n++;
  return n;
};

describe('paint layers in (u, theta) loft space', () => {
  it('repaint loft quads without adding a single vertex or triangle', () => {
    const paintOnly = structuredClone(preset);
    paintOnly.layers = paintOnly.layers.filter((l) => l.kind === 'paint');
    paintOnly.strokes = [];
    const extras = { ...castExtras(preset.id), shells: [], attachments: [], glows: [] };
    const bare = body(paintOnly, rest, 0, { bare: true, noAnchors: true });
    const painted = body(paintOnly, rest, 0, { extras, noAnchors: true });
    expect(painted.positions.length).toBe(bare.positions.length);
    expect(painted.triPartId.length).toBe(bare.triPartId.length);
    expect(Array.from(painted.positions)).toEqual(Array.from(bare.positions));
    let repainted = 0;
    for (let t = 0; t < bare.triMaterialId.length; t++) if (bare.triMaterialId[t] !== painted.triMaterialId[t]) repainted++;
    expect(repainted).toBeGreaterThan(100);
    // Hero's paint: trousers, shin wraps, boots, forearm wraps and bicep ties, on both sides.
    const ramps = RAMP_SPECS.hero.ramps;
    const used = new Set(Array.from(painted.triMaterialId).map((m) => ramps[m].name));
    for (const name of ['skin', 'leather', 'cloth_ash', 'boot_dark', 'scarf_crimson']) expect(used.has(name), name).toBe(true);
  });

  it('picks the layer by u and theta, the highest priority winning', () => {
    const leg = preset.tubes.find((t) => t.id === 'leg_l')!;
    const name = (l: AttireLayer | null): string | null => (l ? l.id : null);
    expect(name(paintAt(preset.layers, 'leg_l', uAt(preset, leg, 'LeftUpperLeg', 0.5), 10))).toBe('trousers_leg_l');
    expect(name(paintAt(preset.layers, 'leg_l', uAt(preset, leg, 'LeftLowerLeg', 0.5), 10))).toBe('shin_wraps_leg_l');
    expect(name(paintAt(preset.layers, 'leg_l', uAt(preset, leg, 'LeftFoot', 0.5), 200))).toBe('boots_leg_l');
    expect(paintAt(preset.layers, 'arm_l', 0.05, 0)).toBeNull();
    // Theta windows and priority.
    const layers: AttireLayer[] = [
      { id: 'base', kind: 'paint', tube: 'trunk', material: 1, u_range: [0, 1], layer_priority: 1 },
      { id: 'front_patch', kind: 'paint', tube: 'trunk', material: 2, u_range: [0.2, 0.4], theta_range_deg: [60, 120], layer_priority: 3 },
      { id: 'wrap_seam', kind: 'paint', tube: 'trunk', material: 3, u_range: [0.6, 0.7], theta_range_deg: [330, 30], layer_priority: 2 },
    ];
    expect(name(paintAt(layers, 'trunk', 0.3, 90))).toBe('front_patch');
    expect(name(paintAt(layers, 'trunk', 0.3, 200))).toBe('base');
    expect(name(paintAt(layers, 'trunk', 0.65, 350))).toBe('wrap_seam');
    expect(name(paintAt(layers, 'trunk', 0.65, 10))).toBe('wrap_seam');
    expect(name(paintAt(layers, 'trunk', 0.65, 90))).toBe('base');
    expect(paintAt(layers, 'arm_l', 0.3, 90)).toBeNull();
  });

  it('maps bone stations to loft u by rest arc length', () => {
    expect(uAt(preset, trunk, 'Hips', trunk.rings[0].s)).toBeCloseTo(0, 9);
    const last = trunk.rings[trunk.rings.length - 1];
    expect(uAt(preset, trunk, last.bone, last.s)).toBeCloseTo(1, 9);
    expect(uAt(preset, trunk, 'Chest', 0.5)).toBeGreaterThan(uAt(preset, trunk, 'Spine', 0.5));
    expect(() => uAt(preset, trunk, 'LeftHand', 0.5)).toThrow(/does not run along/);
  });
});

describe('texel budget', () => {
  it.each(CAST_IDS)('%s: every paint band is at least a texel each way, every shell clears 0.75 texel', (id) => {
    const p = CAST_PRESETS[id]();
    const lines = texelBudget(p);
    expect(lines.length).toBe(p.layers.filter((l) => l.kind !== 'attachment').length);
    for (const l of lines) {
      expect(l.ok, `${id}/${l.layer}: ${l.reason}`).toBe(true);
      expect(l.along_px).toBeGreaterThanOrEqual(1);
      expect(l.around_px).toBeGreaterThanOrEqual(1);
    }
    for (const l of p.layers) {
      if (l.kind !== 'shell') continue;
      expect(l.offset_texels!).toBeGreaterThanOrEqual(SHELL_MIN_OFFSET_TEXELS);
      if (l.hem_noise_px) expect(l.hem_noise_px).toBeGreaterThanOrEqual(HEM_MIN_NOISE_PX);
    }
  });

  it('NEGATIVE: a sub-texel band, a z-fighting shell, a hem that cannot read and an unknown tube are all refused', () => {
    const p = structuredClone(preset);
    const leg = p.tubes.find((t) => t.id === 'leg_l')!;
    const u = uAt(p, leg, 'LeftLowerLeg', 0.5);
    p.layers.push({ id: 'hairline_band', kind: 'paint', tube: 'leg_l', material: 1, u_range: [u, u + 0.01], layer_priority: 5 });
    p.layers.push({ id: 'sliver', kind: 'paint', tube: 'leg_l', material: 1, u_range: [u, u + 0.2], theta_range_deg: [90, 96], layer_priority: 5 });
    p.layers.push({ id: 'thin_shell', kind: 'shell', tube: 'trunk', material: 1, u_range: [0, 0.5], offset_texels: 0.5, hem_noise_px: 3, layer_priority: 2 });
    p.layers.push({ id: 'weak_hem', kind: 'shell', tube: 'trunk', material: 1, u_range: [0, 0.5], offset_texels: 0.8, hem_noise_px: 1, layer_priority: 2 });
    p.layers.push({ id: 'lost', kind: 'paint', tube: 'tail', material: 1, layer_priority: 1 });
    const by = new Map(texelBudget(p).map((l) => [l.layer, l]));
    expect(by.get('hairline_band')!.ok).toBe(false);
    expect(by.get('hairline_band')!.along_px).toBeLessThan(1);
    expect(by.get('sliver')!.ok).toBe(false);
    expect(by.get('sliver')!.around_px).toBeLessThan(1);
    expect(by.get('thin_shell')!.reason).toMatch(/shell offset 0\.50 texel/);
    expect(by.get('weak_hem')!.reason).toMatch(/hem noise 1\.00 px/);
    expect(by.get('lost')!.reason).toMatch(/unknown tube tail/);
    // The untouched layers are still fine.
    expect(by.get('tunic')!.ok).toBe(true);
  });
});

describe('the torn-hem tunic shell', () => {
  const layer = preset.layers.find((l) => l.id === 'tunic')!;
  const params = castExtras(preset.id).shells.find((s) => s.id === 'tunic')!;
  const n = trunk.verts_per_ring;
  const shellScene = (l: AttireLayer, track: PosedRigTrack, tick: number): FrameScene => {
    const b = new FrameSceneBuilder(0, 0);
    appendShell(b, preset, l, params, trunk, loftRings(preset, trunk, track, tick), track, tick);
    return b.finish();
  };
  const vert = (sc: FrameScene, i: number): [number, number, number] => [sc.positions[i * 3], sc.positions[i * 3 + 1], sc.positions[i * 3 + 2]];

  it('stands exactly its offset (>= 0.75 texel) off every body ring it covers, at rest and in the worst torture pose', () => {
    const torture = poseTrack(preset, tortureClip(preset));
    for (const [track, tick] of [[rest, 0], [torture, torture.key_ticks[23]], [torture, torture.key_ticks[13]]] as [PosedRigTrack, number][]) {
      const rings = loftRings(preset, trunk, track, tick).filter((r) => r.kind !== RING_KIND.cap && r.u >= -1e-9 && r.u <= layer.u_range![1] + 1e-9);
      const sc = shellScene(layer, track, tick);
      expect(sc.positions.length / 3).toBe((params.skirt_rings + rings.length) * n);
      let least = Infinity;
      // Every covered ring but the top one, which tapers onto the body to close the shell.
      for (let i = 0; i + 1 < rings.length; i++) {
        for (let k = 0; k < n; k++) {
          const v = vert(sc, (params.skirt_rings + i) * n + k);
          const p = rings[i].pts[k];
          least = Math.min(least, Math.hypot(v[0] - p[0], v[1] - p[1], v[2] - p[2]));
        }
      }
      expect(least).toBeGreaterThanOrEqual(SHELL_MIN_OFFSET_TEXELS * mpt - 1e-9);
      expect(least).toBeCloseTo(layer.offset_texels! * mpt, 9);
    }
  });

  it('is flagged as a double-sided shell in the trunk occlusion group, so it never inks against the body it covers', () => {
    const sc = shellScene(layer, rest, 0);
    expect(validateFrameScene(sc)).toEqual([]);
    for (let t = 0; t < sc.triPartId.length; t++) {
      expect(sc.triFlags[t] & TRI_FLAG.shell).toBeTruthy();
      expect(sc.triFlags[t] & TRI_FLAG.double_sided).toBeTruthy();
      expect(sc.triOcclusionGroup[t]).toBe(OCCLUSION_GROUP.trunk);
      expect(sc.triPartId[t]).toBe(PART.shell);
      expect(sc.triPartClass[t]).toBe(PART_CLASS.attire);
    }
  });

  it('culls the body faces it covers; NEGATIVE: with culling off they are all still there', () => {
    const rings = loftRings(preset, trunk, rest, 0);
    const count = (shade?: ReturnType<typeof attireShader>): number => {
      const b = new FrameSceneBuilder(0, 0);
      appendLoft(b, trunk, rings, shade);
      return b.finish().triPartId.length;
    };
    const all = count();
    const culled = count(attireShader(preset));
    const kept = count(attireShader(preset, { cullUnderShells: false }));
    expect(kept).toBe(all);
    expect(culled).toBeLessThan(all);
    // Exactly the quads under the shell are gone: two triangles each.
    const top = shellTopU(preset, layer, trunk);
    let covered = 0;
    const body = rings.filter((r) => r.kind !== RING_KIND.cap);
    for (let i = 0; i + 1 < body.length; i++) if ((body[i].u + body[i + 1].u) / 2 < top - 1e-9) covered += n;
    expect(all - culled).toBe(covered * 2);
    expect(covered).toBeGreaterThan(5 * n);
    // The head and the neck above the collar are never culled, and caps never are.
    expect(shellCovers(preset, { tube: trunk, u: 0.99, theta_deg: 90, bone: 'Head', material: 0, cap: false })).toBe(false);
    expect(shellCovers(preset, { tube: trunk, u: 0.2, theta_deg: 90, bone: 'Spine', material: 0, cap: false })).toBe(true);
    expect(shellCovers(preset, { tube: trunk, u: 0.2, theta_deg: 90, bone: 'Spine', material: 0, cap: true })).toBe(false);
    const arm = preset.tubes.find((t) => t.id === 'arm_l')!;
    expect(shellCovers(preset, { tube: arm, u: 0.2, theta_deg: 90, bone: 'LeftUpperArm', material: 0, cap: false })).toBe(false);
  });

  it('whole character: the trunk under the tunic is gone, the shell is there, nothing else changes', () => {
    const dressed = body(preset, rest, 0, { noAnchors: true });
    const bare = body(preset, rest, 0, { bare: true, noAnchors: true });
    const torso = (sc: FrameScene): number => trisOf(sc, (t) => (sc.triPartId[t] === PART.torso || sc.triPartId[t] === PART.head) && !(sc.triFlags[t] & TRI_FLAG.shell));
    expect(torso(dressed)).toBeLessThan(torso(bare));
    expect(trisOf(dressed, (t) => sc_is_shell(dressed, t))).toBeGreaterThan(0);
    expect(trisOf(bare, (t) => sc_is_shell(bare, t))).toBe(0);
    const limbs = (sc: FrameScene): number => trisOf(sc, (t) => sc.triPartId[t] >= PART.arm_l && sc.triPartId[t] <= PART.foot_r);
    expect(limbs(dressed)).toBe(limbs(bare));
    expect(validateFrameScene(dressed)).toEqual([]);
  });

  it('has a deterministic ragged hem: same seed same tatters, another seed other tatters, at least 2 px of swing', () => {
    const hem = (sc: FrameScene): number[] => Array.from({ length: n }, (_, k) => vert(sc, k)[1]);
    const a = shellScene(layer, rest, 0);
    const again = shellScene(layer, rest, 0);
    expect(Array.from(again.positions)).toEqual(Array.from(a.positions));
    const other = shellScene({ ...layer, seed: (layer.seed ?? 0) + 1 }, rest, 0);
    expect(hem(other)).not.toEqual(hem(a));
    const flat = shellScene({ ...layer, hem_noise_px: 0 }, rest, 0);
    const swing = hem(a).map((y, k) => y - hem(flat)[k]);
    const spread = Math.max(...swing) - Math.min(...swing);
    expect(layer.hem_noise_px!).toBeGreaterThanOrEqual(HEM_MIN_NOISE_PX);
    expect(spread).toBeGreaterThanOrEqual(HEM_MIN_NOISE_PX * mpt * 0.8);
    expect(spread).toBeLessThanOrEqual(layer.hem_noise_px! * mpt * 1.2);
    // Only the hem ring is ragged: the rings above it hang straight.
    for (let i = n; i < a.positions.length / 3; i++) for (let c = 0; c < 3; c++) expect(a.positions[i * 3 + c]).toBe(flat.positions[i * 3 + c]);
  });

  it('hem profile: in range, two deep tears, never flat for three vertices running', () => {
    for (const seed of [1, 7, 41, 67, 1234567]) {
      const h = hemProfile(14, seed);
      expect(h).toEqual(hemProfile(14, seed));
      expect(h).toHaveLength(14);
      for (const v of h) {
        expect(v).toBeGreaterThanOrEqual(-1);
        expect(v).toBeLessThanOrEqual(1);
      }
      expect(h.filter((v) => v === -1).length).toBeGreaterThanOrEqual(2);
      let flatRun = 0;
      for (let k = 2; k < 14; k++) if (Math.abs(h[k] - h[k - 1]) < 0.05 && Math.abs(h[k - 1] - h[k - 2]) < 0.05) flatRun++;
      expect(flatRun, `seed ${seed}`).toBe(0);
    }
    expect(hemProfile(14, 41)).not.toEqual(hemProfile(14, 42));
  });

  it('drapes over the limb as lofted, not over the slimmer cloth capsule', () => {
    for (const c of preset.capsules.filter((x) => x.id.startsWith('thigh') || x.id.startsWith('shin'))) {
      const r = drapeRadius(preset, c.bone, c.radius);
      expect(r).toBeGreaterThanOrEqual(c.radius);
      const widest = Math.max(...preset.tubes.flatMap((t) => t.rings.filter((ring) => ring.bone === c.bone).map((ring) => Math.max(ring.rx, ring.rz))));
      expect(r).toBe(Math.max(c.radius, widest));
    }
    // The thigh loft is wider than its capsule: draping over the capsule alone let it show through.
    const thigh = preset.capsules.find((c) => c.id === 'thigh_l')!;
    expect(drapeRadius(preset, thigh.bone, thigh.radius)).toBeGreaterThan(thigh.radius);
    expect(drapeRadius(preset, 'NoSuchBone', 0.03)).toBe(0.03);
  });

  it('drapes its skirt over the thighs instead of passing through a raised leg', () => {
    const torture = poseTrack(preset, tortureClip(preset));
    const tick = torture.key_ticks[5]; // high_kick_110
    const sc = shellScene(layer, torture, tick);
    const caps = preset.capsules.filter((c) => params.drape_over.includes(c.id));
    expect(caps.length).toBe(2);
    const off = layer.offset_texels! * mpt;
    for (let i = 0; i < params.skirt_rings * n; i++) {
      const v = vert(sc, i);
      for (const c of caps) {
        const bi = torture.bones.indexOf(c.bone);
        const o = (tick * torture.bones.length + bi) * 3;
        const q = (tick * torture.bones.length + bi) * 4;
        const rot: [number, number, number, number] = [torture.rot[q], torture.rot[q + 1], torture.rot[q + 2], torture.rot[q + 3]];
        const w = (p: readonly number[]): number[] => {
          // q * p * q^-1
          const [x, y, z, s] = rot;
          const tx = 2 * (y * p[2] - z * p[1]), ty = 2 * (z * p[0] - x * p[2]), tz = 2 * (x * p[1] - y * p[0]);
          return [torture.pos[o] + p[0] + s * tx + (y * tz - z * ty), torture.pos[o + 1] + p[1] + s * ty + (z * tx - x * tz), torture.pos[o + 2] + p[2] + s * tz + (x * ty - y * tx)];
        };
        const a = w(c.a), b = w(c.b);
        const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const l2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
        let f = ((v[0] - a[0]) * ab[0] + (v[1] - a[1]) * ab[1] + (v[2] - a[2]) * ab[2]) / l2;
        f = f < 0 ? 0 : f > 1 ? 1 : f;
        const d = Math.hypot(v[0] - a[0] - ab[0] * f, v[1] - a[1] - ab[1] * f, v[2] - a[2] - ab[2] * f);
        // The other thigh may push a vertex after this one did, so allow a texel of give.
        expect(d, `skirt vertex ${i} against ${c.id}`).toBeGreaterThanOrEqual(c.radius + off - mpt);
      }
    }
  });
});

function sc_is_shell(sc: FrameScene, t: number): boolean {
  return (sc.triFlags[t] & TRI_FLAG.shell) !== 0;
}

describe('Hair B', () => {
  const hair = castExtras(preset.id).attachments.filter((a) => a.part_id === PART.hair);

  it('is a scalp cap plus seeded clumps, all riding the Head bone in the hair occlusion group', () => {
    expect(hair.map((a) => a.id)).toEqual(['hair_scalp', ...Array.from({ length: 10 }, (_, i) => `hair_clump_${i}`)]);
    for (const a of hair) {
      expect(a.bone).toBe('Head');
      expect(a.occlusion_group).toBe(OCCLUSION_GROUP.hair);
      expect(a.part_class).toBe(PART_CLASS.hair);
      expect(RAMP_SPECS.hero.ramps[a.material].name).toBe('hair');
    }
    expect(hair[0].shape).toBe('ellipsoid');
    expect(hair.slice(1).every((a) => a.shape === 'cone')).toBe(true);
    // Deterministic: a second build of the preset gives the same clumps.
    expect(JSON.stringify(castExtras('hero_vagabond').attachments)).toBe(JSON.stringify(hair.concat(castExtras('hero_vagabond').attachments.filter((a) => a.part_id !== PART.hair))));
    // Every attachment has its contract layer.
    for (const a of hair) expect(preset.layers.some((l) => l.kind === 'attachment' && l.id === a.id && l.bone === 'Head')).toBe(true);
  });

  it('covers the whole crown: no camera sees bare scalp on top of the head (REGRESSION: bald crown)', () => {
    const sc = body(preset, rest, 0, { noAnchors: true });
    const rows = renderRows(sc, preset, [96, 96]);
    const cam = standardCamera(96, 96, mpt);
    const ramps = RAMP_SPECS.hero;
    const hairMat = ramps.ramps.findIndex((r) => r.name === 'hair');
    const skinMat = ramps.ramps.findIndex((r) => r.name === 'skin');
    const inRamp = (idx: number, m: number): boolean => ramps.ramps[m].indices.includes(idx);
    rows.forEach((cell, row) => {
      // Topmost row of the figure that carries any fill: it must be hair, and so must the two rows under it.
      let seen = 0;
      for (let y = 0; y < cam.cell_h && seen < 3; y++) {
        let hairN = 0, skinN = 0;
        for (let x = 0; x < cam.cell_w; x++) {
          const i = cell.index[y * cam.cell_w + x];
          if (inRamp(i, hairMat)) hairN++;
          if (inRamp(i, skinMat)) skinN++;
        }
        if (hairN + skinN === 0) continue;
        seen++;
        expect(skinN, `row ${row} y ${y}`).toBe(0);
        expect(hairN, `row ${row} y ${y}`).toBeGreaterThan(0);
      }
      expect(seen).toBe(3);
    });
  });

  it('NEGATIVE: with the scalp cap sunk to where the first draft had it, the crown shows skin', () => {
    const extras = structuredClone(castExtras(preset.id));
    const scalp = extras.attachments.find((a) => a.id === 'hair_scalp')!;
    scalp.pos = [scalp.pos[0], scalp.pos[1] - 0.06, scalp.pos[2] - 0.03];
    scalp.size = [scalp.size[0] * 0.8, scalp.size[1] * 0.7, scalp.size[2] * 0.8];
    extras.attachments = extras.attachments.filter((a) => a.id === 'hair_scalp');
    const sc = body(preset, rest, 0, { noAnchors: true, extras });
    const rows = renderRows(sc, preset, [96, 96]);
    const ramps = RAMP_SPECS.hero;
    const skinMat = ramps.ramps.findIndex((r) => r.name === 'skin');
    const hairMat = ramps.ramps.findIndex((r) => r.name === 'hair');
    let bald = 0;
    rows.forEach((cell) => {
      for (let y = 0; y < 96; y++) {
        let hairN = 0, skinN = 0;
        for (let x = 0; x < 96; x++) {
          const i = cell.index[y * 96 + x];
          if (ramps.ramps[hairMat].indices.includes(i)) hairN++;
          if (ramps.ramps[skinMat].indices.includes(i)) skinN++;
        }
        if (hairN + skinN === 0) continue;
        if (skinN > 0) bald++;
        break;
      }
    });
    expect(bald).toBeGreaterThan(0);
  });
});

describe('surface-attached, visibility-tested anatomy strokes', () => {
  const lift = 0.35 * mpt;

  it('ride the deforming loft surface: pinned at their (u, theta) through a spine fold', () => {
    const torture = poseTrack(preset, tortureClip(preset));
    const only = structuredClone(preset);
    only.layers = [];
    only.strokes = only.strokes.filter((s) => s.id === 'pec_l');
    const s = only.strokes[0];
    for (const [track, tick] of [[rest, 0], [torture, torture.key_ticks[13]]] as [PosedRigTrack, number][]) {
      const sc = body(only, track, tick, { noAnchors: true, extras: { shells: [], attachments: [], glows: [], shape: castExtras(preset.id).shape } });
      expect(sc.strokeFlags.length).toBe(s.points.length - 1);
      const rings = loftRings(only, trunk, track, tick);
      for (let i = 0; i + 1 < s.points.length; i++) {
        const a = surfacePoint(trunk, rings, s.points[i].u, s.points[i].theta_deg, lift).p;
        for (let c = 0; c < 3; c++) expect(sc.strokeEnds[i * 6 + c]).toBeCloseTo(a[c], 12);
        expect(sc.strokeFlags[i] & STROKE_FLAG.depth_test).toBeTruthy();
        // On the surface: within the lift of the un-lifted surface point.
        const on = surfacePoint(trunk, rings, s.points[i].u, s.points[i].theta_deg, 0).p;
        expect(Math.hypot(a[0] - on[0], a[1] - on[1], a[2] - on[2])).toBeCloseTo(lift, 12);
      }
    }
    // The fold really moved it.
    const r0 = surfacePoint(trunk, loftRings(only, trunk, rest, 0), s.points[0].u, s.points[0].theta_deg, 0).p;
    const r1 = surfacePoint(trunk, loftRings(only, trunk, torture, torture.key_ticks[13]), s.points[0].u, s.points[0].theta_deg, 0).p;
    expect(Math.hypot(r1[0] - r0[0], r1[1] - r0[1], r1[2] - r0[2])).toBeGreaterThan(0.05);
  });

  it('a line drawn where the tunic covers the body rides on the tunic, not under it', () => {
    const sc = body(preset, rest, 0, { noAnchors: true });
    const rings = loftRings(preset, trunk, rest, 0);
    const tunic = preset.layers.find((l) => l.id === 'tunic')!;
    const pec = preset.strokes.find((s) => s.id === 'pec_l')!;
    const first = preset.strokes.indexOf(pec);
    let seg = 0;
    for (let i = 0; i < first; i++) seg += preset.strokes[i].points.length - 1;
    const on = surfacePoint(trunk, rings, pec.points[0].u, pec.points[0].theta_deg, 0).p;
    const d = Math.hypot(sc.strokeEnds[seg * 6] - on[0], sc.strokeEnds[seg * 6 + 1] - on[1], sc.strokeEnds[seg * 6 + 2] - on[2]);
    expect(d).toBeCloseTo(lift + tunic.offset_texels! * mpt, 9);
    expect(d).toBeGreaterThan(SHELL_MIN_OFFSET_TEXELS * mpt);
  });

  it.each(['eye_l', 'eye_r', 'pec_l', 'pec_r'])('%s is drawn only for the cameras its surface faces', (id) => {
    const without = structuredClone(preset);
    without.strokes = [];
    const withIt = structuredClone(preset);
    withIt.strokes = withIt.strokes.filter((s) => s.id === id);
    const stroke = withIt.strokes[0];
    const a = renderRows(body(without, rest, 0, { noAnchors: true }), preset, [96, 96]);
    const b = renderRows(body(withIt, rest, 0, { noAnchors: true }), preset, [96, 96]);
    const rings = loftRings(preset, trunk, rest, 0);
    const cam = standardCamera(96, 96, mpt);
    let shown = 0, hidden = 0, shownFacing = 0;
    for (let row = 0; row < 8; row++) {
      const toward = cameraBasis(cam, row).toward;
      // Most and least camera-facing point of the stroke.
      let hi = -2, lo = 2;
      for (const p of stroke.points) {
        const nrm = surfacePoint(trunk, rings, p.u, p.theta_deg, 0).n;
        const f = nrm[0] * toward[0] + nrm[1] * toward[1] + nrm[2] * toward[2];
        hi = Math.max(hi, f);
        lo = Math.min(lo, f);
      }
      const changed = cellDiff(a[row], b[row]);
      if (hi < -0.15) {
        // Every point of the line is on the far side of the body: the depth test must hide all of it.
        expect(changed, `${id} row ${row} (facing ${hi.toFixed(2)})`).toBe(0);
        hidden++;
      }
      if (changed > 0) shown++;
      // A camera the whole line faces. (An arm or the fringe may still cover it from some of these.)
      if (changed > 0 && lo > 0.2) shownFacing++;
    }
    expect(hidden).toBeGreaterThanOrEqual(2);
    expect(shown).toBeGreaterThanOrEqual(1);
    expect(shown).toBeLessThanOrEqual(8 - hidden);
    expect(shownFacing, `${id} seen by a camera it faces`).toBeGreaterThanOrEqual(1);
  });

  it('NEGATIVE: the same eye line without the depth test shows through the back of the head', () => {
    const without = structuredClone(preset);
    without.strokes = [];
    const withIt = structuredClone(preset);
    withIt.strokes = withIt.strokes.filter((s) => s.id === 'eye_l');
    // Drawn in crimson, so it cannot hide by matching the hair it would be painted over.
    withIt.strokes[0].material = RAMP_SPECS.hero.ramps.findIndex((r) => r.name === 'scarf_crimson');
    const base = body(without, rest, 0, { noAnchors: true });
    const sc = body(withIt, rest, 0, { noAnchors: true });
    const xray: FrameScene = { ...sc, strokeFlags: sc.strokeFlags.map((f) => f & ~STROKE_FLAG.depth_test) };
    const a = renderRows(base, preset, [96, 96]);
    const tested = renderRows(sc, preset, [96, 96]);
    const seen = renderRows(xray, preset, [96, 96]);
    // Row 4 is the camera behind the character.
    expect(cellDiff(a[4], tested[4])).toBe(0);
    expect(cellDiff(a[4], seen[4])).toBeGreaterThan(0);
  });
});

describe('plate unlock preset', () => {
  const plate = CAST_PRESETS.plate_armor_set();
  const px = castExtras('plate_armor_set');

  it('is adult Hero underneath: same skeleton, same lofts, same cell, so every Hero clip plays on it', () => {
    expect(validate(RigPreset, plate)).toEqual([]);
    expect(plate.skeleton.bones).toEqual(preset.skeleton.bones);
    expect(plate.skeleton.sockets).toEqual(preset.skeleton.sockets);
    expect(plate.tubes).toEqual(preset.tubes);
    expect(plate.capsules).toEqual(preset.capsules);
    expect(plate.cell).toEqual(preset.cell);
    expect(plate.metres_per_texel).toBe(preset.metres_per_texel);
    expect(plate.ramp_spec).toBe(preset.ramp_spec);
    const a = gameplayClip('walk_unarmed', { preset });
    const b = gameplayClip('walk_unarmed', { preset: plate });
    expect(b.bones).toEqual(a.bones);
    expect(b.keys).toEqual(a.keys);
  });

  it('is a full steel set: cuirass shell with a fauld, pauldrons, helm and crest, plus painted limb plates', () => {
    const steel = RAMP_SPECS.hero.ramps.findIndex((r) => r.name === 'steel');
    const cuirass = plate.layers.find((l) => l.id === 'cuirass')!;
    expect(cuirass.kind).toBe('shell');
    expect(cuirass.material).toBe(steel);
    expect(cuirass.offset_texels!).toBeGreaterThanOrEqual(1);
    expect(cuirass.hem_noise_px ?? 0).toBe(0);
    expect(px.shells.find((s) => s.id === 'cuirass')!.skirt_m).toBeGreaterThan(0.1);
    expect(px.attachments.map((a) => a.id)).toEqual(['pauldron_l', 'pauldron_r', 'helm', 'helm_crest', 'helm_visor']);
    for (const a of px.attachments) {
      expect(a.occlusion_group).toBe(OCCLUSION_GROUP.attachment);
      expect(a.part_class).toBe(PART_CLASS.attire);
      expect(a.part_id).toBeGreaterThanOrEqual(PART.plate);
    }
    expect(px.attachments.find((a) => a.id === 'pauldron_l')!.bone).toBe('LeftUpperArm');
    expect(px.attachments.find((a) => a.id === 'pauldron_r')!.bone).toBe('RightUpperArm');
    for (const id of ['cuisses', 'greaves', 'sabatons', 'vambraces', 'gauntlets']) {
      for (const side of ['l', 'r']) {
        const l = plate.layers.find((x) => x.id.startsWith(`${id}_`) && x.id.endsWith(`_${side}`));
        expect(l, `${id} ${side}`).toBeDefined();
        expect(l!.material).toBe(steel);
      }
    }
    // No hair under the helm.
    expect(px.attachments.some((a) => a.part_id === PART.hair)).toBe(false);
  });

  it('reads as plate from every direction: steel is the most common fill in all 8 cells', () => {
    const sc = body(plate, restTrack(plate), 0, { noAnchors: true });
    expect(validateFrameScene(sc)).toEqual([]);
    const ramps = RAMP_SPECS.hero.ramps;
    const steel = ramps.findIndex((r) => r.name === 'steel');
    const skin = ramps.findIndex((r) => r.name === 'skin');
    renderRows(sc, plate, [96, 96]).forEach((cell, row) => {
      let nSteel = 0, nSkin = 0, filled = 0;
      for (const i of cell.index) {
        if (ramps[steel].indices.includes(i)) nSteel++;
        if (ramps[skin].indices.includes(i)) nSkin++;
        if (ramps.some((r) => r.indices.includes(i))) filled++;
      }
      expect(nSteel / filled, `row ${row}`).toBeGreaterThan(0.5);
      expect(nSkin / filled, `row ${row}`).toBeLessThan(0.08);
    });
  });
});
