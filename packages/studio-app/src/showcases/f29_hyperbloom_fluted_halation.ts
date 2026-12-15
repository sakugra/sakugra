// F29 // HYPER-FLUTE: "Hyperbloom Long-Exposure & Fluted Glass" (v14 Visual Art Overhaul).
// Preserves the signature F29 nocturnal botanical poster soul, framing, mood, and palette
// (deep nocturnal botanical ground #0A0F14 / #0B1410, deep forest emerald #1F4A3A, botanical
// jade #4FA37A, luminous lime-chartreuse #C9F2A8, warm ivory cream #FFF8E6, warm amber-peach
// halation #FFB070, plus radiant crimson-rose, tangerine, and golden stamen botanical blooms),
// rebuilt through the full v14 deterministic 3D & physical-optics pipeline:
//   - High-Density Sculpted 3D Botanical Peony Bouquet:
//       * Three botanical peonies (hero upper-center-right bloom bisected by the glass pane,
//         tilted upper-left side bloom, and lower-right half-open bud nestled behind the fluted
//         glass) built from smooth multi-tier ruffled & cupped 3D petal meshes, calyx sepals,
//         sculpted multi-lobed lime-chartreuse pistils, and 52-filament Fibonacci golden stamen
//         crowns on graceful S-curved tubular stems with serrated V-folded veined leaves.
//       * True 2x2 sub-pixel supersampled 3D rasterization with smooth analytic surface normals,
//         floral-cup ambient occlusion, velvety anisotropic grazing sheen, backlit subsurface
//         petal translucency, longitudinal silk striation, and HDR emissive stamen cores.
//   - Vintage Fast-Prime Bokeh & Nocturnal Botanical Studio Ground:
//       * Deep #0A0F14 / #0B1410 nocturnal conservatory backdrop with vertical out-of-focus
//         forest-emerald foliage depth and soft spherical-aberration aperture bokeh orbs.
//   - Physical Linear-HDR Long-Exposure Motion Smear (ICM Shutter Drag):
//       * Smooth feathered shutter drag pulling bright backlit petals, golden stamens, chartreuse
//         leaf ribs, bokeh highlights, and the pre-exposure rose MELT under-print downward and
//         slightly left in linear HDR space while preserving deep velvety botanical shadows.
//   - Physical Full-Bleed Architectural Fluted-Glass Veil & Polished Cut Edge:
//       * Seamless top-to-bottom architectural reeded-glass veil bleeding cleanly off the top,
//         bottom, and right edges (zero floating rectangular box or harsh grid lines), combining
//         satin-etched optical depth diffusion, wide liquid cylindrical Snell refraction, 5-band
//         Cauchy spectral dispersion, velvety glass sheen, and one softly polished emerald-glass
//         vertical cut edge bisecting the hero peony.
//   - Multi-Scale Warm Film Halation Bloom, Filmic Grading & Crisp Editorial Poster Typography:
//       * Dual-radius warm amber-peach (#FFB070) and ivory-gold film-base halation, gentle filmic
//         tone curve, restrained analog darkroom grain, and post-optics `MELT`, `LONG EXPOSURE`,
//         and `F29 // HYPER-FLUTE` grotesk typography (cleanly suppressed when `hud === false`).
// Full ShowcaseRenderOptions support: 4:3 / 16:9 / 9:16 (cover & contain), hud toggle, cam,
// audioEnergy, and 4-stage Glass-Box passPeel (`base_tone`, `normals_shadow`, `geometry`, `print`).
// Purely procedural and byte-identical deterministic (detMath + Xoshiro128 + integer hashes only).
import {
  PI,
  TAU,
  sin,
  cos,
  exp,
  pow,
  Xoshiro128,
  drawGroteskTextRgba,
  encodePng,
} from '@sakugra/contracts';
import { p5 } from '@sakugra/asset-vault';
import type { Showcase } from './index.ts';
import { showcaseView, type ShowcaseRenderOptions } from './showcaseOptions.ts';

type V3 = readonly [number, number, number];
type C3 = readonly [number, number, number];

// ============================================================================
// 0. CONSTANTS, CANONICAL F29 PALETTE & DETERMINISTIC MATH
// ============================================================================
const ID = 'hyperbloom_fluted_halation';
const REF_W = 480;
const REF_H = 360;
const CX_REF = REF_W * 0.5;
const CY_REF = REF_H * 0.5;
const FOCAL_REF = 512.0;

// Canonical F29 nocturnal botanical & hyperbloom palette
const C_BG_NIGHT: C3 = [0x0a, 0x0f, 0x14];       // #0A0F14 nocturnal abyss ground
const C_BG_PINE: C3 = [0x0b, 0x14, 0x10];        // #0B1410 deep nocturnal botanical pine
const C_EMERALD: C3 = [0x1f, 0x4a, 0x3a];        // #1F4A3A deep forest emerald
const C_JADE: C3 = [0x4f, 0xa3, 0x7a];           // #4FA37A botanical jade
const C_LIME: C3 = [0xc9, 0xf2, 0xa8];           // #C9F2A8 luminous lime-chartreuse
const C_CREAM: C3 = [0xff, 0xf8, 0xe6];          // #FFF8E6 warm ivory cream
const C_HALATION: C3 = [0xff, 0xb0, 0x70];       // #FFB070 warm amber-peach halation
const C_GOLD: C3 = [0xff, 0xc6, 0x34];           // #FFC634 radiant golden stamen
const C_TANGERINE: C3 = [0xff, 0x58, 0x20];      // #FF5820 luminous tangerine bloom accent
const C_CRIMSON: C3 = [0xb2, 0x10, 0x36];        // #B21036 deep velvet crimson petal
const C_ROSE: C3 = [0xe8, 0x2c, 0x78];           // #E82C78 vivid rose-magenta petal & under-print
const C_BLUSH: C3 = [0xff, 0xa6, 0xbe];          // #FFA6BE silky blush inner petal

const toLin = (c: C3): V3 => [
  pow(c[0] / 255, 2.2),
  pow(c[1] / 255, 2.2),
  pow(c[2] / 255, 2.2),
];

const L_BG_NIGHT = toLin(C_BG_NIGHT);
const L_BG_PINE = toLin(C_BG_PINE);
const L_EMERALD = toLin(C_EMERALD);
const L_JADE = toLin(C_JADE);
const L_LIME = toLin(C_LIME);
const L_CREAM = toLin(C_CREAM);
const L_HALATION = toLin(C_HALATION);
const L_GOLD = toLin(C_GOLD);
const L_TANGERINE = toLin(C_TANGERINE);
const L_CRIMSON = toLin(C_CRIMSON);
const L_ROSE = toLin(C_ROSE);
const L_BLUSH = toLin(C_BLUSH);

// Reference-space full-bleed architectural fluted glass veil (bleeds seamlessly off top, bottom, and right edges;
// only a single softly polished vertical glass edge bisects the right third of the hero peony — zero floating box!)
const GLASS_EDGE_REF_X = 288.0;
const GLASS_RIB_WIDTH_REF = 27.5; // Wide, voluptuous liquid architectural glass reeds (no skinny jail-bar lines)

/** Smear trails fall down and slightly left, like a gentle tripod drag during a slow exposure. */
const SMEAR_ANGLE = PI * 0.5 + 0.21;
/** Golden angle for deterministic non-periodic bokeh placement & stamen phyllotaxis. */
const GOLDEN = TAU * 0.381966;
/** Legacy kit pitch retained for backward-compatible `f29Layout`. */
const PITCH = 0.85;

const sqrt = Math.sqrt;
const abs = Math.abs;
const min = Math.min;
const max = Math.max;
const floor = Math.floor;
const ceil = Math.ceil;

const cl = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const cl01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const sstep = (a: number, b: number, x: number): number => {
  const t = cl01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const len3 = (x: number, y: number, z: number): number => sqrt(x * x + y * y + z * z);
const dot3 = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): number =>
  ax * bx + ay * by + az * bz;
