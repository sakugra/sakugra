/**
 * Dreamscape Sunlit Courtyard & Pool Ladder kit (`visual.environments.dreamscape_courtyard`), promoted
 * from Group F `f28_dreamscape.ts` (the analytic ray-cast plate) into real geometry: extruded keyhole
 * sea arch, rose colonnade wall with five columns + architrave, terracotta tower, ochre Escher stairs
 * (three flights, a landing and a floating landing), tiled deck around a sunk pool with a coping rim,
 * a 4-rung brass pool ladder on curved gooseneck rails, and a solitary figure for scale.
 *
 * World: metres, +y up; the camera looks across the deck toward the sea arch (+z).
 * `dreamscapeShadowScene` hands the same layout to `renderDirectionalShadowMask` as analytic boxes,
 * capped cylinders, a sphere and the keyhole triangle mesh.
 */
import { DEG2RAD, PI, TAU, atan2, cos, sin, type Vec3 } from '@sakugra/contracts';
import { renderDirectionalShadowMask, type OrthoShadowCamera, type ShadowBox, type ShadowCylinder, type ShadowSceneInput } from '@sakugra/pixel-renderer';
import { box, ellipsoid, merge, type Mesh } from '../p1/mesh.ts';
import { gridMesh, rasterizeKit, tube, v3add, v3sub, v3unit, type KitGbuffer, type Rgb } from './raster.ts';

/** Part ids (4 = cartridge accent: the brass ladder is the focal prop). */
export const DREAM_PART = { BG: 0, FLOOR: 1, ROSE_WALL: 2, KEYHOLE: 3, LADDER: 4, STAIRS: 5, TOWER: 6, WATER: 7, RIM: 8, FIGURE: 9, COLUMN: 10 } as const;
const D = DREAM_PART;

/** Albedo per part id: terracotta / rose / sage / ochre / brass / cerulean on apricot paper. */
export const DREAM_PALETTE: readonly Rgb[] = [
  [250, 212, 180], [243, 195, 166], [242, 184, 162], [59, 98, 85], [196, 144, 47], [242, 183, 56],
  [229, 141, 110], [51, 169, 180], [251, 230, 208], [43, 34, 51], [236, 206, 182],
];

/** Direction toward the sun (upper left, slightly toward the viewer). */
export const DREAMSCAPE_SUN: Vec3 = v3unit([-0.6, 0.8, -0.35]);

/** Keyhole sea arch: wall slab with a circle + slot opening, extruded along z. */
export const KEYHOLE = { cx: 0.8, cy: 5.2, r: 3.1, slot: 1.5, x0: -5, x1: 5, y1: 10, z0: 8, z1: 9.2 } as const;
/** Sunk pool opening in the deck and the ladder's back-edge rail spacing. */
export const POOL = { x0: 1.5, x1: 4.5, z0: 1, z1: 5, water: -0.3 } as const;
export const LADDER = { rails: [2.635, 3.335] as const, z: 4.895, top: 1.6, reach: 0.35, rungs: [0, 0.4, 0.8, 1.2] as const, r: 0.035 } as const;

export interface PartBox extends ShadowBox { readonly part: number }
export interface PartCylinder extends ShadowCylinder { readonly part: number }

export interface DreamscapeCourtyard {
  readonly boxes: readonly PartBox[];
  readonly cylinders: readonly PartCylinder[];
  /** Curved gooseneck rail centre-lines (one per side). */
  readonly rails: readonly (readonly Vec3[])[];
  readonly head: { readonly center: Vec3; readonly radius: number };
  /** Keyhole arch triangle mesh (front, back, reveal, outer rim). */
  readonly keyhole: Mesh;
  /** Every surface as a triangle mesh for the G-buffer. */
  readonly meshes: readonly Mesh[];
}

/** Distance from the keyhole centre to its contour along unit (dx, dy): circle union slot (star-shaped). */
function holeReach(dx: number, dy: number): number {
  if (dy >= 0) return KEYHOLE.r;
  return Math.max(KEYHOLE.r, Math.min(Math.abs(dx) > 1e-9 ? KEYHOLE.slot / Math.abs(dx) : Infinity, KEYHOLE.cy / -dy));
}
function rectReach(dx: number, dy: number): number {
  const tx = dx > 1e-9 ? (KEYHOLE.x1 - KEYHOLE.cx) / dx : dx < -1e-9 ? (KEYHOLE.x0 - KEYHOLE.cx) / dx : Infinity;
  const ty = dy > 1e-9 ? (KEYHOLE.y1 - KEYHOLE.cy) / dy : dy < -1e-9 ? -KEYHOLE.cy / dy : Infinity;
  return Math.min(tx, ty);
}

