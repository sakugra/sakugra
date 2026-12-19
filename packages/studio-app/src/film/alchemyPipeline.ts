import {
  canonicalJson, clamp01, createProvenanceReceipt, evalKeyframeTrack, hashFilm, hexToRgbTuple, resolveStyleCartridge,
  sha256Hex, utf8, verifyProvenanceReceipt, VIDEO_FPS,
  type AtomicOperatorSpec, type FilmDoc, type FilmShot, type FilmStageLane, type Image,
  type PerspectiveCameraSpec, type SakugraProvenanceReceipt, type StageLayerSpec, type Transform3DSpec,
} from '@sakugra/contracts';
import {
  applyPartSurfaceOverridesToGbuffer, compositeLayerStack, evalPerspectiveCamera, evaluateLightRigAtFrame,
  keyRealWorldPlate, plateToGbuffer, renderDiegeticHudLayer, renderEditorialPrimitive, renderKineticTextLayer,
  renderPerspectiveStageFrame, rasterizeMeshTwoSidedGbuffer, renderProcessProof4Panel, renderTimedCaptions,
  resolveOpticalSurfaceOverrides, SURFACE_MATERIAL_PRESETS,
  type CompositorBackdropOptics, type CompositorLayer, type CompositorOpticalSurface,
  type DecodedPlateSource, type PerspectiveStageFrameOptions, type PerspectiveStageFrameResult,
  type ResolvedLightRig, type StageLayerBuffers, type StageLayerSource,
} from '@sakugra/pixel-renderer';
import { CAST_IDS, renderBriefSubjectGbuffer, type CastId, type ImportedMesh } from '@sakugra/rig-core';
import { cameraForShot, cartridgePasses, hashSdfMarchAudioInputs, renderSdfMarchStageLayer } from './alchemySdfStage.ts';
import { celFrameIndex, renderCelOverlayFrame, type CelSequenceFrames } from './celOverlayLane.ts';
import { applyFilmCompPostFx } from './compPostFx.ts';
import { hashFilmShot, type FilmShotCache, type FilmShotCacheStats } from './filmMerkleCache.ts';
import { renderFilmShotStyleCut, resolveFilmFrameState, type FilmFrameState } from './filmTimeline.ts';
import { isFilmVaultSource, renderFilmVaultSource } from './filmVaultSources.ts';
import { renderReceiptCardFrame, type ReceiptMode } from './receiptCardRender.ts';
import { renderShotPeelFrame, type ShotPeelPasses } from './shotPeel.ts';
import { sampleSignalAudio, evaluateSignalDrivers, type EvaluatedSignalDriver, type SignalAudioEnvelopes } from './signalCoupling.ts';
import { applyVisualSilenceEvents, blackoutTriggerInputs } from './visualSilence.ts';

export interface DeclarativeAlchemyOptions {
  /** Stage raster size before the optional 2x2 proof layout. Also the source size for mesh, text, HUD and cels. */
  readonly width: number;
  readonly height: number;
  readonly backgroundHex?: string;
  readonly pixelsPerUnit?: number;
  readonly motionBlurSamples?: number;
  /** Decoded original assets keyed by stage layer id. Video frameAt must be deterministic. */
  readonly platesByLayerId?: Readonly<Record<string, DecodedPlateSource>>;
  readonly sequenceFrames?: CelSequenceFrames;
  readonly allowMissingSubjects?: boolean;
  readonly meshesByPath?: ReadonlyMap<string, { readonly mesh: ImportedMesh; readonly sha256: string }>;
  readonly audioEnvelopes?: SignalAudioEnvelopes;
  readonly waveform?: ArrayLike<number>;
  /** Return the projected coverage of a named layer for a still-frame readability audit. */
  readonly auditLayerId?: string;
  readonly seed?: number;
  readonly cache?: FilmShotCache;
  readonly receiptMode?: ReceiptMode;
}

export interface DeclarativeAlchemyFrame extends Image {
  readonly state: FilmFrameState;
  readonly lightRig?: ResolvedLightRig;
  readonly subjectMask?: Uint8Array;
}

export interface DeclarativeAlchemyFilm {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly frames: readonly Uint8Array[];
  readonly frameSha256: readonly string[];
  readonly manifestBytes: Uint8Array;
  readonly sha256: string;
  readonly receipt: SakugraProvenanceReceipt;
  readonly cacheStats: FilmShotCacheStats;
}

type PlateLayer = Extract<StageLayerSpec, { kind: 'photo_plate' | 'video_plate' }>;
type PlateFrames = Map<string, Map<number, StageLayerSource | undefined>>;

const MANIFEST_PATH = 'alchemy.frames.json';
const hashJson = (value: unknown) => sha256Hex(utf8(canonicalJson(value)));
const activeAt = (layer: StageLayerSpec, frame: number) => frame >= (layer.fromFrame ?? 0) && frame <= (layer.toFrame ?? Infinity);

