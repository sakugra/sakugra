import {
  PI, TAU, clamp01, cos, pow, sin,
  type FilmDoc, type FilmShot, type Image, type PerspectiveCameraSpec, type StageLayerSpec,
} from '@sakugra/contracts';
import {
  evalPerspectiveCamera, type CartridgeGbuffer, type StageLayerSource,
} from '@sakugra/pixel-renderer';
import { renderSdfSceneWithHooks } from '@sakugra/pixel-renderer/sdf';
import type { FilmFrameState } from './filmTimeline.ts';
import type { ShotPeelPasses } from './shotPeel.ts';
import { sampleSignalAudio, type SignalAudioEnvelopes } from './signalCoupling.ts';

export type SdfMarchLayer = Extract<StageLayerSpec, { kind: 'sdf_march' }>;

export interface SdfMarchStageOptions {
  readonly layer: SdfMarchLayer;
  readonly film: FilmDoc;
  readonly state: FilmFrameState;
  readonly width: number;
  readonly height: number;
  readonly pixelsPerUnit?: number;
  readonly audioEnvelopes?: SignalAudioEnvelopes;
  readonly hasPeel: boolean;
  readonly stylePasses: (passes: ShotPeelPasses) => Image;
}

/** Resolve the active perspective camera spec for a FilmShot. */
export function cameraForShot(shot: FilmShot): PerspectiveCameraSpec {
  const { camera } = shot;
  return shot.perspectiveCamera ?? {
    position: camera.position, target: camera.target, rollDeg: camera.rollDeg,
    fovDeg: camera.fov, near: 0.01, far: 1000,
    motionBlurShutter: 'mode' in camera ? (camera.shutterAngleDeg ?? 0) / 360 : undefined,
  };
}

/** Convert a renderer CartridgeGbuffer into ShotPeelPasses with default flat normals and full shadow mask. */
export function cartridgePasses(gbuffer: CartridgeGbuffer): ShotPeelPasses {
  const { width, height, diffuseRgba: baseToneRgba, depth } = gbuffer;
  const pixels = width * height;
  const normalRgba = gbuffer.normalRgba ?? new Uint8Array(pixels * 4);
  if (!gbuffer.normalRgba) {
    for (let i = 0; i < pixels; i++) normalRgba.set([128, 128, 255, baseToneRgba[i * 4 + 3]], i * 4);
  }
  return {
    width, height, baseToneRgba, normalRgba, depth,
    partIds: gbuffer.partIds ?? new Uint8Array(pixels),
    shadowMask: gbuffer.shadowMask ?? new Uint8Array(pixels).fill(255),
  };
}

/** Resolve an `sdf_march` stage layer by driving `renderCrownOfAshSdfGbuffer` with audio or beat-grid envelopes. */
export function renderSdfMarchStageLayer({
  layer, film, state, width, height, pixelsPerUnit, audioEnvelopes, hasPeel, stylePasses,
}: SdfMarchStageOptions): StageLayerSource {
  const { frame } = state;
  const fps = film.header.fps;
  const bpm = layer.bpm ?? film.header.bpm ?? 128;
  const startFrame = layer.startFrame ?? layer.fromFrame ?? 0;
  const localFrame = frame - startFrame;
  const audioId = layer.audioLayerId ?? 'music';
  const hasAudio = audioEnvelopes !== undefined && (
    Object.hasOwn(audioEnvelopes, audioId)
    || Object.hasOwn(audioEnvelopes, 'kick')
    || Object.hasOwn(audioEnvelopes, 'bass')
  );
  let kick: number;
  let bass: number;
  let rms: number;
  if (hasAudio) {
    const kickSrc = audioEnvelopes && Object.hasOwn(audioEnvelopes, 'kick') ? 'kick' : audioId;
    kick = sampleSignalAudio(audioEnvelopes, kickSrc, 'audio_transient', frame);
    rms = sampleSignalAudio(audioEnvelopes, audioId, 'audio_rms', frame);
    bass = audioEnvelopes && Object.hasOwn(audioEnvelopes, 'bass')
      ? sampleSignalAudio(audioEnvelopes, 'bass', 'audio_rms', frame)
      : clamp01(rms * 0.85 + kick * 0.25);
  } else {
    const beatFrames = (60 / bpm) * fps;
    const beatPos = (((localFrame % beatFrames) + beatFrames) % beatFrames) / beatFrames;
    kick = pow(1 - beatPos, 4);
    bass = 0.45 + 0.45 * pow(1 - beatPos, 2);
    rms = 0.50 + 0.35 * (0.5 + 0.5 * sin((TAU * localFrame) / (beatFrames * 4)));
  }
  const gbuf = renderSdfSceneWithHooks({
    scene: layer.scene,
    frame,
    startFrame,
    fps,
    bpm,
    kick,
    bass,
    rms,
    width,
    height,
    marchWidth: layer.marchWidth,
    marchHeight: layer.marchHeight,
    enableXrayScan: layer.enableXrayScan,
    sceneParams: layer.sceneParams,
  });
  let worldSize: { worldWidth: number; worldHeight: number } | undefined;
  if (pixelsPerUnit === undefined) {
    const cam = evalPerspectiveCamera(cameraForShot(state.shot), frame);
    const dx = cam.position[0] - layer.transform.position[0];
    const dy = cam.position[1] - layer.transform.position[1];
    const dz = cam.position[2] - layer.transform.position[2];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist > 1e-6) {
      const halfFov = (cam.fovDeg * PI) / 360;
      const worldHeight = (2 * dist * sin(halfFov)) / cos(halfFov);
      worldSize = { worldWidth: worldHeight * (width / height), worldHeight };
    }
  }
  if (layer.cartridgeId !== undefined || hasPeel) {
    const styled = stylePasses(cartridgePasses(gbuf));
    return {
      ...styled,
      ...worldSize,
      filter: 'nearest',
    };
  }
  return {
    width: gbuf.width,
    height: gbuf.height,
    rgba: gbuf.diffuseRgba,
    ...worldSize,
    filter: 'nearest',
  };
}

/** Deterministic per-frame audio envelope digest tuple for `sdf_march` shot Merkle caching. */
export function hashSdfMarchAudioInputs(
  layer: SdfMarchLayer,
  first: number,
  last: number,
  audioEnvelopes: SignalAudioEnvelopes,
): readonly [string, readonly (readonly [number, number])[]] {
  const audioId = layer.audioLayerId ?? 'music';
  return [
    layer.id,
    Array.from({ length: last - first + 1 }, (_, i) => [
      sampleSignalAudio(audioEnvelopes, audioId, 'audio_rms', first + i),
      sampleSignalAudio(audioEnvelopes, audioId, 'audio_transient', first + i),
    ]),
  ];
}
