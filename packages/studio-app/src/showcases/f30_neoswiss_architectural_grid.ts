// F30 // NEO-SWISS: "Neo-Swiss Architectural Grid & Swell-Line" (v14 Visual Art Overhaul).
// Preserves the unmistakable F30 International Typographic Style architectural poster soul,
// 6-column mathematical hairline grid, canon subjects (meridian-engraved 3D architectural sphere
// and precision brass-and-steel Geometer's Dividers with graduated wing-sector arc, knurled
// vermilion thumb-screw clamp, slotted pivot pin, and tempered needle points), and canonical
// palette (warm archival cotton rag #F4EFE6, warm parchment #CFC6B6, architectural stone #8A8072,
// warm charcoal #3A342C, carbon engraving ink #141210, and Swiss vermilion accent #FF3B2F),
// rebuilt through the full v14 deterministic 3D & copperplate swell-line pipeline:
//   - Sculpted 3D Precision Geometer's Dividers (2x2 Supersampled Raymarched 3D SDF):
//       * Subtle architectural 3/4 turn revealing genuine 3D thickness, bevel ridges, and depth.
//       * Turned finial suspension ring and stepped lathe-collar handle stem.
//       * Multi-tier circular sector hinge with recessed concentric step ring, raised friction
//         washer, and proud Swiss vermilion enameled pivot cap with a machined diagonal screw slot.
//       * Twin A-frame chamfered diamond-section legs with crisp median bevel ridges, recessed
//         longitudinal fuller flutes, lathe-turned steel needle collets, and needle-sharp tempered
//         burin points resting cleanly on the architectural foot datum baseline.
//       * Curved flat-beveled graduated wing-sector arc passing through the legs with 24 carved
//         radial degree ticks and a proud Swiss vermilion knurled locking thumb-screw clamp.
//       * True 3D raymarched self-shadowing and 4-tap SDF ambient occlusion.
//   - Sculpted 3D Meridian-Engraved Architectural Sphere (Analytic 3D Sphere + Carved V-Grooves):
//       * Tilted geodetic orientation with carved 3D V-groove latitude parallels and longitude
//         meridians every 30 degrees plus fine 15-degree auxiliary parallels catching raking light.
//       * Crisp anti-aliased Swiss vermilion Equator (with 5-degree graduation ticks) and Prime
//         Meridian inlaid across the sphere, meeting at a sculpted vermilion datum bezel jewel.
//       * Clean concentric North Polar compass cap preventing ink congestion at the pole.
//   - Authentic Classical Copperplate Swell-Line Engraving & Grounded Drafting Geometry:
//       * 3D-projected concentric burin swell-lines wrapping smoothly around the meridian sphere
//         from a clean warm-rag catchlight through graded midtones to velvety carbon ink with
//         restrained acute-angle cross-hatching in the deepest shadow core and soft limb bounce.
//       * Form-following architectural burin hatching across every machined facet of the dividers,
//         plus crisp variable-weight silhouette and bevel-crease engraved keylines.
//       * Delicate engraved parallel-line cast shadow under the sphere, fine needle-tip contact
//         anchors, subtle parchment compass construction arcs, and restrained cotton-rag paper grain.
//   - Crisp 6-Column Swiss Architectural Hairline Grid & Monumental Typography (`hud !== false`):
//       * 12-module secondary architectural grid + 6 primary carbon-ink column rules, primary header
//         and foot datum rules, 90-tick graduated architectural vernier scale, monumental `FORMA` and
//         90-degree vertical `SYSTEM` grotesk lockup, column-head datum bars, vermilion `F30 / 06`
//         index badge, and carbon-ink `03`, `04`, `05` column numerals (cleanly suppressed when
//         `hud === false`, where the two 3D specimens re-center into a serene gallery study plate).
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
  atan2,
  exp,
  pow,
  Xoshiro128,
  drawGroteskTextRgba,
  measureGroteskText,
  paintSdfRgba,
  sdRect,
  encodePng,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type Rgb = readonly [number, number, number];
type V3 = readonly [number, number, number];

// ============================================================================
// 0. CANONICAL F30 PALETTE, CONSTANTS & DETERMINISTIC MATH
// ============================================================================
const ID = 'neoswiss_architectural_grid';
const REF_W = 480;
const REF_H = 360;
const WEIGHT = 0.22;

// Canonical F30 palette ramp: ['141210', '3a342c', '8a8072', 'cfc6b6', 'f4efe6'], accent 'ff3b2f'
const C_INK: Rgb = [0x14, 0x12, 0x10];       // #141210 deep carbon engraving ink
const C_CHARCOAL: Rgb = [0x3a, 0x34, 0x2c];  // #3A342C warm charcoal burin feathering
const C_STONE: Rgb = [0x8a, 0x80, 0x72];     // #8A8072 architectural stone midtone
const C_PARCHMENT: Rgb = [0xcf, 0xc6, 0xb6]; // #CFC6B6 warm parchment secondary grid / drafting
const C_PAPER: Rgb = [0xf4, 0xef, 0xe6];     // #F4EFE6 warm archival cotton rag paper
const C_VERMILION: Rgb = [0xff, 0x3b, 0x2f]; // #FF3B2F Swiss vermilion accent
const C_VERM_HI: Rgb = [0xff, 0x74, 0x62];   // Sunlit vermilion enamel highlight
const C_VERM_LO: Rgb = [0xb4, 0x1c, 0x16];   // Deep vermilion enamel shadow

// Base Tone material hues (used solely in `base_tone` passPeel stage)
const BASE_SPHERE: Rgb = [0xe4, 0xdc, 0xce]; // Warm carved limestone / ivory alabaster
const BASE_BRASS: Rgb = [0xc8, 0xb4, 0x8c];  // Brushed architectural brass-bronze
const BASE_STEEL: Rgb = [0xb6, 0xb8, 0xb4];  // Tempered drafting steel
const BASE_SLOT: Rgb = [0x2e, 0x2a, 0x26];   // Darkened machined screw slot / groove

const sqrt = Math.sqrt;
const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;
const ceil = Math.ceil;

const cl = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sstep = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const len2 = (x: number, y: number): number => sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => sqrt(x * x + y * y + z * z);
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const dot3 = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): number =>
  ax * bx + ay * by + az * bz;
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));
const detAsin = (y: number): number => {
  const yc = cl(y, -1, 1);
  return atan2(yc, sqrt(max(0, 1 - yc * yc)));
};
const detAcos = (x: number): number => {
  const xc = cl(x, -1, 1);
  return atan2(sqrt(max(0, 1 - xc * xc)), xc);
};

// Classical 45-deg upper-left architectural drafting light (Y-up world coords, +Z toward viewer)
const L_KEY: V3 = unit3(-0.58, 0.56, 0.59);
const L_FILL: V3 = unit3(0.64, -0.44, 0.63);
const L_RIM: V3 = unit3(0.72, -0.48, -0.50);
const H_KEY: V3 = unit3(L_KEY[0], L_KEY[1], L_KEY[2] + 1.0);
// Sphere swell-line pole positioned cleanly on the sunlit upper-left quadrant (~10:30)
const L_POLE: V3 = unit3(-0.52, 0.44, 0.73);

