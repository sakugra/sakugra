/**
 * Calibre I (Swiss Lever Tourbillon Escapement) deterministic 3D horological assembly.
 * Five coupled mechanical strata:
 *   1. Cutaway mainplate with openworked tourbillon aperture
 *   2. Cutaway 72-tooth mainspring barrel + coiling blued-steel spiral mainspring ribbon
 *   3. Step-up going train (center, third, and fourth spoked brass wheels + steel pinions + ruby pivot jewels)
 *   4. Orbiting 3-arm tourbillon carriage carrying the 15-tooth club-tooth escape wheel & ruby Swiss Lever pallet fork
 *   5. Free-sprung balance wheel with 12 timing weights + radially breathing 6.5-turn Breguet hairspring
 * Plus peelable upper tourbillon bridge (`coq`) & chamfered sapphire bezel as a separate X-ray shell cast.
 * Browser-clean: detMath only (no Math.sin/cos). Flat-shaded crisp facets for engraved chiaroscuro look-dev.
 */
import { PI, TAU, clamp01, cos, sin, type Vec3 } from '@sakugra/contracts';
import { computeNormals, type Mesh } from '../p1/mesh.ts';
import { orbitCamera, rasterizeKit, type KitGbuffer } from '../p5/raster.ts';
import { rotateAboutZ } from './bicycleFreehubAssembly.ts';
import {
  TOURBILLON_GEOM,
  TOURBILLON_PALETTE,
  TOURBILLON_PART,
  type TourbillonKinematicsState,
} from './tourbillonTypes.ts';

const G = TOURBILLON_GEOM;
const P = TOURBILLON_PART;
const pt = (r: number, a: number, z: number): Vec3 => [r * cos(a), r * sin(a), z];

/** Flat-shaded triangle builder with per-face part / tone / emit. */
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
      pos: Float64Array.from(this.pos),
      nrm: new Float64Array(this.pos.length),
      idx: Uint32Array.from(this.idx),
      part: Uint8Array.from(this.part),
      tone: Float32Array.from(this.tone),
      emit: Float32Array.from(this.emit),
    };
    computeNormals(m);
    return m;
  }
}

interface Pt { readonly r: number; readonly a: number }

function radialProfile(n: number, offs: readonly (readonly [number, number])[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    for (const [r, f] of offs) out.push({ r, a: ((i + f) * TAU) / n });
  }
  return out;
}

/** Extrude a closed radial profile over z0..z1 closed to inner radius `rBack`. */
function extrudeRing(b: Builder, prof: readonly Pt[], rBack: number, z0: number, z1: number): void {
  const m = prof.length;
  for (let k = 0; k < m; k++) {
    const p = prof[k];
    const q = prof[(k + 1) % m];
    const qa = k + 1 === m ? prof[0].a + TAU : q.a;
    b.quad(pt(p.r, p.a, z1), pt(q.r, qa, z1), pt(rBack, qa, z1), pt(rBack, p.a, z1));
    b.quad(pt(p.r, p.a, z0), pt(rBack, p.a, z0), pt(rBack, qa, z0), pt(q.r, qa, z0));
    b.quad(pt(p.r, p.a, z0), pt(p.r, p.a, z1), pt(q.r, qa, z1), pt(q.r, qa, z0));
    b.quad(pt(rBack, p.a, z0), pt(rBack, qa, z0), pt(rBack, qa, z1), pt(rBack, p.a, z1));
  }
}

/** Extrude a closed 2D polygon [x, y][] over z0..z1 around center [cx, cy]. */
function extrudePoly(b: Builder, poly: readonly (readonly [number, number])[], z0: number, z1: number, cx = 0, cy = 0): void {
  const m = poly.length;
  for (let i = 0; i < m; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % m];
    b.tri([cx, cy, z1], [p[0], p[1], z1], [q[0], q[1], z1]);
    b.tri([cx, cy, z0], [q[0], q[1], z0], [p[0], p[1], z0]);
    b.quad([p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]);
  }
}

