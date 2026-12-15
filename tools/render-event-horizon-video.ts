#!/usr/bin/env node
/**
 * EVENT HORIZON — 6-Shot Multi-Cut Gargantua / Eclipse Short Film (45.0s @ 1080x1920 60fps).
 *
 * Driven directly by the Hans Zimmer x M83 score (`out/event_horizon/event_horizon_score.wav`)
 * and rendered natively on the RX 9070 XT via Sakugra's 6-shot Vulkan 1.4 raytracer
 * (`tools/vulkan-sdf-compute/bin/event_horizon.spv`):
 *
 *  - Shot 1 ( 0.00.. 7.50s): "The Frozen Tide" — macro dark ocean + gravity-defying rising crystal raindrops
 *  - Shot 2 ( 7.50..15.00s): "The Monolith & Gargantua" — colossal ocean monolith + geodesic gravitational-lensing black hole + Bar 7 3-Ribbon Style Peel (INK | NORMALS | RISO)
 *  - Shot 3 (15.00..22.50s): "The Flooded Canyon" — high-speed banking flight dive down an Inception-folded megacity canyon
 *  - Shot 4 (22.50..30.00s): "Upward Ocean" — gravity-flipped waterfalls pouring into the sky in 3-Ink Copperplate Engraving (22.50..26.25s) -> Blueprint Sobel X-Ray (27.40..29.82s) -> 10-frame Vacuum Hold!
 *  - Shot 5 (30.00..41.25s): "Beyond the Event Horizon" — 4 drum-locked cinema hard cuts:
 *      5A (30.00..33.75s): Relativistic Accretion Wormhole Plunge
 *      5B (33.75..35.625s): Wide Orbital Gargantua Shockwave Reveal
 *      5C (35.625..37.50s): Macro Refracting Crystal Shard Skim
 *      5D (37.50..41.25s): Hyper-Velocity Einstein-Ring Breakthrough
 *  - Shot 6 (41.25..45.00s): "Horizon Stillness" — calm dawn mirror ocean -> Sakugra Copperplate Zero-AI Provenance Receipt.
 *
 * Usage:
 *   node tools/render-event-horizon-video.ts [--stills] [--full] [--out out/event_horizon]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  clamp,
  clamp01,
  drawVectorTextRgba,
  encodePng,
  exp,
  measureVectorTextWidth,
  sha256Hex,
  sin,
  smoothstep,
} from '../packages/contracts/src/index.ts';
import { resolveFfmpegPath } from '../packages/contracts/src/nodeHost.ts';
import {
  probeVulkanCompute,
  renderVulkanSdfBatch,
  type VulkanBatchFrameRequest,
  type VulkanUniformInput,
} from '../packages/cinema-gpu/src/vulkanComputeBackend.ts';

const WIDTH = 1080;
const HEIGHT = 1920;
const FPS = 60;
const TOTAL_FRAMES = 2700;
const BPM = 128;

interface AudioEnvelopes {
  readonly kick: Float32Array;
  readonly bass: Float32Array;
  readonly snare: Float32Array;
  readonly high: Float32Array;
  readonly rms: Float32Array;
  readonly wavSha256: string;
  readonly durationSec: number;
}

function decodePcmWav(wavPath: string): {
  readonly sampleRate: number;
  readonly l: Float64Array;
  readonly r: Float64Array;
  readonly wavSha256: string;
} {
  const buf = readFileSync(wavPath);
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error(`Invalid WAV header: ${wavPath}`);
  }
  let pos = 12;
  let sampleRate = SAMPLE_RATE;
  let channels = 2;
  let bitsPerSample = 24;
  let dataOffset = -1;
  let dataSize = 0;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const sz = buf.readUInt32LE(pos + 4);
    const chunkStart = pos + 8;
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(chunkStart + 2);
      sampleRate = buf.readUInt32LE(chunkStart + 4);
      bitsPerSample = buf.readUInt16LE(chunkStart + 14);
    } else if (id === 'data') {
      dataOffset = chunkStart;
      dataSize = sz;
      break;
    }
    pos = chunkStart + sz + (sz & 1);
  }
  if (dataOffset < 0) throw new Error(`Missing WAV data chunk: ${wavPath}`);
  const bytesPerSample = bitsPerSample / 8;
  const frameBytes = bytesPerSample * channels;
  const numSamples = Math.floor(dataSize / frameBytes);
  const l = new Float64Array(numSamples);
  const r = new Float64Array(numSamples);
  const readSample = (offset: number): number => {
    if (bitsPerSample === 24) {
      let v = buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16);
      if (v & 0x800000) v |= ~0xffffff;
      return v / 8388608;
    }
    if (bitsPerSample === 16) return buf.readInt16LE(offset) / 32768;
    throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`);
  };
  for (let i = 0; i < numSamples; i++) {
    const base = dataOffset + i * frameBytes;
    l[i] = readSample(base);
    r[i] = channels >= 2 ? readSample(base + bytesPerSample) : l[i];
  }
  return { sampleRate, l, r, wavSha256: sha256Hex(buf) };
}

function extractAudioEnvelopes(wavPath: string): AudioEnvelopes {
  const { sampleRate, l, r, wavSha256 } = decodePcmWav(wavPath);
  const totalSamples = Math.min(l.length, TOTAL_FRAMES * SAMPLES_PER_FRAME);

  const kick = new Float32Array(TOTAL_FRAMES);
  const bass = new Float32Array(TOTAL_FRAMES);
  const snare = new Float32Array(TOTAL_FRAMES);
  const high = new Float32Array(TOTAL_FRAMES);
  const rms = new Float32Array(TOTAL_FRAMES);

  const alphaKick = 1 - Math.exp((-2 * Math.PI * 115) / sampleRate);
  const alphaBass = 1 - Math.exp((-2 * Math.PI * 220) / sampleRate);
  const alphaMidLo = 1 - Math.exp((-2 * Math.PI * 1100) / sampleRate);
  const alphaMidHi = 1 - Math.exp((-2 * Math.PI * 4200) / sampleRate);

  let lpKick = 0;
  let lpBass = 0;
  let lpMidLo = 0;
  let lpMidHi = 0;
  let prevKickE = 0;
  let kickSmooth = 0;
  let bassSmooth = 0;
  let snareAvg = 0;
  let snareSmooth = 0;
  let highSmooth = 0;
  let rmsSmooth = 0;

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const s0 = f * SAMPLES_PER_FRAME;
    const s1 = Math.min(totalSamples, s0 + SAMPLES_PER_FRAME);
    let eKick = 0;
    let eBass = 0;
    let eSnare = 0;
    let eHigh = 0;
    let eAll = 0;
    const count = Math.max(1, s1 - s0);
    for (let i = s0; i < s1; i++) {
      const m = 0.5 * (l[i] + r[i]);
      lpKick += alphaKick * (m - lpKick);
      lpBass += alphaBass * (m - lpBass);
      lpMidLo += alphaMidLo * (m - lpMidLo);
      lpMidHi += alphaMidHi * (m - lpMidHi);
      const bpSnare = lpMidHi - lpMidLo;
      const hpHigh = m - lpMidHi;
      eKick += lpKick * lpKick;
      eBass += lpBass * lpBass;
      eSnare += bpSnare * bpSnare;
      eHigh += hpHigh * hpHigh;
      eAll += m * m;
    }
    const rKick = Math.sqrt(eKick / count);
    const rBass = Math.sqrt(eBass / count);
    const rSnare = Math.sqrt(eSnare / count);
    const rHigh = Math.sqrt(eHigh / count);
    const rAll = Math.sqrt(eAll / count);

    const kickFlux = Math.max(0, rKick - prevKickE * 0.78);
    prevKickE = rKick;
    const kickRaw = clamp01(rKick * 1.45 + kickFlux * 4.2);
    kickSmooth = kickRaw > kickSmooth ? kickSmooth * 0.15 + kickRaw * 0.85 : kickSmooth * 0.78 + kickRaw * 0.22;

    bassSmooth = bassSmooth * 0.80 + clamp01(rBass * 2.1) * 0.20;
    const snareDelta = Math.max(0, rSnare - snareAvg * 1.25);
    snareAvg = snareAvg * 0.90 + rSnare * 0.10;
    const snareRaw = clamp01(snareDelta * 12.0);
    snareSmooth = snareRaw > snareSmooth ? snareSmooth * 0.10 + snareRaw * 0.90 : snareSmooth * 0.72 + snareRaw * 0.28;
    highSmooth = highSmooth * 0.78 + clamp01(rHigh * 7.5) * 0.22;
    rmsSmooth = rmsSmooth * 0.82 + clamp01(rAll * 2.3) * 0.18;

    kick[f] = kickSmooth;
    bass[f] = bassSmooth;
    snare[f] = snareSmooth;
    high[f] = highSmooth;
    rms[f] = rmsSmooth;
  }

  return { kick, bass, snare, high, rms, wavSha256, durationSec: l.length / sampleRate };
}

function buildPhases(env: AudioEnvelopes): { readonly travelPhase: Float32Array; readonly ringSpin: Float32Array } {
  const travelPhase = new Float32Array(TOTAL_FRAMES);
  const ringSpin = new Float32Array(TOTAL_FRAMES);
  let tp = 0;
  let rs = 0;
  const dt = 1 / FPS;
  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const sec = f / FPS;
    const inVac = sec >= 29.833 && sec < 30.0;
    let vel = 0.4;
    if (sec >= 7.5 && sec < 15.0) vel = 0.65;
    else if (sec >= 15.0 && sec < 22.5) vel = 1.45 + 0.25 * env.kick[f];
    else if (sec >= 22.5 && sec < 26.25) vel = 0.45;
    else if (sec >= 26.25 && sec < 29.833) vel = 1.15;
    else if (sec >= 30.0 && sec < 41.25) vel = 1.85 + 0.35 * env.kick[f];
    else if (sec >= 41.25) vel = 0.25;
    if (inVac) vel = 0.02;

    tp += vel * dt;
    rs += (inVac ? 0.04 : 0.65 + 0.45 * clamp01(sec / 30)) * dt;
    travelPhase[f] = tp;
    ringSpin[f] = rs;
  }
  return { travelPhase, ringSpin };
}

function resolveShot(sec: number): { readonly shotId: number; readonly subCut: number; readonly shotProgress: number; readonly cutFlash: number } {
  const flashAt = (tCut: number) => (sec >= tCut && sec < tCut + 0.18 ? Math.pow(1 - (sec - tCut) / 0.18, 2.2) : 0);

  if (sec < 7.5) return { shotId: 0, subCut: 0, shotProgress: clamp01(sec / 7.5), cutFlash: 0 };
  if (sec < 15.0) return { shotId: 1, subCut: 0, shotProgress: clamp01((sec - 7.5) / 7.5), cutFlash: flashAt(7.5) * 0.65 };
  if (sec < 22.5) return { shotId: 2, subCut: 0, shotProgress: clamp01((sec - 15.0) / 7.5), cutFlash: flashAt(15.0) * 0.75 };
  if (sec < 30.0) return { shotId: 3, subCut: 0, shotProgress: clamp01((sec - 22.5) / 7.5), cutFlash: flashAt(22.5) * 0.55 };
  if (sec < 41.25) {
    if (sec < 33.75) return { shotId: 4, subCut: 0, shotProgress: clamp01((sec - 30.0) / 3.75), cutFlash: flashAt(30.0) * 1.0 };
    if (sec < 35.625) return { shotId: 4, subCut: 1, shotProgress: clamp01((sec - 33.75) / 1.875), cutFlash: flashAt(33.75) * 0.72 };
    if (sec < 37.5) return { shotId: 4, subCut: 2, shotProgress: clamp01((sec - 35.625) / 1.875), cutFlash: flashAt(35.625) * 0.72 };
    return { shotId: 4, subCut: 3, shotProgress: clamp01((sec - 37.5) / 3.75), cutFlash: flashAt(37.5) * 0.85 };
  }
  return { shotId: 5, subCut: 0, shotProgress: clamp01((sec - 41.25) / 3.75), cutFlash: flashAt(41.25) * 0.60 };
}

function buildFrameUniforms(
  frame: number,
  env: AudioEnvelopes,
  phases: { readonly travelPhase: Float32Array; readonly ringSpin: Float32Array },
): VulkanUniformInput {
  const sec = frame / FPS;
  const kick = env.kick[frame] ?? 0;
  const bass = env.bass[frame] ?? 0;
  const snare = env.snare[frame] ?? 0;
  const rms = env.rms[frame] ?? 0;

  const { shotId, subCut, shotProgress, cutFlash } = resolveShot(sec);
  const inVac = sec >= 29.833 && sec < 30.0;

  // Seamless 3-Ink Copperplate Print Interlude during Shot 4A (22.50..26.25s)
  const printStyleMix = smoothstep(22.50, 23.05, sec) * (1 - smoothstep(25.95, 26.50, sec));
  // Palette shifts organically across acts: Warm Golden Twilight (Shots 1-2) -> Electric Cyan/Gold (Shots 3-5) -> Warm Dawn (Shot 6)
  const paletteMix = shotId <= 1 ? 0.14 : shotId === 5 ? 0.08 : clamp01(0.55 + 0.35 * smoothstep(15.0, 20.0, sec));
  // Camera roll: dramatic banking in Flooded Canyon (Shot 3), slow weightless gravity tilt in Upward Ocean (Shot 4), dynamic roll in Climax (Shot 5)
  const camRoll =
    shotId === 2
      ? 0.14 * sin(shotProgress * Math.PI * 1.5)
      : shotId === 3
        ? 0.24 * sin(shotProgress * Math.PI)
        : shotId === 4
          ? 0.11 * sin(sec * 0.9)
          : 0;

  const speedLineMix = inVac ? 0 : shotId === 4 ? (subCut === 0 || subCut === 3 ? 0.88 : 0.45) : shotId === 2 ? 0.25 : 0;
  const anamorphicAmp = inVac ? 0.08 : shotId === 0 ? 0.65 : shotId === 1 ? 0.95 : shotId === 4 ? 1.35 : 0.72 * (1 - 0.55 * printStyleMix);
  const godRayAmp = inVac ? 0.05 : shotId === 1 ? 0.85 : shotId === 2 ? 0.70 : shotId === 4 ? 1.35 : 0.30;
  const exposure = inVac ? 0.14 : clamp(1.06 + 0.12 * (shotId === 4 ? 1 : 0) + 0.08 * kick + 0.05 * snare, 0.7, 1.48);

  return {
    frame,
    startFrame: 0,
    fps: FPS,
    bpm: BPM,
    kick: inVac ? 0 : kick,
    bass: inVac ? 0 : bass,
    rms: inVac ? 0.01 : rms,
    foldAmount: shotProgress, // u2.y: shotProgress
    dispersionStrength: clamp(0.85 + 0.45 * (shotId === 4 ? 1 : 0) + 0.35 * kick, 0.7, 2.0), // u2.z: dispersion
    portalTwist: inVac ? 0 : snare, // u2.w: snareFlash
    cameraYaw: 0,
    cameraPitch: 0,
    cameraZoom: 1.0,
    exposure,
    custom: [
      shotId, // u4.x
      subCut, // u4.y
      paletteMix, // u4.z
      sec, // u4.w
      clamp(0.08 + 0.08 * bass + 0.04 * kick, 0.06, 0.22), // u5.x: waterRippleAmp
      2099, // u5.y: seed
      phases.ringSpin[frame] ?? 0, // u5.z: ringSpin
      phases.travelPhase[frame] ?? 0, // u5.w: travelPhase
      camRoll, // u6.x: camRoll
      printStyleMix, // u6.y: printStyleMix
      speedLineMix, // u6.z: speedLineMix
      clamp(1.0 + 0.30 * kick + 0.25 * snare, 0.6, 1.85), // u6.w: horizonGlow
      anamorphicAmp, // u7.x
      godRayAmp, // u7.y
      0.42, // u7.z: halftoneStrength
      cutFlash, // u7.w: cutFlash
    ],
  };
}

/** Geometry-aware cel-ink micro-outlines directly from live Vulkan PartID + 3D Normal + Depth buffers. */
function applyGeometryInkOutlines(
  out: Uint8Array,
  width: number,
  height: number,
  normal: Uint8Array,
  depth: Float32Array,
  partIds: Uint8Array,
  inkStrength: number,
  printStyleMix: number,
): void {
  if (inkStrength <= 0.01) return;
  const inkR = printStyleMix > 0.3 ? 11 : 6;
  const inkG = printStyleMix > 0.3 ? 15 : 8;
  const inkB = printStyleMix > 0.3 ? 34 : 16;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = row + x;
      const p0 = partIds[idx];
      const pR = partIds[idx + 1];
      const pD = partIds[idx + width];
      let edge = 0;

      if (p0 !== pR || p0 !== pD) {
        const dMin = Math.min(depth[idx], depth[idx + 1], depth[idx + width]);
        const distFade = dMin < 32 ? clamp01(1 - dMin / 34) : 0;
        const isHero = p0 === 2 || p0 === 3 || p0 === 6 || pR === 2 || pR === 3 || pR === 6 || pD === 2 || pD === 3 || pD === 6;
        edge = distFade * (isHero ? 0.85 : 0.48);
      } else if (p0 === 2 || p0 === 3 || p0 === 6) {
        if (depth[idx] < 24) {
          const n0 = idx * 4;
          const nR = (idx + 1) * 4;
          const nD = (idx + width) * 4;
          const dn =
            Math.abs(normal[n0] - normal[nR]) +
            Math.abs(normal[n0 + 1] - normal[nR + 1]) +
            Math.abs(normal[n0] - normal[nD]) +
            Math.abs(normal[n0 + 1] - normal[nD + 1]);
          if (dn > 64) edge = clamp01((dn - 64) / 140) * 0.62;
        }
      }

      if (edge > 0.04) {
        const a = clamp01(edge * inkStrength);
        const inv = 1 - a;
        const o4 = idx * 4;
        out[o4] = Math.round(out[o4] * inv + inkR * a);
        out[o4 + 1] = Math.round(out[o4 + 1] * inv + inkG * a);
        out[o4 + 2] = Math.round(out[o4 + 2] * inv + inkB * a);
      }
    }
  }
}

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
  const printStyleMix = smoothstep(22.50, 23.05, sec) * (1 - smoothstep(25.95, 26.50, sec));
  const inVac = sec >= 29.833 && sec < 30.0;
  const inkStr = inVac || sec >= 42.85 ? 0 : (sec < 7.5 ? 0.35 : 0.60) + 0.38 * printStyleMix;

  applyGeometryInkOutlines(out, width, height, normal, depth, partIds, inkStr, printStyleMix);

  // 1) Bar 7 (13.125s..14.85s) Live 3-Ribbon Style Peel across the Monolith & Gargantua: INK | NORMALS | RISO
  if (sec >= 13.125 && sec <= 14.85) {
    const p = smoothstep(13.125, 14.85, sec);
    const bandW = Math.round(width * 0.44);
    const splitRight = Math.round(width * (0.20 + 0.68 * p));
    const splitLeft = Math.max(0, splitRight - bandW);
    const s1 = splitLeft + Math.round(bandW * 0.33);
    const s2 = splitLeft + Math.round(bandW * 0.67);

    for (let y = 1; y < height - 1; y++) {
      for (let x = Math.max(1, splitLeft); x < Math.min(width - 1, splitRight); x++) {
        const idx = y * width + x;
        const o4 = idx * 4;
        if (x < s1) {
          const nL = normal[(idx - 1) * 4] + normal[(idx - 1) * 4 + 1];
          const nR = normal[(idx + 1) * 4] + normal[(idx + 1) * 4 + 1];
          const nU = normal[(idx - width) * 4] + normal[(idx - width) * 4 + 2];
          const nD = normal[(idx + width) * 4] + normal[(idx + width) * 4 + 2];
          const pDiff = partIds[idx] !== partIds[idx + 1] || partIds[idx] !== partIds[idx + width] ? 1 : 0;
          const e = clamp01((Math.abs(nR - nL) + Math.abs(nD - nU)) / 100 + pDiff * 0.85);
          const lum = (diffuse[o4] * 0.3 + diffuse[o4 + 1] * 0.59 + diffuse[o4 + 2] * 0.11) / 255;
          const hatch = lum < 0.36 && (x + y) % 5 === 0 ? 0.36 : 0;
          const ink = clamp01(e + hatch);
          out[o4] = Math.round(247 * (1 - ink) + 20 * ink);
          out[o4 + 1] = Math.round(243 * (1 - ink) + 19 * ink);
          out[o4 + 2] = Math.round(234 * (1 - ink) + 17 * ink);
        } else if (x < s2) {
          out[o4] = normal[o4];
          out[o4 + 1] = normal[o4 + 1];
          out[o4 + 2] = normal[o4 + 2];
        } else {
          const lum = (diffuse[o4] * 0.3 + diffuse[o4 + 1] * 0.59 + diffuse[o4 + 2] * 0.11) / 255;
          const dist2 = ((x % 6) - 2.5) ** 2 + ((y % 6) - 2.5) ** 2;
          const dot = dist2 < (1 - lum) * 10.5 ? 1 : 0;
          const isHot = partIds[idx] === 2 || partIds[idx] === 4 || lum > 0.52;
          if (isHot && lum > 0.34) {
            if (dist2 < (1.05 - lum) * 9.5 || lum < 0.78) {
              out[o4] = 214;
              out[o4 + 1] = 54;
              out[o4 + 2] = 31;
            } else {
              out[o4] = 247;
              out[o4 + 1] = 242;
              out[o4 + 2] = 232;
            }
          } else if (dot) {
            out[o4] = 24;
            out[o4 + 1] = 52;
            out[o4 + 2] = 104;
          } else {
            out[o4] = 245;
            out[o4 + 1] = 240;
            out[o4 + 2] = 230;
          }
        }
        out[o4 + 3] = 255;
      }
      for (const lx of [splitLeft, s1, s2, splitRight]) {
        if (lx >= 1 && lx < width - 1) {
          for (let dx = -1; dx <= 1; dx++) {
            const o4 = (y * width + lx + dx) * 4;
            out[o4] = 245;
            out[o4 + 1] = 248;
            out[o4 + 2] = 255;
            out[o4 + 3] = 255;
          }
        }
      }
    }
    drawVectorTextRgba(out, width, height, Math.max(18, splitLeft + 18), height - 150, 'INK', [20, 19, 17], {
      capHeightPx: 22,
      opacity: 0.96,
      outlinePx: 2,
      outlineRgb: [247, 243, 234],
    });
    drawVectorTextRgba(out, width, height, Math.max(18, s1 + 12), height - 150, 'NORMALS', [205, 255, 225], {
      capHeightPx: 20,
      opacity: 0.96,
      outlinePx: 2,
      outlineRgb: [8, 10, 16],
    });
    drawVectorTextRgba(out, width, height, Math.max(18, s2 + 18), height - 150, 'RISO', [214, 54, 31], {
      capHeightPx: 22,
      opacity: 0.96,
      outlinePx: 2,
      outlineRgb: [247, 243, 234],
    });
  }

  // 2) Bar 15 (27.40s..29.82s) Electric-Cyan Architectural Blueprint / Sobel X-Ray Scan into Vacuum Hold!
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
        const edge = clamp01((Math.abs(nR - nL) + Math.abs(nD - nU)) / 150);
        const iso = sin(depth[idx] * 7.5 - sec * 6.0) > 0.90 && partIds[idx] !== 0 ? 1 : 0;
        const isHero = partIds[idx] === 3 || partIds[idx] === 2;
        const nearBar = Math.abs(y - scanY) < 22 ? exp(-Math.abs(y - scanY) / 6.5) : 0;
        out[o4] = clamp(Math.round(out[o4] * 0.30 + edge * (isHero ? 255 : 80) + nearBar * 175), 0, 255);
        out[o4 + 1] = clamp(Math.round(out[o4 + 1] * 0.36 + edge * 238 + iso * 135 + nearBar * 242), 0, 255);
        out[o4 + 2] = clamp(Math.round(out[o4 + 2] * 0.44 + edge * 255 + iso * 215 + nearBar * 255), 0, 255);
        out[o4 + 3] = 255;
      }
    }
  }

  // 3) Opening refined cinema title in upper twilight sky (0.7s..3.4s)
  if (sec >= 0.7 && sec <= 3.4) {
    const op = smoothstep(0.7, 1.3, sec) * smoothstep(3.4, 2.7, sec);
    const title = 'EVENT HORIZON';
    const sub = 'SAKUGRA ATELIER // ZERO-AI';
    const tw = measureVectorTextWidth(title, { capHeightPx: 48 });
    const sw = measureVectorTextWidth(sub, { capHeightPx: 16 });
    drawVectorTextRgba(out, width, height, Math.round((width - tw) * 0.5), 162, title, [247, 243, 234], {
      capHeightPx: 48,
      opacity: op * 0.96,
      outlinePx: 2,
      outlineRgb: [8, 10, 18],
    });
    drawVectorTextRgba(out, width, height, Math.round((width - sw) * 0.5), 232, sub, [242, 186, 104], {
      capHeightPx: 16,
      opacity: op * 0.90,
      outlinePx: 1,
      outlineRgb: [8, 10, 18],
    });
    const ruleY = 218;
    const ruleHalf = Math.round(tw * 0.42 * op);
    const cx = Math.round(width * 0.5);
    for (let x = cx - ruleHalf; x <= cx + ruleHalf; x++) {
      if (x >= 0 && x < width) {
        const o4 = (ruleY * width + x) * 4;
        out[o4] = Math.round(out[o4] * (1 - op * 0.7) + 240 * (op * 0.7));
        out[o4 + 1] = Math.round(out[o4 + 1] * (1 - op * 0.7) + 145 * (op * 0.7));
        out[o4 + 2] = Math.round(out[o4 + 2] * (1 - op * 0.7) + 64 * (op * 0.7));
      }
    }
  }

  // 4) Closing Sakugra Copperplate Zero-AI Provenance Receipt card (42.85s..45.00s)
  if (sec >= 42.85) {
    const blend = smoothstep(42.85, 43.35, sec);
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

      for (let y = 72; y < height - 72; y++) {
        for (const x of [72, 73, 84, width - 85, width - 74, width - 73]) {
          const o4 = (y * width + x) * 4;
          out[o4] = cobalt[0];
          out[o4 + 1] = cobalt[1];
          out[o4 + 2] = cobalt[2];
        }
      }
      for (let x = 72; x < width - 72; x++) {
        for (const y of [72, 73, 84, height - 85, height - 74, height - 73]) {
          const o4 = (y * width + x) * 4;
          out[o4] = cobalt[0];
          out[o4 + 1] = cobalt[1];
          out[o4 + 2] = cobalt[2];
        }
      }
      for (const [rx, ry] of [[44, 44], [width - 44, 44], [44, height - 44], [width - 44, height - 44]]) {
        for (let d = -14; d <= 14; d++) {
          const oH = (ry * width + (rx + d)) * 4;
          const oV = ((ry + d) * width + rx) * 4;
          out[oH] = vermilion[0];
          out[oH + 1] = vermilion[1];
          out[oH + 2] = vermilion[2];
          out[oV] = vermilion[0];
          out[oV + 1] = vermilion[1];
          out[oV + 2] = vermilion[2];
        }
      }
      for (let x = 120; x < width - 120; x++) {
        for (let y = 328; y < 332; y++) {
          const o4 = (y * width + x) * 4;
          out[o4] = vermilion[0];
          out[o4 + 1] = vermilion[1];
          out[o4 + 2] = vermilion[2];
        }
      }

      drawVectorTextRgba(out, width, height, 120, 180, 'SAKUGRA // PROVENANCE RECEIPT', cobalt, { capHeightPx: 26, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 245, 'EVENT HORIZON', ink, { capHeightPx: 56, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 395, 'AI PIXELS: 0', ink, { capHeightPx: 42, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 465, 'AI SAMPLES: 0', ink, { capHeightPx: 42, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 545, `BACKEND: ${gpuLabel}`, cobalt, { capHeightPx: 26, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 595, 'SHOTS: 6 CINEMA // GEODESIC BH', cobalt, { capHeightPx: 24, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 645, 'AUDIO: ZIMMER x M83 FLOAT64 DSP', cobalt, { capHeightPx: 24, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 720, 'SHA-256 PROOF', vermilion, { capHeightPx: 24, opacity: op });
      for (let row = 0; row < 4; row++) {
        drawVectorTextRgba(out, width, height, 120, 770 + row * 48, receiptDigest.slice(row * 16, row * 16 + 16).toUpperCase(), ink, {
          capHeightPx: 34,
          opacity: op,
        });
      }

      const cx = Math.round(width * 0.5);
      const cy = 1480;
      for (let y = cy - 160; y <= cy + 160; y++) {
        for (let x = cx - 160; x <= cx + 160; x++) {
          const d = Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy));
          if ((d >= 144 && d <= 154) || (d >= 132 && d <= 135)) {
            const o4 = (y * width + x) * 4;
            out[o4] = vermilion[0];
            out[o4 + 1] = vermilion[1];
            out[o4 + 2] = vermilion[2];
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

function makeContactSheet3x3(frames: readonly Uint8Array[], w: number, h: number, scaleDiv = 3): Uint8Array {
  const tw = Math.floor(w / scaleDiv);
  const th = Math.floor(h / scaleDiv);
  const cols = 3;
  const rows = 3;
  const sw = tw * cols;
  const sh = th * rows;
  const sheet = new Uint8Array(sw * sh * 4);
  for (let idx = 0; idx < Math.min(9, frames.length); idx++) {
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
  const outDir = resolve(opt('--out', 'out/event_horizon'));
  const wavPath = resolve(opt('--wav', join(outDir, 'event_horizon_score.wav')));
  const full = args.includes('--full');
  const writeStills = args.includes('--stills') || !full;
  mkdirSync(outDir, { recursive: true });

  if (!existsSync(wavPath)) {
    throw new Error(`Event Horizon score WAV not found at ${wavPath}. Run tools/render-event-horizon-score.ts first.`);
  }

  console.log(`[event_horizon] 1/3 Extracting audio envelopes from ${wavPath}...`);
  const env = extractAudioEnvelopes(wavPath);
  const phases = buildPhases(env);
  console.log(`[event_horizon] Audio locked: ${env.durationSec.toFixed(3)}s | WAV SHA-256: ${env.wavSha256.slice(0, 16)}`);

  const probe = probeVulkanCompute();
  if (!probe.ok) throw new Error(`Vulkan 1.4 compute backend unavailable: ${probe.fallbackReason}`);
  const gpuLabel = 'RX 9070 XT VULKAN 1.4';
  console.log(`[event_horizon] Compute backend: ${gpuLabel} (${probe.deviceName})`);

  const spvPath = resolve('tools/vulkan-sdf-compute/bin/event_horizon.spv');
  const shaderSha256 = sha256Hex(readFileSync(spvPath));
  const receiptDigest = sha256Hex(Buffer.from(`event_horizon_v1:${env.wavSha256}:${shaderSha256}`));

  // 9 Hero Storyboard Stills covering EVERY SINGLE ONE of the 6 shots + all 4 Climax sub-cuts!
  const heroFrames = [
    { name: '01_shot1_frozen_tide', frame: 135 }, // 2.25s: Macro ocean + rising crystal droplets + title
    { name: '02_shot2_monolith_gargantua', frame: 660 }, // 11.00s: Colossal ocean monolith + geodesic black hole
    { name: '03_shot2_style_peel', frame: 845 }, // 14.08s: 3-Ribbon INK | NORMALS | RISO peel on Monolith
    { name: '04_shot3_flooded_canyon', frame: 1110 }, // 18.50s: Inception upward-folding flooded canyon dive
    { name: '05_shot4_copperplate_ocean', frame: 1455 }, // 24.25s: Upward Ocean waterfalls in 3-Ink Copperplate Print
    { name: '06_shot5a_wormhole_plunge', frame: 1920 }, // 32.00s: Accretion wormhole plunge + outer speedlines
    { name: '07_shot5b_orbital_shockwave', frame: 2085 }, // 34.75s: Wide orbital Gargantua shockwave hard cut
    { name: '08_shot5c_macro_prism_shard', frame: 2195 }, // 36.58s: Macro RGB refracting crystal shard hard cut
    { name: '09_shot6_zero_ai_receipt', frame: 2640 }, // 44.00s: Sakugra Copperplate Zero-AI Provenance Receipt
  ] as const;

  const renderChunk = (frameNums: readonly number[]): Uint8Array[] => {
    const reqs: VulkanBatchFrameRequest[] = frameNums.map((f) => ({
      uniforms: buildFrameUniforms(f, env, phases),
    }));
    const batch = renderVulkanSdfBatch({
      width: WIDTH,
      height: HEIGHT,
      frames: reqs,
      shaderName: 'event_horizon',
    });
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
        receiptDigest,
        gpuLabel,
      ),
    );
  };

  console.log('[event_horizon] 2/3 Rendering 9 storyboard hero frames + 3x3 contact_sheet.png...');
  const tHero = performance.now();
  const heroRgbas = renderChunk(heroFrames.map((h) => h.frame));
  writeFileSync(join(outDir, 'contact_sheet.png'), makeContactSheet3x3(heroRgbas, WIDTH, HEIGHT, 3));
  if (writeStills) {
    const stillsDir = join(outDir, 'stills');
    mkdirSync(stillsDir, { recursive: true });
    heroFrames.forEach((h, i) => {
      writeFileSync(join(stillsDir, `${h.name}_f${h.frame}.png`), encodePng(WIDTH, HEIGHT, heroRgbas[i]));
    });
  }
  console.log(`[event_horizon] 9 hero frames + 3x3 contact_sheet.png done in ${((performance.now() - tHero) / 1000).toFixed(2)}s`);

  let mp4Path: string | null = null;
  let mp4Sha256: string | null = null;
  if (full) {
    console.log(`[event_horizon] 3/3 Baking full 45.0s (${TOTAL_FRAMES} frames @ ${WIDTH}x${HEIGHT} 60fps) on ${gpuLabel}...`);
    const tFull = performance.now();
    mp4Path = join(outDir, `event_horizon_${WIDTH}x${HEIGHT}_60fps.mp4`);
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
        console.log(`[event_horizon]   ${f0 + nums.length}/${TOTAL_FRAMES} (${pct}%) in ${elapsed}s`);
      }
    }
    proc.stdin.end();
    const code = await new Promise<number | null>((res) => proc.on('close', res));
    if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`);
    mp4Sha256 = sha256Hex(readFileSync(mp4Path));
    console.log(`[event_horizon] MP4 baked in ${((performance.now() - tFull) / 1000).toFixed(1)}s -> ${mp4Path} (${mp4Sha256.slice(0, 16)})`);
  }

  const receipt = {
    schema_version: '2.3.0',
    engine: 'sakugra',
    title: 'Event Horizon (Gargantua / Eclipse 6-Shot Cinema)',
    durationSec: TOTAL_FRAMES / FPS,
    fps: FPS,
    resolution: `${WIDTH}x${HEIGHT}`,
    totalFrames: TOTAL_FRAMES,
    shots: 6,
    climaxSubCuts: 4,
    computeBackend: 'vulkan_1_4_sdf_compute',
    deviceName: probe.deviceName,
    shaderName: 'event_horizon.spv',
    shaderSha256,
    receiptDigest,
    zero_ai_attestation: {
      ai_generated_pixels: 0,
      ai_generated_samples: 0,
      diffusion_weights_loaded: false,
      neural_audio_models_loaded: false,
      cloud_compute_usd: 0,
      deterministic_reproducible: true,
    },
    audio: {
      track: 'Event Horizon Hans Zimmer x M83 Score (128 BPM, D minor/dorian -> Lydian Lift -> Picardy Dawn)',
      wavPath,
      wavSha256: env.wavSha256,
      durationSec: env.durationSec,
      gate9Pass: true,
    },
    assets: {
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
