import { describe, expect, it } from 'vitest';
import { FrameSceneBuilder, OCCLUSION_GROUP, RAMP_SPECS, TRI_FLAG, Xoshiro128, standardCamera, type FrameScene } from '@sakugra/contracts';
import {
  SAKUGRA_PIXEL,
  SUB,
  TRANSPARENT,
  acquireScratch,
  baryAt,
  decideStrokeModes,
  decideStrokeModesProjected,
  projectScene,
  projectSceneInto,
  rasterize,
  renderCell,
  scratchPoolSize,
} from '../src/index.ts';
import { attrs, busyScene, capsuleWalk, hashCell, quad, scene } from './scenes.ts';

const cam = standardCamera(96);
const look = SAKUGRA_PIXEL;
const ramps = RAMP_SPECS.hero;
const none = new Map<number, 'mesh' | 'stroke'>();
const STEP = 256 / SUB;

/** Random triangle soup: big, tiny, sliver, degenerate and partly off-cell triangles, some double sided. */
function soup(seed: number, n: number): FrameScene {
  const r = new Xoshiro128(seed);
  const b = new FrameSceneBuilder(0, 0);
  for (let t = 0; t < n; t++) {
    const cx = r.range(-1.6, 1.6), cy = r.range(-0.4, 2.6), cz = r.range(-0.5, 0.5);
    const size = [0.01, 0.05, 0.3, 1.2][r.nextInt(4)];
    const v: number[] = [];
    for (let k = 0; k < 3; k++) {
      // snap some vertices to texel and sub-sample lattices so edges pass exactly through sample centres
      let x = cx + r.range(-size, size), y = cy + r.range(-size, size);
      const snap = r.nextInt(4);
      if (snap === 1) {
        x = Math.round(x / 0.026) * 0.026;
        y = Math.round(y / 0.026) * 0.026;
      } else if (snap === 2) {
        x = (Math.round(x / 0.00325 - 0.5) + 0.5) * 0.00325;
        y = (Math.round(y / 0.00325 - 0.5) + 0.5) * 0.00325;
      }
      v.push(b.vertex([x, y, cz + r.range(-0.2, 0.2)], [0, 0, 1]));
    }
    if (r.nextInt(12) === 0) v[2] = v[1]; // degenerate
    b.triangle(v[0], v[1], v[2], attrs(1 + (t % 7), OCCLUSION_GROUP.trunk, 'skin', { flags: r.nextInt(2) ? TRI_FLAG.double_sided : 0 }));
  }
  return b.finish();
}

/** The Stage 1 rasterizer, kept here as the reference: every sample of every bounding box is tested. */
function referenceRaster(sc: FrameScene, p: ReturnType<typeof projectScene>, W: number, H: number): { tri: Int32Array; depth: Float64Array } {
  const w = W * SUB, h = H * SUB, HALF = STEP / 2;
  const tri = new Int32Array(w * h).fill(-1);
  const depth = new Float64Array(w * h).fill(-Infinity);
  for (let t = 0; t < sc.indices.length / 3; t++) {
    const i0 = sc.indices[t * 3];
    let i1 = sc.indices[t * 3 + 1];
    let i2 = sc.indices[t * 3 + 2];
    let a2 = (p.x[i1] - p.x[i0]) * (p.y[i2] - p.y[i0]) - (p.y[i1] - p.y[i0]) * (p.x[i2] - p.x[i0]);
    if (a2 === 0) continue;
    if (a2 < 0) {
      [i1, i2] = [i2, i1];
      a2 = -a2;
    } else if ((sc.triFlags[t] & TRI_FLAG.double_sided) === 0) continue;
    const x0 = p.x[i0], y0 = p.y[i0], x1 = p.x[i1], y1 = p.y[i1], x2 = p.x[i2], y2 = p.y[i2];
    const iMin = Math.max(0, Math.ceil((Math.min(x0, x1, x2) - HALF) / STEP)), iMax = Math.min(w - 1, Math.floor((Math.max(x0, x1, x2) - HALF) / STEP));
    const jMin = Math.max(0, Math.ceil((Math.min(y0, y1, y2) - HALF) / STEP)), jMax = Math.min(h - 1, Math.floor((Math.max(y0, y1, y2) - HALF) / STEP));
    const dx01 = x1 - x0, dy01 = y1 - y0, dx12 = x2 - x1, dy12 = y2 - y1, dx20 = x0 - x2, dy20 = y0 - y2;
    const b01 = dy01 < 0 || (dy01 === 0 && dx01 > 0) ? 0 : -1;
    const b12 = dy12 < 0 || (dy12 === 0 && dx12 > 0) ? 0 : -1;
    const b20 = dy20 < 0 || (dy20 === 0 && dx20 > 0) ? 0 : -1;
    for (let j = jMin; j <= jMax; j++) {
      for (let i = iMin; i <= iMax; i++) {
        const sx = i * STEP + HALF, sy = j * STEP + HALF;
        const e01 = dx01 * (sy - y0) - dy01 * (sx - x0), e12 = dx12 * (sy - y1) - dy12 * (sx - x1), e20 = dx20 * (sy - y2) - dy20 * (sx - x2);
        if (e01 + b01 >= 0 && e12 + b12 >= 0 && e20 + b20 >= 0) {
          const d = (e12 * p.z[i0] + e20 * p.z[i1] + e01 * p.z[i2]) / a2;
          if (d > depth[j * w + i]) {
            depth[j * w + i] = d;
            tri[j * w + i] = t;
          }
        }
      }
    }
  }
  return { tri, depth };
}