/** Solid or hollow cylinder along z, centered at (cx, cy). */
function cylZ(b: Builder, cx: number, cy: number, rOut: number, rIn: number, z0: number, z1: number, segs: number): void {
  const p = (r: number, a: number, z: number): Vec3 => [cx + r * cos(a), cy + r * sin(a), z];
  for (let k = 0; k < segs; k++) {
    const a0 = (k / segs) * TAU;
    const a1 = ((k + 1) / segs) * TAU;
    b.quad(p(rOut, a0, z0), p(rOut, a1, z0), p(rOut, a1, z1), p(rOut, a0, z1));
    if (rIn > 0) {
      b.quad(p(rIn, a0, z0), p(rIn, a0, z1), p(rIn, a1, z1), p(rIn, a1, z0));
      b.quad(p(rOut, a0, z1), p(rOut, a1, z1), p(rIn, a1, z1), p(rIn, a0, z1));
      b.quad(p(rOut, a0, z0), p(rIn, a0, z0), p(rIn, a1, z0), p(rOut, a1, z0));
    } else {
      b.tri([cx, cy, z1], p(rOut, a0, z1), p(rOut, a1, z1));
      b.tri([cx, cy, z0], p(rOut, a1, z0), p(rOut, a0, z0));
    }
  }
}

/** Oriented rectangular bar along angle `a` from radius r0..r1 with half-width `hw`. */
function spokeBar(b: Builder, r0: number, r1: number, a: number, hw: number, z0: number, z1: number, cx = 0, cy = 0): void {
  const c = cos(a);
  const s = sin(a);
  const nx = -s * hw;
  const ny = c * hw;
  const p0x = cx + r0 * c, p0y = cy + r0 * s;
  const p1x = cx + r1 * c, p1y = cy + r1 * s;
  const poly: [number, number][] = [
    [p0x - nx, p0y - ny],
    [p1x - nx, p1y - ny],
    [p1x + nx, p1y + ny],
    [p0x + nx, p0y + ny],
  ];
  extrudePoly(b, poly, z0, z1, (p0x + p1x) * 0.5, (p0y + p1y) * 0.5);
}

/** Slotted heat-blued watchmaker screw at (cx, cy, z0..z1). */
function bluedScrew(b: Builder, cx: number, cy: number, r: number, z0: number, z1: number, slotAngle = 0.6): void {
  b.cPart = P.BLUED_SCREWS;
  b.cTone = 0.88;
  cylZ(b, cx, cy, r, 0, z0, z1, 14);
  // Darkened slot bevel bar on top face for unmistakable horological detail.
  b.cTone = 0.34;
  spokeBar(b, -r * 0.86, r * 0.86, slotAngle, r * 0.14, z1, z1 + 0.004, cx, cy);
}

/** Synthetic pigeon-blood ruby pivot jewel seated in a gold chaton. */
function rubyJewel(b: Builder, cx: number, cy: number, r: number, z0: number, z1: number, emit = 0.12): void {
  b.cPart = P.GOING_TRAIN_BRASS;
  b.cTone = 0.86;
  b.cEmit = 0;
  cylZ(b, cx, cy, r * 1.38, r * 0.96, z0, z1, 16);
  b.cPart = P.ENTRY_RUBY;
  b.cTone = 0.94;
  b.cEmit = emit;
  cylZ(b, cx, cy, r, r * 0.32, z0 + 0.002, z1 + 0.005, 16);
  b.cEmit = 0;
}

/** Extrude a 3D flat ribbon along an open spiral polyline. */
function spiralRibbon(
  b: Builder,
  cx: number,
  cy: number,
  turns: number,
  rInner: number,
  rOuter: number,
  z0: number,
  z1: number,
  halfThick: number,
  phase: number,
  breathFactor: number,
  stepsPerTurn = 24,
): void {
  const totalSteps = Math.max(12, Math.round(turns * stepsPerTurn));
  let prev: [Vec3, Vec3] | null = null;
  for (let i = 0; i <= totalSteps; i++) {
    const t = i / totalSteps;
    const a = phase + t * turns * TAU;
    // Outer coils breathe smoothly while inner collet stays anchored on the staff.
    const breath = 1 + 0.13 * breathFactor * sin(PI * t);
    const r = (rInner + (rOuter - rInner) * t) * breath;
    const c = cos(a);
    const s = sin(a);
    const cur: [Vec3, Vec3] = [
      [cx + (r + halfThick) * c, cy + (r + halfThick) * s, 0],
      [cx + (r - halfThick) * c, cy + (r - halfThick) * s, 0],
    ];
    if (prev) {
      b.quad([prev[0][0], prev[0][1], z1], [cur[0][0], cur[0][1], z1], [cur[1][0], cur[1][1], z1], [prev[1][0], prev[1][1], z1]);
      b.quad([prev[0][0], prev[0][1], z0], [prev[1][0], prev[1][1], z0], [cur[1][0], cur[1][1], z0], [cur[0][0], cur[0][1], z0]);
      b.quad([prev[0][0], prev[0][1], z0], [cur[0][0], cur[0][1], z0], [cur[0][0], cur[0][1], z1], [prev[0][0], prev[0][1], z1]);
      b.quad([prev[1][0], prev[1][1], z0], [prev[1][0], prev[1][1], z1], [cur[1][0], cur[1][1], z1], [cur[1][0], cur[1][1], z0]);
    }
    prev = cur;
  }
}