const unit3 = (x: number, y: number, z: number): V3 => {
  const l = len3(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const cross3 = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const add3 = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const powPos = (x: number, e: number): number => (x <= 1e-12 ? 0 : pow(x, e));

function hash1(n: number): number {
  let h = Math.imul(n | 0, 0x27d4eb2d) ^ 0x9e3779b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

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
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

// ============================================================================
// 1. BACKWARD-COMPATIBLE F29 LAYOUT EXPORT (USED BY groupFReelActs.ts & TOOLS)
// ============================================================================
export interface F29Layout {
  /** Kit raster size and its blit offset into the plate (the bouquet is contain-fitted, then bled off the bottom). */
  readonly gw: number;
  readonly gh: number;
  readonly ox: number;
  readonly oy: number;
  /** Fluted pane rect `[x0, x1) x [y0, y1)` in px; its left edge splits the hero bloom. */
  readonly pane: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  readonly ribCount: number;
  readonly ampPx: number;
  readonly dispersionPx: number;
  readonly smearLengthPx: number;
}

let HEADS: readonly (readonly [number, number])[] | undefined;
const HEAD_R = [1.6, 1.25, 0.95];
function heads(): readonly (readonly [number, number])[] {
  const b = p5.buildPeonyBouquet();
  return (HEADS ??= b.heads.map((c) => [
    c[0] - b.target[0],
    (c[2] - b.target[2]) * sin(PITCH) - (c[1] - b.target[1]) * cos(PITCH),
  ]));
}

/**
 * Plate-relative layout (exported so `groupFReelActs.ts` and proof crops remain 100% compatible).
 */
export function f29Layout(width: number, height: number): F29Layout {
  const hd = heads();
  let xa = Infinity;
  let xb = -Infinity;
  let ya = Infinity;
  let yb = -Infinity;
  hd.forEach(([x, y], i) => {
    xa = min(xa, x - HEAD_R[i]);
    xb = max(xb, x + HEAD_R[i]);
    ya = min(ya, y - HEAD_R[i]);
    yb = max(yb, y + HEAD_R[i]);
  });
  const gw = max(8, Math.round(8.5 * min((width * 0.92) / (xb - xa), (height * 0.6) / (yb - ya))));
  const ppm = gw / 8.5;
  const gh = Math.round(11 * ppm);
  const ox = Math.round(width / 2 - gw / 2 - (xa + xb) * 0.5 * ppm);
  const oy = Math.round(height * 0.045 - gh / 2 - ya * ppm);
  const x0 = Math.round(ox + gw / 2 + (hd[0][0] + 0.52) * ppm);
  const x1 = Math.round(min(width * 0.955, x0 + 3.5 * ppm));
  const ribCount = max(3, Math.round((x1 - x0) / (0.3 * ppm)));
  return {
    gw,
    gh,
    ox,
    oy,
    pane: { x0, y0: Math.round(height * 0.085), x1, y1: Math.round(height * 0.715) },
    ribCount,
    ampPx: ((x1 - x0) / ribCount) * 0.6,
    dispersionPx: max(1.5, ppm * 0.075),
    smearLengthPx: ppm * 2.2,
  };
}

// ============================================================================
// 2. CAMERA & LIGHTING SETUP FOR THE 3D BOTANICAL STUDIO
// ============================================================================
const EYE: V3 = [0.0, 1.38, 12.6];
const TARGET: V3 = [-0.08, 0.72, 0.0];
const CAM_FWD: V3 = unit3(TARGET[0] - EYE[0], TARGET[1] - EYE[1], TARGET[2] - EYE[2]);
const CAM_RIGHT: V3 = unit3(-CAM_FWD[2], 0, CAM_FWD[0]); // right-handed +X right when looking along -Z
const CAM_UP: V3 = cross3(CAM_RIGHT, CAM_FWD);

// Warm backlit darkroom key + amber kicker + cool emerald lower fill
const KEY_DIR: V3 = unit3(-0.46, 0.68, 0.57);    // Front-upper-left soft warm key
const BACK_DIR: V3 = unit3(0.18, 0.55, -0.82);   // Back-top warm hyperbloom rim light driving petal translucency
const FILL_DIR: V3 = unit3(0.62, -0.35, 0.70);   // Subtle right-lower emerald conservatory fill

// Material IDs for 3D botanical geometry
const M_BG = 0;
const M_STEM = 1;
const M_LEAF = 2;
const M_SEPAL = 3;
const M_PETAL_OUTER = 4;  // Deep velvet crimson & tangerine-coral guard petals
const M_PETAL_MID = 5;    // Vibrant rose-magenta & coral mid-bowl petals
const M_PETAL_INNER = 6;  // Silky blush & glowing warm ivory inner cup petals
const M_PISTIL = 7;       // Fresh lime-chartreuse botanical pistil
const M_STAMEN = 8;       // Glowing amber-gold pollen anthers & delicate filaments

// ============================================================================
// 3. HIGH-DENSITY SCULPTED 3D BOTANICAL PEONY BOUQUET GEOMETRY BUILDER
// ============================================================================
// Flat typed geometry buffers cached once per process (purely deterministic, zero mutation during render)
interface BouquetMesh {
  readonly vertCount: number;
  readonly triCount: number;
  readonly pos: Float32Array;     // 3 floats per vertex (world x, y, z)
  readonly norm: Float32Array;    // 3 floats per vertex (smooth analytic normal)
  readonly uv: Float32Array;      // 2 floats per vertex (u along length/radial, v across width)
  readonly ao: Float32Array;      // 1 float per vertex (floral cup AO / stem fold darkening)
  readonly varSeed: Float32Array; // 1 float per vertex (per-petal/leaf deterministic hue & vein seed)
  readonly mat: Uint8Array;       // 1 byte per vertex (material id)
  readonly idx: Uint32Array;      // 3 indices per triangle
}

class MeshBuilder {
  private p: number[] = [];
  private n: number[] = [];
  private t: number[] = [];
  private a: number[] = [];
  private s: number[] = [];
  private m: number[] = [];
  private i: number[] = [];

  addVertex(
    pos: V3,
    norm: V3,
    u: number,
    v: number,
    ao: number,
    seed: number,
    mat: number,
  ): number {
    const id = this.m.length;
    this.p.push(pos[0], pos[1], pos[2]);
    this.n.push(norm[0], norm[1], norm[2]);
    this.t.push(u, v);
    this.a.push(ao);
    this.s.push(seed);
    this.m.push(mat);
    return id;
  }

  addTri(i0: number, i1: number, i2: number): void {
    this.i.push(i0, i1, i2);
  }

  /** Build a smooth vertex-normal grid from a `(rows+1) x (cols+1)` 3D surface grid. */
  addSmoothGrid(
    grid: V3[][],
    uVals: number[],
    vVals: number[],
    aoGrid: number[][],
    seed: number,
    mat: number,
    flipWinding = false,
  ): void {
    const nr = grid.length;
    const nc = grid[0].length;
    const base = this.m.length;

    for (let r = 0; r < nr; r++) {
      for (let c = 0; c < nc; c++) {
        const pC = grid[r][c];
        const pU0 = grid[max(0, r - 1)][c];
        const pU1 = grid[min(nr - 1, r + 1)][c];
        const pV0 = grid[r][max(0, c - 1)];
        const pV1 = grid[r][min(nc - 1, c + 1)];
        const du = sub3(pU1, pU0);
        const dv = sub3(pV1, pV0);
        let cr = cross3(du, dv);
        if (flipWinding) cr = [-cr[0], -cr[1], -cr[2]];
        const nl = len3(cr[0], cr[1], cr[2]);
        const nm: V3 = nl > 1e-8 ? [cr[0] / nl, cr[1] / nl, cr[2] / nl] : [0, 0, 1];
        this.addVertex(pC, nm, uVals[r], vVals[c], aoGrid[r][c], seed, mat);
      }
    }

    for (let r = 0; r < nr - 1; r++) {
      for (let c = 0; c < nc - 1; c++) {
        const a = base + r * nc + c;
        const b = a + 1;
        const d = a + nc;
        const e = d + 1;
        if (!flipWinding) {
          this.addTri(a, d, b);
          this.addTri(b, d, e);
        } else {
          this.addTri(a, b, d);
          this.addTri(b, e, d);
        }
      }
    }
  }

  /** Smooth tubular mesh along a 3D spline with continuous frames & radius profile. */
  addTube(
    pts: readonly V3[],
    radiusFn: (u: number) => number,
    sides: number,
    mat: number,
    seed: number,
    aoBase = 0.85,
  ): void {
    const nPts = pts.length;
    const base = this.m.length;
    let prevT = unit3(
      pts[1][0] - pts[0][0],
      pts[1][1] - pts[0][1],
      pts[1][2] - pts[0][2],
    );
    const ref: V3 = abs(prevT[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let frameN = unit3(...cross3(prevT, ref));
    let frameB = cross3(prevT, frameN);

    for (let i = 0; i < nPts; i++) {
      const u = i / (nPts - 1);
      const p0 = pts[max(0, i - 1)];
      const p1 = pts[min(nPts - 1, i + 1)];
      const tang = unit3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
      // Parallel-transport frame to prevent sudden twist artifacts
      const proj = dot3(frameN[0], frameN[1], frameN[2], tang[0], tang[1], tang[2]);
      frameN = unit3(
        frameN[0] - tang[0] * proj,
        frameN[1] - tang[1] * proj,
        frameN[2] - tang[2] * proj,
      );
      frameB = cross3(tang, frameN);
      prevT = tang;

      const rad = radiusFn(u);
      const p = pts[i];
      for (let s = 0; s <= sides; s++) {
        const ang = (s / sides) * TAU;
        const ca = cos(ang);
        const sa = sin(ang);
        const nm: V3 = [
          frameN[0] * ca + frameB[0] * sa,
          frameN[1] * ca + frameB[1] * sa,
          frameN[2] * ca + frameB[2] * sa,
        ];
        // Slight longitudinal botanical stem fluting for organic tactile highlights
        const flute = 1.0 + 0.04 * sin(ang * 5 + u * 3.0);
        const pos = add3(p, nm, rad * flute);
        const ao = cl(aoBase * (0.76 + 0.24 * sstep(0.0, 0.35, u)), 0.3, 1.0);
        this.addVertex(pos, nm, u, s / sides, ao, seed, mat);
      }
    }

    const stride = sides + 1;
    for (let i = 0; i < nPts - 1; i++) {
      for (let s = 0; s < sides; s++) {
        const a = base + i * stride + s;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        this.addTri(a, b, d);
        this.addTri(b, e, d);
      }
    }
  }

  /** Smooth sculpted 3D ellipsoid (used for plump golden stamen anthers & lime pistil lobes). */
  addEllipsoid(
    center: V3,
    axisA: V3,
    axisB: V3,
    axisC: V3,
    rx: number,
    ry: number,
    rz: number,
    rings: number,
    segs: number,
    mat: number,
    ao: number,
    seed: number,
  ): void {
    const base = this.m.length;
    for (let r = 0; r <= rings; r++) {
      const v = r / rings;
      const phi = v * PI;
      const sp = sin(phi);
      const cp = cos(phi);
      for (let s = 0; s <= segs; s++) {
        const u = s / segs;
        const th = u * TAU;
        const st = sin(th);
        const ct = cos(th);
        const lx = sp * ct;
        const ly = cp;
        const lz = sp * st;
        const px =
          center[0] + axisA[0] * lx * rx + axisB[0] * ly * ry + axisC[0] * lz * rz;
        const py =
          center[1] + axisA[1] * lx * rx + axisB[1] * ly * ry + axisC[1] * lz * rz;
        const pz =
          center[2] + axisA[2] * lx * rx + axisB[2] * ly * ry + axisC[2] * lz * rz;
        const nx = axisA[0] * (lx / rx) + axisB[0] * (ly / ry) + axisC[0] * (lz / rz);
        const ny = axisA[1] * (lx / rx) + axisB[1] * (ly / ry) + axisC[1] * (lz / rz);
        const nz = axisA[2] * (lx / rx) + axisB[2] * (ly / ry) + axisC[2] * (lz / rz);
        const nm = unit3(nx, ny, nz);
        this.addVertex([px, py, pz], nm, v, u, ao, seed, mat);
      }
    }
    const stride = segs + 1;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = base + r * stride + s;
        const b = a + 1;
        const d = a + stride;
        const e = d + 1;
        this.addTri(a, d, b);
        this.addTri(b, d, e);
      }
    }
  }

  finish(): BouquetMesh {
    return {
      vertCount: this.m.length,
      triCount: this.i.length / 3,
      pos: new Float32Array(this.p),
      norm: new Float32Array(this.n),
      uv: new Float32Array(this.t),
      ao: new Float32Array(this.a),
      varSeed: new Float32Array(this.s),
      mat: new Uint8Array(this.m),
      idx: new Uint32Array(this.i),
    };
  }
}

interface PetalTier {
  readonly count: number;
  readonly length: number;
  readonly width: number;
  readonly openAngle: number;
  readonly tipCurl: number;
  readonly cupDepth: number;
  readonly ruffleAmp: number;
  readonly ruffleFreq: number;
  readonly baseOffset: number;
  readonly nu: number;
  readonly nv: number;
  readonly aoBase: number;
  readonly mat: number;
}

const PEONY_TIERS: readonly PetalTier[] = [
  // Calyx sepals hugging underneath the blossom (naturally pointed lanceolate)
  { count: 6, length: 0.76, width: 0.32, openAngle: 1.88, tipCurl: 0.28, cupDepth: 0.08, ruffleAmp: 0.02, ruffleFreq: 2.5, baseOffset: -0.08, nu: 8, nv: 5, aoBase: 0.40, mat: M_SEPAL },
  // Outer crimson-velvet guard petals (broad rounded obovate shells, deeply cupped garden peony silhouette)
  { count: 10, length: 1.32, width: 1.08, openAngle: 1.38, tipCurl: -0.88, cupDepth: 0.34, ruffleAmp: 0.095, ruffleFreq: 3.4, baseOffset: 0.00, nu: 14, nv: 12, aoBase: 0.30, mat: M_PETAL_OUTER },
  // Second tier lush crimson-coral / ruby cupped petals
  { count: 10, length: 1.18, width: 0.98, openAngle: 1.14, tipCurl: -0.88, cupDepth: 0.32, ruffleAmp: 0.088, ruffleFreq: 3.8, baseOffset: 0.04, nu: 13, nv: 11, aoBase: 0.36, mat: M_PETAL_OUTER },
  // Mid-bowl vibrant velvet rose-magenta petals curving warmly inward
  { count: 9, length: 1.00, width: 0.84, openAngle: 0.92, tipCurl: -0.80, cupDepth: 0.28, ruffleAmp: 0.078, ruffleFreq: 4.2, baseOffset: 0.09, nu: 12, nv: 10, aoBase: 0.45, mat: M_PETAL_MID },
  // Mid-inner glowing rose-blush cupped petals
  { count: 8, length: 0.82, width: 0.70, openAngle: 0.72, tipCurl: -0.68, cupDepth: 0.24, ruffleAmp: 0.068, ruffleFreq: 4.6, baseOffset: 0.14, nu: 11, nv: 9, aoBase: 0.56, mat: M_PETAL_MID },
  // Inner silky warm ivory-cream & blush cup petals cradling the stamen crown
  { count: 8, length: 0.64, width: 0.56, openAngle: 0.54, tipCurl: -0.50, cupDepth: 0.18, ruffleAmp: 0.056, ruffleFreq: 5.0, baseOffset: 0.18, nu: 10, nv: 8, aoBase: 0.72, mat: M_PETAL_INNER },
  // Core warm ivory ruffle petals embracing the golden anthers
  { count: 6, length: 0.48, width: 0.42, openAngle: 0.36, tipCurl: -0.32, cupDepth: 0.14, ruffleAmp: 0.044, ruffleFreq: 5.2, baseOffset: 0.21, nu: 9, nv: 7, aoBase: 0.84, mat: M_PETAL_INNER },
];

/** Build one silky, broad, rounded & ruffled 3D garden peony petal (obovate cupped shell). */
function buildPeonyPetal(
  mb: MeshBuilder,
  center: V3,
  axis: V3,
  e1: V3,
  e2: V3,
  phi: number,
  tier: PetalTier,
  openScale: number,
  scale: number,
  seedIdx: number,
): void {
  const er: V3 = [
    e1[0] * cos(phi) + e2[0] * sin(phi),
    e1[1] * cos(phi) + e2[1] * sin(phi),
    e1[2] * cos(phi) + e2[2] * sin(phi),
  ];
  const et: V3 = [
    -e1[0] * sin(phi) + e2[0] * cos(phi),
    -e1[1] * sin(phi) + e2[1] * cos(phi),
    -e1[2] * sin(phi) + e2[2] * cos(phi),
  ];

  const h0 = hash1(seedIdx * 17 + 3);
  const h1 = hash1(seedIdx * 31 + 11);
  const h2 = hash1(seedIdx * 47 + 23);

  const L = tier.length * scale * (0.91 + 0.18 * h0);
  const W = tier.width * scale * (0.92 + 0.16 * h1);
  const openTh = tier.openAngle * openScale + (h2 - 0.5) * 0.12;
  const nu = tier.nu;
  const nv = tier.nv;
  const isSepal = tier.mat === M_SEPAL;

  const grid: V3[][] = [];
  const aoGrid: number[][] = [];
  const uVals: number[] = [];
  const vVals: number[] = [];

  for (let j = 0; j <= nv; j++) vVals.push((j / nv) * 2 - 1);

  // Pre-integrate a smooth curved spine table at 64 samples so any curved radial distance `r`
  // along `u * edgeReach(v)` evaluates an exact, smooth 3D cupped petal surface with rounded top lip!
  const SPINE_N = 48;
  const spPos: V3[] = [];
  const spNrm: V3[] = [];
  let pCur: V3 = add3(add3(center, axis, tier.baseOffset * scale), er, 0.08 * scale);
  for (let s = 0; s <= SPINE_N; s++) {
    const t = s / SPINE_N;
    const tipReflex = tier.mat === M_PETAL_OUTER ? 0.16 * powPos(max(0, t - 0.72) / 0.28, 2.0) : 0.0;
    const th = openTh + tier.tipCurl * t * t + tipReflex;
    const tang: V3 = [
      er[0] * sin(th) + axis[0] * cos(th),
      er[1] * sin(th) + axis[1] * cos(th),
      er[2] * sin(th) + axis[2] * cos(th),
    ];
    const nrm: V3 = [
      -er[0] * cos(th) + axis[0] * sin(th),
      -er[1] * cos(th) + axis[1] * sin(th),
      -er[2] * cos(th) + axis[2] * sin(th),
    ];
    if (s > 0) pCur = add3(pCur, tang, L / SPINE_N);
    spPos.push(pCur);
    spNrm.push(nrm);
  }

  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    uVals.push(u);

    const row: V3[] = [];
    const aoRow: number[] = [];
    for (let j = 0; j <= nv; j++) {
      const v = vVals[j];
      const av = abs(v);

      // Broad rounded obovate peony shell boundary (never collapses to a spiky lotus point!)
      // Smoothly rounds the shoulders (v near +/-1) back into the curved sides, with a delicate
      // organic garden-peony ruffled crown undulation across the broad top lip.
      const v2 = v * v;
      const v4 = v2 * v2;
      const edgeReach = isSepal
        ? 1.0 - 0.58 * v2
        : cl(
            1.0 -
              0.11 * v2 -
              0.19 * v4 +
              0.032 * sin(v * PI * 2.2 + h1 * TAU) -
              0.024 * exp(-v2 * 14.0),
            0.55,
            1.06,
          );

      const uArc = cl(u * edgeReach, 0.0, 1.0);
      const sf = uArc * SPINE_N;
      const s0 = min(SPINE_N - 1, floor(sf));
      const ft = sf - s0;
      const baseP: V3 = [
        mix(spPos[s0][0], spPos[s0 + 1][0], ft),
        mix(spPos[s0][1], spPos[s0 + 1][1], ft),
        mix(spPos[s0][2], spPos[s0 + 1][2], ft),
      ];
      const nrm: V3 = unit3(
        mix(spNrm[s0][0], spNrm[s0 + 1][0], ft),
        mix(spNrm[s0][1], spNrm[s0 + 1][1], ft),
        mix(spNrm[s0][2], spNrm[s0 + 1][2], ft),
      );

      // Lateral fan width: narrow at calyx attachment (u=0), lush & broad across upper shell (u=0.6..1.0)
      const widthEnv = isSepal
        ? sin(PI * powPos(u, 0.70)) * (1.0 - 0.30 * u)
        : (0.16 + 0.84 * powPos(u, 0.58)) * (1.0 - 0.09 * powPos(max(0, u - 0.72) / 0.28, 2.0));
      const halfW = W * 0.5 * widthEnv;

      // Bowl cupping across width + organic silk ruffle near the rounded outer margin
      const cup = tier.cupDepth * scale * (1.0 - v2) * sin(PI * cl(u * 0.90, 0.0, 0.98));
      const ruffle =
        tier.ruffleAmp *
        scale *
        powPos(u, 1.50) *
        (0.56 * sin(v * tier.ruffleFreq + h0 * TAU + u * 2.2) +
          0.44 * cos(v * (tier.ruffleFreq * 1.55) - h2 * TAU + u * 3.4)) *
        (0.35 + 0.65 * av);

      const pSide = add3(baseP, et, v * halfW);
      const pFinal = add3(pSide, nrm, -cup + ruffle);
      row.push(pFinal);

      // Floral cup ambient occlusion: deep velvety wine shadow in creases, luminous toward broad ruffled lip
      const ao = cl(mix(tier.aoBase, 1.0, powPos(u, 0.80)) * (0.86 + 0.14 * av), 0.20, 1.0);
      aoRow.push(ao);
    }
    grid.push(row);
    aoGrid.push(aoRow);
  }

  mb.addSmoothGrid(grid, uVals, vVals, aoGrid, hash1(seedIdx * 73 + 5), tier.mat, false);
}

/** Build a complete sculpted 3D peony blossom: sepals + 6 petal tiers + pistil + 52 golden stamens. */
function buildPeonyBlossom(
  mb: MeshBuilder,
  center: V3,
  axisRaw: V3,
  scale: number,
  openScale: number,
  rotOffset: number,
  seedBase: number,
): void {
  const axis = unit3(axisRaw[0], axisRaw[1], axisRaw[2]);
  const ref: V3 = abs(axis[1]) < 0.88 ? [0, 1, 0] : [1, 0, 0];
  const e1 = unit3(...cross3(axis, ref));
  const e2 = cross3(axis, e1);

  PEONY_TIERS.forEach((tier, tIdx) => {
    const tOpen = tIdx === 0 ? 1.0 : mix(0.68, 1.0, openScale);
    for (let k = 0; k < tier.count; k++) {
      const sd = seedBase * 193 + tIdx * 37 + k * 7;
      const jitter = (hash1(sd + 13) - 0.5) * 0.24;
      const phi = rotOffset + tIdx * 0.68 + ((k + jitter) * TAU) / tier.count;
      buildPeonyPetal(mb, center, axis, e1, e2, phi, tier, tOpen, scale, sd);
    }
  });

  // Sculpted 3-lobed fresh lime-chartreuse pistil nestled in the glowing center
  const pistilBase = add3(center, axis, 0.24 * scale);
  for (let lobe = 0; lobe < 3; lobe++) {
    const la = rotOffset + (lobe * TAU) / 3;
    const offset = add3(e1, e2, sin(la) / (cos(la) || 1e-4));
    void offset;
    const dirL: V3 = [
      e1[0] * cos(la) + e2[0] * sin(la),
      e1[1] * cos(la) + e2[1] * sin(la),
      e1[2] * cos(la) + e2[2] * sin(la),
    ];
    const lp = add3(add3(pistilBase, dirL, 0.055 * scale), axis, 0.06 * scale);
    mb.addEllipsoid(
      lp,
      e1,
      axis,
      e2,
      0.085 * scale,
      0.135 * scale,
      0.085 * scale,
      6,
      8,
      M_PISTIL,
      0.95,
      hash1(seedBase + lobe * 19),
    );
  }

  // Dense Fibonacci phyllotaxis crown of 52 glowing golden stamen filaments & pollen anthers
  const stamenCount = scale > 0.85 ? 52 : 36;
  const maxR = 0.42 * scale * mix(0.7, 1.0, openScale);
  for (let k = 0; k < stamenCount; k++) {
    const frac = (k + 0.5) / stamenCount;
    const ang = k * GOLDEN + rotOffset;
    const rr = maxR * sqrt(frac);
    const ca = cos(ang);
    const sa = sin(ang);
    const radDir: V3 = [
      e1[0] * ca + e2[0] * sa,
      e1[1] * ca + e2[1] * sa,
      e1[2] * ca + e2[2] * sa,
    ];
    const hLift = (0.28 + 0.18 * (1.0 - frac * 0.72) + 0.04 * hash1(seedBase + k * 11)) * scale;
    const basePt = add3(add3(center, radDir, rr * 0.42), axis, 0.16 * scale);
    const midPt = add3(add3(center, radDir, rr * 0.78), axis, (0.16 + hLift * 0.62) * scale);
    const tipPt = add3(add3(center, radDir, rr), axis, (0.16 + hLift) * scale);

    // Delicate golden filament
    mb.addTube([basePt, midPt, tipPt], (u) => (0.014 - 0.004 * u) * scale, 4, M_STAMEN, hash1(seedBase + k * 7), 0.78);

    // Plump pollen anther ellipsoid sitting atop the filament
    const aRad = (0.046 + 0.014 * hash1(seedBase + k * 29)) * scale;
    const tangDir = unit3(...cross3(axis, radDir));
    mb.addEllipsoid(
      add3(tipPt, axis, aRad * 0.45),
      radDir,
      axis,
      tangDir,
      aRad * 1.15,
      aRad * 0.92,
      aRad * 0.82,
      5,
      7,
      M_STAMEN,
      1.0,
      hash1(seedBase + k * 41),
    );
  }
}

/** Build a sculpted 3D serrated, V-folded, arching botanical peony leaf with pale midrib. */
function buildBotanicalLeaf(
  mb: MeshBuilder,
  root: V3,
  dirRaw: V3,
  length: number,
  width: number,
  droop: number,
  twist: number,
  seed: number,
): void {
  const dir = unit3(dirRaw[0], dirRaw[1], dirRaw[2]);
  const side0 = unit3(...cross3(dir, [0, 1, 0]));
  const up0 = cross3(side0, dir);

  const nu = 22;
  const nv = 8;
  const grid: V3[][] = [];
  const aoGrid: number[][] = [];
  const uVals: number[] = [];
  const vVals: number[] = [];
  const ribPts: V3[] = [];

  for (let j = 0; j <= nv; j++) vVals.push((j / nv) * 2 - 1);

  for (let i = 0; i <= nu; i++) {
    const u = i / nu;
    uVals.push(u);
    const roll = twist * u;
    const cr = cos(roll);
    const sr = sin(roll);
    const side: V3 = [
      side0[0] * cr + up0[0] * sr,
      side0[1] * cr + up0[1] * sr,
      side0[2] * cr + up0[2] * sr,
    ];
    const up: V3 = [
      -side0[0] * sr + up0[0] * cr,
      -side0[1] * sr + up0[1] * cr,
      -side0[2] * sr + up0[2] * cr,
    ];

    const spine = add3(add3(root, dir, length * u), up0, -droop * length * u * u);
    ribPts.push(add3(spine, up, 0.018));

    // Botanical lanceolate peony leaflet silhouette with delicate marginal serration teeth
    const env = powPos(sin(PI * cl(u, 0.01, 0.995)), 0.72) * (1.0 - 0.24 * u);
    const serratePhase = (u * 10.5 + seed * 3.0) % 1.0;
    const tooth = u > 0.14 && u < 0.93 ? 1.0 + 0.14 * powPos(serratePhase, 1.4) : 1.0;
    const halfW = width * 0.5 * env;

    const row: V3[] = [];
    const aoRow: number[] = [];
    for (let j = 0; j <= nv; j++) {
      const v = vVals[j];
      const av = abs(v);
      const edgeScale = av > 0.85 ? mix(1.0, tooth, (av - 0.85) / 0.15) : 1.0;
      // Graceful V-fold along midrib + gentle downward edge curl
      const vFold = width * 0.16 * av * (1.0 - 0.35 * av) * sin(PI * u);
      const wave = 0.032 * width * sin(u * 12.0 + seed * 5.0) * av;
      const p = add3(add3(spine, side, v * halfW * edgeScale), up, vFold + wave);
      row.push(p);
      // Center fold crease slightly darker AO, leaf margins catch backlit glow
      const ao = cl(0.66 + 0.26 * av + 0.08 * u, 0.5, 1.0);
      aoRow.push(ao);
    }
    grid.push(row);
    aoGrid.push(aoRow);
  }

  mb.addSmoothGrid(grid, uVals, vVals, aoGrid, seed, M_LEAF, false);
  // Subtle pale chartreuse-jade botanical midrib running down the center crease
  mb.addTube(ribPts, (u) => 0.026 * (1.0 - 0.78 * u), 5, M_STEM, seed + 0.31, 0.95);
}

/** Sample a 3D cubic Bezier curve into `steps + 1` smooth points. */
function sampleBezier(p0: V3, p1: V3, p2: V3, p3: V3, steps: number): V3[] {
  const pts: V3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const m = 1 - t;
    const m2 = m * m;
    const t2 = t * t;
    pts.push([
      m2 * m * p0[0] + 3 * m2 * t * p1[0] + 3 * m * t2 * p2[0] + t2 * t * p3[0],
      m2 * m * p0[1] + 3 * m2 * t * p1[1] + 3 * m * t2 * p2[1] + t2 * t * p3[1],
      m2 * m * p0[2] + 3 * m2 * t * p1[2] + 3 * m * t2 * p2[2] + t2 * t * p3[2],
    ]);
  }
  return pts;
}

let CACHED_BOUQUET: BouquetMesh | undefined;
function getBouquetMesh(): BouquetMesh {
  if (CACHED_BOUQUET) return CACHED_BOUQUET;

  const mb = new MeshBuilder();

  // 1. Graceful sweeping S-curved deep emerald botanical stems (extended cleanly for 9:16 vertical!)
  const heroStem = sampleBezier(
    [-0.20, -6.20, -0.40],
    [1.65, -2.35, 0.08],
    [-0.95, 0.55, 0.30],
    [0.58, 2.15, 0.28],
    44,
  );
  const leftStem = sampleBezier(
    [-0.12, -6.20, -0.45],
    [-1.85, -2.65, -0.12],
    [-1.18, 0.20, -0.34],
    [-2.42, 1.42, -0.36],
    40,
  );
  const rightStem = sampleBezier(
    [0.08, -6.20, -0.36],
    [1.55, -2.85, -0.18],
    [1.72, -1.15, -0.22],
    [2.38, -0.30, -0.18],
    34,
  );

  mb.addTube(heroStem, (u) => mix(0.118, 0.082, u), 10, M_STEM, 0.17, 0.82);
  mb.addTube(leftStem, (u) => mix(0.102, 0.072, u), 10, M_STEM, 0.43, 0.80);
  mb.addTube(rightStem, (u) => mix(0.092, 0.068, u), 9, M_STEM, 0.71, 0.78);

  // 2. Sculpted 3D serrated peony leaves arching harmoniously across the bouquet & glass boundary
  // Broad mid-left arching leaf tilted toward the lens to reveal V-fold, serrations & pale chartreuse midrib
  buildBotanicalLeaf(mb, leftStem[26], [-0.88, -0.22, 0.44], 2.02, 1.08, 0.28, 0.52, 0.12);
  // Upward diagonal sculpted leaf rising between left & hero stems
  buildBotanicalLeaf(mb, leftStem[27], [-0.10, 0.84, 0.54], 1.78, 0.94, 0.34, 0.16, 0.28);
  // Bold lower-left arching leaf framing above the M of MELT
  buildBotanicalLeaf(mb, leftStem[18], [-0.74, -0.34, 0.54], 2.04, 1.08, 0.26, 0.38, 0.44);
  // Iconic right-crossing broad emerald leaf tilted open toward camera as it slices into the fluted glass!
  buildBotanicalLeaf(mb, heroStem[25], [0.92, -0.24, 0.36], 2.68, 1.24, 0.26, -0.58, 0.61);
  // Companion deeper emerald leaf slightly below, framing above the right side of MELT
  buildBotanicalLeaf(mb, heroStem[21], [0.86, -0.40, -0.28], 1.98, 0.94, 0.26, -0.42, 0.77);
  // Subtle left-crown calyx leaflet near the side peony
  buildBotanicalLeaf(mb, leftStem[32], [-0.72, 0.48, -0.40], 1.28, 0.66, 0.22, -0.24, 0.89);
  // Lower-right accent leaf behind the fluted glass pane below the bud
  buildBotanicalLeaf(mb, rightStem[23], [0.82, -0.34, 0.30], 1.68, 0.86, 0.24, -0.48, 0.95);

  // 3. Three Sculpted 3D Peony Blossoms (balanced breathing room below top-left header)
  // Hero Peony (upper center-right, right ~38% bisected cleanly by the vertical fluted glass pane!)
  buildPeonyBlossom(mb, [0.64, 2.22, 0.32], [-0.16, 0.26, 0.95], 1.05, 1.0, 0.24, 1);

  // Secondary Left Peony (upper-left, rich velvet crimson/tangerine & glowing gold heart)
  buildPeonyBlossom(mb, [-2.46, 1.48, -0.34], [-0.24, 0.30, 0.92], 0.76, 0.88, 1.15, 2);

  // Lower-Right Half-Open Peony Bud (positioned squarely behind the fluted glass pane!)
  buildPeonyBlossom(mb, [2.42, -0.26, -0.16], [0.22, 0.32, 0.92], 0.62, 0.68, 2.35, 3);

  CACHED_BOUQUET = mb.finish();
  return CACHED_BOUQUET;
}

// ============================================================================
// 4. PER-PIXEL BOTANICAL SURFACE SHADING (LINEAR HDR + BASE TONE + NORMALS)
// ============================================================================
interface BotanicalShade {
  r: number;
  g: number;
  b: number;
  emit: number;
}

/** Compute procedural Base Tone albedo (in linear RGB) for any botanical material. */
function evalBotanicalBaseTone(
  mat: number,
  u: number,
  v: number,
  seed: number,
  outRgb: [number, number, number],
): number {
  const av = abs(v);
  let emit = 0.0;

  if (mat === M_STEM) {
    // Rich deep forest emerald (#1F4A3A) with botanical jade highlights
    const t = cl01(0.18 + 0.36 * u + 0.14 * sin(v * TAU * 3.0 + seed * 10.0));
    outRgb[0] = mix(L_EMERALD[0] * 0.78, L_JADE[0] * 0.85, t);
    outRgb[1] = mix(L_EMERALD[1] * 0.82, L_JADE[1] * 0.88, t);
    outRgb[2] = mix(L_EMERALD[2] * 0.75, L_JADE[2] * 0.82, t);
    if (seed > 0.3 && u > 0.05) {
      // Midrib vein glows subtly brighter lime-chartreuse (#C9F2A8)
      outRgb[0] = mix(outRgb[0], L_LIME[0] * 0.85, 0.26);
      outRgb[1] = mix(outRgb[1], L_LIME[1] * 0.88, 0.26);
      outRgb[2] = mix(outRgb[2], L_LIME[2] * 0.80, 0.26);
    }
    return 0.0;
  }

  if (mat === M_LEAF) {
    // Deep forest emerald base -> botanical jade blade -> luminous lime-chartreuse midrib & serrated edge
    const midrib = exp(-av * av * 55.0) * (1.0 - 0.52 * u);
    const latVein = powPos(max(0, cos((u * 14.0 - av * 5.2) * PI)), 10.0) * (1.0 - av) * 0.26;
    const edgeGlow = sstep(0.72, 1.0, av) * 0.32;
    const bladeT = cl01(0.18 + 0.38 * u + 0.18 * av + (seed - 0.5) * 0.16);
    let r = mix(L_EMERALD[0] * 0.80, L_JADE[0] * 0.86, bladeT);
    let g = mix(L_EMERALD[1] * 0.86, L_JADE[1] * 0.90, bladeT);
    let b = mix(L_EMERALD[2] * 0.78, L_JADE[2] * 0.84, bladeT);
    const veinAmt = cl01(midrib * 0.68 + latVein + edgeGlow * 0.42);
    r = mix(r, L_LIME[0] * 0.90, veinAmt);
    g = mix(g, L_LIME[1] * 0.92, veinAmt);
    b = mix(b, L_LIME[2] * 0.84, veinAmt);
    outRgb[0] = r;
    outRgb[1] = g;
    outRgb[2] = b;
    return midrib * 0.10;
  }

  if (mat === M_SEPAL) {
    const tipWarm = sstep(0.55, 1.0, u) * 0.34;
    outRgb[0] = mix(L_EMERALD[0] * 0.95, L_CRIMSON[0] * 0.50, tipWarm);
    outRgb[1] = mix(L_JADE[1] * 0.72, L_EMERALD[1] * 0.50, tipWarm);
    outRgb[2] = mix(L_EMERALD[2] * 0.65, L_CRIMSON[2] * 0.32, tipWarm);
    return 0.0;
  }

  if (mat === M_PETAL_OUTER) {
    // Deep sumptuous velvet wine-crimson base -> lush ruby crimson -> warm tangerine-coral sunlit edge
    const silkVein = 0.08 * sin(v * 26.0 + u * 4.5 + seed * 19.0);
    const warmVariant = seed;
    const deepWine: V3 = [0.095, 0.003, 0.018];
    const midR = mix(L_CRIMSON[0] * 0.86, L_TANGERINE[0] * 0.78, warmVariant * 0.38);
    const midG = mix(L_CRIMSON[1] * 0.65, L_TANGERINE[1] * 0.62, warmVariant * 0.34);
    const midB = mix(L_CRIMSON[2] * 0.78, L_TANGERINE[2] * 0.52, warmVariant * 0.26);

    const baseMix = sstep(0.08, 0.62, u);
    const tipGlow = sstep(0.72, 1.0, u) * (0.28 + 0.32 * av);
    let r = mix(deepWine[0], midR, baseMix);
    let g = mix(deepWine[1], midG, baseMix);
    let b = mix(deepWine[2], midB, baseMix);
    r = mix(r, mix(L_TANGERINE[0], L_ROSE[0], 0.45) * 0.92, tipGlow) * (1.0 + silkVein);
    g = mix(g, mix(L_TANGERINE[1], L_ROSE[1], 0.45) * 0.78, tipGlow) * (1.0 + silkVein);
    b = mix(b, mix(L_TANGERINE[2], L_ROSE[2], 0.45) * 0.76, tipGlow) * (1.0 + silkVein);
    outRgb[0] = max(0, r);
    outRgb[1] = max(0, g);
    outRgb[2] = max(0, b);
    return tipGlow * 0.06;
  }

  if (mat === M_PETAL_MID) {
    // Deep plum-berry base -> vivid velvet rose-magenta -> silky blush ruffled lip
    const silkVein = 0.07 * sin(v * 22.0 + u * 4.2 + seed * 23.0);
    const berry: V3 = [0.16, 0.008, 0.072];
    const roseMidR = mix(L_ROSE[0] * 0.84, L_TANGERINE[0] * 0.76, seed * 0.22);
    const roseMidG = mix(L_ROSE[1] * 0.70, L_BLUSH[1] * 0.64, seed * 0.18);
    const roseMidB = mix(L_ROSE[2] * 0.82, L_BLUSH[2] * 0.72, seed * 0.16);

    const t1 = sstep(0.08, 0.56, u);
    const t2 = sstep(0.68, 1.0, u);
    let r = mix(berry[0], roseMidR, t1);
    let g = mix(berry[1], roseMidG, t1);
    let b = mix(berry[2], roseMidB, t1);
    r = mix(r, L_BLUSH[0] * 0.86, t2 * 0.52) * (1.0 + silkVein);
    g = mix(g, L_BLUSH[1] * 0.78, t2 * 0.52) * (1.0 + silkVein);
    b = mix(b, L_BLUSH[2] * 0.80, t2 * 0.52) * (1.0 + silkVein);
    outRgb[0] = max(0, r);
    outRgb[1] = max(0, g);
    outRgb[2] = max(0, b);
    return t2 * 0.10;
  }

  if (mat === M_PETAL_INNER) {
    // Silky rose-blush throat -> sculpted warm ivory cream (#FFF8E6) cup petals (readable folds, never blown flat white!)
    const silkVein = 0.05 * sin(v * 20.0 + seed * 17.0);
    const t = sstep(0.14, 0.76, u);
    outRgb[0] = mix(L_BLUSH[0] * 0.85, L_CREAM[0] * 0.88, t) * (1.0 + silkVein);
    outRgb[1] = mix(L_BLUSH[1] * 0.72, L_CREAM[1] * 0.82, t) * (1.0 + silkVein);
    outRgb[2] = mix(L_BLUSH[2] * 0.74, L_CREAM[2] * 0.76, t) * (1.0 + silkVein);
    emit = 0.08 + 0.18 * sstep(0.35, 0.95, u);
    return emit;
  }

  if (mat === M_PISTIL) {
    const t = cl01(0.30 + 0.70 * u);
    outRgb[0] = mix(L_JADE[0], L_LIME[0], t);
    outRgb[1] = mix(L_JADE[1], L_LIME[1], t);
    outRgb[2] = mix(L_JADE[2], L_LIME[2], t);
    return 0.24;
  }

  // M_STAMEN: rich warm golden-saffron & amber glowing pollen anthers
  const glowT = cl01(0.22 + 0.78 * u + 0.14 * (seed - 0.5));
  outRgb[0] = mix(L_TANGERINE[0] * 0.85, L_GOLD[0] * 1.04, glowT);
  outRgb[1] = mix(L_HALATION[1] * 0.74, L_GOLD[1] * 0.92, glowT);
  outRgb[2] = mix(L_GOLD[2] * 0.20, L_HALATION[2] * 0.42, glowT);
  return 0.52 + 0.44 * glowT;
}

/** Shade a botanical surface point in linear HDR RGB with velvet sheen & backlit SSS. */
function shadeBotanicalPixel(
  mat: number,
  nx: number,
  ny: number,
  nz: number,
  vx: number,
  vy: number,
  vz: number,
  u: number,
  v: number,
  ao: number,
  seed: number,
  stamenPulse: number,
  out: BotanicalShade,
): void {
  const base: [number, number, number] = [0, 0, 0];
  const baseEmit = evalBotanicalBaseTone(mat, u, v, seed, base);

  // Two-sided lighting: flip normal toward viewer for paper-thin backlit petals & leaves
  let nnx = nx;
  let nny = ny;
  let nnz = nz;
  let ndv = dot3(nnx, nny, nnz, vx, vy, vz);
  if (ndv < 0) {
    nnx = -nnx;
    nny = -nny;
    nnz = -nnz;
    ndv = -ndv;
  }
  ndv = cl01(ndv);

  // Subtle silk micro-normal ripple on petals & leaf blade ridges
  if (mat === M_PETAL_OUTER || mat === M_PETAL_MID || mat === M_PETAL_INNER) {
    const rib = 0.08 * cos(v * 26.0 + seed * 17.0);
    nnx += rib * 0.65;
    nny += rib * 0.35;
    const il = 1.0 / (len3(nnx, nny, nnz) || 1);
    nnx *= il;
    nny *= il;
    nnz *= il;
    ndv = cl01(dot3(nnx, nny, nnz, vx, vy, vz));
  }

  // Soft wrap-Lambert key lighting (organic botanical tissues scatter internally, zero harsh CG terminator)
  const rawKey = dot3(nnx, nny, nnz, KEY_DIR[0], KEY_DIR[1], KEY_DIR[2]);
  const wrapKey = cl01((rawKey + 0.38) / 1.38);
  const directKey = max(0, rawKey);

  // Backlit subsurface scattering (SSS) through thin petals and leaf margins!
  const backDot = cl01(dot3(nnx, nny, nnz, -BACK_DIR[0], -BACK_DIR[1], -BACK_DIR[2]) * 0.5 + 0.5);
  const thinness =
    mat === M_PETAL_INNER
      ? 0.65 + 0.35 * u
      : mat === M_PETAL_MID || mat === M_PETAL_OUTER
        ? 0.25 + 0.75 * powPos(u, 1.2)
        : mat === M_LEAF
          ? 0.18 + 0.62 * abs(v) * sstep(0.15, 0.9, u)
          : 0.15;
  const sss = powPos(backDot, 1.8) * thinness * (0.45 + 0.55 * ao);

  // Fill from lower-right emerald studio bounce
  const fill = cl01(dot3(nnx, nny, nnz, FILL_DIR[0], FILL_DIR[1], FILL_DIR[2]) * 0.5 + 0.5);

  // Velvety grazing Fresnel sheen (signature real peony petal texture!)
  const fresnel = powPos(1.0 - ndv, 2.6);

  // Specular glint (dewy on leaves/stems, silky soft on petals)
  const hx = KEY_DIR[0] + vx;
  const hy = KEY_DIR[1] + vy;
  const hz = KEY_DIR[2] + vz;
  const hLen = len3(hx, hy, hz) || 1;
  const ndh = cl01(dot3(nnx, nny, nnz, hx / hLen, hy / hLen, hz / hLen));
  const specPow = mat === M_LEAF || mat === M_STEM ? 28.0 : 12.0;
  const specAmt = mat === M_LEAF || mat === M_STEM ? 0.34 : 0.14;
  const spec = powPos(ndh, specPow) * specAmt * ao;

  // Ambient + Key + Fill irradiance
  const ambR = 0.08 * ao + 0.04 * fill * L_EMERALD[0];
  const ambG = 0.10 * ao + 0.08 * fill * L_JADE[1];
  const ambB = 0.09 * ao + 0.06 * fill * L_JADE[2];

  const keyScale = (0.30 + 1.08 * wrapKey + 0.32 * directKey) * (0.42 + 0.58 * ao);

  let r = base[0] * (ambR + keyScale * 1.06);
  let g = base[1] * (ambG + keyScale * 0.99);
  let b = base[2] * (ambB + keyScale * 0.92);

  // Subsurface backlit glow tint tailored to tissue pigment (velvet shadow-rich, never pale washed out!)
  if (mat === M_LEAF || mat === M_STEM || mat === M_SEPAL) {
    r += sss * L_LIME[0] * 0.34;
    g += sss * L_LIME[1] * 0.44;
    b += sss * L_LIME[2] * 0.20;
    // Dewy crisp specular on leaf ridges
    r += spec * 0.72 + fresnel * L_LIME[0] * 0.18 * ao;
    g += spec * 0.84 + fresnel * L_LIME[1] * 0.22 * ao;
    b += spec * 0.64 + fresnel * L_LIME[2] * 0.14 * ao;
  } else if (mat === M_PETAL_OUTER || mat === M_PETAL_MID) {
    // Backlit crimson/rose petals transmit rich ruby-tangerine glow strictly along thin ruffled tips
    r += sss * mix(L_TANGERINE[0], L_ROSE[0], mat === M_PETAL_MID ? 0.55 : 0.24) * 0.40;
    g += sss * mix(L_TANGERINE[1], L_HALATION[1], 0.40) * 0.18;
    b += sss * mix(L_ROSE[2], L_HALATION[2], 0.35) * 0.16;
    // Velvety rose-ruby grazing sheen on ruffled petal rims
    r += fresnel * mix(L_ROSE[0], L_HALATION[0], 0.35) * 0.22 * ao + spec * 0.62;
    g += fresnel * mix(L_ROSE[1], L_HALATION[1], 0.35) * 0.14 * ao + spec * 0.46;
    b += fresnel * mix(L_ROSE[2], L_CREAM[2], 0.32) * 0.16 * ao + spec * 0.42;
  } else if (mat === M_PETAL_INNER) {
    // Silky luminous ivory heart petals with preserved 3D folds & warm golden bounce from the stamens
    const coreGlow = baseEmit * (0.48 + 0.20 * stamenPulse);
    r += sss * L_HALATION[0] * 0.38 + coreGlow * L_CREAM[0] + fresnel * 0.20 * L_CREAM[0];
    g += sss * L_HALATION[1] * 0.30 + coreGlow * L_CREAM[1] * 0.90 + fresnel * 0.18 * L_CREAM[1];
    b += sss * L_HALATION[2] * 0.22 + coreGlow * L_CREAM[2] * 0.78 + fresnel * 0.14 * L_CREAM[2];
  } else if (mat === M_PISTIL) {
    r += baseEmit * L_LIME[0] * 0.42 + spec * 0.5;
    g += baseEmit * L_LIME[1] * 0.52 + spec * 0.6;
    b += baseEmit * L_LIME[2] * 0.34 + spec * 0.45;
  } else if (mat === M_STAMEN) {
    // Warm amber-saffron HDR stamen crown (distinct glowing gold jewel, drives smear + warm halation!)
    const hdr = (0.78 + 0.26 * stamenPulse) * baseEmit;
    r += hdr * L_GOLD[0] * 1.15 + spec * 0.75;
    g += hdr * L_GOLD[1] * 0.78 + spec * 0.55;
    b += hdr * L_HALATION[2] * 0.24 + spec * 0.26;
  }

  out.r = r;
  out.g = g;
  out.b = b;
  out.emit = baseEmit;
}

// ============================================================================
// 5. NOCTURNAL CONSERVATORY GROUND & VINTAGE FAST-PRIME BOKEH ORBS
// ============================================================================
interface BokehOrb {
  readonly rx: number;
  readonly ry: number;
  readonly rad: number;
  readonly col: V3;
  readonly intensity: number;
  readonly rimBias: number;
}

function buildBokehOrbs(): readonly BokehOrb[] {
  // Curated, ethereal fast-prime vintage aperture orbs (leaving serene nocturnal negative space!)
  return [
    // Soft amber-gold & chartreuse glow nestled gently behind the left & central stems
    { rx: 162, ry: 146, rad: 31, col: L_GOLD, intensity: 0.22, rimBias: 0.14 },
    { rx: 204, ry: 176, rad: 23, col: L_LIME, intensity: 0.15, rimBias: 0.12 },
    { rx: 102, ry: 294, rad: 29, col: L_TANGERINE, intensity: 0.21, rimBias: 0.18 },
    { rx: 142, ry: 274, rad: 24, col: L_HALATION, intensity: 0.18, rimBias: 0.16 },
    // Orbs situated behind the fluted glass pane -> refracted into dreamy vertical light columns!
    { rx: 386, ry: 158, rad: 28, col: L_GOLD, intensity: 0.24, rimBias: 0.14 },
    { rx: 416, ry: 138, rad: 20, col: L_LIME, intensity: 0.18, rimBias: 0.12 },
    { rx: 350, ry: 214, rad: 24, col: L_HALATION, intensity: 0.18, rimBias: 0.14 },
    { rx: 422, ry: 278, rad: 15, col: L_TANGERINE, intensity: 0.16, rimBias: 0.16 },
    // Quiet lower atmospheric depth accents
    { rx: 276, ry: 288, rad: 24, col: L_ROSE, intensity: 0.14, rimBias: 0.12 },
    { rx: 332, ry: 302, rad: 20, col: L_HALATION, intensity: 0.14, rimBias: 0.14 },
  ];
}

const BOKEH_ORBS = buildBokehOrbs();

/** Evaluate the deep nocturnal conservatory background (#0A0F14 / #0B1410 + subtle vertical forest depth). */
function evalBackgroundLinear(rx: number, ry: number, out: [number, number, number]): void {
  const ux = rx / REF_W;
  const uy = ry / REF_H;

  // Deep nocturnal ground (#0A0F14 midnight slate at perimeter, #0B1410 dark pine-emerald behind bouquet)
  const dx = (ux - 0.48) * 1.25;
  const dy = (uy - 0.44) * 1.18;
  const r2 = dx * dx + dy * dy;
  const vig = exp(-r2 * 2.15);

  // Restrained vertical out-of-focus dark emerald drapery (preserves rich darkroom negative space!)
  const curtain =
    0.5 +
    0.28 * sin(rx * 0.055 + 0.8) +
    0.16 * cos(rx * 0.118 - 1.2) +
    0.06 * sin(rx * 0.21 + ry * 0.015);
  const foliageMist = cl01(curtain) * (0.28 + 0.72 * vig) * (1.0 - 0.28 * uy);

  let r = mix(L_BG_NIGHT[0], L_BG_PINE[0], vig);
  let g = mix(L_BG_NIGHT[1], L_BG_PINE[1], vig);
  let b = mix(L_BG_NIGHT[2], L_BG_PINE[2], vig);

  // Subtle deep forest emerald (#1F4A3A) vertical conservatory depth wisps
  r += L_EMERALD[0] * foliageMist * 0.16;
  g += L_EMERALD[1] * foliageMist * 0.22;
  b += L_EMERALD[2] * foliageMist * 0.15;

  // Tight warm darkroom aura kissing the immediate air behind the two upper blooms (preserves crisp fg/bg contrast!)
  const h1 = exp(-((rx - 266) * (rx - 266) + (ry - 114) * (ry - 114)) / (64 * 64));
  const h2 = exp(-((rx - 130) * (rx - 130) + (ry - 144) * (ry - 144)) / (50 * 50));
  const warmAura = h1 * 0.052 + h2 * 0.036;
  r += L_HALATION[0] * warmAura;
  g += L_HALATION[1] * warmAura * 0.64;
  b += L_HALATION[2] * warmAura * 0.34;

  out[0] = r;
  out[1] = g;
  out[2] = b;
}

/** Add soft vintage-lens aperture bokeh orbs onto linear HDR buffer (masked behind flowers). */
function addBokehOrbsLinear(
  rBuf: Float32Array,
  gBuf: Float32Array,
  bBuf: Float32Array,
  occBuf: Float32Array, // 0 = background, 1 = opaque flower
  W: number,
  H: number,
  view: { readonly s: number; readonly ox: number; readonly oy: number },
  audioPulse: number,
): void {
  const invS = 1.0 / view.s;
  const boost = 1.0 + 0.22 * audioPulse;

  for (let i = 0; i < BOKEH_ORBS.length; i++) {
    const orb = BOKEH_ORBS[i];
    const cx = (orb.rx - view.ox) * invS;
    const cy = (orb.ry - view.oy) * invS;
    const radPx = orb.rad * invS;
    const padRad = radPx * 1.25;

    const x0 = max(0, floor(cx - padRad));
    const x1 = min(W - 1, ceil(cx + padRad));
    const y0 = max(0, floor(cy - padRad));
    const y1 = min(H - 1, ceil(cy + padRad));
    if (x0 > x1 || y0 > y1) continue;

    const invR = 1.0 / max(1e-4, radPx);
    const intens = orb.intensity * boost;

    for (let py = y0; py <= y1; py++) {
      const dy = (py + 0.5 - cy) * invR;
      const dy2 = dy * dy;
      const row = py * W;
      for (let px = x0; px <= x1; px++) {
        const k = row + px;
        const bgVis = 1.0 - occBuf[k];
        if (bgVis <= 1e-3) continue;

        const dx = (px + 0.5 - cx) * invR;
        const d = sqrt(dx * dx + dy2);
        if (d >= 1.22) continue;

        // Dreamy fast-prime creamy bokeh disc with gentle spherical-aberration edge warmth (never hard hoops)
        const softDisc = 1.0 - sstep(0.56, 1.16, d);
        const rimRing = exp(-((d - 0.82) * (d - 0.82)) / (0.20 * 0.20)) * orb.rimBias;
        const outerVeil = exp(-d * d * 2.4) * 0.36;
        const gVal = (softDisc * 0.58 + rimRing + outerVeil) * intens * bgVis;

        // Subtle optical longitudinal chromatic rim (slightly warmer outer edge, cooler center)
        const rimShift = sstep(0.65, 1.02, d);
        rBuf[k] += orb.col[0] * gVal * (1.0 + 0.12 * rimShift);
        gBuf[k] += orb.col[1] * gVal;
        bBuf[k] += orb.col[2] * gVal * (1.0 - 0.08 * rimShift);
      }
    }
  }
}

// ============================================================================
// 6. HIGH-PRECISION 3D TRIANGLE RASTERIZER (WITH 2x2 SSAA & 4-PASS PEEL SUPPORT)
// ============================================================================
interface ProjectedMesh {
  readonly sx: Float32Array;
  readonly sy: Float32Array;
  readonly sz: Float32Array;   // view-space depth (positive ahead of camera)
  readonly invZ: Float32Array;
}

function projectMesh(
  mesh: BouquetMesh,
  W: number,
  H: number,
  view: { readonly s: number; readonly ox: number; readonly oy: number },
  swayX = 0,
): ProjectedMesh {
  const n = mesh.vertCount;
  const sx = new Float32Array(n);
  const sy = new Float32Array(n);
  const sz = new Float32Array(n);
  const invZ = new Float32Array(n);

  const pos = mesh.pos;
  const invS = 1.0 / view.s;

  for (let i = 0; i < n; i++) {
    const i3 = i * 3;
    const wy = pos[i3 + 1];
    // Subtle audio-reactive botanical breeze sway on upper stems & blooms
    const sway = swayX * sstep(-3.0, 2.5, wy);
    const wx = pos[i3] + sway;
    const wz = pos[i3 + 2];

    const dx = wx - EYE[0];
    const dy = wy - EYE[1];
    const dz = wz - EYE[2];

    const vx = dot3(dx, dy, dz, CAM_RIGHT[0], CAM_RIGHT[1], CAM_RIGHT[2]);
    const vy = dot3(dx, dy, dz, CAM_UP[0], CAM_UP[1], CAM_UP[2]);
    const vz = dot3(dx, dy, dz, CAM_FWD[0], CAM_FWD[1], CAM_FWD[2]);

    const iz = vz > 0.1 ? 1.0 / vz : 0.0;
    const rx = CX_REF + vx * FOCAL_REF * iz;
    const ry = CY_REF - vy * FOCAL_REF * iz;

    sx[i] = (rx - view.ox) * invS;
    sy[i] = (ry - view.oy) * invS;
    sz[i] = vz;
    invZ[i] = iz;
  }
  return { sx, sy, sz, invZ };
}

interface RasterTarget {
  readonly W: number;
  readonly H: number;
  readonly zBuf: Float32Array;
  readonly rBuf: Float32Array;
  readonly gBuf: Float32Array;
  readonly bBuf: Float32Array;
  readonly matBuf: Uint8Array;
  readonly nxBuf?: Float32Array;
  readonly nyBuf?: Float32Array;
  readonly nzBuf?: Float32Array;
  readonly aoBuf?: Float32Array;
}

function rasterizeBouquet(
  mesh: BouquetMesh,
  proj: ProjectedMesh,
  tgt: RasterTarget,
  mode: 'print' | 'base_tone' | 'normals_shadow' | 'geometry',
  stamenPulse: number,
): void {
  const W = tgt.W;
  const H = tgt.H;
  const zBuf = tgt.zBuf;
  const rBuf = tgt.rBuf;
  const gBuf = tgt.gBuf;
  const bBuf = tgt.bBuf;
  const matBuf = tgt.matBuf;
  const nxBuf = tgt.nxBuf;
  const nyBuf = tgt.nyBuf;
  const nzBuf = tgt.nzBuf;
  const aoBuf = tgt.aoBuf;

  const sx = proj.sx;
  const sy = proj.sy;
  const sz = proj.sz;
  const pos = mesh.pos;
  const norm = mesh.norm;
  const uv = mesh.uv;
  const aoArr = mesh.ao;
  const seedArr = mesh.varSeed;
  const matArr = mesh.mat;
  const idx = mesh.idx;

  const shadeOut: BotanicalShade = { r: 0, g: 0, b: 0, emit: 0 };
  const baseRgb: [number, number, number] = [0, 0, 0];

  for (let t = 0; t < mesh.triCount; t++) {
    const t3 = t * 3;
    const i0 = idx[t3];
    const i1 = idx[t3 + 1];
    const i2 = idx[t3 + 2];

    const z0 = sz[i0];
    const z1 = sz[i1];
    const z2 = sz[i2];
    if (z0 <= 0.2 || z1 <= 0.2 || z2 <= 0.2) continue;

    const x0 = sx[i0];
    const y0 = sy[i0];
    const x1 = sx[i1];
    const y1 = sy[i1];
    const x2 = sx[i2];
    const y2 = sy[i2];

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (abs(area) < 1e-6) continue;

    const minX = max(0, floor(min(x0, min(x1, x2))));
    const maxX = min(W - 1, ceil(max(x0, max(x1, x2))));
    const minY = max(0, floor(min(y0, min(y1, y2))));
    const maxY = min(H - 1, ceil(max(y0, max(y1, y2))));
    if (minX > maxX || minY > maxY) continue;

    const invArea = 1.0 / area;
    const sign = area > 0 ? 1 : -1;

    const mat = matArr[i0];
    const seed = seedArr[i0];

    const n0x = norm[i0 * 3];
    const n0y = norm[i0 * 3 + 1];
    const n0z = norm[i0 * 3 + 2];
    const n1x = norm[i1 * 3];
    const n1y = norm[i1 * 3 + 1];
    const n1z = norm[i1 * 3 + 2];
    const n2x = norm[i2 * 3];
    const n2y = norm[i2 * 3 + 1];
    const n2z = norm[i2 * 3 + 2];

    const p0x = pos[i0 * 3];
    const p0y = pos[i0 * 3 + 1];
    const p0z = pos[i0 * 3 + 2];
    const p1x = pos[i1 * 3];
    const p1y = pos[i1 * 3 + 1];
    const p1z = pos[i1 * 3 + 2];
    const p2x = pos[i2 * 3];
    const p2y = pos[i2 * 3 + 1];
    const p2z = pos[i2 * 3 + 2];

    const u0 = uv[i0 * 2];
    const v0 = uv[i0 * 2 + 1];
    const u1 = uv[i1 * 2];
    const v1 = uv[i1 * 2 + 1];
    const u2 = uv[i2 * 2];
    const v2 = uv[i2 * 2 + 1];

    const ao0 = aoArr[i0];
    const ao1 = aoArr[i1];
    const ao2 = aoArr[i2];

    for (let py = minY; py <= maxY; py++) {
      const cy = py + 0.5;
      const row = py * W;
      for (let px = minX; px <= maxX; px++) {
        const cx = px + 0.5;
        const e0 = ((x2 - x1) * (cy - y1) - (y2 - y1) * (cx - x1)) * sign;
        if (e0 < -1e-5) continue;
        const e1 = ((x0 - x2) * (cy - y2) - (y0 - y2) * (cx - x2)) * sign;
        if (e1 < -1e-5) continue;
        const e2 = ((x1 - x0) * (cy - y0) - (y1 - y0) * (cx - x0)) * sign;
        if (e2 < -1e-5) continue;

        const w0 = (e0 * sign) * invArea;
        const w1 = (e1 * sign) * invArea;
        const w2 = 1.0 - w0 - w1;

        const z = w0 * z0 + w1 * z1 + w2 * z2;
        const k = row + px;
        if (z >= zBuf[k]) continue;

        zBuf[k] = z;
        matBuf[k] = mat;

        let nx = w0 * n0x + w1 * n1x + w2 * n2x;
        let ny = w0 * n0y + w1 * n1y + w2 * n2y;
        let nz = w0 * n0z + w1 * n1z + w2 * n2z;
        const nl = 1.0 / (len3(nx, ny, nz) || 1);
        nx *= nl;
        ny *= nl;
        nz *= nl;

        const u = w0 * u0 + w1 * u1 + w2 * u2;
        const v = w0 * v0 + w1 * v1 + w2 * v2;
        const ao = w0 * ao0 + w1 * ao1 + w2 * ao2;

        if (mode === 'print') {
          const wx = w0 * p0x + w1 * p1x + w2 * p2x;
          const wy = w0 * p0y + w1 * p1y + w2 * p2y;
          const wz = w0 * p0z + w1 * p1z + w2 * p2z;
          const vx0 = EYE[0] - wx;
          const vy0 = EYE[1] - wy;
          const vz0 = EYE[2] - wz;
          const vl = 1.0 / (len3(vx0, vy0, vz0) || 1);
          shadeBotanicalPixel(
            mat,
            nx,
            ny,
            nz,
            vx0 * vl,
            vy0 * vl,
            vz0 * vl,
            u,
            v,
            ao,
            seed,
            stamenPulse,
            shadeOut,
          );
          // Smooth nocturnal shadow falloff on lower stem bases (keeps 9:16 vertical fade natural!)
          const stemFade = mat === M_STEM ? sstep(-6.0, -3.1, wy) : 1.0;
          rBuf[k] = shadeOut.r * stemFade;
          gBuf[k] = shadeOut.g * stemFade;
          bBuf[k] = shadeOut.b * stemFade;
        } else if (mode === 'base_tone') {
          evalBotanicalBaseTone(mat, u, v, seed, baseRgb);
          rBuf[k] = baseRgb[0];
          gBuf[k] = baseRgb[1];
          bBuf[k] = baseRgb[2];
        } else {
          // normals_shadow or geometry
          const wx = w0 * p0x + w1 * p1x + w2 * p2x;
          const wy = w0 * p0y + w1 * p1y + w2 * p2y;
          const wz = w0 * p0z + w1 * p1z + w2 * p2z;
          const vx0 = EYE[0] - wx;
          const vy0 = EYE[1] - wy;
          const vz0 = EYE[2] - wz;
          if (dot3(nx, ny, nz, vx0, vy0, vz0) < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
          if (nxBuf && nyBuf && nzBuf && aoBuf) {
            nxBuf[k] = nx;
            nyBuf[k] = ny;
            nzBuf[k] = nz;
            aoBuf[k] = ao;
          }
        }
      }
    }
  }
}

// ============================================================================
// 7. OPTICAL PASSES: LINEAR HDR DIRECTIONAL SMEAR, CAUCHY FLUTED GLASS & HALATION
// ============================================================================
/** Smooth linear-HDR long-exposure directional smear (ICM shutter drag). */
function applyDirectionalSmearLinear(
  rBuf: Float32Array,
  gBuf: Float32Array,
  bBuf: Float32Array,
  W: number,
  H: number,
  lengthPx: number,
  angleRad: number,
  threshold: number,
  mixAmt: number,
): void {
  const N = W * H;
  const srcR = rBuf.slice();
  const srcG = gBuf.slice();
  const srcB = bBuf.slice();

  // Trail flows along `(cos(angle), sin(angle))`, so each pixel gathers light from `-dir`!
  const dx = -cos(angleRad);
  const dy = -sin(angleRad);
  // Tiny perpendicular vector for silky soft optical trail feathering
  const pxDir = -dy;
  const pyDir = dx;

  const steps = max(14, min(48, Math.round(lengthPx * 0.72)));
  const stepLen = lengthPx / steps;

  // Precompute normalized shutter decay weights
  const weights = new Float32Array(steps);
  let wSum = 0;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const w = exp(-t * 2.45) * (1.0 - t * 0.42);
    weights[s - 1] = w;
    wSum += w;
  }
  const normW = mixAmt / max(1e-5, wSum);

  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;

      for (let s = 1; s <= steps; s++) {
        const dist = s * stepLen;
        // Slight organic micro-drift along the shutter drag
        const drift = 0.65 * sin((s / steps) * PI) * (dist * 0.015);
        const sx = x + dx * dist + pxDir * drift;
        const sy = y + dy * dist + pyDir * drift;
        const ix = floor(sx);
        const iy = floor(sy);
        if (ix < 0 || iy < 0 || ix >= W - 1 || iy >= H - 1) continue;

        const fx = sx - ix;
        const fy = sy - iy;
        const k00 = iy * W + ix;
        const k10 = k00 + 1;
        const k01 = k00 + W;
        const k11 = k01 + 1;
        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const sr = srcR[k00] * w00 + srcR[k10] * w10 + srcR[k01] * w01 + srcR[k11] * w11;
        const sg = srcG[k00] * w00 + srcG[k10] * w10 + srcG[k01] * w01 + srcG[k11] * w11;
        const sb = srcB[k00] * w00 + srcB[k10] * w10 + srcB[k01] * w01 + srcB[k11] * w11;

        const luma = sr * 0.2126 + sg * 0.7152 + sb * 0.0722;
        const excess = max(0, luma - threshold);
        if (excess <= 1e-4) continue;

        // Smooth soft-knee luminance gate so dark emerald ground stays clean & bright blooms trail lushly
        const gate = excess / (luma + 0.08);
        const wt = weights[s - 1] * gate;
        accR += sr * wt;
        accG += sg * wt;
        accB += sb * wt;
      }

      const k = row + x;
      // Warm long-exposure additive light integration (real photons accumulate on film!)
      rBuf[k] += accR * normW * 1.12;
      gBuf[k] += accG * normW * 1.00;
      bBuf[k] += accB * normW * 0.90;
    }
  }
  void N;
}

