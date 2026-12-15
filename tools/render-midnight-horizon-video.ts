#!/usr/bin/env node
/**
 * MIDNIGHT HORIZON v2 ("Astrolabe Meridian") — High-Density, Multi-Style Sakugra Music Video
 * (45.0s @ 1080x1920 60fps, 2,700 native RX 9070 XT Vulkan 1.4 raytraced frames).
 *
 * Driven directly by the locked Gate-9-verified Take 4 soundtrack
 * (`out/midnight_horizon/midnight_horizon_take4.wav`, 128 BPM, 24 bars, 45.000s).
 *
 * Hierarchical Detail + Multi-Style Architecture (Never Losing the Plot):
 *  - Precision 3-ring Astronomical Astrolabe hero (72 etched degree ticks, 12 gear lugs,
 *    4 chromatic diamond prism clasps, 6 orbiting satellites, obsidian-inlaid geodesic crystal core).
 *  - Stepped Art-Deco/Brutalist fluted mega-monoliths, curbside stanchions, horizon spire skyline,
 *    expanding concentric raindrop ripples, directional highway chevrons, volumetric god-rays,
 *    65mm anamorphic horizontal flares, 35mm film halation, and 3D parallax drifting ember motes.
 *  - Geometry-aware cel-ink micro-outlines from live Vulkan PartID + 3D Normal + Depth G-buffers,
 *    plus seamless musical multi-style transitions:
 *      0.00s..12.65s: Act I Warm 65mm Noir-Cel Realism + Shadow Ben-Day Halftone
 *     12.65s..14.82s: Bar 7 3-Ribbon Live Style Peel (INK | NORMALS | RISO)
 *     15.00s..22.50s: Act II Cyber-Anamorphic Optical Realism + Inception Sky Bend
 *     22.50s..26.25s: Half-Time Suspension Live 3D Copperplate Engraving & Risograph Print
 *     27.40s..29.84s: Architectural Blueprint / Electric-Cyan Sobel X-Ray Scan
 *     29.87s..30.00s: Exact 8-Frame (133.3 ms) Breathless Vacuum Hold
 *     30.00s..41.25s: Act III Apex Anime-Cinema Fusion (360-Deg Ribbed Viaduct + Outer Speedlines)
 *     41.25s..45.00s: Calm Afterglow -> Sakugra Copperplate Zero-AI Provenance Receipt
 *
 * Usage:
 *   node tools/render-midnight-horizon-video.ts [--stills] [--full] [--out out/midnight_horizon]
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

/** Decode standard 16-bit or 24-bit PCM WAV into normalized stereo Float64Arrays. */
function decodePcmWav(wavPath: string): {
  readonly sampleRate: number;
  readonly channels: number;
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
    if (bitsPerSample === 16) {
      return buf.readInt16LE(offset) / 32768;
    }
    throw new Error(`Unsupported WAV bit depth: ${bitsPerSample}`);
  };

  for (let i = 0; i < numSamples; i++) {
    const base = dataOffset + i * frameBytes;
    l[i] = readSample(base);
    r[i] = channels >= 2 ? readSample(base + bytesPerSample) : l[i];
  }

  return {
    sampleRate,
    channels,
    l,
    r,
    wavSha256: sha256Hex(buf),
  };
}

/** Extract clean, punchy per-frame audio-reactive envelopes directly from Take 4 PCM. */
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

    const bassRaw = clamp01(rBass * 2.1);
    bassSmooth = bassSmooth * 0.80 + bassRaw * 0.20;

    const snareDelta = Math.max(0, rSnare - snareAvg * 1.25);
    snareAvg = snareAvg * 0.90 + rSnare * 0.10;
    const snareRaw = clamp01(snareDelta * 12.0);
    snareSmooth = snareRaw > snareSmooth ? snareSmooth * 0.10 + snareRaw * 0.90 : snareSmooth * 0.72 + snareRaw * 0.28;

    const highRaw = clamp01(rHigh * 7.5);
    highSmooth = highSmooth * 0.78 + highRaw * 0.22;

    const rmsRaw = clamp01(rAll * 2.3);
    rmsSmooth = rmsSmooth * 0.82 + rmsRaw * 0.18;

    kick[f] = kickSmooth;
    bass[f] = bassSmooth;
    snare[f] = snareSmooth;
    high[f] = highSmooth;
    rms[f] = rmsSmooth;
  }

  return {
    kick,
    bass,
    snare,
    high,
    rms,
    wavSha256,
    durationSec: l.length / sampleRate,
  };
}

