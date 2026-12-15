/**
 * B3: face-scan retargeting aligns on every sculpted portrait preset, not just the default.
 * Writes a deterministic proof plate (renderer pixels only) to out/_proofs/facescan_multichar_b3.png.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { encodePng } from '@sakugra/contracts';
import { canonicalFaceLandmarks, landmarksFromMediaPipe, type PortraitHeadPreset } from '@sakugra/pixel-renderer';
import { PORTRAIT_PRESETS, portraitOf } from '../src/adapters/portrait.ts';
import { faceAnchors, presetRestLandmarks, retargetFaceScan } from '../src/ui/faceScanRetarget.ts';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const ASPECT = 640 / 480;

/** Pose a y-up face into raw tracker form (image fractions, y down) with roll, scale, offset and optional selfie mirror. */
function toTracker(lm: ArrayLike<number>, o: { roll: number; s: number; cx: number; cy: number; mirror?: boolean }): Float32Array {
  const c = Math.cos(o.roll), sn = Math.sin(o.roll), out = new Float32Array(468 * 3);
  for (let i = 0; i < 468; i++) {
    const x = (o.mirror ? -1 : 1) * lm[i * 3], y = lm[i * 3 + 1], z = lm[i * 3 + 2];
    out[i * 3] = (o.cx + o.s * (x * c - y * sn)) / ASPECT;
    out[i * 3 + 1] = o.cy - o.s * (x * sn + y * c);
    out[i * 3 + 2] = -(o.s * z) / ASPECT;
  }
  return out;
}

const anchorErr = (a: ArrayLike<number>, b: ArrayLike<number>): number => {
  const A = faceAnchors(a), B = faceAnchors(b);
  let e = 0;
  for (const k of ['left', 'right', 'chin'] as const) for (let j = 0; j < 2; j++) e = Math.max(e, Math.abs(A[k][j] - B[k][j]));
  return e;
};

const mask = (rgba: Uint8Array): Uint8Array => { const m = new Uint8Array(rgba.length / 4); for (let i = 0; i < m.length; i++) m[i] = rgba[i * 4 + 3] > 0 ? 1 : 0; return m; };
const iou = (a: Uint8Array, b: Uint8Array): number => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { i += a[k] & b[k]; u += a[k] | b[k]; } return u ? i / u : 0; };
/** Rows between the first and last opaque row that hold no opaque texel: a floating-head gap. */
const gapRows = (m: Uint8Array, w: number): number => {
  const rows: number[] = [];
  for (let y = 0; y < m.length / w; y++) { let s = 0; for (let x = 0; x < w; x++) s += m[y * w + x]; rows.push(s); }
  const first = rows.findIndex((s) => s > 0), last = rows.length - 1 - [...rows].reverse().findIndex((s) => s > 0);
  return rows.slice(first, last + 1).filter((s) => s === 0).length;
};

// A "person" whose face is not the preset's: smith's wide square face, rolled 8 degrees, small and off-centre in a 4:3 frame.
const PERSON = canonicalFaceLandmarks({ preset: 'smith' });
const SCAN = toTracker(PERSON, { roll: 0.14, s: 0.17, cx: 0.78, cy: 0.42 });
const CHARACTERS: PortraitHeadPreset[] = ['hero_child', 'hero_youth', 'hero_vagabond', 'sage_human', 'water_wraith'];

