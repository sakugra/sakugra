/**
 * Wave 2A Bicycle Freehub cutaway assembly: a face-on (+z viewer) look straight into the giant 36-tooth
 * internal ratchet ring, its 3 spring-loaded steel pawls, the driver body with pawl pockets, 12 chrome
 * cartridge balls, the hollow thru-axle + serrated lock ring and a stepped 5-cog cassette behind along -z.
 * Frame: `FREEHUB_GEOM` (1 unit = 10 cm), hub centred on [0, 0, 0], rotation in the XY plane (a = 0 is +x,
 * a = PI/2 is +y). Browser-clean; detMath only (no Math.sin/cos). Meshes use flat (unshared) vertices so
 * tooth faces stay crisp; the kit rasterizer is two-sided.
 */
import { PI, TAU, cos, sin, type Vec3 } from '@sakugra/contracts';
import { computeNormals, ellipsoid, type Mesh } from '../p1/mesh.ts';
import { orbitCamera, rasterizeKit, type KitGbuffer } from '../p5/raster.ts';
import { FREEHUB_GEOM, FREEHUB_PALETTE, FREEHUB_PART, type FreehubKinematicsState } from './mechanismBeatTypes.ts';

const G = FREEHUB_GEOM, PART = FREEHUB_PART;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const pt = (r: number, a: number, z: number): Vec3 => [r * cos(a), r * sin(a), z];

/** Ratchet tooth profile: tips at `ratchetInnerR`, roots at `RT_ROOT`; vertical catch wall at fraction `WALL_F`. */
const RT_ROOT = 0.59, WALL_F = 0.18;
const PITCH = TAU / G.ratchetTeeth;
/** Pawl geometry: pivot radius, blade length, rest angle off radial, and visual gain on the kinematic lift. */
const PAWL_PIVOT_R = 0.38, PAWL_BETA0 = 0.45, LIFT_GAIN = 2;
/** Pivot phase (rad) so a rested tip sits in the valley just before the catch wall (tip angle ~= wall - 0.008). */
const PAWL_PHASE = 0.0438;
const POCKET_ANGLES = [0, TAU / 3, (2 * TAU) / 3] as const;
const COG_TIP_R = [0.92, 0.82, 0.72, 0.62, 0.52] as const;
const COG_TEETH = [30, 26, 22, 18, 15] as const;
const COG_PITCH_Z = 0.085, COG_THICK = 0.05, CASSETTE_BODY_R = 0.3, SHELL_R = 0.78, SHELL_Z0 = -0.3, SHELL_Z1 = 0.2;

/** Flat-shaded triangle soup with per-face part / tone / emit. */
class Builder {
  private pos: number[] = [];
  private idx: number[] = [];
  private part: number[] = [];
  private tone: number[] = [];
  private emit: number[] = [];
  cPart: number;
  cTone: number;
  cEmit: number;
  constructor(cPart: number, cTone: number, cEmit = 0) {
    this.cPart = cPart;
    this.cTone = cTone;
    this.cEmit = cEmit;
  }
  tri(a: Vec3, b: Vec3, c: Vec3): void {
    const n = this.pos.length / 3;
    this.pos.push(...a, ...b, ...c);
    this.idx.push(n, n + 1, n + 2);
    this.part.push(this.cPart);
    this.tone.push(this.cTone);
    this.emit.push(this.cEmit);
  }
  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  mesh(): Mesh {
    const m: Mesh = {
      pos: Float64Array.from(this.pos), nrm: new Float64Array(this.pos.length), idx: Uint32Array.from(this.idx),
      part: Uint8Array.from(this.part), tone: Float32Array.from(this.tone), emit: Float32Array.from(this.emit),
    };
    computeNormals(m);
    return m;
  }
}

/**
 * Rotate `m` about +z by `angleRad`, then translate by (tx, ty, tz). Tone and emit buffers are always cloned so
 * spotlight scaling on the result can never compound on a shared source mesh.
 */