/** Bilinear sample from a linear RGB plane with edge clamping. */
function sampleBilinear(
  buf: Float32Array,
  W: number,
  H: number,
  x: number,
  y: number,
): number {
  const cx = cl(x, 0, W - 1.001);
  const cy = cl(y, 0, H - 1.001);
  const ix = floor(cx);
  const iy = floor(cy);
  const fx = cx - ix;
  const fy = cy - iy;
  const k00 = iy * W + ix;
  const k10 = k00 + 1;
  const k01 = k00 + W;
  const k11 = k01 + 1;
  return (
    buf[k00] * (1 - fx) * (1 - fy) +
    buf[k10] * fx * (1 - fy) +
    buf[k01] * (1 - fx) * fy +
    buf[k11] * fx * fy
  );
}

// 5-band Cauchy spectral dispersion weights (normalized so white stays neutral white!)
const CAUCHY_OFFSETS: readonly number[] = [-1.08, -0.52, 0.0, 0.56, 1.18];
const CAUCHY_WR: readonly number[] = [0.52, 0.34, 0.08, 0.02, 0.04]; // sum = 1.00
const CAUCHY_WG: readonly number[] = [0.02, 0.28, 0.44, 0.24, 0.02]; // sum = 1.00
const CAUCHY_WB: readonly number[] = [0.00, 0.02, 0.14, 0.36, 0.48]; // sum = 1.00

