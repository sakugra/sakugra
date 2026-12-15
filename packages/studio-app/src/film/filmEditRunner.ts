import {
  canonicalJson, createProvenanceReceipt, evalKeyframeTrack, hashFilm, sha256Hex, utf8, verifyProvenanceReceipt,
  type FilmDoc, type FilmShot, type SakugraProvenanceReceipt, type StageLayerSpec,
} from '@sakugra/contracts';
import {
  celFrameIndex, compositeCelOverFrame, renderCelOverlayFrame, type CelSequenceFrames,
} from './celOverlayLane.ts';
import { hashFilmShot, type FilmShotCache, type FilmShotCacheStats } from './filmMerkleCache.ts';
import {
  listFilmStyleCuts, renderFilmShotStyleCut, resolveFilmFrameState, type FilmFrameState, type FilmStyleCutOptions,
} from './filmTimeline.ts';
import { renderReceiptCardFrame, type ReceiptMode } from './receiptCardRender.ts';
import { renderShotPeelFrame, type ShotPeelPasses } from './shotPeel.ts';
import type { SignalAudioEnvelopes } from './signalCoupling.ts';
import { applyVisualSilenceEvents, blackoutTriggerInputs, type VisualSilenceLayers } from './visualSilence.ts';

export interface FilmEditFrameSource {
  readonly passes: ShotPeelPasses;
  readonly apply?: FilmStyleCutOptions['apply'];
  /** Optional precomposited digital or text plane, over the style cut or peel and under the cels. */
  readonly overlayRgba?: Uint8Array;
  /** Full-size named planes for A/B holds, e.g. the perspective stage's layerBuffers. */
  readonly layerBuffers?: VisualSilenceLayers;
}

export interface FilmEditRunnerOptions {
  readonly width: number;
  readonly height: number;
  /** Supply deterministic, zero-AI 3D/digital passes for each uncached frame. */
  readonly sourceForFrame: (state: FilmFrameState) => FilmEditFrameSource;
  readonly cache?: FilmShotCache;
  /** Zero-AI drawing assets referenced by sequence cels. */
  readonly sequenceFrames?: CelSequenceFrames;
  readonly audioEnvelopes?: SignalAudioEnvelopes;
  /**
   * Supply a stable revision or digest for provider inputs outside FilmDoc (passes, apply settings
   * and named planes). Change it on shots affected by a source edit. Sequence assets are hashed here.
   */
  readonly shotInputKey?: (shot: FilmShot, shotIndex: number) => string | undefined;
  readonly seed?: number;
  /** Receipt card variant; `social-safe` draws OCR-safe copy without the "AI" token. Default `standard`. */
  readonly receiptMode?: ReceiptMode;
}

export interface FilmEditShotTelemetry {
  readonly shotId: string;
  readonly shotHash: string;
  readonly cacheKey: string;
  readonly cacheHit: boolean;
}

export interface FilmEditTimeline {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** Straight-alpha RGBA8 frames in film clock order. */
  readonly frames: readonly Uint8Array[];
  readonly frameSha256: readonly string[];
  readonly shots: readonly FilmEditShotTelemetry[];
  readonly cacheStats: FilmShotCacheStats;
  /** Canonical JSON manifest containing the film document hash and each rendered frame hash. */
  readonly manifestBytes: Uint8Array;
  readonly sha256: string;
  readonly receipt: SakugraProvenanceReceipt;
}

type CelLayer = Extract<StageLayerSpec, { kind: 'cel_overlay' }>;
interface HeldCel {
  readonly index: number;
  readonly rgba: Uint8Array;
}

function activeCelLayers(film: FilmDoc): CelLayer[] {
  return (film.lanes.stage?.layers ?? []).filter((layer): layer is CelLayer =>
    layer.kind === 'cel_overlay' && layer.transform.visible !== false).sort((a, b) => a.zIndex - b.zIndex);
}

function sequenceInputs(
  shot: FilmShot, layers: readonly CelLayer[], frames: CelSequenceFrames | undefined, digests: Map<string, string>,
): readonly (readonly [string, string | null])[] {
  const paths = new Set<string>();
  for (const layer of layers) {
    const { cel } = layer;
    const first = Math.max(layer.fromFrame ?? 0, shot.fromFrame);
    const last = Math.min(layer.toFrame ?? Infinity, shot.toFrame);
    if (cel.mode !== 'sequence' || first > last) continue;
    for (const path of cel.framePaths?.slice(celFrameIndex(first, cel.fps), celFrameIndex(last, cel.fps) + 1) ?? []) {
      paths.add(path);
    }
  }
  return [...paths].sort().map((path) => {
    const asset = frames && Object.hasOwn(frames, path) ? frames[path] : undefined;
    if (!asset) return [path, null];
    let digest = digests.get(path);
    if (digest === undefined) {
      const bytes = asset instanceof Uint8Array ? asset : 'png' in asset ? asset.png : asset.rgba;
      const shape = asset instanceof Uint8Array ? 'bytes' : 'png' in asset ? 'png' : [asset.width, asset.height];
      digest = sha256Hex(utf8(canonicalJson({ shape, sha256: sha256Hex(bytes) })));
      digests.set(path, digest);
    }
    return [path, digest];
  });
}

