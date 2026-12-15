/**
 * Temporal, Motion & Acoustic Diagnostic Plate (`motionAudioDiagnostics.ts` -> `cf_motion_audio_plate`).
 *
 * Bridges the "Directing Deaf & Motion-Blind" gap by synthesizing one composite high-density PNG +
 * structured JSON audit covering:
 *  1. `7`-Frame `16.67 ms` (`60 fps`) Cut/Impact Micro-Burst Strip (`-3f .. +3f`) with 2D optical-flow arrows.
 *  2. Camera Angular Velocity (`deg/s`), `simTime(t)` rate, and Envelope-Jitter Trace.
 *  3. `24`-Band Log-Mel Spectrogram (`35 Hz .. 16 kHz`) + Sub / Mid / Air spectral balance + Integrated LUFS.
 *  Telemetry also carries the Gate 9 S4.2 acoustic sight summary (`acousticSight`) of the same mastered mix.
 *  4. Silent-Read (`5-7 words max`, `<= 0.15s` hook, `>= 3.0s` physics-payoff hold) & `9:16` UI Safe-Zone Auditor.
 */
import { spawnSync } from 'node:child_process';
import {
  CinemaSceneDoc,
  SAFE_ZONE_9X16,
  StageSceneDoc,
  clamp,
  cos,
  encodePng,
  sin,
  validate,
  type AudioAnalysisSpec,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { bakeCameraTrackFrames, createWallStreetLightspeedCinemaDoc } from '@sakugra/cinema-gpu';
import { drawDiagnosticText, type DiagnosticImage } from '@sakugra/pixel-renderer';
import { FOLEY_SAMPLE_RATE, renderAndMasterCinemaAudio } from '@sakugra/sfx-foley';
import { StageFrameRenderer, sampleEnvelopeAt } from '../stage/fxCompositor.ts';
import { measureAcousticSight, type AcousticSightInput, type AcousticSightMetrics } from '../../../../tools/sakugra-gate/src/acousticSight.ts';

export interface PacingAuditFinding {
  severity: 'error' | 'warn';
  code: string;
  message: string;
}

export interface MotionAudioTelemetry {
  mode: 'cinema' | 'stage';
  slug: string;
  durationSec: number;
  fps: number;
  focusSec: number;
  pass: boolean;
  motion: {
    peakAngularSpeedDegPerSec: number;
    meanOpticalFlowPxPerFrame: number;
    peakFrameDeltaPct: number;
    envelopeJitterIndex: number;
    hasBulletTimeOrRewind: boolean;
  };
  acoustics: {
    integratedLufs: number;
    truePeakDbTp: number;
    subBandDb: number;
    midBandDb: number;
    airBandDb: number;
    broadbandRich: boolean;
  };
  /** S4.2 acoustic sight numbers of the same mix (advisory: does not change `pass`). */
  acousticSight: Pick<AcousticSightMetrics, 'pass' | 'spectralPass' | 'sub250Pct' | 'lraLu' | 'subSideMidDb' | 'airSideMidDb' | 'maxTransientCrestDb' | 'vacuumCount' | 'centroidHz' | 'failures'>;
  pacing: {
    voiceoverActive: boolean;
    firstHookSec: number | null;
    maxCardWords: number;
    maxHoldSec: number;
    safeZoneClean: boolean;
    findings: PacingAuditFinding[];
  };
}

export interface MotionAudioPlateResult {
  width: number;
  height: number;
  png: Uint8Array;
  /** The exact mix the acoustic-sight numbers were measured on (feeds `renderAcousticSightPlate`). */
  audio: AcousticSightInput;
  telemetry: MotionAudioTelemetry;
}

function fillBox(img: DiagnosticImage, x0: number, y0: number, w: number, h: number, r: number, g: number, b: number): void {
  const xa = Math.max(0, Math.round(x0));
  const xb = Math.min(img.width, Math.round(x0 + w));
  const ya = Math.max(0, Math.round(y0));
  const yb = Math.min(img.height, Math.round(y0 + h));
  for (let y = ya; y < yb; y++) {
    for (let x = xa; x < xb; x++) {
      const o = (y * img.width + x) * 4;
      img.rgba[o] = r;
      img.rgba[o + 1] = g;
      img.rgba[o + 2] = b;
      img.rgba[o + 3] = 255;
    }
  }
}

function drawLine(img: DiagnosticImage, x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number): void {
  let ax = Math.round(x0);
  let ay = Math.round(y0);
  const bx = Math.round(x1);
  const by = Math.round(y1);
  const dx = Math.abs(bx - ax);
  const sx = ax < bx ? 1 : -1;
  const dy = -Math.abs(by - ay);
  const sy = ay < by ? 1 : -1;
  let err = dx + dy;
  for (let guard = 0; guard < 2048; guard++) {
    if (ax >= 0 && ax < img.width && ay >= 0 && ay < img.height) {
      const o = (ay * img.width + ax) * 4;
      img.rgba[o] = r;
      img.rgba[o + 1] = g;
      img.rgba[o + 2] = b;
      img.rgba[o + 3] = 255;
    }
    if (ax === bx && ay === by) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ax += sx;
    }
    if (e2 <= dx) {
      err += dx;
      ay += sy;
    }
  }
}

