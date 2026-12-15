/**
 * P1-8: sprite-sheet seam / orphan-island / border-clip audit.
 */
import { describe, expect, it } from 'vitest';
import { auditSpriteSheetSeamAndClip, renderSheet } from '../src/index.ts';
import { capsuleWalk, walkJob } from './scenes.ts';

const C = 16;
const COLS = 3;
const ROWS = 2;
const SW = C * COLS;
const SH = C * ROWS;

function sheet(): { rgba: Uint8Array; part: Uint16Array; box: (col: number, row: number, x0: number, y0: number, x1: number, y1: number, part?: number, alpha?: number) => void } {
  const rgba = new Uint8Array(SW * SH * 4);
  const part = new Uint16Array(SW * SH);
  const box = (col: number, row: number, x0: number, y0: number, x1: number, y1: number, p = 1, alpha = 255): void => {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const k = (row * C + y) * SW + col * C + x;
        rgba[k * 4 + 3] = alpha;
        part[k] = p;
      }
    }
  };
  return { rgba, part, box };
}

describe('auditSpriteSheetSeamAndClip', () => {
  const s = sheet();
  s.box(0, 0, 5, 5, 10, 10); // clean
  s.box(1, 0, 8, 4, 15, 10); // touches the right border
  s.box(2, 0, 4, 4, 9, 9); // body ...
  s.box(2, 0, 13, 2, 13, 2); // ... plus a 1-texel orphan
  s.box(0, 1, 4, 3, 11, 6); // upper half
  s.box(0, 1, 4, 8, 11, 11); // lower half, row 7 empty: a cut seam
  // (1, 1) stays empty.
  s.box(2, 1, 6, 2, 9, 4, 9); // head (part 9)
  s.box(2, 1, 5, 6, 10, 12, 1); // torso (part 1), row 5 empty between head and torso

  it('flags border clips, orphan micro-islands and cut rows per cell', () => {
    const r = auditSpriteSheetSeamAndClip(s.rgba, SW, SH, C, C);
    expect([r.cols, r.rows, r.cells.length]).toEqual([3, 2, 6]);
    const cell = (col: number, row: number) => r.cells.find((c) => c.col === col && c.row === row)!;
    expect(cell(0, 0)).toMatchObject({ ok: true, islands: 1, opaquePx: 36, cutRows: 0, orphanIslands: 0, clip: { top: 0, bottom: 0, left: 0, right: 0 } });
    expect(cell(1, 0)).toMatchObject({ ok: false, islands: 1, clip: { right: 7, left: 0, top: 0, bottom: 0 } });
    expect(cell(2, 0)).toMatchObject({ ok: false, islands: 2, orphanIslands: 1, orphanPx: 1, cutRows: 0 });
    expect(cell(0, 1)).toMatchObject({ ok: false, islands: 2, orphanIslands: 0, cutRows: 1 });
    expect(cell(1, 1)).toMatchObject({ ok: true, islands: 0, opaquePx: 0, cutRows: 0 });
    expect(cell(2, 1)).toMatchObject({ ok: false, cutRows: 1, islands: 2 });
    expect(r.failing.map((c) => [c.col, c.row])).toEqual([[1, 0], [2, 0], [0, 1], [2, 1]]);
    expect(r.ok).toBe(false);
  });

  it('torsoParts limits the cut-seam span to the torso; minIslandPx and alphaThreshold tune what counts', () => {
    const torso = auditSpriteSheetSeamAndClip(s.rgba, SW, SH, C, C, { partIds: s.part, torsoParts: [1] });
    expect(torso.cells.find((c) => c.col === 2 && c.row === 1)).toMatchObject({ ok: true, cutRows: 0 });
    // A speck that is no longer an orphan joins the figure, so the empty row between it and the body reads as a cut.
    expect(auditSpriteSheetSeamAndClip(s.rgba, SW, SH, C, C, { minIslandPx: 1 }).cells[2]).toMatchObject({ ok: false, orphanIslands: 0, cutRows: 1 });
    const faint = sheet();
    faint.box(0, 0, 5, 5, 10, 10);
    faint.box(0, 0, 13, 13, 13, 13, 1, 10); // near-transparent speck
    expect(auditSpriteSheetSeamAndClip(faint.rgba, SW, SH, C, C).ok).toBe(false);
    expect(auditSpriteSheetSeamAndClip(faint.rgba, SW, SH, C, C, { alphaThreshold: 10 }).ok).toBe(true);
  });

  it('rejects malformed sheets', () => {
    expect(() => auditSpriteSheetSeamAndClip(s.rgba, SW, SH, 15, C)).toThrow(/whole grid/);
    expect(() => auditSpriteSheetSeamAndClip(s.rgba.subarray(4), SW, SH, C, C)).toThrow(/bytes/);
    expect(() => auditSpriteSheetSeamAndClip(s.rgba, SW, SH, C, C, { partIds: new Uint8Array(3) })).toThrow(/partIds size/);
    expect(() => auditSpriteSheetSeamAndClip(s.rgba, SW, SH, C, C, { torsoParts: [1] })).toThrow(/needs partIds/);
  });

  it('a real 3D-rendered walk sheet audits clean', () => {
    const sh = renderSheet(walkJob(capsuleWalk(4)));
    const cw = sh.cells[0][0].w;
    const ch = sh.cells[0][0].h;
    const r = auditSpriteSheetSeamAndClip(sh.diffuseRgba, sh.width, sh.height, cw, ch);
    expect(r.cells.length).toBe(sh.cells.length * sh.cells[0].length);
    expect(r.cells.every((c) => c.islands >= 1)).toBe(true);
    expect(r.failing).toEqual([]);
  });
});