/** Keyhole wall: angular sweep from the slot's left foot over the top to its right foot. Corner angles are doubled for hard creases. */
function keyholeMesh(): Mesh {
  const { cx, cy, r, slot, x0, x1, y1, z0, z1 } = KEYHOLE;
  const a0 = atan2(-cy, -slot) + TAU, a1 = atan2(-cy, slot), j = Math.sqrt(r * r - slot * slot);
  const corners = [atan2(-cy, x0 - cx) + TAU, atan2(y1 - cy, x0 - cx), atan2(y1 - cy, x1 - cx), atan2(-cy, x1 - cx), atan2(-j, -slot) + TAU, atan2(-j, slot)];
  const angles: number[] = [];
  for (let i = 0; i <= 120; i++) angles.push(a0 + ((a1 - a0) * i) / 120);
  for (const c of corners) angles.push(c, c);
  angles.sort((p, q) => q - p);
  const inner: Vec3[] = [], outer: Vec3[] = [];
  for (const a of angles) {
    const dx = cos(a), dy = sin(a), hi = holeReach(dx, dy), ro = rectReach(dx, dy);
    inner.push([cx + dx * hi, cy + dy * hi, 0]);
    outer.push([cx + dx * ro, cy + dy * ro, 0]);
  }
  const at = (ps: Vec3[], z: number): Vec3[] => ps.map((p): Vec3 => [p[0], p[1], z]);
  const faces = [[at(inner, z0), at(outer, z0)], [at(outer, z1), at(inner, z1)], [at(inner, z1), at(inner, z0)], [at(outer, z0), at(outer, z1)]];
  return merge(faces.map(([a, b]) => gridMesh(a.map((p, i) => [p, b[i]]), D.KEYHOLE, 1)));
}

/** Gooseneck rail: up out of the water, a half-turn over the coping, down onto the deck. */
function railPath(x: number): Vec3[] {
  const { z, top, reach } = LADDER, out: Vec3[] = [];
  for (let i = 0; i <= 8; i++) out.push([x, POOL.water + ((top - POOL.water) * i) / 8, z]);
  for (let i = 1; i < 12; i++) {
    const a = (PI * i) / 12;
    out.push([x, top + reach * 0.55 * sin(a), z + reach * (1 - cos(a))]);
  }
  for (let i = 0; i <= 8; i++) out.push([x, top - (top * i) / 8, z + 2 * reach]);
  return out;
}

let cached: DreamscapeCourtyard | null = null;