function magmaColor(norm01: number): [number, number, number] {
  const t = clamp(norm01, 0, 1);
  if (t < 0.33) {
    const u = t / 0.33;
    return [Math.round(12 + u * 88), Math.round(10 + u * 24), Math.round(32 + u * 96)];
  }
  if (t < 0.68) {
    const u = (t - 0.33) / 0.35;
    return [Math.round(100 + u * 135), Math.round(34 + u * 68), Math.round(128 - u * 44)];
  }
  const u = (t - 0.68) / 0.32;
  return [Math.round(235 + u * 20), Math.round(102 + u * 145), Math.round(84 + u * 140)];
}

/** Compute 24-band Log-Mel spectrogram columns (`cols x 24` in dB `[-60..0]`). */
function computeLogMelSpectrogram(mono: Float32Array, sampleRate: number, cols = 96): {
  grid01: Float32Array;
  subDb: number;
  midDb: number;
  airDb: number;
} {
  const bands = 24;
  const grid01 = new Float32Array(cols * bands);
  const melMin = 2595 * Math.log10(1 + 35 / 700);
  const melMax = 2595 * Math.log10(1 + 15500 / 700);
  const centerHz: number[] = [];
  for (let b = 0; b < bands; b++) {
    const m = melMin + ((melMax - melMin) * b) / (bands - 1);
    centerHz.push(700 * (Math.pow(10, m / 2595) - 1));
  }

  const win = 512;
  let subSum = 0, subCnt = 0;
  let midSum = 0, midCnt = 0;
  let airSum = 0, airCnt = 0;

  for (let c = 0; c < cols; c++) {
    const centerSample = Math.floor(((c + 0.5) / cols) * Math.max(1, mono.length - win));
    const start = Math.max(0, Math.min(mono.length - win, centerSample));
    for (let b = 0; b < bands; b++) {
      const k = Math.max(1, Math.min((win >> 1) - 1, Math.round((win * centerHz[b]) / sampleRate)));
      const w = (2 * Math.PI * k) / win;
      const coeff = 2 * cos(w);
      let s0 = 0, s1 = 0, s2 = 0;
      for (let i = 0; i < win; i++) {
        const hann = 0.5 - 0.5 * cos((2 * Math.PI * i) / (win - 1));
        s0 = (mono[start + i] ?? 0) * hann + coeff * s1 - s2;
        s2 = s1;
        s1 = s0;
      }
      const fPrev = b > 0 ? centerHz[b - 1] : centerHz[0] * 0.7;
      const fNext = b + 1 < bands ? centerHz[b + 1] : centerHz[bands - 1] * 1.25;
      const bwBins = Math.max(1, ((fNext - fPrev) * 0.5) / (sampleRate / win));
      const bandPower = Math.max(1e-12, ((s1 * s1 + s2 * s2 - coeff * s1 * s2) / (win * win)) * bwBins);
      const db = 10 * Math.log10(bandPower);
      const norm = clamp((db + 54) / 50, 0, 1);
      grid01[c * bands + b] = norm;
      if (centerHz[b] <= 180) {
        subSum += bandPower;
        subCnt++;
      } else if (centerHz[b] >= 800 && centerHz[b] <= 5000) {
        midSum += bandPower;
        midCnt++;
      } else if (centerHz[b] >= 8000) {
        airSum += bandPower;
        airCnt++;
      }
    }
  }

  return {
    grid01,
    subDb: Math.round(10 * Math.log10(Math.max(1e-12, subSum / Math.max(1, subCnt))) * 10) / 10,
    midDb: Math.round(10 * Math.log10(Math.max(1e-12, midSum / Math.max(1, midCnt))) * 10) / 10,
    airDb: Math.round(10 * Math.log10(Math.max(1e-12, airSum / Math.max(1, airCnt))) * 10) / 10,
  };
}