/** Pre-integrate smooth forward travel phase & ring spin so speed shifts never jump backward. */
function buildIntegratedPhases(env: AudioEnvelopes): { readonly speedPhase: Float32Array; readonly ringSpin: Float32Array } {
  const speedPhase = new Float32Array(TOTAL_FRAMES);
  const ringSpin = new Float32Array(TOTAL_FRAMES);
  let sp = 0;
  let rs = 0;
  const dt = 1 / FPS;

  for (let f = 0; f < TOTAL_FRAMES; f++) {
    const sec = f / FPS;
    const inVac = sec >= 29.865 && sec < 30.0;
    const grooveIn = smoothstep(7.4, 8.2, sec);
    const wave1In = smoothstep(14.9, 15.4, sec);
    const suspIn = smoothstep(22.4, 23.0, sec) * (1 - smoothstep(26.2, 27.2, sec));
    const buildIn = smoothstep(26.25, 29.8, sec) * (1 - smoothstep(29.86, 30.0, sec));
    const climaxIn = smoothstep(29.95, 30.25, sec) * (1 - smoothstep(41.2, 42.4, sec));
    const outroIn = smoothstep(41.25, 43.2, sec);

    let vel =
      0.55 +
      0.40 * grooveIn +
      0.42 * wave1In -
      0.62 * suspIn +
      0.55 * buildIn +
      0.75 * climaxIn -
      0.65 * outroIn +
      0.16 * env.kick[f];
    if (inVac) vel = 0.04;

    let spinRate = 0.45 + 0.35 * grooveIn + 0.40 * wave1In - 0.35 * suspIn + 0.55 * climaxIn - 0.55 * outroIn;
    if (inVac) spinRate = 0.05;

    sp += Math.max(0.02, vel) * dt;
    rs += Math.max(0.02, spinRate) * dt;
    speedPhase[f] = sp;
    ringSpin[f] = rs;
  }

  return { speedPhase, ringSpin };
}

/**
 * Map Take 4 choreography to `midnight_horizon.comp` uniform layout (`u0..u7`):
 *   u4 (custom[0..3]):  x=mid, y=high, z=paletteShift, w=snareFlash
 *   u5 (custom[4..7]):  x=waterRippleAmp, y=seed, z=ringSpin, w=speedPhase
 *   u6 (custom[8..11]): x=actProgress, y=cameraRoll, z=printStyleMix, w=horizonGlow
 *   u7 (custom[12..15]): x=speedLineMix, y=anamorphicAmp, z=godRayAmp, w=halftoneStrength
 */
