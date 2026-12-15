import { describe, expect, it } from 'vitest';
import {
  ExportManifest,
  FrameSceneBuilder,
  LIGHT_SWEEP,
  OCCLUSION_GROUP,
  PALETTES,
  PART_CLASS,
  RAMP_SPECS,
  STROKE_FLAG,
  TRI_FLAG,
  EMISSION_KIND,
  decodePng,
  materialId,
  standardCamera,
  validate,
  type FrameScene,
  type TriAttrs,
} from '@sakugra/contracts';
import { SAKUGRA_PIXEL, KIND, TRANSPARENT, decideStrokeModes, exportSheet, renderCell, type CellResult, type SheetJob } from '../src/index.ts';

const cam = standardCamera(96);
const look = SAKUGRA_PIXEL;
const ramps = RAMP_SPECS.hero;
const M = (name: string): number => materialId(ramps, name);
const W = 96;
const none = new Map<number, 'mesh' | 'stroke'>();

const attrs = (partId: number, group: number, material: string, over: Partial<TriAttrs> = {}): TriAttrs => ({
  partId,
  occlusionGroup: group,
  materialId: M(material),
  layerPriority: 1,
  partClass: PART_CLASS.trunk,
  flags: TRI_FLAG.double_sided,
  ...over,
});

/** Axis-aligned quad facing +Z at depth z. */
function quad(b: FrameSceneBuilder, x0: number, y0: number, x1: number, y1: number, z: number, at: TriAttrs, n: [number, number, number] = [0, 0, 1]): void {
  const v = [b.vertex([x0, y0, z], n), b.vertex([x1, y0, z], n), b.vertex([x1, y1, z], n), b.vertex([x0, y1, z], n)];
  b.quad(v[0], v[1], v[2], v[3], at);
}
function scene(build: (b: FrameSceneBuilder) => void): FrameScene {
  const b = new FrameSceneBuilder(0, 0);
  build(b);
  return b.finish();
}
const count = (c: CellResult, k: number): number => c.kind.reduce((n, v) => n + (v === k ? 1 : 0), 0);
function orphans(c: CellResult): number {
  let n = 0;
  for (let y = 0; y < c.h; y++) {
    for (let x = 0; x < c.w; x++) {
      const k = y * c.w + x;
      if (c.index[k] === TRANSPARENT || c.kind[k] === KIND.stroke || c.kind[k] === KIND.glow_stroke) continue;
      let same = false;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && x + dx >= 0 && x + dx < c.w && y + dy >= 0 && y + dy < c.h && c.index[k + dy * c.w + dx] === c.index[k]) same = true;
      if (!same) n++;
    }
  }
  return n;
}