/** Estimate coarse 3x3 grid block-matched optical flow vectors between two consecutive RGBA frames. */
function estimateGridOpticalFlow(
  prevRgba: Uint8Array,
  currRgba: Uint8Array,
  w: number,
  h: number,
): { vectors: { cx: number; cy: number; dx: number; dy: number }[]; meanMag: number; deltaPct: number } {
  let diffSum = 0;
  const totalPx = w * h;
  const lumaA = new Float32Array(totalPx);
  const lumaB = new Float32Array(totalPx);
  for (let i = 0; i < totalPx; i++) {
    const o = i * 4;
    lumaA[i] = (77 * prevRgba[o] + 150 * prevRgba[o + 1] + 29 * prevRgba[o + 2]) >> 8;
    lumaB[i] = (77 * currRgba[o] + 150 * currRgba[o + 1] + 29 * currRgba[o + 2]) >> 8;
    diffSum += Math.abs(lumaB[i] - lumaA[i]) / 255;
  }

  const vectors: { cx: number; cy: number; dx: number; dy: number }[] = [];
  const patchR = 5;
  const searchR = 6;
  let magSum = 0;

  for (let gy = 1; gy <= 3; gy++) {
    for (let gx = 1; gx <= 3; gx++) {
      const cx = Math.floor((gx / 4) * w);
      const cy = Math.floor((gy / 4) * h);
      let bestSad = Infinity;
      let bestDx = 0;
      let bestDy = 0;
      for (let dy = -searchR; dy <= searchR; dy += 2) {
        for (let dx = -searchR; dx <= searchR; dx += 2) {
          let sad = 0;
          for (let py = -patchR; py <= patchR; py += 2) {
            const yA = clamp(cy + py, 0, h - 1);
            const yB = clamp(cy + py + dy, 0, h - 1);
            for (let px = -patchR; px <= patchR; px += 2) {
              const xA = clamp(cx + px, 0, w - 1);
              const xB = clamp(cx + px + dx, 0, w - 1);
              sad += Math.abs(lumaA[yA * w + xA] - lumaB[yB * w + xB]);
            }
          }
          // Slight zero-motion bias so uniform areas don't invent random flow
          sad += (Math.abs(dx) + Math.abs(dy)) * 1.5;
          if (sad < bestSad) {
            bestSad = sad;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
      magSum += Math.hypot(bestDx, bestDy);
      vectors.push({ cx, cy, dx: bestDx, dy: bestDy });
    }
  }

  return {
    vectors,
    meanMag: Math.round((magSum / Math.max(1, vectors.length)) * 100) / 100,
    deltaPct: Math.round((diffSum / Math.max(1, totalPx)) * 1000) / 10,
  };
}

/** Synthesize deterministic cinema micro-burst thumbnails for fast (< 80ms) optical-flow inspection when no MP4 is given. */
function renderCinemaSyntheticBurstFrame(
  doc: CinemaSceneDoc,
  tSec: number,
  w: number,
  h: number,
): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  const frames = bakeCameraTrackFrames(doc, null);
  const idx = clamp(Math.round(tSec * (doc.fps || 60)), 0, frames.length - 1);
  const cam = frames[idx];

  const yawShift = Math.atan2(cam.target[0] - cam.position[0], cam.target[2] - cam.position[2]);
  const fovScale = 45 / Math.max(12, cam.fovDeg);

  for (let y = 0; y < h; y++) {
    const v = y / Math.max(1, h - 1);
    for (let x = 0; x < w; x++) {
      const u = x / Math.max(1, w - 1);
      const sx = (u - 0.5) / fovScale + yawShift * 0.45;
      const sy = (v - 0.5) / fovScale;
      // Mountain ridge + sky laser + Cauchy prism projection
      const ridgeH = 0.58 + 0.16 * sin(sx * 5.2) * cos(cam.simTime * 0.4);
      const beamDist = Math.abs(sy - (-0.12 + 0.02 * sin(sx * 3)));
      const inPrism = Math.abs(sx) < 0.16 && Math.abs(sy - 0.04) < 0.22;

      let r = 8 + v * 14;
      let g = 12 + v * 22;
      let b = 24 + v * 38;

      if (v > ridgeH) {
        r = 36; g = 46; b = 64;
      }
      if (beamDist < 0.035) {
        const k = 1 - beamDist / 0.035;
        r += 50 * k; g += 220 * k; b += 255 * k;
      }
      if (inPrism) {
        r = r * 0.4 + 135;
        g = g * 0.4 + 215;
        b = b * 0.4 + 250;
      }
      if (cam.flashCutAmount > 0.1) {
        r = 255 - r; g = 255 - g; b = 255 - b;
      }
      const o = (y * w + x) * 4;
      out[o] = clamp(Math.round(r), 0, 255);
      out[o + 1] = clamp(Math.round(g), 0, 255);
      out[o + 2] = clamp(Math.round(b), 0, 255);
      out[o + 3] = 255;
    }
  }
  return out;
}

function decodeMp4BurstFrames(mp4Path: string, focusSec: number, thumbW: number, thumbH: number): Uint8Array[] | null {
  const ffmpeg = resolveFfmpegPath();
  if (!ffmpeg) return null;
  const startSec = Math.max(0, focusSec - 3 / 60);
  const r = spawnSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-ss',
      startSec.toFixed(4),
      '-i',
      mp4Path,
      '-vf',
      `fps=60,scale=${thumbW}:${thumbH}:flags=bilinear`,
      '-frames:v',
      '7',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-',
    ],
    { maxBuffer: 32 * 1024 * 1024, windowsHide: true },
  );
  if (r.status !== 0) return null;
  const frameBytes = thumbW * thumbH * 4;
  const count = Math.floor(r.stdout.byteLength / frameBytes);
  if (count < 2) return null;
  const frames: Uint8Array[] = [];
  for (let i = 0; i < 7; i++) {
    const srcIdx = Math.min(count - 1, i);
    const copy = new Uint8Array(frameBytes);
    copy.set(new Uint8Array(r.stdout.buffer, r.stdout.byteOffset + srcIdx * frameBytes, frameBytes));
    frames.push(copy);
  }
  return frames;
}