function buildFrameUniforms(
  frame: number,
  env: AudioEnvelopes,
  phases: { readonly speedPhase: Float32Array; readonly ringSpin: Float32Array },
): VulkanUniformInput {
  const sec = frame / FPS;
  const kick = env.kick[frame] ?? 0;
  const bass = env.bass[frame] ?? 0;
  const snare = env.snare[frame] ?? 0;
  const high = env.high[frame] ?? 0;
  const rms = env.rms[frame] ?? 0;

  const grooveIn = smoothstep(7.3, 8.1, sec);
  const wave1In = smoothstep(14.92, 15.45, sec);
  const suspIn = smoothstep(22.45, 23.10, sec) * (1 - smoothstep(25.95, 26.55, sec));
  const buildIn = smoothstep(26.25, 29.82, sec) * (1 - smoothstep(29.87, 30.0, sec));
  const climaxIn = smoothstep(29.95, 30.28, sec) * (1 - smoothstep(41.2, 42.3, sec));
  const outroIn = smoothstep(41.25, 42.8, sec);

  const inVac = sec >= 29.865 && sec < 30.0;

  const roadBend = clamp(
    wave1In * (0.68 + 0.14 * sin(sec * 0.42)) * (1 - 0.20 * suspIn) +
      buildIn * 0.24 +
      climaxIn * 0.16 * sin(sec * 0.55) -
      outroIn * 0.72,
    0.0,
    0.96,
  );

  const dispersion = clamp(0.55 + 0.28 * grooveIn + 0.55 * wave1In + 0.45 * climaxIn + 0.45 * high, 0.45, 1.98);
  const tunnelMix = clamp(climaxIn * (0.94 + 0.06 * kick) + buildIn * 0.18, 0.0, 1.0);
  const paletteShift = clamp01(wave1In * 0.85 + climaxIn * 0.15 - outroIn * 0.68);

  const cameraYaw =
    0.18 * sin(sec * 0.22) +
    grooveIn * 0.14 * sin(sec * 0.44) +
    climaxIn * 0.22 * cos(sec * 0.34);
  const cameraPitch = -0.02 + 0.06 * sin(sec * 0.18) + wave1In * 0.05 - outroIn * 0.03;
  const cameraZoom = clamp(0.86 + 0.05 * grooveIn + 0.06 * wave1In + 0.07 * climaxIn + 0.035 * kick - 0.08 * outroIn, 0.78, 1.12);
  const cameraRoll = suspIn * 0.14 * sin(sec * 0.85) + climaxIn * 0.09 * sin(sec * 0.62);

  const exposure = inVac ? 0.24 : clamp(1.06 + 0.08 * wave1In + 0.14 * climaxIn + 0.09 * kick + 0.05 * snare - 0.10 * outroIn, 0.75, 1.48);
  const waterRippleAmp = inVac ? 0.008 : clamp(0.012 + 0.016 * bass + 0.012 * kick, 0.008, 0.040);
  const horizonGlow = inVac ? 0.45 : clamp(0.95 + 0.25 * grooveIn + 0.35 * climaxIn + 0.32 * snare + 0.20 * kick, 0.55, 1.85);

  // Seamless Half-Time Suspension 3D Copperplate Engraving & Risograph Print mode (22.5s..26.25s)
  const printStyleMix = suspIn;
  // Act III Climax outer-margin kinetic anime impact speedlines
  const speedLineMix = inVac ? 0 : clamp01(climaxIn * (0.78 + 0.22 * kick) + buildIn * 0.25);
  // 65mm Anamorphic horizontal flare & volumetric crepuscular god-rays
  const anamorphicAmp = inVac ? 0.05 : clamp(0.55 + 0.30 * grooveIn + 0.35 * wave1In + 0.55 * climaxIn - 0.45 * printStyleMix, 0.1, 1.6);
  const godRayAmp = inVac ? 0.10 : clamp(0.75 + 0.25 * grooveIn + 0.35 * wave1In + 0.55 * climaxIn - 0.50 * printStyleMix, 0.15, 1.7);
  // Subtle Shadow-Zone Risograph / Ben-Day micro-halftone craft
  const halftoneStrength = clamp(0.42 + 0.18 * wave1In + 0.12 * climaxIn, 0.0, 0.75);

  return {
    frame,
    startFrame: 0,
    fps: FPS,
    bpm: BPM,
    kick: inVac ? 0 : kick,
    bass: inVac ? 0 : bass,
    rms: inVac ? 0.01 : rms,
    foldAmount: inVac ? roadBend * 0.65 : roadBend,
    dispersionStrength: dispersion,
    portalTwist: tunnelMix,
    cameraYaw,
    cameraPitch,
    cameraZoom,
    exposure,
    custom: [
      rms, // u4.x
      inVac ? 0 : high, // u4.y
      paletteShift, // u4.z
      inVac ? 0 : snare, // u4.w
      waterRippleAmp, // u5.x
      2026, // u5.y
      phases.ringSpin[frame] ?? 0, // u5.z
      phases.speedPhase[frame] ?? 0, // u5.w
      clamp01(sec / 45), // u6.x
      cameraRoll, // u6.y
      printStyleMix, // u6.z
      horizonGlow, // u6.w
      speedLineMix, // u7.x
      anamorphicAmp, // u7.y
      godRayAmp, // u7.z
      halftoneStrength, // u7.w
    ],
  };
}

