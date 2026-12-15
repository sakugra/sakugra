import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import { CUTOUT_MODES, buildHybridProvenanceReceipt, composeHybridFrame, decodeNormalByte, type HybridPasses } from '../src/index.ts';

const W = 64, H = 48;
const px = (f: (x: number, y: number) => [number, number, number, number]) => {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) rgba.set(f(x, y), (y * W + x) * 4);
  return { width: W, height: H, rgba };
};
// A lit disc: sphere normals remapped to [0..1] bytes, beauty brighter toward the upper-left.
const inDisc = (x: number, y: number) => Math.hypot(x - 32, y - 24) < 16;
const sphere = (x: number, y: number): [number, number, number] => {
  const nx = (x - 32) / 16, ny = (y - 24) / 16, nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny));
  return [nx, ny, nz];
};
const passes: HybridPasses = {
  beauty: px((x, y) => { const v = Math.round(60 + 195 * (1 - (x + y) / (W + H))); return [v, Math.round(v * 0.9), Math.round(v * 0.8), 255]; }),
  charMask: px((x, y) => (inDisc(x, y) ? [255, 0, 0, 255] : [0, 0, 0, 255])),
  charNormal: px((x, y) => { const [a, b, c] = sphere(x, y); return [Math.round((a * 0.5 + 0.5) * 255), Math.round((b * 0.5 + 0.5) * 255), Math.round((c * 0.5 + 0.5) * 255), 255]; }),
};
const hex = (b: Uint8Array) => sha256Hex(b);

describe('hybridPassCompose', () => {
  it('is byte-exact across repeated runs', () => {
    for (const mode of CUTOUT_MODES) expect(hex(composeHybridFrame(passes, { mode, frame: 3 }))).toBe(hex(composeHybridFrame(passes, { mode, frame: 3 })));
  });

  it('decodes remapped normals to signed [-1..1]', () => {
    expect(decodeNormalByte(0)).toBe(-1);
    expect(decodeNormalByte(255)).toBe(1);
    expect(Math.abs(decodeNormalByte(128))).toBeLessThan(0.01);
  });

  it('normal sign flips the ascii/engraving result', () => {
    const flipped: HybridPasses = { ...passes, charNormal: px((x, y) => { const [a, b, c] = sphere(x, y); return [Math.round((-a * 0.5 + 0.5) * 255), Math.round((-b * 0.5 + 0.5) * 255), Math.round((c * 0.5 + 0.5) * 255), 255]; }) };
    for (const mode of ['ascii_c11', 'engraving_b06'] as const) expect(hex(composeHybridFrame(passes, { mode }))).not.toBe(hex(composeHybridFrame(flipped, { mode })));
  });

  it('all 4 modes give distinct, valid opaque RGBA', () => {
    const hashes = CUTOUT_MODES.map((mode) => {
      const out = composeHybridFrame(passes, { mode });
      expect(out.length).toBe(W * H * 4);
      for (let i = 3; i < out.length; i += 4) if (out[i] !== 255) throw new Error('alpha != 255');
      return hex(out);
    });
    expect(new Set(hashes).size).toBe(4);
  });

  it('char_hold_frames=2 freezes the cutout across a frame pair; 1 does not', () => {
    const o = { mode: 'chalk_e24', grain: 0 } as const;
    expect(hex(composeHybridFrame(passes, { ...o, frame: 4, charHoldFrames: 2 }))).toBe(hex(composeHybridFrame(passes, { ...o, frame: 5, charHoldFrames: 2 })));
    expect(hex(composeHybridFrame(passes, { ...o, frame: 6, charHoldFrames: 2 }))).not.toBe(hex(composeHybridFrame(passes, { ...o, frame: 5, charHoldFrames: 2 })));
    expect(hex(composeHybridFrame(passes, { ...o, frame: 4, charHoldFrames: 1 }))).not.toBe(hex(composeHybridFrame(passes, { ...o, frame: 5, charHoldFrames: 1 })));
  });

  it('rejects mismatched pass sizes', () => {
    expect(() => composeHybridFrame({ ...passes, charMask: { width: 8, height: 8, rgba: new Uint8Array(256) } }, { mode: 'ascii_c11' })).toThrow();
  });

  it('provenance receipt schema is zero-AI and sorted', () => {
    const r = buildHybridProvenanceReceipt({
      mode: 'ascii_c11', frames: 2, charHoldFrames: 2, outputSha256: 'ab',
      inputs: [{ name: 'z.wav', sha256: 'c', kind: 'audio_wav' }, { name: 'beauty.0001.png', sha256: 'd', kind: 'pass_png' }],
    });
    expect(r.schema).toBe('sakugra.film_provenance_receipt.v1');
    expect(r.ai_generated_pixels).toBe(0);
    expect(r.ai_generated_samples).toBe(0);
    expect(r.inputs.map((i) => i.name)).toEqual(['beauty.0001.png', 'z.wav']);
  });
});