/** Spoked horological brass wheel with involute teeth, steel pinion, and ruby pivot jewel. */
function spokedWheel(
  teeth: number,
  rTip: number,
  spokes: number,
  zThick: number,
  tone = 0.82,
): Mesh[] {
  const rRoot = rTip - 0.032;
  const rRimIn = rRoot - 0.036;
  const rHub = Math.max(0.055, rTip * 0.24);
  const wheel = new Builder(P.GOING_TRAIN_BRASS, tone);
  extrudeRing(
    wheel,
    radialProfile(teeth, [[rRoot, -0.46], [rTip, -0.17], [rTip, 0.17], [rRoot, 0.46]]),
    rRimIn,
    -zThick * 0.5,
    zThick * 0.5,
  );
  cylZ(wheel, 0, 0, rHub, rHub * 0.45, -zThick * 0.65, zThick * 0.65, 20);
  for (let s = 0; s < spokes; s++) {
    spokeBar(wheel, rHub * 0.9, rRimIn + 0.008, (s / spokes) * TAU, 0.014, -zThick * 0.42, zThick * 0.42);
  }
  const pinion = new Builder(P.STEEL_PINIONS, 0.92);
  extrudeRing(
    pinion,
    radialProfile(10, [[rHub * 0.48, -0.44], [rHub * 0.78, -0.18], [rHub * 0.78, 0.18], [rHub * 0.48, 0.44]]),
    rHub * 0.22,
    -zThick * 1.15,
    zThick * 1.15,
  );
  rubyJewel(pinion, 0, 0, rHub * 0.34, zThick * 0.9, zThick * 1.25, 0.16);
  return [wheel.mesh(), pinion.mesh()];
}

/** Stratum 1: Cutaway rhodium mainplate with central tourbillon aperture and perimeter blued screws. */
function buildMainplate(zBase: number): Mesh {
  const b = new Builder(P.MAINPLATE, 0.62);
  const [cx, cy] = G.cageCenter;
  const segs = 64;
  // Build annular plate around the open tourbillon window with a raised outer chapter ring.
  for (let k = 0; k < segs; k++) {
    const a0 = (k / segs) * TAU;
    const a1 = ((k + 1) / segs) * TAU;
    const o0x = G.mainplateR * cos(a0), o0y = G.mainplateR * sin(a0);
    const o1x = G.mainplateR * cos(a1), o1y = G.mainplateR * sin(a1);
    const i0x = cx + G.apertureR * cos(a0), i0y = cy + G.apertureR * sin(a0);
    const i1x = cx + G.apertureR * cos(a1), i1y = cy + G.apertureR * sin(a1);
    b.quad([o0x, o0y, zBase + 0.04], [o1x, o1y, zBase + 0.04], [i1x, i1y, zBase + 0.04], [i0x, i0y, zBase + 0.04]);
    b.quad([o0x, o0y, zBase - 0.04], [i0x, i0y, zBase - 0.04], [i1x, i1y, zBase - 0.04], [o1x, o1y, zBase - 0.04]);
    b.quad([o0x, o0y, zBase - 0.04], [o1x, o1y, zBase - 0.04], [o1x, o1y, zBase + 0.04], [o0x, o0y, zBase + 0.04]);
    b.quad([i0x, i0y, zBase - 0.04], [i0x, i0y, zBase + 0.04], [i1x, i1y, zBase + 0.04], [i1x, i1y, zBase - 0.04]);
  }
  // Raised chamfered bezel seat + 6 perimeter blued screws.
  b.cTone = 0.76;
  cylZ(b, 0, 0, G.mainplateR + 0.03, G.mainplateR - 0.055, zBase + 0.03, zBase + 0.085, 48);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * TAU + PI / 6;
    bluedScrew(b, 0.85 * cos(a), 0.85 * sin(a), 0.038, zBase + 0.04, zBase + 0.072, a + 0.4);
  }
  return b.mesh();
}