function checkOptions({ width, height, pixelsPerUnit, motionBlurSamples, backgroundHex }: DeclarativeAlchemyOptions): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || !Number.isSafeInteger(width * height * 16)) throw new RangeError('Alchemy requires positive integer raster dimensions');
  if (pixelsPerUnit !== undefined && (!Number.isFinite(pixelsPerUnit) || pixelsPerUnit <= 0)) {
    throw new RangeError('Alchemy pixelsPerUnit must be positive and finite');
  }
  if (motionBlurSamples !== undefined && (!Number.isSafeInteger(motionBlurSamples) || motionBlurSamples < 1)) {
    throw new RangeError('Alchemy motionBlurSamples must be a positive integer');
  }
  if (backgroundHex !== undefined && !/^[0-9a-f]{6}$/i.test(backgroundHex)) throw new Error('Invalid alchemy background color');
}

function stageForShot(film: FilmDoc, shot: FilmShot, camera: PerspectiveCameraSpec): FilmStageLane {
  return film.lanes.stage ?? { layers: shot.subject ? [{
    kind: 'mesh_cartridge', id: 'shot_subject', zIndex: 0, subject: shot.subject,
    transform: { position: camera.target, autoOrient: 'camera' },
  }] : [] };
}

function plateFrameIndex(layer: PlateLayer, frame: number): number {
  if (layer.kind === 'photo_plate') return 0;
  const { fps = VIDEO_FPS, startFrame = 0 } = layer.plate;
  return startFrame + Math.floor((frame - (layer.fromFrame ?? 0)) * fps / VIDEO_FPS);
}

function decodePlateFrame(layer: PlateLayer, index: number, opts: DeclarativeAlchemyOptions): StageLayerSource | undefined {
  const sources = opts.platesByLayerId;
  const source = sources && Object.hasOwn(sources, layer.id) ? sources[layer.id] : undefined;
  if (!source) return undefined;
  if (source.kind !== layer.kind) throw new Error(`Plate ${layer.id}: decoded source kind does not match stage layer`);
  if (source.inputSha256 !== layer.plate.inputSha256) throw new Error(`Plate ${layer.id}: source SHA-256 does not match stage layer`);
  if (source.ai_generated_pixels !== 0 || layer.plate.ai_generated_pixels !== 0) {
    throw new Error(`Plate ${layer.id}: ai_generated_pixels must be 0`);
  }
  const rgba = source.kind === 'photo_plate' ? source.rgba : source.frameAt(index);
  if (!rgba) return undefined;
  const { width, height, worldWidth, worldHeight, filter } = source;
  return { width, height, worldWidth, worldHeight, filter, rgba };
}

type PartOverrides = FilmDoc['lanes']['surface'];

function tintPasses(passes: ShotPeelPasses, overrides: PartOverrides): ShotPeelPasses {
  const tints = new Map(Object.entries(overrides).flatMap(([id, override]) =>
    override.tintHex === undefined ? [] : [[Number(id), hexToRgbTuple(override.tintHex)] as const]));
  if (tints.size === 0) return passes;
  const baseToneRgba = passes.baseToneRgba.slice();
  for (let p = 0; p < passes.partIds.length; p++) {
    const tint = tints.get(passes.partIds[p]);
    if (!tint) continue;
    for (let c = 0; c < 3; c++) baseToneRgba[4 * p + c] = Math.round(baseToneRgba[4 * p + c] * tint[c] / 255);
  }
  return { ...passes, baseToneRgba };
}

function activePeel(layer: StageLayerSpec, state: FilmFrameState, inheritShot: boolean) {
  return layer.peel ? (state.frame >= layer.peel.fromFrame ? layer.peel : undefined)
    : inheritShot ? state.peel?.spec : undefined;
}

function styleSource(
  passes: ShotPeelPasses, layer: StageLayerSpec, state: FilmFrameState, lightRig: ResolvedLightRig | undefined,
  peel: ReturnType<typeof activePeel>,
): Image {
  const { shot, localFrame, previousCartridgeId, frame } = state;
  const styled = renderFilmShotStyleCut({
    source: passes, shot: { ...shot, cartridgeId: layer.cartridgeId ?? state.cartridgeId },
    localFrame, previousCartridgeId,
    apply: { lightRig, grid: false, ground: false, ...(layer.dynamicKey ? { dynamicKey: true } : {}) },
  }).image;
  return peel ? renderShotPeelFrame({ ...passes, cartridgeRgba: styled.rgba }, peel, frame) : styled;
}

export function hasFilmSubjectAsset(subject: NonNullable<FilmShot['subject']>, meshes: DeclarativeAlchemyOptions['meshesByPath']): boolean {
  if (subject.kind === 'sketch_lift' || subject.action === 'custom') return false;
  if (subject.kind === 'mesh_import') return meshes?.has(subject.meshPath!) ?? false;
  if (subject.kind === 'vault_cast') return CAST_IDS.includes(subject.castRef as CastId) || isFilmVaultSource(subject.castRef!);
  return true;
}

