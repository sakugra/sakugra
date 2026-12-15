/**
 * Hero Plate II: W08 Burin Sphere & Off-Registered Riso Sun (4:3 museum plate).
 * An astronomical printmaking study: a tilted 3D sphere engraved with latitude burin contours that swell
 * into shadow and meridian cross-hatching in the core shadow, resting on a ruled ground with a hatched cast
 * shadow; an off-registered vermilion riso sun with stochastic stipple grain; a soy-cobalt construction
 * drum (rig wireframe, polar axis, compass rings with degree ticks, halftone shadow, registration ticks).
 * Deliberately no eye / iris / pupil motif. Pure SDF math, zero AI pixels.
 */
import { PI, atan2, cos, exp, log, sin } from '@sakugra/contracts';
import { aa, clamp01, hairline, hash01, makeVnoise, newDrums, plateFurniture, press, smooth, vellum, type PressedPlate } from './ink.ts';

const HORIZON = 0.17;
const CU = -0.14; // sphere centre / radius (plate units, plate height = 1)
const CV = 0.03;
const R = 0.255;
const SUN_U = 0.3;
const SUN_V = -0.15;
const SUN_R = 0.135;
const MIS_U = 0.0055; // vermilion drum lands ~4px off the key plate
const MIS_V = 0.004;
const SHADOW_U = -0.05; // cast shadow ellipse on the ground plane
const SHADOW_V = CV + R + 0.004;
const SHADOW_RU = 0.27;
const SHADOW_RV = 0.03;
const RING_R = R + 0.062; // cobalt compass rings
const LAT_STEP = PI / 90; // burin contour pitch (~9.6px at 1080)
const LON_STEP = PI / 36;
const SC = 0.9659258262890683; // cobalt halftone at 15deg
const SS = 0.25881904510252074;
const DOT = 0.0105;
// Tilt the globe's pole toward the viewer and lean it right.
const TX_C = cos(0.3);
const TX_S = sin(0.3);
const TZ_C = cos(-0.3);
const TZ_S = sin(-0.3);
const L = (() => {
  const l = [-0.55, -0.65, 0.52];
  const n = Math.sqrt(l[0] * l[0] + l[1] * l[1] + l[2] * l[2]);
  return l.map((c) => c / n);
})();

const noise = makeVnoise(0x0808);

/** Latitude/longitude of the tilted globe at normalised disc coords (x right, y down). */
function globe(x: number, y: number, out: Float64Array, o: number): void {
  const q = x * x + y * y;
  const z = Math.sqrt(q < 1 ? 1 - q : 0);
  const x1 = x * TZ_C - y * TZ_S;
  const y1 = x * TZ_S + y * TZ_C;
  const y2 = y1 * TX_C - z * TX_S;
  const z2 = y1 * TX_S + z * TX_C;
  out[o] = atan2(-y2, Math.sqrt(x1 * x1 + z2 * z2));
  out[o + 1] = atan2(x1, z2);
}

const wrapPi = (a: number): number => (a > PI ? a - 2 * PI : a < -PI ? a + 2 * PI : a);

/**
 * Engraved contour family: distance to the nearest iso-line `k*step` of a field with screen gradient `grad`.
 * Where the lines crowd under ~3px (limb foreshortening) they melt into their mean tone instead of clotting.
 */
function contour(val: number, step: number, grad: number, h: number, px: number, wrap = false): number {
  const g = Math.max(grad, 1e-9);
  const spacing = step / g;
  const hw = Math.min(h, 0.45 * spacing);
  const off = val - Math.round(val / step) * step;
  const line = hairline((wrap ? Math.abs(wrapPi(off)) : Math.abs(off)) / g, hw, px);
  const melt = smooth(3 * px, 1.5 * px, spacing);
  return line * (1 - melt) + Math.min(1, (2 * hw) / spacing) * melt;
}

