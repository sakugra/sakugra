/**
 * Wave 1A deterministic 3D mechanical primitives for the Cordless Drill Teardown: involute-approximation
 * spur / internal ring gears, helical compression spring, DC motor core, chuck + jaws + fluted bit, power
 * system (18650 cells, variable-resistor trigger, PCB) and the cutaway clamshell housing.
 * Frame: DRILL_GEOM (1 unit = 10 cm), spindle along +x (toward the chuck), +y up, +z viewer cutaway side.
 * Angles around the spindle: a = 0 is +y, a = PI/2 is +z. Browser-clean; detMath only (no Math.sin/cos).
 * Meshes use flat (unshared) vertices so teeth and flats stay crisp; the kit rasterizer is two-sided.
 */
import { PI, TAU, cos, sin, type Vec3 } from '@sakugra/contracts';
import { box, computeNormals, merge, type Mesh } from '../p1/mesh.ts';
import { gridMesh } from '../p5/raster.ts';
import { DRILL_GEOM, DRILL_PART } from './mechanicalTypes.ts';

const G = DRILL_GEOM;
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Point on the spindle-frame ring at axial `x`, radius `r`, angle `a` (0 = +y, PI/2 = +z). */
const pt = (x: number, r: number, a: number): Vec3 => [x, r * cos(a), r * sin(a)];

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

interface Pt { r: number; a: number }
interface Profile { pts: Pt[]; closed: boolean }

/** True when angle `c` lies inside the +z window of half-angle `hw`. */
function inWindow(c: number, hw: number): boolean {
  let d = c - PI / 2;
  d -= TAU * Math.floor((d + PI) / TAU);
  return Math.abs(d) < hw;
}

/**
 * Closed (or, with a window, open) radial profile of `n` repeating features. `offs(i)` returns
 * [radius, angleFraction] points relative to feature centre `phase + i * TAU / n` (fraction of one pitch).
 * Features whose centre falls inside the +z window of half-angle `hw` are dropped.
 */
function ringProfile(n: number, phase: number, offs: (i: number) => readonly (readonly [number, number])[], hw = 0): Profile {
  const p = TAU / n;
  // drop a feature when any part of it would poke into the window (pad grows with the window so f = 1 is exact)
  const half = Math.max(...offs(0).map(([, f]) => Math.abs(f))) * p, pad = half * Math.min(1, hw / (PI / 2));
  const removed = Array.from({ length: n }, (_, i) => hw > 0 && inWindow(phase + i * p, hw + pad));
  const any = removed.some(Boolean);
  if (removed.every(Boolean)) return { pts: [], closed: false };
  let s = 0;
  if (any) while (!(removed[(s + n - 1) % n] && !removed[s % n])) s++;
  const pts: Pt[] = [];
  for (let j = 0; j < n; j++) {
    const i = (s + j) % n;
    if (removed[i]) break;
    for (const [r, f] of offs(i)) pts.push({ r, a: phase + (s + j) * p + f * p });
  }
  return { pts, closed: !any };
}

/** Trapezoid / involute-approximation tooth offsets (flank point bulges slightly outward like an involute). */
function toothOffs(rRoot: number, rTip: number, rootHalf: number, tipHalf: number): readonly (readonly [number, number])[] {
  const rm = lerp(rRoot, rTip, 0.45), am = rootHalf - (rootHalf - tipHalf) * 0.35;
  return [[rRoot, -rootHalf], [rm, -am], [rTip, -tipHalf], [rTip, tipHalf], [rm, am], [rRoot, rootHalf]];
}

/** Extrude `prof` over x0..x1 and close it to the constant radius `rBack` (bore or outer wall). */
function band(b: Builder, prof: Profile, rBack: number, x0: number, x1: number): void {
  const m = prof.pts.length;
  if (m < 2) return;
  const segs = prof.closed ? m : m - 1;
  for (let k = 0; k < segs; k++) {
    const p = prof.pts[k], q = prof.pts[(k + 1) % m];
    const qa = k + 1 === m ? prof.pts[0].a + TAU : q.a;
    b.quad(pt(x1, p.r, p.a), pt(x1, q.r, qa), pt(x1, rBack, qa), pt(x1, rBack, p.a));
    b.quad(pt(x0, p.r, p.a), pt(x0, rBack, p.a), pt(x0, rBack, qa), pt(x0, q.r, qa));
    b.quad(pt(x0, p.r, p.a), pt(x1, p.r, p.a), pt(x1, q.r, qa), pt(x0, q.r, qa));
    b.quad(pt(x0, rBack, p.a), pt(x0, rBack, qa), pt(x1, rBack, qa), pt(x1, rBack, p.a));
  }
  if (!prof.closed) {
    for (const e of [prof.pts[0], prof.pts[m - 1]]) b.quad(pt(x0, e.r, e.a), pt(x1, e.r, e.a), pt(x1, rBack, e.a), pt(x0, rBack, e.a));
  }
}

