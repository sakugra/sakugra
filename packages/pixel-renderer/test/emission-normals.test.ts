/**
 * M4: the living-light emission layer (`<anim>_e.png`) and the Godot normal map (`<anim>_n.png`).
 */
import { describe, expect, it } from 'vitest';
import { EMISSION_KIND, OCCLUSION_GROUP, PALETTES, RAMP_SPECS, STROKE_FLAG, Xoshiro128, standardCamera, type FrameScene, type LookSpec } from '@sakugra/contracts';
import { SAKUGRA_PIXEL, KIND, LOOKS, RULE, TRANSPARENT, confettiIslands, decideStrokeModes, normalProblems, orphanTexels, renderCell, renderSheet, type CellResult } from '../src/index.ts';
import { attrs, capsuleWalk, mat, quad, scene, sphere, statue, walkJob } from './scenes.ts';

const cam = standardCamera(96);
const m = cam.metres_per_texel;
const look = SAKUGRA_PIXEL;
const G = RAMP_SPECS.hero;
const none = new Map<number, 'mesh' | 'stroke'>();
const W = 96;
const X = (tx: number): number => (tx - 48) * m;
const Y = (ty: number): number => (80 - ty) * m;
const at = (x: number, y: number): number => y * W + x;
const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const silver = G.ramps[mat('moon_silver')].indices;
const gold = G.ramps[mat('heaven_gold')].indices;