/** Stratum 2: Cutaway 72-tooth brass mainspring barrel with exposed coiling blued mainspring ribbon. */
function buildMainspringBarrel(barrelRad: number, wind01: number, zBase: number): Mesh[] {
  const [bx, by] = G.barrelCenter;
  const drum = new Builder(P.BARREL, 0.78);
  const rRoot = G.barrelR - 0.028;
  extrudeRing(
    drum,
    radialProfile(G.barrelTeeth, [[rRoot, -0.45], [G.barrelR, -0.18], [G.barrelR, 0.18], [rRoot, 0.45]]),
    G.barrelR - 0.075,
    -0.055,
    0.055,
  );
  // Solid lower floor + half-cutaway upper bridge sector so the mainspring coils read clearly.
  drum.cTone = 0.56;
  cylZ(drum, 0, 0, G.barrelR - 0.07, 0.08, -0.055, -0.032, 36);
  drum.cTone = 0.88;
  cylZ(drum, 0, 0, 0.088, 0.032, -0.06, 0.068, 20);
  const drumMesh = rotateAboutZ(drum.mesh(), barrelRad, bx, by, zBase);

  // Coiling blued-steel mainspring ribbon (tightens smoothly toward the arbor as wind01 increases).
  const spring = new Builder(P.MAINSPRING, 0.84, 0.08 * clamp01(wind01));
  const rOut = (G.barrelR - 0.092) * (1 - 0.09 * clamp01(wind01));
  spiralRibbon(spring, 0, 0, 5.25, 0.095, rOut, -0.025, 0.038, 0.0085, barrelRad * 1.4, -0.6 * wind01, 22);
  bluedScrew(spring, 0, 0, 0.042, 0.055, 0.076, barrelRad + 0.3);
  return [drumMesh, rotateAboutZ(spring.mesh(), 0, bx, by, zBase)];
}

/** Stratum 3: Step-up going train (center, third, and fourth spoked brass wheels + steel pinions). */
function buildGoingTrain(state: TourbillonKinematicsState, zBase: number): Mesh[] {
  const out: Mesh[] = [];
  const wheels: readonly {
    readonly center: readonly [number, number];
    readonly r: number;
    readonly teeth: number;
    readonly angle: number;
    readonly zOff: number;
  }[] = [
    { center: G.centerWheelCenter, r: G.centerWheelR, teeth: G.centerWheelTeeth, angle: state.centerWheelRad, zOff: -0.03 },
    { center: G.thirdWheelCenter, r: G.thirdWheelR, teeth: G.thirdWheelTeeth, angle: state.thirdWheelRad, zOff: 0.01 },
    { center: G.fourthWheelCenter, r: G.fourthWheelR, teeth: G.fourthWheelTeeth, angle: state.fourthWheelRad, zOff: 0.04 },
  ];
  for (const w of wheels) {
    for (const m of spokedWheel(w.teeth, w.r, 5, 0.038, 0.84)) {
      out.push(rotateAboutZ(m, w.angle, w.center[0], w.center[1], zBase + w.zOff));
    }
  }
  return out;
}

