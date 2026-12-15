import {
  canonicalJson, createProvenanceReceipt, decodePng, encodePng, hashFilm, sha256Hex, VIDEO_FPS, type FilmDoc, type Image,
} from '@sakugra/contracts';
import type { DecodedPlateSource } from '@sakugra/pixel-renderer';
import { parseGlbMesh, parseObjMesh, type ImportedMesh } from '@sakugra/rig-core';
import { hasFilmSubjectAsset, renderDeclarativeAlchemyFrame, type DeclarativeAlchemyOptions } from '../film/alchemyPipeline.ts';
import { celFrameIndex } from '../film/celOverlayLane.ts';
import { createStarterFilmDoc, validateFilmDoc } from '../ui/filmDocModel.ts';
import type { FilmPreviewMedia } from '../ui/filmDocMedia.ts';

export const FILM_DOC_API = '/api/film-doc';
export const FILM_DOC_MAX_BODY = 16 * 1024 * 1024;

type FilmWorkspace = { filmDoc: FilmDoc; filmSha256: string; media?: FilmPreviewMedia };
function workspace(filmDoc: FilmDoc, media?: FilmPreviewMedia): FilmWorkspace {
  return { filmDoc: JSON.parse(canonicalJson(filmDoc)), filmSha256: hashFilm(filmDoc), media };
}

export function createAtelierFilmDocStore() {
  let saved: FilmWorkspace | undefined;
  return {
    read: () => saved ?? workspace(createStarterFilmDoc()),
    write(filmDoc: FilmDoc, media?: FilmPreviewMedia) {
      if (media !== undefined) decodeFilmMedia(filmDoc, media);
      saved = workspace(filmDoc, media);
      return saved;
    },
  };
}

const size = { '16:9': [320, 180], '9:16': [180, 320], '1:1': [256, 256] } as const;
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
function record(value: unknown): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error('Film media must be a JSON object');
  return value;
}
const get = (obj: Record<string, unknown>, key: string): unknown => Object.hasOwn(obj, key) ? obj[key] : undefined;

export function decodeFilmMedia(film: FilmDoc, input: unknown) {
  const media = record(input);
  const photos = record(media.photos);
  const videos = record(media.videos);
  const cels = record(media.cels);
  const meshes = record(media.meshes);
  let decodedPixels = 0;
  const decodeBytes = (input: unknown): Buffer => {
    if (typeof input !== 'string' || input.length === 0 || input.length > FILM_DOC_MAX_BODY
      || input.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(input)) throw new Error('Film media requires base64 bytes');
    return Buffer.from(input, 'base64');
  };
  const decode = (input: unknown, digest?: string): Image => {
    const bytes = decodeBytes(input);
    if (digest && sha256Hex(bytes) !== digest) throw new Error('Photo source SHA-256 does not match FilmDoc');
    const image = decodePng(bytes, Math.min(4_194_304, 25_165_824 - decodedPixels));
    decodedPixels += image.width * image.height;
    return image;
  };
  const platesByLayerId: Record<string, DecodedPlateSource> = Object.create(null);
  const videoFrames = new Map<string, Map<number, Image>>();
  const sequence = new Map<string, Image>();
  for (const layer of film.lanes.stage?.layers ?? []) {
    if (layer.kind === 'photo_plate') {
      const source = get(photos, layer.id);
      if (source === undefined) continue;
      const { inputSha256 } = layer.plate;
      const image = decode(source, inputSha256);
      checkPlateSize(layer.plate, image);
      platesByLayerId[layer.id] = { ...image, kind: layer.kind, inputSha256, ai_generated_pixels: 0 };
    }
    if (layer.kind === 'video_plate') {
      const source = get(videos, layer.id);
      if (source === undefined) continue;
      if (!isRecord(source) || source.inputSha256 !== layer.plate.inputSha256 || source.ai_generated_pixels !== 0) {
        throw new Error(`Video ${layer.id} requires the matching source SHA-256 and zero-AI attestation`);
      }
      const frames = new Map<number, Image>();
      let dimensions: Pick<Image, 'width' | 'height'> | undefined;
      for (const [key, data] of Object.entries(record(source.frames))) {
        const frame = Number(key);
        if (!/^(0|[1-9][0-9]*)$/.test(key) || !Number.isSafeInteger(frame)) throw new Error('Video frame keys must be nonnegative integers');
        const image = decode(data);
        checkPlateSize(layer.plate, image);
        if (dimensions) checkPlateSize(dimensions, image);
        else dimensions = { width: image.width, height: image.height };
        frames.set(frame, image);
      }
      if (dimensions) {
        videoFrames.set(layer.id, frames);
        platesByLayerId[layer.id] = { ...dimensions, kind: layer.kind, inputSha256: layer.plate.inputSha256,
          ai_generated_pixels: 0, frameAt: (frame) => frames.get(frame)?.rgba };
      }
    }
    if (layer.kind === 'cel_overlay' && layer.cel.mode === 'sequence') {
      for (const path of layer.cel.framePaths ?? []) {
        if (!sequence.has(path) && Object.hasOwn(cels, path)) sequence.set(path, decode(cels[path]));
      }
    }
  }
  const meshesByPath = new Map<string, { mesh: ImportedMesh; sha256: string }>();
  const subjects = [...(film.lanes.stage?.layers.flatMap((layer) => layer.kind === 'mesh_cartridge' ? [layer.subject] : []) ?? []),
    ...film.lanes.shots.flatMap((shot) => shot.subject ? [shot.subject] : [])];
  for (const subject of subjects) {
    if (subject.kind !== 'mesh_import' || !subject.meshPath || meshesByPath.has(subject.meshPath)) continue;
    const data = get(meshes, subject.meshPath);
    if (data === undefined) continue;
    const bytes = decodeBytes(data);
    const options = { maxTriangles: 100_000 };
    const mesh = /\.obj$/i.test(subject.meshPath) ? parseObjMesh(bytes.toString('utf8'), options) : parseGlbMesh(bytes, options);
    meshesByPath.set(subject.meshPath, { mesh, sha256: sha256Hex(bytes) });
  }
  return { platesByLayerId, videoFrames, sequence, meshesByPath };
}