/** Build (once) the whole courtyard layout and its meshes. */
export function buildDreamscapeCourtyard(): DreamscapeCourtyard {
  if (cached) return cached;
  const boxes: PartBox[] = [];
  const add = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, part: number): void => void boxes.push({ min: [x0, y0, z0], max: [x1, y1, z1], part });
  const { x0: px0, x1: px1, z0: pz0, z1: pz1, water } = POOL;
  add(-10, -1.2, -8, 6, water, 9.2, D.WATER);
  add(-10, water, -8, px0, 0, 9.2, D.FLOOR);
  add(px1, water, -8, 6, 0, 9.2, D.FLOOR);
  add(px0, water, -8, px1, 0, pz0, D.FLOOR);
  add(px0, water, pz1, px1, 0, 9.2, D.FLOOR);
  for (const [a, b, c, d] of [[px0 - 0.18, px1 + 0.18, pz0 - 0.18, pz0], [px0 - 0.18, px1 + 0.18, pz1, pz1 + 0.18], [px0 - 0.18, px0, pz0, pz1], [px1, px1 + 0.18, pz0, pz1]]) add(a, 0, c, b, 0.06, d, D.RIM);
  add(5, 0, -8, 6, 7, 9.2, D.ROSE_WALL);
  add(4.3, 4.4, -8, 5, 4.85, 9.2, D.ROSE_WALL);
  add(-5, 0, 5.6, -3.2, 7.5, 8, D.TOWER);
  for (let i = 0; i < 5; i++) add(-4.5 + 0.6 * i, 0, -4.5, -3.9 + 0.6 * i, 0.3 * (i + 1), -3.3, D.STAIRS);
  add(-1.5, 0, -4.5, -0.3, 1.5, -3.3, D.STAIRS);
  for (let i = 0; i < 4; i++) add(-1.5, 0, -3.3 + 0.5 * i, -0.3, 1.8 + 0.3 * i, -2.8 + 0.5 * i, D.STAIRS);
  for (let i = 0; i < 6; i++) add(-2.1 - 0.6 * i, 2.86 + 0.3 * i, -2.5, -1.5 - 0.6 * i, 3.0 + 0.3 * i, -1.3, D.STAIRS);
  add(-6.4, 4.36, -2.5, -5.1, 4.5, -1.3, D.STAIRS);
  add(0.67, 0, 7.13, 0.93, 0.84, 7.27, D.FIGURE);
  const cylinders: PartCylinder[] = [];
  for (const z of [-6.4, -3.2, 0, 3.2, 6.4]) {
    cylinders.push({ a: [4.75, 0, z], b: [4.75, 4.15, z], radius: 0.2, part: D.COLUMN });
    add(4.47, 4.15, z - 0.28, 5, 4.4, z + 0.28, D.COLUMN);
    add(4.47, 0, z - 0.28, 5, 0.18, z + 0.28, D.COLUMN);
  }
  const rails = LADDER.rails.map(railPath);
  const rungs: PartCylinder[] = LADDER.rungs.map((y) => ({ a: [LADDER.rails[0], y, LADDER.z], b: [LADDER.rails[1], y, LADDER.z], radius: 0.028, part: D.LADDER }));
  const straight = [...cylinders, ...rungs];
  for (const rail of rails) for (let i = 0; i + 1 < rail.length; i++) cylinders.push({ a: rail[i], b: rail[i + 1], radius: LADDER.r, part: D.LADDER });
  cylinders.push(...rungs);
  const head = { center: [0.8, 1.0, 7.2] as Vec3, radius: 0.15 };
  const keyhole = keyholeMesh();
  // Alternate ochre tread tones so each step reads as its own block.
  const meshes: Mesh[] = [keyhole, ...boxes.map((b, i) => box(b.min, b.max, b.part, b.part === D.STAIRS && i % 2 ? 0.9 : 1))];
  for (const c of straight) meshes.push(tube([c.a, c.b], () => c.radius, c.part, 1, c.part === D.COLUMN ? 14 : 6));
  for (const rail of rails) meshes.push(tube(rail, () => LADDER.r, D.LADDER, 1, 8));
  meshes.push(ellipsoid(head.center, [head.radius, head.radius, head.radius], D.FIGURE, 1, 10));
  cached = { boxes, cylinders, rails, head, keyhole, meshes };
  return cached;
}

/** The courtyard as analytic occluders for `renderDirectionalShadowMask`. */
export function dreamscapeShadowScene(): ShadowSceneInput {
  const c = buildDreamscapeCourtyard();
  return { boxes: c.boxes, cylinders: c.cylinders, spheres: [c.head], meshes: [{ positions: c.keyhole.pos, indices: c.keyhole.idx }] };
}

/** The plate camera of the source still: orthographic, yaw 18 deg, pitch 24 deg, 13.5 m wide. */
export function dreamscapeCamera(yawDeg = 18, pitchDeg = 24, width = 13.5): OrthoShadowCamera {
  const yaw = yawDeg * DEG2RAD, pitch = pitchDeg * DEG2RAD, cp = cos(pitch);
  const f: Vec3 = [sin(yaw) * cp, -sin(pitch), cos(yaw) * cp];
  // Frame centre of the source plate: 0.75 m left and 6.3 m up of the origin on the image plane.
  const target = v3add(v3add([0, 0, 0], [cos(yaw), 0, -sin(yaw)], -0.75), [sin(yaw) * sin(pitch), cp, cos(yaw) * sin(pitch)], 6.3);
  return { position: v3sub(target, [f[0] * 60, f[1] * 60, f[2] * 60]), forward: f, up: [0, 1, 0], width };
}

export interface DreamscapeGbufferOptions {
  readonly yawDeg?: number;
  readonly pitchDeg?: number;
  /** Attach `shadowMask` (T3 crisp sun umbra). Default true. */
  readonly shadow?: boolean;
  readonly mapSize?: 512 | 1024;
}

/** Multi-hue courtyard G-buffer (+ worldPos / worldNormal and, by default, the cast-shadow mask). */
export function rasterizeDreamscapeGbuffer(w: number, h: number, opts: DreamscapeGbufferOptions = {}): KitGbuffer & { shadowMask?: Uint8Array } {
  const c = buildDreamscapeCourtyard();
  const gb = rasterizeKit(c.meshes, DREAM_PALETTE, dreamscapeCamera(opts.yawDeg, opts.pitchDeg), w, h);
  if (opts.shadow === false) return gb;
  const shadowMask = renderDirectionalShadowMask(dreamscapeShadowScene(), DREAMSCAPE_SUN, gb.camera, w, h, { worldPos: gb.worldPos, normals: gb.worldNormal, mapSize: opts.mapSize ?? 512 });
  return { ...gb, shadowMask };
}
