// C12 Quadtree Target Reticles — "SHRIKE-07" (v14 Visual Art Overhaul):
// High-altitude stealth delta-wing interceptor locked by the ODS-9 orbital defense grid over a
// curved night planetary terminator. Rebuilt on the full v14 deterministic 3D stack while
// preserving the canonical 5-color palette (#07080C -> #182030 -> #38F2FF -> #FF3B2F -> #F4EFE6),
// adaptive 32->16->8->4 quadtree mosaic, cyan [+] micro-reticles, crimson [x] hero locks,
// volumetric twin mach-diamond plumes, sculpted Prandtl-Glauert vapor collar, and breakcore HUD:
//   - Pass 1 (3D SDF Stealth Interceptor & Orbital Backdrop): Multi-material 3D raymarch of
//     SHRIKE-07 (faceted chined stealth nose & needle pitot, teardrop canopy with dark coaming
//     frame & interior HUD glint, twin canted stealth caret air intakes with carved dark ducts,
//     compound cranked-delta wings with LERX, elevon hinge seams, carbon leading edges, wingtip
//     EW rail pods & tactical chevrons, forward swept canards, canted twin stealth vertical fins
//     with vermilion tips, and twin 12-petal serrated thrust-vectoring nozzles with glowing
//     flameholder throats) over a multi-layer atmospheric terminator with swirled cloud relief,
//     curved coastal city-light clusters, and deep-space starfield.
//   - Pass 2 (Volumetric Mach-Diamond Plumes & Translucent Vapor Collar): Dual supersonic plumes
//     with 5 standing shock-diamond nodes + ionized shear fringe, sculpted mid-waist swept
//     Prandtl-Glauert condensation collar (frames the airframe without occluding canopy/wings),
//     and fine wingtip vortex condensation filaments.
//   - Pass 3 (Reference-Space Adaptive Quadtree 32->16->8->4): Resolution-independent recursive
//     subdivision driven by luminance variance, silhouette coverage, and structural edges; bold
//     graphic mosaic tiles across terminator & plume halo paired with high-clarity 3D preservation
//     and crisp sensor grout lines across the interceptor, keeping empty space pure #07080C void.
//   - Pass 4 (ODS-9 Orbital Grid, Zero-Collision Reticles, Breakcore Slice-Tears & HUD): Curved
//     orbital defense ring (ODP-3, ODP-5) with crimson intercept arc to IP TTI 04.2, dashed cyan
//     range ring with crimson lead arc, 5 hero [x] locks + non-colliding callouts, top-scoring
//     cyan [+] micro-reticles, subtle controlled RGB slice-tears, and scaled 4x5 tactical HUD.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
  atan2,
  exp,
  pow,
  Xoshiro128,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions, type ShowcaseView } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL 5-COLOR PALETTE & DETERMINISTIC MATH
// ============================================================================
const REF_W = 480;
const REF_H = 360;

// Canonical C12 paletteRamp: ['07080c', '182030', '38f2ff', 'ff3b2f', 'f4efe6']
const hex = (h: number): C3 => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
const VOID: C3 = hex(0x07080c);
const NAVY: C3 = hex(0x182030);
const SLATE_LO: C3 = hex(0x101724);
const SLATE_HI: C3 = hex(0x364458);
const CYAN: C3 = hex(0x38f2ff);
const RED: C3 = hex(0xff3b2f);
const BONE: C3 = hex(0xf4efe6);

// Material IDs for multi-material SDF & Glass-Box pass peels
const M_VOID = 0;
const M_FUSELAGE = 1;
const M_CANOPY = 2;
const M_CANOPY_FRAME = 3;
const M_INTAKE_DARK = 4;
const M_NOZZLE_OUTER = 5;
const M_NOZZLE_CORE = 6;
const M_DARK_CARBON = 7;
const M_TIP_POD = 8;

const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const frac = (x: number): number => x - Math.floor(x);
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));
const sstep = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const smin = (a: number, b: number, k: number): number => {
  const h = cl01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};
const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);
const dot3 = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

function hash2(x: number, y: number): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// Smooth deterministic 2D value noise for planetary cloud bands & surface relief
function vnoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function fbm2(x: number, y: number): number {
  let v = 0;
  let amp = 0.54;
  let fx = x;
  let fy = y;
  for (let o = 0; o < 3; o++) {
    v += amp * vnoise2(fx, fy);
    const nx = fx * 1.92 - fy * 0.64 + 13.7;
    const ny = fx * 0.64 + fy * 1.92 + 7.3;
    fx = nx;
    fy = ny;
    amp *= 0.5;
  }
  return v;
}

// ============================================================================
// 1. CAMERA & AIRCRAFT RIGGING (SHRIKE-07 ATTITUDE)
// ============================================================================
// Nose climbing up-right and angled slightly toward camera; dorsal wings banked ~38 deg toward viewer
const F: V3 = unit3(0.80, 0.41, -0.43);
const U: V3 = (() => {
  const u0: V3 = [-0.28, 0.58, -0.76];
  const d = dot3(u0, F);
  return unit3(u0[0] - F[0] * d, u0[1] - F[1] * d, u0[2] - F[2] * d);
})();
const S: V3 = [
  F[1] * U[2] - F[2] * U[1],
  F[2] * U[0] - F[0] * U[2],
  F[0] * U[1] - F[1] * U[0],
];

const CEN: V3 = [0.06, 0.14, 0.0];
const CAM_Z = -4.25;
const FOV_K = 0.37;

const toLocalDir = (d: V3): V3 => [dot3(d, F), dot3(d, U), dot3(d, S)];
const toWorld = (x: number, y: number, z: number): V3 => [
  CEN[0] + F[0] * x + U[0] * y + S[0] * z,
  CEN[1] + F[1] * x + U[1] * y + S[1] * z,
  CEN[2] + F[2] * x + U[2] * y + S[2] * z,
];

function projectRef(p: V3): [number, number] {
  const z = p[2] - CAM_Z;
  const sc = (REF_H * 0.5) / FOV_K;
  return [REF_W * 0.5 + (p[0] / z) * sc, REF_H * 0.5 - (p[1] / z) * sc];
}

// Key orbital sun (upper-left-front) + planetary cyan earthshine bounce (below-right) + cool rim
const L_SUN = toLocalDir(unit3(0.24, 0.78, -0.58));
const L_EARTH = toLocalDir(unit3(0.40, -0.88, -0.25));
const L_RIM = toLocalDir(unit3(-0.76, 0.45, 0.47));
const L_RO = toLocalDir([-CEN[0], -CEN[1], CAM_Z - CEN[2]]);

// Planetary globe parameters in reference space (480x360)
const PCX_REF = REF_W * 1.18;
const PCY_REF = REF_H * 2.86;
const PR_REF = REF_H * 2.15;

