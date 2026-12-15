import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  FilmStageLane, PerspectiveCameraSpec, atan2, sha256Hex, stageLaneError, validate, vDot, vNormalize, vSub,
  type NullRigSpec, type StageLayerSpec, type Transform3DSpec, type Vec3,
} from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import {
  celHeldFrame, evalNullRigs, mat4Axis, mat4Origin, renderPerspectiveStageFrame, renderProcessProof4Panel,
  resolveStageTransform, stageCameraFrame,
  type PerspectiveStageFrameOptions, type StageLayerSourceProvider,
} from '../src/index.ts';

const STAGE_DIR = fileURLToPath(new URL('../src/stage/', import.meta.url));
const RAD2DEG = 57.29577951308232;

const cam = (over: Partial<PerspectiveCameraSpec> = {}): PerspectiveCameraSpec => ({
  fovDeg: 60, near: 0.1, far: 100, position: [0, 0, 10], target: [0, 0, 0], ...over,
});

const slab = (id: string, zIndex: number, transform: Transform3DSpec, colorHex: string, width: number, height: number): StageLayerSpec => ({
  id, kind: 'solid_slab', zIndex, transform, colorHex, width, height,
});

const linear = (a: number, b: number, from = 0, to = 60) => [{ frame: from, value: a }, { frame: to, value: b }];

function bytesOf(f: Float32Array): Uint8Array {
  return new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
}

function pixel(rgba: Uint8Array, width: number, x: number, y: number): number[] {
  const o = (y * width + x) * 4;
  return [rgba[o], rgba[o + 1], rgba[o + 2], rgba[o + 3]];
}

function alphaCentroidX(alpha: Uint8Array, width: number): number {
  let sum = 0;
  let w = 0;
  for (let i = 0; i < alpha.length; i++) {
    sum += (i % width) * alpha[i];
    w += alpha[i];
  }
  return sum / w;
}

function expectValidStage(stage: FilmStageLane, durationFrames = 120): void {
  expect(validate(FilmStageLane, stage)).toEqual([]);
  expect(stageLaneError(stage, durationFrames)).toBeNull();
}

describe('null rig carousel / orbit parenting', () => {
  const hub: NullRigSpec = { id: 'hub', position: [0, 1, 0], rotationDeg: [0, 0, 0], orbitSpeedDegPerSec: 90 };
  const propA: Transform3DSpec = { position: [2, 0, 0], parentNullId: 'hub' };
  const propB: Transform3DSpec = { position: [-2, 0, 0], parentNullId: 'hub' };

  it('rotates child props smoothly around the shared center', () => {
    const angles: number[] = [];
    for (let f = 0; f <= 60; f++) {
      const nulls = evalNullRigs([hub], f);
      const a = mat4Origin(resolveStageTransform(propA, f, nulls).world);
      const b = mat4Origin(resolveStageTransform(propB, f, nulls).world);
      // Both props stay on the radius-2 circle around the hub and diametrically opposite.
      expect(Math.sqrt(a[0] * a[0] + a[2] * a[2])).toBeCloseTo(2, 12);
      expect(a[1]).toBeCloseTo(1, 12);
      expect(a[0] + b[0]).toBeCloseTo(0, 12);
      expect(a[2] + b[2]).toBeCloseTo(0, 12);
      angles.push(atan2(-a[2], a[0]) * RAD2DEG);
    }
    // 90 deg/s on the 60 fps clock = exactly 1.5 deg per frame, every frame.
    for (let f = 1; f < angles.length; f++) expect(angles[f] - angles[f - 1]).toBeCloseTo(1.5, 9);
    const quarter = mat4Origin(resolveStageTransform(propA, 60, evalNullRigs([hub], 60)).world);
    expect(quarter[0]).toBeCloseTo(0, 12);
    expect(quarter[2]).toBeCloseTo(-2, 12);
  });

  it('chains nested nulls, integrates animated orbit speed and survives cycles', () => {
    const arm: NullRigSpec = { id: 'arm', parentNullId: 'hub', position: [3, 0, 0], rotationDeg: [0, 0, 0] };
    const world = evalNullRigs([arm, hub], 60);
    expect(mat4Origin(world.get('arm')!)[0]).toBeCloseTo(0, 12);
    expect(mat4Origin(world.get('arm')!)[2]).toBeCloseTo(-3, 12);
    // Order-independent topological evaluation.
    expect(evalNullRigs([hub, arm], 60).get('arm')).toEqual(world.get('arm'));

    // Speed ramps 0 -> 120 deg/s over 60 frames: integral = 60 deg.
    const ramp: NullRigSpec = { id: 'ramp', position: [0, 0, 0], rotationDeg: [0, 0, 0], tracks: { orbitSpeedDegPerSec: linear(0, 120) } };
    const p = mat4Origin(resolveStageTransform({ position: [1, 0, 0], parentNullId: 'ramp' }, 60, evalNullRigs([ramp], 60)).world);
    expect(atan2(-p[2], p[0]) * RAD2DEG).toBeCloseTo(60, 9);

    const loop: NullRigSpec[] = [
      { id: 'a', parentNullId: 'b', position: [1, 0, 0], rotationDeg: [0, 0, 0] },
      { id: 'b', parentNullId: 'a', position: [0, 1, 0], rotationDeg: [0, 0, 0] },
    ];
    const once = evalNullRigs(loop, 5);
    expect(once.size).toBe(2);
    expect(evalNullRigs([...loop].reverse(), 5)).toEqual(once);
  });

  it('renders the carousel with both props visible', () => {
    const stage: FilmStageLane = {
      nullRigs: [hub],
      layers: [slab('prop-a', 0, propA, 'ff3040', 1, 1), slab('prop-b', 0, propB, '30a0ff', 1, 1)],
    };
    expectValidStage(stage);
    const out = renderPerspectiveStageFrame({ stage, camera: cam({ position: [0, 4, 9], target: [0, 1, 0] }), frame: 20, width: 64, height: 64 });
    expect(out.layerBuffers['prop-a'].alpha.some((a) => a > 0)).toBe(true);
    expect(out.layerBuffers['prop-b'].alpha.some((a) => a > 0)).toBe(true);
  });
});

