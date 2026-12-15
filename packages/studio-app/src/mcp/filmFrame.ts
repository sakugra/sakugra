import {
  COMPANION_ENVIRONMENT_MODES, clamp, drawGroteskTextRgba, measureGroteskText,
  paintSdfRgba, type CaptionCueSpec, type FilmDoc, type PosterRgb, type SketchDocument, type SketchStroke,
} from '@sakugra/contracts';
import { decodeFilmMedia, filmFrameMedia } from '../atelier/atelierFilmDoc.ts';
import { renderDeclarativeAlchemyFrame } from '../film/alchemyPipeline.ts';
import { renderFilmVaultSource } from '../film/filmVaultSources.ts';
import {
  applyCompanionEnvRgbTint, gradePlateForDetail, liftSketchToGbuffer, type CartridgeGbuffer,
} from '@sakugra/pixel-renderer';
import {
  FILM_INK, FILM_PAPER, renderFilmShotStyleCut, resolveFilmFrameState, type FilmFramePasses, type FilmFrameState,
} from '../film/filmTimeline.ts';
import { renderReceiptCardFrame, type ReceiptMode } from '../film/receiptCardRender.ts';
import { renderShotPeelFrame } from '../film/shotPeel.ts';
import { CEL_CANVAS, DEFAULT_FILM_SUBJECT } from './filmPlanning.ts';

export interface FilmFrameInput {
  film: FilmDoc;
  filmSha256: string;
  width: number;
  height: number;
  cartridgeIds: string[];
  alchemy?: boolean;
  media?: unknown;
  receiptMode?: ReceiptMode;
}

function sketchSource(film: FilmDoc, state: FilmFrameState, width: number, height: number): SketchDocument | null {
  const strokes: SketchStroke[] = [];
  for (const layer of film.lanes.stage?.layers ?? []) {
    if (layer.kind !== 'cel_overlay') continue;
    const kind = layer.id === 'human_sketch_silhouette' ? 'silhouette' : layer.id === 'human_sketch_crease' ? 'crease' : null;
    if (!kind) continue;
    for (const stroke of layer.cel.strokes ?? []) {
      if (state.frame < stroke.fromFrame || state.frame > stroke.toFrame) continue;
      const first = stroke.points[0], last = stroke.points.at(-1)!;
      const closed = stroke.points.length > 3 && first[0] === last[0] && first[1] === last[1];
      const points = (closed ? stroke.points.slice(0, -1) : stroke.points).map(([x, y], i) => ({
        x: x / CEL_CANVAS, y: y / CEL_CANVAS, pressure: 1, tMs: i,
      }));
      strokes.push({
        id: `film_stroke_${strokes.length}`,
        layer: kind, closed, widthPx: stroke.widthPx * Math.max(width, height) / CEL_CANVAS, points,
      });
    }
  }
  return strokes.some((stroke) => stroke.layer === 'silhouette')
    ? { width, height, guideMode: 'none', craftAssist: 0, symmetryX: false, strokes }
    : null;
}

function renderPasses(input: FilmFrameInput, state: FilmFrameState): { g: CartridgeGbuffer; passes: FilmFramePasses } {
  const { film, width, height } = input;
  const sketch = sketchSource(film, state, width, height);
  let g: CartridgeGbuffer;
  if (sketch) {
    const lifted = liftSketchToGbuffer(sketch);
    g = { ...lifted, shadowMask: lifted.shadowMask.map((value) => 255 - value) };
  } else {
    const cast = state.shot.subject?.castRef ?? DEFAULT_FILM_SUBJECT;
    const source = renderFilmVaultSource(cast, state, width, height);
    if (!source) throw new Error(`Unsupported film cast "${cast}"`);
    g = source;
  }
  const pixels = width * height;
  const normals = g.normalRgba ?? new Uint8Array(pixels * 4);
  if (!g.normalRgba) {
    for (let i = 0; i < pixels; i++) normals.set([128, 128, 255, g.diffuseRgba[i * 4 + 3]], i * 4);
  }
  return {
    g,
    passes: {
      width, height, baseToneRgba: g.diffuseRgba, normalRgba: normals,
      partIds: g.partIds ?? new Uint8Array(pixels), shadowMask: g.shadowMask ?? new Uint8Array(pixels).fill(255),
      depth: g.depth,
    },
  };
}

function color(hex: string | undefined, fallback: PosterRgb): PosterRgb {
  return hex ? [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)] : fallback;
}

function drawCaption(rgba: Uint8Array, width: number, height: number, cue: CaptionCueSpec, index: number): void {
  const line = cue.text.replace(/\s+/g, ' ').trim();
  if (!line) return;
  let cap = Math.max(6, Math.round(Math.min(width, height) * 0.052));
  cap *= Math.min(1, width * 0.86 / measureGroteskText(line, { capHeightPx: cap }).widthPx);
  const textWidth = measureGroteskText(line, { capHeightPx: cap }).widthPx;
  const x = (width - textWidth) / 2;
  const margin = height * 0.08;
  const y = cue.position === 'top' ? margin + index * cap * 1.7
    : cue.position === 'center' ? (height - cap) / 2 + index * cap * 1.7
      : height - cap - margin - index * cap * 1.7;
  const pad = Math.max(2, cap * 0.28);
  paintSdfRgba(rgba, width, height, x - pad, y - pad, x + textWidth + pad, y + cap + pad,
    (px, py) => Math.max(x - pad - px, px - x - textWidth - pad, y - pad - py, py - y - cap - pad),
    color(cue.bgHex, FILM_PAPER), 0.94);
  drawGroteskTextRgba(rgba, width, height, x, y, line, color(cue.colorHex, FILM_INK), { capHeightPx: cap });
}

