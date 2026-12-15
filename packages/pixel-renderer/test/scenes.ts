/**
 * Shared test and bake scenes for the pixel renderer. The capsule figure, its blade and
 * its streamer come from the other packages exactly as they are (frozen Stage 1 API);
 * the richer scenes are built directly with FrameSceneBuilder.
 */
import {
  ClothSpec,
  EMISSION_KIND,
  ANCHOR,
  FrameSceneBuilder,
  OCCLUSION_GROUP,
  PALETTES,
  PART_CLASS,
  RAMP_SPECS,
  STROKE_FLAG,
  TRI_FLAG,
  assertValid,
  cos,
  materialId,
  sha256Hex,
  sin,
  standardCamera,
  utf8,
  TAU,
  type CameraSpec,
  type ExportTelemetry,
  type FrameScene,
  type MotionClip,
  type PosedRigTrack,
  type RampSpec,
  type TriAttrs,
} from '@sakugra/contracts';
import { appendCloth, simulateCloth, type ClothResult } from '../../cloth-sim/src/index.ts';
import { denseToClip, pickKeysUniform, synthWalkDense } from '../../mocap-bridge/src/index.ts';
import { CAPSULE_LEG, appendAnchors, appendBody, appendWeapon, capsuleManPreset, measureLimbRings, poseTrack, restClip, tracerBlade } from '../../rig-core/src/index.ts';
import { SAKUGRA_PIXEL, type CellResult, type SheetJob } from '../src/index.ts';

const G = RAMP_SPECS.hero;
export const mat = (name: string, ramps: RampSpec = G): number => materialId(ramps, name);

/** The Phase 0.5 tracer streamer (same numbers as the studio recipe). */
export function tracerStreamer(): ClothSpec {
  const scarf = mat('scarf_crimson');
  const spec: ClothSpec = {
    id: 'tracer_streamer',
    topology: 'ladder',
    rows: 5,
    cols: 2,
    anchor: { bone: 'Spine', points: [[-0.035, 0.27, -0.13], [0.035, 0.27, -0.13]] },
    seg_len_m: 0.07,
    particle_mass: 0.02,
    stretch_k: 300,
    bend_k: 30,
    damping: 4,
    twist_limit_deg: 35,
    tether_ratio: 1.08,
    gravity: [0, -9.81, 0],
    rest_hang: { dir: [0, -1, 0], k: 0.2 },
    aero: { drag: 0.12, lift: 0 },
    wind: { base: [0, 0, 0], curl_amp: 0, curl_scale: 1, rho: 0, seed: 1 },
    collision: { margin_texels: 0.5, friction: 0.2 },
    render: { material_front: scarf, material_back: scarf, occlusion_group: OCCLUSION_GROUP.cloth, part_class: PART_CLASS.scarf, layer_priority: 5, stroke_width_px: 1, switch_group: 1 },
  };
  assertValid(ClothSpec, spec, 'tracer_streamer');
  return spec;
}

export interface CapsuleWalk {
  camera: CameraSpec;
  clip: MotionClip;
  track: PosedRigTrack;
  cloth: ClothResult;
  scenes: FrameScene[];
  /** Scene for column `frame` from any cloth particle state (loop closure re-renders). */
  sceneFrom: (frame: number, particles: ArrayLike<number>) => FrameScene;
  limbRings: ExportTelemetry['limb_rings'];
}

