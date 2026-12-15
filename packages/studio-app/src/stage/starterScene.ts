/**
 * Starter Sakugra Atelier Stage Bundle (`starterScene.ts`).
 *
 * Synthesizes a deterministic 128 BPM soundtrack + envelopes via `@sakugra/mocap-bridge`
 * and pairs it with a validated `StageSceneDoc` featuring an atelier lead rig,
 * the 21-joint `HERO_HAND_ACTOR`, a `SHATTER_VESSEL` triggered on a real snare transient,
 * `DOORWAY_PORTAL`, `CRT_DESK`, and transient-snapped camera cuts.
 */
import { SCHEMA_VERSION, StageSceneDoc, assertValid, type AudioAnalysisSpec } from '@sakugra/contracts';
import { analyzeBreakcorePcm, encodeStereoWav16, synthesizeStarterBreakcoreStereo } from '@sakugra/mocap-bridge';

export interface StageBundle {
  doc: StageSceneDoc;
  audio: AudioAnalysisSpec;
  wavBytes: Uint8Array;
}

export function createStarterStageBundle(opts: { durationSec?: number; bpm?: number; seed?: number } = {}): StageBundle {
  const duration = opts.durationSec ?? 6.4;
  const bpm = opts.bpm ?? 128;
  const seed = opts.seed ?? 128;

  const pcm = synthesizeStarterBreakcoreStereo(duration, 44100, seed);
  const wavBytes = encodeStereoWav16(pcm.left, pcm.right, pcm.sampleRate);
  const analysis = analyzeBreakcorePcm(pcm.mono, pcm.sampleRate);
  const tr = analysis.transients;
  const pickTransient = (targetSec: number): number => {
    if (!tr.length) return Math.round(targetSec * 1000) / 1000;
    let best = tr[0].t;
    let bestDist = Math.abs(best - targetSec);
    for (let i = 1; i < tr.length; i++) {
      const d = Math.abs(tr[i].t - targetSec);
      if (d < bestDist) {
        bestDist = d;
        best = tr[i].t;
      }
    }
    return Math.round(best * 1000) / 1000;
  };

  const tCut1 = Math.max(0.2, pickTransient(Math.min(duration * 0.28, 1.48)));
  const tShatter = Math.max(0.25, pickTransient(Math.min(duration * 0.35, 1.48)));
  const tCut2 = Math.max(tCut1 + 0.25, pickTransient(duration * 0.66));

  const doc: StageSceneDoc = {
    schema_version: SCHEMA_VERSION,
    slug: 'sakugra_studio_starter',
    title: 'Sakugra Atelier — Studio Cutaway',
    bpm,
    fps: 60,
    duration,
    aspect: '16:9',
    audioFile: null,
    actors: [
      {
        id: 'atelier_lead',
        name: 'Atelier Rig Lead',
        renderMode: 'SAKUGRA_ACTOR',
        character: 'atelier_lead',
        weapon: null,
        scale: 1,
        position: [0.38, 0, -0.25],
        rotation: [0, -24, 0],
        accentHex: 'd6361f',
        clips: [{ id: 'clip_idle', stateOrClip: 'idle_armed', start: 0, duration, inOffset: 0, speed: 1, loop: true }],
      },
      {
        id: 'hero_hand',
        name: 'Hero Hand Rig',
        renderMode: 'HERO_HAND_ACTOR',
        character: 'hero_hand',
        weapon: null,
        scale: 0.85,
        position: [-0.42, 1.06, 0.28],
        rotation: [0, 12, 0],
        accentHex: 'dce8ff',
        clips: [{ id: 'clip_strike', stateOrClip: 'whip_strike', start: 0, duration, inOffset: 0, speed: 1, loop: false }],
      },
    ],
    props: [
      {
        id: 'sculpted_vessel',
        name: 'Sculpted Vessel',
        kind: 'SHATTER_VESSEL',
        position: [-0.18, 0, 0.18],
        rotation: [0, 0, 0],
        scale: 1,
        triggerTime: tShatter,
        shardCount: 38,
        impulse: 3.9,
        seed: 14809,
        accentHex: 'd6361f',
      },
      {
        id: 'studio_arch',
        name: 'Studio Archway',
        kind: 'DOORWAY_PORTAL',
        position: [0, 0, -1.85],
        rotation: [0, 0, 0],
        scale: 1,
        accentHex: '2f5ce0',
      },
      {
        id: 'monitor_console',
        name: 'Studio Console',
        kind: 'CRT_DESK',
        position: [1.18, 0, -0.75],
        rotation: [0, -18, 0],
        scale: 1,
        triggerTime: tCut2,
        accentHex: '2f5ce0',
      },
    ],
    cameras: [
      {
        id: 'cam_wide',
        name: 'Wide Studio',
        fov: 46,
        position: [0.08, 1.38, 2.85],
        target: [0.05, 1.02, -0.2],
        handheldShake: 0.015,
        rollDeg: 0,
      },
      {
        id: 'cam_hand_impact',
        name: 'Vessel Close-Up',
        fov: 38,
        position: [-0.62, 1.24, 1.35],
        target: [-0.18, 1.02, 0.18],
        handheldShake: 0.045,
        rollDeg: -2,
      },
      {
        id: 'cam_low_hero',
        name: 'Hero Low Angle',
        fov: 50,
        position: [0.74, 0.68, 1.95],
        target: [0.18, 1.18, -0.25],
        rollDeg: -4,
        handheldShake: 0.025,
      },
    ],
    cameraCuts: [
      { id: 'cut_intro', cameraId: 'cam_wide', start: 0, end: tCut1, transition: 'HARD_CUT', label: 'Intro Wide' },
      { id: 'cut_shatter', cameraId: 'cam_hand_impact', start: tCut1, end: tCut2, transition: 'NEGATIVE_FLASH', label: 'Impact Close-Up' },
      { id: 'cut_aftermath', cameraId: 'cam_low_hero', start: tCut2, end: duration, transition: 'DATAMOSH_BLEED', label: 'Hero Follow-Through' },
    ],
    fxRack: {
      bypassRaw: false,
      causalPrerollFrames: 12,
      params: {
        xeroxAmount: { base: 0.42, modSource: 'sub', modDepth: 0.22 },
        asciiMix: { base: 0.54, modSource: 'pad', modDepth: 0.18 },
        quadtreeMix: { base: 0.38, modSource: 'snare', modDepth: 0.35 },
        datamoshSmear: { base: 0.18, modSource: 'snare', modDepth: 0.42 },
        sliceTear: { base: 0.06, modSource: 'snare', modDepth: 0.55 },
        negFlash: { base: 0, modSource: 'none', modDepth: 0 },
        selectiveGlow: { base: 0.76, modSource: 'pad', modDepth: 0.15 },
        scanZScatter: { base: 0.08, modSource: 'sub', modDepth: 0.25 },
        splitWipe: { base: 0, modSource: 'none', modDepth: 0 },
      },
      curves: {
        negFlash: [
          { t: Math.max(0, Math.round((tShatter - 0.02) * 1000) / 1000), v: 0 },
          { t: tShatter, v: 0.92 },
          { t: Math.min(duration, Math.round((tShatter + 0.14) * 1000) / 1000), v: 0 },
        ],
      },
    },
  };

  assertValid(StageSceneDoc, doc, 'starter StageSceneDoc');
  return { doc, audio: analysis, wavBytes };
}