describe('autoOrient billboarding', () => {
  const moving = cam({
    tracks: {
      'position.x': [{ frame: 0, value: 0 }, { frame: 30, value: 10 }, { frame: 60, value: -4 }],
      'position.y': linear(0, 6),
      'position.z': [{ frame: 0, value: 10 }, { frame: 30, value: 0 }, { frame: 60, value: -9 }],
    },
  });

  it("'camera' keeps the plane normal pointed at a moving camera", () => {
    const transform: Transform3DSpec = { position: [0.5, 0, 0], rotationDeg: [30, 45, 0], autoOrient: 'camera' };
    for (let f = 0; f <= 60; f += 5) {
      const c = stageCameraFrame(moving, f, 1);
      const { world } = resolveStageTransform(transform, f, new Map(), c);
      const normal = vNormalize(mat4Axis(world, 2));
      const toCam = vNormalize(vSub(c.camera.position, mat4Origin(world)));
      expect(vDot(normal, toCam)).toBeGreaterThan(1 - 1e-12);
      // Upright: the plane's X axis stays perpendicular to the camera up vector.
      expect(Math.abs(vDot(vNormalize(mat4Axis(world, 0)), c.basis.up))).toBeLessThan(1e-12);
    }
  });

  it("'y_axis' yaws about world Y only", () => {
    const transform: Transform3DSpec = { position: [0, 0, 0], autoOrient: 'y_axis' };
    for (let f = 0; f <= 60; f += 10) {
      const c = stageCameraFrame(moving, f, 1);
      const { world } = resolveStageTransform(transform, f, new Map(), c);
      const normal = mat4Axis(world, 2);
      const flat = vNormalize([c.camera.position[0], 0, c.camera.position[2]] as Vec3);
      expect(normal[1]).toBeCloseTo(0, 12);
      expect(vDot(normal, flat)).toBeGreaterThan(1 - 1e-12);
    }
  });

  it('a billboard stays face-on in the render (square footprint) as the camera orbits', () => {
    const stage: FilmStageLane = { layers: [slab('card', 0, { position: [0, 0, 0], autoOrient: 'camera' }, 'ffffff', 2, 2)] };
    for (const f of [0, 30, 60]) {
      const out = renderPerspectiveStageFrame({ stage, camera: { ...moving, target: [0, 0, 0] }, frame: f, width: 64, height: 64 });
      const alpha = out.layerBuffers.card.alpha;
      let minX = 64, maxX = -1, minY = 64, maxY = -1;
      for (let i = 0; i < alpha.length; i++) {
        if (alpha[i] === 0) continue;
        minX = Math.min(minX, i % 64); maxX = Math.max(maxX, i % 64);
        minY = Math.min(minY, Math.floor(i / 64)); maxY = Math.max(maxY, Math.floor(i / 64));
      }
      expect(Math.abs((maxX - minX) - (maxY - minY))).toBeLessThanOrEqual(1);
    }
  });
});