function renderFrame(
  opts: FilmEditRunnerOptions, state: FilmFrameState, cacheKey: string, film: FilmDoc,
  cels: readonly CelLayer[], held: Map<string, HeldCel>,
): Uint8Array {
  const { width, height } = opts;
  const { frame, cartridgeId } = state;
  const source = opts.sourceForFrame(state);
  const { passes } = source;
  if (passes.width !== width || passes.height !== height) throw new RangeError(`film frame ${frame}: source dimensions differ`);
  const styled = renderFilmShotStyleCut({ ...state, source: passes, apply: source.apply }).image;
  if (styled.width !== width || styled.height !== height) throw new RangeError(`film frame ${frame}: cartridge changed dimensions`);
  let rgba = state.peel
    ? renderShotPeelFrame({ ...passes, cartridgeRgba: styled.rgba }, state.peel.spec, frame).rgba
    : styled.rgba;
  if (source.overlayRgba) rgba = compositeCelOverFrame(rgba, source.overlayRgba, width, height);
  const layerBuffers = { ...source.layerBuffers };
  for (const layer of cels) {
    if (frame < (layer.fromFrame ?? 0) || frame > (layer.toFrame ?? Infinity)) continue;
    const index = celFrameIndex(frame, layer.cel.fps);
    let drawing = held.get(layer.id);
    if (drawing?.index !== index) {
      drawing = { index, rgba: renderCelOverlayFrame(layer.cel, width, height, frame, opts.sequenceFrames) };
      held.set(layer.id, drawing);
    }
    const track = layer.transform.tracks?.opacity;
    const opacity = track ? evalKeyframeTrack(track, frame) : layer.transform.opacity ?? 1;
    rgba = compositeCelOverFrame(rgba, drawing.rgba, width, height, opacity);
    layerBuffers[layer.id] = drawing.rgba;
  }
  if (state.receiptCard) {
    rgba = renderReceiptCardFrame({
      spec: state.receiptCard, width, height, frame, title: film.header.title,
      ...(opts.receiptMode ? { receiptMode: opts.receiptMode } : {}),
      ...(state.receiptCard.scope === 'film' ? { film } : { proofDigest: cacheKey, cartridgeIds: [cartridgeId] }),
    }).image.rgba;
  }
  return applyVisualSilenceEvents(rgba, width, height, frame, state.editEvents, layerBuffers, opts.audioEnvelopes);
}

const MANIFEST_PATH = 'timeline.frames.json';

/** Render and verify a FilmDoc's edit timeline. Receipt-card frames use the S2c minimum size (64x64). */
export function renderFilmDocTimeline(film: FilmDoc, opts: FilmEditRunnerOptions): FilmEditTimeline {
  const { width, height, cache } = opts;
  const filmSha256 = hashFilm(film);
  const cels = activeCelLayers(film);
  const held = new Map<string, HeldCel>();
  const digests = new Map<string, string>();
  const frames: Uint8Array[] = [];
  const shots: FilmEditShotTelemetry[] = [];
  let hits = 0;
  for (const [shotIndex, shot] of film.lanes.shots.entries()) {
    const shotHash = hashFilmShot(film, shotIndex, width, height);
    const sequences = sequenceInputs(shot, cels, opts.sequenceFrames, digests);
    const provider = opts.shotInputKey?.(shot, shotIndex);
    const blackoutTriggers = blackoutTriggerInputs(film.lanes.edit?.events, shot.fromFrame, shot.toFrame, opts.audioEnvelopes);
    const socialSafe = opts.receiptMode === 'social-safe' ? true : undefined;
    const cacheKey = provider === undefined && sequences.length === 0 && blackoutTriggers.length === 0 && !socialSafe ? shotHash
      : sha256Hex(utf8(canonicalJson({ shotHash, provider, sequences, blackoutTriggers: blackoutTriggers.length ? blackoutTriggers : undefined, socialSafe })));
    const cached = cache?.getShotFrames(cacheKey);
    const cacheHit = cached !== undefined;
    shots.push({ shotId: shot.id, shotHash, cacheKey, cacheHit });
    if (cached) {
      hits++;
      for (const frame of cached) frames.push(frame);
      continue;
    }

    const rendered: Uint8Array[] = [];
    const shotCels = cels.filter((layer) => (layer.fromFrame ?? 0) <= shot.toFrame && (layer.toFrame ?? Infinity) >= shot.fromFrame);
    for (let frame = shot.fromFrame; frame <= shot.toFrame; frame++) {
      const rgba = renderFrame(opts, resolveFilmFrameState(film, frame), cacheKey, film, shotCels, held);
      rendered.push(rgba);
      frames.push(rgba);
    }
    cache?.setShotFrames(cacheKey, rendered);
  }

  const frameSha256 = frames.map(sha256Hex);
  const { fps } = film.header;
  const manifestBytes = utf8(canonicalJson({
    schema: 'sakugra.film-frames/1', width, height, fps, filmSha256, frameSha256,
  }));
  const sha256 = sha256Hex(manifestBytes);
  const receipt = createProvenanceReceipt({
    bundleId: film.header.slug,
    seed: opts.seed ?? 0,
    styleCartridges: [...new Set(listFilmStyleCuts(film).map(({ cartridgeId }) => cartridgeId))],
    kernels: ['film-style-cut', 'shot-peel', 'cel-overlay', 'visual-silence', 'receipt-card'],
    assets: [{ path: MANIFEST_PATH, format: 'json', bytes: manifestBytes.length, sha256 }],
    computeMode: 'cpu_exact',
    renderBackend: 'film-edit',
  });
  const errors = verifyProvenanceReceipt(receipt, { [MANIFEST_PATH]: manifestBytes });
  if (errors.length > 0) throw new Error(`film edit receipt verification failed: ${errors.join(', ')}`);

  return { width, height, fps, frames, frameSha256, shots, cacheStats: { hits, misses: shots.length - hits },
    manifestBytes, sha256, receipt };
}
