/**
 * Botanical Peony Stem kit (`visual.botanicals.peony_stem`), promoted from Group F `f29_hyperbloom.ts`
 * (the polar SDF blossom) into real geometry: three peonies on S-curved emerald stems, each a stack of
 * ruffled, cupped petal grids (crimson/coral outer, rose/magenta mid, ivory/blush inner) around a lime
 * pistil and a golden-angle stamen cluster, with sepals and serrated, folded leaves carrying a pale midrib.
 *
 * World: metres, +y up; the bouquet springs from y = -5 and faces the viewer (+z).
 * `swayPhase` bends the stem tops (more toward the head) so a loop of phases animates a breeze.
 * Browser-clean; transcendentals from `@sakugra/contracts` detMath only, no RNG.
 */
import { PI, TAU, clamp, smoothstep, cos, sin, type Vec3 } from '@sakugra/contracts';
import { ellipsoid, type Mesh } from '../p1/mesh.ts';
import { gridMesh, orbitCamera, rasterizeKit, tube, v3add, v3cross, v3dot, v3sub, v3unit, type KitGbuffer, type Rgb } from './raster.ts';

/** Part ids (4 = cartridge accent: the golden stamens are the focal glint). */
export const PEONY_PART = { BG: 0, STEM: 1, LEAF: 2, CRIMSON: 3, STAMEN: 4, ROSE: 5, IVORY: 6, CORAL: 7, MAGENTA: 8, BLUSH: 9, SEPAL: 10, VEIN: 11, PISTIL: 12, URN: 13, COLLAR: 14 } as const;
const Q = PEONY_PART;

/** Albedo per part id: emerald / crimson / gold / rose / ivory / coral / magenta / blush on plum night. */
export const PEONY_PALETTE: readonly Rgb[] = [
  [26, 14, 38], [28, 118, 72], [44, 138, 68], [192, 18, 50], [255, 196, 46], [238, 86, 130], [255, 244, 228],
  [255, 112, 86], [212, 34, 138], [255, 194, 202], [86, 148, 58], [170, 216, 122], [198, 232, 94],
  [67, 60, 58], [177, 133, 76],
];