/** Solid or hollow cylinder along x (end discs / annuli, outer wall; inner wall when `rIn > 0`). */
function cylX(b: Builder, x0: number, x1: number, rOut: number, n: number, rIn = 0, phase = 0): void {
  for (let k = 0; k < n; k++) {
    const a0 = phase + (k / n) * TAU, a1 = phase + ((k + 1) / n) * TAU;
    b.quad(pt(x0, rOut, a0), pt(x1, rOut, a0), pt(x1, rOut, a1), pt(x0, rOut, a1));
    if (rIn > 0) {
      b.quad(pt(x0, rIn, a0), pt(x0, rIn, a1), pt(x1, rIn, a1), pt(x1, rIn, a0));
      b.quad(pt(x1, rOut, a0), pt(x1, rIn, a0), pt(x1, rIn, a1), pt(x1, rOut, a1));
      b.quad(pt(x0, rOut, a0), pt(x0, rOut, a1), pt(x0, rIn, a1), pt(x0, rIn, a0));
    } else {
      b.tri([x1, 0, 0], pt(x1, rOut, a0), pt(x1, rOut, a1));
      b.tri([x0, 0, 0], pt(x0, rOut, a1), pt(x0, rOut, a0));
    }
  }
}

/** Curved block between radii over an angular range (magnets, coils, commutator bars). */
function sector(b: Builder, x0: number, x1: number, rIn: number, rOut: number, a0: number, a1: number, n: number): void {
  for (let k = 0; k < n; k++) {
    const s = lerp(a0, a1, k / n), e = lerp(a0, a1, (k + 1) / n);
    b.quad(pt(x0, rOut, s), pt(x1, rOut, s), pt(x1, rOut, e), pt(x0, rOut, e));
    b.quad(pt(x0, rIn, s), pt(x0, rIn, e), pt(x1, rIn, e), pt(x1, rIn, s));
    b.quad(pt(x1, rIn, s), pt(x1, rIn, e), pt(x1, rOut, e), pt(x1, rOut, s));
    b.quad(pt(x0, rIn, s), pt(x0, rOut, s), pt(x0, rOut, e), pt(x0, rIn, e));
  }
  b.quad(pt(x0, rIn, a0), pt(x1, rIn, a0), pt(x1, rOut, a0), pt(x0, rOut, a0));
  b.quad(pt(x0, rIn, a1), pt(x0, rOut, a1), pt(x1, rOut, a1), pt(x1, rIn, a1));
}

/** Positive-pitch tooth cap used by `buildSpurGearMesh` / ring gear: rootHalf / tipHalf are pitch fractions. */
const GEAR_ROOT_HALF = 0.28, GEAR_TIP_HALF = 0.11;

/** Extruded involute-approximation spur gear coaxial on x, centred at `[axisX, 0, 0]`. */
export function buildSpurGearMesh(o: { teeth: number; moduleM: number; widthM: number; boreRadiusM: number; part: number; tone: number; phaseRad?: number; axisX?: number }): Mesh {
  const n = Math.max(6, Math.floor(o.teeth)), m = o.moduleM, ax = o.axisX ?? 0, hw = o.widthM / 2;
  const rp = (m * n) / 2, rRoot = rp - 1.25 * m, rTip = rp + m;
  const bore = Math.min(o.boreRadiusM, rRoot * 0.7);
  const b = new Builder(o.part, o.tone);
  const prof = ringProfile(n, o.phaseRad ?? 0, () => toothOffs(rRoot, rTip, GEAR_ROOT_HALF, GEAR_TIP_HALF));
  band(b, prof, bore, ax - hw, ax + hw);
  // hub boss proud of both faces
  b.cTone = o.tone * 0.85;
  cylX(b, ax - hw * 1.25, ax + hw * 1.25, Math.min(bore * 1.8, rRoot * 0.75), 24, bore, o.phaseRad ?? 0);
  return b.mesh();
}