/** Authentic 15-tooth club-tooth horological escape wheel (slender raked stalks + angled impulse clubs). */
function buildEscapeWheel(emit: number): Mesh {
  const b = new Builder(P.ESCAPE_WHEEL, 0.90, emit * 0.25);
  const rHub = 0.042;
  const rRimOut = 0.112;
  const rRimIn = 0.088;
  cylZ(b, 0, 0, rRimOut, rRimIn, -0.016, 0.016, 30);
  cylZ(b, 0, 0, rHub, 0.016, -0.026, 0.026, 16);
  for (let s = 0; s < 4; s++) spokeBar(b, rHub * 0.85, rRimIn + 0.005, (s / 4) * TAU, 0.008, -0.014, 0.014);
  // 15 raked club teeth extending from rRimOut to G.escapeWheelR.
  for (let i = 0; i < G.escapeTeeth; i++) {
    const a = (i / G.escapeTeeth) * TAU;
    const aTip = a + 0.15;
    const aClub = aTip + 0.11;
    const p0: [number, number] = [rRimOut * cos(a - 0.04), rRimOut * sin(a - 0.04)];
    const p1: [number, number] = [rRimOut * cos(a + 0.05), rRimOut * sin(a + 0.05)];
    const p2: [number, number] = [G.escapeWheelR * cos(aClub), G.escapeWheelR * sin(aClub)];
    const p3: [number, number] = [G.escapeWheelR * 0.97 * cos(aTip), G.escapeWheelR * 0.97 * sin(aTip)];
    extrudePoly(b, [p0, p1, p2, p3], -0.015, 0.015, (p0[0] + p2[0]) * 0.5, (p0[1] + p2[1]) * 0.5);
  }
  rubyJewel(b, 0, 0, 0.02, 0.02, 0.032, 0.18 + emit * 0.2);
  return b.mesh();
}

/** T-shaped Swiss Lever steel pallet fork carrying faceted crimson entry and exit ruby stones. */
function buildPalletFork(state: TourbillonKinematicsState): Mesh[] {
  const rubyEmit = clamp01(0.22 + 0.78 * state.rubyFlash01);
  const entryEmit = state.activePallet === 'entry' ? rubyEmit : 0.18;
  const exitEmit = state.activePallet === 'exit' ? rubyEmit : 0.18;

  const fork = new Builder(P.PALLET_FORK, 0.92);
  // Pivot boss + lever shaft reaching back toward balance roller table + notched horns.
  cylZ(fork, 0, 0, 0.024, 0.008, -0.022, 0.024, 14);
  spokeBar(fork, 0, 0.195, 1.85, 0.012, -0.014, 0.016);
  // Fork horns cradling the impulse pin.
  spokeBar(fork, 0.185, 0.232, 1.72, 0.007, -0.014, 0.016);
  spokeBar(fork, 0.185, 0.232, 1.98, 0.007, -0.014, 0.016);
  // T-anchor arms straddling the escape wheel.
  spokeBar(fork, 0.01, 0.145, 0.62, 0.011, -0.014, 0.016);
  spokeBar(fork, 0.01, 0.145, -0.46, 0.011, -0.014, 0.016);

  // Faceted crimson synthetic ruby entry & exit pallet stones protruding cleanly at the anchor tips.
  const entryRuby = new Builder(P.ENTRY_RUBY, 0.98, entryEmit);
  spokeBar(entryRuby, 0.115, 0.172, 0.50, 0.016, -0.018, 0.022);

  const exitRuby = new Builder(P.EXIT_RUBY, 0.98, exitEmit);
  spokeBar(exitRuby, 0.115, 0.172, -0.34, 0.016, -0.018, 0.022);

  return [fork.mesh(), entryRuby.mesh(), exitRuby.mesh()];
}