// ============================================================================
// 2. 3D SDF PRIMITIVES & SCULPTED STEALTH DELTA-WING INTERCEPTOR (SHRIKE-07)
// ============================================================================
function sdPoly2(px: number, py: number, v: readonly number[]): number {
  const n = v.length >> 1;
  let d = (px - v[0]) * (px - v[0]) + (py - v[1]) * (py - v[1]);
  let s = 1;
  for (let i = 0, j = n - 1; i < n; j = i, i++) {
    const xi = v[2 * i];
    const yi = v[2 * i + 1];
    const xj = v[2 * j];
    const yj = v[2 * j + 1];
    const ex = xj - xi;
    const ey = yj - yi;
    const wx = px - xi;
    const wy = py - yi;
    const h = cl01((wx * ex + wy * ey) / (ex * ex + ey * ey));
    const bx = wx - ex * h;
    const by = wy - ey * h;
    const d2 = bx * bx + by * by;
    if (d2 < d) d = d2;
    const c1 = py >= yi;
    const c2 = py < yj;
    const c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
}

function sdCapsuleX(px: number, py: number, pz: number, ax: number, bx: number, ra: number, rb: number): number {
  const h = cl01((px - ax) / (bx - ax));
  const dx = px - ax - (bx - ax) * h;
  return Math.hypot(dx, py, pz) - (ra + (rb - ra) * h);
}

function sdEllipsoid(x: number, y: number, z: number, a: number, b: number, c: number): number {
  const qx = x / a;
  const qy = y / b;
  const qz = z / c;
  const k0 = Math.hypot(qx, qy, qz);
  if (k0 < 1e-6) return -Math.min(a, b, c);
  const k1 = Math.hypot(qx / a, qy / b, qz / c);
  return (k0 * (k0 - 1)) / k1;
}

function sdBox3(px: number, py: number, pz: number, bx: number, by: number, bz: number, r: number): number {
  const qx = Math.abs(px) - bx;
  const qy = Math.abs(py) - by;
  const qz = Math.abs(pz) - bz;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

// Compound cranked-arrow / cropped-delta planform (mirrored in z via |z|, polygon in (x, az))
// Only positive-z half needed with az >= 0, closing cleanly across z = -0.25 so no centerline seam!
const WING_HALF: readonly number[] = [
  0.74, -0.25,
  0.74, 0.08,
  0.34, 0.28,
  -0.66, 1.03,
  -0.88, 1.03,
  -0.81, 0.56,
  -0.91, 0.25,
  -0.96, -0.25,
];

const CANARD_HALF: readonly number[] = [
  0.62, -0.10,
  0.58, 0.14,
  0.36, 0.39,
  0.26, 0.39,
  0.30, 0.12,
  0.28, -0.10,
];

// Canted twin vertical stabilizer profile in (x, finHeight)
const TAIL_POLY: readonly number[] = [
  -0.99, -0.04,
  -0.54, -0.04,
  -0.83, 0.45,
  -1.01, 0.45,
  -0.97, 0.18,
];

const FIN_CANT = 0.44; // ~25.2 deg outward stealth cant
const FIN_CA = cos(FIN_CANT);
const FIN_SA = sin(FIN_CANT);

const CAN_PITCH = 0.095; // subtle AoA nose-up tilt
const CAN_CA = cos(CAN_PITCH);
const CAN_SA = sin(CAN_PITCH);

let hitMatId = M_FUSELAGE;

function mapAircraft(x: number, y: number, z: number): number {
  const az = Math.abs(z);

  // 1. Faceted chined stealth fuselage & forward radome
  // Width and height profiles along x in [-1.02, +1.48]
  const uNose = cl01((x - 0.38) / 1.10);
  const uTail = cl01((-0.52 - x) / 0.52);
  const fw = mix(0.215, 0.008, powPos(uNose, 1.18)) * (1 - 0.16 * uTail);
  const fhu = mix(0.082, 0.007, powPos(uNose, 1.12)) * (1 - 0.12 * uTail);
  const fhl = mix(0.064, 0.006, powPos(uNose, 1.15)) * (1 - 0.18 * uTail);

  // Hexagonal-diamond stealth chined cross-section (sharp lateral chines along y = -0.004)
  const yc = y + 0.004;
  const chineUpper = (yc / Math.max(0.008, fhu) + (az / Math.max(0.010, fw)) * 0.88 - 1.0) * Math.min(fhu, fw) * 0.72;
  const chineLower = (-yc / Math.max(0.008, fhl) + (az / Math.max(0.010, fw)) * 0.92 - 1.0) * Math.min(fhl, fw) * 0.72;
  const chineTop = yc - fhu * 0.86;
  const chineBot = -yc - fhl * 0.84;
  const chineSide = az - fw;
  const xEnds = Math.max(x - 1.48, -1.01 - x);
  let dBody = smax(smax(chineUpper, chineLower, 0.012), smax(chineTop, chineBot, 0.010), 0.012);
  dBody = smax(dBody, chineSide, 0.010);
  dBody = smax(dBody, xEnds, 0.018);

  // Smooth inner fuselage core to blend nose tip cleanly & add sculpted dorsal avionics spine
  const dCore = sdCapsuleX(x, y + 0.004, z, -0.94, 1.42, 0.084, 0.006);
  dBody = smin(dBody, dCore, 0.028);

  // Needle air-data / sensor pitot boom at very tip of nose
  const dPitot = sdCapsuleX(x, y + 0.004, z, 1.44, 1.66, 0.0055, 0.0018);
  dBody = Math.min(dBody, dPitot);

  // Twin sculpted dorsal engine nacelle humps + recessed central dorsal spine channel
  const dNac = sdEllipsoid(x + 0.34, y - 0.044, az - 0.088, 0.64, 0.068, 0.095);
  const dSpineRidge = sdEllipsoid(x - 0.08, y - 0.066, z, 0.44, 0.046, 0.064);
  dBody = smin(dBody, dNac, 0.036);
  dBody = smin(dBody, dSpineRidge, 0.032);
  // Subtle recessed valley trough between twin engine bays aft of dorsal ridge
  if (x < -0.22 && x > -1.02 && az < 0.09) {
    const dValley = sdCapsuleX(x, y - 0.105, z, -0.96, -0.28, 0.042, 0.022);
    dBody = smax(dBody, -dValley, 0.016);
  }

  // 2. Compound cranked-arrow / cropped-delta wings with realistic airfoil camber
  const dw2 = sdPoly2(x, az, WING_HALF);
  const wingThick = 0.0055 + 0.034 * powPos(cl01(-dw2 / 0.34), 0.78) * (1 - 0.25 * cl01(az));
  const yWingMid = -0.014 - 0.022 * az + 0.008 * sstep(-0.35, 0.45, x);
  const dWing = Math.max(dw2, Math.abs(y - yWingMid) - wingThick);

  // 3. Forward swept all-moving stealth canards (pitched +AoA)
  let dCan = 9.0;
  if (x > 0.08 && x < 0.80 && az < 0.56 && Math.abs(y) < 0.22) {
    const cx = x - 0.42;
    const cy = y - 0.012 + 0.016 * az;
    const cxr = cx * CAN_CA + cy * CAN_SA + 0.42;
    const cyr = -cx * CAN_SA + cy * CAN_CA;
    const dc2 = sdPoly2(cxr, az, CANARD_HALF);
    dCan = Math.max(dc2, Math.abs(cyr) - (0.0035 + 0.012 * cl01(-dc2 / 0.09)));
  }

  // 4. Twin canted stealth caret side air intakes (outer cowl + carved dark intake mouth)
  let dIntakeShell = 9.0;
  const iy = y + 0.004;
  const iz = az - 0.215;
  if (x > -0.52 && x < 0.54 && az > 0.06 && az < 0.44 && Math.abs(y) < 0.22) {
    const ix = x - 0.08;
    // Swept front lip plane: x <= 0.34 - 0.45 * (az - 0.16)
    const cowlFront = x - (0.35 - 0.55 * (az - 0.16) - 0.28 * iy);
    const dCowlBox = sdBox3(ix + 0.12, iy, iz + 0.012 * iy * 8, 0.34, 0.044, 0.056, 0.008);
    const dCowl = smax(dCowlBox, cowlFront, 0.007);
    // Carved dark intake duct mouth recessed inside cowl
    const dDuctCarve = sdBox3(ix - 0.08, iy + 0.003, iz - 0.005, 0.26, 0.028, 0.036, 0.004);
    dIntakeShell = smax(dCowl, -dDuctCarve, 0.005);
  }

  // 5. Canted twin stealth vertical stabilizers
  let dFin = 9.0;
  let dt2 = 9.0;
  let fyy = 0;
  if (x < -0.32 && x > -1.25 && y > -0.18 && y < 0.65 && az < 0.62) {
    const ty = y - 0.032;
    const tz = az - 0.165;
    fyy = ty * FIN_CA + tz * FIN_SA;
    const fzz = -ty * FIN_SA + tz * FIN_CA;
    dt2 = sdPoly2(x, fyy, TAIL_POLY);
    const finThick = 0.0045 + 0.012 * cl01(-dt2 / 0.12) * (1 - 0.45 * cl01(fyy / 0.45));
    dFin = Math.max(dt2, Math.abs(fzz) - finThick);
  }

  // Combine main airframe
  let d = smin(dBody, dWing, 0.044);
  d = smin(d, dIntakeShell, 0.020);
  d = smin(d, dCan, 0.016);
  d = smin(d, dFin, 0.015);
  hitMatId = M_FUSELAGE;

  // Dark radar-absorbent carbon leading-edge strips on delta wing & fin
  const nearWingLE = dw2 > -0.055 && dw2 < 0.008 && x > -0.68 && az > 0.24;
  const nearFinLE = dt2 > -0.040 && dt2 < 0.008 && x > -0.84 && fyy > 0.05;
  if (nearWingLE || nearFinLE) hitMatId = M_DARK_CARBON;

  // Dark recessed intake throat plate
  const dIntakeBack = sdBox3(x - 0.02, iy + 0.003, iz - 0.005, 0.14, 0.029, 0.037, 0.003);
  if (dIntakeBack < d) {
    d = dIntakeBack;
    hitMatId = M_INTAKE_DARK;
  }

  // 6. Wingtip EW / sensor rail pods (WTIP-L / WTIP-R)
  const dPod = sdCapsuleX(x, y + 0.037, az - 1.045, -0.94, -0.53, 0.016, 0.010);
  if (dPod < d) {
    d = dPod;
    hitMatId = M_TIP_POD;
  }

  // 7. Sculpted teardrop stealth canopy + subtle coaming sill & aft bow arch
  if (x > 0.28 && x < 1.08 && y > -0.05 && y < 0.25 && az < 0.18) {
    const dCanopy = sdEllipsoid(x - 0.68, y - 0.068, z, 0.275, 0.080, 0.066);
    const dCoaming = Math.max(
      sdEllipsoid(x - 0.67, y - 0.058, z, 0.295, 0.068, 0.074),
      y - 0.082,
    );
    if (dCoaming < d) {
      d = dCoaming;
      hitMatId = M_CANOPY_FRAME;
    }
    if (dCanopy < d) {
      d = dCanopy;
      // Sleek aft canopy bow frame strip
      const bowDist = Math.abs(x - 0.565 + y * 0.42);
      hitMatId = bowDist < 0.012 ? M_CANOPY_FRAME : M_CANOPY;
    }
  }

  // 8. Sculpted twin 12-petal serrated thrust-vectoring exhaust nozzles (ENG 2X)
  if (x < -0.78 && x > -1.30 && az < 0.26 && Math.abs(y) < 0.20) {
    const nz = az - 0.088;
    const ny = y + 0.004;
    const nr = Math.hypot(ny, nz);
    const ang = atan2(ny, nz);
    const petals = 0.0032 * cos(ang * 12);
    const uNoz = cl01((-0.92 - x) / 0.22);
    const rOuter = mix(0.070, 0.054, uNoz) + petals * sstep(0.25, 0.9, uNoz);
    const rInner = mix(0.044, 0.046, uNoz);
    const dNozSolid = Math.max(nr - rOuter, Math.abs(x + 1.03) - 0.105);
    const dNozHole = Math.max(nr - rInner, x + 0.96);
    const dNoz = Math.max(dNozSolid, -dNozHole);
    if (dNoz < d) {
      d = dNoz;
      hitMatId = M_NOZZLE_OUTER;
    }
    // Glowing deep recessed afterburner flameholder ring inside the nozzle throat
    const dFlame = Math.max(nr - 0.045, Math.abs(x + 0.955) - 0.018);
    if (dFlame < d) {
      d = dFlame;
      hitMatId = M_NOZZLE_CORE;
    }
  }

  return d;
}

// Evaluate aircraft surface albedo + subtle panel/elevon micro-detail (used by both base_tone and print)
function sampleAircraftAlbedo(
  x: number,
  y: number,
  z: number,
  id: number,
  out: Float32Array,
): { seamDark: number; rough: number } {
  const az = Math.abs(z);
  let r = 0.30;
  let g = 0.35;
  let b = 0.43;
  let seamDark = 0;
  let rough = 0.38;

  if (id === M_DARK_CARBON) {
    r = 0.14;
    g = 0.18;
    b = 0.25;
    rough = 0.46;
  } else if (id === M_CANOPY) {
    r = 0.09;
    g = 0.20;
    b = 0.28;
    rough = 0.08;
  } else if (id === M_CANOPY_FRAME) {
    r = 0.12;
    g = 0.16;
    b = 0.23;
    rough = 0.30;
  } else if (id === M_INTAKE_DARK) {
    r = 0.035;
    g = 0.045;
    b = 0.065;
    rough = 0.78;
  } else if (id === M_NOZZLE_OUTER) {
    const ang = atan2(y + 0.004, az - 0.088);
    const flute = 0.5 + 0.5 * cos(ang * 12);
    r = mix(0.11, 0.22, flute);
    g = mix(0.13, 0.24, flute);
    b = mix(0.18, 0.30, flute);
    rough = 0.24;
  } else if (id === M_NOZZLE_CORE) {
    const nr = Math.hypot(y + 0.004, az - 0.088);
    const ring = sstep(0.016, 0.036, nr) * sstep(0.046, 0.030, nr);
    const hot = cl01(0.55 + 0.45 * (1 - nr / 0.045) + 0.35 * ring);
    r = mix(RED[0], BONE[0], hot);
    g = mix(RED[1], BONE[1], hot);
    b = mix(RED[2], BONE[2], hot);
    rough = 0.05;
  } else if (id === M_TIP_POD) {
    const strobe = x > -0.59 ? 1 : 0;
    if (strobe) {
      const col = z >= 0 ? CYAN : RED;
      r = col[0];
      g = col[1];
      b = col[2];
    } else {
      r = 0.18;
      g = 0.22;
      b = 0.30;
    }
    rough = 0.26;
  } else {
    // M_FUSELAGE: layered stealth radar-absorbent slate tone + sawtooth panels + markings
    // Two-tone stealth disruptive camo facet slightly darker on nose radome & dorsal spine
    const noseCone = sstep(1.06, 1.12, x);
    if (noseCone > 0.01) {
      r = mix(r, 0.20, noseCone);
      g = mix(g, 0.25, noseCone);
      b = mix(b, 0.33, noseCone);
    }

    // Subtle stealth sawtooth panel seams & elevon hinge lines
    const saw = Math.abs(frac(az * 7.5 + x * 0.55) - 0.5) * 0.045;
    const pxGrid = Math.abs(frac((x + saw) * 4.6) - 0.5);
    const pzGrid = Math.abs(frac(az * 5.2 + x * 0.48) - 0.5);
    const onWing = Math.abs(y + 0.014 + 0.022 * az) < 0.055 && az > 0.18 && x < 0.42;
    const elevonHinge = onWing && Math.abs(x + 0.72 + az * 0.10) < 0.012;
    const elevonSplit = onWing && x < -0.70 && Math.abs(az - 0.56) < 0.010;
    if (pxGrid > 0.478 || pzGrid > 0.478 || elevonHinge || elevonSplit) {
      seamDark = elevonHinge || elevonSplit ? 0.52 : 0.32;
      r *= 1 - seamDark;
      g *= 1 - seamDark;
      b *= 1 - seamDark;
    }

    // Tactical wingtip vermilion chevrons (canonical #FF3B2F)
    if (onWing && az > 0.62 && az < 0.96 && x < -0.18 && x > -0.82) {
      const chev = frac((az - x * 0.58) * 3.1);
      if (chev < 0.21) {
        r = RED[0] * 0.92;
        g = RED[1] * 0.92;
        b = RED[2] * 0.92;
        rough = 0.34;
      }
    }

    // Crisp bone-white squadron stripe along mid-wing + dorsal intake warning hash
    if (onWing && Math.abs(az - 0.44) < 0.028 && x < 0.08 && x > -0.78) {
      r = BONE[0] * 0.88;
      g = BONE[1] * 0.88;
      b = BONE[2] * 0.88;
    }
    // Forward dorsal fuselage tactical registration chevron near canopy
    if (y > 0.02 && az > 0.075 && az < 0.145 && x > 0.24 && x < 0.40) {
      const band = Math.abs((x - 0.32) - (az - 0.10) * 0.9);
      if (band < 0.018) {
        r = BONE[0] * 0.86;
        g = BONE[1] * 0.86;
        b = BONE[2] * 0.86;
      }
    }

    // Canted twin vertical stabilizer vermilion fin caps + thin bone band
    const fyy = (y - 0.032) * FIN_CA + (az - 0.165) * FIN_SA;
    if (az > 0.12 && x < -0.52 && fyy > 0.29) {
      if (fyy > 0.345) {
        r = RED[0] * 0.95;
        g = RED[1] * 0.95;
        b = RED[2] * 0.95;
      } else if (fyy > 0.320) {
        r = BONE[0] * 0.90;
        g = BONE[1] * 0.90;
        b = BONE[2] * 0.90;
      }
    }
  }

  out[0] = r;
  out[1] = g;
  out[2] = b;
  return { seamDark, rough };
}

// ============================================================================
// 3. ATMOSPHERIC NIGHT PLANETARY TERMINATOR BACKDROP
// ============================================================================
interface PlanetSample {
  r: number;
  g: number;
  b: number;
  onPlanet: boolean;
  limbGlow: number;
  nx: number;
  ny: number;
  nz: number;
  baseR: number;
  baseG: number;
  baseB: number;
}

function samplePlanetBackdrop(rx: number, ry: number, out: PlanetSample): void {
  const dxp = (rx - PCX_REF) / PR_REF;
  const dyp = (ry - PCY_REF) / PR_REF;
  const rp2 = dxp * dxp + dyp * dyp;
  const rp = Math.sqrt(rp2);

  if (rp < 1.0) {
    const nz = Math.sqrt(Math.max(0, 1 - rp2));
    const nx = dxp;
    const ny = -dyp;

    // Grazing orbital sunrise just behind the upper-right planetary limb
    const sun = ny * 0.33 - nx * 0.08 - nz * 0.94;
    const day = sstep(-0.07, 0.21, sun);
    const twilight = sstep(-0.18, 0.02, sun) * (1 - day * 0.65);

    // Spherical longitude/latitude for cloud bands & coastal city lights
    const ct = cos(0.46);
    const st = sin(0.46);
    const sy = ny * ct + nz * st;
    const sz = -ny * st + nz * ct;
    const lon = atan2(nx, sz);
    const lat = atan2(sy, Math.hypot(nx, sz));

    // Multi-octave swirling high-altitude cloud deck illuminated along the terminator
    const warp = fbm2(lon * 9.5 + 2.1, lat * 11.0 - 1.4);
    const cloud = fbm2(lon * 14.0 + warp * 2.2, lat * 18.0 - warp * 1.4);
    const cloudMask = sstep(0.42, 0.74, cloud);

    // Crisp atmospheric limb scattering + inner blue-cyan horizon band
    const depthIn = (1 - rp) * PR_REF;
    const limbTight = exp(-depthIn * 0.095);
    const limbMid = exp(-depthIn * 0.024);
    const nightShade = 0.28 + 0.72 * nz;

    // Base surface colors (deep orbital ocean/night navy -> sunlit bone cloud crests)
    const surfR = VOID[0] * 0.45 + NAVY[0] * (0.48 + 0.35 * cloudMask) * nightShade;
    const surfG = VOID[1] * 0.45 + NAVY[1] * (0.50 + 0.38 * cloudMask) * nightShade;
    const surfB = VOID[2] * 0.45 + NAVY[2] * (0.56 + 0.44 * cloudMask) * nightShade;

    out.baseR = cl01(surfR + BONE[0] * day * (0.35 + 0.45 * cloudMask));
    out.baseG = cl01(surfG + BONE[1] * day * (0.35 + 0.45 * cloudMask));
    out.baseB = cl01(surfB + BONE[2] * day * (0.35 + 0.45 * cloudMask));

    // Clustered night-side metro/coastal city lights (coherent clusters, never random noise!)
    const coast = fbm2(lon * 16.0 - 4.2, lat * 16.0 + 3.1);
    const metro = sstep(0.62, 0.78, coast) * (1 - day) * sstep(0.06, 0.22, nz);
    const cityCell = hash2(Math.floor(lon * 260), Math.floor(lat * 260));
    const city = metro > 0.05 && cityCell > 0.92 ? (cityCell - 0.92) / 0.08 * metro : 0;

    // Terminator scattering: bone sunlit crest + electric cyan Rayleigh twilight + subtle horizon haze
    const dayLit = day * (0.42 + 0.56 * cloudMask);
    const scat = limbTight * (0.42 + 0.72 * day + 0.30 * twilight) + limbMid * (0.14 + 0.22 * twilight);

    out.r = surfR + BONE[0] * (dayLit * 0.72 + city * 0.65) + CYAN[0] * scat;
    out.g = surfG + BONE[1] * (dayLit * 0.72 + city * 0.58) + CYAN[1] * scat;
    out.b = surfB + BONE[2] * (dayLit * 0.72 + city * 0.48) + CYAN[2] * scat;
    out.onPlanet = true;
    out.limbGlow = cl01(limbTight + day * 0.65);
    out.nx = nx;
    out.ny = ny;
    out.nz = nz;
  } else {
    // Exosphere Rayleigh glow fading cleanly into pure #07080C void
    const distOut = (rp - 1.0) * PR_REF;
    const gTight = exp(-distOut * 0.105) * 0.88;
    const gWide = exp(-distOut * 0.024) * 0.16;
    const g = gTight + gWide;
    out.r = VOID[0] + CYAN[0] * g + BONE[0] * (gTight * gTight * 0.34);
    out.g = VOID[1] + CYAN[1] * g + BONE[1] * (gTight * gTight * 0.34);
    out.b = VOID[2] + CYAN[2] * g + BONE[2] * (gTight * gTight * 0.34);
    out.baseR = VOID[0];
    out.baseG = VOID[1];
    out.baseB = VOID[2];
    out.onPlanet = false;
    out.limbGlow = cl01(gTight * 1.15);
    out.nx = 0;
    out.ny = 0;
    out.nz = 1;
  }
}

// ============================================================================
// 4. CRISP 4x5 TACTICAL PIXEL FONT (ZERO-BLOAT TELEMETRY TYPOGRAPHY)
// ============================================================================
const FONT: Readonly<Record<string, string>> = {
  ' ': '00000',
  '.': '00004',
  ':': '04040',
  '-': '00e00',
  '/': '12448',
  '>': '84248',
  '<': '24842',
  '[': 'c888c',
  ']': '62226',
  '+': '04e40',
  x: '0a4a0',
  '#': 'afafa',
  '%': 'c2483',
  '=': '0e0e0',
  '|': '44444',
  '0': '6bb96',
  '1': '4c44e',
  '2': 'e168f',
  '3': 'e161e',
  '4': 'aaaf2',
  '5': 'f8e1e',
  '6': '68e96',
  '7': 'f1244',
  '8': '69696',
  '9': '69716',
  A: '69f99',
  B: 'e9e9e',
  C: '78887',
  D: 'e999e',
  E: 'f8e8f',
  F: 'f8e88',
  G: '78b97',
  H: '99f99',
  I: 'e444e',
  J: '222a4',
  K: '9ac99',
  L: '8888f',
  M: '9ff99',
  N: '9dfb9',
  O: '69996',
  P: 'e9e88',
  Q: '699b7',
  R: 'e9ea9',
  S: '7861e',
  T: 'e4444',
  U: '99996',
  V: '99966',
  W: '99ff9',
  X: '99699',
  Y: '99644',
  Z: 'f248f',
};

// ============================================================================
// 5. GLASS-BOX PASS PEEL RENDERER (base_tone / normals_shadow / geometry)
// ============================================================================
function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const out = new Uint8Array(W * H * 4);
  const isBase = passPeel === 'base_tone';
  const isNorm = passPeel === 'normals_shadow';
  const isGeom = passPeel === 'geometry';

  const nPx = W * H;
  const invZ = isGeom ? new Float32Array(nPx) : null;
  const clay = isGeom ? new Float32Array(nPx) : null;
  const matArr = isGeom ? new Float32Array(nPx) : null;
  const gNx = isGeom ? new Float32Array(nPx) : null;
  const gNy = isGeom ? new Float32Array(nPx) : null;
  const gNz = isGeom ? new Float32Array(nPx) : null;

  const BC_AIR: V3 = [0.16, 0.06, 0];
  const BR_AIR = 1.62;
  const albTmp = new Float32Array(3);
  const planet: PlanetSample = {
    r: 0, g: 0, b: 0, onPlanet: false, limbGlow: 0, nx: 0, ny: 0, nz: 1, baseR: 0, baseG: 0, baseB: 0,
  };

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const idx = py * W + px;
      const o4 = idx * 4;

      samplePlanetBackdrop(rx, ry, planet);

      const rd = unit3(
        ((rx - REF_W * 0.5) / (REF_H * 0.5)) * FOV_K,
        (-(ry - REF_H * 0.5) / (REF_H * 0.5)) * FOV_K,
        1,
      );
      const ld = toLocalDir(rd);
      const ox = L_RO[0] - BC_AIR[0];
      const oy = L_RO[1] - BC_AIR[1];
      const oz = L_RO[2] - BC_AIR[2];
      const b = ox * ld[0] + oy * ld[1] + oz * ld[2];
      const disc = b * b - (ox * ox + oy * oy + oz * oz - BR_AIR * BR_AIR);

      let hit = -1;
      let id = M_VOID;
      if (disc > 0) {
        const sdisc = Math.sqrt(disc);
        const t0 = Math.max(-b - sdisc, 0);
        const t1 = -b + sdisc;
        let t = t0;
        for (let s = 0; s < 120 && t < t1; s++) {
          const d = mapAircraft(L_RO[0] + ld[0] * t, L_RO[1] + ld[1] * t, L_RO[2] + ld[2] * t);
          if (d < 0.0012) {
            hit = t;
            id = hitMatId;
            break;
          }
          t += Math.max(d * 0.82, 0.0022);
        }
      }

      if (hit > 0) {
        const x = L_RO[0] + ld[0] * hit;
        const y = L_RO[1] + ld[1] * hit;
        const z = L_RO[2] + ld[2] * hit;

        if (isBase) {
          sampleAircraftAlbedo(x, y, z, id, albTmp);
          out[o4] = cl(Math.round(albTmp[0] * 255), 0, 255);
          out[o4 + 1] = cl(Math.round(albTmp[1] * 255), 0, 255);
          out[o4 + 2] = cl(Math.round(albTmp[2] * 255), 0, 255);
          out[o4 + 3] = 255;
        } else {
          const e = 0.0014;
          const a1 = mapAircraft(x + e, y - e, z - e);
          const a2 = mapAircraft(x - e, y - e, z + e);
          const a3 = mapAircraft(x - e, y + e, z - e);
          const a4 = mapAircraft(x + e, y + e, z + e);
          const n = unit3(a1 - a2 - a3 + a4, -a1 - a2 + a3 + a4, -a1 + a2 - a3 + a4);
          // Transform local normal back to world space for intuitive RGB normals
          const wx = F[0] * n[0] + U[0] * n[1] + S[0] * n[2];
          const wy = F[1] * n[0] + U[1] * n[1] + S[1] * n[2];
          const wz = F[2] * n[0] + U[2] * n[1] + S[2] * n[2];

          const ndl = Math.max(0, dot3(n, L_SUN));
          let sh = 1;
          if (ndl > 0.01) {
            let st = 0.012;
            for (let k = 0; k < 22 && st < 1.3; k++) {
              const h = mapAircraft(
                x + n[0] * 0.003 + L_SUN[0] * st,
                y + n[1] * 0.003 + L_SUN[1] * st,
                z + n[2] * 0.003 + L_SUN[2] * st,
              );
              sh = Math.min(sh, cl01((10 * h) / st));
              if (sh < 0.03) break;
              st += Math.max(h, 0.010);
            }
          }
          let ao = 1;
          for (let k = 1; k <= 3; k++) {
            const hh = 0.022 * k;
            ao -= (hh - mapAircraft(x + n[0] * hh, y + n[1] * hh, z + n[2] * hh)) * (2.1 / k);
          }
          ao = cl01(ao);

          if (isNorm) {
            const shMod = (0.48 + 0.52 * (0.25 + 0.75 * ndl * sh)) * (0.55 + 0.45 * ao);
            out[o4] = cl(Math.round((wx * 0.5 + 0.5) * shMod * 255), 0, 255);
            out[o4 + 1] = cl(Math.round((wy * 0.5 + 0.5) * shMod * 255), 0, 255);
            out[o4 + 2] = cl(Math.round((-wz * 0.5 + 0.5) * shMod * 255), 0, 255);
            out[o4 + 3] = 255;
          } else {
            const ndE = cl01(dot3(n, L_EARTH));
            const ndR = cl01(dot3(n, L_RIM));
            const fr = 1 - Math.abs(dot3(n, ld));
            invZ![idx] = 1 / Math.max(0.4, hit);
            clay![idx] = cl01((0.16 + 0.68 * ndl * sh + 0.16 * ndE + 0.18 * ndR + 0.24 * fr * fr) * (0.52 + 0.48 * ao));
            matArr![idx] = id;
            gNx![idx] = wx;
            gNy![idx] = wy;
            gNz![idx] = -wz;
          }
        }
      } else if (isBase) {
        out[o4] = cl(Math.round(planet.baseR * 255), 0, 255);
        out[o4 + 1] = cl(Math.round(planet.baseG * 255), 0, 255);
        out[o4 + 2] = cl(Math.round(planet.baseB * 255), 0, 255);
        out[o4 + 3] = 255;
      } else if (isNorm) {
        if (planet.onPlanet) {
          const m = 0.28 + 0.42 * planet.limbGlow;
          out[o4] = cl(Math.round((planet.nx * 0.5 + 0.5) * m * 255), 0, 255);
          out[o4 + 1] = cl(Math.round((planet.ny * 0.5 + 0.5) * m * 255), 0, 255);
          out[o4 + 2] = cl(Math.round((planet.nz * 0.5 + 0.5) * m * 255), 0, 255);
          out[o4 + 3] = 255;
        } else {
          out[o4] = 10;
          out[o4 + 1] = 13;
          out[o4 + 2] = 22;
          out[o4 + 3] = 255;
        }
      } else {
        invZ![idx] = planet.onPlanet ? 0.04 : 0;
        clay![idx] = planet.onPlanet ? 0.08 + 0.24 * planet.limbGlow : 0.03;
        matArr![idx] = planet.onPlanet ? 9 : 0;
        gNx![idx] = planet.nx;
        gNy![idx] = planet.ny;
        gNz![idx] = planet.nz;
      }
    }
  }

  if (isGeom) {
    const at = (arr: Float32Array, x: number, y: number): number =>
      arr[cl(y, 0, H - 1) * W + cl(x, 0, W - 1)];
    for (let y = 0; y < H; y++) {
      const ry = view.oy + (y + 0.5) * view.s;
      for (let x = 0; x < W; x++) {
        const rx = view.ox + (x + 0.5) * view.s;
        const idx = y * W + x;
        let sxx = 0;
        let syy = 0;
        const acc = (arr: Float32Array, wgt: number): void => {
          const gx = (at(arr, x + 1, y - 1) + 2 * at(arr, x + 1, y) + at(arr, x + 1, y + 1)
            - at(arr, x - 1, y - 1) - 2 * at(arr, x - 1, y) - at(arr, x - 1, y + 1)) * wgt;
          const gy = (at(arr, x - 1, y + 1) + 2 * at(arr, x, y + 1) + at(arr, x + 1, y + 1)
            - at(arr, x - 1, y - 1) - 2 * at(arr, x, y - 1) - at(arr, x + 1, y - 1)) * wgt;
          sxx += gx * gx;
          syy += gy * gy;
        };
        acc(invZ!, 12.0);
        acc(gNx!, 0.55);
        acc(gNy!, 0.55);
        acc(gNz!, 0.55);
        acc(matArr!, 0.45);
        const edge = sstep(0.95, 2.65, Math.sqrt(sxx + syy));
        const c = clay![idx];
        // Subtle 16-ref-px blueprint registration grid on empty backdrop
        const gx = Math.abs(frac(rx / 16) - 0.5);
        const gy = Math.abs(frac(ry / 16) - 0.5);
        const grid = matArr![idx] === 0 && (gx > 0.47 || gy > 0.47) ? 0.07 : 0;
        const br = mix(10, 232, c) + grid * 24;
        const bg = mix(13, 238, c) + grid * 76;
        const bb = mix(20, 244, c) + grid * 96;
        const o4 = idx * 4;
        out[o4] = cl(Math.round(mix(br, CYAN[0] * 255, edge * 0.65)), 0, 255);
        out[o4 + 1] = cl(Math.round(mix(bg, CYAN[1] * 255, edge * 0.65)), 0, 255);
        out[o4 + 2] = cl(Math.round(mix(bb, CYAN[2] * 255, edge * 0.65)), 0, 255);
        out[o4 + 3] = 255;
      }
    }
  }

  return out;
}