function drawSketchGuides(rgba: Uint8Array, input: FilmFrameInput, frame: number): void {
  const { width, height } = input;
  for (const layer of input.film.lanes.stage?.layers ?? []) {
    if (layer.kind !== 'cel_overlay' || /^human_sketch_(silhouette|crease)$/.test(layer.id)) continue;
    if (frame < (layer.fromFrame ?? 0) || frame > (layer.toFrame ?? Infinity)) continue;
    for (const stroke of layer.cel.strokes ?? []) {
      if (frame < stroke.fromFrame || frame > stroke.toFrame) continue;
      const points = stroke.points.map(([x, y]) => [x * width / CEL_CANVAS, y * height / CEL_CANVAS]);
      const r = Math.max(0.5, stroke.widthPx * Math.min(width, height) / (2 * CEL_CANVAS));
      const ink = color(stroke.colorHex, FILM_INK);
      for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i];
        const [bx, by] = points[i + 1] ?? [ax, ay];
        const dx = bx - ax, dy = by - ay, length2 = dx * dx + dy * dy;
        paintSdfRgba(rgba, width, height, Math.min(ax, bx) - r - 1, Math.min(ay, by) - r - 1,
          Math.max(ax, bx) + r + 1, Math.max(ay, by) + r + 1, (x, y) => {
            const t = length2 === 0 ? 0 : clamp(((x - ax) * dx + (y - ay) * dy) / length2, 0, 1);
            return Math.hypot(x - ax - t * dx, y - ay - t * dy) - r;
          }, ink);
      }
    }
  }
}

function filmGrade(ref: string | undefined) {
  if (!ref?.startsWith('sakugra:atelier-grade?')) return {};
  const params = new URLSearchParams(ref.slice(ref.indexOf('?') + 1));
  const bounded = (key: string, fallback: number) => {
    const value = Number(params.get(key) ?? fallback);
    return Number.isFinite(value) ? clamp(value, 0, 100) : fallback;
  };
  return {
    detail: bounded('detail', 55),
    grit: bounded('grit', 0),
    environment: COMPANION_ENVIRONMENT_MODES.find((mode) => mode === params.get('environment')),
    warmFlare: params.get('warmFlare') === '1',
  };
}

function finishLook(rgba: Uint8Array, parts: ArrayLike<number>, width: number, height: number, look: ReturnType<typeof filmGrade>): void {
  if (!look.environment && !look.grit && !look.warmFlare) return;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x, o = i * 4;
      const rgb: PosterRgb = [rgba[o], rgba[o + 1], rgba[o + 2]];
      const lightness = (rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722) / 255;
      const tinted = look.environment ? applyCompanionEnvRgbTint(rgb, parts[i] !== 0, look.environment, y / height, lightness) : rgb;
      const grain = (((Math.imul(i ^ 0x39, 16777619) >>> 16) & 255) / 255 - 0.5) * (look.grit ?? 0) * 0.4;
      const flare = look.warmFlare ? Math.max(0, 1 - Math.hypot((x - width) / width, y / height) * 1.4) : 0;
      for (let c = 0; c < 3; c++) rgba[o + c] = Math.round(clamp(tinted[c] + flare * [96, 44, 4][c] + grain, 0, 255));
    }
  }
}

const decodedFilmMedia = new WeakMap<FilmFrameInput, ReturnType<typeof decodeFilmMedia>>();

function renderAlchemyTimelineFrame(input: FilmFrameInput, frame: number): { rgba: Uint8Array } {
  const { film, width, height } = input;
  let media = decodedFilmMedia.get(input);
  if (!media) {
    media = decodeFilmMedia(film, input.media);
    decodedFilmMedia.set(input, media);
  }
  const scale = film.lanes.stage?.processProof4Panel ? 2 : 1;
  const { options, missingMedia } = filmFrameMedia(film, frame, { width: width / scale, height: height / scale }, media);
  if (missingMedia.length) throw new Error(`Missing media at frame ${frame}: ${missingMedia.join(', ')}`);
  return renderDeclarativeAlchemyFrame(film, frame, { ...options, ...(input.receiptMode ? { receiptMode: input.receiptMode } : {}) });
}

export function renderTimelineFrame(input: FilmFrameInput, frame: number): { rgba: Uint8Array } {
  if (input.alchemy) return renderAlchemyTimelineFrame(input, frame);
  const { film, filmSha256, width, height, cartridgeIds } = input;
  const state = resolveFilmFrameState(film, frame);
  if (state.receiptCard) {
    const card = renderReceiptCardFrame({
      spec: state.receiptCard, width, height, frame, proofDigest: filmSha256, cartridgeIds, title: film.header.title,
      ...(input.receiptMode ? { receiptMode: input.receiptMode } : {}),
    });
    return { rgba: card.image.rgba };
  }
  const { g, passes } = renderPasses(input, state);
  const look = filmGrade(film.lanes.comp.grade);
  const styled = renderFilmShotStyleCut({
    source: g, ...state, apply: { ground: true, grid: false, ...(look.detail === undefined ? {} : { detail: look.detail, upscale2x: false }) },
  }).image;
  const styledRgba = look.detail === undefined ? styled.rgba : gradePlateForDetail(styled, look.detail).rgba;
  finishLook(styledRgba, passes.partIds, width, height, look);
  const rgba = state.peel
    ? renderShotPeelFrame({ ...passes, cartridgeRgba: styledRgba }, state.peel.spec, frame).rgba
    : styledRgba;
  drawSketchGuides(rgba, input, frame);
  state.captions.forEach((caption, index) => drawCaption(rgba, width, height, caption, index));
  return { rgba };
}