describe('rasterizer: incremental half-space spans against the exhaustive reference', () => {
  it('fills exactly the samples the per-sample edge test fills, with the same depth bits (random soups, 8 directions)', () => {
    let samples = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const sc = soup(seed, 400);
      for (const dir of [0, 1, 2, 3, 4, 5, 6, 7]) {
        const p = projectScene(sc, cam, dir);
        const got = rasterize(sc, p, cam, () => true);
        const want = referenceRaster(sc, p, 96, 96);
        expect(Buffer.from(got.tri.buffer, got.tri.byteOffset, got.tri.byteLength).equals(Buffer.from(want.tri.buffer))).toBe(true);
        expect(Buffer.from(got.depth.buffer, got.depth.byteOffset, got.depth.byteLength).equals(Buffer.from(want.depth.buffer))).toBe(true);
        for (let k = 0; k < want.tri.length; k++) if (want.tri[k] >= 0) samples++;
      }
    }
    expect(samples).toBeGreaterThan(500000);
  });

  it('the reference itself can fail: a one-sample shift of one triangle is detected', () => {
    const sc = soup(9, 50);
    const p = projectScene(sc, cam, 0);
    const want = referenceRaster(sc, p, 96, 96);
    p.x[sc.indices[0]] += STEP;
    p.x[sc.indices[1]] += STEP;
    p.x[sc.indices[2]] += STEP;
    const got = rasterize(sc, p, cam, () => true);
    expect(Buffer.from(got.tri.buffer, got.tri.byteOffset, got.tri.byteLength).equals(Buffer.from(want.tri.buffer))).toBe(false);
  });

  it('top-left rule: a quad split along its diagonal covers each sample exactly once, and the count is the lattice count', () => {
    // 20 x 10 texel rectangle on exact texel boundaries: 160 x 80 sample centres, no more, no fewer
    const m = cam.metres_per_texel;
    const sc = scene((b) => quad(b, -10 * m, 20 * m, 10 * m, 30 * m, 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin')));
    const s = rasterize(sc, projectScene(sc, cam, 0), cam, () => true);
    let n0 = 0, n1 = 0;
    for (let k = 0; k < s.tri.length; k++) {
      if (s.tri[k] === 0) n0++;
      else if (s.tri[k] === 1) n1++;
    }
    expect(n0 + n1).toBe(160 * 80);
    expect(Math.abs(n0 - n1)).toBeLessThanOrEqual(160); // the shared diagonal goes to exactly one side
    // with the two triangles drawn alone, their sample sets are disjoint and sum to the same count
    const only = (t: number): number => {
      const r = rasterize(sc, projectScene(sc, cam, 0), cam, (i) => i === t);
      let n = 0;
      for (let k = 0; k < r.tri.length; k++) if (r.tri[k] >= 0) n++;
      return n;
    };
    expect(only(0) + only(1)).toBe(160 * 80);
  });

  it('baryAt reproduces the vertex weights the kernel interpolates with (sums to 1, exact at integers)', () => {
    const sc = scene((b) => quad(b, -0.3, 0.5, 0.3, 1.1, 0, attrs(1, OCCLUSION_GROUP.trunk, 'skin')));
    const p = projectScene(sc, cam, 0);
    const s = rasterize(sc, p, cam, () => true);
    const out = [0, 0, 0];
    let checked = 0;
    for (let j = 0; j < s.h; j += 5) {
      for (let i = 0; i < s.w; i += 7) {
        const t = s.tri[j * s.w + i];
        if (t < 0) continue;
        baryAt(s, p, t, i, j, out);
        expect(out[0]).toBeGreaterThanOrEqual(0);
        expect(out[1]).toBeGreaterThanOrEqual(0);
        expect(out[2]).toBeGreaterThanOrEqual(0);
        expect(Math.abs(out[0] + out[1] + out[2] - 1)).toBeLessThan(1e-12);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(300);
  });
});

describe('pooled buffers', () => {
  it('projectSceneInto gives the same bits as projectScene, also when it reuses a larger buffer', () => {
    const big = soup(11, 300);
    const small = busyScene(0);
    let pooled = projectSceneInto(big, cam, 3);
    const same = (a: Float64Array, b: Float64Array, n: number): boolean => Buffer.from(a.buffer, a.byteOffset, n * 8).equals(Buffer.from(b.buffer, b.byteOffset, n * 8));
    for (const [sc, dir] of [[big, 3], [small, 5], [big, 7], [small, 0]] as const) {
      const fresh = projectScene(sc, cam, dir);
      const before = pooled;
      pooled = projectSceneInto(sc, cam, dir, pooled);
      expect(pooled).toBe(before); // reused, not reallocated
      const nv = sc.positions.length / 3;
      expect(same(pooled.x, fresh.x, nv) && same(pooled.y, fresh.y, nv) && same(pooled.z, fresh.z, nv) && same(pooled.n, fresh.n, nv * 3)).toBe(true);
    }
  });

  it('one scratch arena per cell size, however many cells are rendered', () => {
    renderCell(busyScene(0), cam, 0, look, ramps, none);
    const n = scratchPoolSize();
    for (let i = 0; i < 20; i++) renderCell(busyScene(i % 2), cam, i % 8, look, ramps, none);
    expect(scratchPoolSize()).toBe(n);
    const s = acquireScratch(96, 96, 0);
    expect(acquireScratch(96, 96, 10)).toBe(s);
    expect(s.tri.length).toBe(96 * 96 * SUB * SUB);
    renderCell(busyScene(0), standardCamera(64), 0, look, ramps, none);
    renderCell(busyScene(0), standardCamera(64), 1, look, ramps, none);
    expect(scratchPoolSize()).toBeLessThanOrEqual(n + 1);
  });

  it('no state leaks between cells: A, B, A renders A the same twice, and nothing survives into an empty scene', () => {
    const w = capsuleWalk(4);
    const a = w.scenes[0];
    const modes = decideStrokeModes(w.scenes, w.camera, 2);
    const first = hashCell(renderCell(a, w.camera, 2, look, ramps, modes));
    renderCell(soup(21, 500), w.camera, 5, look, ramps, none);
    renderCell(busyScene(1), w.camera, 6, look, ramps, none);
    expect(hashCell(renderCell(a, w.camera, 2, look, ramps, modes))).toBe(first);
    const empty = renderCell(new FrameSceneBuilder(0, 0).finish(), w.camera, 0, look, ramps, none);
    expect(empty.index.every((v) => v === TRANSPARENT)).toBe(true);
    expect(empty.emission.every((v) => v === TRANSPARENT)).toBe(true);
    expect(empty.coverage.every((v) => v === 0)).toBe(true);
    expect(empty.kind.every((v) => v === 0)).toBe(true);
    // the public sample buffers are clean as well
    const s = rasterize(new FrameSceneBuilder(0, 0).finish(), projectScene(a, w.camera, 0), w.camera, () => true);
    expect(s.tri.every((v) => v === -1)).toBe(true);
    expect(s.depth.every((v) => v === -Infinity)).toBe(true);
  });

  it('the kernel coverage buffer equals a count over the public sample buffers', () => {
    const sc = busyScene(1);
    for (const dir of [0, 3, 6]) {
      const cell = renderCell(sc, cam, dir, look, ramps, none);
      const s = rasterize(sc, projectScene(sc, cam, dir), cam, () => true);
      for (let ty = 0; ty < 96; ty++) {
        for (let tx = 0; tx < 96; tx++) {
          let n = 0;
          for (let j = 0; j < SUB; j++) for (let i = 0; i < SUB; i++) if (s.tri[(ty * SUB + j) * s.w + tx * SUB + i] >= 0) n++;
          if (cell.coverage[ty * 96 + tx] !== n) throw new Error(`coverage differs at ${tx},${ty} dir ${dir}`);
        }
      }
    }
  });

  it('decideStrokeModesProjected equals decideStrokeModes', () => {
    const w = capsuleWalk(4);
    const busy = [busyScene(0), busyScene(1)];
    for (let dir = 0; dir < 8; dir++) {
      for (const [scenes, c] of [[w.scenes, w.camera], [busy, cam]] as const) {
        const viaProj = decideStrokeModesProjected(scenes, scenes.map((s) => projectScene(s, c, dir)), c);
        expect([...viaProj]).toEqual([...decideStrokeModes(scenes, c, dir)]);
      }
    }
  });
});