/**
 * Physical full-bleed architectural fluted-glass veil bleeding cleanly off the top, bottom, and right
 * edges of the frame (zero floating rectangular box, zero harsh jail-bar grid lines).
 * Combines satin-etched optical depth diffusion, wide liquid cylindrical Snell refraction, 5-band
 * Cauchy prismatic dispersion, velvety convex glass sheen, and one softly polished emerald-glass
 * cut edge bisecting the hero peony.
 */
function applyFlutedGlassPaneLinear(
  rBuf: Float32Array,
  gBuf: Float32Array,
  bBuf: Float32Array,
  W: number,
  H: number,
  view: { readonly s: number; readonly ox: number; readonly oy: number },
  audioSub: number,
): void {
  const invS = 1.0 / view.s;
  const xEdge = (GLASS_EDGE_REF_X - view.ox) * invS;
  if (xEdge >= W) return;

  const ribW = max(8.0, GLASS_RIB_WIDTH_REF * invS);
  const ampPx = ribW * 0.46;
  const dispPx = max(1.6, ribW * (0.16 + 0.05 * audioSub));
  const edgeThickPx = max(2.2, 4.4 * invS);
  const shadowPx = max(6.0, 16.0 * invS);

  // Satin-etched architectural glass softly diffuses the botanicals & bokeh behind the glass
  // before cylindrical refraction, turning petals & light trails into liquid luminous ribbons!
  const blurSigma = max(1.3, 2.8 * invS);
  const diffR = gaussianBlur(rBuf, W, H, blurSigma);
  const diffG = gaussianBlur(gBuf, W, H, blurSigma);
  const diffB = gaussianBlur(bBuf, W, H, blurSigma);

  // Blend 74% diffused + 26% crisp source so glowing cores & silhouettes stay sensually readable
  const srcR = new Float32Array(W * H);
  const srcG = new Float32Array(W * H);
  const srcB = new Float32Array(W * H);
  for (let k = 0; k < W * H; k++) {
    srcR[k] = diffR[k] * 0.72 + rBuf[k] * 0.28;
    srcG[k] = diffG[k] * 0.72 + gBuf[k] * 0.28;
    srcB[k] = diffB[k] * 0.72 + bBuf[k] * 0.28;
  }

  // 1. Soft feather-light ambient shadow cast just to the left of the architectural glass edge
  const shX0 = max(0, floor(xEdge - shadowPx));
  const shX1 = min(W - 1, floor(xEdge));
  for (let py = 0; py < H; py++) {
    const row = py * W;
    for (let px = shX0; px <= shX1; px++) {
      const cx = px + 0.5;
      if (cx >= xEdge) continue;
      const dist = xEdge - cx;
      if (dist >= shadowPx) continue;
      const t = 1.0 - dist / shadowPx;
      const darken = 1.0 - 0.24 * t * t;
      const k = row + px;
      rBuf[k] *= darken;
      gBuf[k] *= darken;
      bBuf[k] *= darken;
    }
  }

  // 2. Full-bleed vertical cylindrical glass reeds from xEdge to right frame edge (top to bottom)
  const pX0 = max(0, floor(xEdge));
  const astBlurY = max(1.0, 2.2 * invS);

  for (let py = 0; py < H; py++) {
    const cy = py + 0.5;
    const row = py * W;
    const yFrac = py / max(1, H - 1);
    // Subtle top-to-bottom studio falloff for natural architectural lighting sheen
    const vertSheen = 0.50 + 0.50 * exp(-((yFrac - 0.28) * (yFrac - 0.28)) / (0.42 * 0.42));

    for (let px = pX0; px < W; px++) {
      const cx = px + 0.5;
      if (cx < xEdge) continue;

      const dLeft = cx - xEdge;

      // Local wide cylindrical reed coordinate u in [-1, 1]
      const f = dLeft / ribW;
      const u = (f - floor(f)) * 2.0 - 1.0;

      // Smooth convex architectural cylinder normal
      const phi = u * PI * 0.45;
      const nx = sin(phi);
      const nz = cos(phi);

      // Gentle optical bevel bend right inside the polished vertical cut edge
      const edgeBend = dLeft < edgeThickPx ? -(1.0 - dLeft / edgeThickPx) * 4.2 * invS : 0.0;
      const baseDx = -nx * ampPx + edgeBend;

      // 5-band Cauchy spectral refraction with liquid vertical cylindrical softness
      let rr = 0;
      let gg = 0;
      let bb = 0;
      const dispScale = dispPx * (0.55 + 0.75 * abs(nx)) + (dLeft < edgeThickPx * 1.4 ? 1.8 * invS : 0.0);

      for (let bIdx = 0; bIdx < 5; bIdx++) {
        const sx = cx + baseDx + CAUCHY_OFFSETS[bIdx] * dispScale;

        const sR =
          sampleBilinear(srcR, W, H, sx, cy) * 0.50 +
          sampleBilinear(srcR, W, H, sx, cy - astBlurY) * 0.25 +
          sampleBilinear(srcR, W, H, sx, cy + astBlurY) * 0.25;
        const sG =
          sampleBilinear(srcG, W, H, sx, cy) * 0.50 +
          sampleBilinear(srcG, W, H, sx, cy - astBlurY) * 0.25 +
          sampleBilinear(srcG, W, H, sx, cy + astBlurY) * 0.25;
        const sB =
          sampleBilinear(srcB, W, H, sx, cy) * 0.50 +
          sampleBilinear(srcB, W, H, sx, cy - astBlurY) * 0.25 +
          sampleBilinear(srcB, W, H, sx, cy + astBlurY) * 0.25;

        rr += sR * CAUCHY_WR[bIdx];
        gg += sG * CAUCHY_WG[bIdx];
        bb += sB * CAUCHY_WB[bIdx];
      }

      // Soft liquid volumetric flute modulation (smooth transitions, ZERO harsh black jail bars!)
      const groove = 0.78 + 0.24 * powPos(nz, 0.75);
      const causticFocus = 1.0 + 0.14 * nz * nz;
      const trans = groove * causticFocus;

      // Delicate sea-emerald borosilicate optical glass transmission matching the F29 nocturnal palette
      rr = rr * trans * 0.94;
      gg = gg * trans * 1.005;
      bb = bb * trans * 1.02;

      // Broad, velvety satin-glass studio light kiss across each wide flute shoulder (no thin sharp wires!)
      const softSheen = exp(-((u + 0.34) * (u + 0.34)) / (0.34 * 0.34)) * 0.026 * vertSheen;
      const whisperRim = exp(-((u - 0.82) * (u - 0.82)) / (0.14 * 0.14)) * 0.011 * vertSheen;
      const sheen = softSheen + whisperRim;
      rr += sheen * mix(L_CREAM[0], L_JADE[0], 0.28);
      gg += sheen * mix(L_CREAM[1], L_JADE[1], 0.32);
      bb += sheen * mix(L_CREAM[2], L_JADE[2], 0.28);

      // Gentle optical valley dip right where two wide glass cylinders meet (soft, never harsh black)
      const valley = powPos(abs(u), 6.0);
      if (valley > 1e-3) {
        const vDark = 1.0 - 0.18 * valley;
        rr *= vDark;
        gg *= vDark;
        bb *= vDark;
      }

      // Single sculptural thick polished architectural glass edge along xEdge (sea-emerald glass thickness
      // catching warm ivory specular light — zero hard wireframe border!)
      if (dLeft < edgeThickPx * 1.6) {
        const et = cl01(dLeft / edgeThickPx);
        // Subtle green-jade internal glass thickness tint inside the cut face
        const thickTint = (1.0 - sstep(0.0, 1.0, et)) * 0.16;
        rr = mix(rr, L_EMERALD[0] * 0.9, thickTint * 0.55);
        gg = mix(gg, L_JADE[1] * 0.95, thickTint * 0.75);
        bb = mix(bb, L_JADE[2] * 0.95, thickTint * 0.65);

        // Soft luminous highlight along the front polished chamfer + faint inner thickness reflection
        const frontCatch = exp(-(et * et) / (0.24 * 0.24)) * (0.18 + 0.14 * vertSheen);
        const backCatch = exp(-((et - 0.92) * (et - 0.92)) / (0.20 * 0.20)) * 0.075;
        rr += L_CREAM[0] * (frontCatch * 0.96 + backCatch * 0.80);
        gg += L_CREAM[1] * (frontCatch * 1.00 + backCatch * 0.92);
        bb += L_CREAM[2] * (frontCatch * 0.98 + backCatch * 0.95);
      }

      const k = row + px;
      rBuf[k] = rr;
      gBuf[k] = gg;
      bBuf[k] = bb;
    }
  }
}

