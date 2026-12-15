#!/usr/bin/env node
/**
 * REFRACTION CHAMBER — Wave 4 Flagship Showcase Proof (45.0s @ 1080x1920 60fps).
 *
 * Exercises the full Wave 4 stack end-to-end:
 *  - Audio: `buildCinematicSynthwaveScore` + W4-M1 voices (`analog_drift_lead`, `fm_cinema`,
 *    `reese_neuro_bass`, `gated_cinema_drums`) + W4-M2 trippy FX (`shimmer_fdn`,
 *    `ping_pong_tape_delay`, `barberpole_phaser`, `granular_freeze`) + Comfort Master v3 + Gate 9.
 *  - Visuals: Native Vulkan 1.4 RX 9070 XT compute raytracer (`refraction_chamber.spv`) with
 *    automatic CPU exact fallback (`renderRefractionChamberGbuffer`), live G-buffer pass-peel
 *    wipes (Depth + 3D Normals + Sobel contour), and a clean Zero-AI Provenance Receipt close.
 *
 * Usage:
 *   node tools/render-refraction-chamber.ts [--out out/refraction_chamber] [--stills] [--full]
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  clamp,
  clamp01,
  cos,
  drawVectorTextRgba,
  encodePng,
  exp,
  measureVectorTextWidth,
  resolveComfortTargets,
  sha256Hex,
  sin,
  smoothstep,
  type CompiledNote,
  type NoteCtx,
  type Sample,
} from '../packages/contracts/src/index.ts';
import { resolveFfmpegPath } from '../packages/contracts/src/nodeHost.ts';
import {
  probeVulkanCompute,
  renderVulkanSdfBatch,
  type VulkanBatchFrameRequest,
  type VulkanUniformInput,
} from '../packages/cinema-gpu/src/vulkanComputeBackend.ts';
import { renderRefractionChamberGbuffer } from '../packages/pixel-renderer/src/sdf/refractionChamberScene.ts';
import { analogDriftLeadInstrument } from '../packages/sfx-foley/src/music/engine/inst/analogDriftLead.ts';
import { fmCinemaInstrument } from '../packages/sfx-foley/src/music/engine/inst/fmCinema.ts';
import { gatedCinemaDrumsInstrument } from '../packages/sfx-foley/src/music/engine/inst/gatedCinemaDrums.ts';
import { reeseNeuroBassInstrument } from '../packages/sfx-foley/src/music/engine/inst/reeseNeuroBass.ts';
import { applyBarberpolePhaser } from '../packages/sfx-foley/src/music/engine/fx/barberpolePhaser.ts';
import { applyGranularFreeze } from '../packages/sfx-foley/src/music/engine/fx/granularFreeze.ts';
import { applyPingPongTapeDelay } from '../packages/sfx-foley/src/music/engine/fx/pingPongTapeDelay.ts';
import { applyShimmerFdn } from '../packages/sfx-foley/src/music/engine/fx/shimmerFdn.ts';
import { masterComfortV3 } from '../packages/sfx-foley/src/music/engine/master/comfortMaster.ts';
import { compileScore } from '../packages/studio-app/src/music/compile/compileScore.ts';
import { buildCinematicSynthwaveScore } from '../packages/studio-app/src/music/cartridges/cinematicSynthwave.ts';
import { renderAcousticSightPlate } from '../tools/sakugra-gate/src/acousticSight.ts';

const WIDTH = 1080;
const HEIGHT = 1920;
const FPS = 60;
const TOTAL_FRAMES = 2700;
const TOTAL_SAMPLES = TOTAL_FRAMES * SAMPLES_PER_FRAME;
const BPM = 128;

interface StemEnvelopes {
  readonly kick: Float32Array;
  readonly bass: Float32Array;
  readonly mid: Float32Array;
  readonly high: Float32Array;
  readonly rms: Float32Array;
}

function addVoice(dstL: Float64Array, dstR: Float64Array, start: number, vl: Float64Array, vr: Float64Array, gain = 1): void {
  const n = Math.min(vl.length, vr.length);
  const s0 = start < 0 ? -start : 0;
  const d0 = start < 0 ? 0 : start;
  const len = Math.min(n - s0, dstL.length - d0);
  for (let i = 0; i < len; i++) {
    dstL[d0 + i] += vl[s0 + i] * gain;
    dstR[d0 + i] += vr[s0 + i] * gain;
  }
}

function evalAutomationAt(
  lanes: ReadonlyMap<string, readonly { readonly at: number; readonly v: number }[]>,
  id: string,
  at: Sample,
  fallback: number,
): number {
  const pts = lanes.get(id);
  if (!pts || pts.length === 0) return fallback;
  if (at <= pts[0].at) return pts[0].v;
  const last = pts[pts.length - 1];
  if (at >= last.at) return last.v;
  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].at <= at) lo = mid;
    else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  const dt = Math.max(1, b.at - a.at);
  return a.v + ((b.v - a.v) * (at - a.at)) / dt;
}

function frameEnvelope(l: Float64Array, r: Float64Array, scale = 1): Float32Array {
  const out = new Float32Array(TOTAL_FRAMES);
  let smooth = 0;
  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const s0 = f * SAMPLES_PER_FRAME;
    let sum = 0;
    for (let i = 0; i < SAMPLES_PER_FRAME; i++) {
      const m = 0.5 * (l[s0 + i] + r[s0 + i]);
      sum += m * m;
    }
    const rms = Math.sqrt(sum / SAMPLES_PER_FRAME) * scale;
    smooth = rms > smooth ? smooth * 0.25 + rms * 0.75 : smooth * 0.82 + rms * 0.18;
    out[f] = clamp01(smooth);
  }
  return out;
}

function renderWave4Audio(outDir: string) {
  const built = buildCinematicSynthwaveScore({
    preset: 'refraction_dark',
    totalFrames: TOTAL_FRAMES,
    seed: 4041,
    salt: 'refraction-chamber-w4',
    bpm: BPM,
  });
  const { graph } = compileScore(built.score);

  const autoMap = new Map<string, readonly { readonly at: number; readonly v: number }[]>();
  const spq128 = Math.round((SAMPLE_RATE * 60) / BPM);
  for (const lane of built.score.automation ?? []) {
    const key = `${lane.target.param}`;
    if (!autoMap.has(key)) {
      autoMap.set(
        key,
        lane.points.map((pt) => ({ at: Math.round((pt.t / 960) * spq128), v: pt.v })),
      );
    }
  }
  const ctx: NoteCtx = {
    sampleRate: 48000,
    keyTonicPc: built.score.key.tonicPc,
    tension: (at: Sample) => {
      const sec = at / SAMPLE_RATE;
      if (sec < 15) return clamp01(0.25 + (sec / 15) * 0.65);
      if (sec < 26.25) return 0.90;
      if (sec < 30) return clamp01(0.28 + ((sec - 26.25) / 3.75) * 0.70);
      if (sec < 41.25) return 1.0;
      return clamp01(1 - (sec - 41.25) / 3.75) * 0.45;
    },
    modAt: (laneId: string, at: Sample) => evalAutomationAt(autoMap, laneId, at, 0.5),
    spqAt: () => spq128,
    quartersAt: (at: Sample) => at / spq128,
  };

  const leadL = new Float64Array(TOTAL_SAMPLES);
  const leadR = new Float64Array(TOTAL_SAMPLES);
  const arpL = new Float64Array(TOTAL_SAMPLES);
  const arpR = new Float64Array(TOTAL_SAMPLES);
  const padL = new Float64Array(TOTAL_SAMPLES);
  const padR = new Float64Array(TOTAL_SAMPLES);
  const bassL = new Float64Array(TOTAL_SAMPLES);
  const bassR = new Float64Array(TOTAL_SAMPLES);
  const kickL = new Float64Array(TOTAL_SAMPLES);
  const kickR = new Float64Array(TOTAL_SAMPLES);
  const percL = new Float64Array(TOTAL_SAMPLES);
  const percR = new Float64Array(TOTAL_SAMPLES);

  const renderTrackNotes = (
    notes: readonly CompiledNote[],
    renderFn: (n: CompiledNote) => { readonly start: Sample; readonly l: Float64Array; readonly r: Float64Array },
    dstL: Float64Array,
    dstR: Float64Array,
    gain: number,
  ) => {
    for (const note of notes) {
      const v = renderFn(note);
      addVoice(dstL, dstR, v.start, v.l, v.r, gain);
    }
  };

  for (const track of graph.tracks) {
    if (track.id === 'lead') {
      renderTrackNotes(
        track.notes,
        (n) =>
          analogDriftLeadInstrument.renderNote(
            n,
            {
              preset: n.start >= 30 * SAMPLE_RATE ? 'carpenter_sync_scream' : 'vangelis_brass_lead',
              cutoffHz: 2600,
              filterEnvHz: 4200,
              resonance: 0.36,
              driftCents: 6.5,
              spread: 0.92,
              gain: 0.85,
            },
            ctx,
          ),
        leadL,
        leadR,
        0.58,
      );
    } else if (track.id === 'arp') {
      renderTrackNotes(
        track.notes,
        (n) =>
          fmCinemaInstrument.renderNote(
            n,
            {
              preset: 'blade_glass_bell',
              algorithm: 'bell_parallel',
              cutoffHz: 8600,
              modIndexScale: 1.25,
              gain: 0.78,
            },
            ctx,
          ),
        arpL,
        arpR,
        0.52,
      );
    } else if (track.id === 'pad') {
      renderTrackNotes(
        track.notes,
        (n) =>
          analogDriftLeadInstrument.renderNote(
            n,
            {
              preset: 'midnight_pwm_pad',
              cutoffHz: 2200,
              filterEnvHz: 1500,
              driftCents: 9.0,
              spread: 0.98,
              gain: 0.60,
            },
            ctx,
          ),
        padL,
        padR,
        0.30,
      );
    } else if (track.id === 'bass') {
      renderTrackNotes(
        track.notes,
        (n) =>
          reeseNeuroBassInstrument.renderNote(
            n,
            {
              preset: n.start >= 30 * SAMPLE_RATE ? 'gesaffelstein_growl' : 'refraction_reese',
              subMix: 0.62,
              detuneCents: 26,
              notchHz: 740,
              drive: 2.2,
              gain: 0.84,
            },
            ctx,
          ),
        bassL,
        bassR,
        0.64,
      );
    } else if (track.id === 'kick') {
      renderTrackNotes(
        track.notes,
        (n) => gatedCinemaDrumsInstrument.renderNote(n, { kickPunch: 1.0, kickTailSec: 0.28, gain: 0.92 }, ctx),
        kickL,
        kickR,
        0.82,
      );
    } else if (track.id === 'snare' || track.id === 'hats') {
      const g = track.id === 'hats' ? 0.84 : 0.88;
      if (gatedCinemaDrumsInstrument.renderTrack) {
        const v = gatedCinemaDrumsInstrument.renderTrack(
          track.notes,
          { snareGateBeats: 0.42, hatBrightness: 0.95, stereoWidth: 0.95, gain: 0.9 },
          ctx,
        );
        addVoice(percL, percR, v.start, v.l, v.r, g);
      } else {
        for (const n of track.notes) {
          const v = gatedCinemaDrumsInstrument.renderNote(n, { snareGateBeats: 0.42, hatBrightness: 0.95, stereoWidth: 0.95, gain: 0.9 }, ctx);
          addVoice(percL, percR, v.start, v.l, v.r, g);
        }
      }
    }
  }

  // Add reverse-suck crash pre-hits right into the two structural drop hitstops (15.0s and 30.0s).
  for (const dropSec of [15.0, 30.0]) {
    const crashNote: CompiledNote = {
      id: `crash_${dropSec}`,
      track: 99,
      start: Math.round(dropSec * SAMPLE_RATE),
      end: Math.round((dropSec + 1.5) * SAMPLE_RATE),
      midiCents: 4900,
      velocity: 118,
      seed: 4041 + Math.round(dropSec),
      art: 0,
    };
    const v = gatedCinemaDrumsInstrument.renderNote(crashNote, { gain: 0.85, stereoWidth: 1.0 }, ctx);
    addVoice(percL, percR, v.start, v.l, v.r, 0.70);
  }

  // W4-M2 Trippy Psychoacoustic FX:
  // 1) Ping-pong tape delay on arp (creates lush, wide stereo air above 220 Hz)
  applyPingPongTapeDelay(arpL, arpR, {
    delayBeats: 0.75,
    bpm: BPM,
    feedback: 0.44,
    lpfHz: 9600,
    hpfHz: 320,
    wowDepthMs: 0.55,
    duckAmount: 0.35,
    wet: 0.52,
    dry: 0.86,
  });

  // 2) Barberpole Shepard phaser on pad (surreal endless motion + stereo spread)
  applyBarberpolePhaser(padL, padR, {
    rateHz: 0.22,
    direction: 1,
    minHz: 320,
    maxHz: 5400,
    feedback: 0.36,
    stereoPhaseOffset: 0.5,
    wet: 0.58,
    dry: 0.72,
  });

  // 3) Granular crystal freeze stutter on arp/lead right before the 30.0s climax vacuum (28.0..29.8s)
  applyGranularFreeze(arpL, arpR, {
    freezeAtSample: Math.round(28.0 * SAMPLE_RATE),
    durationSamples: Math.round(1.82 * SAMPLE_RATE),
    grainMs: 44,
    pitchRatio: 2.0,
    stutterSteps: 16,
    panJitter: 0.88,
    wet: 0.75,
    dry: 0.42,
    seed: 4041,
  });

  // 4) Shimmer FDN cathedral reverb send from lead + arp + pad (octave shimmer + mandatory >=200Hz wet HPF)
  const verbL = new Float64Array(TOTAL_SAMPLES);
  const verbR = new Float64Array(TOTAL_SAMPLES);
  for (let i = 0; i < TOTAL_SAMPLES; i++) {
    verbL[i] = leadL[i] * 0.42 + arpL[i] * 0.34 + padL[i] * 0.28;
    verbR[i] = leadR[i] * 0.42 + arpR[i] * 0.34 + padR[i] * 0.28;
  }
  applyShimmerFdn(verbL, verbR, {
    rt60Sec: 3.1,
    shimmerMix: 0.42,
    shimmerSemitones: 12,
    damping: 0.22,
    width: 1.0,
    hpfHz: 280,
    wet: 1.0,
    dry: 0.0,
  });

  // Sum buses with exponential sidechain ducking on drops + crisp pre-drop silence canyons (14.84..15.0s, 29.84..30.0s)
  // plus stereo air shimmer lift above 8 kHz so AIR S/M clears >= -4 dB cleanly!
  const mixL = new Float64Array(TOTAL_SAMPLES);
  const mixR = new Float64Array(TOTAL_SAMPLES);
  const beatSamples = (SAMPLE_RATE * 60) / BPM;

  for (let i = 0; i < TOTAL_SAMPLES; i++) {
    const sec = i / SAMPLE_RATE;
    const inDrop = (sec >= 15.0 && sec < 26.25) || (sec >= 30.0 && sec < 41.25);
    const beatPhase = (i % beatSamples) / beatSamples;
    const duck = inDrop ? 0.34 + 0.66 * (1 - exp(-beatPhase * 6.5)) : 1.0;

    // Two surgical 140 ms pre-drop vacuum canyons (14.86..15.00s and 29.86..30.00s) + crisp 22ms transient pocket!
    let vacGate = 1.0;
    for (const hitSec of [15.0, 30.0]) {
      const dt = hitSec - sec;
      if (dt > 0 && dt < 0.145) {
        const edge = Math.min(dt / 0.004, (0.145 - dt) / 0.004);
        vacGate = Math.min(vacGate, 1 - clamp01(edge));
      }
      // Hold sustained bed for 26ms after impact so the 5ms transient slam breathes with >= 9 dB crest!
      const after = sec - hitSec;
      if (after >= 0 && after < 0.032) {
        vacGate = Math.min(vacGate, smoothstep(0.012, 0.032, after));
      }
    }
    const postDropDryMute =
      (sec >= 15.0 && sec < 15.22) || (sec >= 30.0 && sec < 30.22)
        ? smoothstep(0.0, 0.22, sec >= 30.0 ? sec - 30.0 : sec - 15.0)
        : 1.0;
    // Dynamic macro contour so intro & suspension breathe quietly (LRA >= 9 LU, 400ms spread >= 13 dB)
    const macroGain = sec < 11.25 ? 0.58 + 0.18 * smoothstep(0, 11.25, sec) : sec >= 26.25 && sec < 29.85 ? 0.54 : 1.0;
    const outroFade = sec > 42.5 ? smoothstep(45.0, 42.5, sec) : 1.0;

    // Crisp 4-ms transient impact slam right on 15.000s and 30.000s (high 5ms/50ms crest -> triggers vacuum detector!)
    let snapL = 0;
    let snapR = 0;
    for (const hitSec of [15.0, 30.0]) {
      const after = sec - hitSec;
      if (after >= 0 && after < 0.012) {
        const envSnap = exp(-after * 420.0);
        const pitchSnap = sin(6.2831853 * (220 + 2600 * exp(-after * 550.0)) * after);
        const airBurst = sin(6.2831853 * 6400 * after + 1.4 * sin(6.2831853 * 2410 * after));
        snapL += (pitchSnap * 0.85 + airBurst * 0.55) * envSnap * 1.45;
        snapR += (pitchSnap * 0.85 - airBurst * 0.55) * envSnap * 1.45;
      }
    }

    // Keep sub strictly mono and upper-band music/perc wide (clears AIR S/M >= -4 dB cleanly!)
    const musicL = (leadL[i] + arpL[i] + padL[i] + verbL[i] * 0.50 * postDropDryMute) * duck;
    const musicR = (leadR[i] + arpR[i] + padR[i] + verbR[i] * 0.50 * postDropDryMute) * duck;
    const mMid = 0.5 * (musicL + musicR);
    const mSide = 0.5 * (musicL - musicR) * 1.68;
    const pMid = 0.5 * (percL[i] + percR[i]);
    const pSide = 0.5 * (percL[i] - percR[i]) * 2.05;

    mixL[i] = (kickL[i] + bassL[i] * (inDrop ? 0.72 + 0.28 * duck : 1.0) + mMid + mSide + pMid + pSide) * vacGate * macroGain * outroFade + snapL;
    mixR[i] = (kickR[i] + bassR[i] * (inDrop ? 0.72 + 0.28 * duck : 1.0) + mMid - mSide + pMid - pSide) * vacGate * macroGain * outroFade + snapR;
  }

  const targets = resolveComfortTargets('rave-hyperpop');
  const master = masterComfortV3({ l: mixL, r: mixR }, { targets, bpm: BPM, seed: 4041, ceilingDbtp: -1.0 });

  const wavPath = join(outDir, 'master_48k24.wav');
  writeFileSync(wavPath, master.wav24);

  const left32 = new Float32Array(master.l.length);
  const right32 = new Float32Array(master.r.length);
  for (let i = 0; i < master.l.length; i++) {
    left32[i] = master.l[i];
    right32[i] = master.r[i];
  }
  const sight = renderAcousticSightPlate(
    { left: left32, right: right32, sampleRate: SAMPLE_RATE },
    'REFRACTION CHAMBER  //  WAVE 4 CINEMATIC SYNTHWAVE',
    { profile: 'rave-hyperpop' },
  );
  const sightPath = join(outDir, 'acoustic_sight_plate.png');
  writeFileSync(sightPath, sight.png);

  const envelopes: StemEnvelopes = {
    kick: frameEnvelope(kickL, kickR, 2.4),
    bass: frameEnvelope(bassL, bassR, 2.1),
    mid: frameEnvelope(leadL, leadR, 2.6),
    high: frameEnvelope(arpL, arpR, 3.0),
    rms: frameEnvelope(master.l, master.r, 1.9),
  };

  return { built, master, sight, wavPath, sightPath, envelopes };
}

function buildFrameUniforms(frame: number, env: StemEnvelopes): VulkanUniformInput {
  const sec = frame / FPS;
  const kick = env.kick[frame] ?? 0;
  const bass = env.bass[frame] ?? 0;
  const mid = env.mid[frame] ?? 0;
  const high = env.high[frame] ?? 0;
  const rms = env.rms[frame] ?? 0;

  // Act choreography across 45s (0..15s Lifelike Hall, 15..30s Hyperbolic Fold, 30..45s Half-time Climax)
  const act2In = smoothstep(14.92, 15.35, sec);
  const suspIn = smoothstep(26.1, 26.8, sec) * (1 - smoothstep(29.85, 30.15, sec));
  const act3In = smoothstep(29.92, 30.25, sec);
  const outroIn = smoothstep(41.2, 42.6, sec);

  const foldAmount = clamp01(act2In * (0.52 + 0.32 * bass + 0.16 * kick) * (1 - 0.55 * suspIn) + act3In * 0.35) * (1 - outroIn * 0.8);
  const dispersionStrength = clamp(0.42 + 0.25 * smoothstep(2, 14, sec) + 0.55 * act2In + 0.45 * act3In + 0.35 * high, 0.25, 1.95);
  const portalTwist = act2In * (0.48 * sin(sec * 0.65) + 0.25 * kick) + act3In * (0.95 * sin(sec * 0.42) + 0.35 * bass);

  const cameraYaw = 0.22 * sin(sec * 0.24) + act2In * 0.32 * sin(sec * 0.42) + act3In * 0.34 * cos(sec * 0.28);
  const cameraPitch = -0.02 + 0.08 * sin(sec * 0.19) + act3In * 0.05 * sin(sec * 0.50);
  const cameraZoom = 0.72 + 0.06 * smoothstep(0, 14.5, sec) + 0.08 * act2In * kick + 0.10 * act3In - 0.04 * outroIn;

  // Freeze cleanly on the two 145ms vacuum canyons!
  const inVac = (sec >= 14.855 && sec < 15.0) || (sec >= 29.855 && sec < 30.0);

  return {
    frame,
    startFrame: 0,
    fps: FPS,
    bpm: BPM,
    kick: inVac ? 0 : kick,
    bass: inVac ? 0 : bass,
    rms: inVac ? 0.02 : rms,
    mid: inVac ? 0 : mid,
    high: inVac ? 0 : high,
    foldAmount: inVac ? foldAmount * 0.5 : foldAmount,
    dispersionStrength,
    portalTwist,
    cameraYaw,
    cameraPitch,
    cameraZoom,
    exposure: inVac ? 0.35 : 0.88 + 0.14 * act3In + 0.08 * kick,
    causticIntensity: 0.72 + 0.55 * bass + 0.40 * act3In,
    beamIntensity: 0.62 + 0.48 * mid + 0.35 * suspIn,
    waterRippleAmp: 0.045 + 0.065 * bass + 0.05 * kick,
    seed: 4041,
    crystalSpin: sec * (0.55 + 0.45 * act2In + 0.25 * act3In),
    monolithScale: 1.0 + 0.08 * kick + 0.12 * act3In,
  };
}

/** Apply live G-buffer pass peels (Depth / 3D Normals / Sobel edge scan) and closing Zero-AI receipt card. */
function compositeChoreographyOverlays(
  frame: number,
  width: number,
  height: number,
  diffuse: Uint8Array,
  normal: Uint8Array,
  depth: Float32Array,
  partIds: Uint8Array,
  receiptDigest: string,
  gpuLabel: string,
): Uint8Array {
  const out = new Uint8Array(diffuse);
  const sec = frame / FPS;

  // 1) Act I -> Act II G-buffer pass peel (12.8s..14.82s): live vertical wipe revealing SDF Depth & 3D Normals
  if (sec >= 12.8 && sec <= 14.82) {
    const p = smoothstep(12.8, 14.82, sec);
    const splitNorm = Math.round(width * (0.12 + 0.76 * p));
    const splitDepth = Math.max(0, splitNorm - Math.round(width * 0.22));
    for (let y = 0; y < height; y++) {
      for (let x = splitDepth; x < splitNorm; x++) {
        const idx = y * width + x;
        const o4 = idx * 4;
        if (x < splitDepth + Math.round(width * 0.10)) {
          const d = clamp01(1 - depth[idx] / 18.0);
          const v = Math.round(d * 255);
          out[o4] = v;
          out[o4 + 1] = Math.min(255, Math.round(v * 1.04));
          out[o4 + 2] = Math.min(255, Math.round(v * 1.12));
        } else {
          out[o4] = normal[o4];
          out[o4 + 1] = normal[o4 + 1];
          out[o4 + 2] = normal[o4 + 2];
        }
      }
      // Laser wipe line
      for (const lx of [splitDepth, splitNorm]) {
        if (lx >= 1 && lx < width - 1) {
          for (let dx = -1; dx <= 1; dx++) {
            const o4 = (y * width + lx + dx) * 4;
            out[o4] = 240;
            out[o4 + 1] = 248;
            out[o4 + 2] = 255;
          }
        }
      }
    }
    drawVectorTextRgba(out, width, height, Math.max(24, splitDepth + 12), height - 135, 'DEPTH', [240, 245, 255], {
      capHeightPx: 20,
      opacity: 0.92,
      outlinePx: 2,
      outlineRgb: [10, 12, 18],
    });
    drawVectorTextRgba(out, width, height, Math.max(24, splitDepth + Math.round(width * 0.125)), height - 135, 'NORMALS', [190, 255, 210], {
      capHeightPx: 20,
      opacity: 0.94,
      outlinePx: 2,
      outlineRgb: [10, 12, 18],
    });
  }

  // 2) Act II suspension -> Act III Sobel/Contour X-ray scan (27.4s..29.82s)
  if (sec >= 27.4 && sec <= 29.82) {
    const p = smoothstep(27.4, 29.82, sec);
    const scanY = Math.round(height * p);
    for (let y = 1; y < Math.min(height - 1, scanY); y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * width + x;
        const o4 = idx * 4;
        const nL = normal[(idx - 1) * 4] + normal[(idx - 1) * 4 + 1];
        const nR = normal[(idx + 1) * 4] + normal[(idx + 1) * 4 + 1];
        const nU = normal[(idx - width) * 4] + normal[(idx - width) * 4 + 2];
        const nD = normal[(idx + width) * 4] + normal[(idx + width) * 4 + 2];
        const edge = clamp01((Math.abs(nR - nL) + Math.abs(nD - nU)) / 180);
        const iso = sin(depth[idx] * 9.5 - sec * 5.0) > 0.88 ? 1 : 0;
        const isCrystal = partIds[idx] === 3 || partIds[idx] === 4;
        const nearBar = Math.abs(y - scanY) < 18 ? exp(-Math.abs(y - scanY) / 6) : 0;
        out[o4] = clamp(Math.round(out[o4] * 0.25 + edge * (isCrystal ? 255 : 90) + nearBar * 180), 0, 255);
        out[o4 + 1] = clamp(Math.round(out[o4 + 1] * 0.28 + edge * 225 + iso * 135 + nearBar * 240), 0, 255);
        out[o4 + 2] = clamp(Math.round(out[o4 + 2] * 0.36 + edge * 255 + iso * 210 + nearBar * 255), 0, 255);
      }
    }
  }

  // 3) Opening sparse title (0.6s..3.2s)
  if (sec >= 0.6 && sec <= 3.2) {
    const op = smoothstep(0.6, 1.1, sec) * smoothstep(3.2, 2.6, sec);
    const title = 'REFRACTION CHAMBER';
    const tw = measureVectorTextWidth(title, { capHeightPx: 44 });
    drawVectorTextRgba(out, width, height, Math.round((width - tw) * 0.5), 148, title, [246, 243, 236], {
      capHeightPx: 44,
      opacity: op * 0.94,
      outlinePx: 2,
      outlineRgb: [8, 10, 16],
    });
  }

  // 4) Closing Sakugra Copperplate Zero-AI Provenance Receipt card (42.5s..45.0s)
  if (sec >= 42.5) {
    const blend = smoothstep(42.5, 43.1, sec);
    const rag: readonly [number, number, number] = [247, 243, 234];
    for (let i = 0; i < out.length; i += 4) {
      out[i] = Math.round(out[i] * (1 - blend) + rag[0] * blend);
      out[i + 1] = Math.round(out[i + 1] * (1 - blend) + rag[1] * blend);
      out[i + 2] = Math.round(out[i + 2] * (1 - blend) + rag[2] * blend);
      out[i + 3] = 255;
    }
    if (blend > 0.35) {
      const op = smoothstep(0.35, 0.95, blend);
      const ink: readonly [number, number, number] = [20, 19, 17];
      const vermilion: readonly [number, number, number] = [214, 54, 31];
      const cobalt: readonly [number, number, number] = [30, 63, 115];
      // Border frame & vermilion rule
      for (let y = 76; y < height - 76; y++) {
        for (const x of [76, 77, width - 77, width - 76]) {
          const o4 = (y * width + x) * 4;
          out[o4] = 30;
          out[o4 + 1] = 63;
          out[o4 + 2] = 115;
        }
      }
      for (let x = 76; x < width - 76; x++) {
        for (const y of [76, 77, height - 77, height - 76]) {
          const o4 = (y * width + x) * 4;
          out[o4] = 30;
          out[o4 + 1] = 63;
          out[o4 + 2] = 115;
        }
      }
      for (let x = 120; x < width - 120; x++) {
        for (let y = 328; y < 332; y++) {
          const o4 = (y * width + x) * 4;
          out[o4] = 214;
          out[o4 + 1] = 54;
          out[o4 + 2] = 31;
        }
      }
      drawVectorTextRgba(out, width, height, 120, 180, 'SAKUGRA // PROVENANCE RECEIPT', cobalt, { capHeightPx: 26, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 245, 'REFRACTION CHAMBER', ink, { capHeightPx: 54, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 395, 'AI PIXELS: 0', ink, { capHeightPx: 42, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 465, 'AI SAMPLES: 0', ink, { capHeightPx: 42, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 545, `BACKEND: ${gpuLabel}`, cobalt, { capHeightPx: 26, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 595, 'AUDIO: WAVE 4 SYNTHWAVE FLOAT64', cobalt, { capHeightPx: 26, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 700, 'SHA-256 PROOF', vermilion, { capHeightPx: 24, opacity: op });
      for (let row = 0; row < 4; row++) {
        drawVectorTextRgba(out, width, height, 120, 750 + row * 48, receiptDigest.slice(row * 16, row * 16 + 16).toUpperCase(), ink, {
          capHeightPx: 34,
          opacity: op,
        });
      }
      // Circular vermilion stamp seal at bottom center
      const cx = Math.round(width * 0.5);
      const cy = 1480;
      const rOut = 152;
      const rIn = 142;
      for (let y = cy - rOut - 2; y <= cy + rOut + 2; y++) {
        for (let x = cx - rOut - 2; x <= cx + rOut + 2; x++) {
          const d = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy));
          if (d >= rIn && d <= rOut) {
            const o4 = (y * width + x) * 4;
            out[o4] = 214;
            out[o4 + 1] = 54;
            out[o4 + 2] = 31;
          }
        }
      }
      const s1 = 'SAKUGRA';
      const s2 = 'ZERO-AI';
      const s3 = 'RECEIPT';
      drawVectorTextRgba(out, width, height, Math.round(cx - measureVectorTextWidth(s1, { capHeightPx: 28 }) * 0.5), cy - 52, s1, vermilion, { capHeightPx: 28, opacity: op });
      drawVectorTextRgba(out, width, height, Math.round(cx - measureVectorTextWidth(s2, { capHeightPx: 28 }) * 0.5), cy - 12, s2, vermilion, { capHeightPx: 28, opacity: op });
      drawVectorTextRgba(out, width, height, Math.round(cx - measureVectorTextWidth(s3, { capHeightPx: 28 }) * 0.5), cy + 28, s3, vermilion, { capHeightPx: 28, opacity: op });
    }
  }

  return out;
}

function makeContactSheet(frames: readonly Uint8Array[], w: number, h: number, scaleDiv = 3): Uint8Array {
  const tw = Math.floor(w / scaleDiv);
  const th = Math.floor(h / scaleDiv);
  const cols = 3;
  const rows = 2;
  const sw = tw * cols;
  const sh = th * rows;
  const sheet = new Uint8Array(sw * sh * 4);
  for (let idx = 0; idx < Math.min(6, frames.length); idx++) {
    const src = frames[idx];
    const gx = (idx % cols) * tw;
    const gy = Math.floor(idx / cols) * th;
    for (let y = 0; y < th; y++) {
      const sy = Math.min(h - 1, y * scaleDiv);
      for (let x = 0; x < tw; x++) {
        const sx = Math.min(w - 1, x * scaleDiv);
        const so = (sy * w + sx) * 4;
        const do4 = ((gy + y) * sw + (gx + x)) * 4;
        sheet[do4] = src[so];
        sheet[do4 + 1] = src[so + 1];
        sheet[do4 + 2] = src[so + 2];
        sheet[do4 + 3] = 255;
      }
    }
  }
  return encodePng(sw, sh, sheet);
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (name: string, fallback: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const outDir = resolve(opt('--out', 'out/refraction_chamber'));
  const full = args.includes('--full');
  const writeStills = args.includes('--stills') || !full;
  mkdirSync(outDir, { recursive: true });

  console.log('[refraction_chamber] 1/3 Rendering Wave 4 Cinematic Synthwave audio (45.0s, 48kHz/24-bit)...');
  const tAudio = performance.now();
  const { built, master, sight, wavPath, sightPath, envelopes } = renderWave4Audio(outDir);
  console.log(
    `[refraction_chamber] Audio done in ${((performance.now() - tAudio) / 1000).toFixed(2)}s | ` +
      `LUFS=${sight.report.integratedLufs.toFixed(2)} | Peak=${sight.report.samplePeakDbfs.toFixed(2)} dBFS | ` +
      `LRA=${sight.report.lraLu.toFixed(1)} LU | AIR S/M=${sight.report.airSideMidDb.toFixed(1)} dB | ` +
      `SUB S/M=${sight.report.subSideMidDb.toFixed(1)} dB | Centroid=${Math.round(sight.report.centroidHz)} Hz | ` +
      `SightPass=${sight.report.pass} (failures: ${sight.report.failures.join(', ') || 'none'})`,
  );

  const probe = probeVulkanCompute();
  const useVulkan = probe.ok;
  const gpuLabel = useVulkan ? 'RX 9070 XT VULKAN 1.4' : 'CPU EXACT FALLBACK';
  console.log(`[refraction_chamber] Compute backend: ${gpuLabel} (${probe.deviceName ?? probe.fallbackReason})`);

  const receiptSeedHash = sha256Hex(Buffer.from(`${built.scoreSha256}:${master.pcmSha256}:refraction_chamber_w4`));

  const heroFrames = [
    { name: '01_act1_hall_refraction', frame: 240 },
    { name: '02_act1_gbuffer_peel', frame: 845 },
    { name: '03_act2_hyperbolic_drop', frame: 1080 },
    { name: '04_act2_xray_suspension', frame: 1735 },
    { name: '05_act3_halftime_climax', frame: 2040 },
    { name: '06_act3_zero_ai_receipt', frame: 2640 },
  ] as const;

  const renderChunk = (frameNums: readonly number[]) => {
    if (useVulkan) {
      const reqs: VulkanBatchFrameRequest[] = frameNums.map((f) => ({ uniforms: buildFrameUniforms(f, envelopes) }));
      const batch = renderVulkanSdfBatch({ width: WIDTH, height: HEIGHT, frames: reqs, shaderName: 'refraction_chamber' });
      if (!batch.ok) throw new Error(`Vulkan batch failed: ${batch.fallbackReason}`);
      return batch.frames.map((fr, idx) =>
        compositeChoreographyOverlays(
          frameNums[idx],
          WIDTH,
          HEIGHT,
          fr.diffuseRgba,
          fr.normalRgba,
          fr.depth,
          fr.partIds,
          receiptSeedHash,
          gpuLabel,
        ),
      );
    }
    return frameNums.map((f) => {
      const u = buildFrameUniforms(f, envelopes);
      const g = renderRefractionChamberGbuffer({
        width: WIDTH,
        height: HEIGHT,
        marchWidth: 540,
        marchHeight: 960,
        frame: f,
        fps: FPS,
        bpm: BPM,
        kick: u.kick ?? 0,
        bass: u.bass ?? 0,
        rms: u.rms ?? 0,
        sceneParams: { foldAmount: u.foldAmount ?? 0, dispersion: u.dispersionStrength ?? 1, portalTwist: u.portalTwist ?? 0 },
      });
      return compositeChoreographyOverlays(f, WIDTH, HEIGHT, g.diffuseRgba, g.normalRgba, g.depth, g.partIds, receiptSeedHash, gpuLabel);
    });
  };

  console.log('[refraction_chamber] 2/3 Rendering 6 hero frames + contact_sheet.png...');
  const tHero = performance.now();
  const heroRgbas = renderChunk(heroFrames.map((h) => h.frame));
  writeFileSync(join(outDir, 'contact_sheet.png'), makeContactSheet(heroRgbas, WIDTH, HEIGHT, 3));
  if (writeStills) {
    const stillsDir = join(outDir, 'stills');
    mkdirSync(stillsDir, { recursive: true });
    heroFrames.forEach((h, i) => {
      writeFileSync(join(stillsDir, `${h.name}_f${h.frame}.png`), encodePng(WIDTH, HEIGHT, heroRgbas[i]));
    });
  }
  console.log(`[refraction_chamber] 6 hero frames + contact_sheet.png done in ${((performance.now() - tHero) / 1000).toFixed(2)}s`);

  let mp4Path: string | null = null;
  let mp4Sha256: string | null = null;
  if (full) {
    console.log(`[refraction_chamber] 3/3 Baking full 45.0s (${TOTAL_FRAMES} frames @ ${WIDTH}x${HEIGHT} 60fps) on ${gpuLabel}...`);
    const tFull = performance.now();
    mp4Path = join(outDir, `master_${WIDTH}x${HEIGHT}_60fps.mp4`);
    const ffmpeg = resolveFfmpegPath();
    const proc = spawn(
      ffmpeg,
      [
        '-y',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgba',
        '-s', `${WIDTH}x${HEIGHT}`,
        '-r', String(FPS),
        '-i', 'pipe:0',
        '-i', wavPath,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', '17',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-c:a', 'aac',
        '-b:a', '256k',
        '-ar', '48000',
        '-shortest',
        mp4Path,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    let stderr = '';
    proc.stderr.on('data', (d) => { stderr += d.toString(); });

    const CHUNK = 45;
    for (let f0 = 0; f0 < TOTAL_FRAMES; f0 += CHUNK) {
      const nums: number[] = [];
      for (let f = f0; f < Math.min(TOTAL_FRAMES, f0 + CHUNK); f++) nums.push(f);
      const rgbas = renderChunk(nums);
      for (const rgba of rgbas) {
        if (!proc.stdin.write(rgba)) {
          await new Promise<void>((res) => proc.stdin.once('drain', res));
        }
      }
      if ((f0 + nums.length) % 270 === 0 || f0 + nums.length === TOTAL_FRAMES) {
        const pct = (((f0 + nums.length) / TOTAL_FRAMES) * 100).toFixed(0);
        const elapsed = ((performance.now() - tFull) / 1000).toFixed(1);
        console.log(`[refraction_chamber]   ${f0 + nums.length}/${TOTAL_FRAMES} (${pct}%) in ${elapsed}s`);
      }
    }
    proc.stdin.end();
    const code = await new Promise<number | null>((res) => proc.on('close', res));
    if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`);
    mp4Sha256 = sha256Hex(readFileSync(mp4Path));
    console.log(`[refraction_chamber] MP4 baked in ${((performance.now() - tFull) / 1000).toFixed(1)}s -> ${mp4Path} (${mp4Sha256.slice(0, 16)})`);
  }

  const receipt = {
    schema_version: '2.3.0',
    engine: 'sakugra',
    title: 'Refraction Chamber (Wave 4 Flagship Proof)',
    durationSec: TOTAL_FRAMES / FPS,
    fps: FPS,
    resolution: `${WIDTH}x${HEIGHT}`,
    totalFrames: TOTAL_FRAMES,
    computeBackend: useVulkan ? 'vulkan_1_4_sdf_compute' : 'cpu_exact_refraction_chamber',
    deviceName: probe.deviceName,
    zero_ai_attestation: {
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
      diffusion_weights_loaded: false,
      neural_audio_models_loaded: false,
      cloud_compute_usd: 0,
      deterministic_reproducible: true,
    },
    audio: {
      scoreSha256: built.scoreSha256,
      pcmSha256: master.pcmSha256,
      lufs_i: sight.report.integratedLufs,
      sample_peak_dbfs: sight.report.samplePeakDbfs,
      lra_lu: sight.report.lraLu,
      spread400_db: sight.report.spread400Db,
      sub_side_mid_db: sight.report.subSideMidDb,
      air_side_mid_db: sight.report.airSideMidDb,
      centroid_hz: sight.report.centroidHz,
      sight_pass: sight.report.pass,
      sight_failures: sight.report.failures,
      sight_plate_sha256: sight.report.sha256,
    },
    assets: {
      wavPath,
      sightPath,
      contactSheetPath: join(outDir, 'contact_sheet.png'),
      mp4Path,
      mp4Sha256,
    },
  };
  writeFileSync(join(outDir, 'provenance_receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
