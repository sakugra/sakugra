// B08 Carved Linocut Woodblock — "Moon Bridge" (v14 Overhaul):
// Faithfully preserves the Before plate's iconic two-block reduction woodcut soul and graphic
// choreography while elevating every element through a true 3D G-buffer and master-carver
// gouge chiaroscuro:
//   - Block 1 (Vermilion Cinnabar #9C3A2B): one solid, unbroken full moon with cherry-wood
//     plank grain (`mokume`), radial hand-burnished `baren` glow, subtle ~0.8px registration
//     trapped cleanly under the key block, a gouged vermilion river reflection column, and a
//     bottom-right carved crescent artist chop seal.
//   - Block 2 (Velvety Sumi #111014 with Charred Walnut Umber #362722 undertone):
//     * Raymarched 3D SDF Kasa-hatted Ronin standing on the bridge crown facing left — woven
//       conical bamboo kasa with radial ribs & apex knob, sculpted 3/4-left jaw under the
//       shadowed brim, wind-whipped double scarf/hat-cord ribbons, layered haori coat with
//       billowing back sleeve, bent sword-drawing arm gripping a diamond-wrapped katana hilt
//       with iron tsuba guard & gently curved lacquered scabbard, wrapped obi sash, deeply
//       pleated flared hakama with heroic stance gap, and grounded zori sandals. Selective
//       3D-normal-driven white-line woodcut gouge highlights sculpt his form while preserving
//       an unmistakable, commanding sumi silhouette against the vermilion moon.
//     * Sculpted 3D Arched Timber Drum Bridge (`taiko-bashi`) with beveled cylindrical top rail,
//       mid-rail, chamfered newel posts crowned with lathe-turned 3D bronze `giboshi` onion-dome
//       finials, perspective planked deck & heavy laminated arch stringer, cylindrical river
//       pilings with diagonal knee-braces & mortised `nuki` tie-beam, seamlessly leveling onto
//       sculpted terraced stone-masonry abutments and rocky riverbanks with outer shoreline reeds.
//     * Potential-flow sky u-gouges curving gracefully around a clean sumi collar around the
//       moon (figure-ground law: only the ronin and bridge ever cross the moon), carved star
//       chips in the dark upper pockets, luminous open-cut horizontal river mist shelves, and
//       3D perspective undulating river swells carved with sweeping horizontal gouges.
//     * Top-left vertical double-ruled carved cartouche with procedural calligraphic strokes.
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  sin,
  cos,
  atan2,
  exp,
  pow,
  PI,
  TAU,
  Xoshiro128,
  drawGroteskTextRgba,
} from '@sakugra/contracts';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type C3 = readonly [number, number, number];
type V3 = readonly [number, number, number];

// Canonical B08 Carved Linocut Woodblock palette:
// ['111014', '362722', '9c3a2b', 'e8d8c3'], bg '111014'
const INK: C3 = [0x11, 0x10, 0x14]; // #111014 deep pine-soot sumi ink
const UMBER: C3 = [0x36, 0x27, 0x22]; // #362722 charred walnut woodblock shadow / grain undertone
const RED: C3 = [0x9c, 0x3a, 0x2b]; // #9C3A2B vermilion cinnabar woodblock red
const RED_WARM: C3 = [0xb0, 0x46, 0x33]; // hand-burnished baren warm center glow
const RED_DEEP: C3 = [0x82, 0x2d, 0x21]; // rich vermilion perimeter ink edge
const PAPER: C3 = [0xe8, 0xd8, 0xc3]; // #E8D8C3 warm mulberry washi paper

// Reference composition canvas (480x360 = exact 1.5x of Before plate's 320x240)
const REF_W = 480;
const REF_H = 360;

// Iconic Moon Bridge layout anchors (exact 1.5x Before-plate placement)
const MX = 273; // Vermilion full moon center X (182 * 1.5)
const MY = 144; // Vermilion full moon center Y (96 * 1.5)
const MR = 102; // Moon radius (68 * 1.5)
const RC = MR + 14; // Sumi collar radius: keeps moon perimeter razor-clean from sky gouges
const MIST_TOP = 249; // Top of river mist band (166 * 1.5)
const WL = 279; // River waterline (186 * 1.5)
const FX = 255; // Ronin stance center on bridge crown (170 * 1.5)
const FY = 225; // Bridge crown deck level (150 * 1.5)

// Object IDs (ordered back-to-front for crisp carved relief separation)
const O_SKY = 0;
const O_MOON = 1;
const O_MIST = 2;
const O_WATER = 3;
const O_PILE = 4;
const O_DECK = 5;
const O_RONIN = 6;
const O_RAIL = 7;
const O_BANK = 8;
const O_REED = 9;

// Material IDs for rich Base Tone, Normals/Shadow, Clay Geometry, and Woodblock Print passes
const M_SKY = 0;
const M_MOON = 1;
const M_MIST = 2;
const M_WATER = 3;
const M_WATER_REF = 4;
const M_PILE = 5;
const M_BRIDGE_DECK = 6;
const M_BRIDGE_ARCH = 7;
const M_BRIDGE_RAIL = 8;
const M_FINIAL = 9;
const M_KASA = 10;
const M_SKIN = 11;
const M_SCARF = 12;
const M_HAORI = 13;
const M_OBI = 14;
const M_HAKAMA = 15;
const M_FOOT = 16;
const M_KATANA_HILT = 17;
const M_TSUBA = 18;
const M_KATANA_SAYA = 19;
const M_BANK_STONE = 20;
const M_BANK_EARTH = 21;
const M_REED = 22;

// Helpers
const cl = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const cl01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const sq = (v: number): number => v * v;
const fract = (x: number): number => x - Math.floor(x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));
const ss = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const smin = (a: number, b: number, k: number): number => {
  const h = cl01(0.5 + (0.5 * (b - a)) / k);
  return b + (a - b) * h - k * h * (1 - h);
};
const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};

// Dramatic lunar backlight from the vermilion moon behind-right + crisp high-left night-sky rim
const L_MOON = unit3(0.24, -0.34, -0.91); // Backlight from behind the ronin & bridge
const L_RIM = unit3(0.46, -0.78, 0.42); // High moon-corona grazing rim light
const L_KEY = unit3(-0.38, -0.62, 0.69); // Subtle cool sky key for clay & gouge facet read
const H_RIM = unit3(L_RIM[0], L_RIM[1], L_RIM[2] + 1);

