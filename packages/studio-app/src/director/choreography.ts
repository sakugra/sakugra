/**
 * High-Leverage Procedural Breakcore Choreography Macros (`choreography.ts`).
 *
 * Pure transformations over `StageSceneDoc` + `AudioAnalysisSpec`:
 *  - `cutOnEveryTransient`: generates transient-snapped `cameraCuts` across the timeline.
 *  - `shatterAtPeak`: snaps a `SHATTER_VESSEL` prop's `triggerTime` to the strongest Amen peak
 *    and injects a synchronized `negFlash` flash-cut curve.
 *  - `pulseFxOnEnvelope`: binds any FX rack channel (`xeroxAmount`, `sliceTear`, etc.) to an
 *    audio envelope (`sub`, `snare`, `pad`).
 */
import { StageSceneDoc, assertValid, type AudioAnalysisSpec, type StageCameraCut } from '@sakugra/contracts';
import { type FxParamKey } from '../stage/fxCompositor.ts';

export function cutOnEveryTransient(
  doc: StageSceneDoc,
  audio: AudioAnalysisSpec,
  opts: {
    minStrength?: number;
    minCutDurationSec?: number;
    cameraCycle?: readonly string[];
    transitions?: readonly StageCameraCut['transition'][];
  } = {},
): StageSceneDoc {
  const next = structuredClone(doc);
  const minStrength = opts.minStrength ?? 0.55;
  const minDur = opts.minCutDurationSec ?? 0.32;
  const cams = opts.cameraCycle?.length ? opts.cameraCycle : next.cameras.map((c) => c.id);
  const transitions: readonly StageCameraCut['transition'][] = opts.transitions?.length
    ? opts.transitions
    : ['HARD_CUT', 'DATAMOSH_BLEED', 'NEGATIVE_FLASH'];

  const cutPoints: number[] = [0];
  let lastT = 0;
  for (const tr of audio.transients) {
    if (tr.t <= 0.1 || tr.t >= next.duration - minDur) continue;
    if (tr.strength < minStrength) continue;
    if (tr.t - lastT < minDur) continue;
    cutPoints.push(tr.t);
    lastT = tr.t;
  }

  const cuts: StageCameraCut[] = [];
  for (let i = 0; i < cutPoints.length; i++) {
    const start = cutPoints[i];
    const end = i + 1 < cutPoints.length ? cutPoints[i + 1] : next.duration;
    const cameraId = cams[i % cams.length];
    cuts.push({
      id: `cut_${i}`,
      cameraId,
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      transition: i === 0 ? 'HARD_CUT' : transitions[i % transitions.length],
      label: `Beat Cut ${i + 1} (${cameraId})`,
    });
  }
  next.cameraCuts = cuts;
  assertValid(StageSceneDoc, next, 'cutOnEveryTransient');
  return next;
}

export function shatterAtPeak(doc: StageSceneDoc, audio: AudioAnalysisSpec, propId?: string): StageSceneDoc {
  const next = structuredClone(doc);
  const vessel = next.props.find((p) => (propId ? p.id === propId : p.kind === 'SHATTER_VESSEL'));
  if (!vessel) return next;

  let peakT = Math.min(next.duration * 0.45, 1.48);
  let bestStrength = -1;
  for (const tr of audio.transients) {
    if (tr.t < 0.2 || tr.t > next.duration - 0.3) continue;
    if (tr.strength > bestStrength) {
      bestStrength = tr.strength;
      peakT = tr.t;
    }
  }
  peakT = Math.round(peakT * 1000) / 1000;
  vessel.triggerTime = peakT;
  next.fxRack.curves.negFlash = [
    { t: Math.max(0, Math.round((peakT - 0.02) * 1000) / 1000), v: 0 },
    { t: peakT, v: 0.95 },
    { t: Math.min(next.duration, Math.round((peakT + 0.14) * 1000) / 1000), v: 0 },
  ];
  assertValid(StageSceneDoc, next, 'shatterAtPeak');
  return next;
}

export function pulseFxOnEnvelope(
  doc: StageSceneDoc,
  paramKey: FxParamKey,
  modSource: 'none' | 'sub' | 'snare' | 'pad',
  base: number,
  modDepth: number,
): StageSceneDoc {
  const next = structuredClone(doc);
  next.fxRack.params[paramKey] = {
    base: Math.max(0, Math.min(1.25, base)),
    modSource,
    modDepth: Math.max(-1.25, Math.min(1.25, modDepth)),
  };
  assertValid(StageSceneDoc, next, 'pulseFxOnEnvelope');
  return next;
}