describe('perspective parallax and Z-depth sorting', () => {
  const near = slab('near', 0, { position: [0, 0, 2] }, 'ff0000', 2, 2);
  const far = slab('far', 10, { position: [0, 0, -4] }, '0000ff', 6, 6);

  it('near layer occludes far layer regardless of array order or zIndex', () => {
    const base = { camera: cam(), frame: 0, width: 96, height: 96 };
    const a = renderPerspectiveStageFrame({ ...base, stage: { layers: [near, far] } });
    const b = renderPerspectiveStageFrame({ ...base, stage: { layers: [far, near] } });
    expectValidStage({ layers: [near, far] });
    expect(sha256Hex(a.rgba)).toBe(sha256Hex(b.rgba));
    expect(sha256Hex(bytesOf(a.depthBuffer))).toBe(sha256Hex(bytesOf(b.depthBuffer)));
    expect(pixel(a.rgba, 96, 48, 48)).toEqual([255, 0, 0, 255]);
    expect(pixel(a.rgba, 96, 48, 34)).toEqual([0, 0, 255, 255]);
    expect(pixel(a.rgba, 96, 1, 1)).toEqual([0, 0, 0, 255]);
    expect(a.layerOrder).toEqual(['far', 'near']);
    expect(a.depthBuffer[48 * 96 + 48]).toBeCloseTo(8, 4);
    expect(a.depthBuffer[34 * 96 + 48]).toBeCloseTo(14, 4);
    expect(a.depthBuffer[0]).toBe(Infinity);
    // The far layer's own channels keep its hidden pixels for downstream compositors.
    expect(a.layerBuffers.far.alpha[48 * 96 + 48]).toBe(255);
  });

  it('coplanar layers fall back to zIndex, then array order', () => {
    const lo = slab('lo', 0, { position: [0, 0, 0] }, '00ff00', 2, 2);
    const hi = slab('hi', 5, { position: [0, 0, 0] }, 'ff00ff', 2, 2);
    for (const layers of [[lo, hi], [hi, lo]]) {
      const out = renderPerspectiveStageFrame({ stage: { layers }, camera: cam(), frame: 0, width: 32, height: 32 });
      expect(pixel(out.rgba, 32, 16, 16)).toEqual([255, 0, 255, 255]);
    }
  });

  it('truck move shifts near layers more than far layers in inverse-depth ratio', () => {
    const truck = cam({ tracks: { 'position.x': linear(0, 1, 0, 10), 'target.x': linear(0, 1, 0, 10) } });
    const stage: FilmStageLane = { layers: [near, far] };
    const at = (frame: number) => renderPerspectiveStageFrame({ stage, camera: truck, frame, width: 96, height: 96 });
    const f0 = at(0);
    const f10 = at(10);
    const nearShift = alphaCentroidX(f0.layerBuffers.near.alpha, 96) - alphaCentroidX(f10.layerBuffers.near.alpha, 96);
    const farShift = alphaCentroidX(f0.layerBuffers.far.alpha, 96) - alphaCentroidX(f10.layerBuffers.far.alpha, 96);
    expect(nearShift).toBeGreaterThan(0);
    expect(farShift).toBeGreaterThan(0);
    expect(nearShift / farShift).toBeGreaterThan(1.55);
    expect(nearShift / farShift).toBeLessThan(1.95); // ideal 14 / 8 = 1.75
  });

  it('clips quads crossing the near plane and respects the far plane', () => {
    const floor = slab('floor', 0, { position: [0, -1, 0], rotationDeg: [-90, 0, 0] }, '888888', 4, 40);
    const beyond = slab('beyond', 0, { position: [0, 0, -200] }, 'ffffff', 400, 400);
    const out = renderPerspectiveStageFrame({ stage: { layers: [floor, beyond] }, camera: cam(), frame: 0, width: 48, height: 48 });
    expect(out.layerBuffers.floor.alpha[47 * 48 + 24]).toBe(255);
    expect(out.layerBuffers.beyond.alpha.every((a) => a === 0)).toBe(true);
    for (const d of out.layerBuffers.floor.depth) if (d !== Infinity) expect(d).toBeGreaterThanOrEqual(0.1 - 1e-6);
  });
});