function stageSource(
  layer: StageLayerSpec, film: FilmDoc, state: FilmFrameState, lightRig: ResolvedLightRig | undefined,
  opts: DeclarativeAlchemyOptions, plateFrames?: PlateFrames,
): StageLayerSource | undefined {
  const { frame } = state;
  const { width, height } = opts;
  switch (layer.kind) {
    case 'mesh_cartridge': {
      const { subject } = layer;
      if (!hasFilmSubjectAsset(subject, opts.meshesByPath)) {
        if (opts.allowMissingSubjects) return undefined;
        throw new Error(`Missing or unsupported subject asset for layer ${layer.id}`);
      }
      let passes: ShotPeelPasses;
      if (subject.kind === 'mesh_import') {
        const source = opts.meshesByPath?.get(subject.meshPath!);
        if (!source) return undefined;
        const { positions, normals, indices, partIds } = source.mesh;
        passes = cartridgePasses(rasterizeMeshTwoSidedGbuffer({ positions, normals, indices, partIds }, width, height));
      } else {
        const vault = subject.kind === 'vault_cast' && renderFilmVaultSource(subject.castRef!, state, width, height);
        if (vault) passes = cartridgePasses(vault);
        else {
          const rig = renderBriefSubjectGbuffer(subject, width, height, frame);
          passes = { ...rig, depth: rig.depthBuffer };
        }
      }
      const mergedOverrides: PartOverrides = { ...film.lanes.surface, ...layer.partOverrides };
      const opticalMaterials = resolveOpticalSurfaceOverrides(mergedOverrides);
      const nonOpticalOverrides: PartOverrides = opticalMaterials
        ? Object.fromEntries(Object.entries(mergedOverrides).filter(([id]) => !opticalMaterials.has(Number(id))))
        : mergedOverrides;
      const materialOverrides: PartOverrides = {};
      const tintOnlyOverrides: PartOverrides = {};
      let hasMaterialPreset = false;
      for (const [id, override] of Object.entries(nonOpticalOverrides)) {
        if (override.materialRef && Object.hasOwn(SURFACE_MATERIAL_PRESETS, override.materialRef)) {
          materialOverrides[id] = override;
          hasMaterialPreset = true;
        } else {
          tintOnlyOverrides[id] = override;
        }
      }
      let preparedPasses = tintPasses(passes, tintOnlyOverrides);
      if (hasMaterialPreset) {
        const overridden = applyPartSurfaceOverridesToGbuffer({
          width: preparedPasses.width,
          height: preparedPasses.height,
          diffuseRgba: preparedPasses.baseToneRgba,
          normalRgba: preparedPasses.normalRgba,
          depth: preparedPasses.depth,
          partIds: preparedPasses.partIds,
          shadowMask: preparedPasses.shadowMask,
        }, materialOverrides);
        preparedPasses = {
          ...preparedPasses,
          baseToneRgba: overridden.diffuseRgba,
          normalRgba: overridden.normalRgba ?? preparedPasses.normalRgba,
          shadowMask: overridden.shadowMask ?? preparedPasses.shadowMask,
        };
      }
      const styled = styleSource(preparedPasses, layer, state, lightRig, activePeel(layer, state, true));
      if (!opticalMaterials) return styled;
      return {
        ...styled,
        opticalNormalRgba: passes.normalRgba,
        opticalDepth: passes.depth,
        opticalPartIds: passes.partIds,
      };
    }
    case 'photo_plate':
    case 'video_plate': {
      const index = plateFrameIndex(layer, frame);
      const source = plateFrames ? plateFrames.get(layer.id)?.get(index) : decodePlateFrame(layer, index, opts);
      if (!source) return undefined;
      const peel = activePeel(layer, state, false);
      if (layer.cartridgeId === undefined && peel === undefined) {
        return { ...source, rgba: keyRealWorldPlate(source.rgba, source.width, source.height, layer.plate).rgba };
      }
      const passes = plateToGbuffer(source.rgba, source.width, source.height, layer.plate);
      const styled = styleSource({ ...passes, baseToneRgba: passes.diffuseRgba }, layer, state, lightRig, peel);
      return { ...source, ...styled };
    }
    case 'kinetic_text': return renderKineticTextLayer(layer, width, height, frame);
    case 'cel_overlay': return { width, height, rgba: renderCelOverlayFrame(layer.cel, width, height, frame, opts.sequenceFrames) };
    case 'hud_overlay': return renderDiegeticHudLayer(layer.hud, width, height, frame, film.header.durationFrames, {
      cartridgeCode: state.cartridgeCode, waveform: opts.waveform,
    });
    case 'sdf_march': {
      const peel = activePeel(layer, state, false);
      return renderSdfMarchStageLayer({
        layer, film, state, width, height,
        pixelsPerUnit: opts.pixelsPerUnit, audioEnvelopes: opts.audioEnvelopes,
        hasPeel: peel !== undefined,
        stylePasses: (passes) => styleSource(passes, layer, state, lightRig, peel),
      });
    }
    default: return undefined; // S2a supplies sprite_voxel and solid_slab.
  }
}