export function rotateAboutZ(m: Mesh, angleRad: number, tx = 0, ty = 0, tz = 0): Mesh {
  const a = angleRad - TAU * Math.floor(angleRad / TAU), c = cos(a), s = sin(a);
  const pos = new Float64Array(m.pos.length), nrm = new Float64Array(m.nrm.length);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = m.pos[i] * c - m.pos[i + 1] * s + tx;
    pos[i + 1] = m.pos[i] * s + m.pos[i + 1] * c + ty;
    pos[i + 2] = m.pos[i + 2] + tz;
    nrm[i] = m.nrm[i] * c - m.nrm[i + 1] * s;
    nrm[i + 1] = m.nrm[i] * s + m.nrm[i + 1] * c;
    nrm[i + 2] = m.nrm[i + 2];
  }
  return { pos, nrm, idx: m.idx, part: m.part, tone: new Float32Array(m.tone), emit: new Float32Array(m.emit) };
}

interface Pt { r: number; a: number }

/** Closed radial profile of `n` repeating features; `offs` are [radius, pitch fraction] points per feature. */
function profile(n: number, offs: readonly (readonly [number, number])[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) for (const [r, f] of offs) out.push({ r, a: ((i + f) * TAU) / n });
  return out;
}

/** Extrude a closed radial profile over z0..z1 and close it to the constant radius `rBack` (bore or outer wall). */
function plate(b: Builder, prof: readonly Pt[], rBack: number, z0: number, z1: number): void {
  const m = prof.length;
  for (let k = 0; k < m; k++) {
    const p = prof[k], q = prof[(k + 1) % m], qa = k + 1 === m ? prof[0].a + TAU : q.a;
    b.quad(pt(p.r, p.a, z1), pt(q.r, qa, z1), pt(rBack, qa, z1), pt(rBack, p.a, z1));
    b.quad(pt(p.r, p.a, z0), pt(rBack, p.a, z0), pt(rBack, qa, z0), pt(q.r, qa, z0));
    b.quad(pt(p.r, p.a, z0), pt(p.r, p.a, z1), pt(q.r, qa, z1), pt(q.r, qa, z0));
    b.quad(pt(rBack, p.a, z0), pt(rBack, qa, z0), pt(rBack, qa, z1), pt(rBack, p.a, z1));
  }
}

/** Hollow (or solid when `rIn` = 0) cylinder along z with its +z end face. */
function tube(b: Builder, rOut: number, rIn: number, z0: number, z1: number, n: number, frontCap = true): void {
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * TAU, a1 = ((k + 1) / n) * TAU;
    b.quad(pt(rOut, a0, z0), pt(rOut, a1, z0), pt(rOut, a1, z1), pt(rOut, a0, z1));
    if (rIn > 0) {
      b.quad(pt(rIn, a0, z0), pt(rIn, a0, z1), pt(rIn, a1, z1), pt(rIn, a1, z0));
      if (frontCap) b.quad(pt(rOut, a0, z1), pt(rOut, a1, z1), pt(rIn, a1, z1), pt(rIn, a0, z1));
    } else if (frontCap) b.tri([0, 0, z1], pt(rOut, a0, z1), pt(rOut, a1, z1));
  }
}

/** 36-tooth asymmetric sawtooth ring: gentle ramp down to the root, then a sharp vertical catch wall. */
function ratchetRing(): Mesh {
  const b = new Builder(PART.RATCHET_RING, 0.62);
  const z0 = G.ratchetZ - 0.06, z1 = G.ratchetZ + 0.06;
  plate(b, profile(G.ratchetTeeth, [[RT_ROOT, 0], [RT_ROOT, WALL_F], [G.ratchetInnerR, WALL_F]]), G.ratchetOuterR, z0, z1);
  return b.mesh();
}