const hash = (n: number): number => { const s = sin(n * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };
/** a * ka + b * kb */
const mix = (a: readonly number[], ka: number, b: readonly number[], kb: number): Vec3 => [a[0] * ka + b[0] * kb, a[1] * ka + b[1] * kb, a[2] * ka + b[2] * kb];

interface Ring { n: number; R: number; W: number; th: number; curl: number; cup: number; ruff: number; parts: readonly [number, number] }
/** Sepals, then outer -> inner petal rings; `th` = opening angle from the head axis (rad), `curl` bends tips inward. */
const RINGS: readonly Ring[] = [
  { n: 5, R: 0.55, W: 0.24, th: 2.0, curl: 0.25, cup: 0.04, ruff: 0, parts: [Q.SEPAL, Q.SEPAL] },
  { n: 9, R: 1.15, W: 0.62, th: 1.32, curl: -0.6, cup: 0.22, ruff: 0.07, parts: [Q.CRIMSON, Q.CORAL] },
  { n: 8, R: 0.95, W: 0.52, th: 0.98, curl: -0.65, cup: 0.2, ruff: 0.06, parts: [Q.ROSE, Q.MAGENTA] },
  { n: 7, R: 0.72, W: 0.42, th: 0.8, curl: -0.5, cup: 0.16, ruff: 0.05, parts: [Q.IVORY, Q.BLUSH] },
  { n: 6, R: 0.5, W: 0.32, th: 0.56, curl: -0.35, cup: 0.12, ruff: 0.04, parts: [Q.BLUSH, Q.IVORY] },
];

/** One cupped, ruffled petal: shared-vertex quad grid swept out from the head centre along azimuth `phi`. */
function petal(C: Vec3, A: Vec3, e1: Vec3, e2: Vec3, phi: number, g: Ring, open: number, s: number, seed: number, part: number, flexAngle: number, inwardCurl: number, highRes: boolean): Mesh {
  const er = mix(e1, cos(phi), e2, sin(phi)), et = mix(e1, -sin(phi), e2, cos(phi));
  const NU = highRes ? 22 : 8, NV = highRes ? 14 : 6, R = g.R * s * (0.9 + 0.2 * hash(seed)), rows: Vec3[][] = [];
  const opening = g.th * open + flexAngle + (highRes ? 0.27 * smoothstep(0.48, 1, open) : 0);
  let P = v3add(C, er, 0.07 * s);
  for (let i = 0; i <= NU; i++) {
    const u = i / NU, th = opening + (g.curl - inwardCurl * u) * u * u;
    const d = mix(er, sin(th), A, cos(th)), n = mix(er, cos(th), A, -sin(th));
    if (i > 0) P = v3add(P, d, R / NU);
    const half = highRes
      ? Math.min(g.W * s * sin(PI * (0.07 + 0.84 * u)), 0.56 * v3dot(v3sub(P, C), er) + 0.034 * s)
        * Math.sqrt(1 - 0.96 * smoothstep(0.68, 1, u))
      : g.W * s * sin(PI * (0.12 + 0.62 * u));
    const row: Vec3[] = [];
    for (let j = 0; j <= NV; j++) {
      const v = (j / NV) * 2 - 1, ruf = g.ruff * s * u * u * sin(v * (highRes ? 4 : 7) + seed * 3.1 + u * 5);
      const cup = highRes ? g.cup * s * sin(PI * u) * v * v * (0.8 + 0.18 * v) : g.cup * s * v * v;
      row.push(v3add(v3add(P, et, v * half), n, highRes ? ruf * 0.44 - cup : ruf - cup));
    }
    rows.push(row);
  }
  return gridMesh(rows, part, 0.8 + 0.2 * hash(seed + 7));
}

/** Petal rings + pistil + 34 golden-angle stamens around head centre `C` facing axis `A`. */
function blossom(out: Mesh[], C: Vec3, A: Vec3, s: number, open: number, rot: number, seed: number, petalFlex: number, closure: number, highRes: boolean): void {
  const e1 = v3unit(v3cross(A, Math.abs(A[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0])), e2 = v3cross(A, e1);
  RINGS.forEach((g, L) => {
    // The conservatory specimen carries 35 petals across four whorls plus five sepals.
    const count = g.n + (highRes && L > 0 ? (L === 3 ? 2 : 1) : 0);
    for (let k = 0; k < count; k++) {
      const sd = seed * 31 + L * 7 + k, phi = rot + L * 0.71 + ((k + 0.3 * hash(sd)) * TAU) / count;
      const flexAngle = petalFlex !== 0 && (L === 1 || L === 2) ? 0.08 * petalFlex * sin(sd * 1.7 + phi) : 0;
      out.push(petal(C, A, e1, e2, phi, g, L ? open : 1, s, sd, g.parts[k & 1], flexAngle, L === 1 ? 0.48 * closure : L === 2 ? 0.25 * closure : 0, highRes));
    }
  });
  out.push(ellipsoid(v3add(C, A, 0.26 * s), [0.12 * s, 0.12 * s, 0.12 * s], Q.PISTIL, 1, 10));
  const openScale = highRes ? clamp(1 - 0.65 * closure, 0.28, 1) : 1;
  const rc = 0.34 * s * openScale;
  const headScale = highRes ? clamp(1 - 0.45 * closure, 0.48, 1) : 1;
  for (let k = 0; k < 34; k++) {
    const a = k * 2.39996 + rot, rr = rc * Math.sqrt((k + 0.5) / 34);
    const lift = highRes ? 0.24 * s + 0.14 * s * (1 - rr / Math.max(rc, 1e-4)) + 0.18 * s * closure : 0.24 * s + 0.14 * s * (1 - rr / rc);
    const p = v3add(mix(e1, cos(a) * rr, e2, sin(a) * rr), v3add(C, A, lift));
    if (highRes) {
      const root = v3add(v3add(C, A, 0.14 * s + 0.12 * s * closure), v3sub(p, C), 0.36);
      out.push(tube([root, v3add(root, v3sub(p, root), 0.57), p], (t) => s * headScale * (0.012 - 0.005 * t), Q.STAMEN, 0.66, 6));
    }
    out.push(ellipsoid(p, [0.055 * s * headScale, (highRes ? 0.073 : 0.055) * s * headScale, 0.055 * s * headScale],
      Q.STAMEN, 0.85 + 0.15 * hash(seed + k), highRes ? 10 : 6, 0.25));
  }
}

/** Serrated, V-folded, drooping leaf (18 x 4 grid) plus a pale midrib tube. */
function leaf(out: Mesh[], root: Vec3, psi: number, L: number, W: number, seed: number, highRes: boolean): void {
  const d = v3unit([cos(psi), 0.5, sin(psi)]), side = v3unit(v3cross(d, [0, 1, 0])), up = v3cross(side, d);
  const NU = highRes ? 30 : 18, NV = highRes ? 8 : 4, rows: Vec3[][] = [], rib: Vec3[] = [];
  for (let i = 0; i <= NU; i++) {
    const u = i / NU, c = v3add(v3add(root, d, L * u), up, -0.5 * L * u * u);
    const saw = (u * 8 + hash(seed)) % 1, half = W * Math.sqrt(Math.max(0, sin(PI * u))) * (1 - 0.35 * u), row: Vec3[] = [];
    for (let j = 0; j <= NV; j++) {
      const v = (j / NV) * 2 - 1, edge = Math.abs(v) > 0.99 && u < 0.95 ? 1 + 0.18 * saw : 1;
      row.push(v3add(v3add(c, side, v * half * edge), up, 0.35 * half * (highRes ? Math.sqrt(v * v + 0.03) - Math.sqrt(0.03) : Math.abs(v))));
    }
    rows.push(row);
    rib.push(v3add(c, up, 0.01));
  }
  out.push(gridMesh(rows, Q.LEAF, 0.82 + 0.18 * hash(seed + 3)));
  out.push(tube(rib, (t) => 0.025 * (1 - 0.8 * t), Q.VEIN, 1, highRes ? 8 : 4));
}

interface Bloom { x: number; z: number; h: number; amp: number; lean: number; s: number; open: number; rot: number }
/** Hero bloom, a coral-forward side bloom and a half-open bud. */
const BLOOMS: readonly Bloom[] = [
  { x: 0.2, z: 0, h: 7.2, amp: 0.5, lean: 0.25, s: 1.2, open: 1, rot: 0.2 },
  { x: -1.8, z: -0.6, h: 5.5, amp: -0.42, lean: -0.6, s: 0.92, open: 0.82, rot: 1.1 },
  { x: 1.8, z: 0.5, h: 4.5, amp: 0.38, lean: 0.55, s: 0.7, open: 0.5, rot: 2.3 },
];
const BASE_Y = -5;

export interface PeonyBouquetOptions {
  readonly highRes?: boolean;
  readonly includeUrn?: boolean;
}

function urnSurface(profile: readonly (readonly [number, number])[], part: number, flute: number): Mesh {
  const rows: Vec3[][] = [];
  for (let k = 1; k < profile.length; k++) {
    const [y0, radius0] = profile[k - 1], [y1, radius1] = profile[k];
    for (let j = k === 1 ? 0 : 1; j <= 5; j++) {
      const t = j / 5, y = y0 + (y1 - y0) * t;
      const radius = radius0 + (radius1 - radius0) * smoothstep(0, 1, t);
      const relief = flute * smoothstep(-4.82, -4.64, y) * (1 - smoothstep(-3.86, -3.70, y));
      rows.push(Array.from({ length: 145 }, (_, i): Vec3 => {
        const a = TAU * i / 144;
        const r = radius * (1 + relief * cos(18 * a));
        return [r * cos(a), y, r * sin(a)];
      }));
    }
  }
  return gridMesh(rows, part, 1);
}

export interface PeonyBouquet {
  readonly meshes: readonly Mesh[];
  /** Blossom head centres (hero first). */
  readonly heads: readonly Vec3[];
  /** Suggested camera target. */
  readonly target: Vec3;
}

/** Build the bouquet; `swayPhase` (rad) bends each stem top independently. */
export function buildPeonyBouquet(swayPhase = 0, petalFlex = 0, bloomOpen = 1, { highRes = false, includeUrn = false }: PeonyBouquetOptions = {}): PeonyBouquet {
  const meshes: Mesh[] = [], heads: Vec3[] = [];
  const opening = clamp(bloomOpen, 0.18, 1.15);
  const closure = Math.max(0, 1 - opening);
  if (includeUrn) {
    meshes.push(
      urnSurface([
        [-5.2, 0], [-5.2, 0.86], [-5.11, 0.89], [-5.02, 0.82], [-4.95, 0.56],
        [-4.80, 0.47], [-4.61, 0.59], [-4.26, 0.91], [-3.98, 1.02], [-3.79, 0.94],
        [-3.70, 1.02], [-3.60, 1.02], [-3.60, 0.87], [-3.70, 0.81], [-4.55, 0.40], [-4.61, 0],
      ], Q.URN, 0.047),
      urnSurface([[-3.72, 1.005], [-3.70, 1.033], [-3.65, 1.039], [-3.63, 1.023]], Q.COLLAR, 0),
    );
  }
  const segments = highRes ? 44 : 24;
  BLOOMS.forEach((b, i) => {
    const x0 = b.x * 0.2, sway = 0.22 * sin(swayPhase + i * 1.7), path: Vec3[] = [];
    for (let k = 0; k <= segments; k++) {
      const t = k / segments, top = t * t;
      const x = x0 + (b.x - x0) * t + b.amp * sin(TAU * t) + (b.lean + sway) * top;
      const y = BASE_Y + b.h * t;
      const z = b.z * t + 0.15 * b.amp * sin(PI * t) + 0.3 * top;
      // Hold all three stems inside the urn bowl until they cleanly clear the -3.60 rim.
      const neck = smoothstep(-3.68, -2.45, y);
      path.push(includeUrn ? [x0 * 0.72 + (x - x0 * 0.72) * neck, y, z * neck] : [x, y, z]);
    }
    meshes.push(tube(path, (t) => 0.11 * (1 - 0.4 * t) * (0.7 + 0.3 * b.s), Q.STEM, 1, highRes ? 14 : 8));
    const tip = path[segments], A = v3unit(v3add(v3unit(v3sub(tip, path[highRes ? 40 : 22])), [0, 0, 1], highRes ? 1.24 : 0.55)), C = v3add(tip, A, 0.08 * b.s);
    blossom(meshes, C, A, highRes ? b.s * (i === 0 ? 1.50 : 1.24) : b.s, b.open * opening, b.rot, i + 1, petalFlex, closure, highRes);
    heads.push(C);
    for (let l = 0; l < 2; l++) leaf(meshes, path[highRes ? 13 + l * 11 : 7 + l * 6], b.rot + l * 2.6 + i * 0.9, 1.7 * (0.75 + 0.25 * b.s), 0.42, i * 5 + l, highRes);
  });
  return { meshes, heads, target: [0, -0.6, 0] };
}

export interface PeonyGbufferOptions extends PeonyBouquetOptions {
  readonly swayPhase?: number;
  /** Orbit yaw about +y (0 = viewer on +z). */
  readonly yawRad?: number;
  /** Orbit pitch (> 0 looks down). Default 0.18. */
  readonly pitchRad?: number;
  /** Orthographic width in metres. Default 8.5. */
  readonly cameraWidth?: number;
  readonly targetOffset?: readonly [number, number, number];
  /** Outer petal opening modulation. Default 0. */
  readonly petalFlex?: number;
  readonly bloomOpen?: number;
  /** Pinhole distance in metres. Camera width is measured at the target plane. */
  readonly perspectiveDistance?: number;
}

/** Multi-hue peony G-buffer (+ worldPos / worldNormal / partIds) through an 8.5 m orthographic orbit camera. */
export function rasterizePeonyGbuffer(w: number, h: number, opts: PeonyGbufferOptions = {}): KitGbuffer {
  const b = buildPeonyBouquet(opts.swayPhase ?? 0, opts.petalFlex ?? 0, opts.bloomOpen ?? 1, opts);
  const target = opts.targetOffset ? v3add(b.target, opts.targetOffset) : b.target;
  const camera = orbitCamera(target, opts.yawRad ?? 0, opts.pitchRad ?? 0.18, opts.cameraWidth ?? 8.5, opts.perspectiveDistance);
  const distance = opts.perspectiveDistance;
  if (distance === undefined) return rasterizeKit(b.meshes, PEONY_PALETTE, camera, w, h);

  // Preproject into the kit's raster space. Reciprocal depth sorts overlapping petals
  // correctly in screen space. The unwarped normals retain the original sculpted shading.
  const forward = v3unit(camera.forward);
  const meshes = b.meshes.map((mesh) => {
    const pos = mesh.pos.slice();
    for (let i = 0; i < pos.length; i += 3) {
      const relative = v3sub([pos[i], pos[i + 1], pos[i + 2]], camera.position);
      const depth = v3dot(relative, forward);
      const magnification = distance / Math.max(depth, 0.05);
      const projected = v3add(mix(relative, magnification, camera.position, 1),
        forward, distance * (1 - magnification));
      pos.set(projected, i);
    }
    return { ...mesh, pos };
  });
  return rasterizeKit(meshes, PEONY_PALETTE, camera, w, h);
}
