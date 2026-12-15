/**
 * Deterministic scalar helpers for the reel. Transcendentals come from @sakugra/contracts
 * detMath only (never Math.sin / Math.cos / Math.pow / Math.random); the rest is exact IEEE.
 */
import { DEG2RAD, PI, TAU, atan2, cos, exp, pow, sin, tan, type Vec3 } from '@sakugra/contracts';

export { DEG2RAD, PI, TAU, atan2, cos, exp, pow, sin, tan };
export type { Vec3 };

export const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Hermite smoothstep on a 0..1 parameter. */
export const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** Quintic smootherstep: zero velocity and acceleration at both ends (camera moves). */
export const smoother = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * t * (t * (t * 6 - 15) + 10));
/** 0..1 ramp of x between a and b, clamped. */
export const ramp = (a: number, b: number, x: number): number => clamp01((x - a) / (b - a));
export const sstep = (a: number, b: number, x: number): number => smooth(ramp(a, b, x));
export const easeOutCubic = (t: number): number => 1 - (1 - clamp01(t)) * (1 - clamp01(t)) * (1 - clamp01(t));
export const easeInCubic = (t: number): number => clamp01(t) * clamp01(t) * clamp01(t);
/** Triangle bump: 0 at a and c, 1 at b. */
export const bump = (a: number, b: number, c: number, x: number): number => (x <= a || x >= c ? 0 : x < b ? smooth((x - a) / (b - a)) : smooth((c - x) / (c - b)));

/** Integer lattice hash in [0, 1). */
export function hash01(ix: number, iy: number, seed = 1): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth bilinear value noise in [0, 1). */
export function vnoise(x: number, y: number, seed = 1): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash01(ix, iy, seed), b = hash01(ix + 1, iy, seed), c = hash01(ix, iy + 1, seed), d = hash01(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/** 4-octave value-noise FBM in [0, 1). */
export function fbm(x: number, y: number, seed = 1): number {
  return 0.5 * vnoise(x, y, seed) + 0.25 * vnoise(x * 2.03 + 11.7, y * 2.03 - 4.1, seed + 17) + 0.125 * vnoise(x * 4.11 - 3.3, y * 4.11 + 8.9, seed + 31) + 0.125 * vnoise(x * 8.27 + 5.1, y * 8.27 - 9.4, seed + 53);
}

export const vlen = (a: ArrayLike<number>): number => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
export const vsub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const vadd = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const vmul = (a: ArrayLike<number>, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const vdot = (a: ArrayLike<number>, b: ArrayLike<number>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vcross = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const vnorm = (a: ArrayLike<number>): Vec3 => {
  const l = vlen(a);
  return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
};
export const vlerp = (a: ArrayLike<number>, b: ArrayLike<number>, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