/** Stratum 4: Orbiting 3-arm tourbillon carriage + internal club-tooth escape wheel + ruby Swiss Lever. */
function buildTourbillonCarriage(state: TourbillonKinematicsState, zBase: number): Mesh[] {
  const [cx, cy] = G.cageCenter;
  const cage = new Builder(P.TOURBILLON_CAGE, 0.88);
  // Lower & upper chamfered rings connected by 3 turned pillars and 3 openworked lyre arms.
  cylZ(cage, 0, 0, G.cageOuterR, G.cageOuterR - 0.044, -0.068, -0.042, 48);
  cylZ(cage, 0, 0, G.cageOuterR, G.cageOuterR - 0.038, 0.052, 0.076, 48);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU + PI / 6;
    spokeBar(cage, 0.095, G.cageOuterR - 0.02, a, 0.022, -0.066, -0.044);
    spokeBar(cage, 0.095, G.cageOuterR - 0.02, a, 0.019, 0.054, 0.074);
    const pr = G.cageOuterR - 0.022;
    cylZ(cage, pr * cos(a), pr * sin(a), 0.024, 0, -0.068, 0.078, 12);
    bluedScrew(cage, pr * cos(a), pr * sin(a), 0.026, 0.074, 0.092, a + 0.5);
  }
  const cageMesh = rotateAboutZ(cage.mesh(), state.cageRad, cx, cy, zBase);

  // Place escape wheel & pallet fork inside the rotating carriage coordinate frame.
  const c = cos(state.cageRad);
  const s = sin(state.cageRad);
  const placeInCage = (m: Mesh, lx: number, ly: number, lz: number, localRot: number): Mesh =>
    rotateAboutZ(m, state.cageRad + localRot, cx + lx * c - ly * s, cy + lx * s + ly * c, zBase + lz);

  const [ex, ey] = G.escapeLocalOffset;
  const [px, py] = G.palletPivotLocal;
  const esc = placeInCage(buildEscapeWheel(state.rubyFlash01), ex, ey, 0.015, state.escapeWheelRad);
  const forkMeshes = buildPalletFork(state).map((m) => placeInCage(m, px, py, 0.024, state.palletForkRad));

  // Balance roller table + faceted crimson ruby impulse pin rotating with the balance wheel.
  const roller = new Builder(P.STEEL_PINIONS, 0.90);
  cylZ(roller, 0, 0, G.rollerR, 0.025, 0.010, 0.032, 20);
  const pin = new Builder(P.IMPULSE_PIN, 0.98, clamp01(0.28 + 0.72 * state.rubyFlash01));
  cylZ(pin, G.rollerR * 0.78, 0, 0.017, 0, 0.008, 0.038, 10);
  const rollerMeshes = [roller.mesh(), pin.mesh()].map((m) =>
    rotateAboutZ(m, state.cageRad + state.balanceRad - PI * 0.5, cx, cy, zBase + 0.01),
  );

  return [cageMesh, esc, ...forkMeshes, ...rollerMeshes];
}

/** Stratum 5: Free-sprung brass balance wheel with 12 peripheral gold timing weights + breathing Breguet hairspring. */
function buildBalanceAndHairspring(state: TourbillonKinematicsState, zBase: number): Mesh[] {
  const [cx, cy] = G.cageCenter;
  const wheel = new Builder(P.BALANCE_WHEEL, 0.88);
  cylZ(wheel, 0, 0, G.balanceR, G.balanceR - 0.052, -0.028, 0.028, 48);
  cylZ(wheel, 0, 0, 0.072, 0.022, -0.036, 0.036, 20);
  for (let k = 0; k < 3; k++) {
    spokeBar(wheel, 0.065, G.balanceR - 0.044, (k / 3) * TAU, 0.016, -0.02, 0.02);
  }
  // 12 peripheral gold inertia/timing weights projecting slightly from the rim.
  wheel.cTone = 0.96;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU;
    const wr = G.balanceR + 0.014;
    cylZ(wheel, wr * cos(a), wr * sin(a), 0.022, 0, -0.022, 0.022, 10);
  }
  const wheelMesh = rotateAboutZ(wheel.mesh(), state.cageRad + state.balanceRad, cx, cy, zBase);

  // Radially breathing 6.5-turn heat-blued Breguet spiral hairspring + Incabloc crimson cap jewel.
  const spring = new Builder(P.HAIRSPRING, 0.90, 0.10 * state.rubyFlash01);
  spiralRibbon(
    spring,
    0,
    0,
    G.hairspringTurns,
    G.hairspringInnerR,
    G.hairspringOuterR,
    0.032,
    0.058,
    0.0055,
    state.balanceRad * 0.18,
    state.hairspringBreath,
    24,
  );
  rubyJewel(spring, 0, 0, 0.042, 0.036, 0.068, 0.25 + 0.4 * state.rubyFlash01);
  const springMesh = rotateAboutZ(spring.mesh(), state.cageRad, cx, cy, zBase);

  return [wheelMesh, springMesh];
}