const DRIVER_TOP = 0.04, POCKET_FLOOR = DRIVER_TOP - 0.035, DRIVER_SEGS = 72, POCKET_HALF_SEGS = 3;

/** Cylindrical driver body: front face at z = 0.04 with 3 recessed pawl pockets at 0 / 120 / 240 degrees. */
function driverBody(): Mesh {
  const b = new Builder(PART.DRIVER_BODY, 0.55);
  const R = G.driverOuterR, rIn = 0.2, pIn = 0.3, pOut = 0.43, n = DRIVER_SEGS;
  const inPocket = (j: number): boolean => {
    const d = ((j % (n / 3)) + n / 3) % (n / 3);
    return d < POCKET_HALF_SEGS || d >= n / 3 - POCKET_HALF_SEGS;
  };
  for (let j = 0; j < n; j++) {
    const a0 = (j / n) * TAU, a1 = ((j + 1) / n) * TAU, T = DRIVER_TOP, F = POCKET_FLOOR;
    if (!inPocket(j)) {
      b.quad(pt(rIn, a0, T), pt(R, a0, T), pt(R, a1, T), pt(rIn, a1, T));
    } else {
      b.cTone = 0.32;
      b.quad(pt(pIn, a0, F), pt(pOut, a0, F), pt(pOut, a1, F), pt(pIn, a1, F));
      b.cTone = 0.55;
      b.quad(pt(rIn, a0, T), pt(pIn, a0, T), pt(pIn, a1, T), pt(rIn, a1, T));
      b.quad(pt(pOut, a0, T), pt(R, a0, T), pt(R, a1, T), pt(pOut, a1, T));
      b.quad(pt(pIn, a0, F), pt(pIn, a1, F), pt(pIn, a1, T), pt(pIn, a0, T));
      b.quad(pt(pOut, a0, F), pt(pOut, a0, T), pt(pOut, a1, T), pt(pOut, a1, F));
      if (!inPocket(j - 1)) b.quad(pt(pIn, a0, F), pt(pOut, a0, F), pt(pOut, a0, T), pt(pIn, a0, T));
      if (!inPocket(j + 1)) b.quad(pt(pIn, a1, F), pt(pIn, a1, T), pt(pOut, a1, T), pt(pOut, a1, F));
    }
    b.cTone = 0.55;
    b.quad(pt(R, a0, G.cassetteDepthZ), pt(R, a1, G.cassetteDepthZ), pt(R, a1, T), pt(R, a0, T));
  }
  return b.mesh();
}

/** Pawl blade outline in local (along-blade, across-blade) coordinates, convex so a fan triangulates it. */
const PAWL_OUTLINE: readonly (readonly [number, number])[] = [[0, -0.03], [0.19, -0.016], [0.2, 0.012], [0.12, 0.026], [0, 0.034]];
const PAWL_Z0 = 0.012, PAWL_Z1 = 0.1;

