import {
  canonicalJson, editEventSpan, hashFilm, operatorLayerRefs, resolveStyleCartridge, sha256Hex, utf8,
  type FilmDoc, type FilmEditLane, type FilmStageLane, type KeyframeCurve,
} from '@sakugra/contracts';
import { celFrameIndex, celSampleFrame } from './celOverlayLane.ts';

function hash(value: unknown): string {
  return sha256Hex(utf8(canonicalJson(value)));
}

function overlaps(from: number, to: number, first: number, last: number): boolean {
  return from <= last && to >= first;
}

/** Keep the keys touching a span and the nearest keys needed to evaluate its ends. */
function keysInSpan<T extends { frame: number }>(
  keys: readonly T[] | undefined, first: number, last: number,
): readonly T[] | undefined {
  if (!keys) return undefined;
  let before = -Infinity;
  let after = Infinity;
  for (const { frame } of keys) {
    if (frame <= first) before = Math.max(before, frame);
    if (frame >= last) after = Math.min(after, frame);
  }
  return keys.filter(({ frame }) => frame >= before && frame <= after);
}

function editSlice(edit: FilmEditLane | undefined, first: number, last: number): FilmEditLane {
  const touches = ({ fromFrame, toFrame }: { fromFrame: number; toFrame: number }) =>
    overlaps(fromFrame, toFrame, first, last);
  return {
    events: edit?.events?.filter((event) => {
      const [from, to] = editEventSpan(event);
      return overlaps(from, to, first, last);
    }) ?? [],
    captions: edit?.captions?.filter(touches) ?? [],
    editorial: edit?.editorial ?? [],
    receiptCard: edit?.receiptCard && touches(edit.receiptCard) ? edit.receiptCard : undefined,
  };
}

function stageSlice(stage: FilmStageLane | undefined, edit: FilmEditLane, first: number, last: number) {
  const layers = stage?.layers ?? [];
  const ids = new Set(layers.filter((layer) =>
    overlaps(layer.fromFrame ?? 0, layer.toFrame ?? Infinity, first, last)).map(({ id }) => id));
  for (const event of edit.events ?? []) {
    if (event.kind === 'ab_contrast_hold') {
      if (first < event.splitFrame) ids.add(event.rawLayerId);
      if (last >= event.splitFrame) ids.add(event.styledLayerId);
    }
  }
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  // Set iteration includes new dependencies as they are discovered, even in a cyclic matte graph.
  for (const id of ids) {
    const layer = byId.get(id);
    if (!layer) continue;
    if (layer.mask?.sourceLayerId !== undefined) ids.add(layer.mask.sourceLayerId);
    for (const operator of layer.operators ?? []) {
      for (const ref of operatorLayerRefs(operator)) ids.add(ref);
    }
    for (const driver of stage?.signalDrivers ?? []) {
      if (driver.targetLayerId === id && !driver.channel.startsWith('audio_')) ids.add(driver.sourceLayerId);
    }
  }

  const usedLayers = layers.filter(({ id }) => ids.has(id));
  const nulls = stage?.nullRigs ?? [];
  const nullById = new Map(nulls.map((rig) => [rig.id, rig]));
  const nullIds = new Set(usedLayers.flatMap(({ transform }) => transform.parentNullId ?? []));
  for (const id of nullIds) {
    const parent = nullById.get(id)?.parentNullId;
    if (parent !== undefined) nullIds.add(parent);
  }
  // Perspective-stage providers can sample half a frame on either side of the shot clock.
  const tracksInSpan = (tracks: Readonly<Record<string, readonly KeyframeCurve[]>> | undefined) =>
    tracks && Object.fromEntries(Object.entries(tracks).map(([param, keys]) =>
      [param, keysInSpan(keys, first - 0.5, last + 0.5)]));
  return {
    layers: usedLayers.map((layer) => {
      const transform = { ...layer.transform, tracks: tracksInSpan(layer.transform.tracks) };
      if (layer.kind !== 'cel_overlay') return { ...layer, transform };
      const { cel } = layer;
      // A held drawing can start before the shot boundary and still be on screen in this shot.
      const start = celFrameIndex(first, cel.fps);
      const end = celFrameIndex(last, cel.fps);
      return {
        ...layer,
        transform,
        cel: {
          ...cel,
          strokes: cel.strokes?.filter(({ fromFrame, toFrame }) => {
            const index = Math.max(start, celFrameIndex(fromFrame - 1, cel.fps) + 1);
            return index <= end && celSampleFrame(index, cel.fps) <= toFrame;
          }),
          framePaths: cel.framePaths?.slice(start, end + 1),
        },
      };
    }),
    nullRigs: nulls.filter(({ id }) => nullIds.has(id)).map((rig) => ({ ...rig, tracks: tracksInSpan(rig.tracks) })),
    signalDrivers: stage?.signalDrivers?.filter(({ targetLayerId }) => ids.has(targetLayerId)) ?? [],
    processProof4Panel: stage?.processProof4Panel,
  };
}

