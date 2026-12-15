import {
  blendRgbaPixel, clamp01, decodePng, VIDEO_FPS, type CelOverlaySpec, type Image, type PosterRgb,
} from '@sakugra/contracts';

/** Sequence assets keyed by framePaths. Supply RGBA8, PNG bytes, or an explicitly sized image. */
export type CelSequenceFrames = Readonly<Record<string, Uint8Array | Image | { readonly png: Uint8Array }>>;

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function celFrameIndex(frame: number, fps: number): number {
  return Math.floor(frame * fps / VIDEO_FPS);
}

/** First film frame on which this drawing is exposed, including at rates that do not divide 60. */
export function celSampleFrame(index: number, fps: number): number {
  return Math.ceil(index * VIDEO_FPS / fps);
}

function rgbaSize(width: number, height: number): number {
  const bytes = width * height * 4;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || !Number.isSafeInteger(bytes)) {
    throw new RangeError(`cel overlay: invalid dimensions ${width}x${height}`);
  }
  return bytes;
}

function renderSequence(
  path: string | undefined, w: number, h: number, size: number, frames: CelSequenceFrames | undefined,
): Uint8Array {
  if (path === undefined) return new Uint8Array(size);
  const asset = frames && Object.hasOwn(frames, path) ? frames[path] : undefined;
  if (!asset) throw new Error(`cel overlay: missing sequence frame ${path}`);
  const image = asset instanceof Uint8Array
    ? (PNG_SIGNATURE.every((byte, i) => asset[i] === byte) ? decodePng(asset) : { width: w, height: h, rgba: asset })
    : 'png' in asset ? decodePng(asset.png) : asset;
  if (image.width !== w || image.height !== h) {
    throw new RangeError(`cel overlay: sequence frame ${path} does not match ${w}x${h}`);
  }
  if (image.rgba.length !== size) throw new RangeError(`cel overlay: sequence frame ${path} has the wrong RGBA size`);
  return new Uint8Array(image.rgba);
}

type CelStroke = NonNullable<CelOverlaySpec['strokes']>[number];

/** Rasterize one ink mark into a reusable coverage plane so joins within a mark never double up. */
function drawStroke(rgba: Uint8Array, coverage: Uint8Array, w: number, h: number, stroke: CelStroke): void {
  const points = stroke.points;
  const last = points.length - 1;
  const closed = last === 0 || (points[0][0] === points[last][0] && points[0][1] === points[last][1]);
  const ink = Number.parseInt(stroke.colorHex, 16);
  const rgb: PosterRgb = [ink >>> 16, (ink >>> 8) & 255, ink & 255];
  const halfWidth = stroke.widthPx / 2;
  const distance = [0];
  for (let i = 1; i <= last; i++) {
    const dx = points[i][0] - points[i - 1][0];
    const dy = points[i][1] - points[i - 1][1];
    distance.push(distance[i - 1] + Math.sqrt(dx * dx + dy * dy));
  }
  const total = distance[last];
  // A closed orbit keeps an even nib. Open strokes approach full pressure then taper out.
  const radius = (along: number) => {
    if (closed || total === 0) return halfWidth;
    const t = along / total;
    return halfWidth * (0.22 + 0.78 * Math.min(t * 5, 1, (1 - t) * 2.5));
  };
  let left = w;
  let right = 0;
  let top = h;
  let bottom = 0;
  for (let i = 0; i < Math.max(1, last); i++) {
    const end = Math.min(i + 1, last);
    const [ax, ay] = points[i];
    const [bx, by] = points[end];
    const pad = halfWidth + 0.5;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - pad));
    const x1 = Math.min(w, Math.ceil(Math.max(ax, bx) + pad));
    const y1 = Math.min(h, Math.ceil(Math.max(ay, by) + pad));
    if (x0 >= x1 || y0 >= y1) continue;
    left = Math.min(left, x0);
    right = Math.max(right, x1);
    top = Math.min(top, y0);
    bottom = Math.max(bottom, y1);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const len = distance[end] - distance[i];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const px = x + 0.5 - ax;
        const py = y + 0.5 - ay;
        const t = len2 === 0 ? 0 : clamp01((px * dx + py * dy) / len2);
        const ex = px - dx * t;
        const ey = py - dy * t;
        const alpha = clamp01(radius(distance[i] + len * t) + 0.5 - Math.sqrt(ex * ex + ey * ey));
        const k = y * w + x;
        coverage[k] = Math.max(coverage[k], Math.round(alpha * 255));
      }
    }
  }
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const k = y * w + x;
      if (coverage[k] === 0) continue;
      blendRgbaPixel(rgba, k * 4, rgb, coverage[k] / 255);
      coverage[k] = 0;
    }
  }
}

/**
 * Render a screen-space cel on the 60 fps film clock. Stroke points and widths are canvas
 * pixels. Open paths make speed lines and scribbles, closed paths make rings, and single
 * points stamp circles. Layering marks builds splats whose alpha can also serve as a matte.
 * Sequence indices outside framePaths render transparent.
 */
export function renderCelOverlayFrame(
  cel: CelOverlaySpec, width: number, height: number, frame: number, sequenceFrames?: CelSequenceFrames,
): Uint8Array {
  const size = rgbaSize(width, height);
  if (!Number.isInteger(cel.fps) || cel.fps < 8 || cel.fps > 12 || !Number.isSafeInteger(frame) || frame < 0) {
    throw new RangeError('cel overlay: expected a nonnegative integer film frame and an integer cadence from 8 to 12 fps');
  }
  const index = celFrameIndex(frame, cel.fps);
  if (cel.mode === 'sequence') return renderSequence(cel.framePaths?.[index], width, height, size, sequenceFrames);

  const sample = celSampleFrame(index, cel.fps);
  const rgba = new Uint8Array(size);
  const strokes = cel.strokes?.filter(({ fromFrame, toFrame }) => sample >= fromFrame && sample <= toFrame) ?? [];
  if (strokes.length === 0) return rgba;
  const coverage = new Uint8Array(width * height);
  for (const stroke of strokes) drawStroke(rgba, coverage, width, height, stroke);
  return rgba;
}

/** Source-over composite of straight-alpha buffers, with a layer-wide opacity multiplier. */
export function compositeCelOverFrame(
  baseRgba: Uint8Array, celRgba: Uint8Array, width: number, height: number, opacity = 1,
): Uint8Array {
  const size = rgbaSize(width, height);
  if (baseRgba.length !== size || celRgba.length !== size) throw new RangeError('cel overlay: wrong RGBA buffer size');
  if (!Number.isFinite(opacity)) throw new RangeError('cel overlay: opacity must be finite');
  const out = new Uint8Array(baseRgba);
  const strength = clamp01(opacity) / 255;
  if (strength === 0) return out;
  const rgb: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < size; i += 4) {
    const alpha = celRgba[i + 3] * strength;
    if (alpha === 0) continue;
    rgb[0] = celRgba[i];
    rgb[1] = celRgba[i + 1];
    rgb[2] = celRgba[i + 2];
    blendRgbaPixel(out, i, rgb, alpha);
  }
  return out;
}