function groupSignals(signals: readonly EvaluatedSignalDriver[]): Map<string, EvaluatedSignalDriver[]> {
  const groups = new Map<string, EvaluatedSignalDriver[]>();
  for (const signal of signals) {
    const id = signal.driver.targetLayerId;
    let group = groups.get(id);
    if (!group) groups.set(id, group = []);
    group.push(signal);
  }
  return groups;
}

function peak(value: EvaluatedSignalDriver['value']): number {
  if (typeof value === 'number') return value;
  return value.reduce((max, sample) => Math.max(max, sample), 0);
}

/** Gates and scale affect placement before compositing. Scale multiplies any authored scale tracks. */
function drivenTransform(transform: Transform3DSpec, signals: readonly EvaluatedSignalDriver[]): Transform3DSpec {
  let scale = 1;
  let visible = transform.visible ?? true;
  for (const { driver, value } of signals) {
    switch (driver.targetParam) {
      case 'blackout_gate': visible &&= peak(value) < 0.5; break;
      case 'visible': visible &&= peak(value) >= 0.5; break;
      case 'optic_pulse': scale *= Math.max(0, 1 + peak(value)); break;
      case 'scale': scale *= Math.max(0, peak(value)); break;
    }
  }
  if (!visible || scale === 0) return transform.visible === false ? transform : { ...transform, visible: false };
  if (scale === 1) return transform;
  const [x, y, z] = transform.scale ?? [1, 1, 1];
  const tracks = transform.tracks && Object.fromEntries(Object.entries(transform.tracks).map(([param, keys]) =>
    [param, param.startsWith('scale.') ? keys.map((key) => ({ ...key, value: key.value * scale })) : keys]));
  return { ...transform, scale: [x * scale, y * scale, z * scale], tracks };
}

type DrivenOperator = Extract<AtomicOperatorSpec, { op: 'LuminanceDisplace' | 'SelectiveBloom' }>;
const signalByte = (value: number) => Math.round(255 * clamp01(value));

/** Encode signed travel as black/white polarity times coverage, using the compositor's displacement sampler. */
function displacementControl(signal: EvaluatedSignalDriver, rgba: Uint8Array): number {
  const { value } = signal;
  const extent = typeof value === 'number' ? Math.abs(value) : value.reduce((max, px) => Math.max(max, Math.abs(px)), 0);
  if (extent === 0) return 0;
  for (let p = 0, i = 0; i < rgba.length; p++, i += 4) {
    const offset = typeof value === 'number' ? value : value[p];
    rgba[i] = rgba[i + 1] = rgba[i + 2] = offset >= 0 ? 255 : 0;
    rgba[i + 3] = signalByte(Math.abs(offset) / extent);
  }
  return extent;
}

/** Keep the projected highlight's hue. Signal strength modulates energy through its coverage. */
function bloomControl(signal: EvaluatedSignalDriver, source: Uint8Array, output: Uint8Array): number {
  const { value } = signal;
  const intensity = Math.max(0, peak(value));
  if (intensity === 0) return 0;
  output.set(source);
  for (let p = 0, i = 3; i < output.length; p++, i += 4) {
    const energy = (typeof value === 'number' ? value : value[p]) / intensity;
    output[i] = Math.round(output[i] * clamp01(energy));
  }
  return intensity;
}