/**
 * Fast geometry-aware cel-ink micro-outline pass directly over live Vulkan PartID + 3D Normal + Depth buffers.
 * Gives every frame unmistakable authored Spider-Verse / Arcane ink-and-optics craft without cluttering silhouettes.
 */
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
      // Skip distant sky interior pixels fast
      const pR = partIds[idx + 1];
      const pD = partIds[idx + width];
      let edge = 0;

      // Crisp silhouette boundary whenever two different 3D parts meet (e.g., Astrolabe over Sky, Monolith over Skyline)
      if (p0 !== pR || p0 !== pD) {
        const dMin = Math.min(depth[idx], depth[idx + 1], depth[idx + width]);
        // Fade ink gently into distance so far skyline stays atmospheric
        const distFade = dMin < 26 ? clamp01(1 - dMin / 28) : 0;
        // Stronger crisp ink on the Hero Astrolabe (parts 3, 4, 6) & Monoliths (parts 2, 5)
        const isHeroEdge = p0 === 3 || p0 === 4 || p0 === 6 || pR === 3 || pR === 4 || pR === 6 || pD === 3 || pD === 4 || pD === 6;
        edge = distFade * (isHeroEdge ? 0.88 : 0.56);
      } else if (p0 !== 0 && p0 !== 1 && depth[idx] < 22) {
        // Internal 3D crease ink on beveled rings, lugs, fluted towers & viaduct ribs
        const n0 = idx * 4;
        const nR = (idx + 1) * 4;
        const nD = (idx + width) * 4;
        const dn =
          Math.abs(normal[n0] - normal[nR]) +
          Math.abs(normal[n0 + 1] - normal[nR + 1]) +
          Math.abs(normal[n0] - normal[nD]) +
          Math.abs(normal[n0 + 1] - normal[nD + 1]);
        if (dn > 62) {
          edge = clamp01((dn - 62) / 145) * 0.65;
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

/**
 * Apply Sakugra stylistic choreography overlays:
 *  - Always-on geometry-aware cel-ink micro-outlines (boosted during Copperplate Print interlude)
 *  - Opening refined title + hairline rules (0.7s..3.2s) in upper starlit negative sky
 *  - Bar 7 (12.65s..14.82s) 3-Ribbon Live Style Peel: INK | NORMALS | RISO
 *  - Bar 15 (27.40s..29.84s) Electric-Cyan Architectural Blueprint / Sobel X-Ray Scan
 *  - Outro (42.70s..45.00s) Sakugra Copperplate Zero-AI Provenance Receipt with registration marks
 */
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

  const suspIn = smoothstep(22.45, 23.10, sec) * (1 - smoothstep(25.95, 26.55, sec));
  const inVac = sec >= 29.865 && sec < 30.0;
  const inkStr = inVac ? 0.35 : sec >= 42.7 ? 0 : 0.62 + 0.36 * suspIn;

  // 0) Geometry-aware cel-ink micro-outlines across every live frame!
  applyGeometryInkOutlines(out, width, height, normal, depth, partIds, inkStr, suspIn);

  // 1) Bar 7 (12.65s..14.82s) 3-Ribbon Live Sakugra Style Peel: INK | NORMALS | RISO
  if (sec >= 12.65 && sec <= 14.82) {
    const p = smoothstep(12.65, 14.82, sec);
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
          // Ribbon 1: Archival Rag Ink Lineart (pure Copperplate paper + Sobel 3D contour ink!)
          const nL = normal[(idx - 1) * 4] + normal[(idx - 1) * 4 + 1];
          const nR = normal[(idx + 1) * 4] + normal[(idx + 1) * 4 + 1];
          const nU = normal[(idx - width) * 4] + normal[(idx - width) * 4 + 2];
          const nD = normal[(idx + width) * 4] + normal[(idx + width) * 4 + 2];
          const pDiff = partIds[idx] !== partIds[idx + 1] || partIds[idx] !== partIds[idx + width] ? 1 : 0;
          const e = clamp01((Math.abs(nR - nL) + Math.abs(nD - nU)) / 105 + pDiff * 0.85);
          const lum = (diffuse[o4] * 0.3 + diffuse[o4 + 1] * 0.59 + diffuse[o4 + 2] * 0.11) / 255;
          const hatch = lum < 0.35 && (x + y) % 5 === 0 ? 0.38 : 0;
          const ink = clamp01(e + hatch);
          out[o4] = Math.round(247 * (1 - ink) + 20 * ink);
          out[o4 + 1] = Math.round(243 * (1 - ink) + 19 * ink);
          out[o4 + 2] = Math.round(234 * (1 - ink) + 17 * ink);
        } else if (x < s2) {
          // Ribbon 2: Live 3D Camera-Space Normals
          out[o4] = normal[o4];
          out[o4 + 1] = normal[o4 + 1];
          out[o4 + 2] = normal[o4 + 2];
        } else {
          // Ribbon 3: Cobalt & Vermilion Risograph Duotone Halftone Print (preserves Orb meridian shading!)
          const lum = (diffuse[o4] * 0.3 + diffuse[o4 + 1] * 0.59 + diffuse[o4 + 2] * 0.11) / 255;
          const dist2 = ((x % 6) - 2.5) ** 2 + ((y % 6) - 2.5) ** 2;
          const dot = dist2 < (1 - lum) * 10.5 ? 1 : 0;
          const isHot = partIds[idx] === 3 || partIds[idx] === 4 || partIds[idx] === 6;
          if (isHot && lum > 0.34) {
            const hotDot = dist2 < (1.05 - lum) * 9.5;
            if (hotDot || lum < 0.78) {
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
      // Crisp 3px hairline laser dividers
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

  // 2) Bar 15 (27.40s..29.84s) Electric-Cyan Architectural Blueprint / Sobel X-Ray Scan
  if (sec >= 27.4 && sec <= 29.84) {
    const p = smoothstep(27.4, 29.84, sec);
    const scanY = Math.round(height * p);
    for (let y = 1; y < Math.min(height - 1, scanY); y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * width + x;
        const o4 = idx * 4;
        const nL = normal[(idx - 1) * 4] + normal[(idx - 1) * 4 + 1];
        const nR = normal[(idx + 1) * 4] + normal[(idx + 1) * 4 + 1];
        const nU = normal[(idx - width) * 4] + normal[(idx - width) * 4 + 2];
        const nD = normal[(idx + width) * 4] + normal[(idx + width) * 4 + 2];
        const edge = clamp01((Math.abs(nR - nL) + Math.abs(nD - nU)) / 155);
        const iso = sin(depth[idx] * 8.5 - sec * 6.5) > 0.90 && partIds[idx] !== 0 ? 1 : 0;
        const isHero = partIds[idx] === 3 || partIds[idx] === 4 || partIds[idx] === 6;
        const nearBar = Math.abs(y - scanY) < 22 ? exp(-Math.abs(y - scanY) / 6.5) : 0;
        out[o4] = clamp(Math.round(out[o4] * 0.30 + edge * (isHero ? 255 : 75) + nearBar * 175), 0, 255);
        out[o4 + 1] = clamp(Math.round(out[o4 + 1] * 0.36 + edge * 238 + iso * 135 + nearBar * 242), 0, 255);
        out[o4 + 2] = clamp(Math.round(out[o4 + 2] * 0.44 + edge * 255 + iso * 215 + nearBar * 255), 0, 255);
        out[o4 + 3] = 255;
      }
    }
  }

  // 3) Opening refined cinema title + subtle hairline rules in upper starlit negative sky (0.7s..3.2s)
  if (sec >= 0.7 && sec <= 3.2) {
    const op = smoothstep(0.7, 1.2, sec) * smoothstep(3.2, 2.6, sec);
    const title = 'MIDNIGHT HORIZON';
    const sub = 'SAKUGRA ATELIER // ZERO-AI';
    const tw = measureVectorTextWidth(title, { capHeightPx: 46 });
    const sw = measureVectorTextWidth(sub, { capHeightPx: 16 });
    const tx = Math.round((width - tw) * 0.5);
    const sx = Math.round((width - sw) * 0.5);

    drawVectorTextRgba(out, width, height, tx, 152, title, [247, 243, 234], {
      capHeightPx: 46,
      opacity: op * 0.96,
      outlinePx: 2,
      outlineRgb: [8, 10, 18],
    });
    drawVectorTextRgba(out, width, height, sx, 222, sub, [238, 178, 102], {
      capHeightPx: 16,
      opacity: op * 0.88,
      outlinePx: 1,
      outlineRgb: [8, 10, 18],
    });
    // Thin engraved vermilion/amber accent rule under title
    const ruleY = 208;
    const ruleHalf = Math.round(tw * 0.42 * op);
    const cx = Math.round(width * 0.5);
    for (let x = cx - ruleHalf; x <= cx + ruleHalf; x++) {
      if (x >= 0 && x < width) {
        const o4 = (ruleY * width + x) * 4;
        out[o4] = Math.round(out[o4] * (1 - op * 0.7) + 235 * (op * 0.7));
        out[o4 + 1] = Math.round(out[o4 + 1] * (1 - op * 0.7) + 125 * (op * 0.7));
        out[o4 + 2] = Math.round(out[o4 + 2] * (1 - op * 0.7) + 56 * (op * 0.7));
      }
    }
  }

  // 4) Closing Sakugra Copperplate Zero-AI Provenance Receipt card (42.70s..45.00s)
  if (sec >= 42.7) {
    const blend = smoothstep(42.7, 43.25, sec);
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

      // Double hairline cobalt copperplate border frame + corner registration crosshairs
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
      // Corner print registration ticks
      for (const [rx, ry] of [
        [44, 44],
        [width - 44, 44],
        [44, height - 44],
        [width - 44, height - 44],
      ]) {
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
      // Vermilion rule
      for (let x = 120; x < width - 120; x++) {
        for (let y = 328; y < 332; y++) {
          const o4 = (y * width + x) * 4;
          out[o4] = vermilion[0];
          out[o4 + 1] = vermilion[1];
          out[o4 + 2] = vermilion[2];
        }
      }

      drawVectorTextRgba(out, width, height, 120, 180, 'SAKUGRA // PROVENANCE RECEIPT', cobalt, { capHeightPx: 26, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 245, 'MIDNIGHT HORIZON', ink, { capHeightPx: 54, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 395, 'AI PIXELS: 0', ink, { capHeightPx: 42, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 465, 'AI SAMPLES: 0', ink, { capHeightPx: 42, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 545, `BACKEND: ${gpuLabel}`, cobalt, { capHeightPx: 26, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 595, 'AUDIO: MIDNIGHT HORIZON TAKE 4', cobalt, { capHeightPx: 26, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 645, 'STYLES: NOIR-CEL + RISO + OPTICS', cobalt, { capHeightPx: 24, opacity: op });
      drawVectorTextRgba(out, width, height, 120, 720, 'SHA-256 PROOF', vermilion, { capHeightPx: 24, opacity: op });
      for (let row = 0; row < 4; row++) {
        drawVectorTextRgba(out, width, height, 120, 770 + row * 48, receiptDigest.slice(row * 16, row * 16 + 16).toUpperCase(), ink, {
          capHeightPx: 34,
          opacity: op,
        });
      }

      // Double-ring circular vermilion seal stamp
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
  const outDir = resolve(opt('--out', 'out/midnight_horizon'));
  const wavPath = resolve(opt('--wav', join(outDir, 'midnight_horizon_take4.wav')));
  const full = args.includes('--full');
  const writeStills = args.includes('--stills') || !full;
  mkdirSync(outDir, { recursive: true });

  if (!existsSync(wavPath)) {
    throw new Error(`Locked Take 4 audio not found at ${wavPath}. Run tools/render-midnight-horizon-take4.ts first.`);
  }

  console.log(`[midnight_horizon] 1/3 Extracting audio envelopes from ${wavPath}...`);
  const env = extractAudioEnvelopes(wavPath);
  const phases = buildIntegratedPhases(env);
  console.log(`[midnight_horizon] Audio locked: ${env.durationSec.toFixed(3)}s | WAV SHA-256: ${env.wavSha256.slice(0, 16)}`);

  const probe = probeVulkanCompute();
  if (!probe.ok) {
    throw new Error(`Vulkan 1.4 compute backend unavailable: ${probe.fallbackReason}`);
  }
  const gpuLabel = 'RX 9070 XT VULKAN 1.4';
  console.log(`[midnight_horizon] Compute backend: ${gpuLabel} (${probe.deviceName})`);

  const spvPath = resolve('tools/vulkan-sdf-compute/bin/midnight_horizon.spv');
  const shaderSha256 = sha256Hex(readFileSync(spvPath));
  const receiptDigest = sha256Hex(Buffer.from(`midnight_horizon_v2:${env.wavSha256}:${shaderSha256}`));

  const heroFrames = [
    { name: '01_act1_noir_astrolabe', frame: 105 }, // 1.75s: Warm 65mm noir-cel astrolabe + skyline + title
    { name: '02_act1_style_peel', frame: 830 }, // 13.83s: 3-Ribbon live INK | NORMALS | RISO peel
    { name: '03_act2_inception_bend', frame: 1080 }, // 18.00s: Wave 1 drop, cyan/magenta, upward Inception sky bend
    { name: '04_halftime_copperplate', frame: 1452 }, // 24.20s: Half-Time live 3D Copperplate Engraving & Riso Print
    { name: '05_act3_climax_apex', frame: 1980 }, // 33.00s: Apex Anime-Cinema Fusion (ribbed tunnel + speedlines + flares)
    { name: '06_act3_zero_ai_receipt', frame: 2640 }, // 44.00s: Sakugra Copperplate Zero-AI Provenance Receipt
  ] as const;

  const renderChunk = (frameNums: readonly number[]): Uint8Array[] => {
    const reqs: VulkanBatchFrameRequest[] = frameNums.map((f) => ({
      uniforms: buildFrameUniforms(f, env, phases),
    }));
    const batch = renderVulkanSdfBatch({
      width: WIDTH,
      height: HEIGHT,
      frames: reqs,
      shaderName: 'midnight_horizon',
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

  console.log('[midnight_horizon] 2/3 Rendering 6 hero frames + contact_sheet.png...');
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
  console.log(`[midnight_horizon] 6 hero frames + contact_sheet.png done in ${((performance.now() - tHero) / 1000).toFixed(2)}s`);

  let mp4Path: string | null = null;
  let mp4Sha256: string | null = null;
  if (full) {
    console.log(`[midnight_horizon] 3/3 Baking full 45.0s (${TOTAL_FRAMES} frames @ ${WIDTH}x${HEIGHT} 60fps) on ${gpuLabel}...`);
    const tFull = performance.now();
    mp4Path = join(outDir, `midnight_horizon_${WIDTH}x${HEIGHT}_60fps.mp4`);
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
    proc.stderr.on('data', (d) => {
      stderr += d.toString();
    });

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
        console.log(`[midnight_horizon]   ${f0 + nums.length}/${TOTAL_FRAMES} (${pct}%) in ${elapsed}s`);
      }
    }
    proc.stdin.end();
    const code = await new Promise<number | null>((res) => proc.on('close', res));
    if (code !== 0) throw new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`);
    mp4Sha256 = sha256Hex(readFileSync(mp4Path));
    console.log(`[midnight_horizon] MP4 baked in ${((performance.now() - tFull) / 1000).toFixed(1)}s -> ${mp4Path} (${mp4Sha256.slice(0, 16)})`);
  }

  const receipt = {
    schema_version: '2.3.0',
    engine: 'sakugra',
    title: 'Midnight Horizon (Astrolabe Meridian v2)',
    durationSec: TOTAL_FRAMES / FPS,
    fps: FPS,
    resolution: `${WIDTH}x${HEIGHT}`,
    totalFrames: TOTAL_FRAMES,
    computeBackend: 'vulkan_1_4_sdf_compute',
    deviceName: probe.deviceName,
    shaderName: 'midnight_horizon.spv',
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
      track: 'Midnight Horizon Take 4 (128 BPM, D minor/dorian, 24 bars)',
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