describe('through-glow: an emitter is never fully dark', () => {
  // A 20 x 30 texel wall in front (z = +0.2) of a vertical blade core 16 texels long (z = 0).
  const wall = (b: Parameters<Parameters<typeof scene>[0]>[0]): void => quad(b, X(38), Y(60), X(58), Y(30), 0.2, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
  const blade = (b: Parameters<Parameters<typeof scene>[0]>[0], x = 48): void => b.emission(EMISSION_KIND.core_segment, [X(x + 0.5), Y(52.5), 0], [X(x + 0.5), Y(36.5), 0], 1, 0, 1, mat('moon_silver'));
  const lit = (c: CellResult): number[] => [...c.emission.keys()].filter((k) => c.emission[k] !== TRANSPARENT);

  it('a core fully hidden by a mesh shows through as a checker dither in the darkest ramp step', () => {
    const c = renderCell(scene((b) => { wall(b); blade(b); }), cam, 0, look, G, none);
    expect(c.throughGlow).toBe(true);
    const on = lit(c);
    expect(on.length).toBeGreaterThanOrEqual(8); // 17 core texels, every other one
    expect(on.length).toBeLessThanOrEqual(9);
    for (const k of on) {
      expect(c.emission[k]).toBe(silver[0]);
      expect(k % W).toBe(48);
      expect(((k % W) + Math.floor(k / W)) & 1).toBe(0);
      expect(Math.floor(k / W)).toBeGreaterThanOrEqual(36);
      expect(Math.floor(k / W)).toBeLessThanOrEqual(52);
    }
    // The diffuse layer is untouched: the wall is still the wall.
    const plain = renderCell(scene((b) => wall(b)), cam, 0, look, G, none);
    expect([...c.index]).toEqual([...plain.index]);
  });

  it('does not run when any part of the core is visible, or when the scene has no emitter', () => {
    // Blade half out from behind the wall's right edge: only the visible texels glow, at full core brightness.
    const half = renderCell(scene((b) => { wall(b); b.emission(EMISSION_KIND.core_segment, [X(52.5), Y(45.5), 0], [X(64.5), Y(45.5), 0], 1, 0, 1, mat('moon_silver')); }), cam, 0, look, G, none);
    expect(half.throughGlow).toBeUndefined();
    const on = lit(half);
    expect(on.length).toBeGreaterThan(0);
    for (const k of on) {
      expect(half.emission[k]).toBe(silver[silver.length - 1]);
      expect(k % W).toBeGreaterThanOrEqual(58);
    }
    const bare = renderCell(scene((b) => wall(b)), cam, 0, look, G, none);
    expect(bare.throughGlow).toBeUndefined();
    expect(lit(bare).length).toBe(0);
    // Unhidden blade: the Stage 1 result, no dither.
    const open = renderCell(scene((b) => blade(b)), cam, 0, look, G, none);
    expect(open.throughGlow).toBeUndefined();
    for (const k of lit(open)) expect(open.emission[k]).toBe(silver[silver.length - 1]);
  });

  it('light is not hidden by the lit body it sits in: a glow at the centre of an emissive ball shows on the ball', () => {
    // A ball 5 texels in radius with a point glow at its centre, halo radius 3 (inside the ball).
    const ballScene = (material: string): FrameScene => scene((b) => {
      sphere(b, [X(48.5), Y(45.5), 0], 5 * m, 8, 12, attrs(1, OCCLUSION_GROUP.weapon, material));
      b.emission(EMISSION_KIND.point_glow, [X(48.5), Y(45.5), 0], [0, 0, 0], 1, 3, 1, mat('heaven_gold'));
    });
    const litBall = renderCell(ballScene('heaven_gold'), cam, 0, look, G, none);
    expect(litBall.throughGlow).toBeUndefined();
    expect(litBall.emission[at(48, 45)]).toBe(gold[gold.length - 1]); // the core, at full brightness
    expect(lit(litBall).length).toBeGreaterThan(4);
    // NEGATIVE: the same ball in a material that is not light hides the glow; only the through-glow dither is left.
    const stone = renderCell(ballScene('tunic_charcoal'), cam, 0, look, G, none);
    expect(stone.throughGlow).toBe(true);
    expect(lit(stone).length).toBe(1);
    expect(stone.emission[lit(stone)[0]]).toBe(gold[0]);
  });

  it('a sheet lists the cells it fired in, and a hidden point glow still leaves one texel', () => {
    const sc = scene((b) => { wall(b); blade(b); });
    const job = { ...walkJob(capsuleWalk(4)), scenes: [sc, scene((b) => blade(b))], rel_durations: [1, 1], key_flags: [0, 1].map(() => ({ contact_l: false, contact_r: false, hit: false, smear: false })) };
    const sheet = renderSheet(job);
    // Column 0 is hidden from the front half of the ring (wall on the camera side); column 1 never.
    expect(sheet.occludedEmitterCells.length).toBeGreaterThan(0);
    for (const [, col] of sheet.occludedEmitterCells) expect(col).toBe(0);
    expect(sheet.occludedEmitterCells.some(([row]) => row === 0)).toBe(true);
    for (let row = 0; row < 8; row++) for (let col = 0; col < 2; col++) expect(lit(sheet.cells[row][col]).length, `row ${row} col ${col}`).toBeGreaterThan(0);
    const dot = renderCell(scene((b) => { wall(b); b.emission(EMISSION_KIND.point_glow, [X(47.5), Y(45.5), 0], [0, 0, 0], 0, 3, 1, mat('heaven_gold')); }), cam, 0, look, G, none);
    expect(dot.throughGlow).toBe(true);
    expect(lit(dot).length).toBe(1);
    expect(dot.emission[lit(dot)[0]]).toBe(gold[0]);
  });
});

describe('emission layer', () => {
  /** A point glow at texel centre (cx + 0.5, cy + 0.5), halo radius r, optional core. */
  const glow = (cx: number, cy: number, r: number, intensity = 1, core = 0, z = 0): FrameScene =>
    scene((b) => b.emission(EMISSION_KIND.point_glow, [X(cx + 0.5), Y(cy + 0.5), z], [0, 0, 0], core, r, intensity, mat('heaven_gold')));

  it('halo: a texel glows exactly when intensity x falloff beats the 4x4 Bayer threshold at its cell position', () => {
    const c = renderCell(glow(40, 40, 6), cam, 0, look, G, none);
    let on = 0;
    for (let y = 0; y < W; y++) {
      for (let x = 0; x < W; x++) {
        const dist = Math.sqrt((x - 40) * (x - 40) + (y - 40) * (y - 40));
        const f = dist > 6 ? 0 : 1 - dist / 6;
        const want = f * 16 > BAYER4[(y % 4) * 4 + (x % 4)] + 0.5;
        if ((c.emission[at(x, y)] !== TRANSPARENT) !== want) throw new Error(`halo wrong at ${x},${y}`);
        if (want) {
          on++;
          // halo steps climb the ramp toward the centre and never use the core step
          expect(c.emission[at(x, y)]).toBe(gold[Math.min(gold.length - 2, Math.floor(f * (gold.length - 1)))]);
        }
      }
    }
    expect(on).toBeGreaterThan(30);
    expect(c.index.every((i) => i === TRANSPARENT)).toBe(true); // light only: nothing on the diffuse layer
  });

  it('the Bayer pattern is locked to the cell: a 4-texel move repeats it, a 1-texel move does not slide it', () => {
    const mask = (c: CellResult, dx: number): string => {
      let s = '';
      for (let y = 30; y < 50; y++) for (let x = 30; x < 50; x++) s += c.emission[at(x + dx, y)] === TRANSPARENT ? '.' : '#';
      return s;
    };
    const a = renderCell(glow(40, 40, 6), cam, 0, look, G, none);
    expect(mask(renderCell(glow(44, 40, 6), cam, 0, look, G, none), 4)).toBe(mask(a, 0));
    expect(mask(renderCell(glow(41, 40, 6), cam, 0, look, G, none), 1)).not.toBe(mask(a, 0));
  });

  it('emission_bayer 2 uses the 2x2 matrix', () => {
    const c = renderCell(glow(40, 40, 6), cam, 0, { ...look, emission_bayer: 2 }, G, none);
    const B2 = [0, 2, 3, 1];
    for (let y = 30; y < 50; y++) {
      for (let x = 30; x < 50; x++) {
        const dist = Math.sqrt((x - 40) * (x - 40) + (y - 40) * (y - 40));
        const f = dist > 6 ? 0 : 1 - dist / 6;
        expect(c.emission[at(x, y)] !== TRANSPARENT).toBe(f * 4 > B2[(y % 2) * 2 + (x % 2)] + 0.5);
      }
    }
  });

  it('the glow thins out with distance and with intensity', () => {
    const ring = (c: CellResult, r0: number, r1: number): number => {
      let n = 0, all = 0;
      for (let y = 20; y < 60; y++) {
        for (let x = 20; x < 60; x++) {
          const d = Math.sqrt((x - 40) * (x - 40) + (y - 40) * (y - 40));
          if (d < r0 || d >= r1) continue;
          all++;
          if (c.emission[at(x, y)] !== TRANSPARENT) n++;
        }
      }
      return n / all;
    };
    const c = renderCell(glow(40, 40, 9), cam, 0, look, G, none);
    const d = [ring(c, 0, 3), ring(c, 3, 6), ring(c, 6, 9)];
    expect(d[0]).toBeGreaterThan(d[1]);
    expect(d[1]).toBeGreaterThan(d[2]);
    expect(d[2]).toBeGreaterThan(0);
    const dim = renderCell(glow(40, 40, 9, 0.5), cam, 0, look, G, none);
    expect(ring(dim, 0, 9)).toBeLessThan(ring(c, 0, 9));
  });

  it('core: a pixel-clean line in the lightest step, drawn over the halo', () => {
    const c = renderCell(
      scene((b) => b.emission(EMISSION_KIND.core_segment, [X(30.5), Y(40.5), 0], [X(50.5), Y(45.5), 0], 1, 3, 1, mat('moon_silver'))),
      cam,
      0,
      look,
      G,
      none,
    );
    let core = 0;
    for (let k = 0; k < W * W; k++) if (c.emission[k] === silver[silver.length - 1]) core++;
    expect(core).toBe(21); // max(|dx|, |dy|) + 1
    expect(c.emission[at(30, 40)]).toBe(silver[silver.length - 1]);
    expect(c.emission[at(50, 45)]).toBe(silver[silver.length - 1]);
    for (let k = 0; k < W * W; k++) if (c.emission[k] !== TRANSPARENT) expect(silver.includes(c.emission[k])).toBe(true);
  });

  it('a body in front hides the light behind it (0.5 texel bias); light in front of the body shows', () => {
    const wall = (z: number): FrameScene =>
      scene((b) => {
        quad(b, X(36), Y(50), X(48), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
        b.emission(EMISSION_KIND.point_glow, [X(48.5), Y(40.5), z], [0, 0, 0], 1, 6, 1, mat('heaven_gold'));
      });
    const onWall = (c: CellResult): number => {
      let n = 0;
      for (let y = 31; y < 49; y++) for (let x = 37; x < 48; x++) if (c.emission[at(x, y)] !== TRANSPARENT) n++;
      return n;
    };
    const offWall = (c: CellResult): number => {
      let n = 0;
      for (let y = 31; y < 49; y++) for (let x = 49; x < 58; x++) if (c.emission[at(x, y)] !== TRANSPARENT) n++;
      return n;
    };
    const behind = renderCell(wall(-3 * m), cam, 0, look, G, none);
    const front = renderCell(wall(3 * m), cam, 0, look, G, none);
    expect(onWall(behind)).toBe(0);
    expect(onWall(front)).toBeGreaterThan(8);
    expect(offWall(behind)).toBe(offWall(front));
    expect(offWall(behind)).toBeGreaterThan(8);
    expect(onWall(renderCell(wall(-0.4 * m), cam, 0, look, G, none))).toBe(onWall(front)); // inside the bias
  });

  it('the 1 px cell border stays clear even when the light sits on the edge', () => {
    for (const [cx, cy] of [[0, 40], [95, 40], [40, 0], [40, 95], [1, 1]]) {
      const c = renderCell(glow(cx, cy, 6, 1, 1), cam, 0, look, G, none);
      expect(orphanTexels(c)[1]).toBe(0);
      expect(c.emission.some((e) => e !== TRANSPARENT)).toBe(true);
    }
  });

  it('on the sheet the emission layer is palette colours with alpha 0 or 255, and exists only where a cell glows', () => {
    const w = capsuleWalk(4);
    const sheet = renderSheet(walkJob(w));
    const rgb = PALETTES.hero.colors.map((h) => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]);
    const glowRgb = new Set(G.ramps.filter((r) => r.emissive).flatMap((r) => r.indices.map((i) => rgb[i].join())));
    let lit = 0;
    for (let o = 0; o < sheet.emissionRgba.length; o += 4) {
      const a = sheet.emissionRgba[o + 3];
      if (a === 0) {
        expect(sheet.emissionRgba[o] + sheet.emissionRgba[o + 1] + sheet.emissionRgba[o + 2]).toBe(0);
        continue;
      }
      expect(a).toBe(255);
      lit++;
      if (!glowRgb.has(`${sheet.emissionRgba[o]},${sheet.emissionRgba[o + 1]},${sheet.emissionRgba[o + 2]}`)) throw new Error('emission texel is not a living-light palette colour');
    }
    expect(lit).toBeGreaterThan(200);
    expect(sheet.hasEmission).toBe(true);
    const dark = renderSheet(walkJob(w, { scenes: w.scenes.map((s) => ({ ...s, emissionKind: new Uint8Array(0), emissionMaterialId: new Uint8Array(0), emissionGeom: new Float64Array(0), emissionParams: new Float64Array(0) })) }));
    expect(dark.hasEmission).toBe(false);
  });
});

describe('normal map (Godot convention: R = +X right, G = +Y up, B toward the viewer)', () => {
  const tilted = (n: [number, number, number], part = 1): FrameScene => scene((b) => quad(b, X(30), Y(60), X(60), Y(30), 0, attrs(part, OCCLUSION_GROUP.trunk, 'skin'), n));
  const rgbAt = (c: CellResult, x: number, y: number): number[] => [...c.normal.subarray(at(x, y) * 3, at(x, y) * 3 + 3)];
  const bare: LookSpec = { ...look, outline_mode: 'none' };

  it('axes and encoding: round(255 (n / 2 + 0.5)) per channel', () => {
    expect(rgbAt(renderCell(tilted([0, 0, 1]), cam, 0, bare, G, none), 45, 45)).toEqual([128, 128, 255]);
    const right = rgbAt(renderCell(tilted([0.28, 0, 0.96]), cam, 0, bare, G, none), 45, 45);
    expect(right).toEqual([163, 128, 250]); // tilts right: red up. 255 * 0.64 + 0.5 = 163.7, 255 * 0.98 + 0.5 = 250.4
    const up = rgbAt(renderCell(tilted([0, 0.28, 0.96]), cam, 0, bare, G, none), 45, 45);
    expect(up).toEqual([128, 163, 250]); // tilts up (image y is down, green is still up)
    expect(rgbAt(renderCell(tilted([-0.6, -0.6, 0.5291502622129182]), cam, 0, bare, G, none), 45, 45).slice(0, 2)).toEqual([51, 51]);
  });

  it('the normal is in camera space: the same surface seen from the east reads as turned left', () => {
    // world normal +X; from the east (camera looking along -X) it faces the viewer
    const c = renderCell(scene((b) => {
      const n: [number, number, number] = [1, 0, 0];
      const v = [b.vertex([0, Y(60), X(60)], n), b.vertex([0, Y(60), X(30)], n), b.vertex([0, Y(30), X(30)], n), b.vertex([0, Y(30), X(60)], n)];
      b.quad(v[0], v[1], v[2], v[3], attrs(1, OCCLUSION_GROUP.trunk, 'skin'));
    }), cam, 2, bare, G, none);
    const k = c.kind.indexOf(KIND.mesh);
    expect(k).toBeGreaterThan(0);
    const mid = c.kind.lastIndexOf(KIND.mesh);
    const centre = ((k + mid) >> 1) - (((k + mid) >> 1) % W) + 48;
    expect([...c.normal.subarray(centre * 3, centre * 3 + 3)]).toEqual([128, 128, 255]);
  });

  it('ink, outline, stroke and empty texels are exactly neutral (128, 128, 255); mesh texels carry the surface', () => {
    const sc = statue(G, 0.4);
    for (let dir = 0; dir < 8; dir++) {
      const c = renderCell(sc, cam, dir, look, G, decideStrokeModes([sc], cam, dir));
      const seen = new Set<number>();
      for (let k = 0; k < W * W; k++) {
        seen.add(c.kind[k]);
        if (c.kind[k] === KIND.mesh) continue;
        if (c.normal[k * 3] !== 128 || c.normal[k * 3 + 1] !== 128 || c.normal[k * 3 + 2] !== 255) throw new Error(`kind ${c.kind[k]} texel is not neutral`);
      }
      for (const kd of [KIND.none, KIND.mesh, KIND.ink, KIND.outline, KIND.stroke]) expect(seen.has(kd), `dir ${dir} kind ${kd}`).toBe(true);
      expect(normalProblems(c)).toEqual([0, 0]);
    }
  });

  it('on the sheet the normal alpha mask equals the diffuse alpha mask', () => {
    const sheet = renderSheet(walkJob(capsuleWalk(4)));
    let opaque = 0;
    for (let o = 3; o < sheet.normalRgba.length; o += 4) {
      if (sheet.normalRgba[o] !== sheet.diffuseRgba[o]) throw new Error('mask differs');
      if (sheet.normalRgba[o]) opaque++;
    }
    expect(opaque).toBeGreaterThan(5000);
  });

  it('smoothing stays inside a part: two parts meeting at a crease keep their own normals, one part blends', () => {
    const crease = (partRight: number): CellResult =>
      renderCell(
        scene((b) => {
          quad(b, X(30), Y(60), X(45), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'), [-0.28, 0, 0.96]);
          quad(b, X(45), Y(60), X(60), Y(30), 0, attrs(partRight, OCCLUSION_GROUP.trunk, 'skin'), [0.28, 0, 0.96]);
        }),
        cam,
        0,
        bare,
        G,
        none,
      );
    const two = crease(2);
    expect(rgbAt(two, 44, 45)).toEqual([92, 128, 250]);
    expect(rgbAt(two, 45, 45)).toEqual([163, 128, 250]);
    const one = crease(1);
    // 3x3 with the centre counted twice: (7 x -0.28 + 3 x 0.28) / 10 = -0.112 before renormalising
    expect(rgbAt(one, 44, 45)[0]).toBeGreaterThan(92);
    expect(rgbAt(one, 44, 45)[0]).toBeLessThan(128);
    expect(rgbAt(one, 45, 45)[0]).toBeGreaterThan(128);
    expect(rgbAt(one, 45, 45)[0]).toBeLessThan(163);
    expect(rgbAt(one, 40, 45)).toEqual([92, 128, 250]); // away from the crease nothing changes
  });

  it('a back-facing sample never exports a normal pointing away: B >= 128 everywhere', () => {
    const c = renderCell(scene((b) => sphere(b, [0, Y(45), 0], 30 * m, 16, 24, { ...attrs(1, OCCLUSION_GROUP.trunk, 'skin'), flags: 0 })), cam, 0, look, G, none);
    for (let k = 0; k < W * W; k++) if (c.index[k] !== TRANSPARENT) expect(c.normal[k * 3 + 2]).toBeGreaterThanOrEqual(128);
    expect(normalProblems(c)).toEqual([0, 0]);
  });
});

describe('anti-confetti: no texel lit or shadowed alone under the 16-angle sweep', () => {
  /** A slab whose normals are random per vertex: raw shading speckle everywhere. */
  const noisy = (seed: number): FrameScene =>
    scene((b) => {
      const r = new Xoshiro128(seed);
      const n = 12;
      const id: number[][] = [];
      for (let j = 0; j <= n; j++) {
        id.push([]);
        for (let i = 0; i <= n; i++) {
          const nx = r.nextFloat() * 1.6 - 0.8, ny = r.nextFloat() * 1.6 - 0.8;
          const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx - ny * ny));
          const l = Math.sqrt(nx * nx + ny * ny + nz * nz);
          id[j].push(b.vertex([X(30 + (30 * i) / n), Y(60 - (30 * j) / n), 0], [nx / l, ny / l, nz / l]));
        }
      }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) b.quad(id[j][i], id[j][i + 1], id[j + 1][i + 1], id[j + 1][i], attrs(1, OCCLUSION_GROUP.trunk, 'skin'));
    });

  it('the sweep check can fail: one deviant normal in a flat field is an island', () => {
    // (a field facing the viewer exactly would be neutral and take no part in the sweep)
    const c = renderCell(scene((b) => quad(b, X(30), Y(60), X(60), Y(30), 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin'), [0.28, 0, 0.96])), cam, 0, look, G, none);
    expect(confettiIslands(c)).toBe(0);
    c.normal.set([20, 128, 150], at(45, 45) * 3);
    expect(confettiIslands(c)).toBeGreaterThan(0);
  });

  it('noisy normals come out with zero islands, and the pass did have to work for it', () => {
    let fixed = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const c = renderCell(noisy(seed), cam, 0, look, G, none);
      expect(confettiIslands(c), `seed ${seed}`).toBe(0);
      expect(normalProblems(c)).toEqual([0, 0]);
      for (let k = 0; k < W * W; k++) if (c.rule![k] & RULE.confetti_fixed) fixed++;
    }
    expect(fixed).toBeGreaterThan(0);
  });

  it('every look, every direction, statue and walk: zero islands, unit normals, no orphans', () => {
    const w = capsuleWalk(4);
    const st = statue(G, 0.4);
    for (const id of Object.keys(LOOKS) as (keyof typeof LOOKS)[]) {
      for (let dir = 0; dir < 8; dir++) {
        const modes = decideStrokeModes(w.scenes, cam, dir);
        for (const c of [renderCell(st, cam, dir, LOOKS[id], G, decideStrokeModes([st], cam, dir)), ...w.scenes.map((s) => renderCell(s, cam, dir, LOOKS[id], G, modes))]) {
          expect(confettiIslands(c), `${id} d${dir}`).toBe(0);
          expect(normalProblems(c), `${id} d${dir}`).toEqual([0, 0]);
          expect(orphanTexels(c), `${id} d${dir}`).toEqual([0, 0]);
        }
      }
    }
  });
});

void STROKE_FLAG;