// ============================================================================
// 6. FULL v14 4-PASS QUADTREE TARGET RETICLES RENDERER
// ============================================================================
function renderC12(W = REF_W, H = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const passPeel = opts.passPeel ?? 'print';
  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const showHud = opts.hud !== false;
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);
  const view: ShowcaseView = showcaseView(W, H, opts, REF_W, REF_H);
  const invS = 1 / Math.max(1e-4, view.s);

  const refToPxX = (rx: number): number => (rx - view.ox) * invS - 0.5;
  const refToPxY = (ry: number): number => (ry - view.oy) * invS - 0.5;

  const N = W * H;
  const img = new Float32Array(N * 3);
  const obj = new Float32Array(N); // 1.0 = solid aircraft surface
  const plumeMask = new Float32Array(N); // volumetric plume presence
  const vap = new Float32Array(N); // sculpted Prandtl-Glauert vapor collar density
  const vapRim = new Float32Array(N); // crisp front shock-edge glow
  const edgeSig = new Float32Array(N); // high-contrast structural detail signal for quadtree

  // Tight bounding spheres: airframe vs. full volumetric plume + vapor volume
  const BC_AIR: V3 = [0.16, 0.06, 0.0];
  const BR_AIR = 1.62;
  const BC_VOL: V3 = [-1.05, 0.0, 0.0];
  const BR_VOL = 1.72;

  const albTmp = new Float32Array(3);
  const planet: PlanetSample = {
    r: 0, g: 0, b: 0, onPlanet: false, limbGlow: 0, nx: 0, ny: 0, nz: 1, baseR: 0, baseG: 0, baseB: 0,
  };

  // PASS 1 & PASS 2: 3D Stealth Interceptor + Orbital Terminator + Volumetric Plume & Vapor Collar
  const plumeBoost = 1.0 + 0.35 * subBass + 0.25 * transient;
  const plumeLen = 1.62 + 0.30 * subBass;

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      const i = py * W + px;

      samplePlanetBackdrop(rx, ry, planet);
      let cr = planet.r;
      let cg = planet.g;
      let cb = planet.b;
      edgeSig[i] = planet.limbGlow * 0.55;

      // Primary ray in aircraft local space
      const rd = unit3(
        ((rx - REF_W * 0.5) / (REF_H * 0.5)) * FOV_K,
        (-(ry - REF_H * 0.5) / (REF_H * 0.5)) * FOV_K,
        1,
      );
      const ld = toLocalDir(rd);

      // Intersect tight airframe bounding sphere
      const ox = L_RO[0] - BC_AIR[0];
      const oy = L_RO[1] - BC_AIR[1];
      const oz = L_RO[2] - BC_AIR[2];
      const bAir = ox * ld[0] + oy * ld[1] + oz * ld[2];
      const discAir = bAir * bAir - (ox * ox + oy * oy + oz * oz - BR_AIR * BR_AIR);

      let hit = -1;
      let id = M_VOID;
      if (discAir > 0) {
        const sdisc = Math.sqrt(discAir);
        let t = Math.max(-bAir - sdisc, 0);
        const t1 = -bAir + sdisc;
        for (let s = 0; s < 136 && t < t1; s++) {
          const d = mapAircraft(L_RO[0] + ld[0] * t, L_RO[1] + ld[1] * t, L_RO[2] + ld[2] * t);
          if (d < 0.0011) {
            hit = t;
            id = hitMatId;
            break;
          }
          t += Math.max(d * 0.80, 0.0020);
        }
      }

      if (hit > 0) {
        const x = L_RO[0] + ld[0] * hit;
        const y = L_RO[1] + ld[1] * hit;
        const z = L_RO[2] + ld[2] * hit;
        const e = 0.0014;
        const a1 = mapAircraft(x + e, y - e, z - e);
        const a2 = mapAircraft(x - e, y - e, z + e);
        const a3 = mapAircraft(x - e, y + e, z - e);
        const a4 = mapAircraft(x + e, y + e, z + e);
        const n = unit3(a1 - a2 - a3 + a4, -a1 - a2 + a3 + a4, -a1 + a2 - a3 + a4);

        const ndl = Math.max(0, dot3(n, L_SUN));
        let sh = 1;
        if (ndl > 0.01) {
          let st = 0.010;
          for (let k = 0; k < 26 && st < 1.5; k++) {
            const h = mapAircraft(
              x + n[0] * 0.003 + L_SUN[0] * st,
              y + n[1] * 0.003 + L_SUN[1] * st,
              z + n[2] * 0.003 + L_SUN[2] * st,
            );
            sh = Math.min(sh, cl01((11 * h) / st));
            if (sh < 0.02) break;
            st += Math.max(h, 0.0085);
          }
        }

        let ao = 1;
        for (let k = 1; k <= 4; k++) {
          const hh = 0.020 * k;
          ao -= (hh - mapAircraft(x + n[0] * hh, y + n[1] * hh, z + n[2] * hh)) * (2.2 / k);
        }
        ao = cl01(ao);

        const { seamDark, rough } = sampleAircraftAlbedo(x, y, z, id, albTmp);
        const hv = unit3(L_SUN[0] - ld[0], L_SUN[1] - ld[1], L_SUN[2] - ld[2]);
        const specPow = id === M_CANOPY ? 72 : id === M_NOZZLE_OUTER ? 40 : 28;
        const spec = powPos(cl01(dot3(n, hv)), specPow) * (1.15 - rough * 0.65);

        const fr = cl01(1 - Math.abs(dot3(n, ld)));
        const fres = fr * fr * fr;
        const ndE = cl01(dot3(n, L_EARTH));
        const ndR = cl01(dot3(n, L_RIM));

        if (id === M_NOZZLE_CORE) {
          // Incandescent recessed flameholder throat
          cr = albTmp[0] * 1.45 * plumeBoost;
          cg = albTmp[1] * 1.35 * plumeBoost;
          cb = albTmp[2] * 1.25 * plumeBoost;
          edgeSig[i] = 1.0;
        } else if (id === M_CANOPY) {
          // Sleek dark stealth glass: mirrors cyan planetary limb + blazing bone ridge glint + subtle interior HUD glow
          const refl = cl01(0.55 - 0.55 * dot3(n, L_EARTH));
          const hudGlow = sstep(0.72, 0.88, x) * sstep(0.06, 0.11, y) * (1 - Math.abs(z) * 14);
          const innerHud = Math.max(0, hudGlow) * 0.45;
          cr = NAVY[0] * 0.42 + CYAN[0] * (0.14 + 0.72 * fres + 0.26 * refl + innerHud) + BONE[0] * spec * 3.1;
          cg = NAVY[1] * 0.48 + CYAN[1] * (0.14 + 0.72 * fres + 0.26 * refl + innerHud) + BONE[1] * spec * 3.1;
          cb = NAVY[2] * 0.60 + CYAN[2] * (0.14 + 0.72 * fres + 0.26 * refl + innerHud) + BONE[2] * spec * 3.1;
          edgeSig[i] = 0.94;
        } else if (id === M_INTAKE_DARK) {
          cr = VOID[0] * 0.85 + CYAN[0] * 0.04 * ndE;
          cg = VOID[1] * 0.85 + CYAN[1] * 0.04 * ndE;
          cb = VOID[2] * 0.85 + CYAN[2] * 0.04 * ndE;
          edgeSig[i] = 0.85;
        } else {
          // Crisp 3-point orbital aerospace PBR lighting:
          // Bone-warm orbital sunlight + cool cyan planetary earthshine + razor back-rim separation + nozzle glow bounce
          const lit = (0.11 + 1.18 * ndl * sh) * (0.50 + 0.50 * ao);
          const earthBounce = (0.30 * ndE + 0.16 * ndR) * ao + 0.66 * fres;
          // Subtle warm crimson afterburner bounce on aft tail fins & nozzle shrouds
          const aftBounce = sstep(-0.70, -1.04, x) * cl01(1 - Math.abs(z) * 3.0) * (0.28 + 0.25 * subBass);
          const nozGlow = id === M_NOZZLE_OUTER ? sstep(-1.05, -1.135, x) * 0.65 : 0;

          cr = albTmp[0] * lit * (0.86 + 0.14 * BONE[0]) + CYAN[0] * earthBounce + BONE[0] * spec * sh * 1.35 + RED[0] * (aftBounce * 0.36 + nozGlow);
          cg = albTmp[1] * lit * (0.86 + 0.14 * BONE[1]) + CYAN[1] * earthBounce + BONE[1] * spec * sh * 1.35 + RED[1] * (aftBounce * 0.28 + nozGlow * 0.55);
          cb = albTmp[2] * lit * (0.86 + 0.14 * BONE[2]) + CYAN[2] * earthBounce + BONE[2] * spec * sh * 1.35 + RED[2] * (aftBounce * 0.22 + nozGlow * 0.35);

          // Highlight wingtip nav strobes
          if (id === M_TIP_POD && x > -0.59) {
            cr = albTmp[0] * 1.4;
            cg = albTmp[1] * 1.4;
            cb = albTmp[2] * 1.4;
          }
          edgeSig[i] = cl01(0.32 + seamDark * 0.75 + fres * 0.55 + spec * 0.60);
        }

        obj[i] = 1;
      }

      // PASS 2: Volumetric Mach-Diamond Afterburner Plume + Sculpted Prandtl-Glauert Vapor Collar + Wingtip Vortices
      const vx = L_RO[0] - BC_VOL[0];
      const vy = L_RO[1] - BC_VOL[1];
      const vz = L_RO[2] - BC_VOL[2];
      const vb = vx * ld[0] + vy * ld[1] + vz * ld[2];
      const vdisc = vb * vb - (vx * vx + vy * vy + vz * vz - BR_VOL * BR_VOL);

      if (vdisc > 0) {
        const sv = Math.sqrt(vdisc);
        const vs = Math.max(-vb - sv, 0);
        const ve = Math.min(-vb + sv, hit > 0 ? hit : 1e9);
        if (ve > vs) {
          const steps = 88;
          const dt = (ve - vs) / steps;
          const jit = hash2(px, py * 11 + 5);
          let er = 0;
          let eg = 0;
          let eb = 0;
          let va = 0;
          let vr = 0;

          for (let s = 0; s < steps; s++) {
            const tt = vs + (s + jit) * dt;
            const x = L_RO[0] + ld[0] * tt;
            const y = L_RO[1] + ld[1] * tt;
            const z = L_RO[2] + ld[2] * tt;
            const az = Math.abs(z);

            // 2A. Twin Supersonic Mach-Diamond Afterburner Plumes (5 blazing incandescent shock nodes!)
            if (x < -1.09 && x > -1.09 - plumeLen) {
              const u = -1.09 - x;
              const phase = u * 16.5;
              const dm = 0.5 + 0.5 * cos(phase);
              const diamond = dm * dm * dm;
              const rr = (0.046 + 0.025 * u) * (0.78 + 0.26 * cos(phase));
              const dy = y + 0.004;
              const dz = az - 0.088;
              const q = (dy * dy + dz * dz) / (rr * rr);

              if (q < 9.5) {
                const axial = exp(-u * 1.18) * sstep(plumeLen, plumeLen * 0.52, u);
                const core = exp(-q * 2.25) * axial * (0.42 + 1.45 * diamond * exp(-u * 0.52));
                const hot = cl01(exp(-u * 2.2) * 0.92 + diamond * exp(-u * 0.85) * 0.85) * exp(-q * 0.85);
                const crimsonEnv = exp(-q * 0.95) * exp(-u * 1.45) * 0.48;
                const shear = exp(-Math.abs(q - 2.0) * 1.4) * exp(-u * 2.8) * 0.36;
                const w = core * dt * 24.5 * plumeBoost;
                const wc = crimsonEnv * dt * 13.5 * plumeBoost;

                er += w * mix(RED[0], BONE[0], hot) + wc * RED[0] * 1.25 + shear * dt * 6.5 * CYAN[0];
                eg += w * mix(RED[1], BONE[1], hot) + wc * RED[1] * 0.65 + shear * dt * 6.5 * CYAN[1];
                eb += w * mix(RED[2], BONE[2], hot) + wc * RED[2] * 0.45 + shear * dt * 6.5 * CYAN[2];
              }
            }

            // 2B. Sculpted Prandtl-Glauert Transonic Vapor Collar (swept curved shock cone framing mid-waist!)
            // Leaves nose, canopy, canards, intakes, forward wings, and twin nozzles 100% crisp and clear!
            if (x > -0.58 && x < -0.06) {
              const uCone = (-0.06 - x) / 0.52; // 0 at leading shock lip, 1 at soft trailing mist edge
              const Rcone = 0.23 + 0.52 * powPos(uCone, 0.82);
              const rad = Math.hypot(y * 1.10, z);
              const shellThick = 0.022 + 0.036 * uCone;
              const sh = (rad - Rcone) / shellThick;
              if (Math.abs(sh) < 3.2) {
                const ang = atan2(y, z);
                const streak = 0.58 + 0.42 * sin(ang * 11 + x * 26) * sin(ang * 5 - x * 13);
                // Smooth leading onset & silky feathered tail fade (zero hard cutoff edge in black space!)
                const env = sstep(0.0, 0.14, uCone) * sstep(1.0, 0.18, uCone) * sstep(0.84, 0.42, rad);
                const g = exp(-sh * sh) * env * streak * dt * 11.2;
                va += g;
                // Luminous aerodynamic shock rim along the leading cone arc
                vr += exp(-sh * sh * 2.0) * sstep(0.0, 0.10, uCone) * sstep(0.42, 0.10, uCone) * sstep(0.78, 0.36, rad) * dt * 16.5;
              }
            }

            // 2C. Fine Wingtip Condensation Vortex Filaments streaming back from WTIP-L & WTIP-R
            if (x < -0.82 && x > -2.18 && az > 0.94 && az < 1.18) {
              const uv = -0.82 - x;
              const dy = y + 0.038 + 0.015 * uv;
              const dz = az - (1.045 + 0.018 * uv);
              const r2 = dy * dy + dz * dz;
              if (r2 < 0.0020) {
                const vfil = exp(-r2 / 0.00034) * exp(-uv * 1.25) * dt * 10.5;
                vr += vfil * 0.65;
                va += vfil * 0.55;
              }
            }
          }

          cr += er;
          cg += eg;
          cb += eb;
          vap[i] = va;
          vapRim[i] = vr;
          const em = er + eg + eb;
          if (em > 0.08) {
            plumeMask[i] = cl01(em * 0.9);
            edgeSig[i] = Math.max(edgeSig[i], cl01(em * 0.85));
          }
        }
      }

      img[i * 3] = cr;
      img[i * 3 + 1] = cg;
      img[i * 3 + 2] = cb;
    }
  }

  // PASS 3: Reference-Space Adaptive Quadtree Mosaic (32 -> 16 -> 8 -> 4 ref-px)
  const lum = (i: number): number => img[i * 3] * 0.30 + img[i * 3 + 1] * 0.55 + img[i * 3 + 2] * 0.15;
  const out = new Float32Array(img);

  const rxMin = view.ox;
  const rxMax = view.ox + W * view.s;
  const ryMin = view.oy;
  const ryMax = view.oy + H * view.s;
  const qxStart = Math.floor(rxMin / 32) * 32;
  const qxEnd = Math.ceil(rxMax / 32) * 32;
  const qyStart = Math.floor(ryMin / 32) * 32;
  const qyEnd = Math.ceil(ryMax / 32) * 32;

  const TH: Readonly<Record<number, number>> = { 32: 0.044, 16: 0.086, 8: 0.155 };
  const leafCounts = [0, 0, 0, 0]; // [32, 16, 8, 4]
  const hot8: number[] = []; // [refCx, refCy, score, isOnAirframe]

  const quad = (rx0: number, ry0: number, sRef: number): void => {
    const px0 = Math.max(0, Math.floor((rx0 - view.ox) * invS));
    const py0 = Math.max(0, Math.floor((ry0 - view.oy) * invS));
    const px1 = Math.min(W, Math.ceil((rx0 + sRef - view.ox) * invS));
    const py1 = Math.min(H, Math.ceil((ry0 + sRef - view.oy) * invS));
    if (px0 >= px1 || py0 >= py1) return;

    let lo = 9;
    let hi = -9;
    let ob = 0;
    let pl = 0;
    let egMax = 0;
    let mr = 0;
    let mg = 0;
    let mb = 0;
    const n = (px1 - px0) * (py1 - py0);

    for (let y = py0; y < py1; y++) {
      const rowOff = y * W;
      for (let x = px0; x < px1; x++) {
        const i = rowOff + x;
        const l = lum(i);
        if (l < lo) lo = l;
        if (l > hi) hi = l;
        ob += obj[i];
        pl += plumeMask[i];
        if (edgeSig[i] > egMax) egMax = edgeSig[i];
        mr += img[i * 3];
        mg += img[i * 3 + 1];
        mb += img[i * 3 + 2];
      }
    }

    const cov = ob / n;
    const pCov = pl / n;
    const mixed = cov > 0.012 && cov < 0.988;
    const range = hi - lo;

    const shouldSplit =
      sRef > 4 &&
      (range > TH[sRef] ||
        (mixed && sRef >= 8) ||
        (cov >= 0.988 && sRef > 4 && (range > 0.055 || egMax > 0.28)) ||
        (pCov > 0.025 && sRef >= 8));

    if (shouldSplit) {
      if (sRef === 8) {
        const score = range * 1.15 + (mixed ? 0.34 : 0) + (pCov > 0.08 ? 0.18 : 0) + egMax * 0.14;
        hot8.push(rx0 + 4, ry0 + 4, score, mixed || cov > 0.1 ? 1 : 0);
      }
      const h = sRef >> 1;
      quad(rx0, ry0, h);
      quad(rx0 + h, ry0, h);
      quad(rx0, ry0 + h, h);
      quad(rx0 + h, ry0 + h, h);
      return;
    }

    const sizeIdx = sRef === 32 ? 0 : sRef === 16 ? 1 : sRef === 8 ? 2 : 3;
    leafCounts[sizeIdx]++;

    const empty = hi < 0.026 && cov === 0 && pCov === 0;
    if (empty) return; // Keep pure void untouched (Gate 10 restrained negative space!)

    const ar = mr / n;
    const ag = mg / n;
    const ab = mb / n;

    // v14 Readability Breakthrough:
    // - Strong graphic mosaic tiles across terminator, atmosphere & plume halo
    // - High-clarity 3D sculpted surface retention on SHRIKE-07's 4px cells with delicate sensor grout!
    const keep =
      cov > 0.55
        ? (sRef === 4 ? 0.80 : 0.48)
        : (pCov > 0.08)
          ? (sRef === 4 ? 0.78 : 0.36)
          : (cov > 0.012)
            ? (sRef === 4 ? 0.66 : 0.32)
            : (sRef === 4 ? 0.36 : sRef === 8 ? 0.22 : 0.13);

    const isHotBorder = sRef === 4 && (mixed || (pCov > 0.12 && pCov < 0.85));

    for (let y = py0; y < py1; y++) {
      const rowOff = y * W;
      const onTop = y === py0;
      for (let x = px0; x < px1; x++) {
        const i = rowOff + x;
        const o3 = i * 3;
        let r = ar + (img[o3] - ar) * keep;
        let g = ag + (img[o3 + 1] - ag) * keep;
        let b = ab + (img[o3 + 2] - ab) * keep;

        if (onTop || x === px0) {
          const hotCore = cl01((r + g + b - 1.6) * 0.7);
          if (cov > 0.55 && sRef === 4) {
            // Subtle crisp dark-navy sensor hairline over 3D interceptor (never muddies facets!)
            const gf = mix(0.84, 0.96, hotCore);
            r = r * gf + SLATE_LO[0] * (1 - gf);
            g = g * gf + SLATE_LO[1] * (1 - gf);
            b = b * gf + SLATE_LO[2] * (1 - gf);
          } else if (isHotBorder) {
            // Subtle cyan-tinted targeting grid edge hugging the silhouette
            const gf = mix(0.68, 0.92, hotCore);
            r = r * gf + CYAN[0] * 0.20 * (1 - gf);
            g = g * gf + CYAN[1] * 0.22 * (1 - gf);
            b = b * gf + CYAN[2] * 0.24 * (1 - gf);
          } else {
            // Bold architectural dark-navy grout on 32/16/8 planetary & atmosphere tiles
            const gf = sRef >= 16 ? 0.56 : sRef === 8 ? 0.52 : 0.68;
            r = r * gf + NAVY[0] * 0.26 * (1 - gf);
            g = g * gf + NAVY[1] * 0.28 * (1 - gf);
            b = b * gf + NAVY[2] * 0.34 * (1 - gf);
          }
        }

        out[o3] = r;
        out[o3 + 1] = g;
        out[o3 + 2] = b;
      }
    }
  };

  for (let ry = qyStart; ry < qyEnd; ry += 32) {
    for (let rx = qxStart; rx < qxEnd; rx += 32) {
      quad(rx, ry, 32);
    }
  }
  img.set(out);

  // ---- Resolution-aware tactical vector drawing helpers ----
  const put = (x: number, y: number, col: C3, a = 1): void => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H || a <= 0) return;
    const i = (iy * W + ix) * 3;
    img[i] += (col[0] - img[i]) * a;
    img[i + 1] += (col[1] - img[i + 1]) * a;
    img[i + 2] += (col[2] - img[i + 2]) * a;
  };

  const addPx = (x: number, y: number, col: C3, a: number): void => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H || a <= 0) return;
    const i = (iy * W + ix) * 3;
    img[i] += col[0] * a;
    img[i + 1] += col[1] * a;
    img[i + 2] += col[2] * a;
  };

  const line = (x0: number, y0: number, x1: number, y1: number, col: C3, a = 1, dash = 0): void => {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let k = 0; k <= n; k++) {
      if (!dash || (k % (dash * 2)) < dash) {
        put(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, col, a);
      }
    }
  };

  const strokeScale = Math.max(1, Math.round(invS));
  const textScale = Math.max(1, Math.round(invS));

  const drawText = (
    x: number,
    y: number,
    str: string,
    col: C3,
    a = 1,
    right = false,
    sc = textScale,
  ): void => {
    const adv = 5 * sc;
    let ox = x;
    if (right) ox -= str.length * adv - sc;
    for (let ci = 0; ci < str.length; ci++) {
      const g = FONT[str[ci]] ?? FONT[' '];
      for (let r = 0; r < 5; r++) {
        const bits = parseInt(g[r], 16);
        for (let b = 0; b < 4; b++) {
          if (bits & (8 >> b)) {
            for (let sy = 0; sy < sc; sy++) {
              for (let sx = 0; sx < sc; sx++) {
                put(ox + ci * adv + b * sc + sx, y + r * sc + sy, col, a);
              }
            }
          }
        }
      }
    }
  };

  const drawReticle = (
    cx: number,
    cy: number,
    halfPx: number,
    col: C3,
    cross: boolean,
    a = 1,
  ): void => {
    const icx = Math.round(cx);
    const icy = Math.round(cy);
    const h = Math.max(3, Math.round(halfPx));
    const cap = Math.max(1, Math.round(h * 0.34));
    // Subtle dark shadow backing when sitting on bright limb/glint so reticles snap with razor legibility
    const bgLum =
      icx >= 0 && icy >= 0 && icx < W && icy < H
        ? lum(icy * W + icx)
        : 0;
    if (bgLum > 0.36) {
      for (const sg of [-1, 1]) {
        line(icx + sg * h + 1, icy - h + 1, icx + sg * h + 1, icy + h + 1, VOID, 0.80);
      }
      const mShadow = Math.max(1, Math.round(h * 0.42));
      if (!cross) {
        line(icx - mShadow + 1, icy + 1, icx + mShadow + 1, icy + 1, VOID, 0.80);
        line(icx + 1, icy - mShadow + 1, icx + 1, icy + mShadow + 1, VOID, 0.80);
      }
    }
    for (const sg of [-1, 1]) {
      line(icx + sg * h, icy - h, icx + sg * h, icy + h, col, a);
      line(icx + sg * h, icy - h, icx + sg * (h - cap), icy - h, col, a);
      line(icx + sg * h, icy + h, icx + sg * (h - cap), icy + h, col, a);
    }
    const m = Math.max(1, Math.round(h * 0.42));
    if (cross) {
      for (let k = -m; k <= m; k++) {
        put(icx + k, icy + k, col, a);
        put(icx + k, icy - k, col, a);
      }
    } else {
      line(icx - m, icy, icx + m, icy, col, a);
      line(icx, icy - m, icx, icy + m, col, a);
    }
  };

  const padNum = (v: number, n: number): string => String(v).padStart(n, '0');

  // ---- Planetary lat/lon orbital telemetry mesh (behind aircraft) ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const dyp = (ry - PCY_REF) / PR_REF;
    const rowOff = py * W;
    for (let px = 0; px < W; px++) {
      const i = rowOff + px;
      if (obj[i] > 0.1) continue;
      const rx = view.ox + (px + 0.5) * view.s;
      const dxp = (rx - PCX_REF) / PR_REF;
      const r2 = dxp * dxp + dyp * dyp;
      if (r2 >= 0.996) continue;
      const nz = Math.sqrt(1 - r2);
      const ct = cos(0.46);
      const st = sin(0.46);
      const ny = -dyp * ct + nz * st;
      const nzz = dyp * st + nz * ct;
      const lon = atan2(dxp, nzz);
      const lat = atan2(ny, Math.hypot(dxp, nzz));
      const gl = Math.abs(frac(lon / (TAU / 36)) - 0.5);
      const ga = Math.abs(frac(lat / (PI / 36)) - 0.5);
      const fade = cl01(nz * 2.8);
      if (gl > 0.478 || ga > 0.478) {
        put(px, py, CYAN, 0.18 * fade);
      }
    }
  }

  // ---- Deep-space starfield + 32-ref-px void registration ticks (clean negative space!) ----
  const starRng = new Xoshiro128(0xc12a);
  const isPureVoid = (px: number, py: number): boolean => {
    const ix = Math.round(px);
    const iy = Math.round(py);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) return false;
    const idx = iy * W + ix;
    return obj[idx] === 0 && plumeMask[idx] === 0 && lum(idx) < 0.036;
  };

  // Reference-space stars so 16:9 / 9:16 / 960x720 have crisp consistent star positions
  for (let k = 0; k < 210; k++) {
    const srx = -180 + starRng.nextFloat() * (REF_W + 360);
    const sry = -220 + starRng.nextFloat() * (REF_H + 440);
    const br = starRng.nextFloat();
    const px = refToPxX(srx);
    const py = refToPxY(sry);
    if (!isPureVoid(px, py)) continue;
    put(px, py, BONE, 0.20 + 0.58 * br * br);
    if (br > 0.92) {
      put(px - 1, py, CYAN, 0.34);
      put(px + 1, py, CYAN, 0.34);
      put(px, py - 1, CYAN, 0.34);
      put(px, py + 1, CYAN, 0.34);
    }
  }

  for (let ry = qyStart + 32; ry < qyEnd; ry += 32) {
    for (let rx = qxStart + 32; rx < qxEnd; rx += 32) {
      const px = refToPxX(rx);
      const py = refToPxY(ry);
      if (!isPureVoid(px, py)) continue;
      // Keep HUD header/footer typography clean of stray background crosshairs
      if (showHud && (py < 42 * invS || py > H - 56 * invS || px < 28 * invS)) continue;
      const tLen = Math.max(2, Math.round(2.2 * invS));
      line(px - tLen, py, px + tLen, py, NAVY, 0.92);
      line(px, py - tLen, px, py + tLen, NAVY, 0.92);
      put(px, py, CYAN, 0.38);
    }
  }

  // ---- Sculpted Prandtl-Glauert Vapor Collar (translucent aerodynamic shock rim + airy 45-deg halftone!) ----
  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const rowOff = py * W;
    for (let px = 0; px < W; px++) {
      const i = rowOff + px;
      const v = cl01(vap[i] * 1.25);
      const vr = cl01(vapRim[i] * 1.45);
      if (v < 0.025 && vr < 0.025) continue;
      const rx = view.ox + (px + 0.5) * view.s;
      const u = (rx + ry) * 0.5;
      const w = (rx - ry) * 0.5;
      const cu = frac(u / 2.5) - 0.5;
      const cw = frac(w / 2.5) - 0.5;
      const dotHit = cu * cu + cw * cw < v * 0.27;
      // Preserve crisp 3D airframe readability right through the translucent shock collar!
      const overAir = obj[i] > 0.5 ? 0.52 : 1.0;
      if (vr > 0.05) {
        addPx(px, py, CYAN, vr * 0.28 * overAir);
        addPx(px, py, BONE, vr * vr * 0.42 * overAir);
      }
      if (dotHit) {
        put(px, py, BONE, (0.30 + 0.36 * v) * overAir);
      } else if (v > 0.04) {
        put(px, py, CYAN, v * 0.16 * overAir);
      }
    }
  }

  // ---- Subtle luminous bloom around incandescent mach diamonds & nozzle cores ----
  const bloomR = new Float32Array(N);
  const bloomG = new Float32Array(N);
  const bloomB = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const o3 = i * 3;
    const r = img[o3];
    const g = img[o3 + 1];
    const b = img[o3 + 2];
    const peak = Math.max(r, g, b);
    if (peak > 0.88) {
      const excess = (peak - 0.88) * (0.68 + 0.25 * bodyEnergy);
      bloomR[i] = r * excess;
      bloomG[i] = g * excess;
      bloomB[i] = b * excess;
    }
  }
  const tmpBlur = new Float32Array(N);
  const blur = (buf: Float32Array, rad: number): void => {
    const r = Math.max(1, rad);
    const inv = 1 / (2 * r + 1);
    for (let pass = 0; pass < 2; pass++) {
      for (let y = 0; y < H; y++) {
        const ro = y * W;
        let sum = buf[ro] * (r + 1);
        for (let k = 1; k <= r; k++) sum += buf[ro + Math.min(W - 1, k)];
        for (let x = 0; x < W; x++) {
          tmpBlur[ro + x] = sum * inv;
          sum += buf[ro + Math.min(W - 1, x + r + 1)] - buf[ro + Math.max(0, x - r)];
        }
      }
      for (let x = 0; x < W; x++) {
        let sum = tmpBlur[x] * (r + 1);
        for (let k = 1; k <= r; k++) sum += tmpBlur[Math.min(H - 1, k) * W + x];
        for (let y = 0; y < H; y++) {
          buf[y * W + x] = sum * inv;
          sum += tmpBlur[Math.min(H - 1, y + r + 1) * W + x] - tmpBlur[Math.max(0, y - r) * W + x];
        }
      }
    }
  };
  const bRad = Math.max(2, Math.round(4.2 * invS));
  blur(bloomR, bRad);
  blur(bloomG, bRad);
  blur(bloomB, bRad);
  for (let i = 0; i < N; i++) {
    const o3 = i * 3;
    // Keep pure void pixels clean of wide bloom haze so Gate 10 negative space stays crisp
    const damp = obj[i] > 0 || plumeMask[i] > 0.02 || lum(i) > 0.04 ? 0.72 : 0.42;
    img[o3] += bloomR[i] * damp;
    img[o3 + 1] += bloomG[i] * damp;
    img[o3 + 2] += bloomB[i] * damp;
  }

  // ---- PASS 4: ODS-9 Orbital Defense Ring + Crimson Intercept Trajectory ----
  const orbRef: number[] = [];
  const orx = PR_REF * 1.07;
  const ory = PR_REF * 0.42;
  const orot = -0.20;
  const ocr = cos(orot);
  const osr = sin(orot);
  for (let k = 0; k < 4400; k++) {
    const th = (k / 4400) * TAU;
    if (sin(th) >= 0) continue;
    const ex = orx * cos(th);
    const ey = ory * sin(th);
    const rx = PCX_REF + ex * ocr - ey * osr;
    const ry = PCY_REF - PR_REF * 0.62 + ex * osr + ey * ocr;
    if (rx >= rxMin - 20 && rx <= rxMax + 20 && ry >= ryMin - 20 && ry <= ryMax + 20) {
      orbRef.push(rx, ry);
    }
  }
  for (let k = 0; k < orbRef.length; k += 2) {
    if ((k >> 3) % 3 === 0) continue;
    const px = refToPxX(orbRef[k]);
    const py = refToPxY(orbRef[k + 1]);
    const ix = Math.round(px);
    const iy = Math.round(py);
    if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue;
    const alpha = obj[iy * W + ix] > 0.1 ? 0.16 : 0.58;
    put(px, py, CYAN, alpha);
  }

  // Satellite nodes ODP-3 & ODP-5 along the visible 4:3 arc
  const visOrb: number[] = [];
  for (let k = 0; k < orbRef.length; k += 2) {
    const rx = orbRef[k];
    const ry = orbRef[k + 1];
    if (rx >= 40 && rx <= REF_W - 24 && ry >= 40 && ry <= REF_H - 12) visOrb.push(rx, ry);
  }
  const satAt = (f: number): [number, number] => {
    if (visOrb.length < 4) return [REF_W * 0.45, REF_H * 0.88];
    const idx = Math.floor((visOrb.length / 2 - 1) * f) * 2;
    return [visOrb[idx], visOrb[idx + 1]];
  };
  const [s1rx, s1ry] = satAt(0.14);
  const [s2rx, s2ry] = satAt(0.68);
  const s1x = refToPxX(s1rx);
  const s1y = refToPxY(s1ry);
  const s2x = refToPxX(s2rx);
  const s2y = refToPxY(s2ry);

  const noseRef = projectRef(toWorld(1.64, 0, 0));
  const ipRef = projectRef(toWorld(1.94, 0, 0));
  const noseX = refToPxX(noseRef[0]);
  const noseY = refToPxY(noseRef[1]);
  const ipX = refToPxX(ipRef[0]);
  const ipY = refToPxY(ipRef[1]);

  const satR = Math.max(2, Math.round(2.5 * invS));
  for (const [sx, sy, lab, oxLab, oyLab] of [
    [s1x, s1y, 'ODP-3', 7, 3],
    [s2x, s2y, 'ODP-5', 7, -7],
  ] as readonly [number, number, string, number, number][]) {
    for (let k = -satR; k <= satR; k++) {
      put(sx + k, sy - (satR - Math.abs(k)), BONE, 0.95);
      put(sx + k, sy + (satR - Math.abs(k)), BONE, 0.95);
    }
    put(sx, sy, RED, 1);
    if (showHud) drawText(sx + oxLab * invS, sy + oyLab * invS, lab, CYAN, 0.94);
  }

  // Smooth ballistic crimson intercept trajectory from ODP-5 cleanly into predicted IP diamond
  const qx = (s2x + ipX) * 0.5 + 24 * invS;
  const qy = (s2y + ipY) * 0.5 - 10 * invS;
  let pxPrev = s2x;
  let pyPrev = s2y;
  for (let k = 1; k <= 72; k++) {
    const t = k / 72;
    const x = (1 - t) * (1 - t) * s2x + 2 * (1 - t) * t * qx + t * t * ipX;
    const y = (1 - t) * (1 - t) * s2y + 2 * (1 - t) * t * qy + t * t * ipY;
    if (k % 4 < 2) line(pxPrev, pyPrev, x, y, RED, 0.90);
    pxPrev = x;
    pyPrev = y;
  }
  line(noseX, noseY, ipX, ipY, BONE, 0.55, Math.max(2, Math.round(2.5 * invS)));
  const ipR = Math.max(3, Math.round(3.5 * invS));
  for (let k = -ipR; k <= ipR; k++) {
    put(ipX + k, ipY - (ipR - Math.abs(k)), RED, 1);
    put(ipX + k, ipY + (ipR - Math.abs(k)), RED, 1);
  }
  if (showHud) {
    drawText(ipX - 10 * invS, ipY - 9 * invS, 'IP TTI 04.2', RED, 1, true);
  }

  // ---- Controlled breakcore slice-tears (chromatic RGB slip bands kept off canopy & HUD text!) ----
  const glitchRng = new Xoshiro128(0x0c120c12);
  const nTears = 3 + (transient > 0.35 ? 2 : 0);
  const canopyRef = projectRef(toWorld(0.68, 0.12, 0));
  for (let b = 0; b < nTears; b++) {
    let tearRefY = 82 + glitchRng.nextInt(190);
    if (Math.abs(tearRefY - canopyRef[1]) < 24) tearRefY += 34; // never tear across cockpit canopy
    const hh = Math.max(1, Math.round((1 + glitchRng.nextInt(2)) * invS));
    const shift = Math.round(((glitchRng.nextInt(2) ? 1 : -1) * (3 + glitchRng.nextInt(7) + transient * 4)) * invS);
    const xa = Math.max(0, Math.round(refToPxX(54 + glitchRng.nextInt(150))));
    const xb = Math.min(W, Math.round(refToPxX(180 + glitchRng.nextInt(200))));
    const yStart = Math.max(0, Math.round(refToPxY(tearRefY)));
    for (let y = yStart; y < Math.min(yStart + hh, H); y++) {
      const row = img.slice(y * W * 3, (y + 1) * W * 3);
      for (let x = xa; x < xb; x++) {
        const sxr = cl(x - shift - strokeScale * 2, 0, W - 1);
        const sxg = cl(x - shift, 0, W - 1);
        const o3 = (y * W + x) * 3;
        img[o3] = mix(img[o3], row[sxr * 3], 0.85);
        img[o3 + 1] = mix(img[o3 + 1], row[sxg * 3 + 1], 0.85);
        img[o3 + 2] = mix(img[o3 + 2], row[sxg * 3 + 2], 0.85);
      }
    }
  }

  // ---- Hero crimson [x] locks + zero-collision label exclusion zones + cyan [+] micro-reticles ----
  const heroes: readonly [V3, string, number, number][] = [
    [toWorld(0.68, 0.13, 0), 'CKPT', 18, -24],
    [toWorld(-1.10, 0.0, 0), 'ENG 2X', -32, 32],
    [toWorld(-0.76, -0.03, 1.04), 'WTIP-R', -34, -14],
    [toWorld(-0.76, -0.03, -1.04), 'WTIP-L', -30, -8],
    [toWorld(0.42, 0.02, -0.37), 'CNRD', 28, 12],
  ];
  const heroPts = heroes.map(([p]) => {
    const r = projectRef(p);
    return [refToPxX(r[0]), refToPxY(r[1])] as const;
  });

  // Compute aircraft screen bounding box & centroid for range ring & lock brackets
  let bx0 = W;
  let by0 = H;
  let bx1 = 0;
  let by1 = 0;
  let mx = 0;
  let my = 0;
  let mc = 0;
  for (let y = 0; y < H; y++) {
    const rowOff = y * W;
    for (let x = 0; x < W; x++) {
      if (obj[rowOff + x] >= 0.99) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
        mx += x;
        my += y;
        mc++;
      }
    }
  }
  mx /= mc || 1;
  my /= mc || 1;

  // Build explicit exclusion boxes (in screen px) for all hero locks, callout labels, and satellite labels
  const excl: [number, number, number, number][] = [];
  for (let k = 0; k < heroes.length; k++) {
    const [hx, hy] = heroPts[k];
    const [, lab, oxR, oyR] = heroes[k];
    const padH = 20 * invS;
    excl.push([hx - padH, hy - padH, hx + padH, hy + padH]);
    if (showHud) {
      const tx = hx + oxR * invS;
      const ty = hy + oyR * invS;
      const tw = lab.length * 5 * textScale + 12 * invS;
      const lx = oxR < 0 ? tx - tw : tx - 4 * invS;
      excl.push([lx, ty - 7 * invS, lx + tw + 8 * invS, ty + 11 * invS]);
    }
  }
  excl.push([ipX - 68 * invS, ipY - 22 * invS, ipX + 20 * invS, ipY + 20 * invS]);
  excl.push([s1x - 16 * invS, s1y - 14 * invS, s1x + 48 * invS, s1y + 18 * invS]);
  excl.push([s2x - 16 * invS, s2y - 18 * invS, s2x + 48 * invS, s2y + 12 * invS]);

  const inExclusion = (x: number, y: number): boolean => {
    for (let j = 0; j < excl.length; j++) {
      const b = excl[j];
      if (x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) return true;
    }
    return false;
  };

  // Select top-scoring hot 8-ref-px quadtree cells for crisp cyan [+] micro-reticles (zero overlap!)
  const nHot = hot8.length / 4;
  const hotOrder = Array.from({ length: nHot }, (_, k) => k).sort(
    (a, b) => hot8[b * 4 + 2] - hot8[a * 4 + 2] || a - b,
  );
  const picks: number[] = []; // [px, py]
  const minSep = 30 * invS;
  const hudMarginTop = showHud ? 50 * invS : 16 * invS;
  const hudMarginBot = showHud ? 54 * invS : 16 * invS;
  const hudMarginSide = showHud ? 26 * invS : 16 * invS;

  for (const k of hotOrder) {
    const px = refToPxX(hot8[k * 4]);
    const py = refToPxY(hot8[k * 4 + 1]);
    if (px < hudMarginSide || px > W - hudMarginSide || py < hudMarginTop || py > H - hudMarginBot) continue;
    if (inExclusion(px, py)) continue;
    // Skip blinding white limb cores where cyan reticles lose contrast
    const ix = cl(Math.round(px), 0, W - 1);
    const iy = cl(Math.round(py), 0, H - 1);
    if (obj[iy * W + ix] === 0 && lum(iy * W + ix) > 0.54) continue;
    let ok = true;
    for (let j = 0; j < picks.length; j += 2) {
      if (Math.hypot(picks[j] - px, picks[j + 1] - py) < minSep) {
        ok = false;
        break;
      }
    }
    if (ok) picks.push(px, py);
    if (picks.length >= 26) break; // up to 13 crisp cyan [+] micro-reticles
  }

  for (let j = 0; j < picks.length; j += 2) {
    drawReticle(picks[j], picks[j + 1], 4.5 * invS, CYAN, false, 0.92);
  }

  // ---- Dashed cyan range ring with radial ticks + bold crimson lead-angle arc ----
  const RR = 104 * invS;
  const ringSteps = Math.max(720, Math.round(720 * invS));
  for (let k = 0; k < ringSteps; k++) {
    const a = (k / ringSteps) * TAU;
    const x = mx + RR * cos(a);
    const y = my + RR * sin(a);
    if (k % 14 < 8) put(x, y, CYAN, 0.34);
    if (a > 5.05 && a < 5.76) {
      put(x, y, RED, 0.94);
      put(mx + (RR + strokeScale) * cos(a), my + (RR + strokeScale) * sin(a), RED, 0.94);
    }
  }
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * TAU;
    const tl = (k % 6 === 0 ? 7.5 : 3.5) * invS;
    line(mx + RR * cos(a), my + RR * sin(a), mx + (RR - tl) * cos(a), my + (RR - tl) * sin(a), CYAN, 0.56);
  }

  // ---- Primary crimson lock brackets around SHRIKE-07 ----
  const lPad = 10 * invS;
  const lx0 = Math.max(12 * invS, bx0 - lPad);
  const ly0 = Math.max(showHud ? 46 * invS : 14 * invS, by0 - lPad);
  const lx1 = Math.min(W - 12 * invS, bx1 + lPad);
  const ly1 = Math.min(H - (showHud ? 44 * invS : 14 * invS), by1 + lPad);
  const clLen = 14 * invS;
  for (const [x, y, sxn, syn] of [
    [lx0, ly0, 1, 1],
    [lx1, ly0, -1, 1],
    [lx0, ly1, 1, -1],
    [lx1, ly1, -1, -1],
  ] as readonly [number, number, number, number][]) {
    line(x, y, x + sxn * clLen, y, RED, 0.96);
    line(x, y, x, y + syn * clLen, RED, 0.96);
  }
  if (showHud) {
    drawText(lx0, ly0 - 9 * invS, '[x] LOCK SHRIKE-07  RNG 041.2KM', RED, 1);
  }

  // ---- 5 Hero crimson [x] target locks & crisp zero-collision leader callouts ----
  for (let k = 0; k < heroes.length; k++) {
    const [hx, hy] = heroPts[k];
    const [, lab, oxR, oyR] = heroes[k];
    drawReticle(hx, hy, 5.8 * invS, RED, true, 0.98);
    if (showHud) {
      const ox = oxR * invS;
      const oy = oyR * invS;
      const tx = hx + ox;
      const ty = hy + oy;
      const elbowX = hx + Math.sign(ox) * 7.5 * invS;
      const elbowY = hy + Math.sign(oy) * 4.5 * invS;
      line(elbowX, elbowY, tx, ty + 2.5 * textScale, BONE, 0.72);
      drawText(ox < 0 ? tx - 3 * invS : tx + 3 * invS, ty, lab, BONE, 0.98, ox < 0);
    }
  }

  // ---- Screen-edge ODS-9 Tactical HUD Chrome (suppressed cleanly when hud: false) ----
  if (showHud) {
    const m = Math.round(7 * invS);
    const arm = Math.round(18 * invS);
    for (const [x, y, sxn, syn] of [
      [m, m, 1, 1],
      [W - 1 - m, m, -1, 1],
      [m, H - 1 - m, 1, -1],
      [W - 1 - m, H - 1 - m, -1, -1],
    ] as readonly [number, number, number, number][]) {
      line(x, y, x + sxn * arm, y, CYAN, 0.82);
      line(x, y, x, y + syn * arm, CYAN, 0.82);
    }

    const xL = Math.round(14 * invS);
    const xR = W - Math.round(14 * invS);
    drawText(xL, Math.round(12 * invS), 'C12 // QUADTREE-[+]', BONE, 1);
    drawText(xL, Math.round(21 * invS), 'ODS-9 ORBITAL DEFENSE GRID', CYAN, 0.80);

    drawText(xR, Math.round(12 * invS), 'MACH 4.82', BONE, 1, true);
    drawText(xR, Math.round(21 * invS), 'ALT 112.4KM', CYAN, 0.84, true);
    drawText(xR, Math.round(30 * invS), 'AOA +07.3', CYAN, 0.84, true);

    // Top-center heading tape (265..280, lubber at 274)
    const hdg = 274;
    const tapeHalf = Math.round(72 * invS);
    const tapeY = Math.round(34 * invS);
    const stepPx = (tapeHalf * 2) / 20;
    for (let k = 0; k <= 20; k++) {
      const v = hdg - 10 + k;
      const major = v % 5 === 0;
      const tx = W * 0.5 - tapeHalf + k * stepPx;
      line(tx, tapeY, tx, tapeY - (major ? 5.5 : 2.8) * invS, CYAN, major ? 0.82 : 0.52);
      if (major) {
        drawText(tx - 7 * textScale, tapeY - 13 * invS, padNum(v, 3), CYAN, 0.80);
      }
    }
    const lubY = tapeY + 3 * invS;
    line(W * 0.5, lubY, W * 0.5, lubY + 4 * invS, RED, 1);
    put(W * 0.5 - strokeScale, lubY + strokeScale, RED, 1);
    put(W * 0.5 + strokeScale, lubY + strokeScale, RED, 1);

    // Left vertical altitude ladder
    const ladX = Math.round(13 * invS);
    const ladY0 = Math.round(64 * invS);
    const ladY1 = Math.round(H - 86 * invS);
    const ladStep = Math.max(4, Math.round(5.5 * invS));
    let tickIdx = 0;
    for (let y = ladY0; y <= ladY1; y += ladStep) {
      const major = tickIdx % 4 === 0;
      line(ladX, y, ladX + (major ? 7.5 : 4.0) * invS, y, CYAN, major ? 0.62 : 0.40);
      tickIdx++;
    }
    const altY = Math.round((ladY0 + ladY1) * 0.5);
    line(ladX, altY, ladX + 10 * invS, altY, RED, 1);
    drawText(ladX + 13 * invS, altY - 2.5 * textScale, '112', RED, 1);

    // Bottom-left breakcore telemetry oscilloscope (audio-reactive waveform)
    const ow = Math.round(128 * invS);
    const oh = Math.round(28 * invS);
    const ox0 = xL;
    const oy0 = H - Math.round(13 * invS) - oh;
    line(ox0, oy0, ox0 + ow, oy0, NAVY, 0.95);
    line(ox0, oy0 + oh, ox0 + ow, oy0 + oh, NAVY, 0.95);
    line(ox0, oy0, ox0, oy0 + oh, NAVY, 0.95);
    line(ox0 + ow, oy0, ox0 + ow, oy0 + oh, NAVY, 0.95);
    line(ox0 + 1, oy0 + oh * 0.5, ox0 + ow - 1, oy0 + oh * 0.5, NAVY, 0.45);

    let lastY = oy0 + oh * 0.5;
    const ampBoost = 1.0 + 0.35 * subBass + 0.30 * transient;
    for (let k = 1; k < ow; k++) {
      const u = (k / ow) * 96;
      const beat = u % 16;
      const kick = exp(-beat * 0.44) * sin(beat * 1.72);
      const snare = (u % 32 >= 16 && beat < 5.5) ? (hash2(Math.floor(u * 2), 9) - 0.5) * 1.55 : 0;
      const v = cl01(0.5 + 0.43 * ampBoost * (kick + snare + 0.14 * sin(u * 2.4)));
      const y = oy0 + 2 * invS + (1 - v) * (oh - 4 * invS);
      line(ox0 + k - 1, lastY, ox0 + k, y, Math.abs(v - 0.5) > 0.34 ? RED : CYAN, 0.92);
      lastY = y;
    }
    drawText(ox0, oy0 - 9 * invS, 'TLM 174BPM BRK.SEQ', CYAN, 0.80);

    // Bottom-right live adaptive quadtree telemetry stats
    const totalReticles = picks.length / 2 + heroes.length;
    const yStats0 = H - Math.round(49 * invS);
    drawText(xR, yStats0, 'QT 32>16>8>4', BONE, 1, true);
    drawText(
      xR,
      yStats0 + Math.round(9 * invS),
      `${padNum(leafCounts[0], 2)}/${padNum(leafCounts[1], 3)}/${padNum(leafCounts[2], 3)}/${padNum(leafCounts[3], 4)}`,
      CYAN,
      0.86,
      true,
    );
    drawText(xR, yStats0 + Math.round(18 * invS), `RETICLES ${padNum(totalReticles, 2)}`, CYAN, 0.86, true);
    drawText(xR, yStats0 + Math.round(28 * invS), 'STATUS: LOCKED', RED, 1, true);
  }

  // Final RGBA conversion with clean soft-shoulder highlight protection (preserves crisp #07080C void)
  const pxOut = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const o3 = i * 3;
    const o4 = i * 4;
    for (let k = 0; k < 3; k++) {
      let v = img[o3 + k];
      if (v > 0.94) v = 0.94 + 0.06 * (1 - exp(-(v - 0.94) * 3.5));
      pxOut[o4 + k] = v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
    }
    pxOut[o4 + 3] = 255;
  }
  return pxOut;
}

export const SHOWCASE: Showcase = {
  code: 'C12',
  id: 'quadtree_reticles',
  title: 'Quadtree Target Reticles',
  subject:
    'SHRIKE-07: sculpted stealth delta-wing interceptor with faceted chined fuselage, teardrop canopy, caret air intakes, canted twin fins, serrated twin nozzles, volumetric mach-diamond plumes, and translucent Prandtl-Glauert vapor collar locked by the ODS-9 orbital defense grid over a night planetary terminator rendered via adaptive 32>16>8>4 quadtree target reticles',
  render: (width = REF_W, height = REF_H, opts?: ShowcaseRenderOptions): Uint8Array => renderC12(width, height, opts),
};