describe('layer sources, motion blur and process proof', () => {
  const checker: StageLayerSourceProvider = {
    sourceFor(layer) {
      if (layer.kind !== 'photo_plate') return null;
      const rgba = new Uint8Array(8 * 8 * 4);
      for (let i = 0; i < 64; i++) {
        const on = ((i % 8) + Math.floor(i / 8)) % 2 === 0;
        rgba.set(on ? [220, 200, 160, 255] : [40, 30, 20, 255], i * 4);
      }
      return { width: 8, height: 8, rgba, worldWidth: 12, worldHeight: 8, filter: 'nearest' };
    },
  };
  const plate: StageLayerSpec = {
    id: 'plate', kind: 'photo_plate', zIndex: -1, transform: { position: [0, 0, -6] },
    plate: { path: 'plates/dock.png', inputSha256: 'a'.repeat(64), ai_generated_pixels: 0 },
  };
  const mesh: StageLayerSpec = {
    id: 'hero', kind: 'mesh_cartridge', zIndex: 0, transform: { position: [0, 0, 0] }, subject: { kind: 'caped_figure' },
  };
  const sprite: StageLayerSpec = {
    id: 'sprite', kind: 'sprite_voxel', zIndex: 0, spriteRef: 'vault/sprites/lantern', pixelScale: 3,
    transform: { position: [-1.5, 0, 1], parentNullId: 'spin', autoOrient: 'camera' },
  };
  const cel: StageLayerSpec = {
    id: 'cel', kind: 'cel_overlay', zIndex: 3, transform: { position: [0, 0, 3] },
    cel: {
      fps: 12, mode: 'strokes', strokes: [
        { fromFrame: 0, toFrame: 9, colorHex: 'ffee00', widthPx: 6, points: [[10, 10], [60, 90], [110, 30]] },
        { fromFrame: 10, toFrame: 40, colorHex: '00ffee', widthPx: 4, points: [[64, 64]] },
      ],
    },
  };
  const mover = slab('mover', 1, { position: [0, 0, 0], tracks: { 'position.x': linear(-3, 3, 0, 6) } }, 'ffffff', 1, 2);
  const fullStage: FilmStageLane = {
    nullRigs: [{ id: 'spin', position: [0, 0, 0], rotationDeg: [0, 0, 0], orbitSpeedDegPerSec: 45 }],
    layers: [cel, mover, sprite, mesh, plate],
    processProof4Panel: true,
  };
  const fullOpts: PerspectiveStageFrameOptions = {
    stage: fullStage, camera: cam({ motionBlurShutter: 0.5 }), frame: 3, width: 80, height: 60, provider: checker, backgroundHex: '101820',
  };

  it('uses provider planes, built-in fallbacks, and reports unsourced layers', () => {
    expectValidStage(fullStage);
    const out = renderPerspectiveStageFrame(fullOpts);
    expect(out.skippedLayerIds).toEqual(['hero']);
    expect(Object.keys(out.layerBuffers).sort()).toEqual(['cel', 'mover', 'plate', 'sprite']);
    for (const id of ['cel', 'mover', 'plate', 'sprite']) expect(out.layerBuffers[id].alpha.some((a) => a > 0)).toBe(true);
    expect(out.layerOrder[0]).toBe('plate');
    expect(out.layerOrder.at(-1)).toBe('cel');
    // Luma channel is the premultiplied Rec.709 luma of the plate.
    expect(out.layerBuffers.plate.luma.some((l) => l > 150)).toBe(true);
    expect(celHeldFrame(9, 12)).toBe(5);
    expect(celHeldFrame(10, 12)).toBe(10);
    expect(celHeldFrame(7, 8)).toBe(0);

    const hidden = renderPerspectiveStageFrame({ ...fullOpts, stage: { layers: [{ ...mover, toFrame: 2 }, { ...mover, id: 'ghost', transform: { ...mover.transform, visible: false } }] } });
    expect(hidden.layerBuffers.mover).toBeUndefined();
    expect(hidden.layerBuffers.ghost.alpha.every((a) => a === 0)).toBe(true);
  });

  it('renders deterministic multi-sample shutter motion blur', () => {
    const stage: FilmStageLane = { layers: [mover] };
    const sharp = renderPerspectiveStageFrame({ stage, camera: cam(), frame: 3, width: 96, height: 64 });
    const blurOpts = { stage, camera: cam({ motionBlurShutter: 0.5 }), frame: 3, width: 96, height: 64 };
    const blur = renderPerspectiveStageFrame(blurOpts);
    expect(sharp.samples).toBe(1);
    expect(blur.samples).toBe(8);
    const partial = (a: Uint8Array) => a.filter((v) => v > 0 && v < 255).length;
    const covered = (a: Uint8Array) => a.filter((v) => v > 0).length;
    const total = (a: Uint8Array) => a.reduce((s, v) => s + v, 0);
    expect(partial(sharp.layerBuffers.mover.alpha)).toBe(0);
    expect(partial(blur.layerBuffers.mover.alpha)).toBeGreaterThan(40);
    expect(covered(blur.layerBuffers.mover.alpha)).toBeGreaterThan(covered(sharp.layerBuffers.mover.alpha));
    const ratio = total(blur.layerBuffers.mover.alpha) / total(sharp.layerBuffers.mover.alpha);
    expect(ratio).toBeGreaterThan(0.95);
    expect(ratio).toBeLessThan(1.05);
    // Blur is symmetric about the frame time: the streak is centered where the sharp slab is.
    expect(Math.abs(alphaCentroidX(blur.layerBuffers.mover.alpha, 96) - alphaCentroidX(sharp.layerBuffers.mover.alpha, 96))).toBeLessThan(0.5);
    expect(sha256Hex(renderPerspectiveStageFrame(blurOpts).rgba)).toBe(sha256Hex(blur.rgba));
  });

  it('builds the 2x2 process proof plate (Raw/Plate | Depth | Active Layers | Final)', () => {
    const proof = renderProcessProof4Panel(fullOpts);
    const { frame } = proof;
    const W = frame.width;
    const H = frame.height;
    expect(proof.width).toBe(W * 2);
    expect(proof.height).toBe(H * 2);
    const quad = (panel: number, x: number, y: number) => pixel(proof.rgba, W * 2, x + (panel & 1) * W, y + (panel >> 1) * H);
    for (let y = 0; y < H; y += 7) {
      for (let x = 0; x < W; x += 5) {
        expect(quad(3, x, y)).toEqual(pixel(frame.rgba, W, x, y));
        // Raw/Plate shows only the back-most layer (the checker plate) over the background.
        const p = frame.layerBuffers.plate;
        if (p.alpha[y * W + x] === 255) expect(quad(0, x, y).slice(0, 3)).toEqual(pixel(p.rgba, W, x, y).slice(0, 3));
      }
    }
    // Depth panel: the near cel stroke is brighter than the far plate behind it.
    const celPix = frame.layerBuffers.cel.alpha.findIndex((a) => a === 255);
    const platePix = frame.layerBuffers.plate.alpha.findIndex((a, i) => a === 255 && frame.depthBuffer[i] > 8.9);
    expect(celPix).toBeGreaterThanOrEqual(0);
    expect(platePix).toBeGreaterThanOrEqual(0);
    expect(quad(1, celPix % W, Math.floor(celPix / W))[0]).toBeGreaterThan(quad(1, platePix % W, Math.floor(platePix / W))[0]);
    // Active Layers panel: back-most layer uses palette slot 0, front-most cel uses its own slot.
    expect(quad(2, platePix % W, Math.floor(platePix / W)).slice(0, 3)).toEqual([230, 57, 70]);
    expect(quad(2, celPix % W, Math.floor(celPix / W)).slice(0, 3)).not.toEqual([230, 57, 70]);
    // Reusing an existing frame result yields the same plate.
    expect(sha256Hex(renderProcessProof4Panel(fullOpts, frame).rgba)).toBe(sha256Hex(proof.rgba));
  });
});