/** Use pre-coupling stage channels for controls, with invisible compositor layers carrying any spatial matte. */
function composeStage(
  film: FilmDoc, stage: FilmStageLane, projection: PerspectiveStageFrameResult, raw: PerspectiveStageFrameResult,
  signals: ReadonlyMap<string, readonly EvaluatedSignalDriver[]>, opts: PerspectiveStageFrameOptions,
  lightRig: ResolvedLightRig | undefined,
): { rgba: Uint8Array; layerBuffers: Readonly<Record<string, StageLayerBuffers | { rgba: Uint8Array }>> } {
  const { width, height, frame } = opts;
  const active = stage.layers.filter((layer) =>
    activeAt(layer, frame) && layer.transform.visible !== false && Object.hasOwn(projection.layerBuffers, layer.id));
  const opticalByLayer = new Map<string, CompositorOpticalSurface>();
  for (const layer of active) {
    if (layer.kind !== 'mesh_cartridge') continue;
    const materials = resolveOpticalSurfaceOverrides({ ...film.lanes.surface, ...layer.partOverrides });
    const buf = projection.layerBuffers[layer.id];
    if (materials && buf.opticalNormalRgba) {
      opticalByLayer.set(layer.id, {
        normalRgba: buf.opticalNormalRgba,
        depth: buf.opticalDepth,
        partIds: buf.opticalPartIds,
        materials,
        lightRig,
      });
    }
  }
  const backdropByLayer = new Map<string, CompositorBackdropOptics>();
  for (const layer of active) {
    const bo = layer.backdropOptics;
    if (!bo) continue;
    const xCenterNorm = bo.xCenterTrack?.length ? clamp01(evalKeyframeTrack(bo.xCenterTrack, frame)) : bo.xCenterNorm;
    const opacity = bo.opacityTrack?.length ? clamp01(evalKeyframeTrack(bo.opacityTrack, frame)) : bo.opacity;
    backdropByLayer.set(layer.id, {
      kind: bo.kind,
      ribCount: bo.ribCount,
      ampPx: bo.ampPx,
      dispersionPx: bo.dispersionPx,
      angleRad: bo.angleRad,
      xCenterNorm,
      widthNorm: bo.widthNorm,
      featherPx: bo.featherPx,
      opacity,
    });
  }
  const hasControls = active.some((layer) => signals.get(layer.id)?.some(({ driver }) =>
    ['knockout_mask', 'opacity', 'displace', 'maxOffsetPx', 'bloom_intensity', 'intensity'].includes(driver.targetParam)));
  if (opticalByLayer.size === 0 && backdropByLayer.size === 0 && !hasControls && !active.some((layer) => layer.mask || layer.operators?.length || (layer.blendMode && layer.blendMode !== 'Normal'))) {
    return projection;
  }

  const clear = new Uint8Array(width * height * 4);
  const layerIds = new Set(stage.layers.map(({ id }) => id));
  const controls: CompositorLayer[] = [];
  function addControl(id: string, rgba: Uint8Array, mask?: CompositorLayer['mask']): string {
    while (layerIds.has(id)) id += '_';
    layerIds.add(id);
    controls.push({ id, rgba, mask, blendMode: 'Normal', opacity: 1, visible: false });
    return id;
  }

  const prepared = new Map<string, CompositorLayer>();
  for (const layer of active) {
    const { id } = layer;
    const operators = (layer.operators ?? []).map((op): AtomicOperatorSpec =>
      op.op === 'GaussianBlur' && op.radiusTrack?.length
        ? { ...op, radiusPx: Math.max(0, evalKeyframeTrack(op.radiusTrack, frame)) }
        : op);
    let mask = layer.mask;
    const rgba = projection.layerBuffers[id].rgba;
    let opacity = 1;
    let matte: Uint8Array | undefined;
    const usedOperators = new Set<number>();
    for (const signal of signals.get(id) ?? []) {
      const { driver, value } = signal;
      const { targetParam, sourceLayerId } = driver;
      if (targetParam === 'knockout_mask' || targetParam === 'opacity') {
        if (typeof value === 'number') {
          opacity *= clamp01(value);
        } else {
          matte ??= new Uint8Array(clear.length).fill(255);
          for (let p = 0, i = 3; p < value.length; p++, i += 4) matte[i] = Math.round(matte[i] * clamp01(value[p]));
        }
        continue;
      }
      const kind = targetParam === 'displace' || targetParam === 'maxOffsetPx' ? 'LuminanceDisplace'
        : targetParam === 'bloom_intensity' || targetParam === 'intensity' ? 'SelectiveBloom' : undefined;
      if (!kind) continue;
      const at = operators.findIndex((op, i) =>
        op.op === kind && !usedOperators.has(i) && (op.sourceLayerId === undefined || op.sourceLayerId === sourceLayerId));
      const authored = at === -1 ? undefined : operators[at] as DrivenOperator;
      const control = new Uint8Array(clear.length);
      let op: DrivenOperator;
      if (kind === 'LuminanceDisplace') {
        const maxOffsetPx = displacementControl(signal, control);
        op = { op: kind, maxOffsetPx, axis: authored?.op === kind ? authored.axis : undefined };
      } else {
        const raster = Object.hasOwn(raw.layerBuffers, sourceLayerId) ? raw.layerBuffers[sourceLayerId].rgba : undefined;
        const audio = driver.channel === 'audio_rms' || driver.channel === 'audio_transient';
        const intensity = bloomControl(signal, audio ? (raster ?? rgba) : (raster ?? clear), control);
        op = { op: kind, intensity, radiusPx: authored?.op === kind ? authored.radiusPx : 4,
          threshold: authored?.op === kind ? authored.threshold : 0 };
      }
      if ((op.op === 'SelectiveBloom' ? op.intensity : op.maxOffsetPx) !== 0) {
        op = { ...op, sourceLayerId: addControl(`s8b-${driver.id}`, control) };
      }
      const index = at === -1 ? operators.length : at;
      operators[index] = op;
      usedOperators.add(index);
    }
    if (matte !== undefined || opacity !== 1) {
      matte ??= new Uint8Array(clear.length).fill(255);
      if (opacity !== 1) {
        for (let i = 3; i < matte.length; i += 4) matte[i] = Math.round(matte[i] * opacity);
      }
      mask = { kind: 'alpha', sourceLayerId: addControl(`s8b-matte-${id}`, matte, mask) };
    }
    prepared.set(id, {
      id, rgba, blendMode: layer.blendMode ?? 'Normal', opacity: 1, mask, operators,
      opticalSurface: opticalByLayer.get(id),
      backdropOptics: backdropByLayer.get(id),
    });
  }

  // The compositor takes one draw order. Use the stage's back-to-front order for projected planes.
  const ordered = projection.layerOrder.flatMap((id) => prepared.has(id) ? [prepared.get(id)!] : []);
  const covered = new Set(ordered.map(({ id }) => id));
  for (const layer of [...stage.layers].sort((a, b) => a.zIndex - b.zIndex)) {
    if (covered.has(layer.id)) continue;
    const entry = prepared.get(layer.id);
    if (!entry) {
      controls.push({ id: layer.id, rgba: clear, blendMode: 'Normal', opacity: 1, visible: false });
      continue;
    }
    const at = ordered.findIndex(({ id }) => active.find((other) => other.id === id)!.zIndex > layer.zIndex);
    ordered.splice(at < 0 ? ordered.length : at, 0, entry);
  }

  const baseRgba = new Uint8Array(clear.length);
  const background = [...hexToRgbTuple(opts.backgroundHex ?? '000000'), 255];
  for (let i = 0; i < baseRgba.length; i += 4) baseRgba.set(background, i);
  const composite = compositeLayerStack({ width, height, layers: [...controls, ...ordered], baseRgba });
  return {
    rgba: composite.rgba,
    layerBuffers: Object.fromEntries(active.map(({ id }) => [id, composite.layerChannels.get(id)!])),
  };
}