/** One steel pawl + its leaf clip, hinged at its pivot and lifted inward by `lift` radians. */
function pawlAndSpring(pocketAngle: number, driverRad: number, lift: number, emit: number): [Mesh, Mesh] {
  const pa = pocketAngle + driverRad + PAWL_PHASE;
  const er: [number, number] = [cos(pa), sin(pa)], et: [number, number] = [-sin(pa), cos(pa)];
  const beta = PAWL_BETA0 + LIFT_GAIN * lift, cb = cos(beta), sb = sin(beta);
  const px = PAWL_PIVOT_R * er[0], py = PAWL_PIVOT_R * er[1];
  const dx = cb * er[0] + sb * et[0], dy = cb * er[1] + sb * et[1];
  const nx = -sb * er[0] + cb * et[0], ny = -sb * er[1] + cb * et[1];
  const at = (u: number, v: number, z: number): Vec3 => [px + dx * u + nx * v, py + dy * u + ny * v, z];
  const steel = new Builder(PART.PAWL_STEEL, 0.9, emit);
  const o = PAWL_OUTLINE, c: [number, number] = [0.06, 0];
  for (let i = 0; i < o.length; i++) {
    const p = o[i], q = o[(i + 1) % o.length];
    steel.tri(at(c[0], c[1], PAWL_Z1), at(p[0], p[1], PAWL_Z1), at(q[0], q[1], PAWL_Z1));
    steel.tri(at(c[0], c[1], PAWL_Z0), at(q[0], q[1], PAWL_Z0), at(p[0], p[1], PAWL_Z0));
    steel.quad(at(p[0], p[1], PAWL_Z0), at(q[0], q[1], PAWL_Z0), at(q[0], q[1], PAWL_Z1), at(p[0], p[1], PAWL_Z1));
  }
  // Curved spring-steel leaf: anchored on the pocket's inner wall, bowed, resting under the blade (inner side).
  const leaf = new Builder(PART.PAWL_SPRING, 0.88, emit * 0.5);
  const a: Vec3 = pt(0.325, pa + 0.2, 0), e = at(0.11, 0.026, 0), k: Vec3 = [(a[0] + e[0]) / 2 + er[0] * 0.03, (a[1] + e[1]) / 2 + er[1] * 0.03, 0];
  const steps = 8, hw = 0.007, zl0 = 0.012, zl1 = 0.04;
  let prev: [Vec3, Vec3] | null = null;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, u = 1 - t;
    const x = u * u * a[0] + 2 * u * t * k[0] + t * t * e[0], y = u * u * a[1] + 2 * u * t * k[1] + t * t * e[1];
    const tx = 2 * u * (k[0] - a[0]) + 2 * t * (e[0] - k[0]), ty = 2 * u * (k[1] - a[1]) + 2 * t * (e[1] - k[1]);
    const l = Math.sqrt(tx * tx + ty * ty) || 1, sx = (-ty / l) * hw, sy = (tx / l) * hw;
    const cur: [Vec3, Vec3] = [[x + sx, y + sy, 0], [x - sx, y - sy, 0]];
    if (prev) {
      leaf.quad([prev[0][0], prev[0][1], zl1], [cur[0][0], cur[0][1], zl1], [cur[1][0], cur[1][1], zl1], [prev[1][0], prev[1][1], zl1]);
      leaf.quad([prev[0][0], prev[0][1], zl0], [cur[0][0], cur[0][1], zl0], [cur[0][0], cur[0][1], zl1], [prev[0][0], prev[0][1], zl1]);
      leaf.quad([prev[1][0], prev[1][1], zl0], [prev[1][0], prev[1][1], zl1], [cur[1][0], cur[1][1], zl1], [cur[1][0], cur[1][1], zl0]);
    }
    prev = cur;
  }
  return [steel.mesh(), leaf.mesh()];
}

/** World position of pawl `pawl`'s contact tip (blade end, front face) at `driverRad` with kinematic `lift` radians. */
export function freehubPawlTip(pawl: number, driverRad: number, lift: number): Vec3 {
  const pa = POCKET_ANGLES[pawl] + driverRad + PAWL_PHASE;
  const er: [number, number] = [cos(pa), sin(pa)], et: [number, number] = [-sin(pa), cos(pa)];
  const beta = PAWL_BETA0 + LIFT_GAIN * lift, cb = cos(beta), sb = sin(beta);
  const [u, v] = PAWL_OUTLINE[2];
  return [
    PAWL_PIVOT_R * er[0] + (cb * er[0] + sb * et[0]) * u + (-sb * er[0] + cb * et[0]) * v,
    PAWL_PIVOT_R * er[1] + (cb * er[1] + sb * et[1]) * u + (-sb * er[1] + cb * et[1]) * v,
    PAWL_Z1,
  ];
}