// Deterministic integer hash & smooth value noise (zero Math.random)
function hash2(x: number, y: number, s = 0): number {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function vnoise(x: number, y: number, s = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, s);
  const b = hash2(ix + 1, iy, s);
  const c = hash2(ix, iy + 1, s);
  const d = hash2(ix + 1, iy + 1, s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x: number, y: number, s = 0): number {
  return (
    0.52 * vnoise(x, y, s) +
    0.30 * vnoise(x * 2.09 + 7.1, y * 2.09 + 11.3, s + 3) +
    0.18 * vnoise(x * 4.21 + 19.7, y * 4.21 + 5.9, s + 7)
  );
}

function sdCap2D(px: number, py: number, ax: number, ay: number, bx: number, by: number, ra: number, rb: number): number {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay || 1;
  const h = cl01((pax * bax + pay * bay) / denom);
  return Math.hypot(pax - bax * h, pay - bay * h) - (ra + (rb - ra) * h);
}

function sdCap3D(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  ra: number,
  rb: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const denom = bax * bax + bay * bay + baz * baz || 1;
  const h = cl01((pax * bax + pay * bay + paz * baz) / denom);
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - (ra + (rb - ra) * h);
}

function sdEll3D(px: number, py: number, pz: number, rx: number, ry: number, rz: number): number {
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  if (k0 < 1e-6) return -Math.min(rx, ry, rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return (k0 * (k0 - 1)) / (k1 || 1);
}

function sdBox3D(px: number, py: number, pz: number, bx: number, by: number, bz: number, r = 0): number {
  const qx = Math.abs(px) - bx;
  const qy = Math.abs(py) - by;
  const qz = Math.abs(pz) - bz;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

// ============================================================================
// 1. ARCHED DRUM BRIDGE CURVE & STRUCTURAL LAYOUT (EXTENDS CLEANLY FOR 16:9)
// ============================================================================
function deckY(x: number): number {
  const dx = x - FX;
  const adx = Math.abs(dx);
  const span = 230;
  if (adx <= span) {
    return FY + 0.00147 * dx * dx;
  }
  const over = adx - span;
  const yEdge = FY + 0.00147 * span * span;
  const slope = 2 * 0.00147 * span;
  return yEdge + 18 * (1 - exp(-(slope * over) / 18));
}

function deckSlope(x: number): number {
  return (deckY(x + 0.5) - deckY(x - 0.5));
}

// Newel post positions spaced symmetrically around the ronin crown (wide clean central bay!)
const POSTS: readonly number[] = [
  -87, -49, -11, 27, 65, 103, 141, 179, 217,
  293, 331, 369, 407, 445, 483, 521, 559, 597,
];

// Heavy cylindrical timber river pilings under the span
const PILES: readonly number[] = [68, 126, 184, 224, 286, 326, 384, 442];

// Sculpted riverbank abutment crest profile (smooth organic taper into water, extends cleanly for 16:9)
function bankCrestY(x: number): number {
  const edgeLeft = 82;
  const edgeRight = 398;
  if (x >= edgeLeft && x <= edgeRight) return 1e9;
  const distIn = x < edgeLeft ? edgeLeft - x : x - edgeRight;
  const t = cl01(distIn / 86);
  // Smooth S-curved shoreline rising from water (308) up under bridge landings (~256) and leveling out in 16:9
  const rise = 48 * powPos(t, 1.38);
  const beyond = Math.max(0, distIn - 86);
  const terrace = 10 * (1 - exp(-beyond / 75));
  const undul = 2.8 * (vnoise(x * 0.075, 1.4, 90) - 0.5);
  return 306 - rise - terrace + undul;
}

// Smooth tapered outer shoreline slope edge so banks descend organically into the river without a vertical seam
function bankWaterDepth(x: number, y: number): number {
  const crest = bankCrestY(x);
  if (y <= crest) return -1;
  const edgeLeft = 82;
  const edgeRight = 398;
  const distIn = x < 240 ? edgeLeft - x : x - edgeRight;
  const maxDepth = 12 + distIn * 1.18;
  const dep = y - crest;
  if (dep > maxDepth) return -1;
  return dep;
}

// ============================================================================
// 2. 3D SCULPTED SDF RONIN (RAYMARCHED IN LOCAL SPACE AROUND BRIDGE CROWN)
// ============================================================================
// Local coordinates: u = rx - FX (right), v = ry - FY (down, 0 = deck crown), +z toward viewer
// Dynamic iaijutsu contrapposto stance: facing left into the night wind, low-slung wide concave
// bamboo kasa tilted broodingly over his gaze, taut left arm poised on the katana hilt with a
// crisp vermilion negative-space window inside the elbow crook, sweeping wind-torn haori cloak
// & layered double scarf streaming rightward, cinched obi waist, and wide-braced asymmetric
// wind-swept hakama planted firmly on the arched drum bridge.
interface RoninHit {
  readonly d: number;
  readonly mat: number;
}

function evalRoninSDF(u: number, v: number, z: number): RoninHit {
  let dBest = 1e6;
  let matBest = M_HAORI;

  const take = (d: number, mat: number): void => {
    if (d < dBest) {
      dBest = d;
      matBest = mat;
    }
  };

  // --- A. WIDE CONCAVE WOVEN BAMBOO KASA (`RONINGASA`) SEATED BROODINGLY OVER THE BROW ---
  // Wider, lower-crowned concave bell profile tilted broodingly DOWN-LEFT toward his gaze so the
  // left eaves shadow his eyes dramatically while the right eaves lift gently into the wind!
  if (v < -88 && v > -128 && u > -44 && u < 40) {
    const hu = u + 2.2;
    const hz = z - 1.5;
    // +0.075 * hu tilts the left brim (-u) LOWER down over his eyes and lifts the back-right brim!
    const tiltV = v + 100.5 + 0.075 * hu - 0.035 * hz;
    const r = Math.hypot(hu, hz);
    const rn = cl01(r / 35.5);
    // Graceful traditional concave `sandogasa` bell curve (gentle dome crown flaring out to wide eaves)
    const coneV = -15.0 + 12.0 * powPos(rn, 0.88) + 6.4 * rn * rn;
    const shellThick = mix(2.3, 1.15, rn);
    const ang = atan2(hz, hu);
    // Sculpted woven bamboo radial ribs + concentric rattan binding rings
    const rib = 0.28 * cos(ang * 24) * ss(4.5, 13, r) * ss(36.0, 31.5, r);
    const ring = 0.16 * sin(r * 1.05) * ss(6.0, 12, r);
    const vDist = Math.abs(tiltV - coneV) - shellThick + rib + ring;
    const brimCut = r - 35.8;
    const dCone = Math.max(vDist * 0.85, brimCut);
    const brimV = -15.0 + 12.0 + 6.4;
    const dBrim = Math.hypot(r - 35.2, tiltV - brimV) - 1.3;
    const dKnob = Math.hypot(hu, tiltV + 16.0, hz) - 2.25;
    const dCapRing = Math.hypot(r - 5.2, tiltV + 12.8) - 1.05;
    // Deep woven bamboo inner crown-ring (`gotoku`) seating the kasa seamlessly over the brow (zero gap!)
    const dLiner = sdEll3D(hu, tiltV + 3.2, hz, 9.6, 5.4, 9.6);
    let dKasa = smin(dCone, dBrim, 1.1);
    dKasa = smin(dKasa, dKnob, 0.8);
    dKasa = smin(dKasa, dCapRing, 0.7);
    dKasa = smin(dKasa, dLiner, 1.4);
    take(dKasa, M_KASA);
  }

  // --- B. HEAD, SHARP 3/4-LEFT JAW PROFILE, NECK & HIGH WRAPPED TRAVELER COLLAR ---
  if (v < -76 && v > -106 && u > -18 && u < 16) {
    const dCranium = sdEll3D(u + 3.0, v + 95.2, z - 1.5, 6.4, 7.2, 6.6);
    // Sharp determined jaw & chin tucked cleanly under the brooding left kasa brim
    const dJaw = sdCap3D(u, v, z, -5.0, -93.8, 2.4, -9.4, -89.8, 3.2, 2.3, 1.25);
    const dChin = sdCap3D(u, v, z, -9.4, -89.8, 3.2, -3.0, -87.8, 2.0, 1.25, 2.2);
    const dNeck = sdCap3D(u, v, z, -1.8, -89.5, 0.6, -1.0, -80.5, 0.4, 4.2, 5.0);
    // High wind-wrapped traveler's neck scarf (`maki`) flowing cleanly into the cape collar
    const dNeckWrap = sdEll3D(u + 0.8, v + 82.5, z - 0.5, 9.4, 4.6, 7.6);
    let dHead = smin(dCranium, dJaw, 1.6);
    dHead = smin(dHead, dChin, 1.3);
    dHead = smin(dHead, dNeck, 1.8);
    take(dHead, M_SKIN);
    take(dNeckWrap, M_SCARF);
  }

  // --- C. LONG WIND-WHIPPED DOUBLE SCARF & HAT-CORD RIBBONS STREAMING RIGHT ---
  if (u > -4 && u < 68 && v > -106 && v < -74) {
    const t = cl01((u + 2.0) / 63.0);
    const vc1 = -85.0 - 6.8 * powPos(t, 0.85) + 4.4 * sin(t * 5.6 - 0.35) * powPos(t, 0.78);
    const zc1 = -2.2 + 4.2 * cos(t * 4.4 + 0.4) * t;
    const hHalf = mix(3.2, 0.55, powPos(t, 0.85)) * (0.86 + 0.18 * sin(t * 8.5));
    const zHalf = mix(2.4, 0.75, t);
    const endCap1 = Math.max(0, u - 61.5);
    const startCap1 = Math.max(0, -2.5 - u);
    const dScarf1 =
      Math.hypot(Math.max(0, Math.abs(v - vc1) - hHalf * 0.44), (z - zc1) * (hHalf / zHalf), endCap1, startCap1) -
      hHalf * 0.56;

    const t2 = cl01((u - 1.0) / 48.0);
    const vc2 = -89.2 - 1.6 * t2 + 3.2 * sin(t2 * 7.2 + 1.1) * t2;
    const zc2 = 0.8 - 2.6 * sin(t2 * 5.2) * t2;
    const r2 = mix(1.05, 0.36, t2);
    const endCap2 = Math.max(0, u - 49.0);
    const startCap2 = Math.max(0, 0.5 - u);
    const dScarf2 = Math.hypot(v - vc2, z - zc2, endCap2, startCap2) - r2;

    take(Math.min(dScarf1, dScarf2), M_SCARF);
  }

  // --- D. NATURAL SLOPED SHOULDERS, TAPERED ATHLETIC TORSO, SWEEPING WIND-TORN CAPE & KIMONO SWORD ARM ---
  if (v > -89 && v < -32 && u > -42 && u < 56) {
    // Graceful sloping human trapezius & shoulders (no flat boxy shelf!)
    const dTrapL = sdCap3D(u, v, z, -2.0, -82.5, 0.5, -14.2, -75.5, 1.8, 4.6, 5.4);
    const dTrapR = sdCap3D(u, v, z, 1.5, -82.5, 0.0, 14.5, -75.8, -0.5, 4.8, 5.8);

    // Tapered athletic V-torso curving cleanly into a narrow cinched obi waist at v = -50
    const tv = cl01((v + 81) / 31);
    const torsoCX = mix(-0.8, 0.5, tv);
    const halfW = mix(14.0, 9.6, powPos(tv, 0.90));
    const halfD = mix(8.8, 7.2, tv);
    const lapelFold = 0.55 * sin((u - 1.0) * 0.50 + v * 0.08) * ss(0, 10, Math.abs(u + 1.0));
    const dTorso =
      sdBox3D(u - torsoCX, v + 65.5, z - 0.5, Math.max(2.0, halfW - 2.8), 15.0, Math.max(2.0, halfD - 2.6), 3.4) +
      lapelFold * 0.35;

    // Crossed kimono inner collar V
    const dCollarL = sdCap3D(u, v, z, -5.8, -81.8, 4.2, 0.6, -70.0, 8.2, 2.0, 1.6);
    const dCollarR = sdCap3D(u, v, z, 5.4, -81.8, 3.8, -2.6, -71.2, 7.8, 2.0, 1.6);

    // SWEEPING WIND-BLOWN TRAVELER'S `HAORI` MANTLE / CAPE flowing seamlessly right off the right shoulder!
    // Unbroken silhouette curve from shoulder crest (u = 6, v = -80) sweeping wide & low out to a fierce wind-tossed tip (u = 44)!
    let dCloak = 1e6;
    if (u > 4 && v > -82 && v < -34) {
      const ct = cl01((u - 5.0) / 39.0);
      // Smooth continuous upper cape arc flowing directly out of the right shoulder (zero shoulder pinch!)
      const topEdge = -79.2 + 24.5 * powPos(ct, 1.42) + 1.4 * sin(ct * 4.2);
      // Lower cape hem sweeping gracefully down past the hip and curving up into a sharp wind-whipped point!
      const botEdge = -40.5 - 12.0 * powPos(ct, 0.95) + 2.4 * sin(ct * 7.2 + 0.6) * ct;
      const midV = (topEdge + botEdge) * 0.5;
      const halfH = Math.max(0.45, (botEdge - topEdge) * 0.5);
      // Gentle sculptural cloth undulation (smooth S-wave drapery, zero polka-dot bumps!)
      const waveZ = -2.5 + 2.4 * sin(ct * 4.0 - (v + 65) * 0.08);
      const clothThick = mix(4.6, 1.15, powPos(ct, 0.72));
      const dVertical = Math.abs(v - midV) - halfH;
      const dDepth = Math.abs(z - waveZ) - clothThick;
      const dTail = u - (44.0 - 3.2 * sin((v + 54) * 0.42));
      const dRoot = 4.5 - u;
      dCloak =
        Math.hypot(Math.max(0, dVertical), Math.max(0, dDepth), Math.max(0, dTail), Math.max(0, dRoot)) +
        Math.min(Math.max(dVertical, dDepth, dTail, dRoot), 0);
    }

    // Secondary lower wind-flared `haori` coat hem tail fluttering rightward just above the scabbard!
    let dCoatTail = 1e6;
    if (u > 5 && v > -58 && v < -34) {
      const lt = cl01((u - 7.0) / 25.0);
      const topL = -56.0 + 7.5 * powPos(lt, 1.1);
      const botL = -38.5 - 6.8 * powPos(lt, 0.85) + 1.5 * sin(lt * 7.0);
      const midL = (topL + botL) * 0.5;
      const hhL = Math.max(0.4, (botL - topL) * 0.5);
      const dV = Math.abs(v - midL) - hhL;
      const dZ = Math.abs(z + 2.2 - 1.6 * sin(lt * 4.5)) - mix(3.2, 1.0, lt);
      const dX = Math.max(6.5 - u, u - 31.5);
      dCoatTail = Math.hypot(Math.max(0, dV), Math.max(0, dZ), Math.max(0, dX)) + Math.min(Math.max(dV, dZ, dX), 0);
    }

    // BENT SWORD-DRAWING FRONT ARM WITH FULL DRAPED KIMONO SLEEVE (`TAMOTO`):
    // Full sculptural kimono shoulder/upper-arm volume + graceful draped outer elbow sleeve while
    // preserving a crisp triangular NEGATIVE-SPACE WINDOW of glowing vermilion moon between arm & waist!
    const dUpperArm = sdCap3D(u, v, z, -13.0, -75.8, 2.0, -31.8, -66.5, 5.8, 5.3, 4.4);
    const dForeArm = sdCap3D(u, v, z, -31.8, -66.5, 5.8, -18.2, -54.2, 11.2, 4.0, 2.9);
    const dHand = sdEll3D(u + 17.8, v + 53.8, z - 12.2, 3.6, 3.2, 3.6);
    // Draped samurai kimono sleeve pouch (`tamoto`) hanging gracefully along the outer elbow & upper forearm
    const dOuterSleeve = sdCap3D(u, v, z, -24.8, -70.8, 4.0, -34.2, -57.8, 5.2, 5.0, 2.4);
    const dSleeveDrape = sdCap3D(u, v, z, -34.2, -57.8, 5.2, -25.8, -56.2, 7.6, 2.4, 2.6);

    let dHaori = smin(dTorso, dTrapL, 2.6);
    dHaori = smin(dHaori, dTrapR, 2.8);
    dHaori = smin(dHaori, dCloak, 3.8);
    dHaori = smin(dHaori, dCoatTail, 2.2);
    dHaori = smin(dHaori, dUpperArm, 2.4);
    dHaori = smin(dHaori, dForeArm, 1.8);
    dHaori = smin(dHaori, dOuterSleeve, 2.2);
    dHaori = smin(dHaori, dSleeveDrape, 1.8);
    dHaori = smin(dHaori, dCollarL, 1.1);
    dHaori = smin(dHaori, dCollarR, 1.1);
    dHaori = smin(dHaori, dHand, 1.1);
    take(dHaori, M_HAORI);
  }

  // --- E. CINCHED WRAPPED SILK OBI WAIST SASH ---
  if (v > -58 && v < -43 && Math.abs(u) < 18) {
    const obiBands = 0.34 * sin((v + 50.5) * 1.55);
    const dObi = sdEll3D(u - 0.3, v + 50.5, z - 0.8, 12.4, 4.9, 9.6) + obiBands;
    take(dObi, M_OBI);
  }

  // --- F. KATANA: WRAPPED HILT (`TSUKA`), IRON `TSUBA`, LONG CURVED SCABBARD (`SAYA`) ---
  if (v > -74 && v < -22 && u > -48 && u < 58) {
    // Hilt jutting forward-up-left with crisp martial angle under the poised drawing hand
    const hAx = -14.0, hAy = -52.2, hAz = 11.4;
    const hBx = -40.5, hBy = -64.2, hBz = 14.8;
    const pax = u - hAx, pay = v - hAy, paz = z - hAz;
    const bax = hBx - hAx, bay = hBy - hAy, baz = hBz - hAz;
    const hLen2 = bax * bax + bay * bay + baz * baz;
    const hh = cl01((pax * bax + pay * bay + paz * baz) / hLen2);
    const wrap = 0.24 * sin(hh * 28.0) * ss(0.06, 0.14, hh) * ss(0.96, 0.88, hh);
    const dHilt =
      Math.hypot(pax - bax * hh, pay - bay * hh, paz - baz * hh) - (2.25 - 0.28 * hh + wrap);
    const dPommel = Math.hypot(u - hBx, v - hBy, z - hBz) - 2.2;
    take(smin(dHilt, dPommel, 0.55), M_KATANA_HILT);

    // Sculpted circular iron `tsuba` guard perpendicular to blade axis
    const tx = u + 13.8, ty = v + 52.0, tz = z - 11.2;
    const along = tx * -0.90 + ty * -0.41 + tz * 0.12;
    const rad = Math.sqrt(Math.max(0, tx * tx + ty * ty + tz * tz - along * along));
    const dTsuba = Math.hypot(Math.max(0, rad - 4.8), Math.max(0, Math.abs(along) - 0.82)) - 0.62;
    take(dTsuba, M_TSUBA);

    // Long, gracefully curved lacquered scabbard (`saya`) sweeping far behind the hip!
    const sAx = -12.5, sAy = -51.4, sAz = 10.2;
    const sBx = 51.5, sBy = -30.5, sBz = 1.5;
    const spx = u - sAx, spy = v - sAy, spz = z - sAz;
    const sbx = sBx - sAx, sby = sBy - sAy, sbz = sBz - sAz;
    const sLen2 = sbx * sbx + sby * sby + sbz * sbz;
    const sh = cl01((spx * sbx + spy * sby + spz * sbz) / sLen2);
    // Graceful authentic katana `sori` curve
    const soriY = 3.2 * sh * (1 - sh);
    const dSaya =
      Math.hypot(spx - sbx * sh, spy - (sby * sh + soriY), spz - sbz * sh) - mix(2.5, 1.95, sh);
    const dKojiri = Math.hypot(u - sBx, v - sBy, z - sBz) - 2.2;
    take(smin(dSaya, dKojiri, 0.7), M_KATANA_SAYA);
  }

  // --- G. WIDE-BRACED ASYMMETRIC WIND-SWEPT PLEATED HAKAMA & GROUNDED ZORI SANDALS ---
  // Left leg braced taut forward-left against the wind; right leg billowing dramatically outward-right!
  if (v > -52 && v < 4 && u > -36 && u < 40) {
    const t = cl01((v + 50) / 49.5);
    const flutter = 3.6 * sin(v * 0.22 + 0.9) * powPos(t, 1.1);
    // Taut curved forward-left contour (wind pressing cloth onto leading thigh/shin) vs sweeping flared right hem!
    const uL = -11.5 - 12.8 * powPos(t, 0.88) - 1.5 * sin(t * PI);
    const uR = 12.0 + 16.5 * powPos(t, 0.95) + flutter;
    const uMid = (uL + uR) * 0.5;
    const uHalf = (uR - uL) * 0.5;
    const zHalf = mix(8.6, 11.2, t);
    const hemWave = 1.35 * sin(u * 0.34 - 0.5);

    // 5 dynamic architectural pleats curving subtly rightward with the wind
    const windShift = 2.6 * powPos(t, 1.3);
    const pleatPhase = ((u - uMid - windShift) / Math.max(8, uHalf)) * PI * 4.5;
    const pleats = 1.35 * cos(pleatPhase) * ss(0.05, 0.32, t);

    let dHakama =
      sdBox3D(u - uMid, v + 25.5 - hemWave * 0.35, z - 0.5, uHalf - 2.4, 24.0, zHalf - 2.4, 2.5) -
      pleats * 0.55;

    // Dramatic wide-braced inverted-V stance gap showing glowing vermilion moon between his planted legs!
    if (v > -30) {
      const gapT = cl01((v + 26.5) / 26.5);
      const gapCenter = mix(0.2, -1.2, gapT);
      const gapW = Math.max(0.5, (v + 26.5) * 0.31);
      const dGap = Math.abs(u - gapCenter) - gapW;
      const dGapTop = -(v + 26.5);
      const dCarve = -Math.max(dGap, dGapTop);
      dHakama = smax(dHakama, dCarve, 2.0);
    }

    // Crisp wind-rippled bottom hem revealing planted `kyahan`-wrapped ankles & `zori` sandals
    dHakama = smax(dHakama, v + 1.8 - hemWave * 0.75, 1.1);
    take(dHakama, M_HAKAMA);

    // Grounded zori sandals & ankle wraps planted firmly on the curved bridge arch!
    if (v > -7) {
      const dAnkL = sdCap3D(u, v, z, -14.8, -5.5, 2.0, -16.2, -0.5, 2.8, 2.6, 2.2);
      const dAnkR = sdCap3D(u, v, z, 12.8, -5.5, 1.0, 14.5, -0.4, 2.2, 2.6, 2.2);
      const dFootL = sdCap3D(u, v, z, -20.0, 0.2, 3.6, -11.2, -0.2, 2.0, 2.0, 1.7);
      const dFootR = sdCap3D(u, v, z, 10.2, -0.2, 1.6, 19.2, 0.2, 3.0, 1.8, 2.0);
      take(Math.min(smin(dAnkL, dFootL, 0.9), smin(dAnkR, dFootR, 0.9)), M_FOOT);
    }
  }

  return { d: dBest, mat: matBest };
}

function roninNormal(u: number, v: number, z: number): V3 {
  const e = 0.28;
  const dx = evalRoninSDF(u + e, v, z).d - evalRoninSDF(u - e, v, z).d;
  const dy = evalRoninSDF(u, v + e, z).d - evalRoninSDF(u, v - e, z).d;
  const dz = evalRoninSDF(u, v, z + e).d - evalRoninSDF(u, v, z - e).d;
  return unit3(dx, dy, dz);
}

function roninAO(u: number, v: number, z: number, n: V3): number {
  let occ = 0;
  let w = 0.55;
  for (let i = 1; i <= 3; i++) {
    const h = i * 2.4;
    const d = evalRoninSDF(u + n[0] * h, v + n[1] * h, z + n[2] * h).d;
    occ += w * cl01((h - d) / h);
    w *= 0.52;
  }
  return cl01(1 - occ * 0.85);
}

function traceRonin(rx: number, ry: number): {
  readonly hit: boolean;
  readonly z: number;
  readonly n: V3;
  readonly mat: number;
  readonly ao: number;
} {
  const u = rx - FX;
  const v = ry - FY;
  if (u < -48 || u > 69 || v < -128 || v > 5.0) {
    return { hit: false, z: -1e9, n: [0, 0, 1], mat: M_SKY, ao: 1 };
  }
  // Start ray in front of the full 3D kasa brim (z = 40) so the sweeping circular front eaves never clip!
  let z = 40.0;
  const zMin = -24.0;
  for (let step = 0; step < 56; step++) {
    const res = evalRoninSDF(u, v, z);
    if (res.d < 0.14) {
      const n = roninNormal(u, v, z);
      const ao = roninAO(u, v, z, n);
      return { hit: true, z, n, mat: res.mat, ao };
    }
    z -= res.d * 0.90;
    if (z < zMin) break;
  }
  return { hit: false, z: -1e9, n: [0, 0, 1], mat: M_SKY, ao: 1 };
}

// ============================================================================
// 3. 3D ARCHED DRUM BRIDGE, GIBOSHI FINIALS, PILINGS & STONE ABUTMENTS
// ============================================================================
interface SurfaceHit {
  hit: boolean;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  obj: number;
  mat: number;
  ao: number;
  aux: number; // extra carved relief hint (seam / rib / highlight flag)
}

function evalBridgeNearRail(rx: number, ry: number): SurfaceHit | null {
  const d = deckY(rx);
  if (ry < d - 34 || ry > d + 2) return null;

  const sl = deckSlope(rx);
  const invLen = 1 / Math.hypot(1, sl);
  // Upward arch normal in XY plane
  const upX = sl * invLen;
  const upY = -invLen;

  // 1. Curved rounded cylindrical top handrail (`kasagi`)
  const topY = d - 18.2;
  const distTop = (ry - topY) * invLen;
  if (Math.abs(distTop) <= 2.5) {
    const cy = cl(distTop / 2.5, -1, 1);
    const cz = Math.sqrt(Math.max(0.02, 1 - cy * cy));
    // Cylindrical normal rotated along arch slope
    const nx = -upX * cy;
    const ny = -upY * cy;
    return {
      hit: true,
      z: 25 + cz * 2.5,
      nx,
      ny,
      nz: cz,
      obj: O_RAIL,
      mat: M_BRIDGE_RAIL,
      ao: 0.88 + 0.12 * cz,
      aux: cy < -0.58 ? 1.0 : 0, // crisp moonlit top ridge
    };
  }

  // 2. Slender secondary mid-rail (`hirageta`)
  const midY = d - 9.4;
  const distMid = (ry - midY) * invLen;
  if (Math.abs(distMid) <= 1.35) {
    const cy = cl(distMid / 1.35, -1, 1);
    const cz = Math.sqrt(Math.max(0.02, 1 - cy * cy));
    return {
      hit: true,
      z: 23.5 + cz * 1.4,
      nx: -upX * cy,
      ny: -upY * cy,
      nz: cz,
      obj: O_RAIL,
      mat: M_BRIDGE_RAIL,
      ao: 0.78 + 0.18 * cz,
      aux: cy < -0.62 ? 0.72 : 0,
    };
  }

  // 3. Vertical chamfered newel posts & lathe-turned 3D bronze `giboshi` finials
  for (let i = 0; i < POSTS.length; i++) {
    const px = POSTS[i];
    const dx = rx - px;
    if (Math.abs(dx) > 5.2) continue;
    const pd = deckY(px);

    // Finial (`giboshi`): collar -> onion bulb -> lotus flange -> tapered spire
    const fy = ry - (pd - 23.2);
    if (fy >= -7.8 && fy <= 5.2) {
      let rad = 0;
      let slopeR = 0;
      if (fy < -3.6) {
        // Tapered lotus spire tip (-7.8..-3.6)
        const st = cl01((fy + 7.8) / 4.2);
        rad = 0.25 + 1.35 * powPos(st, 0.85);
        slopeR = -0.34;
      } else if (fy < -2.3) {
        // Crisp ornamental neck collar (-3.6..-2.3)
        rad = 1.95;
        slopeR = -0.1;
      } else if (fy < 2.2) {
        // Bulbous bronze onion dome (-2.3..+2.2)
        const bt = (fy + 0.1) / 2.4;
        rad = 3.65 * Math.sqrt(Math.max(0.04, 1 - bt * bt * 0.82));
        slopeR = bt * 0.65;
      } else {
        // Base neck collar (+2.2..+5.2)
        const nt = cl01((fy - 2.2) / 3.0);
        rad = mix(2.2, 2.75, nt);
        slopeR = -0.15;
      }
      if (Math.abs(dx) <= rad) {
        const cx = cl(dx / Math.max(0.25, rad), -1, 1);
        const cz = Math.sqrt(Math.max(0.02, 1 - cx * cx));
        const n = unit3(cx, slopeR, cz);
        return {
          hit: true,
          z: 27 + cz * rad,
          nx: n[0],
          ny: n[1],
          nz: n[2],
          obj: O_RAIL,
          mat: M_FINIAL,
          ao: 0.86 + 0.14 * cz,
          aux: fy < 0.8 && cx > -0.55 && cx < 0.65 ? 0.95 : 0,
        };
      }
    }

    // Chamfered wooden post shaft connecting top rail down into deck
    if (Math.abs(dx) <= 2.55 && ry >= pd - 19.0 && ry <= d + 1.5) {
      const cx = cl(dx / 2.55, -1, 1);
      // Chamfered square profile normal
      const nx = Math.abs(cx) > 0.62 ? Math.sign(cx) * 0.72 : cx * 0.22;
      const nz = Math.sqrt(Math.max(0.1, 1 - nx * nx));
      return {
        hit: true,
        z: 24 + nz * 2.5,
        nx,
        ny: 0,
        nz,
        obj: O_RAIL,
        mat: M_BRIDGE_RAIL,
        ao: 0.82,
        aux: Math.abs(cx) > 0.75 ? 0.35 : 0,
      };
    }
  }

  return null;
}

function evalBridgeDeckAndPilings(rx: number, ry: number): SurfaceHit | null {
  const d = deckY(rx);
  if (ry < d - 2.2 || ry > WL + 10) return null;

  const sl = deckSlope(rx);
  const invLen = 1 / Math.hypot(1, sl);
  const upX = sl * invLen;
  const upY = -invLen;

  // 1. Perspective wooden deck walkway & heavy laminated timber arch girder
  const relY = (ry - d) * invLen;
  if (relY >= -1.2 && relY <= 13.8) {
    // Upper walkway edge (beveled plank top catching moonlight!)
    if (relY < 3.4) {
      const t = cl01((relY + 1.2) / 4.6);
      const plankSeam = fract(rx / 13.5 + 0.18 * (vnoise(rx * 0.1, 2.0, 21) - 0.5)) < 0.09;
      const n = unit3(-upX * (1 - t * 0.6), -upY * (1 - t * 0.6) - 0.42 * (1 - t), 0.62 + 0.35 * t);
      return {
        hit: true,
        z: 14.5 + (1 - t) * 2.0,
        nx: n[0],
        ny: n[1],
        nz: n[2],
        obj: O_DECK,
        mat: M_BRIDGE_DECK,
        ao: plankSeam ? 0.55 : 0.90,
        aux: relY < 0.7 ? 1.0 : plankSeam ? -0.5 : 0.0,
      };
    }
    // Recessed horizontal rabbet seam separating deck plank from arch stringer
    const inSeam = relY >= 4.4 && relY <= 5.8;
    // Heavy laminated curved arch girder
    const gt = cl01((relY - 3.4) / 10.4);
    const botBevel = ss(0.75, 1.0, gt);
    const n = unit3(upX * botBevel * 0.55, upY * botBevel * 0.65 + 0.25 * gt, 0.92 - 0.32 * botBevel);
    const grain = 0.08 * sin(relY * 2.2 + 2.5 * vnoise(rx * 0.03, relY * 0.1, 24));
    return {
      hit: true,
      z: 12.0 - botBevel * 2.0,
      nx: n[0],
      ny: cl(n[1] + grain, -1, 1),
      nz: n[2],
      obj: O_DECK,
      mat: M_BRIDGE_ARCH,
      ao: inSeam ? 0.38 : 0.85 - 0.25 * botBevel,
      aux: inSeam ? 1.0 : 0.0,
    };
  }

  // 2. Substructure: cylindrical timber river pilings (`hashigui`), knee-braces & `nuki` crossbeam
  if (ry > d + 11.5 && ry <= WL + 7.5) {
    // Horizontal mortised `nuki` tie-beam spanning the pilings just above the waterline
    if (rx > 54 && rx < 454 && ry >= WL - 13.8 && ry <= WL - 9.8) {
      const cy = cl((ry - (WL - 11.8)) / 2.0, -1, 1);
      const cz = Math.sqrt(Math.max(0.04, 1 - cy * cy));
      return {
        hit: true,
        z: 4.5 + cz * 1.8,
        nx: 0,
        ny: cy * 0.75,
        nz: cz,
        obj: O_PILE,
        mat: M_PILE,
        ao: 0.72,
        aux: cy < -0.6 ? 0.65 : 0,
      };
    }

    // Vertical cylindrical pilings + diagonal mortised knee-braces beneath the arch
    for (let i = 0; i < PILES.length; i++) {
      const px = PILES[i];
      const dx = rx - px;
      if (Math.abs(dx) > 15) continue;
      const pd = deckY(px);
      if (pd > WL - 6) continue;

      // Main cylindrical piling
      if (Math.abs(dx) <= 3.1 && ry >= pd + 10 && ry <= WL + 5.5) {
        const cx = cl(dx / 3.1, -1, 1);
        const cz = Math.sqrt(Math.max(0.04, 1 - cx * cx));
        // Subtle water-ripple crescent right at the waterline edge
        const nearWL = Math.abs(ry - (WL + 2.2) - 0.55 * (1 - cx * cx)) < 0.75 && Math.abs(cx) > 0.22;
        return {
          hit: true,
          z: 5.5 + cz * 3.1,
          nx: cx,
          ny: 0,
          nz: cz,
          obj: O_PILE,
          mat: M_PILE,
          ao: 0.68 + 0.24 * cz,
          aux: nearWL ? 0.9 : 0,
        };
      }

      // Diagonal timber knee-brace struts near top of central pilings
      if (ry < pd + 32 && ry > pd + 10) {
        const braceL = sdCap2D(rx, ry, px - 2.0, pd + 27, px - 13.0, pd + 12.5, 1.35, 1.25);
        const braceR = sdCap2D(rx, ry, px + 2.0, pd + 27, px + 13.0, pd + 12.5, 1.35, 1.25);
        const db = Math.min(braceL, braceR);
        if (db < 0) {
          return {
            hit: true,
            z: 4.0,
            nx: braceL < braceR ? -0.45 : 0.45,
            ny: -0.45,
            nz: 0.76,
            obj: O_PILE,
            mat: M_PILE,
            ao: 0.62,
            aux: 0,
          };
        }
      }
    }
  }

  return null;
}

// ============================================================================
// 4. TERRACED STONE ABUTMENTS, ROCKY RIVERBANKS & OUTER SHORELINE REEDS
// ============================================================================
function evalBankAndReeds(rx: number, ry: number): SurfaceHit | null {
  // Sparse wind-bent shoreline reeds springing strictly from the far outer bank shoulders
  // (never entering the central moon or open mist window!)
  if ((rx < 68 || rx > 416) && ry > 224 && ry < 312) {
    const isLeft = rx < 240;
    const baseSet: readonly (readonly [number, number, number, number])[] = isLeft
      ? [
          [16, 286, 46, 0.26],
          [26, 288, 52, 0.34],
          [37, 292, 40, 0.42],
          [50, 296, 32, 0.48],
          [-18, 282, 48, 0.28],
          [-42, 278, 54, 0.22],
        ]
      : [
          [464, 286, 48, 0.28],
          [452, 289, 44, 0.36],
          [440, 293, 36, 0.44],
          [428, 297, 28, 0.50],
          [498, 282, 50, 0.25],
          [524, 278, 46, 0.22],
        ];
    for (let i = 0; i < baseSet.length; i++) {
      const [bx, by, len, bend] = baseSet[i];
      if (ry > by + 2 || ry < by - len - 3) continue;
      const t = cl01((by - ry) / len);
      // Wind blows cleanly from left to right (same wind direction as ronin's scarf!)
      const cx = bx + len * bend * t * t;
      const hw = mix(1.35, 0.28, t);
      const dx = rx - cx;
      if (Math.abs(dx) <= hw) {
        const nx = cl(dx / hw, -1, 1);
        const nz = Math.sqrt(Math.max(0.08, 1 - nx * nx));
        return {
          hit: true,
          z: 34 + nz,
          nx,
          ny: -0.25,
          nz,
          obj: O_REED,
          mat: M_REED,
          ao: 0.85,
          aux: t > 0.35 ? 0.5 : 0,
        };
      }
    }
  }

  const dep = bankWaterDepth(rx, ry);
  if (dep < 0) return null;
  const isLeft = rx < 240;
  const distFromShore = isLeft ? 78 - rx : rx - 402;

  // Sculpted cut-stone masonry abutment courses right under the bridge landings (tapering smoothly into shoreline!)
  const nearLanding = distFromShore > 10 && distFromShore < 74 && dep < 44 && dep < distFromShore * 0.92;
  if (nearLanding) {
    const courseH = 10.5;
    const row = Math.floor(dep / courseH);
    const localY = fract(dep / courseH);
    const stoneW = 19.5;
    const colShift = (row & 1) * 9.75;
    const stoneIdx = Math.floor((rx + colShift) / stoneW);
    const localX = fract((rx + colShift) / stoneW);
    const mortarH = localY < 0.14 || localY > 0.92;
    const mortarV = localX < 0.09 || localX > 0.93;
    const isMortar = mortarH || mortarV;
    // Individual carved stone top-bevel highlights (broken neatly inside each stone block, never a continuous stripe!)
    const topBevel = localY >= 0.14 && localY < 0.27 && localX > 0.16 && localX < 0.84;
    const sideBevel = !isMortar && localY >= 0.24 && localY < 0.72 && (isLeft ? localX > 0.84 : localX < 0.16);
    const slopeX = isLeft ? 0.42 : -0.42;
    const jitter = (hash2(stoneIdx, row, 94) - 0.5) * 0.22;
    const n = isMortar
      ? unit3(slopeX * 0.4, 0.35, 0.85)
      : topBevel
        ? unit3(slopeX * 0.5 + jitter, -0.78, 0.56)
        : unit3(slopeX + jitter, -0.18 + localY * 0.28, 0.84);
    const blockHash = hash2(stoneIdx, row, 97);
    return {
      hit: true,
      z: 28 + cl01(1 - dep / 80) * 6 - (isMortar ? 1.2 : 0),
      nx: n[0],
      ny: n[1],
      nz: n[2],
      obj: O_BANK,
      mat: M_BANK_STONE,
      ao: isMortar ? 0.32 : 0.78 - 0.22 * cl01(dep / 54),
      aux: topBevel && blockHash > 0.22 ? 1.0 : sideBevel && blockHash > 0.45 ? 0.65 : isMortar ? -1.0 : 0.0,
    };
  }

  // Faceted rocky embankment sloping smoothly into the dark river water
  const facet = fbm2(rx * 0.055, ry * 0.075, 92);
  const fx = fbm2(rx * 0.055 + 0.08, ry * 0.075, 92) - facet;
  const fy = fbm2(rx * 0.055, ry * 0.075 + 0.08, 92) - facet;
  const slopeX = isLeft ? 0.48 : -0.48;
  const crestEdge = dep < 3.4;
  const n = crestEdge
    ? unit3(slopeX * 0.6, -0.78, 0.56)
    : unit3(slopeX + fx * 3.8, -0.22 + fy * 3.8, 0.78);
  return {
    hit: true,
    z: 27 + cl01(1 - dep / 90) * 5,
    nx: n[0],
    ny: n[1],
    nz: n[2],
    obj: O_BANK,
    mat: M_BANK_EARTH,
    ao: 0.74 - 0.28 * cl01(dep / 65),
    aux: crestEdge ? 1.0 : 0.0,
  };
}

// ============================================================================
// 5. U-GOUGE CHISEL KERNELS (POTENTIAL-FLOW SKY, MIST, PERSPECTIVE WATER)
// ============================================================================
// Tapered woodblock u-gouge with hooked exit curl and authentic wood-chatter slivers
function uGouge(
  f: number,
  along: number,
  line: number,
  L: number,
  dens: number,
  hw0: number,
  seed: number,
): number {
  const off = hash2(line, seed, 1) * L;
  const cell = Math.floor((along + off) / L);
  const p = fract((along + off) / L);
  if (hash2(cell, line, seed + 2) > dens) return 0;
  const len = 0.58 + 0.36 * hash2(cell, line, seed + 3);
  if (p > len) return 0;
  const e = (2 * p) / len - 1;
  const hw =
    hw0 *
    (0.76 + 0.48 * hash2(cell, line, seed + 4)) *
    Math.sqrt(Math.max(0, 1 - e * e)) *
    (0.86 + 0.28 * vnoise(along * 0.22, line, seed + 5));
  if (hw <= 1e-4) return 0;
  const dist = Math.abs(f + 0.45 * hw0 * e * e);
  if (dist >= hw) return 0;
  // Subtle authentic carved chatter ridge across wide scoops
  const cs = along / 3.4 + hash2(line, seed, 6) * 7;
  if (fract(cs) < 0.16 && hash2(Math.floor(cs), line, seed + 7) < 0.38) return 0.15;
  // Crisp hand-cut beveled gouge edge (anti-aliased over ~15% of groove half-width)
  return ss(hw, hw * 0.72, dist);
}

// Sky potential-flow streamlines bending cleanly around the sumi collar (RC)
function skyGougeCut(rx: number, ry: number, md: number, bodyBoost: number): number {
  if (md < RC) return 0;
  const dx = rx - MX;
  const dy = ry - MY;
  const q = (RC * RC) / (md * md);
  const psi = dy * (1 - q);
  const phi = dx * (1 + q);
  const spacing = 8.1; // 1.5x of Before's 5.4
  const s = psi / spacing + 0.34 * vnoise(phi * 0.014, psi * 0.034, 31);
  const line = Math.floor(s);
  const g = Math.sqrt(Math.max(0.08, 1 - (2 * q * (dx * dx - dy * dy)) / (md * md) + q * q));
  const near = exp(-(md - RC) / 64);
  const dens = cl01((0.15 + 0.72 * near) * (1 + 0.12 * bodyBoost));
  const hw0 = (0.70 + 1.48 * near) * (1 + 0.08 * bodyBoost);
  const L = 34 + 30 * hash2(line, 0, 32);
  let cut = uGouge(((fract(s) - 0.5) * spacing) / g, phi, line, L, dens, hw0, 33);

  // Delicate hand-carved star chips high in the dark sky pockets well clear of the moon
  if (cut < 0.5 && md > RC + 36 && ry < MIST_TOP - 22) {
    const cellSz = 17;
    const cx = Math.floor(rx / cellSz);
    const cy = Math.floor(ry / cellSz);
    if (hash2(cx, cy, 40) < 0.115) {
      const sx = cx * cellSz + 2.5 + (cellSz - 5) * hash2(cx, cy, 41);
      const sy = cy * cellSz + 2.5 + (cellSz - 5) * hash2(cx, cy, 42);
      const r = 0.78 + 0.88 * hash2(cx, cy, 43);
      // Tiny hand-cut diamond/chip star
      const dStar = Math.hypot(rx - sx, ry - sy);
      const starCut = ss(r + 0.35, r * 0.55, dStar);
      if (starCut > cut) cut = starCut;
    }
  }
  return cut;
}

// Perspective 3D river water heightfield + reflection column check
function waterWaveInfo(rx: number, ry: number, subBass: number): {
  readonly normal: V3;
  readonly inRef: boolean;
  readonly gougeCut: number;
  readonly refStrength: number;
} {
  const t = Math.max(0, ry - WL);
  // Perspective-foreshortened row coordinate (scales smoothly even deep into 9:16 portrait!)
  const s0 = 1.98 * Math.sqrt(t + 9);
  const wavePhase = rx * 0.036 + Math.floor(s0) * 1.72;
  const s = s0 + 0.13 * sin(wavePhase) + 0.06 * (vnoise(rx * 0.025, s0 * 0.35, 50) - 0.5);
  const line = Math.floor(s);
  const fracS = fract(s);

  // Shimmering vermilion moon-reflection column directly under MX, tapering gently into deep foreground
  const refHalfW = (46 - 0.055 * Math.min(t, 240)) * (0.76 + 0.48 * vnoise(line * 0.68, 0.5, 51)) * (1 + 0.12 * subBass);
  const dxRef = Math.abs(rx - MX - 3.2 * sin(s0 * 1.25));
  const inRef = dxRef < refHalfW;
  const refStrength = ss(refHalfW * 1.15, refHalfW * 0.35, dxRef);

  const L = 12.5 + 0.32 * t + 9 * hash2(line, 3, 52);
  const deepFade = ss(245, 130, t);
  const dens = inRef ? 0.94 * (0.35 + 0.65 * deepFade) : (0.12 + 0.38 * exp(-t / 55));
  const hw0 = inRef ? 0.32 : 0.17;
  const cut = uGouge(fracS - 0.5, rx, line, L, dens, hw0, 53);

  // Genuine 3D water swell normals for Base Tone / Normals / Clay Geometry passes
  const swellSlopeY = cos(fracS * TAU) * (0.36 + 0.14 * cl01(t / 90)) + 0.12 * cos(rx * 0.05 + t * 0.12);
  const swellSlopeX = 0.14 * cos(rx * 0.042 + s0 * 0.9) + 0.10 * (vnoise(rx * 0.08, ry * 0.14, 54) - 0.5);
  const n = unit3(swellSlopeX, -0.45 + swellSlopeY, 0.86);

  return { normal: n, inRef, gougeCut: cut, refStrength };
}

// ============================================================================
// 6. PROCEDURAL VERTICAL CARTOUCHE & VERMILION CRESCENT ARTIST CHOP SEAL
// ============================================================================
const GLYPH_BARS: readonly (readonly [number, number, number, number])[] = (() => {
  const rng = new Xoshiro128(0x0b08);
  const bars: [number, number, number, number][] = [];
  for (let g = 0; g < 5; g++) {
    const gy = 33.5 + g * 13.8;
    for (let n = 0; n < 3; n++) {
      const vertical = rng.nextFloat() < 0.42;
      const ax = 24.5 + rng.range(0, 6.2);
      const ay = gy + rng.range(0, 5.5);
      if (vertical) {
        bars.push([ax, ay, ax + rng.range(-1.4, 1.4), ay + rng.range(4.4, 7.6)]);
      } else {
        bars.push([ax - 1.5, ay, ax + rng.range(4.6, 7.4), ay + rng.range(-1.3, 1.8)]);
      }
    }
  }
  return bars;
})();

function sampleCartouche(rx: number, ry: number): number {
  // Returns: 0 outside, 1 paper interior, 2 sumi border/glyph ink
  const x0 = 18.5, x1 = 38.5, y0 = 26.0, y1 = 107.0;
  if (rx < x0 || rx > x1 || ry < y0 || ry > y1) return 0;
  const bx = Math.min(rx - x0, x1 - rx);
  const by = Math.min(ry - y0, y1 - ry);
  // Hand-cut double-ruled cartouche border
  if (bx < 1.65 || by < 1.65 || (bx > 3.1 && bx < 4.15) || (by > 3.1 && by < 4.15)) return 2;
  if (bx > 5.0 && by > 5.0) {
    for (let i = 0; i < GLYPH_BARS.length; i++) {
      const [ax, ay, px, py] = GLYPH_BARS[i];
      if (sdCap2D(rx, ry, ax, ay, px, py, 1.05, 0.65) < 0) return 2;
    }
  }
  return 1;
}

function sampleChopSeal(rx: number, ry: number): number {
  // Returns: 0 outside, 1 paper cut inside seal, 2 vermilion red stamp ink
  const x0 = 432.0, x1 = 458.5, y0 = 314.0, y1 = 340.5;
  if (rx < x0 || rx > x1 || ry < y0 || ry > y1) return 0;
  const bx = Math.min(rx - x0, x1 - rx);
  const by = Math.min(ry - y0, y1 - ry);
  // Subtle hand-carved inner border cut
  if ((bx > 2.0 && bx < 3.4) || (by > 2.0 && by < 3.4)) return 1;
  // Carved crescent moon emblem inside the vermilion chop
  const cx = (x0 + x1) * 0.5;
  const cy = y0 + 10.6;
  const cd1 = Math.hypot(rx - cx, ry - cy);
  const cd2 = Math.hypot(rx - (cx + 2.8), ry - (cy - 2.0));
  if (cd1 < 5.8 && cd2 > 5.2) return 1;
  // Three carved woodblock teeth at bottom of seal
  if (bx > 4.4 && ry > y0 + 17.8 && ry < y0 + 22.0 && fract((rx - x0) / 3.85) < 0.48) return 1;
  return 2;
}

// ============================================================================
// 7. BASE TONE ALBEDO PALETTE (FOR `passPeel: 'base_tone'`)
// ============================================================================
function baseToneColor(mat: number, rx: number, ry: number, aux: number): C3 {
  switch (mat) {
    case M_SKY: {
      const g = cl01((ry + 40) / 310);
      return [mix(22, 34, g), mix(26, 39, g), mix(40, 54, g)];
    }
    case M_MOON:
      return [176, 66, 48];
    case M_MIST:
      return [222, 210, 192];
    case M_WATER:
      return [24, 34, 46];
    case M_WATER_REF:
      return [148, 56, 42];
    case M_PILE:
      return [68, 52, 42];
    case M_BRIDGE_DECK:
      return aux < -0.2 ? [54, 41, 33] : [116, 88, 64];
    case M_BRIDGE_ARCH:
      return [88, 66, 50];
    case M_BRIDGE_RAIL:
      return [98, 72, 54];
    case M_FINIAL:
      return [122, 134, 108]; // patinated temple bronze
    case M_KASA:
      return [178, 148, 102]; // woven golden bamboo sedge
    case M_SKIN:
      return [186, 152, 128];
    case M_SCARF:
      return [146, 54, 44]; // crimson-rust wind scarf
    case M_HAORI:
      return [42, 44, 52]; // dark indigo-charcoal haori coat
    case M_OBI:
      return [96, 78, 62]; // raw silk obi
    case M_HAKAMA:
      return [34, 38, 48]; // deep slate-indigo pleated hakama
    case M_FOOT:
      return [142, 118, 86]; // straw zori
    case M_KATANA_HILT:
      return [64, 54, 50]; // wrapped tsuka
    case M_TSUBA:
      return [136, 126, 112]; // forged iron guard
    case M_KATANA_SAYA:
      return [72, 34, 32]; // deep urushi lacquered scabbard
    case M_BANK_STONE:
      return aux < -0.5 ? [46, 44, 42] : [96, 92, 84];
    case M_BANK_EARTH:
      return [54, 58, 48];
    case M_REED:
      return [76, 86, 62];
    default:
      return [30, 30, 36];
  }
}

// ============================================================================
// 8. FULL V14 RENDER PIPELINE (2x2 SUPERSAMPLED 3D G-BUFFER + WOODBLOCK PRINT)
// ============================================================================
function render(width = 480, height = 360, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false && passPeel === 'print';

  const subBass = cl01(opts.audioEnergy?.subBass ?? 0);
  const bodyEnergy = cl01(opts.audioEnergy?.body ?? 0);
  const transient = cl01(opts.audioEnergy?.transient ?? 0);

  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const SS = 2;
  const GW = W * SS;
  const GH = H * SS;
  const GN = GW * GH;

  // 2x2 supersampled G-buffer arrays
  const OBJ = new Uint8Array(GN);
  const MAT = new Uint8Array(GN);
  const NX = new Float32Array(GN);
  const NY = new Float32Array(GN);
  const NZ = new Float32Array(GN);
  const AO = new Float32Array(GN);
  const AUX = new Float32Array(GN);
  const DEPTH = new Float32Array(GN);
  const RXS = new Float32Array(GN);
  const RYS = new Float32Array(GN);
  const MDIST = new Float32Array(GN);

  // ==========================================================================
  // PASS 1: 3D SCENE G-BUFFER EVALUATION (2x2 SUPERSAMPLED)
  // ==========================================================================
  for (let gy = 0; gy < GH; gy++) {
    const ry = view.oy + ((gy + 0.5) / SS) * view.s;
    const rowOff = gy * GW;
    for (let gx = 0; gx < GW; gx++) {
      const rx = view.ox + ((gx + 0.5) / SS) * view.s;
      const idx = rowOff + gx;
      RXS[idx] = rx;
      RYS[idx] = ry;

      // Moon radial distance with subtle organic hand-carved perimeter wobble (< 0.5px)
      const dxM = rx - MX;
      const dyM = ry - MY;
      const md0 = Math.hypot(dxM, dyM);
      const angM = atan2(dyM, dxM);
      const md = md0 + 0.48 * (vnoise(cos(angM) * 8 + 20, sin(angM) * 8, 70) - 0.5);
      MDIST[idx] = md;

      // Start with background: Night Sky, Vermilion Full Moon, River Mist, or 3D River Water
      let obj = O_SKY;
      let mat = M_SKY;
      let z = -180.0;
      let nx = 0;
      let ny = 0;
      let nz = 1;
      let ao = 1;
      let aux = 0;

      if (ry >= WL) {
        const wInfo = waterWaveInfo(rx, ry, subBass);
        obj = O_WATER;
        mat = wInfo.inRef ? M_WATER_REF : M_WATER;
        z = -45.0 + cl01((ry - WL) / 140) * 60.0;
        nx = wInfo.normal[0];
        ny = wInfo.normal[1];
        nz = wInfo.normal[2];
        ao = 0.85;
        aux = wInfo.gougeCut + (wInfo.inRef ? 2.0 : 0.0);
      } else if (md < MR) {
        // Monumental spherical moon orb (smooth 3D spherical normals + subtle lunar mare relief!)
        const mxN = cl(dxM / MR, -1, 1);
        const myN = cl(dyM / MR, -1, 1);
        const mzN = Math.sqrt(Math.max(0.02, 1 - mxN * mxN - myN * myN));
        const mare = (fbm2(rx * 0.022 + 4.1, ry * 0.022 + 2.3, 73) - 0.5) * 0.12;
        const mn = unit3(mxN * 0.65 + mare, myN * 0.65 - mare * 0.7, mzN);
        obj = O_MOON;
        mat = M_MOON;
        z = -160.0 + mzN * 20.0;
        nx = mn[0];
        ny = mn[1];
        nz = mn[2];
        ao = 1.0;
        aux = md0 / MR;
      } else if (ry >= MIST_TOP && ry < WL) {
        // Soft billowing horizontal river mist shelves behind the bridge
        const mT = (ry - MIST_TOP) / (WL - MIST_TOP);
        const mArch = sin(PI * mT);
        const billow = fbm2(rx * 0.032, ry * 0.095, 60);
        const mn = unit3((billow - 0.5) * 0.35, -0.38 * cos(PI * mT), 0.90);
        obj = O_MIST;
        mat = M_MIST;
        z = -80.0;
        nx = mn[0];
        ny = mn[1];
        nz = mn[2];
        ao = 0.92 + 0.08 * mArch;
        aux = mArch;
      }

      // Layer 2: Bridge deck, arch girder, pilings & `nuki` crossbeam
      const bDeck = evalBridgeDeckAndPilings(rx, ry);
      if (bDeck && bDeck.z > z) {
        obj = bDeck.obj;
        mat = bDeck.mat;
        z = bDeck.z;
        nx = bDeck.nx;
        ny = bDeck.ny;
        nz = bDeck.nz;
        ao = bDeck.ao;
        aux = bDeck.aux;
      }

      // Layer 3: Raymarched 3D SDF Kasa-hatted Ronin standing on the bridge crown
      const rHit = traceRonin(rx, ry);
      if (rHit.hit && rHit.z > z) {
        obj = O_RONIN;
        mat = rHit.mat;
        z = rHit.z;
        nx = rHit.n[0];
        ny = rHit.n[1];
        nz = rHit.n[2];
        ao = rHit.ao;
        aux = 0;
      }

      // Layer 4: Near-side curved bridge balustrade (handrail, mid-rail, posts & bronze finials)
      const bRail = evalBridgeNearRail(rx, ry);
      if (bRail && bRail.z > z) {
        obj = bRail.obj;
        mat = bRail.mat;
        z = bRail.z;
        nx = bRail.nx;
        ny = bRail.ny;
        nz = bRail.nz;
        ao = bRail.ao;
        aux = bRail.aux;
      }

      // Layer 5: Terraced stone bridge abutments, rocky riverbanks & outer shoreline reeds
      const bBank = evalBankAndReeds(rx, ry);
      if (bBank && bBank.z > z) {
        obj = bBank.obj;
        mat = bBank.mat;
        z = bBank.z;
        nx = bBank.nx;
        ny = bBank.ny;
        nz = bBank.nz;
        ao = bBank.ao;
        aux = bBank.aux;
      }

      OBJ[idx] = obj;
      MAT[idx] = mat;
      NX[idx] = nx;
      NY[idx] = ny;
      NZ[idx] = nz;
      AO[idx] = ao;
      AUX[idx] = aux;
      DEPTH[idx] = z;
    }
  }

  // ==========================================================================
  // PASS 2: 4-STAGE GLASS-BOX PASS PEEL SHADING & TWO-BLOCK WOODBLOCK PRINT
  // ==========================================================================
  const CR = new Float32Array(GN);
  const CG = new Float32Array(GN);
  const CB = new Float32Array(GN);

  if (passPeel === 'base_tone') {
    for (let i = 0; i < GN; i++) {
      const c = baseToneColor(MAT[i], RXS[i], RYS[i], AUX[i]);
      CR[i] = c[0] / 255;
      CG[i] = c[1] / 255;
      CB[i] = c[2] / 255;
    }
  } else if (passPeel === 'normals_shadow') {
    for (let i = 0; i < GN; i++) {
      const sh = 0.62 + 0.38 * AO[i];
      CR[i] = cl01((NX[i] * 0.5 + 0.5) * sh);
      CG[i] = cl01((-NY[i] * 0.5 + 0.5) * sh);
      CB[i] = cl01((NZ[i] * 0.5 + 0.5) * sh);
    }
  } else if (passPeel === 'geometry') {
    for (let i = 0; i < GN; i++) {
      const obj = OBJ[i];
      const mat = MAT[i];
      const nx = NX[i];
      const ny = NY[i];
      const nz = NZ[i];
      const ao = AO[i];
      let lum: number;
      if (obj === O_SKY) {
        lum = 0.14 + 0.08 * cl01((RYS[i] + 40) / 310);
      } else if (obj === O_MOON) {
        const ndK = cl01(nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
        lum = 0.72 + 0.24 * ndK;
      } else if (obj === O_MIST) {
        lum = 0.52 + 0.16 * AUX[i];
      } else {
        const ndKey = cl01(nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
        const ndRim = cl01(nx * L_RIM[0] + ny * L_RIM[1] + nz * L_RIM[2]);
        const fres = powPos(1 - cl01(nz), 2.2);
        const spec = powPos(cl01(nx * H_RIM[0] + ny * H_RIM[1] + nz * H_RIM[2]), mat === M_FINIAL || mat === M_TSUBA ? 26 : 12);
        const moonGlow = exp(-Math.max(0, MDIST[i] - MR) / 90) * fres * 0.42;
        lum = (0.14 + 0.54 * ndKey + 0.24 * ndRim + moonGlow + 0.26 * spec) * (0.45 + 0.55 * ao);
        if (obj === O_WATER) lum *= 0.65;
      }
      const v = cl01(lum);
      CR[i] = v;
      CG[i] = v * 0.985;
      CB[i] = v * 0.96;
    }
  } else {
    // ========================================================================
    // FULL TWO-BLOCK + UMBER-UNDERTONE CARVED LINOCUT WOODBLOCK PRINT KERNEL
    // ========================================================================
    const pR = PAPER[0] / 255, pG = PAPER[1] / 255, pB = PAPER[2] / 255;
    const rR = RED[0] / 255, rG = RED[1] / 255, rB = RED[2] / 255;
    const rwR = RED_WARM[0] / 255, rwG = RED_WARM[1] / 255, rwB = RED_WARM[2] / 255;
    const rdR = RED_DEEP[0] / 255, rdG = RED_DEEP[1] / 255, rdB = RED_DEEP[2] / 255;
    const kR = INK[0] / 255, kG = INK[1] / 255, kB = INK[2] / 255;
    const uR = UMBER[0] / 255, uG = UMBER[1] / 255, uB = UMBER[2] / 255;

    for (let gy = 0; gy < GH; gy++) {
      const rowOff = gy * GW;
      for (let gx = 0; gx < GW; gx++) {
        const idx = rowOff + gx;
        const rx = RXS[idx];
        const ry = RYS[idx];
        const obj = OBJ[idx];
        const mat = MAT[idx];
        const nx = NX[idx];
        const ny = NY[idx];
        const nz = NZ[idx];
        const ao = AO[idx];
        const aux = AUX[idx];
        const md = MDIST[idx];

        // --- BLOCK 1 (VERMILION): solid moon (trapped +2.0px under key, misregistered -0.8,+0.5px) ---
        const rDx = rx - 0.85 - MX;
        const rDy = ry + 0.55 - MY;
        const rMd0 = Math.hypot(rDx, rDy);
        const rAng = atan2(rDy, rDx);
        const rMd = rMd0 + 0.48 * (vnoise(cos(rAng) * 8 + 20, sin(rAng) * 8, 70) - 0.5);
        let redCov = rMd < MR + 2.0 && ry < WL ? 1.0 : 0.0;
        let inkCov = 1.0; // key block defaults solid sumi
        let umberTint = 0.0; // authentic charred-walnut undertone in shadowed/starved ink

        // --- LAYERED 3D-NORMAL-DRIVEN WOODBLOCK CARVING ---
        if (obj === O_MOON) {
          // Unbroken vermilion full moon — zero sumi key ink!
          inkCov = 0.0;
          redCov = 1.0;
        } else if (obj === O_SKY) {
          const skyCut = skyGougeCut(rx, ry, md, bodyEnergy);
          inkCov = cl01(1 - skyCut);
        } else if (obj === O_MIST) {
          // Luminous open-cut river mist band with thinning horizontal leftover ink ridges
          const m = aux;
          const s = ry / 3.6 + 0.48 * vnoise(rx * 0.022, ry * 0.055, 60);
          const ridgeCut = fract(s) < 1 - 0.86 * m;
          let k = ridgeCut ? 1.0 : 0.0;
          if (k > 0.5 && m > 0.28 && hash2(Math.floor((rx + 25 * Math.floor(s)) / 20), Math.floor(s), 61) < m * 0.52) {
            k = 0.0;
          }
          inkCov = k;
          redCov = 0.0;
        } else if (obj === O_WATER) {
          const inRef = aux >= 1.5;
          const gCut = inRef ? aux - 2.0 : aux;
          // Crisp paper-white moon-glint edge on the very center crest of select vermilion ripples!
          const paperGlint =
            inRef &&
            gCut > 0.82 &&
            ny < -0.58 &&
            Math.abs(rx - MX) < 28 &&
            vnoise(rx * 0.09, ry * 0.28, 57) > 0.72;
          inkCov = cl01(1 - gCut);
          redCov = inRef && !paperGlint ? gCut : 0.0;
          umberTint = 0.12 * cl01((ry - WL) / 105);
        } else if (obj === O_RONIN) {
          // Commanding deep sumi silhouette sculpted with master-carver 3D-normal white-line woodcut gouges!
          // ~82% stays razor-solid sumi ink; crisp directional chisel highlights carve out the 3D kasa weave,
          // haori drapery, wind-whipped sleeve folds, katana wrap/tsuba/scabbard, and pleated hakama!
          inkCov = 1.0;
          redCov = 0.0;

          const ndRim = cl01(nx * L_RIM[0] + ny * L_RIM[1] + nz * L_RIM[2]);
          const ndKey = cl01(nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
          const fres = powPos(1 - cl01(nz), 2.0);
          const rimBoost = 1 + 0.25 * transient;
          const u = rx - FX;
          const v = ry - FY;

          // Check if near-bridge rail sits immediately adjacent (clean carved relief hairline!)
          let railSep = false;
          if (ry < FY - 3) {
            const rad = 2;
            if (
              (gx >= rad && OBJ[idx - rad] === O_RAIL) ||
              (gx + rad < GW && OBJ[idx + rad] === O_RAIL) ||
              (gy >= rad && OBJ[idx - rad * GW] === O_RAIL) ||
              (gy + rad < GH && OBJ[idx + rad * GW] === O_RAIL)
            ) {
              railSep = true;
            }
          }

          if (railSep) {
            inkCov = 0.0;
            redCov = rMd < MR + 1.0 ? 1.0 : 0.0;
          } else if (mat === M_KASA) {
            // Commanding deep sumi concave `roningasa` tilted broodingly down-left with crisp rim + radial bamboo ribs!
            const hu = u + 2.2;
            const hv = v + 100.5 + 0.075 * hu;
            const radX = Math.abs(hu);
            const rn = cl01(radX / 35.5);
            const slopeY = -15.0 + 12.0 * powPos(rn, 0.88) + 6.4 * rn * rn;
            const roofRim = Math.abs(hv - slopeY) < 1.12 && ny < -0.54 && nz < 0.56 && hv < 1.8;
            const fanAngle = atan2(hu, Math.max(2, hv + 16.0));
            const ribFan =
              Math.abs(sin(fanAngle * 6.0)) > 0.968 &&
              radX > 5.5 &&
              radX < 28.5 &&
              hv > -11.5 &&
              hv < 0.5 &&
              ny < -0.44 &&
              nz > 0.35;
            const brimLip = Math.abs(hv - 3.0) < 0.48 && radX < 32.5 && nz > 0.42;
            if (roofRim || ribFan || brimLip) {
              inkCov = 0.08;
              redCov = rMd < MR ? 0.18 : 0;
            } else {
              umberTint = 0.22 * cl01(ndKey);
            }
          } else if (mat === M_TSUBA || mat === M_KATANA_HILT || mat === M_KATANA_SAYA) {
            if (mat === M_TSUBA && (ndRim > 0.50 || fres > 0.46)) {
              inkCov = 0.04;
            } else if (mat === M_KATANA_HILT) {
              const along = cl01((-14.0 - u) / 26.5);
              const diamondWrap = sin(along * 28.0) > 0.68 && ny < -0.15 && nz > 0.25;
              const topEdge = ny < -0.60 && nz < 0.72;
              if (topEdge || diamondWrap) inkCov = 0.06;
              else umberTint = 0.26 * ndKey;
            } else {
              if (ny < -0.56 && nz < 0.78) {
                inkCov = 0.05;
                redCov = rMd < MR ? 0.28 : 0;
              } else {
                umberTint = 0.24 * ndRim;
              }
            }
          } else if (mat === M_SCARF) {
            // Razor-thin carved moonlight top-edge along the streaming wind scarf (clean collar transition!)
            if (u > 6 && ny < -0.72 && nz < 0.72) {
              inkCov = 0.10;
              redCov = rMd < MR ? 0.30 : 0;
            } else {
              umberTint = 0.28 * ndRim;
            }
          } else if (mat === M_SKIN) {
            // Subtle crisp left jawline sliver catching moonlight under the shadowed kasa eaves
            if (nx < -0.82 && u < -6.5 && v > -93.0 && v < -89.2 && nz < 0.52) {
              inkCov = 0.14;
            }
          } else if (mat === M_OBI) {
            if (ny < -0.44 && nz > 0.42 && Math.abs(u) < 12.2) {
              inkCov = 0.08;
            } else {
              umberTint = 0.32 * ndKey;
            }
          } else if (mat === M_HAORI) {
            // Razor-clean woodcut drapery highlights (ZERO polka-dot blobs!):
            // Sloped shoulder rim, upper kimono sword-arm rim, and 2 sleek curved wind-crease lines on the cape!
            const shoulderRim = v < -73 && ny < -0.64 && nz < 0.68 && Math.abs(u) > 5.0 && Math.abs(u) < 19;
            const armRim = u < -13 && v > -76 && v < -56 && ny < -0.58 && nz < 0.72 && ndKey > 0.58 * (1 / rimBoost);
            // Razor-thin upper cape crest rim + one sleek curved drapery fold line sweeping toward the wind tip!
            const capeTopRim = u > 12 && v > -79 && v < -44 && ny < -0.68 && nz < 0.66;
            const ct = cl01((u - 10.0) / 34.0);
            const creaseY = -68.0 + 13.5 * powPos(ct, 1.15) + 1.5 * sin(ct * 4.5);
            const capeFoldLine = u > 13 && u < 39 && Math.abs(v - creaseY) < 0.75 && nz > 0.35;
            if (shoulderRim || armRim || capeTopRim || capeFoldLine) {
              inkCov = 0.09;
              redCov = rMd < MR ? 0.22 : 0;
            } else {
              umberTint = 0.22 * ndKey * ao;
            }
          } else if (mat === M_HAKAMA) {
            // Sleek, surgical curved woodcut pleat-ridge highlights (tapered thin chisel cuts, commanding dark sumi mass!)
            const pleatTaper = ss(-46, -36, v) * ss(-4, -14, v);
            const pleatHighlight =
              pleatTaper > 0.25 &&
              ao > 0.70 &&
              ((nx > 0.48 && nx < 0.60 && nz > 0.64 && u > -18 && u < 21) ||
                (u > 14 && nx > 0.80 && nz < 0.50));
            const leftOuterEdge = u < -14 && nx < -0.84 && nz < 0.46 && v > -42 && v < -9;
            if (pleatHighlight || leftOuterEdge) {
              inkCov = 0.12;
              redCov = rMd < MR ? 0.22 : 0;
            } else {
              umberTint = 0.18 * ndKey * ao;
            }
          }
        } else if (obj === O_RAIL || obj === O_DECK || obj === O_PILE) {
          // 3D Arched Drum Bridge: dark-on-dark sections outside the moon receive crisp carved moonlight rims!
          const outsideMoon = md > MR + 2.0;
          inkCov = 1.0;
          redCov = 0.0;
          umberTint = 0.22 * cl01(nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);

          if (mat === M_FINIAL) {
            // Sculpted 3D bronze `giboshi` onion-dome highlight crescent (moonlit facing rim!)
            const towardMoon = (MX - rx) * nx + (MY - ry) * ny;
            if (aux > 0.5 && (outsideMoon ? ny < -0.22 || towardMoon > 16 : towardMoon > 22 && ny < -0.28)) {
              inkCov = 0.06;
            }
          } else if (mat === M_BRIDGE_RAIL) {
            if (aux > 0.85 && outsideMoon) {
              inkCov = 0.04;
            } else if (aux > 0.65 && outsideMoon && ry < deckY(rx) - 6) {
              inkCov = 0.12;
            } else if (aux > 0.88 && !outsideMoon && ny < -0.82) {
              inkCov = 0.22;
            }
          } else if (mat === M_BRIDGE_DECK) {
            if (aux > 0.85 && outsideMoon) {
              inkCov = 0.05;
            } else if (aux < -0.3 && outsideMoon && ry < deckY(rx) + 2.6) {
              inkCov = 0.18;
            }
          } else if (mat === M_BRIDGE_ARCH) {
            if (aux > 0.85) {
              inkCov = 0.05;
            }
          } else if (mat === M_PILE) {
            const towardMoon = (MX - rx) * nx;
            if (aux > 0.8) {
              inkCov = 0.08;
            } else if (towardMoon > 35 && Math.abs(nx) > 0.68 && ry > MIST_TOP + 6) {
              inkCov = 0.14;
            }
          }
        } else if (obj === O_BANK) {
          // Sculpted stone bridge abutments & rocky embankments with staggered block bevels & diagonal hatching
          inkCov = 1.0;
          redCov = 0.0;
          umberTint = 0.26 * cl01(nx * L_KEY[0] + ny * L_KEY[1] + nz * L_KEY[2]);
          if (mat === M_BANK_STONE) {
            if (aux > 0.85) {
              inkCov = 0.06;
            } else if (aux > 0.55) {
              inkCov = 0.20;
            }
          } else {
            const crest = bankCrestY(rx);
            const dep = ry - crest;
            const crestCut = dep > 1.8 && dep < 3.6 && hash2(Math.floor(rx / 7.5), 0, 91) > 0.18;
            const diagHatch =
              dep > 8.5 &&
              fract(((rx < 240 ? rx * 0.62 : -rx * 0.62) + ry) / 5.4) < 0.19 * cl01(1 - dep / 48);
            if (crestCut || diagHatch) {
              inkCov = 0.08;
            }
          }
        } else if (obj === O_REED) {
          inkCov = aux > 0.4 && ny < -0.2 && nx > 0.65 ? 0.16 : 1.0;
          redCov = 0.0;
        }

        // --- TOP-LEFT VERTICAL CARTOUCHE & BOTTOM-RIGHT VERMILION CHOP SEAL ---
        const cart = sampleCartouche(rx, ry);
        if (cart > 0) {
          redCov = 0.0;
          inkCov = cart === 2 ? 1.0 : 0.0;
          umberTint = 0.0;
        }
        const seal = sampleChopSeal(rx, ry);
        if (seal > 0) {
          inkCov = 0.0;
          redCov = seal === 2 ? 1.0 : 0.0;
        }

        // --- AUTHENTIC TWO-BLOCK WOODGRAIN (`MOKUME`), BAREN BURNISH & WASHI PAPER TOOTH ---
        // Organic cherry/boxwood plank grain modulated by slow fbm (never uniform stripes, zero dot-soup!)
        const grainMod = 0.35 + 0.65 * vnoise(rx * 0.014, ry * 0.025, 65);
        const gK = sin((ry * 0.38 + 11.5 * fbm2(rx * 0.008, ry * 0.019, 60)) * 1.75);
        const gR = sin((rx * 0.055 + ry * 0.34 + 9.0 * fbm2(rx * 0.013, ry * 0.014, 61)) * 1.45);
        const starveK =
          0.14 * cl01((gK - 0.76) / 0.24) * grainMod * (0.45 + 0.55 * vnoise(rx * 0.032, ry * 0.28, 62)) *
          (obj === O_RONIN ? 0.30 : 1.0);
        const starveR =
          0.10 * cl01((gR - 0.60) / 0.40) * (0.5 + 0.5 * vnoise(rx * 0.04, ry * 0.22, 64));

        // Subtle mulberry washi laid paper tooth (gentle horizontal chain lines + fine kozo fiber)
        const laid = 0.010 * sin(ry * 1.65) + 0.020 * (vnoise(rx * 0.55, ry * 0.22, 66) - 0.5);
        const tooth = 1 + laid;

        // Hand-burnished vermilion block tone:
        //   - Moon: subtle warm baren glow near heart, rich cinnabar toward rim
        //   - River reflection: vibrant fiery vermilion catching the moon's shimmer (not darkened by moonCore!)
        //   - Artist chop seal: crisp saturated vermilion stamp ink
        let blockRedR = rR;
        let blockRedG = rG;
        let blockRedB = rB;
        if (seal > 0) {
          blockRedR = mix(rR, rwR, 0.25);
          blockRedG = mix(rG, rwG, 0.25);
          blockRedB = mix(rB, rwB, 0.25);
        } else if (obj === O_WATER) {
          const crestFire = cl01(0.45 + 0.55 * ss(45, 0, Math.abs(rx - MX))) * (1 + 0.22 * transient);
          blockRedR = mix(rR, rwR, cl01(crestFire * 0.75));
          blockRedG = mix(rG, rwG, cl01(crestFire * 0.75));
          blockRedB = mix(rB, rwB, cl01(crestFire * 0.75));
        } else {
          const moonCore = cl01(1 - rMd0 / (MR * 1.05));
          const barenBoost = moonCore * (0.58 + 0.24 * transient);
          const rimWeight = ss(0.0, 0.22, moonCore);
          blockRedR = mix(rdR, mix(rR, rwR, barenBoost), rimWeight);
          blockRedG = mix(rdG, mix(rG, rwG, barenBoost), rimWeight);
          blockRedB = mix(rdB, mix(rB, rwB, barenBoost), rimWeight);
        }

        // Sumi ink blends subtly with charred walnut umber (`#362722`) along woodgrain & shaded planes
        const umbMix = cl01(umberTint * 0.48 + starveK * 0.85);
        const blockInkR = mix(kR, uR, umbMix);
        const blockInkG = mix(kG, uG, umbMix);
        const blockInkB = mix(kB, uB, umbMix);

        // Apply ink transfer onto mulberry washi paper: Block 1 (Vermilion), then Block 2 (Sumi Key)
        const aR = cl01(redCov * (1 - starveR));
        const aK = cl01(inkCov * (1 - starveK * 0.52) * (1 + 0.06 * subBass));

        let cr = cl01(pR * tooth);
        let cg = cl01(pG * tooth);
        let cb = cl01(pB * tooth);

        cr = mix(cr, blockRedR, aR);
        cg = mix(cg, blockRedG, aR);
        cb = mix(cb, blockRedB, aR);

        cr = mix(cr, blockInkR, aK);
        cg = mix(cg, blockInkG, aK);
        cb = mix(cb, blockInkB, aK);

        CR[idx] = cr;
        CG[idx] = cg;
        CB[idx] = cb;
      }
    }
  }

  // ==========================================================================
  // PASS 3: 2x2 BOX DOWNSAMPLE TO TARGET RESOLUTION
  // ==========================================================================
  const out = new Uint8Array(W * H * 4);
  for (let py = 0; py < H; py++) {
    const gy0 = py * SS;
    for (let px = 0; px < W; px++) {
      const gx0 = px * SS;
      let r = 0, g = 0, b = 0;
      for (let sy = 0; sy < SS; sy++) {
        const rOff = (gy0 + sy) * GW + gx0;
        for (let sx = 0; sx < SS; sx++) {
          const c = rOff + sx;
          r += CR[c];
          g += CG[c];
          b += CB[c];
        }
      }
      const k = py * W + px;
      const edge = Math.max(Math.abs(px / Math.max(1, W) - 0.5) * 2, Math.abs(py / Math.max(1, H) - 0.5) * 2);
      const vig = passPeel === 'print' ? 1 - 0.025 * ss(0.84, 1.06, edge) : 1;
      out[k * 4] = cl(Math.round(r * 0.25 * vig * 255), 0, 255);
      out[k * 4 + 1] = cl(Math.round(g * 0.25 * vig * 255), 0, 255);
      out[k * 4 + 2] = cl(Math.round(b * 0.25 * vig * 255), 0, 255);
      out[k * 4 + 3] = 255;
    }
  }

  // ==========================================================================
  // PASS 4: WOODBLOCK REDUCTION PRINT MARGIN, KEYLINE & COLOPHON HUD (`hud !== false`)
  // ==========================================================================
  if (showHud) {
    const setPx = (x: number, y: number, c: C3, a = 1): void => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const o = (y * W + x) * 4;
      out[o] = Math.round(mix(out[o], c[0], a));
      out[o + 1] = Math.round(mix(out[o + 1], c[1], a));
      out[o + 2] = Math.round(mix(out[o + 2], c[2], a));
    };

    const mTop = Math.max(14, Math.round(H * 0.048));
    const mBot = Math.max(8, Math.round(H * 0.026));
    const mSide = Math.max(8, Math.round(W * 0.020));

    // Warm mulberry washi margin around the printed woodblock
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < mSide || x >= W - mSide || y < mTop || y >= H - mBot) {
          const grain = 1 + 0.018 * (vnoise(x * 0.35, y * 0.14, 68) - 0.5);
          setPx(x, y, [cl(Math.round(PAPER[0] * grain), 0, 255), cl(Math.round(PAPER[1] * grain), 0, 255), cl(Math.round(PAPER[2] * grain), 0, 255)], 1);
        }
      }
    }

    // Hand-carved woodblock keyline border (2px sumi frame with organic edge chatter)
    const xL = mSide;
    const xR = W - 1 - mSide;
    const yT = mTop;
    const yB = H - 1 - mBot;
    for (let t = 0; t < 2; t++) {
      for (let x = xL; x <= xR; x++) {
        setPx(x, yT + t, INK, 0.96);
        setPx(x, yB - t, INK, 0.96);
      }
      for (let y = yT; y <= yB; y++) {
        setPx(xL + t, y, INK, 0.96);
        setPx(xR - t, y, INK, 0.96);
      }
    }

    // Traditional woodblock `kento` corner registration marks outside bottom-right & top-left frame
    const kLen = Math.max(4, Math.round(mSide * 0.55));
    for (let d = 1; d <= kLen; d++) {
      setPx(xR + 2, yB - d, UMBER, 0.65);
      setPx(xR - d, yB + 2, UMBER, 0.65);
      setPx(xL - 2, yT + d, UMBER, 0.65);
    }

    // Top-left plate colophon slug (`B08 // LINOCUT`)
    const capPx = Math.max(5.5, Math.min(11, mTop * 0.46));
    const slugX = mSide + 1;
    const slugY = Math.max(2, Math.round((mTop - capPx) * 0.44));
    if (slugX + 95 < W) {
      drawGroteskTextRgba(out, W, H, slugX, slugY, 'B08 // LINOCUT', [INK[0], INK[1], INK[2]], {
        capHeightPx: capPx,
        weight: 0.16,
        trackingFrac: 0.14,
      });
    }

    // Top-right canonical 4-swatch woodblock proof bar: [INK, UMBER, RED, PAPER]
    const swCols: readonly C3[] = [INK, UMBER, RED, PAPER];
    const chipW = Math.max(5, Math.round(Math.min(W, H) * 0.019));
    const chipH = Math.max(3, Math.round(capPx * 0.64));
    const barRight = W - 1 - mSide;
    const barLeft = barRight - swCols.length * chipW;
    const barTop = Math.max(2, Math.round((mTop - chipH) * 0.48));
    if (barLeft > slugX + 95) {
      for (let sIdx = 0; sIdx < swCols.length; sIdx++) {
        const col = swCols[sIdx];
        const xStart = barLeft + sIdx * chipW;
        for (let yy = barTop; yy < barTop + chipH; yy++) {
          for (let xx = xStart; xx < xStart + chipW; xx++) {
            const isPaperBorder =
              sIdx === 3 && (yy === barTop || yy === barTop + chipH - 1 || xx === xStart || xx === xStart + chipW - 1);
            setPx(xx, yy, isPaperBorder ? UMBER : col, 0.94);
          }
        }
      }
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'B08',
  id: 'carved_linocut',
  title: 'Carved Linocut Woodblock',
  subject:
    'Moon Bridge: a 3D SDF-sculpted kasa-hatted ronin in billowing haori and pleated hakama with hand on a wrapped katana hilt, standing on an arched timber drum bridge with bronze giboshi finials, cylindrical river pilings, and terraced stone abutments against a solid vermilion full moon, potential-flow carved night sky, luminous river mist, and vermilion moon-reflection swells in two-block reduction linocut woodblock print',
  render: (width = 480, height = 360, opts?: ShowcaseRenderOptions): Uint8Array => render(width, height, opts),
};
