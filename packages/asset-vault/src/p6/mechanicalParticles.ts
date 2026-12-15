/**
 * Wave 1B deterministic cutaway particle plate. Stateless closed-form ballistics: every pixel of
 * frame N is a pure function of (width, height, N, triggers). Straight-alpha RGBA8, zero AI pixels.
 * Transcendentals come from detMath via p1/det only; noise is the integer lattice `hash01`.
 */
import { TAU, cos, exp, hash01, sin } from '../p1/det.ts';
import type { CutawayParticleKind, CutawayParticleTrigger } from './mechanismBeatTypes.ts';

type Rgb = readonly [number, number, number];

interface Preset {
  readonly life: number;
  readonly count: number;
  readonly drag: number; // per-frame exponential drag
  readonly v0: readonly [number, number]; // launch speed range, fraction of min(w,h) per frame
  readonly spread: number; // radians, full cone width
  readonly size: readonly [number, number]; // px at birth -> death (before intensity)
  readonly alpha: number;
  readonly colors: readonly Rgb[];
  readonly trail: number; // extra trailing samples
}

const PRESETS: Record<CutawayParticleKind, Preset> = {
  spark_snap: {
    life: 12, count: 14, drag: 0.15, v0: [0.02, 0.045], spread: TAU, size: [4, 2], alpha: 255, trail: 0,
    colors: [[242, 140, 40], [255, 87, 51], [247, 243, 234]],
  },
  torque_flow: {
    life: 18, count: 16, drag: 0.06, v0: [0.008, 0.02], spread: 0.9, size: [3, 2], alpha: 255, trail: 2,
    colors: [[56, 189, 248], [125, 211, 252], [247, 243, 234]],
  },
  intake_cool: {
    life: 24, count: 18, drag: 0.08, v0: [0.004, 0.012], spread: 1.6, size: [3, 5], alpha: 170, trail: 0,
    colors: [[45, 212, 191], [103, 232, 249], [204, 251, 241]],
  },
  combustion_flash: {
    life: 16, count: 12, drag: 0.12, v0: [0.03, 0.06], spread: TAU, size: [2, 5], alpha: 255, trail: 0,
    colors: [[247, 243, 234], [242, 140, 40], [255, 87, 51], [179, 54, 26]],
  },
};

export const CUTAWAY_PARTICLE_LIFE: Readonly<Record<CutawayParticleKind, number>> = {
  spark_snap: PRESETS.spark_snap.life,
  torque_flow: PRESETS.torque_flow.life,
  intake_cool: PRESETS.intake_cool.life,
  combustion_flash: PRESETS.combustion_flash.life,
};

function plot(buf: Uint8Array, w: number, h: number, cx: number, cy: number, size: number, c: Rgb, a: number): void {
  const x0 = Math.round(cx - size / 2), y0 = Math.round(cy - size / 2);
  for (let y = Math.max(0, y0); y < Math.min(h, y0 + size); y++) {
    for (let x = Math.max(0, x0); x < Math.min(w, x0 + size); x++) {
      const o = (y * w + x) * 4;
      buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; buf[o + 3] = a;
    }
  }
}

/** Render one frame of all active cutaway particles. Later triggers paint over earlier ones. */
export function renderCutawayParticlesRgba(width: number, height: number, frame: number, triggers: readonly CutawayParticleTrigger[]): Uint8Array {
  const w = Math.max(0, width | 0), h = Math.max(0, height | 0);
  const buf = new Uint8Array(w * h * 4);
  const unit = Math.min(w, h);
  for (const t of triggers) {
    const p = PRESETS[t.kind];
    const dt = frame - t.frame;
    if (!(dt >= 0 && dt <= p.life) || !(t.intensity01 > 0)) continue;
    const inten = t.intensity01 > 1 ? 1 : t.intensity01;
    const n = Math.max(1, Math.round((t.count ?? p.count) * (0.4 + 0.6 * inten)));
    const base = (t.frame | 0) * 64;
    const sd = ((t.seed ?? 0) | 0) + 1337;
    const ox = t.originX01 * w, oy = t.originY01 * h;
    for (let k = 0; k < n; k++) {
      const r = (j: number): number => hash01(k, base + j, sd);
      const ang = t.angleRad + (r(0) - 0.5) * p.spread;
      const v0 = (p.v0[0] + (p.v0[1] - p.v0[0]) * r(1)) * unit * (0.6 + 0.4 * inten);
      const col = p.colors[Math.floor(r(2) * p.colors.length) % p.colors.length];
      const sizeJit = r(3);
      for (let tr = 0; tr <= p.trail; tr++) {
        const d = dt - tr;
        if (d < 0) break;
        const u = d / p.life;
        const dist = (v0 * (1 - exp(-p.drag * d))) / p.drag;
        let a = ang, x = dist, y = 0;
        if (t.kind === 'torque_flow') a = ang + (r(4) < 0.5 ? 1 : -1) * 0.06 * d; // tangential sweep
        if (t.kind === 'intake_cool') y = -0.35 * unit * 0.004 * d; // slow upward mist drift
        const px = ox + x * cos(a), py = oy + x * sin(a) + y;
        let size = Math.round(p.size[0] + (p.size[1] - p.size[0]) * u + sizeJit * (t.kind === 'spark_snap' ? 0 : 1));
        size = Math.max(1, Math.min(4 + (t.kind === 'intake_cool' || t.kind === 'combustion_flash' ? 1 : 0), size - tr));
        const alpha = p.alpha < 255 ? Math.round(p.alpha * (1 - u * u)) : u > 0.8 && hash01(k, d, sd) < (u - 0.8) * 4 ? 0 : 255;
        if (alpha > 0) plot(buf, w, h, px, py, size, col, alpha);
      }
    }
  }
  return buf;
}
