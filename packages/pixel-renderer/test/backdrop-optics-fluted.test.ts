import { describe, expect, it } from 'vitest';
import { AtomicOperatorSpec, BackdropOpticsSpec, StageLayerSpec, validate } from '@sakugra/contracts';
import { compositeLayerStack, type CompositorBackdropOptics } from '../src/compositor/layerCompositor.ts';

const W = 64;
const H = 8;
const VOID = [0x09, 0x09, 0x0c, 255] as const;
const TRANSPARENT = new Uint8Array(W * H * 4);

/** Black-void backdrop with a vertical gradient-free lit bar pattern: lit columns every 5 px. */
function litBackdrop(): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const lit = x % 5 < 2;
      const v = lit ? 230 : 40;
      out.set(lit ? [v, v - 20, v - 60, 255] : [v, v, v + 10, 255], i);
    }
  }
  return out;
}

function voidBackdrop(): Uint8Array {
  const out = new Uint8Array(W * H * 4);
  for (let i = 0; i < out.length; i += 4) out.set(VOID, i);
  return out;
}

const glass: CompositorBackdropOptics = {
  kind: 'fluted_glass', ribCount: 6, ampPx: 4, dispersionPx: 1.5, xCenterNorm: 0.5, widthNorm: 0.5, featherPx: 6,
};
// Strip: centre 32, half 16 -> [16, 48)
const X0 = 16;
const X1 = 48;

const run = (base: Uint8Array, backdropOptics?: CompositorBackdropOptics, opacity = 1) =>
  compositeLayerStack({
    width: W, height: H, baseRgba: base,
    layers: [{ id: 'glass', rgba: TRANSPARENT, blendMode: 'Normal', opacity, ...(backdropOptics ? { backdropOptics } : {}) }],
  });

const px = (data: Uint8Array, x: number, y = 0) => Array.from(data.slice((y * W + x) * 4, (y * W + x) * 4 + 4));

describe('backdropOptics fluted glass compositor', () => {
  it('is deterministic across repeated calls', () => {
    const a = run(litBackdrop(), glass);
    const b = run(litBackdrop(), glass);
    expect(a.sha256).toBe(b.sha256);
    expect(a.sha256).not.toBe(run(litBackdrop()).sha256);
  });

  it('leaves the backdrop outside [x0, x1) byte-identical', () => {
    const base = litBackdrop();
    const out = run(base, glass).rgba;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x >= X0 && x < X1) continue;
        expect(px(out, x, y)).toEqual(px(base, x, y));
      }
    }
  });

  it('refracts lit content inside the strip and feathers the borders', () => {
    const base = litBackdrop();
    const out = run(base, glass).rgba;
    let changed = 0;
    for (let x = X0; x < X1; x++) if (px(out, x).some((v, c) => v !== px(base, x)[c])) changed++;
    expect(changed).toBeGreaterThan(8);
    // Dispersion splits channels: some refracted pixel has R-G-B spacing different from the source pixel at that spot.
    const split = Array.from({ length: X1 - X0 }, (_, k) => px(out, X0 + k)).some(([r, g, b], k) => {
      const [or, og, ob] = px(base, X0 + k);
      return (r - or) !== (g - og) || (g - og) !== (b - ob);
    });
    expect(split).toBe(true);
    // Feather: the outermost strip column moves far less than the interior mean.
    const delta = (x: number) => px(out, x).slice(0, 3).reduce((s, v, c) => s + Math.abs(v - px(base, x)[c]), 0);
    const edge = delta(X0) + delta(X1 - 1);
    let interior = 0;
    for (let x = X0 + 8; x < X1 - 8; x++) interior += delta(x);
    interior /= X1 - X0 - 16;
    expect(edge / 2).toBeLessThan(interior);
  });

  it('keeps the #09090C velvet void dark (no bright rib artefacts)', () => {
    const out = run(voidBackdrop(), glass).rgba;
    let max = 0;
    for (let x = X0; x < X1; x++) for (let c = 0; c < 3; c++) max = Math.max(max, px(out, x)[c]);
    expect(max).toBeLessThanOrEqual(0x0c + 4);
  });

  it('is byte-identical to the existing path when backdropOptics is absent or fully transparent', () => {
    const base = litBackdrop();
    expect(run(base).rgba).toEqual(base);
    expect(run(base, glass, 0).rgba).toEqual(base);
    expect(run(base, { ...glass, opacity: 0 }).rgba).toEqual(base);
    expect(run(base, { ...glass, widthNorm: 0 }).rgba).toEqual(base);
  });

  it('does not mutate the supplied baseRgba', () => {
    const base = litBackdrop();
    const copy = new Uint8Array(base);
    run(base, glass);
    expect(base).toEqual(copy);
  });
});

describe('film schema extensions', () => {
  const transform = { position: [0, 0, 0] };

  it('accepts GaussianBlur radiusTrack and still accepts it without', () => {
    const track = [{ frame: 0, value: 0 }, { frame: 30, value: 12, interp: 'bezier', outTangent: [0.4, 0] }];
    expect(validate(AtomicOperatorSpec, { op: 'GaussianBlur', radiusPx: 4, radiusTrack: track })).toEqual([]);
    expect(validate(AtomicOperatorSpec, { op: 'GaussianBlur', radiusPx: 4 })).toEqual([]);
    expect(validate(AtomicOperatorSpec, { op: 'GaussianBlur', radiusPx: 4, radiusTrack: [{ frame: -1, value: 0 }] })).not.toEqual([]);
  });

  it('accepts StageLayerSpec with backdropOptics + dynamicKey and rejects bad panes', () => {
    const pane = {
      kind: 'fluted_glass', ribCount: 12, ampPx: 6, xCenterNorm: 0.5, widthNorm: 0.4,
      xCenterTrack: [{ frame: 0, value: 0.2 }, { frame: 60, value: 0.8 }], opacityTrack: [{ frame: 0, value: 1 }],
    };
    expect(validate(BackdropOpticsSpec, pane)).toEqual([]);
    const layer = {
      kind: 'solid_slab', id: 'pane', zIndex: 3, transform, colorHex: '09090c', width: 10, height: 10,
      backdropOptics: pane, dynamicKey: true,
    };
    expect(validate(StageLayerSpec, layer)).toEqual([]);
    expect(validate(StageLayerSpec, { ...layer, backdropOptics: { ...pane, ribCount: 0 } })).not.toEqual([]);
    expect(validate(StageLayerSpec, { ...layer, backdropOptics: { ...pane, kind: 'frosted' } })).not.toEqual([]);
    const { backdropOptics: _b, dynamicKey: _d, ...plain } = layer;
    expect(validate(StageLayerSpec, plain)).toEqual([]);
  });
});
