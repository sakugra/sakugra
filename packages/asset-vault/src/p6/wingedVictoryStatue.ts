/**
 * Winged Victory Statue (`visual.props.winged_victory_statue`): a classical Hellenistic winged figure on
 * a stepped octagonal plinth. Helmed head with a sweeping crest, contrapposto torso with clavicle /
 * sternum / rib contours over an internal rib cage + heart core (so a two-sided X-ray pass finds real
 * sculpture inside the chest), a wind-fluted chiton skirt and diagonal himation sash, a raised right
 * arm gripping a ceremonial greatsword whose blade crosses the body to the poised left hand, and two
 * asymmetric multi-tier feathered wings arching up and back from the scapulae.
 * World: metres, +y up, the figure faces +z (yaw 0 = face-on). Browser-clean; detMath only.
 */
import { PI, TAU, cos, sin, type Vec3 } from '@sakugra/contracts';
import { exportImportedMeshToObj, normalizeImportedMesh, type ImportedMesh } from '@sakugra/rig-core';
import { hash01 } from '../p1/det.ts';
import { merge, type Mesh } from '../p1/mesh.ts';
import { gridMesh, orbitCamera, rasterizeKit, tube, v3add, v3cross, v3sub, v3unit, type KitGbuffer, type Rgb, type V3 } from '../p5/raster.ts';

/** Statue part ids (index into `WINGED_VICTORY_PALETTE`). */
export const WV_PART = { PLINTH: 1, MARBLE: 2, DRAPE: 3, GOLD: 4, FEATHER: 5, SPAR: 6, HELM: 7, BLADE: 8, FULLER: 9, RIBS: 10, HEART: 11, GRIP: 12 } as const;

/** Albedo per `WV_PART`: Parian marble body, warm drapery, gilt hilt, cool steel blade, bone ribs, garnet heart. */
export const WINGED_VICTORY_PALETTE: readonly Rgb[] = [
  [0, 0, 0], [150, 142, 130], [228, 221, 206], [214, 205, 188], [212, 170, 72], [238, 232, 218], [204, 196, 180],
  [198, 190, 172], [190, 198, 208], [118, 126, 140], [232, 212, 176], [168, 48, 46], [92, 70, 52],
];

const Y0 = 0.3;
const W = WV_PART;
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const pos01 = (x: number): number => (x > 0 ? x : 0);
/** Smooth 0..1..0 hump over [c - w, c + w]. */
const hump = (x: number, c: number, w: number): number => {
  const u = (x - c) / w;
  return u > -1 && u < 1 ? (1 - u * u) * (1 - u * u) : 0;
};
const pow8 = (x: number): number => {
  const a = x * x, b = a * a;
  return b * b;
};