describe('B3 multi-character face-scan retarget', () => {
  it('covers >= 3 presets that exist', () => {
    for (const p of CHARACTERS) expect(PORTRAIT_PRESETS).toContain(p);
    expect(new Set(CHARACTERS).size).toBeGreaterThanOrEqual(3);
  });

  it('a neutral rest scan of each preset (rolled, scaled, mirrored) maps back onto that preset exactly', () => {
    for (const p of PORTRAIT_PRESETS) {
      const rest = presetRestLandmarks(p);
      for (const mirror of [false, true]) {
        const lm = landmarksFromMediaPipe(toPts(retargetFaceScan(toTracker(rest, { roll: -0.2, s: 0.3, cx: 0.6, cy: 0.5, mirror }), ASPECT, p)), 1);
        let e = 0;
        for (let i = 0; i < lm.length; i++) e = Math.max(e, Math.abs(lm[i] - rest[i]));
        expect(e, `${p} mirror=${mirror}`).toBeLessThan(1e-4);
      }
    }
  });

  it('pins eyes and chin of a foreign face to every preset socket; raw points drift off it', () => {
    for (const p of PORTRAIT_PRESETS) {
      const rest = presetRestLandmarks(p);
      expect(anchorErr(landmarksFromMediaPipe(toPts(retargetFaceScan(SCAN, ASPECT, p)), 1), rest), p).toBeLessThan(1e-4);
      expect(anchorErr(landmarksFromMediaPipe(toPts(SCAN), ASPECT), rest), `${p} raw`).toBeGreaterThan(0.3);
    }
  });

  it('is deterministic and validates its input', () => {
    expect(Buffer.from(retargetFaceScan(SCAN, ASPECT, 'scout').buffer).equals(Buffer.from(retargetFaceScan(SCAN, ASPECT, 'scout').buffer))).toBe(true);
    expect(() => retargetFaceScan(SCAN.subarray(0, 300), ASPECT, 'scout')).toThrow(/468 landmarks/);
    expect(() => retargetFaceScan(SCAN, 0, 'scout')).toThrow(/aspect/);
    expect(() => retargetFaceScan(new Float32Array(468 * 3), 1, 'scout')).toThrow(/eye separation/);
  });

  it('renders head-on-neck with no gap on >= 3 characters, aligned to the sculpt and distinct per character; writes the proof plate', () => {
    const W = 160, cells: Uint8Array[] = [], masks: Uint8Array[] = [];
    for (const p of CHARACTERS) {
      const sculpt = portraitOf({ preset: p }).rgba;
      const fixed = portraitOf({ preset: p, points: retargetFaceScan(SCAN, ASPECT, p), aspect: 1 });
      const raw = portraitOf({ preset: p, points: SCAN, aspect: ASPECT }).rgba;
      expect(fixed.source).toBe('capture');
      const ms = mask(sculpt), mf = mask(fixed.rgba), mr = mask(raw);
      expect(mf.reduce((a, b) => a + b, 0), p).toBeGreaterThan(W * W * 0.2);
      expect(gapRows(mf, W), `${p} gap rows`).toBe(0);
      expect(iou(mf, ms), `${p} fixed vs sculpt`).toBeGreaterThan(0.9);
      expect(iou(mf, ms), `${p} fixed beats raw`).toBeGreaterThan(iou(mr, ms) + 0.05);
      cells.push(sculpt, fixed.rgba, raw);
      masks.push(mf);
    }
    for (let i = 0; i < masks.length; i++) for (let j = i + 1; j < masks.length; j++) expect(iou(masks[i], masks[j]), `${CHARACTERS[i]} vs ${CHARACTERS[j]}`).toBeLessThan(0.995);

    // Plate: one column per character; rows = preset sculpt, retargeted scan, raw scan (the old drift).
    const cols = CHARACTERS.length, pw = cols * W, ph = 3 * W, plate = new Uint8Array(pw * ph * 4);
    for (let i = 0; i < pw * ph; i++) plate.set([20, 18, 16, 255], i * 4);
    cells.forEach((c, k) => {
      const ox = Math.floor(k / 3) * W, oy = (k % 3) * W;
      for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const s = (y * W + x) * 4; if (c[s + 3] > 0) plate.set(c.subarray(s, s + 4), ((oy + y) * pw + ox + x) * 4); }
    });
    const dir = join(ROOT, 'out', '_proofs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'facescan_multichar_b3.png'), encodePng(pw, ph, plate));
  });
});

function toPts(f: Float32Array): { x: number; y: number; z: number }[] {
  const o: { x: number; y: number; z: number }[] = [];
  for (let i = 0; i < 468; i++) o.push({ x: f[i * 3], y: f[i * 3 + 1], z: f[i * 3 + 2] });
  return o;
}
