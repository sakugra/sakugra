/**
 * A01 Analytic 3D Gothic Chrome Pass.
 * Routed to `@sakugra/pro-portals/pixel-renderer` on repo split so zero Pro cartridge tokens enter MIT `sakugra-mcp`.
 *
 * With a real normal map, each texel mirrors the view ray off its normal into the analytic gothic studio of the A01
 * showcase (lancet windows, softbox, razor horizon, obsidian floor + #FF3B2F laser band, red back-rim, pin-point
 * caustics), weighted by Schlick Fresnel: smooth liquid chrome instead of the 5-band zebra ramp. `audioMod` drives
 * `chromeExposure`, `rimEnergy` and `sparkGain`. Exact IEEE ops + `detMath` only.
 */
import { STYLE_CARTRIDGE_BY_ID, atan2, cos, exp, hexToRgb, type Image } from '@sakugra/contracts';
import { PART_ACCENT, buildCartridgeSurfaceField, registerCartridgeScreenOverride, type CartridgeApplyOptions, type CartridgeGbuffer } from './cartridgeBridge.ts';

const sat = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const sq = (v: number): number => v * v;
const sstep = (a: number, b: number, x: number): number => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const unit = (x: number, y: number, z: number): number[] => { const l = Math.sqrt(x * x + y * y + z * z); return [x / l, y / l, z / l]; };
const HZ = -0.05;
const RED = [1, 59 / 255, 47 / 255];
const K1 = unit(-0.5, 0.62, 0.6), K2 = unit(0.66, 0.3, 0.68);
const WIN = [-2.3, -1.25, -0.62, 0.62, 1.25, 2.3];

/** Linear HDR radiance of the gothic studio along reflection `(rx, ry, rz)` (z toward the viewer) into `o`. */
export function a01GothicEnv(rx: number, ry: number, rz: number, sparkGain: number, o: number[]): void {
  let r: number, g: number, b: number;
  if (ry > HZ) {
    const e = ry - HZ, az = atan2(rx, rz);
    const sky = 0.015 + 0.15 * exp(-e * 5) + 0.05 * exp(-sq((ry - 0.45) * 4));
    let lit = sstep(0.66, 0.72, ry) * 1.7 * (0.85 + 0.15 * cos(az * 3));
    for (const c of WIN) {
      const u = Math.abs(az - c) / 0.12;
      if (u < 1 && u > 0.09 && ry > 0.06 && ry < 0.36 + 0.2 * Math.sqrt(1 - u) && Math.abs(ry - 0.24) > 0.012) lit += 2.4;
    }
    r = sky * 0.85 + lit; g = sky * 0.93 + lit; b = sky * 1.12 + lit * 1.05;
  } else {
    const d = HZ - ry, base = 0.006 + 0.03 * exp(-d * 8);
    const laser = 0.85 * exp(-sq((d - 0.3) * 26)) + 0.12 * exp(-sq((d - 0.3) * 6));
    r = base + laser; g = base + laser * RED[1]; b = base * 1.2 + laser * RED[2];
  }
  const hz = 2.6 * exp(-sq((ry - HZ) * 60)) + 0.25 * exp(-Math.abs(ry - HZ) * 14);
  r += hz; g += hz; b += hz * 1.04;
  if (rz < 0) { const rim = 0.55 * -rz * sstep(0.25, -0.4, ry); r += rim; g += rim * RED[1]; b += rim * RED[2]; }
  let s1 = Math.max(0, rx * K1[0] + ry * K1[1] + rz * K1[2]), s2 = Math.max(0, rx * K2[0] + ry * K2[1] + rz * K2[2]);
  for (let i = 0; i < 10; i++) { s1 *= s1; if (i < 9) s2 *= s2; } // ^1024, ^512 pin-point caustics
  const sp = (40 * s1 + 12 * s2) * sparkGain;
  o[0] = r + sp; o[1] = g + sp; o[2] = b + sp;
}