/** Press W08 at `width x height` (4:3; the site ships 1440x1080). */
export function renderW08SpherePlate(width = 1440, height = 1080): PressedPlate {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8) throw new RangeError(`renderW08SpherePlate: bad size ${width}x${height}`);
  const d = newDrums(width, height);
  const px = 1 / height;
  const hu = width / height / 2;
  const fur = new Float64Array(3);
  const G = new Float64Array(6);
  const e = (0.35 * px) / R;
  const inU = hu - 0.085;
  const inV = 0.5 - 0.085;
  // Projected polar axis on screen (for the cobalt construction line).
  const axU = -TX_S * TZ_S;
  const axV = -TX_S * TZ_C;
  const axL = Math.sqrt(axU * axU + axV * axV);

  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const u = (i + 0.5 - width / 2) * px;
      const v = (j + 0.5 - height / 2) * px;
      const k0 = j * width + i;
      d.shade[k0] = vellum(noise, (u + hu) * 0.75, (v + 0.5) * 0.75);
      plateFurniture(u, v, hu, px, fur);
      let ink = fur[0];
      let cob = fur[1];

      const inner = aa(Math.abs(u) - inU, px) * aa(Math.abs(v) - inV, px);
      const du = u - CU;
      const dv = v - CV;
      const dr = Math.sqrt(du * du + dv * dv);
      const dS = dr - R;
      const su = u - SUN_U;
      const sv = v - SUN_V;
      const sr = Math.sqrt(su * su + sv * sv);
      const clearOfSphere = aa(0.012 - dS, px); // 1 once past the sphere's paper halo

      // Key: sky ruled lines (darkest at the horizon, thinning upward), knocked out around the sun and sphere.
      const lv = v / 0.0105;
      const skyH = 0.0009 * clamp01((v + 0.33) / (HORIZON + 0.33));
      ink = Math.max(ink, hairline((lv - Math.round(lv)) * 0.0105, skyH, px) * aa(v - HORIZON + 0.004, px) * aa(SUN_R + 0.035 - sr, px) * clearOfSphere * inner);
      ink = Math.max(ink, hairline(v - HORIZON, 0.0011, px) * clearOfSphere * inner);

      // Key: ground lines in perspective (spacing opens toward the viewer).
      const gy = v - HORIZON;
      if (gy > 0) {
        const gk = log(1 + gy / 0.01) / 0.07; // pitch 0.07 * (0.01 + gy): opens from ~3px to ~13px
        const grad = 1 / (0.07 * (0.01 + gy));
        const fade = smooth(0.012, 0.06, gy); // aerial haze: no clotted band at the horizon
        ink = Math.max(ink, contour(gk, 1, grad, 0.0004 + 0.0011 * clamp01(gy / 0.25), px) * fade * clearOfSphere * inner);
      }

      // Cast shadow: key cross-hatch + cobalt halftone, densest under the contact point.
      const eu = (u - SHADOW_U) / SHADOW_RU;
      const ev = (v - SHADOW_V) / SHADOW_RV;
      const er = Math.sqrt(eu * eu + ev * ev);
      if (er < 1.2) {
        const dens = clamp01(1 - er) * (0.55 + 0.45 * clamp01((CU + 0.05 - u) / 0.2 + 0.6));
        const edge = aa((er - 1) * SHADOW_RV, px) * clearOfSphere;
        const h1 = (u + v) / 0.0062;
        const h2 = (u - v * 1.6) / 0.0075;
        const hatch = Math.max(
          hairline((h1 - Math.round(h1)) * 0.0062 * Math.SQRT1_2, 0.0016 * dens, px),
          hairline((h2 - Math.round(h2)) * 0.0075 * 0.53, 0.0013 * smooth(0.35, 0.8, dens), px),
        );
        ink = Math.max(ink * (1 - edge * 0.6), hatch * edge);
        const hu15 = (u * SC + v * SS) / DOT;
        const hv15 = (v * SC - u * SS) / DOT;
        const fu = hu15 - Math.round(hu15);
        const fv = hv15 - Math.round(hv15);
        cob = Math.max(cob, aa((Math.sqrt(fu * fu + fv * fv) - 0.6 * Math.sqrt(dens)) * DOT, px) * edge * smooth(0, 0.15, dens));
      }

      // Vermilion drum: off-registered sun disc with stochastic stipple grain + FM stipple glow.
      const ru = su - MIS_U;
      const rv = sv - MIS_V;
      const rr = Math.sqrt(ru * ru + rv * rv);
      const disc = aa(rr - SUN_R, px);
      const grain = hash01(i, j, 0x5a17) < 0.05 + 0.16 * noise(u * 60 + 9.1, v * 60 + 2.3) ? 0 : 1;
      let red = disc * grain;
      if (rr > SUN_R - px && rr < SUN_R + 0.15) {
        const p = 0.5 * exp(-(rr - SUN_R) / 0.026);
        red = Math.max(red, (1 - disc) * (hash01(i, j, 0x0bad5) < p ? 1 : 0));
      }
      red *= 1 - 0.1 * noise(u * 90 + 3.3, v * 90 + 5.1);
      red *= clearOfSphere * inner;
      ink = Math.max(ink, hairline(sr - SUN_R, 0.0012, px) * inner); // registered key limb rule

      // Sphere: engraved latitude contours swelling into shadow, meridian cross-hatch in the core shadow.
      if (dS < px) {
        ink *= aa(-dS, px); // the sphere is opaque paper
        cob *= aa(-dS, px);
        const x = du / R;
        const y = dv / R;
        const q = x * x + y * y;
        const z = Math.sqrt(q < 1 ? 1 - q : 0);
        const lam = x * L[0] + y * L[1] + z * L[2]; // n . L, L points toward the light (upper-left, front)
        const reflected = 0.3 * smooth(0.45, 0, z) * clamp01(0.6 * x + 0.8 * y); // bounce light off the ground
        const shadow = clamp01(0.9 - lam - reflected);
        globe(x, y, G, 0);
        globe(x + e, y, G, 2);
        globe(x, y + e, G, 4);
        const sc = 1 / (e * R);
        const gLa = Math.sqrt((G[2] - G[0]) ** 2 + (G[4] - G[0]) ** 2) * sc;
        const lx = wrapPi(G[3] - G[1]);
        const ly = wrapPi(G[5] - G[1]);
        const gLo = Math.sqrt(lx * lx + ly * ly) * sc;
        const sp = R * LAT_STEP;
        const latLines = contour(G[0], LAT_STEP, gLa, sp * (0.03 + 0.34 * shadow ** 1.3), px);
        const poleFade = clamp01((PI / 2 - Math.abs(G[0])) / 0.35);
        const cross = smooth(0.42, 0.78, shadow);
        const lonLines = contour(G[1], LON_STEP, gLo, sp * (0.05 + 0.3 * cross), px, true) * cross * poleFade;
        const body = Math.max(latLines, lonLines) * aa(dS, px);
        ink = Math.max(ink, body, hairline(dS, 0.0017, px));

        // Cobalt rig wireframe the burin traced: 30deg parallels, 45deg meridians.
        const wire = Math.max(
          contour(G[0], PI / 6, gLa, 0.0007, px) * (Math.abs(G[0]) < PI / 2 - 0.2 ? 1 : 0),
          contour(G[1], PI / 4, gLo, 0.0007, px, true) * poleFade,
        );
        cob = Math.max(cob, wire * aa(dS, px) * 0.9);
      }

      // Cobalt construction: polar axis (dashed beyond the limb), compass rings with degree ticks.
      const along = (du * axU + dv * axV) / axL;
      const across = (du * axV - dv * axU) / axL;
      const dash = (along / 0.016 - Math.floor(along / 0.016)) < 0.55 ? 1 : 0;
      cob = Math.max(cob, hairline(across, 0.0007, px) * aa(Math.abs(along) - R * 1.32, px) * (dS < 0 ? 1 : dash));
      const th = atan2(dv, du);
      const tick = (stepRad: number, r0: number, r1: number, h: number): number => {
        const k = Math.round(th / stepRad);
        return hairline(dr * Math.abs(th - k * stepRad), h, px) * aa(r0 - dr, px) * aa(dr - r1, px);
      };
      cob = Math.max(
        cob,
        hairline(dr - RING_R, 0.0008, px),
        hairline(dr - RING_R - 0.014, 0.0004, px),
        tick(PI / 36, RING_R, RING_R + 0.014, 0.0005),
        tick(PI / 12, RING_R - 0.012, RING_R + 0.014, 0.0007),
        tick(PI / 2, RING_R - 0.02, RING_R + 0.034, 0.0009),
      );
      cob *= 1 - 0.1 * noise(u * 90 + 41.7, v * 90 + 17.2);

      d.ink[k0] = ink;
      d.cob[k0] = cob;
      d.red[k0] = Math.max(red, fur[2]);
    }
  }
  return press(width, height, d);
}