/** Fast separable Gaussian blur for multi-scale warm film halation bloom. */
function gaussianBlur(src: Float32Array, W: number, H: number, sigma: number): Float32Array {
  const rad = max(1, min(42, ceil(sigma * 2.5)));
  const kSize = rad * 2 + 1;
  const kern = new Float32Array(kSize);
  const inv2s2 = 1.0 / (2.0 * sigma * sigma);
  let sum = 0;
  for (let i = -rad; i <= rad; i++) {
    const w = exp(-i * i * inv2s2);
    kern[i + rad] = w;
    sum += w;
  }
  for (let i = 0; i < kSize; i++) kern[i] /= sum;

  const tmp = new Float32Array(W * H);
  const dst = new Float32Array(W * H);

  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let j = -rad; j <= rad; j++) {
        const sx = cl(x + j, 0, W - 1);
        acc += src[row + sx] * kern[j + rad];
      }
      tmp[row + x] = acc;
    }
  }
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      let acc = 0;
      for (let j = -rad; j <= rad; j++) {
        const sy = cl(y + j, 0, H - 1);
        acc += tmp[sy * W + x] * kern[j + rad];
      }
      dst[row + x] = acc;
    }
  }
  return dst;
}

/** Smooth ACES-inspired filmic curve preserving saturated crimson, gold, and emerald darks. */
function filmicChannel(x: number): number {
  const v = max(0, x);
  return (v * (2.38 * v + 0.04)) / (v * (2.28 * v + 0.56) + 0.14);
}