function renderFrame(
  film: FilmDoc, state: FilmFrameState, opts: DeclarativeAlchemyOptions, proofDigest?: string, plateFrames?: PlateFrames,
): DeclarativeAlchemyFrame {
  const { frame, shot } = state;
  const { width, height, backgroundHex, pixelsPerUnit, motionBlurSamples } = opts;
  const camera = cameraForShot(shot);
  const stage = stageForShot(film, shot, camera);
  const lightRig = evaluateLightRigAtFrame(film.lanes.light, frame);
  const events = state.editEvents;
  const card = state.receiptCard;
  const renderCard = () => renderReceiptCardFrame({
    spec: card!, width, height, frame, title: film.header.title,
    ...(opts.receiptMode ? { receiptMode: opts.receiptMode } : {}),
    ...(card?.scope === 'film' ? { film } : { proofDigest, cartridgeIds: [state.cartridgeId] }),
  }).image.rgba;
  // A card covers the stage. Only the four-panel view still needs its projected process layers.
  if (card && !stage.processProof4Panel && !events.some(({ kind }) => kind === 'ab_contrast_hold')) {
    return { width, height, state, lightRig, rgba: applyVisualSilenceEvents(renderCard(), width, height, frame, events, undefined, opts.audioEnvelopes) };
  }
  const sources = new Map<string, StageLayerSource | undefined>();
  const emptySource: StageLayerSource = { width: 1, height: 1, rgba: new Uint8Array(4) };
  const stageOptions: PerspectiveStageFrameOptions = {
    stage, camera, width, height, frame, backgroundHex, pixelsPerUnit, motionBlurSamples,
    provider: { sourceFor(layer) {
      if (layer.transform.visible === false && !layer.transform.tracks?.visible) return emptySource;
      if (!sources.has(layer.id)) sources.set(layer.id, stageSource(layer, film, state, lightRig, opts, plateFrames));
      return sources.get(layer.id);
    } },
  };
  const needsRawProjection = (stage.signalDrivers ?? []).some(
    ({ channel }) => channel !== 'audio_rms' && channel !== 'audio_transient',
  );
  const raw = needsRawProjection ? renderPerspectiveStageFrame(stageOptions) : undefined;
  const { near, far } = evalPerspectiveCamera(camera, frame);
  const signals = groupSignals(evaluateSignalDrivers(stage.signalDrivers, {
    frame, layerChannels: raw?.layerBuffers ?? {}, audioEnvelopes: opts.audioEnvelopes, depthRange: [near, far],
  }));
  const referencedIds = new Set<string>();
  for (const l of stage.layers) {
    if (l.mask?.sourceLayerId) referencedIds.add(l.mask.sourceLayerId);
    for (const op of l.operators ?? []) if ('sourceLayerId' in op && op.sourceLayerId) referencedIds.add(op.sourceLayerId);
  }
  if (opts.auditLayerId) referencedIds.add(opts.auditLayerId);
  const layers = stage.layers.map((layer) => {
    const layerSignals = signals.get(layer.id) ?? [];
    let transform = drivenTransform(layer.transform, layerSignals);
    if (!referencedIds.has(layer.id) && transform.visible !== false && layerSignals.some(({ driver, value }) =>
      driver.targetParam === 'opacity' && typeof value === 'number' && clamp01(value) === 0,
    )) {
      transform = { ...transform, visible: false };
    }
    return transform === layer.transform ? layer : { ...layer, transform };
  });
  const drivenStage = { ...stage, layers };
  const projection = raw && !layers.some((layer, i) => layer !== stage.layers[i])
    ? raw : renderPerspectiveStageFrame({ ...stageOptions, stage: drivenStage });
  const composite = composeStage(film, drivenStage, projection, raw ?? projection, signals, stageOptions, lightRig);

  let rgba = composite.rgba;
  for (const editorial of film.lanes.edit?.editorial ?? []) renderEditorialPrimitive(rgba, width, height, editorial);
  rgba = applyFilmCompPostFx(rgba, width, height, frame, film.lanes.comp?.postFx, opts.seed ?? 0);
  rgba = applyVisualSilenceEvents(rgba, width, height, frame, events, composite.layerBuffers, opts.audioEnvelopes);
  const blackout = events.some(({ kind }) => kind === 'blackout_vacuum' || kind === 'blackout_punch');
  if (!blackout) renderTimedCaptions(rgba, width, height, frame, state.captions);
  if (card) {
    rgba = renderCard();
    // Silence can also cover a card, as in the film edit runner.
    rgba = applyVisualSilenceEvents(rgba, width, height, frame, events, composite.layerBuffers, opts.audioEnvelopes);
  }
  if (stage.processProof4Panel) {
    const proof = renderProcessProof4Panel(stageOptions, { ...projection, rgba });
    return { width: proof.width, height: proof.height, rgba: proof.rgba, state, lightRig };
  }
  const subjectMask = opts.auditLayerId ? projection.layerBuffers[opts.auditLayerId]?.alpha : undefined;
  return { width, height, rgba, state, lightRig, subjectMask };
}