/** Peelable upper tourbillon bridge (`coq`) & chamfered sapphire bezel shell (rendered on the C15 X-ray layer). */
export function buildTourbillonBridgeMeshes(state: TourbillonKinematicsState): Mesh[] {
  const [cx, cy] = G.cageCenter;
  const zBase = G.strataZ.bridgeShell + G.explodeDeltaZ.bridgeShell * state.explode01;
  const b = new Builder(P.BRIDGE_COQ, 0.84);
  // Sculpted horizontal haute-horlogerie tourbillon bridge spanning the aperture.
  const halfSpan = 0.66;
  const poly: [number, number][] = [
    [-halfSpan, -0.075],
    [-0.22, -0.048],
    [0, -0.095],
    [0.22, -0.048],
    [halfSpan, -0.075],
    [halfSpan + 0.06, 0],
    [halfSpan, 0.075],
    [0.22, 0.048],
    [0, 0.095],
    [-0.22, 0.048],
    [-halfSpan, 0.075],
    [-halfSpan - 0.06, 0],
  ];
  extrudePoly(b, poly, zBase - 0.025, zBase + 0.032, 0, 0);
  rubyJewel(b, 0, 0, 0.055, zBase + 0.01, zBase + 0.042, 0.22);
  bluedScrew(b, -halfSpan + 0.03, 0, 0.042, zBase + 0.025, zBase + 0.052, 0.4);
  bluedScrew(b, halfSpan - 0.03, 0, 0.042, zBase + 0.025, zBase + 0.052, -0.4);

  const bezel = new Builder(P.SAPPHIRE_BEZEL, 0.78);
  cylZ(bezel, 0, 0, G.bezelOuterR, G.bezelInnerR, zBase - 0.14, zBase + 0.04, 60);

  return [rotateAboutZ(b.mesh(), 0, cx, cy, 0), bezel.mesh()];
}

function scaleTones(meshes: readonly Mesh[], k: number): void {
  for (const m of meshes) {
    for (let i = 0; i < m.tone.length; i++) m.tone[i] = Math.min(1, m.tone[i] * k);
  }
}

/** Build all 5 internal strata of Calibre I at the exact kinematic pose `state`. */
export function buildTourbillonInternalMeshes(state: TourbillonKinematicsState): Mesh[] {
  const e = clamp01(state.explode01);
  const zPlate = G.strataZ.mainplate + G.explodeDeltaZ.mainplate * e;
  const zBarrel = G.strataZ.barrel + G.explodeDeltaZ.barrel * e;
  const zTrain = G.strataZ.goingTrain + G.explodeDeltaZ.goingTrain * e;
  const zCage = G.strataZ.tourbillonCage + G.explodeDeltaZ.tourbillonCage * e;
  const zBal = G.strataZ.balanceHairspring + G.explodeDeltaZ.balanceHairspring * e;

  const mainplate = [buildMainplate(zPlate)];
  const barrel = buildMainspringBarrel(state.barrelRad, state.mainspringWind01, zBarrel);
  const train = buildGoingTrain(state, zTrain);
  const cage = buildTourbillonCarriage(state, zCage);
  const balance = buildBalanceAndHairspring(state, zBal);

  if (state.activeZone !== 'all') {
    const groups: readonly [TourbillonKinematicsState['activeZone'], Mesh[]][] = [
      ['barrel', barrel],
      ['train', train],
      ['escapement', cage],
      ['balance', balance],
    ];
    for (const [zone, meshes] of groups) scaleTones(meshes, zone === state.activeZone ? 1.12 : 0.78);
  }
  return [...mainplate, ...barrel, ...train, ...cage, ...balance];
}

/**
 * Deterministic two-sided ortho G-buffer rasterizer for Calibre I.
 * Supports full movement (`internals` / `bridge` / `both`) as well as tight optical loupe crops
 * via custom `cameraWidth` and `targetOffset`.
 */
export function rasterizeTourbillonGbuffer(
  width: number,
  height: number,
  state: TourbillonKinematicsState,
  opts: {
    layer?: 'internals' | 'bridge' | 'both';
    yawRad?: number;
    pitchRad?: number;
    cameraWidth?: number;
    targetOffset?: readonly [number, number, number];
  } = {},
): KitGbuffer {
  const layer = opts.layer ?? 'both';
  const [ox, oy, oz] = opts.targetOffset ?? [0, 0, 0];
  const meshes = [
    ...(layer === 'bridge' ? [] : buildTourbillonInternalMeshes(state)),
    ...(layer === 'internals' ? [] : buildTourbillonBridgeMeshes(state)),
  ];
  const cam = orbitCamera([ox, oy, oz], opts.yawRad ?? 0, opts.pitchRad ?? 0, opts.cameraWidth ?? 2.35, 9);
  return rasterizeKit(meshes, TOURBILLON_PALETTE, cam, width, height);
}