describe('rasterizer and priority resolve', () => {
  const body = scene((b) => quad(b, -0.5, 0.4, 0.5, 1.4, 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal')));

  it('covers a 1 m quad with the texel count the projection law predicts, and nothing in the cell border', () => {
    const c = renderCell(body, cam, 0, look, ramps, none);
    const side = 1 / cam.metres_per_texel;
    expect(Math.abs(count(c, KIND.mesh) - side * side)).toBeLessThan(2 * side);
    for (let i = 0; i < W; i++) for (const k of [i, (W - 1) * W + i, i * W, i * W + W - 1]) expect(c.index[k]).toBe(TRANSPARENT);
    const onRamp = new Set([...ramps.ramps[M('tunic_charcoal')].indices, ramps.outline]);
    for (let k = 0; k < W * W; k++) if (c.index[k] !== TRANSPARENT) expect(onRamp.has(c.index[k])).toBe(true);
    expect(count(c, KIND.outline)).toBeGreaterThan(4 * side - 8);
  });

  it('is deterministic: two renders give identical buffers', () => {
    const a = renderCell(body, cam, 3, look, ramps, none);
    const b = renderCell(body, cam, 3, look, ramps, none);
    expect(Buffer.from(a.index).equals(Buffer.from(b.index))).toBe(true);
    expect(Buffer.from(a.normal).equals(Buffer.from(b.normal))).toBe(true);
    expect(Buffer.from(a.emission).equals(Buffer.from(b.emission))).toBe(true);
  });

  it('top-left rule: two quads sharing an edge cover exactly what one merged quad covers', () => {
    const merged = renderCell(body, cam, 0, look, ramps, none);
    for (const split of [-0.21, 0.0, 0.137, 0.3333]) {
      const two = renderCell(
        scene((b) => {
          quad(b, -0.5, 0.4, split, 1.4, 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
          quad(b, split, 0.4, 0.5, 1.4, 0, attrs(2, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
        }),
        cam,
        0,
        look,
        ramps,
        none,
      );
      expect(count(two, KIND.mesh)).toBe(count(merged, KIND.mesh));
      expect(count(two, KIND.ink)).toBe(0);
    }
  });

  it('a small high-weight part wins its texel over a large low-weight part (class weights)', () => {
    // a hand covering about 45% of a texel row in front of the trunk
    const sc = (cls: number): FrameScene =>
      scene((b) => {
        quad(b, -0.5, 0.4, 0.5, 1.4, 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
        quad(b, 0, 0.9, 0.0117, 1.0, 0.05, attrs(2, OCCLUSION_GROUP.trunk, 'skin', { partClass: cls }));
      });
    const asHand = renderCell(sc(PART_CLASS.hand), cam, 0, look, ramps, none);
    const asTrunk = renderCell(sc(PART_CLASS.trunk), cam, 0, look, ramps, none);
    const owned = (c: CellResult): number => c.part.reduce((n, v) => n + (v === 2 ? 1 : 0), 0);
    expect(owned(asHand)).toBeGreaterThan(owned(asTrunk));
    expect(owned(asTrunk)).toBe(0);
  });
});

describe('occlusion ink, orphans and strokes', () => {
  it('inks the farther part only where two different occlusion groups overlap', () => {
    const sc = (g: number): FrameScene =>
      scene((b) => {
        quad(b, -0.5, 0.4, 0.5, 1.4, 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
        quad(b, -0.15, 0.6, 0.15, 1.2, 0.2, attrs(2, g, 'leather'));
      });
    const arm = renderCell(sc(OCCLUSION_GROUP.arm_l), cam, 0, look, ramps, none);
    expect(arm.inkPairs['1-2']).toBeGreaterThan(40);
    expect(Object.keys(arm.inkPairs)).toEqual(['1-2']);
    for (let k = 0; k < W * W; k++) if (arm.kind[k] === KIND.ink) expect(arm.part[k]).toBe(1);
    const same = renderCell(sc(OCCLUSION_GROUP.trunk), cam, 0, look, ramps, none);
    expect(same.inkPairs).toEqual({});
    expect(count(same, KIND.ink)).toBe(0);
  });

  it('leaves no single-texel colour island, even when a part is one texel big', () => {
    for (const dir of [0, 1, 2, 5]) {
      const c = renderCell(
        scene((b) => {
          quad(b, -0.5, 0.4, 0.5, 1.4, 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
          quad(b, 0.0, 0.9, 0.03, 0.93, 0.02, attrs(2, OCCLUSION_GROUP.trunk, 'skin', { partClass: PART_CLASS.hand }));
          quad(b, -0.3, 1.1, -0.27, 1.13, 0.02, attrs(3, OCCLUSION_GROUP.arm_l, 'scarf_crimson', { partClass: PART_CLASS.scarf }));
        }),
        cam,
        dir,
        look,
        ramps,
        none,
      );
      expect(orphans(c)).toBe(0);
    }
  });

  it('draws an emissive stroke as flagged glow texels, hides it behind nearer geometry, and fills the emission sheet', () => {
    const blade = (z: number): FrameScene =>
      scene((b) => {
        quad(b, -0.2, 0.4, 0.2, 1.4, 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
        b.stroke([-0.6, 0.9, z], [0.6, 0.9, z], { ...attrs(9, OCCLUSION_GROUP.weapon, 'moon_silver', { partClass: PART_CLASS.weapon, flags: STROKE_FLAG.depth_test | STROKE_FLAG.emissive }), widthPx: 1 });
        b.emission(EMISSION_KIND.core_segment, [-0.6, 0.9, z], [0.6, 0.9, z], 1, 2.5, 0.9, M('moon_silver'));
      });
    const front = renderCell(blade(0.3), cam, 0, look, ramps, none);
    const behind = renderCell(blade(-0.3), cam, 0, look, ramps, none);
    const glow = (c: CellResult): number => count(c, KIND.glow_stroke);
    const lit = (c: CellResult): number => c.emission.reduce((n, v) => n + (v !== TRANSPARENT ? 1 : 0), 0);
    expect(glow(front)).toBeGreaterThan(40);
    expect(glow(behind)).toBeLessThan(glow(front) - 10);
    expect(lit(front)).toBeGreaterThan(glow(front));
    expect(lit(behind)).toBeLessThan(lit(front));
    // the silver core is the brightest moon_silver index
    const ramp = ramps.ramps[M('moon_silver')].indices;
    for (let k = 0; k < W * W; k++) if (front.kind[k] === KIND.glow_stroke) expect(front.index[k]).toBe(ramp[ramp.length - 1]);
  });

  it('switches a thin ribbon to its stroke twin when it projects under 1.5 px, per direction', () => {
    const ribbon = scene((b) => {
      // 8 cm wide ribbon in the XY plane: 3 px wide face-on, edge-on from the side
      quad(b, -0.04, 0.6, 0.04, 1.2, 0, attrs(5, OCCLUSION_GROUP.cloth, 'scarf_crimson', { partClass: PART_CLASS.scarf, switchGroup: 1 }));
      b.stroke([0, 0.6, 0], [0, 1.2, 0], { ...attrs(5, OCCLUSION_GROUP.cloth, 'scarf_crimson', { partClass: PART_CLASS.scarf, switchGroup: 1, flags: STROKE_FLAG.depth_test }), widthPx: 1 });
    });
    expect(decideStrokeModes([ribbon], cam, 0).get(1)).toBe('mesh');
    expect(decideStrokeModes([ribbon], cam, 2).get(1)).toBe('stroke');
    const faceOn = renderCell(ribbon, cam, 0, look, ramps, decideStrokeModes([ribbon], cam, 0));
    const edgeOn = renderCell(ribbon, cam, 2, look, ramps, decideStrokeModes([ribbon], cam, 2));
    expect(count(faceOn, KIND.mesh)).toBeGreaterThan(40);
    expect(count(faceOn, KIND.stroke)).toBe(0);
    expect(count(edgeOn, KIND.mesh)).toBe(0);
    expect(count(edgeOn, KIND.stroke)).toBeGreaterThan(15);
  });
});

describe('normal map', () => {
  it('encodes Godot axes: a surface tilted to screen-right has R > 128, tilted up has G > 128', () => {
    const tilt = (n: [number, number, number]): CellResult => renderCell(scene((b) => quad(b, -0.5, 0.4, 0.5, 1.4, 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'), n)), cam, 0, look, ramps, none);
    const mid = 48 * W + 48;
    const flat = tilt([0, 0, 1]);
    expect([flat.normal[mid * 3], flat.normal[mid * 3 + 1], flat.normal[mid * 3 + 2]]).toEqual([128, 128, 255]);
    const right = tilt([0.6, 0, 0.8]);
    expect(right.normal[mid * 3]).toBe(Math.floor(255 * (0.6 * 0.5 + 0.5) + 0.5));
    expect(right.normal[mid * 3 + 1]).toBe(128);
    const up = tilt([0, 0.6, 0.8]);
    expect(up.normal[mid * 3 + 1]).toBe(Math.floor(255 * (0.6 * 0.5 + 0.5) + 0.5));
    expect(up.normal[mid * 3]).toBe(128);
  });

  it('removes confetti: a one-texel part with a wild normal is never lit or shadowed alone', () => {
    const c = renderCell(
      scene((b) => {
        quad(b, -0.5, 0.4, 0.5, 1.4, 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'));
        quad(b, 0.0, 0.9, 0.03, 0.93, 0.02, attrs(2, OCCLUSION_GROUP.trunk, 'skin', { partClass: PART_CLASS.hand }), [-0.95, 0, 0.3]);
      }),
      cam,
      0,
      look,
      ramps,
      none,
    );
    expect(c.part.includes(2)).toBe(true);
    const norm = 1 / Math.sqrt(1 + LIGHT_SWEEP.light_z ** 2);
    let islands = 0;
    for (let a = 0; a < 16; a++) {
      const L = [LIGHT_SWEEP.cos[a] * norm, LIGHT_SWEEP.cos[(a + 12) % 16] * norm, LIGHT_SWEEP.light_z * norm];
      const lit = (k: number): number => {
        const [r, g, bl] = [c.normal[k * 3], c.normal[k * 3 + 1], c.normal[k * 3 + 2]];
        if (c.kind[k] === KIND.none || (r === 128 && g === 128 && bl === 255)) return -1;
        return (r / 127.5 - 1) * L[0] + (g / 127.5 - 1) * L[1] + (bl / 127.5 - 1) * L[2] > LIGHT_SWEEP.lit_threshold ? 1 : 0;
      };
      for (let y = 1; y < W - 1; y++) {
        for (let x = 1; x < W - 1; x++) {
          const s = lit(y * W + x);
          if (s < 0) continue;
          let peers = 0;
          let same = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const q = lit((y + dy) * W + x + dx);
            if (q < 0) continue;
            peers++;
            if (q === s) same++;
          }
          if (peers >= 3 && same === 0) islands++;
        }
      }
    }
    expect(islands).toBe(0);
  });
});

describe('sheet export', () => {
  it('writes an 8-row sheet set with a valid manifest whose hashes match the files', () => {
    const scenes = [0, 0.05].map((dx) => scene((b) => quad(b, -0.3 + dx, 0.4, 0.3 + dx, 1.4, 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'))));
    const job: SheetJob = {
      character: 'test_box',
      anim: 'slide',
      weapon: null,
      camera: cam,
      look,
      palette: PALETTES.hero,
      ramps,
      scenes,
      fps: 8,
      loop: true,
      base_tick_ms: 5,
      rel_durations: [1, 1],
      key_flags: scenes.map(() => ({ contact_l: true, contact_r: true, hit: false, smear: false })),
      seed: 0,
    };
    const exp = exportSheet(job);
    expect(validate(ExportManifest, exp.manifest)).toEqual([]);
    expect(Object.keys(exp.files).sort()).toEqual(['manifest.json', 'slide.png', 'slide_n.png']);
    expect(exp.manifest.files.emission).toBeNull();
    const d = decodePng(exp.files['slide.png']);
    const n = decodePng(exp.files['slide_n.png']);
    expect([d.width, d.height, n.width, n.height]).toEqual([192, 768, 192, 768]);
    for (let k = 0; k < d.width * d.height; k++) {
      expect(d.rgba[k * 4 + 3] === 0 || d.rgba[k * 4 + 3] === 255).toBe(true);
      if (n.rgba[k * 4 + 3] !== d.rgba[k * 4 + 3]) throw new Error(`normal mask differs at ${k}`);
    }
    expect(exportSheet(job).manifest.files.diffuse.sha256).toBe(exp.manifest.files.diffuse.sha256);
  });
});