/** Stationary internal-tooth ring gear; `cutawayFront` (default true) omits the +z 150-degree window. */
export function buildInternalRingGearMesh(o: { teeth: number; moduleM: number; outerRadiusM: number; widthM: number; part: number; tone: number; axisX?: number; cutawayFront?: boolean }): Mesh {
  const n = Math.max(12, Math.floor(o.teeth)), m = o.moduleM, ax = o.axisX ?? 0, hw = o.widthM / 2;
  const rp = (m * n) / 2, rRoot = rp + 1.25 * m, rTip = rp - m;
  const outer = Math.max(o.outerRadiusM, rRoot + m);
  const b = new Builder(o.part, o.tone);
  const prof = ringProfile(n, 0, () => toothOffs(rRoot, rTip, GEAR_ROOT_HALF, GEAR_TIP_HALF), (o.cutawayFront ?? true) ? (150 / 2) * (PI / 180) : 0);
  band(b, prof, outer, ax - hw, ax + hw);
  return b.mesh();
}

/** Helical compression spring along +x; axial length = freeLength * (1 - 0.45 * compression01). */
export function buildHelicalSpringMesh(o: { coilRadiusM: number; wireRadiusM: number; turns: number; freeLengthM: number; compression01: number; part: number; tone: number; startX?: number }): Mesh {
  const len = o.freeLengthM * (1 - 0.45 * clamp01(o.compression01)), x0 = o.startX ?? 0;
  const n = Math.max(8, Math.round(o.turns * 16));
  const path: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = t * o.turns * TAU;
    path.push([x0 + len * t, o.coilRadiusM * cos(a), o.coilRadiusM * sin(a)]);
  }
  const rows: Vec3[][] = [];
  const seg = 8;
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = t * o.turns * TAU, row: Vec3[] = [];
    // frame: radial (0, cos a, sin a) and axial-ish tangent; ring in the plane spanned by radial + x
    const ry = cos(a), rz = sin(a);
    for (let k = 0; k <= seg; k++) {
      const u = (k / seg) * TAU, cu = cos(u) * o.wireRadiusM, su = sin(u) * o.wireRadiusM;
      row.push([path[i][0] + su, path[i][1] + ry * cu, path[i][2] + rz * cu]);
    }
    rows.push(row);
  }
  return gridMesh(rows, o.part, o.tone);
}

/** Slotted armature, 6 copper windings, N/S stator magnets, commutator, carbon brushes and drive shaft. */
export function buildMotorCoreMeshes(o: { rotorRad: number; coilPulse01: number }): Mesh[] {
  const rot = o.rotorRad, pulse = clamp01(o.coilPulse01);
  const rotor = new Builder(DRILL_PART.ROTOR_STEEL, 0.72);
  const ax0 = -0.9, ax1 = -0.52;
  band(rotor, ringProfile(12, rot, () => toothOffs(0.1, 0.15, 0.3, 0.38)), 0.03, ax0, ax1);
  rotor.cTone = 0.95;
  cylX(rotor, G.motorX0, G.motorX1, 0.03, 16, 0, rot);
  for (let k = 0; k < 12; k++) {
    rotor.cTone = k % 2 ? 0.55 : 0.92;
    const a = rot + (k / 12) * TAU, w = (TAU / 12) * 0.4;
    sector(rotor, -1.06, -0.94, 0.03, 0.075, a - w, a + w, 1);
  }
  const coils = new Builder(DRILL_PART.COPPER_COIL, 0.85, pulse * 0.9);
  for (let k = 0; k < 6; k++) {
    const a = rot + (k / 6) * TAU, w = 0.38;
    sector(coils, ax0 - 0.03, ax1 + 0.03, 0.095, 0.172, a - w, a + w, 4);
  }
  const mags = new Builder(DRILL_PART.STATOR_MAGNET, 0.95);
  sector(mags, -0.96, -0.48, 0.19, 0.238, -1.08, 1.08, 10);
  mags.cTone = 0.62;
  sector(mags, -0.96, -0.48, 0.19, 0.238, PI - 1.08, PI + 1.08, 10);
  const brushes = merge([
    box([-1.04, 0.075, -0.03], [-0.96, 0.135, 0.03], DRILL_PART.GRIP_RUBBER, 0.6),
    box([-1.04, -0.135, -0.03], [-0.96, -0.075, 0.03], DRILL_PART.GRIP_RUBBER, 0.6),
  ]);
  return [rotor.mesh(), coils.mesh(), mags.mesh(), brushes];
}

