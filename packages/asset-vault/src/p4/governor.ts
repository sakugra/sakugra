/**
 * Adaptive texel governor, promoted from P4 (`app/main.ts` `govern`) and rebased on
 * pixel-renderer's reusable surface field (Wave 1), which replaces P4's private `FastBridge`.
 *
 * The governor keeps an EMA of press time; after `settleFrames` it coarsens the live texel scale
 * one step while over budget and refines one step when the finer scale's predicted cost
 * (cost ~ texels^2 ratio, as in P4) fits in 70% of the budget. Proof/print presses never use it.
 */
import type { Image } from '@sakugra/contracts';
import { applyStyleCartridgeToGbuffer, buildCartridgeSurfaceField, type CartridgeGbuffer, type CartridgeSurfaceField } from '@sakugra/pixel-renderer';

export interface TexelGovernorOptions {
  budgetMs?: number;
  minScale?: number;
  maxScale?: number;
  settleFrames?: number;
  /** Texel count at a scale (defaults to 1 / scale^2 of the plate). */
  texelsAt?: (scale: number) => number;
}

export class AdaptiveTexelGovernor {
  scale: number;
  private ema = 0;
  private frames = 0;
  private readonly o: Required<TexelGovernorOptions>;

  constructor(opts: TexelGovernorOptions = {}) {
    this.o = { budgetMs: 13, minScale: 2, maxScale: 4, settleFrames: 8, texelsAt: (s) => 1 / (s * s), ...opts };
    this.scale = this.o.minScale;
  }

  /** Feed one press time (ms); returns the scale to use for the next press. */
  observe(ms: number): number {
    const { budgetMs, minScale, maxScale, settleFrames, texelsAt } = this.o;
    this.ema = this.frames === 0 ? ms : this.ema * 0.8 + ms * 0.2;
    if (++this.frames < settleFrames) return this.scale;
    const finer = this.scale - 1;
    if (this.ema > budgetMs && this.scale < maxScale) {
      this.scale++;
      this.frames = 0;
    } else if (this.scale > minScale && this.ema * (texelsAt(finer) / texelsAt(this.scale)) ** 2 < budgetMs * 0.7) {
      this.scale = finer;
      this.frames = 0;
    }
    return this.scale;
  }

  reset(): void {
    this.scale = this.o.minScale;
    this.frames = 0;
  }
}

/**
 * Live cartridge press that reuses one surface field per gbuffer size (no per-frame field
 * allocations). Output is byte-identical to `applyStyleCartridgeToGbuffer` without a field.
 */
export function createFieldReusingPress(): (cartridgeId: string, gbuf: CartridgeGbuffer) => Image {
  const fields = new Map<string, CartridgeSurfaceField>();
  return (cartridgeId, gbuf) => {
    const key = `${gbuf.width}x${gbuf.height}`;
    const field = buildCartridgeSurfaceField(gbuf, { field: fields.get(key) });
    fields.set(key, field);
    return applyStyleCartridgeToGbuffer(cartridgeId, gbuf, { field });
  };
}