function checkPlateSize(expected: { width?: number; height?: number }, actual: Image): void {
  if ((expected.width !== undefined && expected.width !== actual.width) || (expected.height !== undefined && expected.height !== actual.height)) {
    throw new Error('Plate dimensions differ from FilmDoc or the first video frame');
  }
}

function fitCel(source: Image, width: number, height: number): Image {
  if (source.width === width && source.height === height) return source;
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const sy = Math.floor(y * source.height / height);
    for (let x = 0; x < width; x++) {
      const start = (sy * source.width + Math.floor(x * source.width / width)) * 4;
      rgba.set(source.rgba.subarray(start, start + 4), (y * width + x) * 4);
    }
  }
  return { width, height, rgba };
}

type DecodedFilmMedia = ReturnType<typeof decodeFilmMedia>;

/** Reuses decoded inputs across frames and resizes only the cel exposure used by the current frame. */
export function filmFrameMedia(film: FilmDoc, frame: number, opts: DeclarativeAlchemyOptions, decoded: DecodedFilmMedia) {
  const missingMedia: string[] = [];
  const sequenceFrames: Record<string, Image> = Object.create(null);
  for (const layer of film.lanes.stage?.layers ?? []) {
    if (frame < (layer.fromFrame ?? 0) || frame > (layer.toFrame ?? Infinity) || layer.transform.visible === false) continue;
    if (layer.kind === 'mesh_cartridge' && !hasFilmSubjectAsset(layer.subject, decoded.meshesByPath)) missingMedia.push(layer.id);
    if (layer.kind === 'photo_plate' && !Object.hasOwn(decoded.platesByLayerId, layer.id)) missingMedia.push(layer.id);
    if (layer.kind === 'video_plate') {
      const index = (layer.plate.startFrame ?? 0) + Math.floor((frame - (layer.fromFrame ?? 0)) * (layer.plate.fps ?? VIDEO_FPS) / VIDEO_FPS);
      if (!decoded.videoFrames.get(layer.id)?.has(index)) missingMedia.push(layer.id);
    }
    if (layer.kind === 'cel_overlay' && layer.cel.mode === 'sequence') {
      const path = layer.cel.framePaths?.[celFrameIndex(frame, layer.cel.fps)];
      if (path === undefined || Object.hasOwn(sequenceFrames, path)) continue;
      const image = decoded.sequence.get(path);
      if (image) sequenceFrames[path] = fitCel(image, opts.width, opts.height);
      else {
        missingMedia.push(layer.id);
        sequenceFrames[path] = { width: opts.width, height: opts.height, rgba: new Uint8Array(opts.width * opts.height * 4) };
      }
    }
  }
  if (!film.lanes.stage) {
    const subject = film.lanes.shots.find((shot) => frame >= shot.fromFrame && frame <= shot.toFrame)?.subject;
    if (subject && !hasFilmSubjectAsset(subject, decoded.meshesByPath)) missingMedia.push('shot_subject');
  }
  return { missingMedia, options: { ...opts, sequenceFrames, platesByLayerId: decoded.platesByLayerId, meshesByPath: decoded.meshesByPath } };
}

function integer(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export function filmDocBody(body: Record<string, unknown>): FilmDoc {
  return validateFilmDoc(Object.hasOwn(body, 'filmDoc') ? body.filmDoc : body);
}

export function previewFilmDoc(body: Record<string, unknown>, saved: FilmWorkspace) {
  const film = body.filmDoc === undefined ? saved.filmDoc : filmDocBody(body);
  const frame = integer(body.frame ?? 0, 'frame', 0, film.header.durationFrames - 1);
  const dimensions = size[film.header.aspect];
  const opts = {
    width: integer(body.width ?? dimensions[0], 'width', 8, 640),
    height: integer(body.height ?? dimensions[1], 'height', 8, 640),
    allowMissingSubjects: true,
  };
  const decoded = decodeFilmMedia(film, body.media ?? (body.filmDoc === undefined ? saved.media : undefined));
  const { options, missingMedia } = filmFrameMedia(film, frame, opts, decoded);
  const { width, height, rgba, state } = renderDeclarativeAlchemyFrame(film, frame, options);
  const png = encodePng(width, height, rgba);
  const filmSha256 = hashFilm(film);
  const sha256 = sha256Hex(png);
  const receipt = createProvenanceReceipt({
    bundleId: `${film.header.slug}-frame-${frame}`, seed: 0, styleCartridges: [state.cartridgeId],
    kernels: ['film-alchemy'], computeMode: 'cpu_exact', renderBackend: 'film-alchemy',
    assets: [{ path: 'film-preview.png', format: 'png', bytes: png.length, sha256, dimensions: [width, height] }],
  });
  return { frame, width, height, filmSha256, sha256, rgbaSha256: sha256Hex(rgba), png_base64: Buffer.from(png).toString('base64'),
    shotId: state.shot.id, missingMedia, ai_generated_pixels: 0, ai_generated_samples: 0, receipt };
}