/** Knurled cutaway sleeve, 3 inclined converging trapezoidal jaws and a fluted hex drill bit. */
export function buildChuckJawsMeshes(o: { clamp01: number; spinRad: number }): Mesh[] {
  const c = clamp01(o.clamp01), spin = o.spinRad, hw = (150 / 2) * (PI / 180);
  const jx0 = G.chuckX0 + 0.14, jx1 = G.chuckX1;
  const sleeve = new Builder(DRILL_PART.CHUCK_JAW, 0.55);
  const kn = 24, pk = TAU / kn;
  band(sleeve, ringProfile(kn, spin - Math.floor(spin / pk) * pk, () => toothOffs(0.21, 0.222, 0.4, 0.3), hw), 0.2, jx0, jx1);
  const body = new Builder(DRILL_PART.CHUCK_JAW, 0.7);
  band(body, ringProfile(16, 0, () => toothOffs(0.2, 0.2, 0.5, 0.5), hw), 0.05, G.chuckX0, jx0);
  const jaws = new Builder(DRILL_PART.CHUCK_JAW, 0.88);
  const rTip = lerp(0.115, 0.044, c), rBase = rTip + 0.05, th = 0.04;
  for (let k = 0; k < 3; k++) {
    const al = spin + (k / 3) * TAU, ca = cos(al), sa = sin(al);
    const J = (x: number, rad: number, tg: number): Vec3 => [x, rad * ca - tg * sa, rad * sa + tg * ca];
    const wB = 0.055, wT = 0.035;
    const v = [
      J(jx0, rBase, -wB), J(jx0, rBase, wB), J(jx0, rBase + th, wB), J(jx0, rBase + th, -wB),
      J(jx1, rTip, -wT), J(jx1, rTip, wT), J(jx1, rTip + th, wT), J(jx1, rTip + th, -wT),
    ];
    jaws.quad(v[0], v[1], v[5], v[4]);
    jaws.quad(v[3], v[7], v[6], v[2]);
    jaws.quad(v[0], v[4], v[7], v[3]);
    jaws.quad(v[1], v[2], v[6], v[5]);
    jaws.quad(v[0], v[3], v[2], v[1]);
    jaws.quad(v[4], v[5], v[6], v[7]);
  }
  const bit = new Builder(DRILL_PART.CHUCK_JAW, 0.95);
  const sx0 = G.chuckX0 + 0.2;
  for (let k = 0; k < 6; k++) {
    const a0 = spin + (k / 6) * TAU, a1 = spin + ((k + 1) / 6) * TAU;
    bit.quad(pt(sx0, 0.05, a0), pt(jx1, 0.05, a0), pt(jx1, 0.05, a1), pt(sx0, 0.05, a1));
    bit.tri([sx0, 0, 0], pt(sx0, 0.05, a1), pt(sx0, 0.05, a0));
  }
  const rows: Vec3[][] = [];
  const nx = 40, nth = 24, fl = G.bitTipX - jx1;
  for (let i = 0; i <= nx; i++) {
    const u = i / nx, taper = u > 0.88 ? (1 - u) / 0.12 : 1, row: Vec3[] = [];
    for (let j = 0; j <= nth; j++) {
      const a = (j / nth) * TAU, r = 0.045 * taper * (0.72 + 0.28 * cos(2 * (a - spin - 2 * TAU * u)));
      row.push(pt(jx1 + fl * u, r, a));
    }
    rows.push(row);
  }
  return [sleeve.mesh(), body.mesh(), jaws.mesh(), bit.mesh(), gridMesh(rows, DRILL_PART.CHUCK_JAW, 0.95)];
}