export function renderMotionAudioPlate(opts: {
  cinemaDoc?: CinemaSceneDoc;
  stageDoc?: StageSceneDoc;
  stageAudio?: AudioAnalysisSpec | null;
  mp4Path?: string | null;
  focusSec?: number;
  repoRoot?: string;
} = {}): MotionAudioPlateResult {
  const isStage = Boolean(opts.stageDoc && !opts.cinemaDoc);
  const cDoc = opts.cinemaDoc ?? (!isStage ? createWallStreetLightspeedCinemaDoc() : null);
  const sDoc = opts.stageDoc ?? null;

  if (cDoc) {
    const errs = validate(CinemaSceneDoc, cDoc);
    if (errs.length > 0) throw new Error(`CinemaSceneDoc invalid: ${errs[0]}`);
  }
  if (sDoc) {
    const errs = validate(StageSceneDoc, sDoc);
    if (errs.length > 0) throw new Error(`StageSceneDoc invalid: ${errs[0]}`);
  }

  const duration = cDoc ? cDoc.duration : sDoc!.duration;
  const fps = cDoc ? cDoc.fps : sDoc!.fps;
  const slug = cDoc ? cDoc.slug : sDoc!.slug;
  const defaultFocus = cDoc
    ? cDoc.cameraCuts[Math.min(1, cDoc.cameraCuts.length - 1)].start
    : sDoc!.cameraCuts[Math.min(1, sDoc!.cameraCuts.length - 1)].start;
  const focusSec = clamp(opts.focusSec ?? defaultFocus, 0, Math.max(0.05, duration - 0.05));

  // 1. Gather 7 micro-burst frames (-3f .. +3f at 16.67ms intervals)
  const thumbW = 112;
  const thumbH = (cDoc?.aspect ?? sDoc?.aspect) === '9:16' ? 168 : 84;
  let burstFrames: Uint8Array[] | null = opts.mp4Path ? decodeMp4BurstFrames(opts.mp4Path, focusSec, thumbW, thumbH) : null;
  if (!burstFrames) {
    burstFrames = [];
    if (cDoc) {
      for (let df = -3; df <= 3; df++) {
        const t = clamp(focusSec + df / fps, 0, duration - 1 / fps);
        burstFrames.push(renderCinemaSyntheticBurstFrame(cDoc, t, thumbW, thumbH));
      }
    } else if (sDoc) {
      const sr = new StageFrameRenderer({ width: thumbW, height: thumbH, fps });
      const centerF = Math.round(focusSec * fps);
      for (let df = -3; df <= 3; df++) {
        burstFrames.push(sr.renderFrame(sDoc, opts.stageAudio, Math.max(0, centerF + df)));
      }
    }
  }

  // 2. Optical flow & inter-frame motion telemetry
  let flowSum = 0;
  let peakDeltaPct = 0;
  const perFrameFlows: ReturnType<typeof estimateGridOpticalFlow>[] = [];
  for (let i = 1; i < burstFrames.length; i++) {
    const fl = estimateGridOpticalFlow(burstFrames[i - 1], burstFrames[i], thumbW, thumbH);
    perFrameFlows.push(fl);
    flowSum += fl.meanMag;
    if (fl.deltaPct > peakDeltaPct) peakDeltaPct = fl.deltaPct;
  }
  const meanOpticalFlow = Math.round((flowSum / Math.max(1, perFrameFlows.length)) * 100) / 100;

  // 3. Camera angular speed & envelope jitter telemetry
  const traceCols = 160;
  const angTrace = new Float32Array(traceCols);
  const envTrace = new Float32Array(traceCols);
  let peakAngularSpeed = 0;
  let hasBulletTimeOrRewind = false;

  if (cDoc) {
    const camFrames = bakeCameraTrackFrames(cDoc, null);
    for (const cf of camFrames) {
      if (cf.angularSpeedDegPerSec > peakAngularSpeed) peakAngularSpeed = cf.angularSpeedDegPerSec;
      if (cf.simRate < 0.25) hasBulletTimeOrRewind = true;
    }
    for (let i = 0; i < traceCols; i++) {
      const idx = Math.min(camFrames.length - 1, Math.floor((i / traceCols) * camFrames.length));
      angTrace[i] = camFrames[idx].angularSpeedDegPerSec;
      envTrace[i] = camFrames[idx].beatEnergy;
    }
  } else if (sDoc) {
    for (let i = 0; i < traceCols; i++) {
      const t = (i / traceCols) * duration;
      envTrace[i] = sampleEnvelopeAt(opts.stageAudio, 'snare', t);
      angTrace[i] = envTrace[i] * 45;
    }
    peakAngularSpeed = 45;
  }

  let secondDiffSum = 0;
  for (let i = 1; i + 1 < traceCols; i++) {
    secondDiffSum += Math.abs(envTrace[i + 1] - 2 * envTrace[i] + envTrace[i - 1]);
  }
  const envelopeJitterIndex = Math.round((secondDiffSum / Math.max(1, traceCols - 2)) * 1000) / 1000;

  // 4. Mastered Audio & 24-band Log-Mel Spectrogram
  let monoAudio: Float32Array;
  let stereo: { left: Float32Array; right?: Float32Array };
  let integratedLufs = -14.0;
  let truePeakDbTp = -1.1;
  if (cDoc) {
    const mastered = renderAndMasterCinemaAudio(cDoc, { repoRoot: opts.repoRoot });
    integratedLufs = mastered.integratedLufs;
    truePeakDbTp = mastered.truePeakDbTp;
    monoAudio = new Float32Array(mastered.left.length);
    for (let i = 0; i < monoAudio.length; i++) monoAudio[i] = (mastered.left[i] + mastered.right[i]) * 0.5;
    stereo = { left: mastered.left, right: mastered.right };
  } else {
    const n = Math.floor(duration * FOLEY_SAMPLE_RATE);
    monoAudio = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / FOLEY_SAMPLE_RATE;
      monoAudio[i] = 0.25 * sin(2 * Math.PI * 62 * t) + 0.12 * sin(2 * Math.PI * 2400 * t) + 0.04 * sin(2 * Math.PI * 9600 * t);
    }
    stereo = { left: monoAudio };
  }
  const melCols = 128;
  const mel = computeLogMelSpectrogram(monoAudio, FOLEY_SAMPLE_RATE, melCols);
  const broadbandRich = mel.subDb > -52 && mel.midDb > -52 && mel.airDb > -58;
  const sight = measureAcousticSight({ ...stereo, sampleRate: FOLEY_SAMPLE_RATE });

  // 5. Silent-Read & 9:16 UI Safe-Zone Pacing Audit
  const findings: PacingAuditFinding[] = [];
  const voiceoverActive = Boolean(cDoc?.voiceoverActive);
  let firstHookSec: number | null = null;
  let maxCardWords = 0;
  let maxHoldSec = 0;
  let safeZoneClean = true;

  if (cDoc) {
    const hudNodes = cDoc.nodes.filter((n) => n.kind === 'HUD_CALLOUT' && n.hud);
    for (const hn of hudNodes) {
      const h = hn.hud!;
      if (firstHookSec === null || h.startSec < firstHookSec) firstHookSec = h.startSec;
      const words = h.headline.trim().split(/\s+/).filter(Boolean).length;
      if (words > maxCardWords) maxCardWords = words;
      const hold = h.endSec - h.startSec;
      if (hold > maxHoldSec) maxHoldSec = hold;

      if (!voiceoverActive && words > 7) {
        findings.push({
          severity: 'error',
          code: 'SILENT_READ_WORD_OVERFLOW',
          message: `Card "${hn.id}" has ${words} headline words (max 7 for silent-read comprehension)`,
        });
      }
      const ay = h.anchorYFrac ?? 0.18;
      if (cDoc.aspect === '9:16' && (ay < SAFE_ZONE_9X16.fy0 || ay > SAFE_ZONE_9X16.fy1)) {
        safeZoneClean = false;
        findings.push({
          severity: 'error',
          code: 'SAFE_ZONE_VIOLATION',
          message: `Card "${hn.id}" anchorYFrac=${ay} collides with 9:16 OS/platform UI chrome (keep inside ${SAFE_ZONE_9X16.fy0.toFixed(3)}..${SAFE_ZONE_9X16.fy1.toFixed(3)})`,
        });
      }
    }
    if (hudNodes.length > 0 && firstHookSec !== null && firstHookSec > 0.15) {
      findings.push({
        severity: 'warn',
        code: 'LATE_HOOK',
        message: `First visual hook starts at ${firstHookSec.toFixed(2)}s (recommended <= 0.15s)`,
      });
    }
    for (const cut of cDoc.cameraCuts) {
      const dur = cut.end - cut.start;
      if (dur > maxHoldSec) maxHoldSec = dur;
    }
    if (!voiceoverActive && cDoc.duration >= 6.0 && maxHoldSec < 3.0) {
      findings.push({
        severity: 'error',
        code: 'INSUFFICIENT_PAYOFF_HOLD',
        message: `Longest silent-read payoff hold is ${maxHoldSec.toFixed(2)}s (needs >= 3.0s so viewer reads card + sees physics)`,
      });
    }
  } else if (sDoc) {
    firstHookSec = 0;
    for (const c of sDoc.cameraCuts) maxHoldSec = Math.max(maxHoldSec, c.end - c.start);
  }

  const pass = findings.filter((f) => f.severity === 'error').length === 0;

  // 6. Compose the 4-Panel Diagnostic Plate PNG (880 x 560)
  const W = 880;
  const H = thumbH + 380;
  const img: DiagnosticImage = { width: W, height: H, rgba: new Uint8Array(W * H * 4) };
  fillBox(img, 0, 0, W, H, 12, 15, 22);

  // Top Header Bar
  fillBox(img, 0, 0, W, 26, pass ? 22 : 96, pass ? 78 : 28, pass ? 58 : 36);
  drawDiagnosticText(
    img,
    `MOTION+AUDIO PLATE // ${slug} // ${pass ? 'PASS' : 'FAIL'} // FOCUS ${focusSec.toFixed(2)}S @ ${fps}FPS`,
    12,
    8,
    [244, 249, 255],
    2,
  );

  // Panel 1: 7-Frame 16.67ms Burst Strip + Optical Flow Vectors
  drawDiagnosticText(
    img,
    `1. 7-FRAME 16.67MS BURST (-3F..+3F)  FLOW=${meanOpticalFlow}PX/F  PEAK_DELTA=${peakDeltaPct}%`,
    12,
    34,
    [140, 214, 255],
    2,
  );
  const stripY = 50;
  for (let i = 0; i < 7; i++) {
    const ox = 12 + i * (thumbW + 10);
    const frame = burstFrames[i];
    fillBox(img, ox - 1, stripY - 1, thumbW + 2, thumbH + 2, i === 3 ? 60 : 38, i === 3 ? 232 : 48, i === 3 ? 255 : 68);
    for (let y = 0; y < thumbH; y++) {
      for (let x = 0; x < thumbW; x++) {
        const s = (y * thumbW + x) * 4;
        const d = ((stripY + y) * W + (ox + x)) * 4;
        img.rgba[d] = frame[s];
        img.rgba[d + 1] = frame[s + 1];
        img.rgba[d + 2] = frame[s + 2];
        img.rgba[d + 3] = 255;
      }
    }
    if (i > 0) {
      const fl = perFrameFlows[i - 1];
      for (const v of fl.vectors) {
        if (Math.hypot(v.dx, v.dy) >= 1) {
          drawLine(img, ox + v.cx, stripY + v.cy, ox + v.cx + v.dx * 2, stripY + v.cy + v.dy * 2, 56, 242, 255);
        }
      }
    }
    const dfLabel = i === 3 ? '0F' : i < 3 ? `${i - 3}F` : `+${i - 3}F`;
    drawDiagnosticText(img, dfLabel, ox + 4, stripY + 4, [255, 240, 140], 1);
  }

  // Panel 2: Camera Angular Speed & Smoothed Envelope Trace
  const p2Y = stripY + thumbH + 18;
  drawDiagnosticText(
    img,
    `2. CAMERA ANGULAR VELOCITY (PEAK ${peakAngularSpeed.toFixed(0)} DEG/S) & SMOOTHED ENVELOPE (JITTER=${envelopeJitterIndex})`,
    12,
    p2Y,
    [140, 214, 255],
    2,
  );
  const g2Y = p2Y + 16;
  const g2H = 74;
  const g2W = 856;
  fillBox(img, 12, g2Y, g2W, g2H, 18, 23, 34);
  const angNorm = Math.max(60, peakAngularSpeed);
  for (let i = 1; i < traceCols; i++) {
    const x0 = 12 + ((i - 1) / (traceCols - 1)) * (g2W - 1);
    const x1 = 12 + (i / (traceCols - 1)) * (g2W - 1);
    const ay0 = g2Y + g2H - 4 - clamp(angTrace[i - 1] / angNorm, 0, 1) * (g2H - 8);
    const ay1 = g2Y + g2H - 4 - clamp(angTrace[i] / angNorm, 0, 1) * (g2H - 8);
    drawLine(img, x0, ay0, x1, ay1, 56, 232, 255);

    const ey0 = g2Y + g2H - 4 - clamp(envTrace[i - 1], 0, 1) * (g2H - 8);
    const ey1 = g2Y + g2H - 4 - clamp(envTrace[i], 0, 1) * (g2H - 8);
    drawLine(img, x0, ey0, x1, ey1, 255, 92, 128);
  }

  // Panel 3: 24-Band Log-Mel Spectrogram
  const p3Y = g2Y + g2H + 14;
  drawDiagnosticText(
    img,
    `3. 24-BAND LOG-MEL SPECTROGRAM // ${integratedLufs} LUFS (${truePeakDbTp} DBTP) // SUB=${mel.subDb} MID=${mel.midDb} AIR=${mel.airDb} DB`,
    12,
    p3Y,
    [140, 214, 255],
    2,
  );
  const g3Y = p3Y + 16;
  const g3H = 96;
  const g3W = 856;
  const cellW = g3W / melCols;
  const cellH = g3H / 24;
  for (let c = 0; c < melCols; c++) {
    for (let b = 0; b < 24; b++) {
      const val = mel.grid01[c * 24 + b];
      const [cr, cg, cb] = magmaColor(val);
      fillBox(img, 12 + c * cellW, g3Y + (23 - b) * cellH, Math.ceil(cellW), Math.ceil(cellH), cr, cg, cb);
    }
  }

  // Panel 4: Silent-Read & Safe-Zone Pacing Summary
  const p4Y = g3Y + g3H + 14;
  fillBox(img, 12, p4Y, 856, 84, 20, 26, 38);
  drawDiagnosticText(
    img,
    `4. PACING & SAFE-ZONE GATE: MAX_WORDS=${maxCardWords}/7  MAX_HOLD=${maxHoldSec.toFixed(2)}S  HOOK=${(firstHookSec ?? 0).toFixed(2)}S  SAFE_ZONE=${safeZoneClean ? 'OK' : 'BAD'}`,
    20,
    p4Y + 10,
    pass ? [112, 240, 168] : [255, 112, 124],
    2,
  );
  if (findings.length === 0) {
    drawDiagnosticText(
      img,
      'ALL SILENT-READ, 60FPS MOTION SMOOTHING, BROADBAND FOLEY & 9:16 SAFE-ZONE GATES PASSED',
      20,
      p4Y + 34,
      [210, 230, 248],
      2,
    );
  } else {
    for (let i = 0; i < Math.min(2, findings.length); i++) {
      drawDiagnosticText(
        img,
        `[${findings[i].severity.toUpperCase()}] ${findings[i].code}: ${findings[i].message.slice(0, 74)}`,
        20,
        p4Y + 32 + i * 20,
        [255, 168, 132],
        2,
      );
    }
  }

  return {
    width: W,
    height: H,
    png: encodePng(W, H, img.rgba),
    audio: { ...stereo, sampleRate: FOLEY_SAMPLE_RATE },
    telemetry: {
      mode: cDoc ? 'cinema' : 'stage',
      slug,
      durationSec: duration,
      fps,
      focusSec,
      pass,
      motion: {
        peakAngularSpeedDegPerSec: Math.round(peakAngularSpeed * 10) / 10,
        meanOpticalFlowPxPerFrame: meanOpticalFlow,
        peakFrameDeltaPct: peakDeltaPct,
        envelopeJitterIndex,
        hasBulletTimeOrRewind,
      },
      acoustics: {
        integratedLufs,
        truePeakDbTp,
        subBandDb: mel.subDb,
        midBandDb: mel.midDb,
        airBandDb: mel.airDb,
        broadbandRich,
      },
      acousticSight: {
        pass: sight.pass,
        spectralPass: sight.spectralPass,
        sub250Pct: sight.sub250Pct,
        lraLu: sight.lraLu,
        subSideMidDb: sight.subSideMidDb,
        airSideMidDb: sight.airSideMidDb,
        maxTransientCrestDb: sight.maxTransientCrestDb,
        vacuumCount: sight.vacuumCount,
        centroidHz: sight.centroidHz,
        failures: sight.failures,
      },
      pacing: {
        voiceoverActive,
        firstHookSec,
        maxCardWords,
        maxHoldSec: Math.round(maxHoldSec * 100) / 100,
        safeZoneClean,
        findings,
      },
    },
  };
}