/** Chrome cartridge bearing balls on a cage ring around the axle (cage turns at half driver speed). */
function bearingBalls(cageRad: number): Mesh[] {
  const out: Mesh[] = [];
  for (let k = 0; k < 12; k++) {
    const a = cageRad + (k / 12) * TAU;
    out.push(ellipsoid([0.25 * cos(a), 0.25 * sin(a), DRIVER_TOP + 0.012], [0.03, 0.03, 0.03], PART.BEARING_BALL, 0.98, 8));
  }
  return out;
}

/** Hollow brushed thru-axle running the full hub length. */
function thruAxle(): Mesh {
  const b = new Builder(PART.THRU_AXLE, 0.66);
  tube(b, G.axleR, 0.095, -0.9, 0.13, 32);
  return b.mesh();
}

/** Serrated oxide lock ring (20 saw serrations) on the driver front around the axle. */
function lockRing(): Mesh {
  const b = new Builder(PART.LOCK_RING, 0.5);
  plate(b, profile(20, [[0.183, 0], [0.183, 0.1], [0.205, 0.1], [0.183, 1]]), G.axleR + 0.005, DRIVER_TOP, DRIVER_TOP + 0.05);
  return b.mesh();
}

/** Stepped titanium cassette: hollow freehub body plus 5 trapezoid-toothed cogs shrinking toward the back. */
function cassette(): Mesh[] {
  const body = new Builder(PART.CASSETTE_SPROCKET, 0.5);
  tube(body, CASSETTE_BODY_R, G.axleR + 0.005, -0.9, G.cassetteDepthZ, 32, false);
  const out = [body.mesh()];
  for (let i = 0; i < 5; i++) {
    const b = new Builder(PART.CASSETTE_SPROCKET, 0.74 - i * 0.05), zc = G.cassetteDepthZ - 0.04 - i * COG_PITCH_Z, tip = COG_TIP_R[i], root = tip - 0.07;
    plate(b, profile(COG_TEETH[i], [[root, -0.5], [tip, -0.18], [tip, 0.18], [root, 0.5]]), CASSETTE_BODY_R, zc - COG_THICK / 2, zc + COG_THICK / 2);
    out.push(b.mesh());
  }
  return out;
}

type Zone = Exclude<FreehubKinematicsState['activeZone'], 'all'>;

function scaleTones(meshes: readonly Mesh[], k: number): void {
  for (const m of meshes) for (let i = 0; i < m.tone.length; i++) m.tone[i] = Math.min(1, m.tone[i] * k);
}

/**
 * Every internal freehub mechanism at `state`. The active zone is lifted (x1.15, clamped to 1) and the rest dimmed
 * (x0.72) when `state.activeZone !== 'all'`. Pawl / spring emission rises with spark and torque load.
 */
export function buildFreehubInternalMeshes(state: FreehubKinematicsState): Mesh[] {
  const spark = clamp01(state.sparkIntensity01), load = clamp01(state.torqueLoad01), pawlEmit = clamp01(0.12 + 0.55 * spark + 0.3 * load);
  const ring = rotateAboutZ(ratchetRing(), state.hubShellRad);
  if (load > 0) for (let i = 0; i < ring.emit.length; i++) ring.emit[i] = 0.1 * load;
  const driver = rotateAboutZ(driverBody(), state.driverBodyRad);
  const pawls: Mesh[] = [];
  POCKET_ANGLES.forEach((pa, k) => pawls.push(...pawlAndSpring(pa, state.driverBodyRad, state.pawlLiftAnglesRad[k], pawlEmit)));
  const lockGroup = [thruAxle(), rotateAboutZ(lockRing(), state.driverBodyRad), ...bearingBalls(state.driverBodyRad * 0.5)];
  const sprockets = cassette().map((m) => rotateAboutZ(m, state.driverBodyRad));
  const groups: [Zone, Mesh[]][] = [['ratchet', [ring, driver]], ['pawls', pawls], ['lock', lockGroup], ['cassette', sprockets]];
  if (state.activeZone !== 'all') for (const [zone, meshes] of groups) scaleTones(meshes, zone === state.activeZone ? 1.15 : 0.72);
  return groups.flatMap(([, meshes]) => meshes);
}