describe('determinism and L3 purity', () => {
  it('2x fresh runs produce byte-identical SHA-256 output', () => {
    const stage: FilmStageLane = {
      nullRigs: [
        { id: 'hub', position: [0, 0, 0], rotationDeg: [0, 10, 0], orbitSpeedDegPerSec: 72, tracks: { 'scale.y': linear(1, 1.4) } },
        { id: 'moon', parentNullId: 'hub', position: [2.5, 0, 0], rotationDeg: [0, 0, 0], orbitSpeedDegPerSec: -180 },
      ],
      layers: [
        slab('floor', 0, { position: [0, -1.5, 0], rotationDeg: [-90, 0, 0] }, '303848', 12, 12),
        slab('wall', -2, { position: [0, 1, -5], opacity: 0.85 }, 'c06040', 10, 6),
        slab('orbiter', 1, { position: [1.5, 0, 0], parentNullId: 'hub', autoOrient: 'y_axis' }, '40c0ff', 1, 1.5),
        { id: 'pixie', kind: 'sprite_voxel', zIndex: 2, spriteRef: 'vault/sprites/moth', transform: { position: [0.5, 0, 0], parentNullId: 'moon', autoOrient: 'camera' } },
        {
          id: 'ink', kind: 'cel_overlay', zIndex: 4, transform: { position: [0, 0, 4], tracks: { opacity: linear(1, 0.3) } },
          cel: { fps: 8, mode: 'strokes', strokes: [{ fromFrame: 0, toFrame: 60, colorHex: 'f0f0f0', widthPx: 3, points: [[5, 120], [64, 8], [123, 120]] }] },
        },
      ],
    };
    expectValidStage(stage);
    const camera = cam({
      position: [0, 2, 9], target: [0, 0, 0], rollDeg: 4, motionBlurShutter: 0.35,
      tracks: { 'position.x': linear(-2, 2), fovDeg: linear(55, 40) },
    });
    const digest = () => {
      const opts: PerspectiveStageFrameOptions = { stage, camera, frame: 17, width: 72, height: 48, motionBlurSamples: 6 };
      const proof = renderProcessProof4Panel(opts);
      const f = proof.frame;
      return [
        sha256Hex(f.rgba), sha256Hex(bytesOf(f.depthBuffer)), sha256Hex(proof.rgba), f.layerOrder.join(','),
        ...Object.keys(f.layerBuffers).sort().flatMap((id) => {
          const b = f.layerBuffers[id];
          return [id, sha256Hex(b.rgba), sha256Hex(b.alpha), sha256Hex(b.luma), sha256Hex(bytesOf(b.depth))];
        }),
      ];
    };
    const a = digest();
    const b = digest();
    expect(b).toEqual(a);
    expect(a[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(a[3].split(',').length).toBe(5);
  });

  it('stage sources are <= 35 KB with zero node:* imports and no engine-defined trig or randomness', () => {
    const files = readdirSync(STAGE_DIR).filter((f) => f.endsWith('.ts'));
    expect(files.sort()).toEqual(['nullRigEval.ts', 'perspectiveStage.ts']);
    for (const file of files) {
      const path = STAGE_DIR + file;
      const src = readFileSync(path, 'utf8');
      expect(statSync(path).size).toBeLessThanOrEqual(35 * 1024);
      expect(src).not.toMatch(/from\s+['"]node:|import\(\s*['"]node:|require\(/);
      expect(src).not.toMatch(/Math\.(random|sin|cos|tan|atan2?|asin|acos|exp|log|pow|hypot)\b/);
      expect(src).not.toContain('\r');
    }
  });
});