// Deterministic integer hash & smooth value noise (zero Math.random)
function hash2(ix: number, iy: number, seed: number): number {
  let h =
    Math.imul(ix | 0, 0x27d4eb2d) ^
    Math.imul(iy | 0, 0x165667b1) ^
    Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x: number, y: number, seed: number): number {
  const ix = floor(x);
  const iy = floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

// ============================================================================
// 1. BACKWARD-COMPATIBLE `f30Layout` EXPORT
// ============================================================================
/** Plate metrics shared by the render and any detail crops: everything hangs off the `width / 12` module. */
export function f30Layout(width: number, height: number) {
  const U = 2 * max(8, floor(width / 12)); // one of 6 columns
  const s = min(U, height / 7.5); // type scale
  const pad = Math.round(U * 0.06) + 2;
  const top = Math.round(s * 0.3);
  const em = (t: string): number => measureGroteskText(t, { capHeightPx: 100, weight: WEIGHT }).advancePx / 100;
  const capF = floor(min((5 * U - 2 * pad) / em('FORMA'), s * 1.15));
  const capS = floor(min(U * 0.78, (height - top - s * 0.6) / em('SYSTEM')));
  const yA = top + capF + Math.round(s * 0.25); // rule under FORMA
  const yB = Math.round(height - s * 0.7); // foot rule the dividers stand on
  const rw = 5 * U;
  const rh = yB - yA;
  const R = min(rw * 0.25, rh * 0.3);
  const k = min((rh * 0.74) / 288, (rw * 0.5) / 240);
  return {
    U, s, pad, top, capF, capS, yA, yB, R, k, rh, rw,
    X6: min(width - 1, 6 * U),
    sx: Math.round(rw * 0.7),
    sy: Math.round(yA + R + rh * 0.08),
    bx: Math.round(rw * 0.32),
    by: Math.round(yB - 78 * k),
    systemX: 5 * U + Math.round((U - capS) / 2),
  };
}

// ============================================================================
// 2. MATERIAL & SURFACE IDS
// ============================================================================
const MAT_BG = 0;
const MAT_SPHERE = 1;
const MAT_SPHERE_VERMILION = 2;
const MAT_SPHERE_GROOVE = 3;
const MAT_DIV_BRASS = 4;      // Chamfered upper legs, hinge drum, finial ring
const MAT_DIV_ARC = 5;        // Graduated brass-steel wing-sector arc
const MAT_DIV_STEEL = 6;      // Collets & tempered burin needle points
const MAT_DIV_VERMILION = 7;  // Slotted pivot pin cap & knurled thumb-screw clamp
const MAT_DIV_SLOT = 8;       // Recessed screw slot & graduation tick floor

// Surface region tags (prevents phase-gradient bleed across distinct parts)
const SURF_BG = 0;
const SURF_SPHERE = 1;
const SURF_DIV_LEFT = 2;
const SURF_DIV_RIGHT = 3;
const SURF_DIV_HINGE = 4;
const SURF_DIV_ARC = 5;
const SURF_DIV_NEEDLE = 6;

// ============================================================================
// 3. 3D GEOMETER'S DIVIDERS SDF (TRUE 3D RAYMARCHED PRECISION INSTRUMENT)
// ============================================================================
interface DividersRig {
  readonly hx: number;      // Hinge screen X in ref space
  readonly hy: number;      // Hinge screen Y in ref space
  readonly scale: number;   // Ref px per world unit
  readonly spreadU: number; // Half-spread at needle tips in world units
  readonly legDrop: number; // Vertical drop from hinge to needle tip in world units
  readonly legAngle: number;// Half-angle of each leg from -Y axis (rad)
  readonly arcR: number;    // Radius of graduated wing-sector arc
  readonly yBase: number;   // Foot baseline Y in ref space
}

// Subtle architectural 3/4 turn (~10 deg yaw, ~2.5 deg pitch) revealing genuine 3D bevel depth
const DIV_YAW = -0.17;
const DIV_PITCH = 0.04;
const CYAW = cos(DIV_YAW), SYAW = sin(DIV_YAW);
const CPIT = cos(DIV_PITCH), SPIT = sin(DIV_PITCH);

// Rotate world-space offset into Dividers local frame (inverse rotation)
function worldToDiv(wx: number, wy: number, wz: number): V3 {
  const x1 = wx * CYAW - wz * SYAW;
  const z1 = wx * SYAW + wz * CYAW;
  const y2 = wy * CPIT + z1 * SPIT;
  const z2 = -wy * SPIT + z1 * CPIT;
  return [x1, y2, z2];
}

// Rotate local Dividers normal back into world frame (forward rotation)
function divNormalToWorld(nx: number, ny: number, nz: number): V3 {
  const y1 = ny * CPIT - nz * SPIT;
  const z1 = ny * SPIT + nz * CPIT;
  const x2 = nx * CYAW + z1 * SYAW;
  const z2 = -nx * SYAW + z1 * CYAW;
  return unit3(x2, y1, z2);
}

// SDF primitives
function sdCylinderZ(x: number, y: number, z: number, r: number, hz: number, bevel: number): number {
  const dx = len2(x, y) - (r - bevel);
  const dz = abs(z) - (hz - bevel);
  return min(max(dx, dz), 0) + len2(max(dx, 0), max(dz, 0)) - bevel;
}

function sdCylinderY(x: number, y: number, z: number, r: number, hy: number, bevel: number): number {
  const dr = len2(x, z) - (r - bevel);
  const dy = abs(y) - (hy - bevel);
  return min(max(dr, dy), 0) + len2(max(dr, 0), max(dy, 0)) - bevel;
}

function sdBox3(x: number, y: number, z: number, hx: number, hy: number, hz: number, rad: number): number {
  const dx = abs(x) - hx;
  const dy = abs(y) - hy;
  const dz = abs(z) - hz;
  return min(max(dx, max(dy, dz)), 0) + len3(max(dx, 0), max(dy, 0), max(dz, 0)) - rad;
}

interface DivEval {
  d: number;
  mat: number;
  surf: number;
  p1: number;
  p2: number;
  crevice: number;
}

const DIV_OUT: DivEval = { d: 1e6, mat: MAT_BG, surf: SURF_BG, p1: 0, p2: 0, crevice: 0 };

function evalDividersLocal(
  lx: number,
  ly: number,
  lz: number,
  rig: DividersRig,
  detail: boolean,
): number {
  // Fast conservative bounding check in local space
  const bx = abs(lx) - (rig.spreadU + 0.38);
  const by = abs(ly + 1.02) - 1.88;
  const bz = abs(lz) - 0.36;
  const dBound = len3(max(bx, 0), max(by, 0), max(bz, 0));
  if (dBound > 0.14) return dBound + 0.08;

  let dMin = 1e6;
  let mat = MAT_DIV_BRASS;
  let surf = SURF_DIV_HINGE;
  let p1 = 0;
  let p2 = 0;
  let crevice = 0;

    // ---- A. TOP FINIAL HANDLE & SUSPENSION RING (ly = +0.22 .. +0.68) ----
  {
    // Turned vertical grip stem with 3 delicate lathe-turned collar beads
    const stemY = ly - 0.30;
    const collarWave = 0.014 * cos(stemY * 46.0) * sstep(0.13, 0.03, abs(stemY));
    const stemR = 0.068 + collarWave - 0.010 * cl(stemY / 0.13, -1, 1);
    const dStem = sdCylinderY(lx, stemY, lz, stemR, 0.125, 0.012);

    // Sleek chamfered circular finial ring centered at (0, +0.515, 0)
    const ry = ly - 0.515;
    const qRing = len2(lx, ry) - 0.132;
    const dRing = max(len2(qRing, lz) - 0.033, abs(qRing) * 0.72 + abs(lz) * 0.72 - 0.030);

    // Small turned collar boss joining ring bottom to stem
    const dBoss = len3(lx, ly - 0.388, lz) - 0.058;

    const dFinial = min(dStem, min(dRing, dBoss));
    if (dFinial < dMin) {
      dMin = dFinial;
      mat = MAT_DIV_BRASS;
      surf = SURF_DIV_HINGE;
      if (detail) {
        // Clean lathe-turned burin lines echoing precision metalwork
        p1 = ly * 11.0;
        p2 = atan2(ry, lx) * 4.0;
        crevice = abs(qRing) < 0.011 ? 0.14 : 0;
      }
    }
  }

  // ---- B. MULTI-TIER PRECISION SECTOR HINGE HEAD (0, 0, 0) ----
  {
    const rH = len2(lx, ly);
    // Outer chamfered cylindrical brass drum (sleek aristocratic watchmaker proportions)
    let dDrum = sdCylinderZ(lx, ly, lz, 0.254, 0.114, 0.022);
    // Concentric machined recess groove on front face at r = 0.190
    if (lz > 0.04) {
      const gRing = len2(rH - 0.190, lz - 0.114) - 0.014;
      dDrum = max(dDrum, -gRing);
    }
    // Raised inner friction bushing collar
    const dWasher = sdCylinderZ(lx, ly, lz - 0.022, 0.160, 0.114, 0.014);
    const dHingeBody = min(dDrum, dWasher);

    if (dHingeBody < dMin) {
      dMin = dHingeBody;
      mat = rH < 0.206 && rH > 0.175 && lz > 0.092 ? MAT_DIV_SLOT : MAT_DIV_BRASS;
      surf = SURF_DIV_HINGE;
      if (detail) {
        p1 = rH * 13.0;
        p2 = atan2(ly, lx) * 4.0;
        crevice = abs(rH - 0.190) < 0.015 || abs(rH - 0.160) < 0.013 ? 0.44 : 0;
      }
    }

    // Proud Swiss Vermilion Enameled Pivot Pin Cap with diagonal machined screw slot
    const dPinCyl = sdCylinderZ(lx, ly, lz - 0.066, 0.095, 0.094, 0.020);
    const dPinDome = len3(lx, ly, (lz - 0.112) * 1.65) - 0.106;
    const dPin = max(dPinCyl, dPinDome);

    // Diagonal precision screw slot carved across the front vermilion cap (36 deg)
    const sU = lx * 0.809 + ly * 0.588;
    const sV = -lx * 0.588 + ly * 0.809;
    const dSlotCut = sdBox3(sU, sV, lz - 0.172, 0.080, 0.011, 0.025, 0.003);
    const dPinSlotted = max(dPin, -dSlotCut);

    if (dPinSlotted < dMin) {
      dMin = dPinSlotted;
      const inSlot = abs(sV) < 0.014 && abs(sU) < 0.084 && lz > 0.138;
      mat = inSlot ? MAT_DIV_SLOT : MAT_DIV_VERMILION;
      surf = SURF_DIV_HINGE;
      if (detail) {
        p1 = rH * 28.0;
        p2 = sU * 16.0;
        crevice = inSlot ? 0.88 : abs(rH - 0.095) < 0.013 ? 0.42 : 0;
      }
    }
  }

  // ---- C. TWIN A-FRAME CHAMFERED DIAMOND-SECTION LEGS + STEEL BURIN NEEDLES ----
  {
    const Lleg = len2(rig.spreadU, rig.legDrop);
    const ux = rig.spreadU / Lleg;
    const uy = -rig.legDrop / Lleg;
    const ca = cos(rig.legAngle);
    const sa = sin(rig.legAngle);

    // Evaluate left (side = -1) and right (side = +1) legs symmetrically
    for (let side = -1; side <= 1; side += 2) {
      // Leg axis vector from (0,0) toward (side * spreadU, -legDrop)
      const ax = side * ux;
      const ay = uy;
      // Outward perpendicular in XY plane: dot(a, p) = side*ux*(side*ca) + uy*(sa) = sin*cos - cos*sin = 0!
      const px = side * ca;
      const py = sa;

      // Project (lx, ly) onto leg frame: u along leg [0..Lleg], v across leg
      const u = lx * ax + ly * ay;
      const v = lx * px + ly * py;

      if (u < -0.15 || u > Lleg + 0.15 || abs(v) > 0.42) continue;

      const tCollet = 0.745;

      // 1) Upper Chamfered Diamond-Section Brass/Steel Leg (u = 0.14 .. tCollet * Lleg)
      if (u >= 0.08 && u <= tCollet * Lleg + 0.10) {
        const uCl = cl(u, 0.14, tCollet * Lleg);
        const tu = uCl / (tCollet * Lleg);
        // Sleek architectural taper from authoritative hinge cheek to crisp collet neck
        const halfW = mix(0.132, 0.056, tu);
        const halfD = mix(0.102, 0.052, tu);

        // Faceted architectural diamond/hexagonal cross-section: crisp central bevel ridge along v=0!
        const duCap = max(0.14 - u, u - tCollet * Lleg);
        const dFacet = abs(v) * 0.69 + abs(lz) * 0.72 - mix(0.118, 0.054, tu);
        const dBoxV = abs(v) - halfW;
        const dBoxZ = abs(lz) - halfD;
        let dLeg = max(max(dFacet, max(dBoxV, dBoxZ)), duCap) - 0.005;

        // Recessed longitudinal fuller flute carved cleanly along the front bevel face
        let inFlute = false;
        if (u > 0.34 && u < tCollet * Lleg - 0.14 && lz > 0.02) {
          const fU = max(0.36 - u, u - (tCollet * Lleg - 0.16));
          const fHalfW = mix(0.030, 0.015, tu);
          const fDepth = mix(0.088, 0.048, tu);
          const dFlute = max(max(abs(v) - fHalfW, fU), -(lz - fDepth)) - 0.006;
          if (-dFlute > dLeg) {
            dLeg = -dFlute;
            inFlute = true;
          }
        }

        if (dLeg < dMin) {
          dMin = dLeg;
          mat = MAT_DIV_BRASS;
          surf = side < 0 ? SURF_DIV_LEFT : SURF_DIV_RIGHT;
          if (detail) {
            // Crisp architectural copperplate longitudinal shading lines (2-3 clean strokes per facet, zero Nyquist buzz)
            p1 = v * 12.5 + side * u * 0.6;
            p2 = u * 10.0;
            crevice = inFlute ? 0.28 : abs(v) < 0.010 && lz > 0 ? 0.14 : 0;
          }
        }
      }

      // 2) Lathe-Turned Stepped Steel Needle Chuck Collet (around u = tCollet * Lleg)
      if (u > (tCollet - 0.06) * Lleg && u < (tCollet + 0.07) * Lleg) {
        const u0 = tCollet * Lleg;
        const du1 = u - u0;
        const du2 = u - (u0 + 0.078);
        const rCol = len2(v, lz);
        const dCol1 = max(rCol - 0.068, abs(du1) - 0.032) - 0.007;
        const dCol2 = max(rCol - 0.054, abs(du2) - 0.034) - 0.006;
        const dCol = min(dCol1, dCol2);
        if (dCol < dMin) {
          dMin = dCol;
          mat = MAT_DIV_STEEL;
          surf = SURF_DIV_NEEDLE;
          if (detail) {
            p1 = u * 11.0;
            p2 = v * 11.0;
            crevice = abs(u - (u0 + 0.039)) < 0.012 ? 0.36 : 0;
          }
        }
      }

      // 3) Razor-Tapered Tempered Steel Burin Needle Point (u = tCollet*Lleg .. Lleg)
      if (u >= tCollet * Lleg - 0.02 && u <= Lleg + 0.06) {
        const uStart = tCollet * Lleg;
        const tn = cl01((u - uStart) / (Lleg - uStart));
        // Clean surgical needle taper from collet down to razor point resting on yB
        const rTip = mix(0.042, 0.005, tn);
        const dNeedle = max(len2(v, lz) - rTip, max(uStart - u, u - Lleg));
        if (dNeedle < dMin) {
          dMin = dNeedle;
          mat = MAT_DIV_STEEL;
          surf = SURF_DIV_NEEDLE;
          if (detail) {
            p1 = v * 14.0;
            p2 = u * 10.0;
            crevice = 0;
          }
        }
      }
    }
  }

  // ---- D. GRADUATED WING-SECTOR ARC (R = rig.arcR, centered at hinge) ----
  {
    const rA = len2(lx, ly);
    const theta = atan2(lx, -ly);
    const maxAng = rig.legAngle + 0.165;
    const dr = abs(rA - rig.arcR);

    if (dr < 0.24 && abs(theta) < maxAng + 0.14) {
      const halfW = 0.072;
      const halfD = 0.048;
      const zArc = lz + 0.022;
      const dAng = (abs(theta) - maxAng) * rig.arcR;
      const dBar = max(max(dr - halfW, abs(zArc) - halfD), dAng) - 0.007;

      // Subtle beveled end-cap flanges at both tips of the sector arc
      const endDelta = abs(abs(theta) - (maxAng - 0.016)) * rig.arcR;
      const dEndStop = max(max(dr - (halfW + 0.016), abs(zArc) - (halfD + 0.010)), endDelta - 0.022) - 0.005;

      let dArc = min(dBar, dEndStop);

      // 24 precision machined radial graduation notches along the outer/lower front rim
      let isTick = false;
      if (rA > rig.arcR - 0.006 && abs(theta) < maxAng - 0.03 && zArc > 0.0) {
        const tickCount = 24;
        const uTick = ((theta + maxAng) / (2 * maxAng)) * tickCount;
        const nearest = Math.round(uTick);
        const isMajor = nearest % 4 === 0;
        const tickDist = abs(uTick - nearest) * ((2 * maxAng * rig.arcR) / tickCount);
        const tickDepth = isMajor ? 0.044 : 0.028;
        const tickHalfW = isMajor ? 0.010 : 0.0065;
        const rInnerTick = rig.arcR + halfW - tickDepth;
        if (tickDist < tickHalfW && rA > rInnerTick) {
          isTick = true;
          dArc = max(dArc, -(0.013 - tickDist));
        }
      }

      if (dArc < dMin) {
        dMin = dArc;
        mat = isTick ? MAT_DIV_SLOT : MAT_DIV_ARC;
        surf = SURF_DIV_ARC;
        if (detail) {
          p1 = (rA - rig.arcR) * 14.0;
          p2 = theta * rig.arcR * 8.0;
          crevice = isTick ? 0.64 : abs(rA - rig.arcR) < 0.007 ? 0.16 : 0;
        }
      }
    }
  }

  // ---- E. SWISS VERMILION KNURLED LOCKING THUMB-SCREW CLAMP (Right Leg x Arc) ----
  {
    const cx = sin(rig.legAngle) * rig.arcR;
    const cy = -cos(rig.legAngle) * rig.arcR;
    const dx = lx - cx;
    const dy = ly - cy;
    const rC = len2(dx, dy);

    if (rC < 0.28) {
      const ca = cos(rig.legAngle);
      const sa = sin(rig.legAngle);
      const uY = dx * sa - dy * ca;
      const vY = dx * ca + dy * sa;
      const dYoke = sdBox3(vY, uY, lz - 0.004, 0.106, 0.088, 0.086, 0.012);
      if (dYoke < dMin) {
        dMin = dYoke;
        mat = MAT_DIV_STEEL;
        surf = SURF_DIV_HINGE;
        if (detail) {
          p1 = uY * 26.0;
          p2 = vY * 26.0;
          crevice = 0.22;
        }
      }

      // Proud Swiss Vermilion knurled thumb-screw cap (12 peripheral flutes + crisp center dimple)
      const angC = atan2(dy, dx);
      const knurl = 0.0058 * cos(angC * 12.0);
      let dThumb = sdCylinderZ(dx, dy, lz - 0.084, 0.088 + knurl, 0.066, 0.014);
      const dDimple = len3(dx, dy, lz - 0.156) - 0.028;
      dThumb = max(dThumb, -dDimple);

      if (dThumb < dMin) {
        dMin = dThumb;
        mat = rC < 0.022 && lz > 0.126 ? MAT_DIV_SLOT : MAT_DIV_VERMILION;
        surf = SURF_DIV_HINGE;
        if (detail) {
          p1 = rC * 28.0;
          p2 = angC * 8.0;
          crevice = rC < 0.026 ? 0.52 : 0;
        }
      }
    }
  }

  if (detail) {
    DIV_OUT.d = dMin;
    DIV_OUT.mat = mat;
    DIV_OUT.surf = surf;
    DIV_OUT.p1 = p1;
    DIV_OUT.p2 = p2;
    DIV_OUT.crevice = crevice;
  }
  return dMin;
}

function evalDividersNormal(lx: number, ly: number, lz: number, rig: DividersRig): V3 {
  const e = 0.0028;
  const dx =
    evalDividersLocal(lx + e, ly, lz, rig, false) -
    evalDividersLocal(lx - e, ly, lz, rig, false);
  const dy =
    evalDividersLocal(lx, ly + e, lz, rig, false) -
    evalDividersLocal(lx, ly - e, lz, rig, false);
  const dz =
    evalDividersLocal(lx, ly, lz + e, rig, false) -
    evalDividersLocal(lx, ly, lz - e, rig, false);
  return unit3(dx, dy, dz);
}

function calcDividersAO(lx: number, ly: number, lz: number, nx: number, ny: number, nz: number, rig: DividersRig): number {
  let occ = 0;
  let w = 0.55;
  const steps = [0.028, 0.068, 0.135, 0.240];
  for (let i = 0; i < 4; i++) {
    const h = steps[i];
    const d = evalDividersLocal(lx + nx * h, ly + ny * h, lz + nz * h, rig, false);
    occ += w * max(0, h - d);
    w *= 0.58;
  }
  return cl01(1.0 - occ * 2.4);
}

function calcDividersShadow(lx: number, ly: number, lz: number, ldx: number, ldy: number, ldz: number, rig: DividersRig): number {
  let res = 1.0;
  let t = 0.026;
  for (let i = 0; i < 14; i++) {
    const h = evalDividersLocal(lx + ldx * t, ly + ldy * t, lz + ldz * t, rig, false);
    if (h < 0.0018) return 0.16;
    res = min(res, (5.5 * h) / t);
    t += cl(h, 0.018, 0.16);
    if (t > 1.35) break;
  }
  return cl(res, 0.16, 1.0);
}

// ============================================================================
// 4. MERIDIAN-ENGRAVED 3D ARCHITECTURAL SPHERE (ANALYTIC 3D + CARVED GROOVES)
// ============================================================================
const SPHERE_ROLL = 0.36;  // Graceful geodetic axial roll matching Before plate
const SPHERE_PITCH = 0.30; // Forward tilt revealing North Pole & Equator datum crossing
const CS_R = cos(SPHERE_ROLL), SS_R = sin(SPHERE_ROLL);
const CS_P = cos(SPHERE_PITCH), SS_P = sin(SPHERE_PITCH);

interface SphereHit {
  mat: number;
  nx: number;
  ny: number;
  nz: number;
  p1: number;
  p2: number;
  edge: number;
  groove: number;
  vermilionMask: number;
  isDatum: boolean;
}

const SPH_OUT: SphereHit = {
  mat: MAT_SPHERE,
  nx: 0,
  ny: 0,
  nz: 1,
  p1: 0,
  p2: 0,
  edge: 0,
  groove: 0,
  vermilionMask: 0,
  isDatum: false,
};

function evalMeridianSphere(
  u: number,
  vUp: number,
  w: number,
  lonSpin: number,
  datumScale: number,
  invPxR: number,
  resGuard: number,
): void {
  // Base outward sphere normal in Y-up world space
  let nx = u;
  let ny = vUp;
  let nz = w;

  // Transform sphere point into tilted geodetic body coordinates (Y_body = North Pole)
  // Screen-space Y-down in original was: tx = u*ct - v_down*st, ty0 = u*st + v_down*ct
  // With v_down = -vUp, let's preserve the exact Before-plate visual tilt (North Pole upper-left ~11 o'clock,
  // Equator curving gracefully across lower-center, datum crossing lower-right-center!)
  const vDown = -vUp;
  const tx = u * CS_R - vDown * SS_R;
  const ty0 = u * SS_R + vDown * CS_R;
  const ty = ty0 * CS_P - w * SS_P; // ty = -sin(lat_north), so -ty points North!
  const tz = ty0 * SS_P + w * CS_P;

  const lat = detAsin(-ty); // +PI/2 at visible North Pole (upper-left)
  const lon = atan2(tx, tz) + lonSpin;
  const cosLat = max(0.14, cos(lat));

  // Primary 30-deg latitude & longitude intervals, plus fine 15-deg auxiliary parallels
  const step30 = PI / 6;
  const step15 = PI / 12;

  // Angular distance to nearest 30-deg parallel & meridian
  const latMod30 = abs((((lat / step30) + 12.5) % 1) - 0.5) * step30;
  const lonMod30 = abs((((lon / step30) + 24.5) % 1) - 0.5) * step30 * cosLat;
  const latMod15 = abs((((lat / step15) + 24.5) % 1) - 0.5) * step15;

  // Exact angular distances to Equator (lat = 0) and Prime Meridian (lon = 0)
  const dEq = abs(lat);
  // Wrap lon cleanly to [-PI, PI]
  let lonWrap = lon;
  while (lonWrap > PI) lonWrap -= TAU;
  while (lonWrap < -PI) lonWrap += TAU;
  const dPrime = abs(lonWrap) * cosLat;

  // North Polar compass cap (radius ~0.105 rad around lat = +PI/2) keeps pole razor clean
  const dNorthPole = abs(PI * 0.5 - lat);
  const polarMask = sstep(0.085, 0.145, dNorthPole);
  const polarRing = 1.0 - sstep(0.010, 0.024, abs(dNorthPole - 0.115));
  const polarPip = 1.0 - sstep(0.022, 0.038, dNorthPole);

  // Screen-calibrated crisp engraved meridian & vermilion line widths (fine drafting hairlines!)
  const pxRad = max(0.0058, invPxR * 0.94);
  const gwPrimary = max(0.0098, pxRad * 1.08);
  const gwAux = max(0.0062, pxRad * 0.68);
  const gwVerm = max(0.0098, pxRad * 1.06);

  const gLat30 = (1.0 - sstep(gwPrimary * 0.30, gwPrimary * 1.15, latMod30)) * polarMask;
  const gLon30 = (1.0 - sstep(gwPrimary * 0.30, gwPrimary * 1.15, lonMod30)) * polarMask;
  const gLat15 = (1.0 - sstep(gwAux * 0.25, gwAux * 1.05, latMod15)) * polarMask * 0.34;

  // Fine 5-degree graduation ticks crossing the vermilion Equator
  const tickStep = PI / 36; // 5 deg
  const lonTickDist = abs((((lonWrap / tickStep) + 72.5) % 1) - 0.5) * tickStep * cosLat;
  const tickLen = abs((((lonWrap / (PI / 12)) + 24.5) % 1) - 0.5) < 0.12 ? 0.044 : 0.025;
  const eqTick =
    (1.0 - sstep(gwAux * 0.30, gwAux * 1.05, lonTickDist)) *
    (1.0 - sstep(tickLen * 0.7, tickLen, dEq)) *
    sstep(0.011, 0.018, dEq);

  // Swiss Vermilion Equator & Prime Meridian inlay mask
  const vermEq = 1.0 - sstep(gwVerm * 0.40, gwVerm * 1.08, dEq);
  const vermPrime = (1.0 - sstep(gwVerm * 0.40, gwVerm * 1.08, dPrime)) * polarMask;

  // Sculpted Swiss Vermilion Datum Jewel & Concentric Precision Bezel at (lat = 0, lon = 0)
  const dDatum = len2(lat, lonWrap * cosLat);
  const datumR = 0.070 * datumScale;
  const datumCore = 1.0 - sstep(datumR * 0.86, datumR * 1.06, dDatum);
  const datumOuterRing = 1.0 - sstep(0.006, 0.016, abs(dDatum - datumR * 1.54));
  const datumCrevice = 1.0 - sstep(0.005, 0.017, abs(dDatum - datumR * 1.06));

  // Carved 3D V-groove normal perturbation (gives real sunlit groove lips & shadowed groove floors!)
  const groove = cl01(max(max(gLat30, gLon30), max(gLat15, max(polarRing * 0.85, datumOuterRing * 0.72))));

  if (groove > 0.02) {
    const sLat = ((lat / step30 + 12.5) % 1) < 0.5 ? 1 : -1;
    const sLon = ((lon / step30 + 24.5) % 1) < 0.5 ? 1 : -1;
    const bumpStrength = 0.22;
    nx += (gLon30 * sLon * 0.75 + gLat30 * sLat * 0.28) * bumpStrength;
    ny += (gLat30 * sLat * 0.80 - gLon30 * sLon * 0.22) * bumpStrength;
  }

  // Proud domed 3D surface normal on the Swiss Vermilion Datum Jewel
  if (datumCore > 0.05) {
    const duD = (lonWrap * cosLat) / max(1e-4, datumR);
    const dvD = lat / max(1e-4, datumR);
    nx = mix(nx, nx + duD * 0.40, datumCore);
    ny = mix(ny, ny + dvD * 0.40, datumCore);
    nz = mix(nz, nz + 0.35, datumCore);
  }

  const nUnit = unit3(nx, ny, nz);

  // 3D-projected concentric copperplate swell-line engraving phases!
  // Blending spherical angle `gamma` (0.72) with projected chord distance (0.28) preserves authentic 3D
  // spherical curvature wrapping while preventing harsh limb foreshortening pinch at 480x360!
  const poleDot = dot3(u, vUp, w, L_POLE[0], L_POLE[1], L_POLE[2]);
  const gamma = detAcos(poleDot); // 0 at highlight pole, ~PI at far shadow
  const chord = len2(u - L_POLE[0], vUp - L_POLE[1]);
  const wrapCoord = gamma * 0.72 + chord * 0.36;
  const p1 = wrapCoord * ((31.0 * resGuard) / PI);
  // Restrained secondary acute-angle engraving phase strictly for deep shadow texture
  const p2 = (lat * 1.18 - lonWrap * 0.78) * ((22.0 * resGuard) / PI);

  const vermilionMask = cl01(max(datumCore, max(vermEq, max(vermPrime, eqTick * 0.75))));
  const isDatum = datumCore > 0.45;
  const inkGroove = max(max(gLat30, gLon30), max(gLat15 * 0.72, max(polarRing, max(polarPip, max(datumOuterRing * 0.78, datumCrevice * 0.88)))));

  SPH_OUT.mat = vermilionMask > 0.42 ? MAT_SPHERE_VERMILION : inkGroove > 0.48 ? MAT_SPHERE_GROOVE : MAT_SPHERE;
  SPH_OUT.nx = nUnit[0];
  SPH_OUT.ny = nUnit[1];
  SPH_OUT.nz = nUnit[2];
  SPH_OUT.p1 = p1;
  SPH_OUT.p2 = p2;
  SPH_OUT.edge = inkGroove;
  SPH_OUT.groove = groove;
  SPH_OUT.vermilionMask = vermilionMask;
  SPH_OUT.isDatum = isDatum;
}

// ============================================================================
// 5. SUBTLE ARCHITECTURAL DRAFTING CONSTRUCTION GEOMETRY (RAG PAPER LAYER)
// ============================================================================
interface SceneConfig {
  readonly hud: boolean;
  readonly sx: number;      // Sphere center X (ref space)
  readonly sy: number;      // Sphere center Y (ref space)
  readonly R: number;       // Sphere radius (ref space)
  readonly div: DividersRig;
  readonly yA: number;      // Header rule Y (ref space, hud mode)
  readonly yB: number;      // Foot datum rule Y (ref space)
  readonly U: number;       // Column width (80 in 480 ref space)
}

function makeSceneConfig(hud: boolean): SceneConfig {
  if (hud) {
    // Exact Before-plate canonical Neo-Swiss 6-column poster proportions in 480x360 ref space!
    const L = f30Layout(REF_W, REF_H);
    const topY = L.yA + L.rh * 0.085;
    const tipY = L.yB - 1.2;
    const divH = tipY - topY;
    const hy = topY + divH * 0.205;
    const scale = (tipY - hy) / 2.72;
    const spreadPx = min(L.rw * 0.205, divH * 0.342);
    const spreadU = spreadPx / scale;
    return {
      hud: true,
      sx: L.sx,
      sy: L.sy + 3,
      R: L.R,
      yA: L.yA,
      yB: L.yB,
      U: L.U,
      div: {
        hx: L.bx,
        hy,
        scale,
        spreadU,
        legDrop: 2.72,
        legAngle: atan2(spreadU, 2.72),
        arcR: 1.92,
        yBase: L.yB,
      },
    };
  }

  // Clean gallery specimen plate (`hud === false`): centered harmoniously in 480x360!
  const yBase = 304;
  const topY = 56;
  const divH = yBase - topY;
  const hy = topY + divH * 0.205;
  const scale = (yBase - hy) / 2.72;
  const spreadPx = 82;
  const spreadU = spreadPx / scale;
  return {
    hud: false,
    sx: 322,
    sy: 168,
    R: 83,
    yA: 40,
    yB: yBase,
    U: 80,
    div: {
      hx: 152,
      hy,
      scale,
      spreadU,
      legDrop: 2.72,
      legAngle: atan2(spreadU, 2.72),
      arcR: 1.92,
      yBase,
    },
  };
}

/**
 * Evaluates subtle mineral rag-paper drafting marks behind the 3D objects:
 * - Fine 12-module secondary architectural square hairline grid (#CFC6B6)
 * - Subtle concentric compass construction circle & 4-way datum ticks around the sphere
 * - Delicate plumb axis & arc-projection drafting hairline behind the dividers
 * - Airy classical engraved horizontal-line cast shadow ellipse beneath the meridian sphere
 */
function evalPaperDrafting(
  rx: number,
  ry: number,
  cfg: SceneConfig,
  sRef: number,
  isPrint: boolean,
): { r: number; g: number; b: number; draftInk: number; shadowInk: number } {
  // Warm archival cotton rag base (#F4EFE6) with restrained multi-scale mineral & laid-paper grain
  const fiberLow = (vnoise(rx * 0.14, ry * 0.14, 0xf301) - 0.5) * 0.011;
  const laidHoriz = (vnoise(rx * 0.22, ry * 1.45, 0xf302) - 0.5) * 0.009;
  const mineralFine = (vnoise(rx * 0.72, ry * 0.72, 0xf303) - 0.5) * 0.010;
  const tooth = isPrint ? fiberLow + laidHoriz + mineralFine : 0;

  let r = cl01(C_PAPER[0] / 255 + tooth);
  let g = cl01(C_PAPER[1] / 255 + tooth * 0.96);
  let b = cl01(C_PAPER[2] / 255 + tooth * 0.88);

  if (!isPrint) {
    return { r, g, b, draftInk: 0, shadowInk: 0 };
  }

  const lineW = max(0.45, sRef * 0.65);

  // 1) Secondary 12-module architectural drafting grid (half-column = 40 ref px square modules)
  const mod = cfg.U * 0.5;
  const gxDist = abs((((rx / mod) + 100.5) % 1) - 0.5) * mod;
  const gyOff = ry - cfg.yA;
  const gyDist = abs((((gyOff / mod) + 100.5) % 1) - 0.5) * mod;
  let secGrid = max(
    1.0 - sstep(lineW * 0.45, lineW * 1.35, gxDist),
    1.0 - sstep(lineW * 0.45, lineW * 1.35, gyDist),
  );
  // In HUD poster mode, keep secondary grid neatly inside the 480x360 poster bounds
  if (cfg.hud) {
    if (rx < 0 || rx > REF_W || ry < 0 || ry > REF_H) secGrid *= 0.45;
  }

  // Blend subtle parchment/stone secondary architectural grid into rag paper
  const secAlpha = secGrid * (cfg.hud ? 0.52 : 0.34);
  r = mix(r, C_PARCHMENT[0] / 255, secAlpha);
  g = mix(g, C_PARCHMENT[1] / 255, secAlpha);
  b = mix(b, C_PARCHMENT[2] / 255, secAlpha);

  // 2) Delicate 17th-century geometric treatise compass construction arcs (restrained parchment/stone)
  let draftInk = 0;

  // Concentric construction circle around the meridian sphere (R * 1.155) + 4-way cardinal ticks
  const dsx = rx - cfg.sx;
  const dsy = ry - cfg.sy;
  const dsr = len2(dsx, dsy);
  const cR = cfg.R * 1.145;
  const dCirc = abs(dsr - cR);
  if (dCirc < lineW * 2.0) {
    // Crisp finely dashed architectural compass construction ring
    const angS = atan2(dsy, dsx);
    const dash = sin(angS * 48.0);
    if (dash > -0.15) {
      draftInk = max(draftInk, (1.0 - sstep(lineW * 0.35, lineW * 1.25, dCirc)) * 0.48);
    }
  }
  // Cardinal crosshair ticks outside the construction circle
  if (dsr > cR - 3.5 && dsr < cR + 7.5) {
    const tickH = 1.0 - sstep(lineW * 0.4, lineW * 1.25, abs(dsy));
    const tickV = 1.0 - sstep(lineW * 0.4, lineW * 1.25, abs(dsx));
    draftInk = max(draftInk, max(tickH, tickV) * 0.60);
  }

  // Subtle vertical plumb axis & compass extension arc behind the Geometer's Dividers
  const ddx = rx - cfg.div.hx;
  const ddy = ry - cfg.div.hy;
  const ddr = len2(ddx, ddy);
  if (ry > cfg.div.hy + 12 && ry < cfg.div.yBase - 2) {
    const plumb = 1.0 - sstep(lineW * 0.35, lineW * 1.20, abs(ddx));
    if (plumb > 0 && sin(ry * 0.78) > 0.05) {
      draftInk = max(draftInk, plumb * 0.40);
    }
  }
  // Delicate dashed compass swing arc along the dividers' full tip radius (sweeping gracefully past tips)
  const tipRadPx = len2(cfg.div.spreadU, cfg.div.legDrop) * cfg.div.scale;
  const dTipArc = abs(ddr - tipRadPx);
  const divAng = atan2(ddx, ddy); // 0 straight down
  if (dTipArc < lineW * 2.0 && abs(divAng) < cfg.div.legAngle + 0.16 && ry <= cfg.div.yBase + 0.5) {
    if (sin(divAng * 88.0) > -0.1) {
      draftInk = max(draftInk, (1.0 - sstep(lineW * 0.35, lineW * 1.2, dTipArc)) * 0.36);
    }
  }

  // 3) Refined Classical Copperplate Engraved Ground Cast Shadow (horizontal burin swell-lines!)
  let shadowInk = 0;
  // Soft elliptical cast shadow floating subtly beneath and slightly right of the meridian sphere
  const shCx = cfg.sx + cfg.R * 0.16;
  const shCy = cfg.sy + cfg.R * 1.24;
  const shRx = cfg.R * 0.72;
  const shRy = cfg.R * 0.14;
  const ex = (rx - shCx) / shRx;
  const ey = (ry - shCy) / shRy;
  const e2 = ex * ex + ey * ey;
  if (e2 < 1.0) {
    const falloff = powPos(1.0 - e2, 1.55);
    // Crisp fine horizontal copperplate shadow swell-lines (pitch = 2.05 ref px)
    const phaseSh = ry / 2.05;
    const fSh = phaseSh - floor(phaseSh);
    const dSh = min(fSh, 1.0 - fSh);
    const covSh = falloff * 0.40;
    const strokeSh = cl01(0.5 - (dSh - covSh * 0.5) / max(0.08, sRef * 0.28));
    shadowInk = max(shadowInk, strokeSh * 0.42 * falloff);
  }

  // Crisp delicate needle-point contact shadows anchoring both divider tips on the `yB` baseline
  const tipSpreadPx = cfg.div.spreadU * cfg.div.scale;
  for (let side = -1; side <= 1; side += 2) {
    const tx = cfg.div.hx + side * tipSpreadPx + 4.5;
    const ty = cfg.div.yBase - 0.5;
    const dxT = (rx - tx) / 11.5;
    const dyT = (ry - ty) / 2.6;
    const d2T = dxT * dxT + dyT * dyT;
    if (d2T < 1.0) {
      const fT = powPos(1.0 - d2T, 1.6);
      shadowInk = max(shadowInk, fT * 0.38);
    }
  }

  // In clean mode (`hud === false`), draw a quiet grounded architectural datum hairline right under the needle tips
  if (!cfg.hud) {
    const dBase = abs(ry - cfg.yB);
    if (dBase < lineW * 1.6 && rx > cfg.div.hx - tipSpreadPx - 48 && rx < cfg.sx + cfg.R + 48) {
      const fadeX =
        sstep(cfg.div.hx - tipSpreadPx - 48, cfg.div.hx - tipSpreadPx - 8, rx) *
        sstep(cfg.sx + cfg.R + 48, cfg.sx + cfg.R + 8, rx);
      draftInk = max(draftInk, (1.0 - sstep(lineW * 0.35, lineW * 1.2, dBase)) * 0.72 * fadeX);
    }
  }

  return { r, g, b, draftInk, shadowInk };
}

// ============================================================================
// 6. MAIN RENDER PIPELINE (2x2 SUPERSAMPLED 3D + SWELL-LINE + SWISS POSTER)
// ============================================================================
function render(width = 640, height = 480, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = max(32, floor(width));
  const H = max(32, floor(height));
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false;
  const view = showcaseView(W, H, opts, REF_W, REF_H);

  // Subtle deterministic audioEnergy modulation (zero effect at default 0)
  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  const lonSpin = bodyEnergy * 0.14;
  const datumScale = 1.0 + subBass * 0.16 + transient * 0.12;

  const cfg = makeSceneConfig(showHud);
  const SS = 2;
  const GW = W * SS;
  const GH = H * SS;
  const GN = GW * GH;

  // 2x2 Supersampled G-buffers
  const MAT = new Uint8Array(GN);
  const SURF = new Uint8Array(GN);
  const NX = new Float32Array(GN);
  const NY = new Float32Array(GN);
  const NZ = new Float32Array(GN);
  const TONE = new Float32Array(GN);
  const P1 = new Float32Array(GN);
  const P2 = new Float32Array(GN);
  const EDGE = new Float32Array(GN);
  const VERM = new Float32Array(GN);
  const SHADOW = new Float32Array(GN);
  const AO = new Float32Array(GN);

  // Precompute light vector in Dividers local frame for raymarched self-shadowing
  const lKeyDiv = worldToDiv(L_KEY[0], L_KEY[1], L_KEY[2]);
  const invScaleDiv = 1.0 / cfg.div.scale;
  const invPxSphereR = view.s / cfg.R;
  // Resolution-calibrated copperplate burin pitch: ultra-fine museum folio engraving at 960x720 (view.s=0.5),
  // balanced octavo swell-lines at 480x360 (view.s=1.0), and crisp Nyquist-safe lines at 360px 9:16 contain!
  const resGuard = mix(1.16, 0.48, sstep(0.46, 1.32, view.s));

  // Tight screen-space bounding boxes in reference coordinates for rapid ray culling
  const divPad = (cfg.div.spreadU + 0.44) * cfg.div.scale;
  const divX0 = cfg.div.hx - divPad;
  const divX1 = cfg.div.hx + divPad;
  const divY0 = cfg.div.hy - 0.88 * cfg.div.scale;
  const divY1 = cfg.div.yBase + 14;

  const sphX0 = cfg.sx - cfg.R - 2;
  const sphX1 = cfg.sx + cfg.R + 2;
  const sphY0 = cfg.sy - cfg.R - 2;
  const sphY1 = cfg.sy + cfg.R + 2;

  // ---- PASS 1: 2x2 SUPERSAMPLED 3D RAYMARCH (DIVIDERS) + ANALYTIC SPHERE ----
  for (let gy = 0; gy < GH; gy++) {
    const ry = view.oy + ((gy + 0.5) / SS) * view.s;
    const row = gy * GW;
    const inSphY = ry >= sphY0 && ry <= sphY1;
    const inDivY = ry >= divY0 && ry <= divY1;

    for (let gx = 0; gx < GW; gx++) {
      const rx = view.ox + ((gx + 0.5) / SS) * view.s;
      const idx = row + gx;

      let bestZ = -1e9;
      let mat = MAT_BG;
      let surf = SURF_BG;
      let nx = 0, ny = 0, nz = 1;
      let p1 = 0, p2 = 0;
      let edge = 0;
      let verm = 0;
      let shad = 1.0;
      let ao = 1.0;

      // A) Analytic 3D Meridian-Engraved Architectural Sphere
      if (inSphY && rx >= sphX0 && rx <= sphX1) {
        const u = (rx - cfg.sx) / cfg.R;
        const vUp = -(ry - cfg.sy) / cfg.R; // Y-up world coordinates
        const q = u * u + vUp * vUp;
        if (q < 1.0) {
          const w = sqrt(1.0 - q);
          const zSphere = w * cfg.R;
          if (zSphere > bestZ) {
            bestZ = zSphere;
            evalMeridianSphere(u, vUp, w, lonSpin, datumScale, invPxSphereR, resGuard);
            mat = SPH_OUT.mat;
            surf = SURF_SPHERE;
            nx = SPH_OUT.nx;
            ny = SPH_OUT.ny;
            nz = SPH_OUT.nz;
            p1 = SPH_OUT.p1;
            p2 = SPH_OUT.p2;
            edge = SPH_OUT.edge;
            verm = SPH_OUT.vermilionMask;
            // Subtle micro-AO inside carved V-grooves & around datum bezel
            ao = 1.0 - SPH_OUT.groove * 0.28;
            shad = 1.0;
          }
        }
      }

      // B) Raymarched 3D Sculpted Precision Geometer's Dividers (Orthographic elevation ray along -Z)
      if (inDivY && rx >= divX0 && rx <= divX1) {
        const wx = (rx - cfg.div.hx) * invScaleDiv;
        const wy = -(ry - cfg.div.hy) * invScaleDiv; // Y-up

        // March from front plane z = +0.52 backward to z = -0.52
        let wz = 0.52;
        let hit = false;
        for (let step = 0; step < 44; step++) {
          const lp = worldToDiv(wx, wy, wz);
          const d = evalDividersLocal(lp[0], lp[1], lp[2], cfg.div, false);
          if (d < 0.0022) {
            hit = true;
            break;
          }
          wz -= d;
          if (wz < -0.52) break;
        }

        if (hit) {
          const zDiv = wz * cfg.div.scale + cfg.R * 0.35; // Slight front bias so dividers sit cleanly proud
          if (zDiv > bestZ) {
            bestZ = zDiv;
            const lp = worldToDiv(wx, wy, wz);
            evalDividersLocal(lp[0], lp[1], lp[2], cfg.div, true);
            const nLoc = evalDividersNormal(lp[0], lp[1], lp[2], cfg.div);
            const nW = divNormalToWorld(nLoc[0], nLoc[1], nLoc[2]);

            mat = DIV_OUT.mat;
            surf = DIV_OUT.surf;
            nx = nW[0];
            ny = nW[1];
            nz = nW[2];
            p1 = DIV_OUT.p1;
            p2 = DIV_OUT.p2;
            edge = DIV_OUT.crevice;
            verm = mat === MAT_DIV_VERMILION ? 1.0 : 0.0;
            ao = calcDividersAO(lp[0], lp[1], lp[2], nLoc[0], nLoc[1], nLoc[2], cfg.div);
            shad = calcDividersShadow(
              lp[0] + nLoc[0] * 0.008,
              lp[1] + nLoc[1] * 0.008,
              lp[2] + nLoc[2] * 0.008,
              lKeyDiv[0],
              lKeyDiv[1],
              lKeyDiv[2],
              cfg.div,
            );
          }
        }
      }

      MAT[idx] = mat;
      SURF[idx] = surf;
      NX[idx] = nx;
      NY[idx] = ny;
      NZ[idx] = nz;
      P1[idx] = p1;
      P2[idx] = p2;
      EDGE[idx] = edge;
      VERM[idx] = verm;
      SHADOW[idx] = shad;
      AO[idx] = ao;
    }
  }

  // ---- PASS 2: LIGHTING, BEVEL CREASE DETECTION & 4-STAGE GLASS-BOX PASS PEEL ----
  const CR = new Float32Array(GN);
  const CG = new Float32Array(GN);
  const CB = new Float32Array(GN);

  // Precompute physical 3D lighting luminance TONE[idx] for all foreground samples
  for (let gy = 0; gy < GH; gy++) {
    const row = gy * GW;
    for (let gx = 0; gx < GW; gx++) {
      const idx = row + gx;
      const mat = MAT[idx];
      if (mat === MAT_BG) {
        TONE[idx] = 1.0;
        continue;
      }

      const nx = NX[idx], ny = NY[idx], nz = NZ[idx];
      const shad = SHADOW[idx];
      const ao = AO[idx];

      const ndl = cl01(dot3(nx, ny, nz, L_KEY[0], L_KEY[1], L_KEY[2]));
      const ndf = cl01(dot3(nx, ny, nz, L_FILL[0], L_FILL[1], L_FILL[2]));
      const ndh = cl01(dot3(nx, ny, nz, H_KEY[0], H_KEY[1], H_KEY[2]));
      const fres = powPos(1.0 - cl01(nz), 2.2);
      // Warm rag paper bounce-light grazing the lower-right shadowed limb
      const rimBounce = fres * cl01(dot3(nx, ny, nz, L_RIM[0], L_RIM[1], L_RIM[2]) + 0.55);

      let tone = 0.5;
      if (mat === MAT_SPHERE || mat === MAT_SPHERE_GROOVE || mat === MAT_SPHERE_VERMILION) {
        // Sculptural classical alabaster / architectural globe illumination:
        // crisp sunlit upper-left catchlight -> rich smooth terminator -> velvety shadow crescent + warm rim bounce
        const diff = powPos(ndl, 1.12);
        const spec = powPos(ndh, 24.0) * (0.28 + 0.14 * bodyEnergy);
        tone = cl01(
          (0.03 + 0.82 * diff + 0.08 * ndf) * ao +
          spec +
          0.19 * rimBounce -
          0.07 * subBass,
        );
      } else if (mat === MAT_DIV_STEEL) {
        // Anisotropic bright brushed tempered steel collets & needle points
        const spec = powPos(ndh, 34.0) * 0.56;
        tone = cl01((0.12 + 0.66 * powPos(ndl, 1.05) * shad + 0.16 * ndf) * ao + spec + 0.24 * rimBounce);
      } else if (mat === MAT_DIV_SLOT) {
        tone = 0.06;
      } else {
        // Precision chamfered architectural brass-steel legs, hinge drum & graduated sector arc
        const spec = powPos(ndh, 20.0) * (0.36 + 0.12 * transient);
        tone = cl01(
          (0.08 + 0.72 * powPos(ndl, 1.08) * shad + 0.14 * ndf) * ao +
          spec +
          0.22 * rimBounce -
          0.05 * subBass,
        );
      }
      TONE[idx] = tone;
    }
  }

  // Handle Pass Peel stages 1..3 cleanly before the Print copperplate swell-line kernel
  if (passPeel !== 'print') {
    for (let gy = 0; gy < GH; gy++) {
      const ry = view.oy + ((gy + 0.5) / SS) * view.s;
      const row = gy * GW;
      for (let gx = 0; gx < GW; gx++) {
        const rx = view.ox + ((gx + 0.5) / SS) * view.s;
        const idx = row + gx;
        const mat = MAT[idx];

        if (passPeel === 'base_tone') {
          if (mat === MAT_BG) {
            CR[idx] = C_PAPER[0] / 255;
            CG[idx] = C_PAPER[1] / 255;
            CB[idx] = C_PAPER[2] / 255;
          } else if (mat === MAT_SPHERE) {
            CR[idx] = BASE_SPHERE[0] / 255;
            CG[idx] = BASE_SPHERE[1] / 255;
            CB[idx] = BASE_SPHERE[2] / 255;
          } else if (mat === MAT_SPHERE_GROOVE) {
            CR[idx] = C_STONE[0] / 255;
            CG[idx] = C_STONE[1] / 255;
            CB[idx] = C_STONE[2] / 255;
          } else if (mat === MAT_SPHERE_VERMILION || mat === MAT_DIV_VERMILION) {
            CR[idx] = C_VERMILION[0] / 255;
            CG[idx] = C_VERMILION[1] / 255;
            CB[idx] = C_VERMILION[2] / 255;
          } else if (mat === MAT_DIV_STEEL) {
            CR[idx] = BASE_STEEL[0] / 255;
            CG[idx] = BASE_STEEL[1] / 255;
            CB[idx] = BASE_STEEL[2] / 255;
          } else if (mat === MAT_DIV_SLOT) {
            CR[idx] = BASE_SLOT[0] / 255;
            CG[idx] = BASE_SLOT[1] / 255;
            CB[idx] = BASE_SLOT[2] / 255;
          } else {
            // MAT_DIV_BRASS / MAT_DIV_ARC
            CR[idx] = BASE_BRASS[0] / 255;
            CG[idx] = BASE_BRASS[1] / 255;
            CB[idx] = BASE_BRASS[2] / 255;
          }
          continue;
        }

        if (passPeel === 'normals_shadow') {
          if (mat === MAT_BG) {
            CR[idx] = 0.46;
            CG[idx] = 0.46;
            CB[idx] = 0.88;
          } else {
            const sMod = (0.50 + 0.50 * AO[idx]) * (0.64 + 0.36 * SHADOW[idx]);
            CR[idx] = (NX[idx] * 0.5 + 0.5) * sMod;
            CG[idx] = (NY[idx] * 0.5 + 0.5) * sMod;
            CB[idx] = (NZ[idx] * 0.5 + 0.5) * sMod;
          }
          continue;
        }

        // passPeel === 'geometry' (sculpted 3D studio clay relief on dark architectural slate)
        if (mat === MAT_BG) {
          const gradY = cl01((ry - 40) / 320);
          const bg = mix(0.18, 0.12, gradY);
          CR[idx] = bg * 1.02;
          CG[idx] = bg * 0.99;
          CB[idx] = bg * 0.94;
        } else {
          const clay = TONE[idx];
          const warm = mix(0.95, 1.02, clay);
          CR[idx] = cl01(clay * warm);
          CG[idx] = cl01(clay * 0.96);
          CB[idx] = cl01(clay * 0.90);
        }
      }
    }
  } else {
    // ---- PASS 3 (PRINT): CLASSICAL COPPERPLATE SWELL-LINE ENGRAVING KERNEL ----
    const gradPhase = (P: Float32Array, i: number, gx: number, gy: number): number => {
      const sId = SURF[i];
      const gxD =
        gx + 1 < GW && SURF[i + 1] === sId
          ? P[i + 1] - P[i]
          : gx > 0 && SURF[i - 1] === sId
            ? P[i] - P[i - 1]
            : 0.12;
      const gyD =
        gy + 1 < GH && SURF[i + GW] === sId
          ? P[i + GW] - P[i]
          : gy > 0 && SURF[i - GW] === sId
            ? P[i] - P[i - GW]
            : 0.12;
      const g = len2(gxD, gyD);
      return g < 0.055 ? 0.055 : g;
    };

    const burinSwell = (phase: number, g: number, cov: number): number => {
      if (cov <= 0.002) return 0;
      const f = phase - floor(phase);
      const d = min(f, 1.0 - f);
      // Decisive, crisp copperplate burin stroke edge with smooth anti-aliasing and Nyquist protection
      const a = cl01(0.5 - (d - cov * 0.5) / max(0.036, g * 0.56));
      return g > 0.17 ? mix(a, cov, sstep(0.17, 0.29, g)) : a;
    };

    const iR = C_INK[0] / 255, iG = C_INK[1] / 255, iB = C_INK[2] / 255;
    const chR = C_CHARCOAL[0] / 255, chG = C_CHARCOAL[1] / 255, chB = C_CHARCOAL[2] / 255;
    const stR = C_STONE[0] / 255, stG = C_STONE[1] / 255, stB = C_STONE[2] / 255;
    const vR = C_VERMILION[0] / 255, vG = C_VERMILION[1] / 255, vB = C_VERMILION[2] / 255;
    const vHiR = C_VERM_HI[0] / 255, vHiG = C_VERM_HI[1] / 255, vHiB = C_VERM_HI[2] / 255;
    const vLoR = C_VERM_LO[0] / 255, vLoG = C_VERM_LO[1] / 255, vLoB = C_VERM_LO[2] / 255;

    for (let gy = 0; gy < GH; gy++) {
      const ry = view.oy + ((gy + 0.5) / SS) * view.s;
      const row = gy * GW;
      for (let gx = 0; gx < GW; gx++) {
        const rx = view.ox + ((gx + 0.5) / SS) * view.s;
        const idx = row + gx;
        const mat = MAT[idx];

        const paper = evalPaperDrafting(rx, ry, cfg, view.s, true);

        if (mat === MAT_BG) {
          let r = paper.r;
          let g = paper.g;
          let b = paper.b;
          if (paper.draftInk > 0.001) {
            r = mix(r, stR, paper.draftInk);
            g = mix(g, stG, paper.draftInk);
            b = mix(b, stB, paper.draftInk);
          }
          if (paper.shadowInk > 0.001) {
            r = mix(r, chR, paper.shadowInk);
            g = mix(g, chG, paper.shadowInk);
            b = mix(b, chB, paper.shadowInk);
          }
          CR[idx] = r;
          CG[idx] = g;
          CB[idx] = b;
          continue;
        }

        const t = TONE[idx];
        const D = 1.0 - t;
        const isSphere = SURF[idx] === SURF_SPHERE;

        // Authentic intaglio plate-tone (`retroussage`): sunlit highlights stay crisp warm rag #F4EFE6,
        // while engraved shadow troughs warm smoothly through #CFC6B6 parchment -> #8A8072 stone -> #3A342C charcoal
        // so narrow light slits in deep shadow glow with museum intaglio richness instead of harsh 1px white spikes!
        const plateTone = sstep(0.28, 0.72, D);
        let pr = mix(paper.r, C_PARCHMENT[0] / 255, isSphere ? 0.14 * D + 0.44 * plateTone : 0.22 * D + 0.42 * plateTone);
        let pg = mix(paper.g, C_PARCHMENT[1] / 255, isSphere ? 0.14 * D + 0.44 * plateTone : 0.22 * D + 0.42 * plateTone);
        let pb = mix(paper.b, C_PARCHMENT[2] / 255, isSphere ? 0.14 * D + 0.44 * plateTone : 0.22 * D + 0.42 * plateTone);
        const midWash = sstep(0.46, 0.78, D);
        pr = mix(pr, stR, midWash * (isSphere ? 0.62 : 0.64));
        pg = mix(pg, stG, midWash * (isSphere ? 0.62 : 0.64));
        pb = mix(pb, stB, midWash * (isSphere ? 0.62 : 0.64));
        const deepWash = sstep(0.62, 0.86, D);
        pr = mix(pr, chR, deepWash * (isSphere ? 0.72 : 0.72));
        pg = mix(pg, chG, deepWash * (isSphere ? 0.72 : 0.72));
        pb = mix(pb, chB, deepWash * (isSphere ? 0.72 : 0.72));

        let ink = 0;
        const startD = isSphere ? 0.10 : mat === MAT_DIV_STEEL ? 0.28 : 0.24;

        if (D > startD) {
          const g1 = gradPhase(P1, idx, gx, gy);
          const normD = cl01((D - startD) / (0.84 - startD));
          // Swell smoothly from crisp burin hairlines to authoritative velvety shadow bands
          const cov1 = isSphere
            ? mix(0.16, 0.94, powPos(normD, 1.02)) * sstep(0.0, 0.10, normD)
            : mix(0.18, 0.86, powPos(normD, 1.04)) * sstep(0.0, 0.12, normD);
          const l1 = burinSwell(P1[idx], isSphere ? g1 : max(g1, 0.14), cov1);

          // Restrained classical charcoal cross-weave strictly in deep shadow core on the sphere
          let l2 = 0;
          if (isSphere && D > 0.70) {
            const g2 = gradPhase(P2, idx, gx, gy);
            const cov2 = cl01((D - 0.70) / 0.20) * 0.42;
            l2 = burinSwell(P2[idx], g2, cov2) * 0.40;
          }

          ink = 1.0 - (1.0 - l1) * (1.0 - l2);

          // On precision metallic dividers, blend silky architectural plate-tone shading
          // with longitudinal engraved burin strokes so narrow machined facets gleam cleanly
          if (!isSphere) {
            const smoothTone = powPos(cl01((D - 0.12) / 0.74), 1.10) * 0.84;
            ink = mix(smoothTone, max(smoothTone * 0.86, ink), 0.22);
          }

          // Velvety deep carbon-ink shadow core (preserving luminous swell-lines & subtle warm rim bounce!)
          const coreStart = isSphere ? 0.76 : 0.76;
          const coreEnd = isSphere ? 0.89 : 0.90;
          ink = mix(ink, 1.0, sstep(coreStart, coreEnd, D) * 0.95);
        }

        // Crisp engraved silhouette & refined internal 3D bevel-crease keylines
        let isOuterEdge = false;
        let crease = 0;
        const mySurf = SURF[idx];
        const nx = NX[idx], ny = NY[idx], nz = NZ[idx];
        const checkNeighbor = (ni: number): void => {
          const nm = MAT[ni];
          if (nm === MAT_BG) {
            isOuterEdge = true;
            return;
          }
          if (SURF[ni] !== mySurf) {
            crease = max(crease, 0.42);
            return;
          }
          // Refined 3D bevel-ridge accent strictly on steep shadow-side facets (keeps sunlit brass gleaming!)
          if (!isSphere) {
            const nd = dot3(nx, ny, nz, NX[ni], NY[ni], NZ[ni]);
            if (nd < 0.56) {
              crease = max(crease, sstep(0.56, 0.14, nd) * 0.30);
            }
          }
        };
        if (gx > 0) checkNeighbor(idx - 1);
        if (gx + 1 < GW) checkNeighbor(idx + 1);
        if (gy > 0) checkNeighbor(idx - GW);
        if (gy + 1 < GH) checkNeighbor(idx + GW);

        if (isOuterEdge) {
          // Variable-weight classical engraved silhouette contour (fine on sunlit rim, bold on shadow rim!)
          const silWeight = mix(0.95, 0.62, cl01(t));
          ink = max(ink, silWeight);
        }
        if (crease > 0.01) {
          ink = max(ink, crease * mix(0.58, 0.18, cl01(t)));
        }

        // Carved sphere meridian grooves & divider screw slots / graduation ticks
        if (isSphere) {
          if (EDGE[idx] > 0.02 && VERM[idx] < 0.5) {
            const merWeight = EDGE[idx] * mix(0.92, 0.68, cl01(t));
            ink = max(ink, merWeight);
          }
        } else {
          if (mat === MAT_DIV_SLOT) {
            ink = max(ink, view.s > 1.05 ? 0.56 : 0.68);
          } else if (EDGE[idx] > 0.02) {
            ink = max(ink, EDGE[idx] * mix(0.42, 0.16, cl01(t)));
          }
        }

        // Ink color transitions subtly from warm charcoal feathering to deep #141210 carbon ink
        const deepMix = sstep(0.24, 0.76, ink);
        const inkR = mix(chR, iR, deepMix);
        const inkG = mix(chG, iG, deepMix);
        const inkB = mix(chB, iB, deepMix);

        let r = mix(pr, inkR, ink);
        let g = mix(pg, inkG, ink);
        let b = mix(pb, inkB, ink);

        // Vivid Swiss Vermilion (#FF3B2F) sculpted accents (Equator/Prime Meridian inlay, Datum Jewel,
        // Slotted Pivot Cap, and Knurled Thumb-Screw Clamp) with crisp 3D enamel shading!
        const vm = VERM[idx];
        if (vm > 0.02 && mat !== MAT_DIV_SLOT) {
          // Subtle 3D vermilion enamel shading: luminous warm vermilion highlight -> vivid #FF3B2F -> deep carmine shadow
          const vLit = sstep(0.55, 0.94, t);
          const vShad = sstep(0.45, 0.08, t);
          let vr = mix(vR, vHiR, vLit * 0.45);
          let vg = mix(vG, vHiG, vLit * 0.45);
          let vb = mix(vB, vHiB, vLit * 0.45);
          vr = mix(vr, vLoR, vShad * 0.42);
          vg = mix(vg, vLoG, vShad * 0.42);
          vb = mix(vb, vLoB, vShad * 0.42);

          // Keep a crisp carbon keyline right on the outer edge of the vermilion parts
          const keyEdge = isOuterEdge ? 0.55 : crease > 0.5 ? 0.45 : 0;
          vr = mix(vr, iR, keyEdge);
          vg = mix(vg, iG, keyEdge);
          vb = mix(vb, iB, keyEdge);

          r = mix(r, vr, vm);
          g = mix(g, vg, vm);
          b = mix(b, vb, vm);
        }

        CR[idx] = r;
        CG[idx] = g;
        CB[idx] = b;
      }
    }
  }

  // ---- PASS 4: 2x2 BOX DOWNSAMPLE TO TARGET RESOLUTION + FOREGROUND MASK ----
  const N = W * H;
  const rgba = new Uint8Array(N * 4);
  const fgMask = new Uint8Array(N); // 1 if any of the 2x2 sub-samples hit a 3D foreground object

  for (let py = 0; py < H; py++) {
    const gy0 = py * SS;
    for (let px = 0; px < W; px++) {
      const gx0 = px * SS;
      let r = 0, g = 0, b = 0;
      let fgHits = 0;
      for (let sy = 0; sy < SS; sy++) {
        const rOff = (gy0 + sy) * GW + gx0;
        for (let sx = 0; sx < SS; sx++) {
          const c = rOff + sx;
          r += CR[c];
          g += CG[c];
          b += CB[c];
          if (MAT[c] !== MAT_BG) fgHits++;
        }
      }
      const k = py * W + px;
      fgMask[k] = fgHits >= 2 ? 1 : 0;
      const o = k * 4;
      rgba[o] = cl(Math.round(r * 0.25 * 255), 0, 255);
      rgba[o + 1] = cl(Math.round(g * 0.25 * 255), 0, 255);
      rgba[o + 2] = cl(Math.round(b * 0.25 * 255), 0, 255);
      rgba[o + 3] = 255;
    }
  }

  // Subtle archival paper micro-speckle via Xoshiro128 strictly on print rag paper (<= +-1.5 RGB)
  if (passPeel === 'print') {
    const rng = new Xoshiro128(0xf30a1957);
    for (let k = 0; k < N; k++) {
      if (fgMask[k]) {
        rng.nextFloat();
        continue;
      }
      const jitter = Math.round((rng.nextFloat() - 0.5) * 2.2);
      if (jitter === 0) continue;
      const o = k * 4;
      rgba[o] = cl(rgba[o] + jitter, 0, 255);
      rgba[o + 1] = cl(rgba[o + 1] + jitter, 0, 255);
      rgba[o + 2] = cl(rgba[o + 2] + jitter, 0, 255);
    }
  }

  // ---- PASS 5: CRISP 6-COLUMN SWISS ARCHITECTURAL HAIRLINE GRID & TYPOGRAPHY (`hud !== false`) ----
  if (showHud && passPeel === 'print') {
    const invS = 1.0 / view.s;
    const toPxX = (rx: number): number => (rx - view.ox) * invS;
    const toPxY = (ry: number): number => (ry - view.oy) * invS;

    // Canonical Swiss 6-column layout metrics in 480x360 ref space, mapped cleanly to pixel space!
    const L = f30Layout(REF_W, REF_H);
    const ruleW = max(1.0, invS * 1.0);

    // Helper: crisp SDF hairline / bar masked cleanly behind the 3D sculpted subjects!
    const ruleBehind = (
      rx0: number,
      ry0: number,
      rx1: number,
      ry1: number,
      rgb: Rgb = C_INK,
      alpha = 0.92,
      respectFg = true,
    ): void => {
      const x0 = toPxX(rx0);
      const y0 = toPxY(ry0);
      const x1 = toPxX(rx1);
      const y1 = toPxY(ry1);
      if (x1 < -1 || y1 < -1 || x0 > W + 1 || y0 > H + 1) return;
      paintSdfRgba(
        rgba,
        W,
        H,
        x0,
        y0,
        x1,
        y1,
        (x, y) => {
          if (respectFg) {
            const ix = cl(floor(x), 0, W - 1);
            const iy = cl(floor(y), 0, H - 1);
            if (fgMask[iy * W + ix]) return 2.0;
          }
          return sdRect(x, y, x0, y0, x1, y1);
        },
        [rgb[0], rgb[1], rgb[2]],
        alpha,
      );
    };

    // 1) Six primary vertical Swiss column rules (`c = 0..6`), extending seamlessly across aspect margins
    const topExt = min(0, view.oy - 2);
    const botExt = max(REF_H, view.oy + H * view.s + 2);
    const rwRef = 5 * L.U;
    const halfRule = (ruleW * 0.5) * view.s;
    for (let c = 0; c <= 6; c++) {
      const cx = c === 6 ? REF_W - halfRule : c === 0 ? halfRule : c * L.U;
      ruleBehind(cx - halfRule, topExt, cx + halfRule, botExt, C_INK, 0.88, true);
    }

    // 2) Primary horizontal header rule (`yA`, under `FORMA`) and foot datum rule (`yB`, under dividers)
    ruleBehind(0, L.yA - halfRule, rwRef, L.yA + halfRule, C_INK, 0.92, true);
    ruleBehind(0, L.yB - halfRule, rwRef, L.yB + halfRule, C_INK, 0.94, true);

    // 3) Architectural foot vernier ruler: 18 crisp graduated ticks per column (90 total across cols 1..5)
    for (let t = 0; t <= 90; t++) {
      const tx = (t * L.U) / 18;
      const isCol = t % 18 === 0;
      const isThird = t % 3 === 0;
      const lenRef = isCol ? L.s * 0.18 : isThird ? L.s * 0.105 : L.s * 0.055;
      const tw = (isCol ? halfRule * 1.15 : halfRule * 0.85);
      ruleBehind(tx - tw, L.yB, tx + tw, L.yB + lenRef, C_INK, isCol ? 0.94 : isThird ? 0.82 : 0.68, false);
    }

    // 4) Monumental Swiss Grotesk Lockup: `FORMA` (top-left across cols 1..5) & 90-deg `SYSTEM` (col 6)
    const capFPx = max(8, L.capF * invS);
    const capSPx = max(8, L.capS * invS);
    drawGroteskTextRgba(
      rgba,
      W,
      H,
      toPxX(L.pad),
      toPxY(L.top),
      'FORMA',
      [C_INK[0], C_INK[1], C_INK[2]],
      { capHeightPx: capFPx, weight: WEIGHT, opacity: 0.98 },
    );
    drawGroteskTextRgba(
      rgba,
      W,
      H,
      toPxX(L.systemX),
      toPxY(L.top),
      'SYSTEM',
      [C_INK[0], C_INK[1], C_INK[2]],
      { capHeightPx: capSPx, weight: WEIGHT, orientation: 'vertical_ccw', opacity: 0.98 },
    );

    // 5) Column-head datum bars: solid carbon ink over column 1, solid Swiss vermilion over column 6
    const barH = max(2.2, L.s * 0.068);
    ruleBehind(0, 0, L.U, barH, C_INK, 0.98, false);
    ruleBehind(rwRef + halfRule, 0, REF_W, barH, C_VERMILION, 0.98, false);

    // 6) Footer Swiss Vermilion Index Marker (`■ F30 / 06`) + Carbon-Ink Column Numerals (`03`, `04`, `05`)
    const capIRef = max(9.6, L.s * 0.215);
    const yIRef = min(REF_H - capIRef - 2.5, L.yB + L.s * 0.31);
    // Crisp vermilion square swatch
    ruleBehind(L.pad, yIRef, L.pad + capIRef, yIRef + capIRef, C_VERMILION, 0.98, false);

    const xIRef = L.pad + capIRef * 1.55;
    const capIPx = max(10, capIRef * invS);
    const idxMetrics = drawGroteskTextRgba(
      rgba,
      W,
      H,
      toPxX(xIRef),
      toPxY(yIRef),
      'F30 / 06',
      [C_VERMILION[0], C_VERMILION[1], C_VERMILION[2]],
      { capHeightPx: capIPx, weight: WEIGHT, opacity: 0.98 },
    );
    const endIRef = xIRef + idxMetrics.widthPx * view.s;

    // Column index numerals (`03`, `04`, `05`) yielding cleanly to the `F30 / 06` index marker
    const capNRef = max(10.0, L.s * 0.195);
    const capNPx = max(10, capNRef * invS);
    for (let c = 1; c < 5; c++) {
      if (c * L.U < endIRef + capIRef * 0.9) continue;
      drawGroteskTextRgba(
        rgba,
        W,
        H,
        toPxX(c * L.U + L.pad),
        toPxY(yIRef + capIRef - capNRef),
        `0${c + 1}`,
        [C_INK[0], C_INK[1], C_INK[2]],
        { capHeightPx: capNPx, weight: WEIGHT, opacity: 0.96 },
      );
    }
  }

  return rgba;
}

// ============================================================================
// 7. PUBLIC SHOWCASE & DETERMINISTIC PNG EXPORTS
// ============================================================================
export const SHOWCASE: Showcase = {
  code: 'F30',
  id: ID,
  title: 'Neo-Swiss Architectural Grid & Swell-Line',
  subject:
    'Sculpted 3D meridian-engraved architectural sphere with carved V-groove parallels, Swiss vermilion equator and prime meridian inlay, and datum bezel jewel beside precision 3D brass-and-steel Geometer Dividers with diamond-beveled legs, stepped slotted vermilion pivot pin, graduated wing-sector arc, and knurled thumb-screw clamp, shaded in classical copperplate swell-line burin engraving on warm mineral cotton rag paper with a crisp 6-column Swiss architectural hairline grid, monumental FORMA and 90-degree SYSTEM grotesk lockup, and vermilion F30 / 06 index markers',
  render,
};

/** Deterministic PNG bytes of the F30 plate (equal inputs always produce byte-identical output). */
export function renderF30Png(
  width = 640,
  height = 480,
  opts?: ShowcaseRenderOptions,
): Uint8Array {
  const w = max(32, floor(width));
  const h = max(32, floor(height));
  return encodePng(w, h, render(w, h, opts));
}