function hashSequenceFrame(asset: NonNullable<CelSequenceFrames[string]>): string {
  if (asset instanceof Uint8Array) return hashJson({ type: 'bytes', sha256: sha256Hex(asset) });
  if ('png' in asset) return hashJson({ type: 'png', sha256: sha256Hex(asset.png) });
  return hashJson({ width: asset.width, height: asset.height, sha256: sha256Hex(asset.rgba) });
}

function shotInputs(film: FilmDoc, shotIndex: number, opts: DeclarativeAlchemyOptions) {
  const { width, height, backgroundHex, pixelsPerUnit, motionBlurSamples } = opts;
  const shot = film.lanes.shots[shotIndex];
  const { fromFrame, toFrame } = shot;
  const stage = film.lanes.stage;
  const layers = stageForShot(film, shot, cameraForShot(shot)).layers.filter((layer) => (layer.fromFrame ?? 0) <= toFrame && (layer.toFrame ?? Infinity) >= fromFrame);
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const plates: PlateFrames = new Map();
  const media: unknown[] = [];
  for (const layer of layers) {
    const first = Math.max(fromFrame, layer.fromFrame ?? 0);
    const last = Math.min(toFrame, layer.toFrame ?? Infinity);
    if (layer.kind === 'photo_plate' || layer.kind === 'video_plate') {
      const samples = new Map<number, StageLayerSource | undefined>();
      plates.set(layer.id, samples);
      const digests = new Map<number, unknown>();
      for (let frame = first; frame <= last; frame++) {
        const index = plateFrameIndex(layer, frame);
        if (samples.has(index)) continue;
        const source = decodePlateFrame(layer, index, opts);
        // A video decoder may reuse its output buffer for each new source frame.
        const snapshot = source && { ...source, rgba: source.rgba.slice() };
        samples.set(index, snapshot);
        digests.set(index, snapshot && { ...snapshot, rgba: sha256Hex(snapshot.rgba) });
      }
      media.push([layer.id, [...digests].map(([i, digest]) => [i, digest ?? null])]);
    }
    if (layer.kind === 'mesh_cartridge' && layer.subject.kind === 'mesh_import') {
      media.push([layer.id, opts.meshesByPath?.get(layer.subject.meshPath!)?.sha256 ?? null]);
    }
    if (layer.kind === 'sdf_march' && opts.audioEnvelopes) {
      media.push(hashSdfMarchAudioInputs(layer, first, last, opts.audioEnvelopes));
    }
    if (layer.kind === 'cel_overlay' && layer.cel.mode === 'sequence') {
      const { fps, framePaths } = layer.cel;
      const paths = new Set(framePaths?.slice(celFrameIndex(first, fps), celFrameIndex(last, fps) + 1));
      media.push([layer.id, [...paths].map((path) => {
        const asset = opts.sequenceFrames && Object.hasOwn(opts.sequenceFrames, path) ? opts.sequenceFrames[path] : undefined;
        return [path, asset ? hashSequenceFrame(asset) : null];
      })]);
    }
  }
  const audio = (stage?.signalDrivers ?? []).flatMap(({ channel, sourceLayerId, targetLayerId, id }) => {
    const target = byId.get(targetLayerId);
    if (!target || (channel !== 'audio_rms' && channel !== 'audio_transient')) return [];
    const first = Math.max(fromFrame, target.fromFrame ?? 0);
    const last = Math.min(toFrame, target.toFrame ?? Infinity);
    return [[id, Array.from({ length: last - first + 1 }, (_, i) =>
      sampleSignalAudio(opts.audioEnvelopes, sourceLayerId, channel, first + i))]];
  });
  const blackoutTriggers = blackoutTriggerInputs(film.lanes.edit?.events, fromFrame, toFrame, opts.audioEnvelopes);
  const hasHud = layers.some(({ kind }) => kind === 'hud_overlay');
  const waveform = hasHud && opts.waveform ? Array.from(opts.waveform, (sample) => Number.isFinite(sample) ? sample : 0) : undefined;
  const cacheKey = hashJson({
    pipeline: 'sakugra.alchemy-shot/1', shot: hashFilmShot(film, shotIndex, width, height),
    backgroundHex, pixelsPerUnit, motionBlurSamples, media, audio, waveform,
    blackoutTriggers: blackoutTriggers.length ? blackoutTriggers : undefined,
    hudDuration: hasHud ? film.header.durationFrames : undefined,
  });
  return { cacheKey, plates };
}