/** 5x 18650 cells, sliding variable-resistor trigger + brass wiper track, compact PCB with glowing trace. */
export function buildPowerSystemMeshes(o: { triggerTravel01: number; coilPulse01: number }): Mesh[] {
  const tr = clamp01(o.triggerTravel01), pulse = clamp01(o.coilPulse01), off = -0.08 * tr;
  const pitch = (G.batteryX1 - G.batteryX0) / 5, rc = pitch * 0.46;
  const cells = new Builder(DRILL_PART.BATTERY_CELL, 0.88);
  const y0 = G.batteryY0 + 0.03, y1 = G.batteryY1 - 0.03, n = 20;
  // cylinders stand upright (axis +y); built with the spindle-frame helpers by swapping x <-> y
  const up = (v: Vec3, cx: number): Vec3 => [cx + v[1], y0 + v[0], v[2]];
  for (let i = 0; i < 5; i++) {
    const cx = G.batteryX0 + (i + 0.5) * pitch;
    const tri = (a: Vec3, bb: Vec3, c: Vec3): void => cells.tri(up(a, cx), up(bb, cx), up(c, cx));
    const q = (a: Vec3, bb: Vec3, c: Vec3, d: Vec3): void => { tri(a, bb, c); tri(a, c, d); };
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * TAU, a1 = ((k + 1) / n) * TAU, L = y1 - y0;
      cells.cTone = k % 8 < 5 ? 0.88 : 0.62;
      q(pt(0, rc, a0), pt(L, rc, a0), pt(L, rc, a1), pt(0, rc, a1));
      cells.cTone = 0.5;
      tri([L, 0, 0], pt(L, rc, a0), pt(L, rc, a1));
      tri([0, 0, 0], pt(0, rc, a1), pt(0, rc, a0));
      q(pt(L, 0.03, a0), pt(L + 0.025, 0.03, a0), pt(L + 0.025, 0.03, a1), pt(L, 0.03, a1));
      tri([L + 0.025, 0, 0], pt(L + 0.025, 0.03, a0), pt(L + 0.025, 0.03, a1));
    }
  }
  const trigger = merge([
    box([-0.4 + off, -0.62, -0.06], [-0.3 + off, -0.4, 0.06], DRILL_PART.BATTERY_CELL, 0.62),
    box([-0.52 + off, -0.52, -0.02], [-0.4 + off, -0.48, 0.02], DRILL_PART.BATTERY_CELL, 0.5),
  ]);
  const brass = merge([
    box([-0.56, -0.585, 0.025], [-0.34, -0.565, 0.045], DRILL_PART.SUN_GEAR, 0.8),
    box([-0.47 + off, -0.565, 0.02], [-0.43 + off, -0.5, 0.05], DRILL_PART.SUN_GEAR, 0.95),
  ]);
  const pcb = merge([box([-0.72, -1.26, 0.03], [-0.56, -0.9, 0.045], DRILL_PART.BATTERY_CELL, 0.55)]);
  const sink: Mesh[] = [box([-0.7, -1.2, 0.045], [-0.62, -1.08, 0.06], DRILL_PART.ROTOR_STEEL, 0.9)];
  for (let i = 0; i < 4; i++) sink.push(box([-0.695 + i * 0.02, -1.2, 0.06], [-0.685 + i * 0.02, -1.08, 0.115], DRILL_PART.ROTOR_STEEL, 0.78));
  const E = pulse * 0.9;
  const trace = merge([
    box([-0.6, -0.96, 0.045], [-0.585, -0.92, 0.05], DRILL_PART.COPPER_COIL, 0.9, E),
    box([-0.69, -0.97, 0.045], [-0.585, -0.955, 0.05], DRILL_PART.COPPER_COIL, 0.9, E),
    box([-0.69, -1.07, 0.045], [-0.675, -0.955, 0.05], DRILL_PART.COPPER_COIL, 0.9, E),
    box([-0.58, -1.24, 0.045], [-0.565, -1.0, 0.05], DRILL_PART.COPPER_COIL, 0.9, E),
    box([-0.675, -1.24, 0.045], [-0.565, -1.225, 0.05], DRILL_PART.COPPER_COIL, 0.9, E),
  ]);
  return [cells.mesh(), trigger, brass, pcb, merge(sink), trace];
}

interface ShellRing { c: Vec3; e1: Vec3; rx: number; rz: number; ix: number; iz: number }

