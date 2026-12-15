/** `region`: a radial-wipe pass shades only its side of the front, byte-identical to a full pass there, transparent elsewhere. */
import { describe, expect, it } from 'vitest';
import { applyStyleCartridgeToGbuffer, buildCartridgeSurfaceField, type CartridgeGbuffer } from '../src/cartridgeBridge.ts';

const S = 96;
const d = new Uint8Array(S * S * 4);
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if ((x - 48) ** 2 + (y - 50) ** 2 < 40 ** 2) d.set([170, 120 + (x & 31), 80, 255], (y * S + x) * 4);
const g: CartridgeGbuffer = { width: S, height: S, diffuseRgba: d };

describe('cartridge region spans', () => {
  it.each([false, true])('outside=%s matches the full pass inside its region and is transparent beyond the 1 px pad', (outside) => {
    const field = buildCartridgeSurfaceField(g, { texelScale: 2 });
    const full = applyStyleCartridgeToGbuffer('dore_engraving', g, { field, ground: true }).rgba;
    const region = { cx: 40.5, cy: 52, r: 27, outside };
    const part = applyStyleCartridgeToGbuffer('dore_engraving', g, { field, ground: true, region, out: new Uint8Array(S * S * 4).fill(99) }).rgba;
    let same = 0, blank = 0;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4, r = Math.hypot(x - region.cx, y - region.cy), want = outside ? r >= region.r : r <= region.r;
      if (want) { expect([...part.subarray(o, o + 4)], `${x},${y}`).toEqual([...full.subarray(o, o + 4)]); same++; }
      else if (outside ? r < region.r - 2 : r > region.r + 2) { expect(part[o + 3], `${x},${y}`).toBe(0); blank++; }
    }
    expect(same).toBeGreaterThan(1000);
    expect(blank).toBeGreaterThan(1000);
  });
});