/** Linear-to-sRGB encoding with gentle shadow toe. */
const linToSrgb = (v: number): number => (v <= 0 ? 0 : pow(cl01(v), 1.0 / 2.2));

// ============================================================================
// 8. 4-STAGE GLASS-BOX PASS PEEL (`base_tone`, `normals_shadow`, `geometry`)
// ============================================================================
function renderNonPrintPeel(
  W: number,
  H: number,
  passPeel: 'base_tone' | 'normals_shadow' | 'geometry',
  opts: ShowcaseRenderOptions,
): Uint8Array {
  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const mesh = getBouquetMesh();
  const swayX = 0.08 * cl01(opts.audioEnergy?.body ?? 0);
  const proj = projectMesh(mesh, W, H, view, swayX);

  const N = W * H;
  const zBuf = new Float32Array(N).fill(1e9);
  const rBuf = new Float32Array(N);
  const gBuf = new Float32Array(N);
  const bBuf = new Float32Array(N);
  const matBuf = new Uint8Array(N);
  const nxBuf = passPeel !== 'base_tone' ? new Float32Array(N) : undefined;
  const nyBuf = passPeel !== 'base_tone' ? new Float32Array(N) : undefined;
  const nzBuf = passPeel !== 'base_tone' ? new Float32Array(N) : undefined;
  const aoBuf = passPeel !== 'base_tone' ? new Float32Array(N) : undefined;

  rasterizeBouquet(
    mesh,
    proj,
    { W, H, zBuf, rBuf, gBuf, bBuf, matBuf, nxBuf, nyBuf, nzBuf, aoBuf },
    passPeel,
    0,
  );

  const out = new Uint8Array(N * 4);
  const invS = 1.0 / view.s;
  const xEdge = (GLASS_EDGE_REF_X - view.ox) * invS;
  const ribW = max(8.0, GLASS_RIB_WIDTH_REF * invS);

  for (let py = 0; py < H; py++) {
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const cx = px + 0.5;
      const k = row + px;
      const o4 = k * 4;
      const m = matBuf[k];
      const inGlass = cx >= xEdge;
      const dEdge = inGlass ? cx - xEdge : 999;

      if (passPeel === 'base_tone') {
        if (m === M_BG) {
          out[o4] = C_BG_PINE[0];
          out[o4 + 1] = C_BG_PINE[1];
          out[o4 + 2] = C_BG_PINE[2];
        } else {
          out[o4] = cl(Math.round(linToSrgb(rBuf[k]) * 255), 0, 255);
          out[o4 + 1] = cl(Math.round(linToSrgb(gBuf[k]) * 255), 0, 255);
          out[o4 + 2] = cl(Math.round(linToSrgb(bBuf[k]) * 255), 0, 255);
        }
        // Subtle vertical glass edge indicator in Base Tone pass (full-bleed top-to-bottom)
        if (inGlass && dEdge < max(1.0, 1.4 * invS)) {
          out[o4] = cl(Math.round(mix(out[o4], C_JADE[0], 0.55)), 0, 255);
          out[o4 + 1] = cl(Math.round(mix(out[o4 + 1], C_JADE[1], 0.55)), 0, 255);
          out[o4 + 2] = cl(Math.round(mix(out[o4 + 2], C_JADE[2], 0.55)), 0, 255);
        }
      } else if (passPeel === 'normals_shadow') {
        if (m === M_BG) {
          if (inGlass) {
            // Wide smooth architectural cylindrical reed normals running seamlessly top-to-bottom
            const f = (cx - xEdge) / ribW;
            const u = (f - floor(f)) * 2.0 - 1.0;
            const fnx = sin(u * PI * 0.44);
            const fnz = cos(u * PI * 0.44);
            out[o4] = cl(Math.round((fnx * 0.5 + 0.5) * 86 + 24), 0, 255);
            out[o4 + 1] = cl(Math.round(0.5 * 86 + 24), 0, 255);
            out[o4 + 2] = cl(Math.round((fnz * 0.5 + 0.5) * 105 + 32), 0, 255);
          } else {
            out[o4] = 20;
            out[o4 + 1] = 24;
            out[o4 + 2] = 34;
          }
        } else {
          const nx = nxBuf![k];
          const ny = nyBuf![k];
          const nz = nzBuf![k];
          const ao = aoBuf![k];
          const key = cl01(dot3(nx, ny, nz, KEY_DIR[0], KEY_DIR[1], KEY_DIR[2]) * 0.5 + 0.5);
          const sh = 0.52 + 0.48 * ao * (0.45 + 0.55 * key);
          out[o4] = cl(Math.round((nx * 0.5 + 0.5) * 255 * sh), 0, 255);
          out[o4 + 1] = cl(Math.round((ny * 0.5 + 0.5) * 255 * sh), 0, 255);
          out[o4 + 2] = cl(Math.round((nz * 0.5 + 0.5) * 255 * sh), 0, 255);
        }
      } else {
        // geometry: warm studio clay sculpt + wide seamless architectural glass reed relief
        if (m === M_BG) {
          if (inGlass) {
            const f = (cx - xEdge) / ribW;
            const u = (f - floor(f)) * 2.0 - 1.0;
            const nz = cos(u * PI * 0.44);
            const ribLum = 0.14 + 0.12 * nz + (dEdge < 1.8 * invS ? 0.16 : 0);
            out[o4] = cl(Math.round(ribLum * 238), 0, 255);
            out[o4 + 1] = cl(Math.round(ribLum * 232), 0, 255);
            out[o4 + 2] = cl(Math.round(ribLum * 226), 0, 255);
          } else {
            out[o4] = 22;
            out[o4 + 1] = 26;
            out[o4 + 2] = 25;
          }
        } else {
          const nx = nxBuf![k];
          const ny = nyBuf![k];
          const nz = nzBuf![k];
          const ao = aoBuf![k];
          const key = cl01(dot3(nx, ny, nz, KEY_DIR[0], KEY_DIR[1], KEY_DIR[2]));
          const fill = cl01(dot3(nx, ny, nz, FILL_DIR[0], FILL_DIR[1], FILL_DIR[2]) * 0.5 + 0.5);
          const rim = powPos(1.0 - cl01(nz), 2.2) * 0.18;
          const clayAlb = m === M_STAMEN ? 0.96 : m === M_PETAL_INNER ? 0.90 : m === M_LEAF ? 0.72 : 0.84;
          const lum = clayAlb * (0.18 + 0.68 * key * (0.4 + 0.6 * ao) + 0.18 * fill * ao) + rim;
          out[o4] = cl(Math.round(lum * 252), 0, 255);
          out[o4 + 1] = cl(Math.round(lum * 244), 0, 255);
          out[o4 + 2] = cl(Math.round(lum * 230), 0, 255);
        }
      }
      out[o4 + 3] = 255;
    }
  }

  return out;
}

