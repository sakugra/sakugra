/**
 * Pre-bake preflight: render six evenly spaced frames, tile them into a 3x2 contact sheet PNG and report framing
 * telemetry (`areaPct`, `negativeSpacePct`, `clipped`) so a bad composition is caught before the full encode.
 */
import { encodePng, type Image } from '@sakugra/contracts';
import { GATE10_MIN_NEGATIVE_SPACE_PCT, computeSubjectMaskedNegativeSpacePct } from '../mcp/readabilityGate.ts';

export const PREFLIGHT_FRAME_COUNT = 6;
const COLS = 3;
const ROWS = 2;
const BG_TOLERANCE_RGB = 24;
/** Fraction of edge pixels that may differ from the background before the frame counts as clipped. */
const CLIP_EDGE_FRACTION = 0.01;

export interface PreflightFrameTelemetry {
  frame: number;
  /** Percent of the frame covered by something other than the background. */
  areaPct: number;
  /** Subject-masked bare-background percent (Gate 10 definition). */
  negativeSpacePct: number;
  /** The subject touches the frame edge. */
  clipped: boolean;
}

export interface ExportPreflightReport {
  pass: boolean;
  frames: PreflightFrameTelemetry[];
  /** Worst case across the six frames: max coverage, min negative space, any clipped. */
  areaPct: number;
  negativeSpacePct: number;
  clipped: boolean;
  sheet: { png: Uint8Array; width: number; height: number };
}

export interface ExportPreflightOptions {
  durationFrames: number;
  width: number;
  height: number;
  bgHex: string;
  renderFrame: (frame: number) => Image | { width: number; height: number; rgba: Uint8Array };
  /** Contact-sheet cell width in pixels (default 270; height follows the aspect ratio). */
  cellWidth?: number;
  minNegativeSpacePct?: number;
}

/** Six frames at the centres of six equal slices of the timeline. */
export function preflightFrames(durationFrames: number): number[] {
  if (!Number.isInteger(durationFrames) || durationFrames < 1) throw new RangeError('durationFrames must be a positive integer');
  return Array.from({ length: PREFLIGHT_FRAME_COUNT }, (_, k) => Math.min(durationFrames - 1, Math.floor(((k + 0.5) * durationFrames) / PREFLIGHT_FRAME_COUNT)));
}

function parseHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new RangeError(`bgHex must be a 6-digit hex colour, got ${hex}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function edgeClipped(width: number, height: number, rgba: Uint8Array, bg: [number, number, number]): boolean {
  let off = 0, total = 0;
  const check = (x: number, y: number) => {
    const o = (y * width + x) * 4;
    total++;
    if (Math.abs(rgba[o] - bg[0]) > BG_TOLERANCE_RGB || Math.abs(rgba[o + 1] - bg[1]) > BG_TOLERANCE_RGB || Math.abs(rgba[o + 2] - bg[2]) > BG_TOLERANCE_RGB) off++;
  };
  for (let x = 0; x < width; x++) { check(x, 0); check(x, height - 1); }
  for (let y = 1; y < height - 1; y++) { check(0, y); check(width - 1, y); }
  return total > 0 && off / total > CLIP_EDGE_FRACTION;
}

/** Box-average downscale of an RGBA frame into a cell of the sheet. */
function blitScaled(src: Uint8Array, sw: number, sh: number, dst: Uint8Array, dw: number, dx: number, dy: number, cw: number, ch: number): void {
  for (let y = 0; y < ch; y++) {
    const y0 = Math.floor((y * sh) / ch), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * sh) / ch));
    for (let x = 0; x < cw; x++) {
      const x0 = Math.floor((x * sw) / cw), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * sw) / cw));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const o = (yy * sw + xx) * 4;
          r += src[o]; g += src[o + 1]; b += src[o + 2]; n++;
        }
      }
      const d = ((dy + y) * dw + dx + x) * 4;
      dst[d] = Math.round(r / n); dst[d + 1] = Math.round(g / n); dst[d + 2] = Math.round(b / n); dst[d + 3] = 255;
    }
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function runExportPreflight(o: ExportPreflightOptions): ExportPreflightReport {
  const bg = parseHex(o.bgHex);
  const minNeg = o.minNegativeSpacePct ?? GATE10_MIN_NEGATIVE_SPACE_PCT;
  const cw = o.cellWidth ?? 270;
  const ch = Math.max(1, Math.round((cw * o.height) / o.width));
  const sheetW = cw * COLS, sheetH = ch * ROWS;
  const sheet = new Uint8Array(sheetW * sheetH * 4);
  const frames: PreflightFrameTelemetry[] = [];
  preflightFrames(o.durationFrames).forEach((frame, k) => {
    const img = o.renderFrame(frame);
    if (img.width !== o.width || img.height !== o.height || img.rgba.length !== o.width * o.height * 4) {
      throw new Error(`preflight frame ${frame} is ${img.width}x${img.height}, expected ${o.width}x${o.height}`);
    }
    const neg = computeSubjectMaskedNegativeSpacePct({ width: o.width, height: o.height, rgba: img.rgba, bgHex: o.bgHex, bgToleranceRgb: BG_TOLERANCE_RGB });
    frames.push({
      frame,
      areaPct: round2(100 - neg.naiveColorNegativeSpacePct),
      negativeSpacePct: neg.subjectMaskedNegativeSpacePct,
      clipped: edgeClipped(o.width, o.height, img.rgba, bg),
    });
    blitScaled(img.rgba, o.width, o.height, sheet, sheetW, (k % COLS) * cw, Math.floor(k / COLS) * ch, cw, ch);
  });
  const areaPct = Math.max(...frames.map((f) => f.areaPct));
  const negativeSpacePct = Math.min(...frames.map((f) => f.negativeSpacePct));
  const clipped = frames.some((f) => f.clipped);
  return {
    pass: negativeSpacePct >= minNeg && !clipped,
    frames, areaPct, negativeSpacePct, clipped,
    sheet: { png: encodePng(sheetW, sheetH, sheet), width: sheetW, height: sheetH },
  };
}