/** Capsule-Man + blade + streamer on the synthetic walk, `keys` key poses. With 4 keys this is the tracer. */
export function capsuleWalk(keys: number, cell = 96): CapsuleWalk {
  const preset = capsuleManPreset();
  const weapon = tracerBlade();
  const camera = standardCamera(cell);
  const dense = synthWalkDense(600);
  const clip = denseToClip(dense, pickKeysUniform(dense, keys), { id: 'walk', cell: [cell, cell], metres_per_texel: camera.metres_per_texel, nominal_velocity: [0, 0, 1.2], leg: CAPSULE_LEG });
  const track = poseTrack(preset, clip);
  const rest = poseTrack(preset, restClip(clip));
  const streamer = tracerStreamer();
  const cloth = simulateCloth(streamer, track, camera.metres_per_texel);
  const nPart = streamer.rows * streamer.cols * 3;
  const build = (frame: number, tick: number, particles: ArrayLike<number>): FrameScene => {
    const b = new FrameSceneBuilder(frame, tick * track.tick_ms);
    appendBody(b, preset, track, tick);
    appendWeapon(b, weapon, track, tick, 100);
    appendCloth(b, streamer, particles, 200);
    appendAnchors(b, preset, track, tick);
    return b.finish();
  };
  const scenes = track.key_ticks.map((tick, k) => build(k, tick, cloth.bake.positions.subarray(k * nPart, (k + 1) * nPart)));
  return { camera, clip, track, cloth, scenes, sceneFrom: (frame, particles) => build(frame, track.key_ticks[frame], particles), limbRings: measureLimbRings(preset, track, rest) };
}

export function walkJob(w: CapsuleWalk, over: Partial<SheetJob> = {}): SheetJob {
  return {
    character: 'capsule_man',
    anim: 'walk',
    weapon: 'tracer_blade',
    camera: w.camera,
    look: SAKUGRA_PIXEL,
    palette: PALETTES.hero,
    ramps: G,
    scenes: w.scenes,
    fps: w.clip.fps,
    loop: w.clip.periodic,
    base_tick_ms: w.clip.base_tick_ms,
    rel_durations: w.clip.keys.map((k) => k.rel_duration),
    key_flags: w.clip.keys.map((k) => k.flags),
    seed: 1,
    ...over,
  };
}

/**
 * Midpoint subdivision: every triangle becomes four, `levels` times. Normals are the
 * renormalised mean of the edge's end normals, so shading stays smooth. Strokes, emission
 * and anchors are kept. Used to scale the capsule figure up to a realistic triangle count.
 */