/** Double-walled loft with the +z window of half-angle `h` removed (clean radial edge caps). */
function shell(b: Builder, rings: readonly ShellRing[], h: number, nseg: number, boxy = false, capStart = false, capEnd = false): void {
  const span = TAU - 2 * h;
  if (span <= 1e-6) return;
  const a0 = PI / 2 + h, closed = h < 1e-9;
  const sq = (v: number): number => (boxy ? (v < 0 ? -1 : 1) * Math.sqrt(Math.abs(v)) : v);
  const at = (r: ShellRing, j: number, inner: boolean): Vec3 => {
    const a = a0 + (span * j) / nseg, u = sq(cos(a)), w = sq(sin(a)), rx = inner ? r.ix : r.rx, rz = inner ? r.iz : r.rz;
    return [r.c[0] + r.e1[0] * rx * u, r.c[1] + r.e1[1] * rx * u, r.c[2] + rz * w];
  };
  for (let i = 0; i < rings.length - 1; i++) {
    const A = rings[i], B = rings[i + 1];
    for (let j = 0; j < nseg; j++) {
      b.quad(at(A, j, false), at(B, j, false), at(B, j + 1, false), at(A, j + 1, false));
      b.quad(at(A, j, true), at(A, j + 1, true), at(B, j + 1, true), at(B, j, true));
    }
    if (!closed) {
      for (const j of [0, nseg]) b.quad(at(A, j, false), at(B, j, false), at(B, j, true), at(A, j, true));
    }
  }
  const cap = (r: ShellRing): void => {
    for (let j = 0; j < nseg; j++) b.tri(r.c, at(r, j, false), at(r, j + 1, false));
  };
  if (capStart) cap(rings[0]);
  if (capEnd) cap(rings[rings.length - 1]);
}

/**
 * Pistol-grip clamshell: housing barrel + grip + battery base (HOUSING), ridged overmold (GRIP_RUBBER) and a
 * numbered torque collar (TORQUE_COLLAR). `cutawayFraction` 0..1 widens a clean +z window from closed to the
 * full +z half (all shell material with z > 0 is gone at 1). Returns [housing, gripRubber, torqueCollar].
 */
export function buildDrillHousingClamshellMesh(o: { cutawayFraction: number; torqueCollarRad: number }): Mesh[] {
  const f = clamp01(o.cutawayFraction), h = (PI / 2) * f;
  const housing = new Builder(DRILL_PART.HOUSING, 0.8);
  const ex: Vec3 = [0, 1, 0];
  const barrel = [[-1.16, 0.26], [-1.12, 0.3], [-1.0, 0.31], [0.3, 0.31]].map(([x, r]): ShellRing => ({ c: [x, 0, 0], e1: ex, rx: r, rz: r, ix: r - 0.025, iz: r - 0.025 }));
  shell(housing, barrel, h, 40, false, true, false);
  const dy = -1.09, dx = -0.17, dl = Math.sqrt(dx * dx + dy * dy);
  const e1: Vec3 = [-dy / dl, dx / dl, 0];
  const gripAt = (t: number): { c: Vec3; rx: number; rz: number } => ({
    c: [lerp(-0.51, -0.68, t), lerp(-0.29, -1.38, t), 0], rx: 0.165 + 0.02 * sin(PI * t), rz: 0.15 - 0.01 * t,
  });
  const grip: ShellRing[] = [];
  for (let i = 0; i <= 10; i++) {
    const g = gripAt(i / 10);
    grip.push({ c: g.c, e1, rx: g.rx, rz: g.rz, ix: g.rx - 0.022, iz: g.rz - 0.022 });
  }
  shell(housing, grip, h, 28);
  const base = [-1.12, -0.1].map((x): ShellRing => ({ c: [x, -1.62, 0], e1: ex, rx: 0.26, rz: 0.25, ix: 0.238, iz: 0.228 }));
  shell(housing, base, h, 32, true, true, true);
  const rubber = new Builder(DRILL_PART.GRIP_RUBBER, 0.7);
  const ov: ShellRing[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = lerp(0.12, 0.95, i / 24), g = gripAt(t), ridge = 0.012 * Math.max(0, cos(TAU * 7 * ((t - 0.12) / 0.83)));
    ov.push({ c: g.c, e1, rx: g.rx + 0.02 + ridge, rz: g.rz + 0.02 + ridge, ix: g.rx + 0.001, iz: g.rz + 0.001 });
  }
  shell(rubber, ov, h, 28);
  const collar = new Builder(DRILL_PART.TORQUE_COLLAR, 0.75);
  const nc = 20;
  band(collar, ringProfile(nc, o.torqueCollarRad, (i) => {
    const hh = 0.335 + 0.006 + 0.0015 * (i % 10) + (i % 5 === 0 ? 0.004 : 0);
    return [[0.335, -0.2], [hh, -0.18], [hh, 0.18], [0.335, 0.2]];
  }, h), 0.31, 0.3, 0.46);
  return [housing.mesh(), rubber.mesh(), collar.mesh()];
}