/** Render one frame from a validated FilmDoc and its decoded, zero-AI inputs. */
export function renderDeclarativeAlchemyFrame(film: FilmDoc, frame: number, opts: DeclarativeAlchemyOptions): DeclarativeAlchemyFrame {
  checkOptions(opts);
  const state = resolveFilmFrameState(film, frame);
  const inputs = state.receiptCard ? shotInputs(film, state.shotIndex, opts) : undefined;
  return renderFrame(film, state, opts, inputs?.cacheKey, inputs?.plates);
}

/** Render the complete film and verify the receipt binding its manifest to the ordered RGBA frame hashes. */
export function renderDeclarativeAlchemyFilm(film: FilmDoc, opts: DeclarativeAlchemyOptions): DeclarativeAlchemyFilm {
  checkOptions(opts);
  const filmSha256 = hashFilm(film);
  const frames: Uint8Array[] = [];
  const scale = film.lanes.stage?.processProof4Panel ? 2 : 1;
  const width = opts.width * scale;
  const height = opts.height * scale;
  let hits = 0;
  for (const [shotIndex, shot] of film.lanes.shots.entries()) {
    const { cacheKey, plates } = shotInputs(film, shotIndex, opts);
    const cached = opts.cache?.getShotFrames(cacheKey);
    const count = shot.toFrame - shot.fromFrame + 1;
    if (cached?.length === count && cached.every((rgba) => rgba.length === width * height * 4)) {
      for (const rgba of cached) frames.push(rgba);
      hits++;
      continue;
    }
    const rendered: Uint8Array[] = [];
    for (let frame = shot.fromFrame; frame <= shot.toFrame; frame++) {
      const { rgba } = renderFrame(film, resolveFilmFrameState(film, frame), opts, cacheKey, plates);
      rendered.push(rgba);
      frames.push(rgba);
    }
    opts.cache?.setShotFrames(cacheKey, rendered);
  }
  const frameSha256 = frames.map(sha256Hex);
  const { fps } = film.header;
  const manifestBytes = utf8(canonicalJson({ schema: 'sakugra.alchemy-frames/1', filmSha256, width, height, fps, frameSha256 }));
  const sha256 = sha256Hex(manifestBytes);
  const cartridges = [
    ...film.lanes.shots.map((shot) => shot.cartridgeId),
    ...(film.lanes.stage?.layers.flatMap((layer) => layer.cartridgeId ?? []) ?? []),
  ];
  const receipt = createProvenanceReceipt({
    bundleId: film.header.slug, seed: opts.seed ?? 0,
    styleCartridges: [...new Set(cartridges.map((id) => resolveStyleCartridge(id)!.id))],
    kernels: ['perspective-stage', 'cartridge-cut-peel', 'three-point-light', 'real-world-plates', 'cel-overlay',
      'signal-coupling', 'layer-compositor', 'editorial-type', 'visual-silence', 'receipt-card'],
    assets: [{ path: MANIFEST_PATH, format: 'json', bytes: manifestBytes.length, sha256 }],
    computeMode: 'cpu_exact', renderBackend: 'film-alchemy',
  });
  const errors = verifyProvenanceReceipt(receipt, { [MANIFEST_PATH]: manifestBytes });
  if (errors.length) throw new Error(`Alchemy receipt verification failed: ${errors.join(', ')}`);
  return { width, height, fps, frames, frameSha256, manifestBytes, sha256, receipt,
    cacheStats: { hits, misses: film.lanes.shots.length - hits } };
}