export function subdivide(scene: FrameScene, levels: number): FrameScene {
  let s = scene;
  for (let l = 0; l < levels; l++) {
    const pos: number[] = Array.from(s.positions);
    const nrm: number[] = Array.from(s.normals);
    const midOf = new Map<number, number>();
    const nv0 = s.positions.length / 3;
    const mid = (a: number, b: number): number => {
      const key = a < b ? a * nv0 + b : b * nv0 + a;
      const hit = midOf.get(key);
      if (hit !== undefined) return hit;
      const i = pos.length / 3;
      for (let c = 0; c < 3; c++) pos.push((s.positions[a * 3 + c] + s.positions[b * 3 + c]) / 2);
      let nx = s.normals[a * 3] + s.normals[b * 3], ny = s.normals[a * 3 + 1] + s.normals[b * 3 + 1], nz = s.normals[a * 3 + 2] + s.normals[b * 3 + 2];
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      if (len < 1e-12) {
        nx = s.normals[a * 3];
        ny = s.normals[a * 3 + 1];
        nz = s.normals[a * 3 + 2];
      } else {
        nx /= len;
        ny /= len;
        nz /= len;
      }
      nrm.push(nx, ny, nz);
      midOf.set(key, i);
      return i;
    };
    const nt = s.indices.length / 3;
    const idx: number[] = [];
    const rep = <T extends Uint8Array | Uint16Array>(a: T): T => {
      const out = new (a.constructor as new (n: number) => T)(nt * 4);
      for (let t = 0; t < nt; t++) for (let k = 0; k < 4; k++) out[t * 4 + k] = a[t];
      return out;
    };
    for (let t = 0; t < nt; t++) {
      const a = s.indices[t * 3], b = s.indices[t * 3 + 1], c = s.indices[t * 3 + 2];
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      idx.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    s = {
      ...s,
      positions: Float64Array.from(pos),
      normals: Float64Array.from(nrm),
      indices: Uint32Array.from(idx),
      triPartId: rep(s.triPartId),
      triOcclusionGroup: rep(s.triOcclusionGroup),
      triMaterialId: rep(s.triMaterialId),
      triLayerPriority: rep(s.triLayerPriority),
      triPartClass: rep(s.triPartClass),
      triSwitchGroup: rep(s.triSwitchGroup),
      triFlags: rep(s.triFlags),
    };
  }
  return s;
}

export const attrs = (partId: number, group: number, material: string, over: Partial<TriAttrs> = {}): TriAttrs => ({
  partId,
  occlusionGroup: group,
  materialId: mat(material),
  layerPriority: 1,
  partClass: PART_CLASS.trunk,
  flags: TRI_FLAG.double_sided,
  ...over,
});

/** Axis-aligned quad facing +Z at depth z (metres), with one shared normal. */
export function quad(b: FrameSceneBuilder, x0: number, y0: number, x1: number, y1: number, z: number, at: TriAttrs, n: [number, number, number] = [0, 0, 1]): void {
  const v = [b.vertex([x0, y0, z], n), b.vertex([x1, y0, z], n), b.vertex([x1, y1, z], n), b.vertex([x0, y1, z], n)];
  b.quad(v[0], v[1], v[2], v[3], at);
}

export function scene(build: (b: FrameSceneBuilder) => void): FrameScene {
  const b = new FrameSceneBuilder(0, 0);
  build(b);
  return b.finish();
}

/** Closed cylinder along the segment a -> b with smooth radial normals (round limb stand-in). */
export function cylinder(b: FrameSceneBuilder, a: [number, number, number], e: [number, number, number], radius: number, sides: number, at: TriAttrs): void {
  const ax = [e[0] - a[0], e[1] - a[1], e[2] - a[2]];
  const len = Math.sqrt(ax[0] * ax[0] + ax[1] * ax[1] + ax[2] * ax[2]);
  const w = [ax[0] / len, ax[1] / len, ax[2] / len];
  const ref = Math.abs(w[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [w[1] * ref[2] - w[2] * ref[1], w[2] * ref[0] - w[0] * ref[2], w[0] * ref[1] - w[1] * ref[0]];
  const ul = Math.sqrt(u[0] * u[0] + u[1] * u[1] + u[2] * u[2]);
  u = [u[0] / ul, u[1] / ul, u[2] / ul];
  const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
  const ring = (p: [number, number, number]): number[] => {
    const out: number[] = [];
    for (let k = 0; k < sides; k++) {
      const th = (TAU * k) / sides;
      const c = cos(th), s = sin(th);
      const n = [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s];
      out.push(b.vertex([p[0] + n[0] * radius, p[1] + n[1] * radius, p[2] + n[2] * radius], n));
    }
    return out;
  };
  const r0 = ring(a);
  const r1 = ring(e);
  const one = { ...at, flags: 0 };
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    // counter-clockwise seen from outside
    b.triangle(r0[k], r0[k1], r1[k1], one);
    b.triangle(r0[k], r1[k1], r1[k], one);
  }
  const c0 = b.vertex(a, [-w[0], -w[1], -w[2]]);
  const c1 = b.vertex(e, [w[0], w[1], w[2]]);
  for (let k = 0; k < sides; k++) {
    const k1 = (k + 1) % sides;
    b.triangle(c0, r0[k1], r0[k], one);
    b.triangle(c1, r1[k], r1[k1], one);
  }
}

/**
 * A busy synthetic figure that exercises what the capsule walk does not: overlapping
 * groups, a dotted chain, a 2 px shaft, a point glow, a thin ribbon with its stroke twin,
 * single-sided and double-sided faces, a box anchor.
 */
export function busyScene(phase = 0): FrameScene {
  return scene((b) => {
    quad(b, -0.3, 0.5, 0.3, 1.3, 0, attrs(1, OCCLUSION_GROUP.trunk, 'tunic_charcoal'));
    cylinder(b, [-0.34, 1.2, 0.02], [-0.3 + 0.1 * phase, 0.62, 0.16], 0.06, 10, attrs(2, OCCLUSION_GROUP.arm_r, 'skin', { partClass: PART_CLASS.limb, layerPriority: 2 }));
    cylinder(b, [0.2, 1.22, 0.1], [-0.05, 0.85 + 0.05 * phase, 0.2], 0.055, 10, attrs(3, OCCLUSION_GROUP.arm_l, 'skin', { partClass: PART_CLASS.limb, layerPriority: 2 }));
    cylinder(b, [-0.12, 0.5, 0], [-0.16, 0.02, 0.05 * phase], 0.075, 12, attrs(4, OCCLUSION_GROUP.leg_r, 'leather', { partClass: PART_CLASS.limb, layerPriority: 2 }));
    cylinder(b, [0.12, 0.5, 0], [0.2, 0.02, -0.05 * phase], 0.075, 12, attrs(5, OCCLUSION_GROUP.leg_l, 'leather', { partClass: PART_CLASS.limb, layerPriority: 2 }));
    cylinder(b, [0, 1.3, 0], [0, 1.58, 0], 0.11, 12, attrs(6, OCCLUSION_GROUP.trunk, 'skin', { partClass: PART_CLASS.face }));
    quad(b, -0.02, 0.9, 0.03, 0.96, 0.09, attrs(7, OCCLUSION_GROUP.attachment, 'steel', { partClass: PART_CLASS.prop, layerPriority: 4 }));
    // thin ribbon in the YZ plane with its stroke twin (edge-on from the front)
    const rb = attrs(8, OCCLUSION_GROUP.cloth, 'scarf_crimson', { partClass: PART_CLASS.scarf, switchGroup: 2, layerPriority: 5 });
    const v = [b.vertex([0.33, 1.2, -0.04], [1, 0, 0]), b.vertex([0.33, 1.2, 0.04], [1, 0, 0]), b.vertex([0.4 + 0.05 * phase, 0.7, 0.04], [1, 0, 0]), b.vertex([0.4 + 0.05 * phase, 0.7, -0.04], [1, 0, 0])];
    b.quad(v[0], v[1], v[2], v[3], rb);
    b.stroke([0.33, 1.2, 0], [0.4 + 0.05 * phase, 0.7, 0], { ...rb, widthPx: 1, flags: STROKE_FLAG.depth_test });
    // 2 px steel shaft, a dotted chain and a glowing head
    b.stroke([-0.3, 0.62, 0.2], [-0.62, 1.5, 0.3], { ...attrs(9, OCCLUSION_GROUP.weapon, 'steel', { partClass: PART_CLASS.weapon, flags: STROKE_FLAG.depth_test, layerPriority: 6 }), widthPx: 2 });
    b.stroke([0.2, 1.22, 0.1], [0.55, 1.45 + 0.05 * phase, -0.2], { ...attrs(10, OCCLUSION_GROUP.weapon_b, 'steel', { partClass: PART_CLASS.weapon, flags: STROKE_FLAG.depth_test | STROKE_FLAG.dotted, layerPriority: 6 }), widthPx: 1, dash: [2, 1] });
    b.stroke([-0.62, 1.5, 0.3], [-0.7, 1.72, 0.32], { ...attrs(11, OCCLUSION_GROUP.weapon, 'moon_silver', { partClass: PART_CLASS.weapon, flags: STROKE_FLAG.depth_test | STROKE_FLAG.emissive, layerPriority: 6 }), widthPx: 1 });
    b.emission(EMISSION_KIND.core_segment, [-0.62, 1.5, 0.3], [-0.7, 1.72, 0.32], 1, 3, 0.9, mat('moon_silver'));
    b.emission(EMISSION_KIND.point_glow, [0.55, 1.45 + 0.05 * phase, -0.2], [0, 0, 0], 1, 4.5, 1, mat('heaven_gold'));
    b.anchorPoint(ANCHOR.root, [0, 0, 0]);
    b.anchorPoint(ANCHOR.halo_center, [0.55, 1.45 + 0.05 * phase, -0.2]);
    b.anchorBox(ANCHOR.hurtbox, [-0.3, 0, -0.1], [0.3, 1.58, 0.1]);
    b.anchorBox(ANCHOR.hitbox, [-0.75, 0.6, 0.1], [-0.25, 1.75, 0.4]);
  });
}

const f64 = (a: Float64Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
const i32 = (a: Int32Array): Uint8Array => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);

/** One SHA-256 over every buffer of a CellResult (little-endian host, which is all we run on). */
export function hashCell(c: CellResult): string {
  const meta = utf8(JSON.stringify([c.w, c.h, Object.keys(c.inkPairs).sort().map((k) => [k, c.inkPairs[k]]), Object.keys(c.anchors).sort().map((k) => [k, c.anchors[k]])]));
  const parts = [c.index, c.emission, c.normal, c.kind, i32(c.part), c.group, c.material, c.coverage, f64(c.depth), f64(c.rawNormal), c.shade, meta];
  let n = 0;
  for (const p of parts) n += p.length;
  const all = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    all.set(p, o);
    o += p.length;
  }
  return sha256Hex(all);
}

/** The sheets the benchmark and the budget test time: the 8-key capsule walk as built, and 4x denser (a realistic character triangle count). */
export function benchJobs(): { label: string; job: SheetJob }[] {
  const w = capsuleWalk(8);
  return [
    { label: 'walk8', job: walkJob(w) },
    { label: 'walk8_dense4x', job: walkJob(w, { scenes: w.scenes.map((s) => subdivide(s, 1)) }) },
  ];
}

/** UV sphere with smooth normals (counter-clockwise seen from outside). `sy` squashes or stretches it along Y. */
export function sphere(b: FrameSceneBuilder, c: [number, number, number], radius: number, rings: number, segs: number, at: TriAttrs, sy = 1): void {
  const one = { ...at, flags: 0 };
  const row: number[][] = [];
  for (let i = 0; i <= rings; i++) {
    const phi = (TAU / 2) * (i / rings);
    const y = cos(phi), r = sin(phi);
    const ids: number[] = [];
    for (let k = 0; k < segs; k++) {
      const th = (TAU * k) / segs;
      const n: [number, number, number] = [r * cos(th), y, r * sin(th)];
      // normal of an ellipsoid stretched by sy along Y: (nx, ny / sy, nz), renormalised
      const m = Math.sqrt(n[0] * n[0] + (n[1] / sy) * (n[1] / sy) + n[2] * n[2]);
      ids.push(b.vertex([c[0] + n[0] * radius, c[1] + n[1] * radius * sy, c[2] + n[2] * radius], [n[0] / m, n[1] / sy / m, n[2] / m]));
    }
    row.push(ids);
  }
  for (let i = 0; i < rings; i++) {
    for (let k = 0; k < segs; k++) {
      const k1 = (k + 1) % segs;
      if (i > 0) b.triangle(row[i][k], row[i][k1], row[i + 1][k], one);
      if (i < rings - 1) b.triangle(row[i][k1], row[i + 1][k1], row[i + 1][k], one);
    }
  }
}

/** Material ids a look-test figure draws with on any cast palette: non-emissive ramps in order (cycled), and the first emissive ramp or -1. */
export function paletteMaterials(ramps: RampSpec): { body: number[]; glow: number } {
  const body: number[] = [];
  let glow = -1;
  ramps.ramps.forEach((r, i) => {
    if (r.emissive) {
      if (glow < 0) glow = i;
    } else if (r.name !== 'boot_dark') body.push(i);
  });
  return { body, glow };
}

/**
 * Look-test statue: round head, ellipsoid torso, an arm crossing the chest 12 cm in front of
 * it, a hanging arm, two legs, a back cape, a shaft with a glowing head when the palette has
 * living light. Bigger and rounder than the capsule figure, in the palette's own materials,
 * so shading bands, hatching, rim and ink can be judged. `phase` swings the limbs.
 */
export function statue(ramps: RampSpec = G, phase = 0): FrameScene {
  const { body, glow } = paletteMaterials(ramps);
  const m = (i: number): number => body[i % body.length];
  const at = (partId: number, group: number, material: number, over: Partial<TriAttrs> = {}): TriAttrs => ({ partId, occlusionGroup: group, materialId: material, layerPriority: 1, partClass: PART_CLASS.trunk, flags: 0, ...over });
  return scene((b) => {
    sphere(b, [0, 1.02, 0], 0.27, 10, 16, at(1, OCCLUSION_GROUP.trunk, m(1)), 1.45);
    sphere(b, [0, 1.6, 0.01], 0.17, 10, 16, at(2, OCCLUSION_GROUP.trunk, m(0), { partClass: PART_CLASS.face, layerPriority: 3 }));
    sphere(b, [0, 1.68, -0.03], 0.175, 8, 14, at(3, OCCLUSION_GROUP.hair, m(3), { partClass: PART_CLASS.hair, layerPriority: 2 }), 0.8);
    // arm across the chest, and a hanging arm
    cylinder(b, [-0.3, 1.3, 0.02], [-0.02 + 0.06 * phase, 0.95, 0.3], 0.06, 12, at(4, OCCLUSION_GROUP.arm_r, m(0), { partClass: PART_CLASS.limb, layerPriority: 2 }));
    cylinder(b, [0.3, 1.3, 0], [0.36, 0.72, 0.04 + 0.1 * phase], 0.06, 12, at(5, OCCLUSION_GROUP.arm_l, m(0), { partClass: PART_CLASS.limb, layerPriority: 2 }));
    cylinder(b, [-0.13, 0.72, 0], [-0.15, 0.03, 0.12 * phase], 0.085, 12, at(6, OCCLUSION_GROUP.leg_r, m(2), { partClass: PART_CLASS.limb, layerPriority: 2 }));
    cylinder(b, [0.13, 0.72, 0], [0.17, 0.03, -0.12 * phase], 0.085, 12, at(7, OCCLUSION_GROUP.leg_l, m(2), { partClass: PART_CLASS.limb, layerPriority: 2 }));
    // cape behind the trunk
    const cape = at(8, OCCLUSION_GROUP.cloth, m(4), { partClass: PART_CLASS.attire, flags: TRI_FLAG.double_sided });
    const v = [b.vertex([-0.34, 0.35, -0.36], [0, 0.2, 0.98]), b.vertex([0.34, 0.35, -0.36], [0, 0.2, 0.98]), b.vertex([0.26, 1.42, -0.3], [0, 0.1, 0.995]), b.vertex([-0.26, 1.42, -0.3], [0, 0.1, 0.995])];
    b.quad(v[0], v[1], v[2], v[3], cape);
    b.stroke([0.36, 0.72, 0.06], [0.5, 1.85, 0.1], { ...at(9, OCCLUSION_GROUP.weapon, m(2), { partClass: PART_CLASS.weapon, flags: STROKE_FLAG.depth_test, layerPriority: 6 }), widthPx: 2 });
    if (glow >= 0) {
      b.stroke([0.5, 1.85, 0.1], [0.53, 2.05, 0.1], { ...at(10, OCCLUSION_GROUP.weapon, glow, { partClass: PART_CLASS.weapon, flags: STROKE_FLAG.depth_test | STROKE_FLAG.emissive, layerPriority: 6 }), widthPx: 1 });
      b.emission(EMISSION_KIND.core_segment, [0.5, 1.85, 0.1], [0.53, 2.05, 0.1], 1, 3.5, 0.9, glow);
    }
    b.anchorPoint(ANCHOR.root, [0, 0, 0]);
  });
}

/** A copy of the scene with every material id sent through `f` (the capsule figure on a palette other than its own). */
export function remapMaterials(s: FrameScene, f: (id: number) => number): FrameScene {
  return { ...s, triMaterialId: s.triMaterialId.map(f), strokeMaterialId: s.strokeMaterialId.map(f), emissionMaterialId: s.emissionMaterialId.map(f) };
}