/** Uniform Catmull-Rom through `pts`, `n + 1` samples. */
function spline(pts: readonly V3[], n: number): Vec3[] {
  const out: Vec3[] = [], m = pts.length - 1;
  for (let i = 0; i <= n; i++) {
    const f = (i / n) * m, k = Math.min(m - 1, Math.floor(f)), t = f - k, t2 = t * t, t3 = t2 * t;
    const p0 = pts[Math.max(0, k - 1)], p1 = pts[k], p2 = pts[k + 1], p3 = pts[Math.min(m, k + 2)];
    const c = (d: number): number => 0.5 * (2 * p1[d] + (p2[d] - p0[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t2 + (3 * p1[d] - p0[d] - 3 * p2[d] + p3[d]) * t3);
    out.push([c(0), c(1), c(2)]);
  }
  return out;
}

/** Ellipsoid rows bottom -> top (outward winding), optionally only latitudes `ph0..ph1`. */
function ellipsoid(c: V3, r: V3, seg: number, rows: number, part: number, tone: number, ph0 = -PI / 2, ph1 = PI / 2, emit = 0): Mesh {
  const out: Vec3[][] = [];
  for (let j = 0; j <= rows; j++) {
    const ph = mix(ph0, ph1, j / rows), cp = cos(ph), sp = sin(ph), row: Vec3[] = [];
    for (let i = 0; i <= seg; i++) {
      const th = (i / seg) * TAU;
      row.push([c[0] + r[0] * cp * sin(th), c[1] + r[1] * sp, c[2] + r[2] * cp * cos(th)]);
    }
    out.push(row);
  }
  const m = gridMesh(out, part, tone);
  if (emit) m.emit.fill(emit);
  return m;
}

/** Torso ring profile [y, rx, rz] from waist to neck root. */
const TORSO = [[1.08, 0.13, 0.098], [1.18, 0.138, 0.1], [1.27, 0.15, 0.106], [1.35, 0.166, 0.114], [1.43, 0.18, 0.12], [1.5, 0.19, 0.122], [1.56, 0.194, 0.118], [1.6, 0.178, 0.104], [1.635, 0.128, 0.08], [1.66, 0.06, 0.05]] as const;

function torsoRadii(y: number): [number, number] {
  if (y <= TORSO[0][0]) return [TORSO[0][1], TORSO[0][2]];
  for (let i = 0; i < TORSO.length - 1; i++) {
    const a = TORSO[i], b = TORSO[i + 1];
    if (y <= b[0]) {
      const t = (y - a[0]) / (b[0] - a[0]);
      return [mix(a[1], b[1], t), mix(a[2], b[2], t)];
    }
  }
  const z = TORSO[TORSO.length - 1];
  return [z[1], z[2]];
}

/** Contrapposto twist: shoulders turn toward the raised sword arm. */
const twist = (y: number): number => -0.14 * pos01((y - 1.1) / 0.55);

/** Torso surface point at height `y`, angle `th` (0 = front +z), pushed out by `off` metres. */
function torsoPoint(y: number, th: number, off = 0): Vec3 {
  const [rx, rz] = torsoRadii(y), front = pos01(cos(th));
  let k = 1;
  if (y > 1.28 && y < 1.56) k -= 0.1 * pow8(front) * hump(y, 1.42, 0.14); // sternum groove
  k += 0.035 * hump(y, 1.37, 0.1) * sin(th) * sin(th) * front * cos((TAU * (y - 1.28)) / 0.045); // rib bands
  k += 0.07 * hump(y, 1.585, 0.025) * front * (1 - pow8(front)); // clavicles
  k += 0.06 * hump(y, 1.47, 0.07) * hump(sin(th) * sin(th), 0.35, 0.3) * front; // pectoral planes
  const a = th + twist(y);
  return [(rx * k + off) * sin(a), y + 0.025 * pos01((y - 1.3) / 0.35) * sin(a), (rz * k + off) * cos(a)];
}

function torso(): Mesh {
  const rows: Vec3[][] = [];
  for (let j = 0; j <= 14; j++) {
    const y = mix(1.08, 1.66, j / 14), row: Vec3[] = [];
    for (let i = 0; i <= 20; i++) row.push(torsoPoint(y, (i / 20) * TAU));
    rows.push(row);
  }
  return gridMesh(rows, W.MARBLE, 0.9);
}

/** Internal anatomy: six sloping rib hoops open at the sternum, spine, sternum bar and a heart core. */
function chestCore(): Mesh[] {
  const out: Mesh[] = [];
  for (let r = 0; r < 6; r++) {
    const yr = 1.52 - r * 0.042, path: Vec3[] = [];
    for (let i = 0; i <= 10; i++) {
      const th = mix(0.42, TAU - 0.42, i / 10), [rx, rz] = torsoRadii(yr), a = th + twist(yr), drop = 0.05 * (1 + cos(th)) * 0.5;
      path.push([0.74 * rx * sin(a), yr - drop, 0.7 * rz * cos(a)]);
    }
    out.push(tube(path, () => 0.0075, W.RIBS, 0.86, 4));
  }
  out.push(tube(spline([[0, 1.1, -0.07], [0, 1.3, -0.078], [0, 1.5, -0.072], [0, 1.64, -0.05]], 8), (t) => 0.016 - 0.004 * t, W.RIBS, 0.8, 5));
  out.push(tube([[0, 1.31, 0.071], [0, 1.42, 0.078], [0, 1.53, 0.074]], () => 0.009, W.RIBS, 0.9, 4));
  out.push(ellipsoid([0.028, 1.4, 0.012], [0.042, 0.052, 0.038], 10, 8, W.HEART, 0.92, -PI / 2, PI / 2, 0.25));
  return out;
}

/** Wind-blown chiton: deep `cos(9 * theta)` flutes that open toward the hem and stream back on the wind. */
function chiton(): Mesh {
  const rows: Vec3[][] = [];
  for (let j = 0; j <= 10; j++) {
    const v = j / 10, low = (1 - v) * (1 - v), row: Vec3[] = [];
    for (let i = 0; i <= 44; i++) {
      const th = (i / 44) * TAU, front = pos01(cos(th));
      const hem = Y0 + 0.13 + 0.05 * sin(2 * th + 0.5) + 0.06 * pos01(-cos(th));
      const y = mix(hem, 1.14, v);
      const r = 0.15 + 0.2 * (1 - v) * (1 - 0.35 * v) - 0.08 * low * front;
      const flute = (0.008 + 0.045 * (1 - v)) * cos(9 * th + 2.4 * v + 0.7 * sin(3 * th));
      const back = 1 + 0.55 * low * pos01(-cos(th));
      row.push([0.07 * low + (r + flute) * sin(th), y, -0.14 * low + (r + flute) * back * cos(th)]);
    }
    rows.push(row);
  }
  return gridMesh(rows, W.DRAPE, 0.82);
}

/** Himation sash: a band wound diagonally from the left shoulder to the right hip. */
function himation(): Mesh {
  const rows: Vec3[][] = [];
  for (let j = 0; j <= 2; j++) {
    const row: Vec3[] = [];
    for (let i = 0; i <= 40; i++) {
      const th = (i / 40) * TAU, y = 1.36 + 0.17 * sin(th) + (j - 1) * 0.05;
      row.push(torsoPoint(y, th, 0.014 + (j === 1 ? 0.012 : 0) + 0.006 * cos(7 * th)));
    }
    rows.push(row);
  }
  return gridMesh(rows, W.DRAPE, 0.76);
}

function plinth(): Mesh {
  const prof = [[0, 0.64], [0.08, 0.64], [0.08, 0.56], [0.23, 0.53], [0.23, 0.58], [Y0, 0.58], [Y0, 0.3], [Y0, 0]] as const, rows: Vec3[][] = [];
  for (const [y, r] of prof) {
    const row: Vec3[] = [];
    for (let i = 0; i <= 8; i++) {
      const th = (i / 8) * TAU + PI / 8;
      row.push([r * sin(th), y, r * cos(th)]);
    }
    rows.push(row);
  }
  return gridMesh(rows, W.PLINTH, 0.8);
}

function headAndHelm(): Mesh[] {
  const c: Vec3 = [0.01, 1.855, 0.02];
  const crest: Vec3[][] = [], plume: Vec3[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = i / 14, a = mix(0.3, 3.5, t), R = 0.118, h = 0.025 + 0.07 * sin(PI * Math.min(1, t * 1.25)) + 0.05 * pos01(t - 0.75);
    const base: Vec3 = [c[0], c[1] + 0.02 + R * sin(a), c[2] - 0.01 + R * cos(a)], out: Vec3 = [c[0], c[1] + 0.02 + (R + h) * sin(a), c[2] - 0.01 + (R + h) * cos(a)];
    crest.push([base, out]);
    plume.push(out);
  }
  return [
    tube([[0, 1.6, 0], [0, 1.68, 0.006], [0.005, 1.76, 0.016]], () => 0.047, W.MARBLE, 0.9, 8),
    ellipsoid(c, [0.08, 0.104, 0.094], 12, 9, W.MARBLE, 0.92),
    ellipsoid([c[0], c[1] + 0.012, c[2] - 0.004], [0.089, 0.112, 0.103], 12, 5, W.HELM, 0.84, -0.12, PI / 2),
    gridMesh(crest, W.HELM, 0.78),
    tube(plume, (t) => 0.01 + 0.008 * t, W.GOLD, 0.8, 5),
  ];
}

/** Grip point, blade axis and the sword's flat-facing frame. */
const GRIP: Vec3 = [-0.355, 1.965, 0.19];
const BLADE_D = v3unit(v3sub([0.42, 0.78, 0.33], GRIP));
const BLADE_W = v3unit(v3cross(BLADE_D, [0, 0, 1]));
const BLADE_T = v3cross(BLADE_W, BLADE_D);

function limbs(): Mesh[] {
  const limb = (pts: V3[], r0: number, r1: number): Mesh => tube(spline(pts, 10), (t) => mix(r0, r1, t), W.MARBLE, 0.9, 6);
  return [
    limb([[-0.09, 1.2, 0.0], [-0.1, 0.8, 0.04], [-0.115, Y0 + 0.08, 0.0], [-0.12, Y0 + 0.02, 0.13]], 0.075, 0.03),
    limb([[0.09, 1.2, 0.0], [0.14, 0.8, -0.12], [0.16, Y0 + 0.14, -0.3], [0.17, Y0 + 0.02, -0.2]], 0.072, 0.028),
    limb([[-0.18, 1.575, 0.0], [-0.32, 1.76, 0.07], [-0.36, 1.93, 0.16], GRIP], 0.05, 0.026),
    limb([[0.18, 1.575, 0.0], [0.3, 1.34, 0.08], [0.25, 1.16, 0.22], [0.21, 1.12, 0.27]], 0.048, 0.026),
    ellipsoid(GRIP, [0.034, 0.03, 0.034], 8, 5, W.MARBLE, 0.88),
    ellipsoid([0.205, 1.115, 0.285], [0.032, 0.028, 0.03], 8, 5, W.MARBLE, 0.88),
  ];
}

/** Greatsword: diamond blade with a raised fuller strip each face, curved gilt crossguard, grip, pommel. */
function sword(): Mesh[] {
  const guard = v3add(GRIP, BLADE_D, 0.065), L = 1.22, blade: Vec3[][] = [], fullers: Vec3[][][] = [[], []];
  for (let j = 0; j <= 20; j++) {
    const t = j / 20, c = v3add(guard, BLADE_D, L * t), hw = t < 0.86 ? 0.036 * (1 - 0.18 * t) : 0.036 * 0.845 * ((1 - t) / 0.14), ht = 0.0075 * (hw / 0.036);
    blade.push([v3add(c, BLADE_W, -hw), v3add(c, BLADE_T, ht), v3add(c, BLADE_W, hw), v3add(c, BLADE_T, -ht), v3add(c, BLADE_W, -hw)]);
    if (t <= 0.7) fullers.forEach((f, s) => {
      const o = v3add(c, BLADE_T, (s ? -1 : 1) * (ht + 0.0008));
      f.push([v3add(o, BLADE_W, -0.007), v3add(o, BLADE_W, 0.007)]);
    });
  }
  const cross: Vec3[] = [];
  for (let i = 0; i <= 8; i++) {
    const s = i / 4 - 1;
    cross.push(v3add(v3add(guard, BLADE_W, 0.17 * s), BLADE_D, 0.035 * s * s));
  }
  return [
    gridMesh(blade, W.BLADE, 0.95),
    gridMesh(fullers[0], W.FULLER, 0.8),
    gridMesh(fullers[1], W.FULLER, 0.8),
    tube(cross, (t) => 0.011 + 0.01 * Math.abs(2 * t - 1), W.GOLD, 0.9, 6),
    tube([v3add(GRIP, BLADE_D, 0.06), GRIP, v3add(GRIP, BLADE_D, -0.06), v3add(GRIP, BLADE_D, -0.11)], () => 0.0135, W.GRIP, 0.7, 6),
    ellipsoid(v3add(GRIP, BLADE_D, -0.135), [0.027, 0.027, 0.027], 8, 6, W.GOLD, 0.92),
  ];
}

/**
 * One wing from the scapula: a swept spar tube plus two overlapping feather tiers fanning from
 * back-and-down at the root to up-and-out at the tip. The figure faces +z, so `side` -1 (-x) is its
 * right wing (raised higher, following the sword arm) and +1 its left (spread wider).
 */
function wing(side: -1 | 1): Mesh[] {
  const raise = side < 0 ? 1 : 0, spread = side < 0 ? 0 : 0.12;
  const spar = spline([
    [side * 0.1, 1.5, -0.11], [side * 0.34, 1.68 + 0.04 * raise, -0.32], [side * 0.66, 2.0 + 0.12 * raise, -0.55],
    [side * (0.92 + spread), 2.45 + 0.2 * raise, -0.78], [side * (0.95 + spread), 2.8 + 0.2 * raise, -0.95],
  ], 12);
  const out: Mesh[] = [tube(spar, (t) => 0.04 * (1 - 0.75 * t), W.SPAR, 0.86, 6)];
  const at = (s: number): [Vec3, Vec3] => {
    const f = s * 12, k = Math.min(11, Math.floor(f)), t = f - k;
    return [v3add(spar[k], v3sub(spar[k + 1], spar[k]), t), v3unit(v3sub(spar[k + 1], spar[k]))];
  };
  const tiers = [{ n: side < 0 ? 16 : 17, len: [0.36, 0.42], hw: 0.05, lift: 0 }, { n: side < 0 ? 14 : 15, len: [0.2, 0.18], hw: 0.042, lift: 0.025 }];
  tiers.forEach((tier, ti) => {
    for (let i = 0; i < tier.n; i++) {
      const s = 0.06 + (0.92 * i) / (tier.n - 1), [root, T] = at(s);
      const dir = v3unit([side * (0.4 + 0.5 * s + 0.08 * ti), -0.6 + 1.6 * s + 0.12 * ti, -(0.72 - 0.3 * s)]);
      let Nw = v3unit(v3cross(T, dir));
      if (Nw[2] < 0) Nw = [-Nw[0], -Nw[1], -Nw[2]];
      const Wf = v3unit(v3cross(dir, Nw)), L = tier.len[0] + tier.len[1] * s, hw = tier.hw * (1 + 0.4 * s);
      const tone = 0.76 + 0.16 * hash01(i, ti + (side > 0 ? 2 : 0), 613), rows: Vec3[][] = [];
      for (let j = 0; j <= 4; j++) {
        const u = j / 4, c = v3add(v3add(v3add(root, Nw, tier.lift), dir, L * u), Nw, -0.07 * L * u * u), w = hw * sin(PI * (0.12 + 0.88 * u));
        rows.push([v3add(c, Wf, -w), v3add(c, Nw, 0.006), v3add(c, Wf, w)]);
      }
      out.push(gridMesh(rows, W.FEATHER, tone));
    }
  });
  return out;
}

let cached: readonly Mesh[] | null = null;

/** Every statue mesh (plinth, body, internal core, drapery, head, limbs, sword, wings); cached. */
export function buildWingedVictoryMeshes(): readonly Mesh[] {
  if (cached) return cached;
  cached = [plinth(), chiton(), torso(), ...chestCore(), himation(), ...headAndHelm(), ...limbs(), ...sword(), ...wing(-1), ...wing(1)];
  return cached;
}

/** The statue as one rig-core `ImportedMesh` in world metres (no re-centring / re-scaling). */
export function buildWingedVictoryImportedMesh(opts: { shading?: 'smooth' | 'flat' } = {}): ImportedMesh {
  const m = merge(buildWingedVictoryMeshes());
  return normalizeImportedMesh(
    { positions: Float32Array.from(m.pos), normals: Float32Array.from(m.nrm), indices: m.idx, partIds: m.part, tones: m.tone, format: 'procedural', name: 'winged_victory_statue' },
    { align: 'none', targetSpanM: 0, shading: opts.shading ?? 'smooth' },
  );
}

/** Deterministic Wavefront `.obj` of the smooth statue mesh. */
export function wingedVictoryObjText(): string {
  return exportImportedMeshToObj(buildWingedVictoryImportedMesh());
}

/**
 * Two-sided ortho G-buffer of the statue. `yawRad` 0 = face-on, turntables about +y; `pitchRad` > 0
 * looks down; `targetOffset` (metres) shifts the orbit centre off the default chest-height target; `cameraWidth` overrides the frame width in metres (default: ~3.8 m of height, at least 3.25 m wide for the wingspan).
 */
export function rasterizeWingedVictoryGbuffer(
  w: number, h: number, opts: { yawRad?: number; pitchRad?: number; cameraWidth?: number; targetOffset?: V3 } = {},
): KitGbuffer {
  const [ox, oy, oz] = opts.targetOffset ?? [0, 0, 0];
  const cam = orbitCamera([ox, 1.78 + oy, -0.25 + oz], opts.yawRad ?? 0, opts.pitchRad ?? 0.06, opts.cameraWidth ?? Math.max(3.25, (3.8 * w) / h), 8);
  return rasterizeKit(buildWingedVictoryMeshes(), WINGED_VICTORY_PALETTE, cam, w, h);
}