const PETALS = 6;
const PETAL_SEGS = 4;

/**
 * Anodized cobalt outer hub shell: fluted barrel, scalloped spoke flanges and a 6-petal front cutaway face that
 * folds open about its rim as `housingPeel01` goes 0 -> 1 (fully closed at 0).
 */
export function buildFreehubShellMeshes(state: FreehubKinematicsState): Mesh[] {
  const peel = clamp01(state.housingPeel01), theta = peel * 1.75;
  const barrel = new Builder(PART.HUB_SHELL, 0.7);
  plate(barrel, profile(36, [[0.765, 0], [SHELL_R, 0.25], [SHELL_R, 0.75], [0.765, 1]]), 0.72, SHELL_Z0, SHELL_Z1);
  const flange = new Builder(PART.SPOKE_FLANGE, 0.78);
  const lobes = profile(18, [[0.96, 0], [1.06, 0.2], [1.06, 0.8], [0.96, 1]]);
  plate(flange, lobes, SHELL_R - 0.02, SHELL_Z0 - 0.04, SHELL_Z0 + 0.01);
  plate(flange, lobes, SHELL_R - 0.02, SHELL_Z1 - 0.06, SHELL_Z1 - 0.01);
  const out = [rotateAboutZ(barrel.mesh(), state.hubShellRad), rotateAboutZ(flange.mesh(), state.hubShellRad)];
  const ct = cos(theta), st = sin(theta), zc = SHELL_Z1 + 0.005, half = PI / PETALS;
  for (let k = 0; k < PETALS; k++) {
    const petal = new Builder(PART.HUB_SHELL, k % 2 ? 0.8 : 0.9);
    // Local petal about +x; hinge line is the rim tangent at x = SHELL_R. d = distance inside the rim.
    const at = (x: number, y: number): Vec3 => {
      const d = SHELL_R - x;
      return [SHELL_R - d * ct, y, zc + d * st];
    };
    for (let j = 0; j < PETAL_SEGS; j++) {
      const a0 = -half + (j / PETAL_SEGS) * 2 * half, a1 = -half + ((j + 1) / PETAL_SEGS) * 2 * half;
      petal.tri(at(0, 0), at(SHELL_R * cos(a0), SHELL_R * sin(a0)), at(SHELL_R * cos(a1), SHELL_R * sin(a1)));
    }
    out.push(rotateAboutZ(petal.mesh(), state.hubShellRad + (k / PETALS) * TAU));
  }
  return out;
}

/**
 * Two-sided ortho G-buffer of the freehub (`FREEHUB_PALETTE`). `yawRad` 0 = viewer on +z looking into the ratchet
 * ring, `pitchRad` > 0 looks down; the orbit centre is `targetOffset` (default the hub origin), 2.3 units wide.
 */
export function rasterizeFreehubGbuffer(
  width: number, height: number, state: FreehubKinematicsState,
  opts: { layer?: 'internals' | 'shell' | 'both'; yawRad?: number; pitchRad?: number; cameraWidth?: number; targetOffset?: readonly [number, number, number] } = {},
): KitGbuffer {
  const layer = opts.layer ?? 'both', [ox, oy, oz] = opts.targetOffset ?? [0, 0, 0];
  const meshes = [
    ...(layer === 'shell' ? [] : buildFreehubInternalMeshes(state)),
    ...(layer === 'internals' ? [] : buildFreehubShellMeshes(state)),
  ];
  const cam = orbitCamera([ox, oy, oz], opts.yawRad ?? 0, opts.pitchRad ?? 0, opts.cameraWidth ?? 2.3, 8);
  return rasterizeKit(meshes, FREEHUB_PALETTE, cam, width, height);
}