// ============================================================================
// 9. FULL V14 MASTER RENDER PIPELINE (HYPERBLOOM + ICM SMEAR + FLUTED GLASS)
// ============================================================================
function render(width = REF_W, height = REF_H, opts: ShowcaseRenderOptions = {}): Uint8Array {
  const W = max(16, Math.round(width));
  const H = max(16, Math.round(height));
  const passPeel = opts.passPeel ?? 'print';
  const showHud = opts.hud !== false;

  if (passPeel !== 'print') {
    return renderNonPrintPeel(W, H, passPeel, opts);
  }

  const audioSub = cl01(opts.audioEnergy?.subBass ?? 0);
  const audioBody = cl01(opts.audioEnergy?.body ?? 0);
  const audioTrans = cl01(opts.audioEnergy?.transient ?? 0);

  const view = showcaseView(W, H, opts, REF_W, REF_H);
  const invS = 1.0 / view.s;
  const N = W * H;

  // ---- PASS 1: 2x2 SUPERSAMPLED 3D BOTANICAL PEONY BOUQUET RASTERIZATION ----
  const ss = W <= 1024 && H <= 1024 ? 2 : 1;
  const sw = W * ss;
  const sh = H * ss;
  const sN = sw * sh;
  const sView = { s: view.s / ss, ox: view.ox, oy: view.oy };

  const mesh = getBouquetMesh();
  const swayX = 0.09 * audioBody;
  const proj = projectMesh(mesh, sw, sh, sView, swayX);

  const zBuf = new Float32Array(sN).fill(1e9);
  const sR = new Float32Array(sN);
  const sG = new Float32Array(sN);
  const sB = new Float32Array(sN);
  const sMat = new Uint8Array(sN);

  rasterizeBouquet(mesh, proj, { W: sw, H: sh, zBuf, rBuf: sR, gBuf: sG, bBuf: sB, matBuf: sMat }, 'print', audioSub);

  // ---- PASS 2: COMPOSITE 3D BOTANICALS OVER NOCTURNAL CONSERVATORY GROUND + BOKEH ----
  const rBuf = new Float32Array(N);
  const gBuf = new Float32Array(N);
  const bBuf = new Float32Array(N);
  const occBuf = new Float32Array(N);
  const bgTmp: [number, number, number] = [0, 0, 0];

  for (let py = 0; py < H; py++) {
    const ry = view.oy + (py + 0.5) * view.s;
    const row = py * W;
    for (let px = 0; px < W; px++) {
      const rx = view.ox + (px + 0.5) * view.s;
      evalBackgroundLinear(rx, ry, bgTmp);

      let fr = 0;
      let fg = 0;
      let fb = 0;
      let cov = 0;

      if (ss === 2) {
        const sy0 = py * 2;
        const sx0 = px * 2;
        const k00 = sy0 * sw + sx0;
        const k10 = k00 + 1;
        const k01 = k00 + sw;
        const k11 = k01 + 1;

        if (sMat[k00] !== M_BG) { fr += sR[k00]; fg += sG[k00]; fb += sB[k00]; cov += 0.25; }
        if (sMat[k10] !== M_BG) { fr += sR[k10]; fg += sG[k10]; fb += sB[k10]; cov += 0.25; }
        if (sMat[k01] !== M_BG) { fr += sR[k01]; fg += sG[k01]; fb += sB[k01]; cov += 0.25; }
        if (sMat[k11] !== M_BG) { fr += sR[k11]; fg += sG[k11]; fb += sB[k11]; cov += 0.25; }
      } else {
        const k0 = py * sw + px;
        if (sMat[k0] !== M_BG) { fr = sR[k0]; fg = sG[k0]; fb = sB[k0]; cov = 1.0; }
      }

      const k = row + px;
      occBuf[k] = cov;
      if (cov > 0) {
        const fgScale = ss === 2 ? 0.25 : 1.0;
        rBuf[k] = bgTmp[0] * (1.0 - cov) + fr * fgScale;
        gBuf[k] = bgTmp[1] * (1.0 - cov) + fg * fgScale;
        bBuf[k] = bgTmp[2] * (1.0 - cov) + fb * fgScale;
      } else {
        rBuf[k] = bgTmp[0];
        gBuf[k] = bgTmp[1];
        bBuf[k] = bgTmp[2];
      }
    }
  }

  // Vintage aperture bokeh orbs sitting softly in the nocturnal botanical background
  addBokehOrbsLinear(rBuf, gBuf, bBuf, occBuf, W, H, view, audioSub);

  // ---- PASS 3: PRE-EXPOSURE ROSE `MELT` UNDER-PRINT (MELTS WITH THE LONG EXPOSURE) ----
  let meltX = 0;
  let meltY = 0;
  let meltCap = 0;
  const meltStyleBase = { capHeightPx: 1, weight: 0.29, trackingFrac: 0.085 };
  if (showHud) {
    const perCap = drawGroteskTextRgba(new Uint8Array(0), 0, 0, 0, 0, 'MELT', [0, 0, 0], meltStyleBase).advancePx;
    meltCap = min((W * 0.72) / perCap, H * 0.142);
    meltX = (W - perCap * meltCap) * 0.5;
    meltY = H * 0.785;

    // Render rose-crimson under-print into a temporary mask so we add it cleanly in linear HDR!
    const maskRgba = new Uint8Array(N * 4);
    drawGroteskTextRgba(maskRgba, W, H, meltX, meltY, 'MELT', [255, 255, 255], {
      ...meltStyleBase,
      capHeightPx: meltCap,
    });
    for (let k = 0; k < N; k++) {
      const a = maskRgba[k * 4] / 255;
      if (a <= 0.005) continue;
      // Luminous rose-crimson pre-exposure ink that catches the directional smear cleanly
      rBuf[k] = mix(rBuf[k], L_ROSE[0] * 1.48, a);
      gBuf[k] = mix(gBuf[k], L_ROSE[1] * 1.25, a);
      bBuf[k] = mix(bBuf[k], L_ROSE[2] * 1.35, a);
    }
  }

  // ---- PASS 4: LINEAR-HDR LONG-EXPOSURE DIRECTIONAL MOTION SMEAR (ICM SHUTTER DRAG) ----
  const smearLenPx = (66.0 + 18.0 * audioTrans) * invS;
  applyDirectionalSmearLinear(rBuf, gBuf, bBuf, W, H, smearLenPx, SMEAR_ANGLE, 0.24, 0.84);

  // ---- PASS 5: PHYSICAL CAUCHY-DISPERSED VERTICAL FLUTED-GLASS PANE & BEVELED EDGE ----
  applyFlutedGlassPaneLinear(rBuf, gBuf, bBuf, W, H, view, audioSub);

  // ---- PASS 6: MULTI-SCALE WARM ANALOG FILM HALATION BLOOM ----
  const brightR = new Float32Array(N);
  const brightG = new Float32Array(N);
  const brightB = new Float32Array(N);

  for (let k = 0; k < N; k++) {
    const r = rBuf[k];
    const g = gBuf[k];
    const b = bBuf[k];
    const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
    const excess = max(0, luma - 0.34);
    if (excess <= 1e-4) continue;
    // Soft-knee highlight extraction for organic analog emulsion scatter
    const gain = (excess * excess) / (excess + 0.36) / max(1e-4, luma);
    brightR[k] = r * gain;
    brightG[k] = g * gain;
    brightB[k] = b * gain;
  }

  const sigTight = max(1.2, 3.6 * invS);
  const sigWide = max(2.4, 10.5 * invS);
  const tightR = gaussianBlur(brightR, W, H, sigTight);
  const tightG = gaussianBlur(brightG, W, H, sigTight);
  const tightB = gaussianBlur(brightB, W, H, sigTight);

  // Wide halation uses warm amber-peach (#FFB070) red-emulsion film bounce
  const halSrc = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    halSrc[k] = brightR[k] * 0.62 + brightG[k] * 0.32 + brightB[k] * 0.06;
  }
  const wideHal = gaussianBlur(halSrc, W, H, sigWide);
  const halBoost = 1.0 + 0.24 * audioSub;

  // ---- PASS 7: FILMIC TONE MAPPING, DARKROOM COLOR GRADE & RESTRAINED ANALOG GRAIN ----
  const out = new Uint8Array(N * 4);
  const rng = new Xoshiro128(0xf29a77);

  for (let py = 0; py < H; py++) {
    const row = py * W;
    const ry = view.oy + (py + 0.5) * view.s;
    for (let px = 0; px < W; px++) {
      const k = row + px;
      const rx = view.ox + (px + 0.5) * view.s;

      // Add tight golden core bloom + wide warm amber-peach film halation (#FFB070)
      const wH = wideHal[k] * 0.42 * halBoost;
      let r = rBuf[k] + tightR[k] * 0.36 * halBoost + wH * 1.18;
      let g = gBuf[k] + tightG[k] * 0.30 * halBoost + wH * 0.56;
      let b = bBuf[k] + tightB[k] * 0.22 * halBoost + wH * 0.24;

      // Filmic exposure & highlight roll-off (preserves luminous golden stamens & velvet crimson shadows)
      r = filmicChannel(r * 1.06);
      g = filmicChannel(g * 1.03);
      b = filmicChannel(b * 1.02);

      let sr = linToSrgb(r);
      let sg = linToSrgb(g);
      let sb = linToSrgb(b);

      // Subtle fine-grain analog film tooth (quiet in deep shadows so nocturnal ground stays serene)
      const lum = sr * 0.3 + sg * 0.59 + sb * 0.11;
      const grainEnv = 0.009 * sstep(0.06, 0.42, lum) * (1.0 - 0.5 * sstep(0.72, 1.0, lum));
      const fineNoise = (vnoise(rx * 1.85, ry * 1.85, 0xf293) - 0.5) * 0.65 + (rng.nextFloat() + rng.nextFloat() - 1.0) * 0.55;
      const gn = fineNoise * grainEnv;

      const o4 = k * 4;
      out[o4] = cl(Math.round((sr + gn) * 255), 0, 255);
      out[o4 + 1] = cl(Math.round((sg + gn * 0.96) * 255), 0, 255);
      out[o4 + 2] = cl(Math.round((sb + gn * 0.92) * 255), 0, 255);
      out[o4 + 3] = 255;
    }
  }

  // ---- PASS 8: CRISP EDITORIAL POSTER TYPOGRAPHY & ATELIER CORNER CHROME (`hud !== false`) ----
  if (showHud) {
    const blendPx = (x: number, y: number, c: C3, a: number): void => {
      if (x < 0 || y < 0 || x >= W || y >= H) return;
      const o = (y * W + x) * 4;
      out[o] = cl(Math.round(mix(out[o], c[0], a)), 0, 255);
      out[o + 1] = cl(Math.round(mix(out[o + 1], c[1], a)), 0, 255);
      out[o + 2] = cl(Math.round(mix(out[o + 2], c[2], a)), 0, 255);
    };

    // Crisp warm ivory cream (#FFF8E6) `MELT` grotesk laid cleanly up-right over its melted rose shadow
    const off = meltCap * 0.044;
    drawGroteskTextRgba(out, W, H, meltX + off, meltY - off, 'MELT', [C_CREAM[0], C_CREAM[1], C_CREAM[2]], {
      ...meltStyleBase,
      capHeightPx: meltCap,
      opacity: 0.98,
    });

    // Editorial upper-left plate header (`LONG EXPOSURE` in radiant gold + `F29 // HYPER-FLUTE` in warm ivory cream)
    // Minimum capHeightPx = 10 keeps `drawGroteskTextRgba` strictly inside its analytic SDF reach box!
    const uMin = min(W, H);
    const hdrCap = max(10.0, min(18.0, uMin * 0.028));
    const hdrX = W * 0.042;
    const hdrY = H * 0.044;
    const hdrOpts = { capHeightPx: hdrCap, weight: 0.20, trackingFrac: 0.20, opacity: 0.95 };
    drawGroteskTextRgba(out, W, H, hdrX, hdrY, 'LONG EXPOSURE', [C_GOLD[0], C_GOLD[1], C_GOLD[2]], hdrOpts);
    drawGroteskTextRgba(
      out,
      W,
      H,
      hdrX,
      hdrY + hdrCap * 1.85,
      'F29 // HYPER-FLUTE',
      [C_CREAM[0], C_CREAM[1], C_CREAM[2]],
      hdrOpts,
    );

    // Subtle botanical jade hairline rule under the header slug
    const ruleY = Math.round(hdrY + hdrCap * 3.30);
    const ruleLen = Math.round(hdrCap * 4.2);
    for (let x = Math.round(hdrX); x < Math.round(hdrX) + ruleLen; x++) {
      blendPx(x, ruleY, C_JADE, 0.72);
    }

    // Quiet corner registration marks framing the nocturnal print
    const mX = max(8, Math.round(W * 0.020));
    const mY = max(8, Math.round(H * 0.024));
    const tick = max(5, Math.round(uMin * 0.020));
    for (let t = 0; t < tick; t++) {
      blendPx(mX + t, H - 1 - mY, C_CREAM, 0.34);
      blendPx(mX, H - 1 - mY - t, C_CREAM, 0.34);
      blendPx(W - 1 - mX - t, H - 1 - mY, C_CREAM, 0.34);
      blendPx(W - 1 - mX, H - 1 - mY - t, C_CREAM, 0.34);
      blendPx(W - 1 - mX - t, mY, C_CREAM, 0.34);
      blendPx(W - 1 - mX, mY + t, C_CREAM, 0.34);
    }
  }

  return out;
}

export const SHOWCASE: Showcase = {
  code: 'F29',
  id: ID,
  title: 'Hyperbloom Long-Exposure & Fluted Glass',
  subject:
    'Sculpted 3D botanical peony bouquet with velvety crimson, tangerine, rose, and luminous ivory petals, Fibonacci golden stamen crowns, and serrated emerald leaves against a deep nocturnal ground with vintage aperture bokeh, linear-HDR long-exposure directional smear, a seamless full-bleed architectural fluted-glass veil with wide liquid Cauchy-dispersed cylindrical reeds and a polished emerald-glass vertical edge, warm amber-peach film halation, and crisp editorial MELT poster typography',
  render,
};

/** PNG bytes of the plate (`encodePng` is deterministic, so equal plates give equal files). */
export function renderF29Png(
  width = 640,
  height = 480,
  opts?: ShowcaseRenderOptions,
): Uint8Array {
  const w = max(16, Math.round(width));
  const h = max(16, Math.round(height));
  return encodePng(w, h, render(w, h, opts));
}