/**
 * Analytic chrome frame, or `null` without `gbuf.normalRgba` (the SDF pillow is too coarse to mirror a studio).
 * Accent parts are obsidian glass (Fresnel-only). Honours `ground`, `mask`, `region`, `out` and a matching `opts.field`.
 */
export function applyA01AnalyticChrome3d(gbuf: CartridgeGbuffer, opts: CartridgeApplyOptions = {}): Image | null {
  if (!gbuf.normalRgba) return null;
  const f = opts.field && opts.field.w === gbuf.width && opts.field.h === gbuf.height ? opts.field : buildCartridgeSurfaceField(gbuf, opts);
  const w = f.w, h = f.h, n = w * h;
  const rgba = opts.out ?? new Uint8Array(n * 4);
  if (rgba.length !== n * 4) throw new Error(`CartridgeApplyOptions.out has ${rgba.length} bytes, need ${n * 4}`);
  const { mask, region } = opts;
  if (mask && mask.length !== n) throw new Error(`CartridgeApplyOptions.mask has ${mask.length} bytes, need ${n}`);
  const spec = STYLE_CARTRIDGE_BY_ID.cybersigil_chrome;
  const bg = hexToRgb(spec.bgHex), acc = hexToRgb(spec.accentHex).map((v) => v / 255);
  const a = opts.audioMod ?? {};
  const expo = 1.6 * (1 + 0.6 * sat(a.chromeExposure ?? 0)), rimK = 0.35 * (1 + 1.5 * sat(a.rimEnergy ?? 0)), sparkK = 1 + 2 * sat(a.sparkGain ?? 0);
  const ground = opts.ground ?? false;
  const e = [0, 0, 0];
  // Shoulder tone map + gamma 2 (sqrt keeps it exact).
  const tone = (v: number): number => Math.round(Math.sqrt(sat(1 - exp(-v * expo))) * 255);
  for (let y = 0, k = 0; y < h; y++) {
    for (let x = 0; x < w; x++, k++) {
      const o = k * 4;
      const inRegion = !region || (sq(x - region.cx) + sq(y - region.cy) <= region.r * region.r) !== !!region.outside;
      const inside = f.sdf[k] <= 0;
      if ((mask && !mask[k]) || !inRegion || (!ground && !inside)) {
        rgba[o] = rgba[o + 1] = rgba[o + 2] = rgba[o + 3] = 0;
        continue;
      }
      rgba[o + 3] = 255;
      if (!inside) {
        rgba[o] = bg[0]; rgba[o + 1] = bg[1]; rgba[o + 2] = bg[2];
        continue;
      }
      const nx = f.nx[k], ny = f.ny[k], nz = f.nz[k];
      a01GothicEnv(2 * nz * nx, 2 * nz * ny, 2 * nz * nz - 1, sparkK, e);
      const fr = 1 - nz, f5 = sq(sq(fr)) * fr;
      const glass = f.part[k] === PART_ACCENT;
      const F = (glass ? 0.045 + 0.955 * f5 : 0.78 + 0.22 * f5) * (0.55 + 0.45 * f.shadow[k]);
      const rim = rimK * Math.max(f.rim[k], sq(fr)), spark = 1.5 * sparkK * f.spark[k];
      rgba[o] = tone(e[0] * F * 0.95 + (glass ? 0.012 : 0) + rim * acc[0] + spark);
      rgba[o + 1] = tone(e[1] * F * 0.97 + (glass ? 0.003 : 0) + rim * acc[1] + spark);
      rgba[o + 2] = tone(e[2] * F + (glass ? 0.004 : 0) + rim * acc[2] + spark);
    }
  }
  return { width: w, height: h, rgba };
}

// Opt-in via `audioMod` (pass `{}` for static chrome) so legacy A01 goldens with normals stay byte-identical.
registerCartridgeScreenOverride('cybersigil_chrome_liquid', (spec, field, gbuf, opts) =>
  spec.kernel === 'chrome_reflection' && opts.audioMod ? applyA01AnalyticChrome3d(gbuf, { ...opts, field }) : null,
);