/** Merkle root of the shot and its overlapping visual dependencies, on the film's frame clock. */
export function hashFilmShot(film: FilmDoc, shotIndex: number, width: number, height: number): string {
  const { header, lanes } = film;
  const shot = Object.hasOwn(lanes.shots, shotIndex) ? lanes.shots[shotIndex] : undefined;
  if (!shot || !Number.isInteger(shotIndex)) throw new RangeError(`film shot index out of range: ${shotIndex}`);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`film frame size must be positive integers, got ${width}x${height}`);
  }
  const { fromFrame, toFrame } = shot;
  const edit = editSlice(lanes.edit, fromFrame, toFrame);
  const previous = shotIndex > 0 ? lanes.shots[shotIndex - 1] : undefined;
  const card = edit.receiptCard;
  const hasUntitledCard = (shot.receiptCard && !shot.receiptCard.title) || (card && !card.title);
  const light = {
    key: keysInSpan(lanes.light?.key, fromFrame, toFrame),
    fill: keysInSpan(lanes.light?.fill, fromFrame, toFrame),
    rim: keysInSpan(lanes.light?.rim, fromFrame, toFrame),
  };
  return hash({
    version: 'sakugra.film-shot/1',
    filmCard: shot.receiptCard?.scope === 'film' || card?.scope === 'film' ? hashFilm(film) : undefined,
    header: hash({ schema: film.schema_version, width, height, fps: header.fps, aspect: header.aspect,
      title: hasUntitledCard ? header.title : undefined }),
    shot: hash({ shot, first: previous === undefined,
      outgoingCartridge: previous && shot.transition === 'DATAMOSH_BLEED'
        ? resolveStyleCartridge(previous.cartridgeId)?.id : undefined }),
    edit: hash(edit),
    stage: hash(stageSlice(lanes.stage, edit, fromFrame, toFrame)),
    surface: hash(lanes.surface),
    light: hash(light),
    sources: hash({ model: lanes.model, motion: lanes.motion, comp: lanes.comp }),
  });
}

export interface FilmShotCacheStats {
  readonly hits: number;
  readonly misses: number;
}

/** In-memory shot cache. Read and write snapshots keep callers' mutable RGBA isolated. */
export class FilmShotCache {
  private readonly entries = new Map<string, Uint8Array[]>();
  private hits = 0;
  private misses = 0;

  get stats(): FilmShotCacheStats {
    return { hits: this.hits, misses: this.misses };
  }

  getShotFrames(shotHash: string): Uint8Array[] | undefined {
    const frames = this.entries.get(shotHash);
    if (frames === undefined) {
      this.misses++;
      return undefined;
    }
    this.hits++;
    return frames.map((frame) => new Uint8Array(frame));
  }

  setShotFrames(shotHash: string, frames: readonly Uint8Array[]): void {
    this.entries.set(shotHash, frames.map((frame) => new Uint8Array(frame)));
  }
}
