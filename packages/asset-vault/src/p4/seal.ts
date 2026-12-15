/**
 * The brush seal: a vermilion hanko built from contracts calligraphy strokes
 * (`TaperedBezierStroke` -> `bakeTaperedStroke` -> `sdBakedStrokeSet`). The sigil is an
 * armillary ring crossed by a standard and its banner flick. Each impression is jittered by a
 * seeded PRNG (hand pressure), starved by deterministic paper tooth, and comes in two cuts:
 * variant 0 is a relief seal (red line on paper), variant 1 an intaglio seal (paper line on red).
 */
import { Xoshiro128, bakeTaperedStroke, cos, detFbm2D, sdBakedStrokeSet, sin, smoothstep, type BakedBrushSamples, type TaperedBezierStroke } from '@sakugra/contracts';

export const VERMILION: readonly [number, number, number] = [214, 52, 34];

const SIGIL: readonly TaperedBezierStroke[] = [
  { pts: [0.05, -0.56, -0.72, -0.5, -0.72, 0.5, 0.05, 0.56], radii: [0.03, 0.085, 0.02] },
  { pts: [0.22, -0.5, 0.74, -0.3, 0.62, 0.36, 0.26, 0.5], radii: [0.02, 0.07, 0.035] },
  { pts: [0.0, -0.66, 0.03, -0.2, -0.04, 0.2, -0.02, 0.66], radii: [0.075, 0.05, 0.016], bellyT: 0.3 },
  { pts: [0.02, -0.42, 0.3, -0.46, 0.42, -0.22, 0.44, -0.02], radii: [0.06, 0.05, 0.01] },
  { pts: [-0.52, 0.27, -0.2, 0.2, 0.2, 0.04, 0.52, -0.06], radii: [0.015, 0.045, 0.02] },
];

function jittered(seed: number): BakedBrushSamples[] {
  const rng = new Xoshiro128(seed);
  return SIGIL.map((s) => {
    const pts = s.pts.map((v) => v + rng.range(-0.035, 0.035)) as unknown as TaperedBezierStroke['pts'];
    const k = rng.range(0.85, 1.2);
    return bakeTaperedStroke({ pts, radii: [s.radii[0] * k, s.radii[1] * k, s.radii[2] * k], bellyT: s.bellyT }, 28);
  });
}

function sdRoundBox(x: number, y: number, half: number, r: number): number {
  const qx = Math.abs(x) - half + r;
  const qy = Math.abs(y) - half + r;
  const ox = qx > 0 ? qx : 0;
  const oy = qy > 0 ? qy : 0;
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r;
}

/** Stamp one impression centred at (cx, cy) with half-size `half` px, rotated by `rot` radians. */
export function stampSeal(rgba: Uint8Array, W: number, H: number, cx: number, cy: number, half: number, rot: number, variant: number, seed: number): void {
  const strokes = jittered(seed);
  const c = cos(rot);
  const s = sin(rot);
  const reach = Math.ceil(half * 1.45);
  const x0 = Math.max(0, Math.floor(cx - reach)), x1 = Math.min(W - 1, Math.ceil(cx + reach));
  const y0 = Math.max(0, Math.floor(cy - reach)), y1 = Math.min(H - 1, Math.ceil(cy + reach));
  const aa = 1 / half;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / half;
      const dy = (y + 0.5 - cy) / half;
      const lx = dx * c + dy * s;
      const ly = -dx * s + dy * c;
      const dBox = sdRoundBox(lx, ly, 0.9, 0.16);
      if (dBox > aa * 2) continue;
      const dGlyph = sdBakedStrokeSet(lx, ly, strokes);
      // Relief: a frame band plus the sigil. Intaglio: the whole field minus the sigil.
      const d = variant === 0 ? Math.min(Math.abs(dBox + 0.065) - 0.065, dGlyph) : Math.max(dBox, 0.012 - dGlyph);
      const cov = 1 - smoothstep(-aa, aa, d);
      if (cov <= 0.004) continue;
      // Dry-brush starvation: seeded paper tooth, in seal-local space so it rotates with the stamp.
      const tooth = detFbm2D(lx * 21 + 40, ly * 21 + 40, seed & 1023);
      const a = cov * (tooth < 0.3 ? 0.3 : tooth < 0.4 ? 0.7 : 0.94);
      const o = (y * W + x) * 4;
      rgba[o] = Math.round(rgba[o] * (1 - a) + VERMILION[0] * a);
      rgba[o + 1] = Math.round(rgba[o + 1] * (1 - a) + VERMILION[1] * a);
      rgba[o + 2] = Math.round(rgba[o + 2] * (1 - a) + VERMILION[2] * a);
    }
  }
}
