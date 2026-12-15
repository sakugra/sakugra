/**
 * Real-transient + deterministic modal body stereo instrument in Float64 (`exciterModal.ts`).
 *
 * Drives a coupled 2-pole modal resonator bank with either a recorded mono exciter buffer
 * (e.g. `pen_scratch`, `landing_thump`, `brush_swatter`, `paper_crumple`) or a deterministic
 * procedural transient exciter, preserving crisp real onset character over an exact tuned body.
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
  cos,
  exp,
  pow,
  sin,
  tan,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { MODAL_PRESETS } from './modal.ts';

export type ExciterKind =
  | 'pen_scratch'
  | 'landing_thump'
  | 'brush_swatter'
  | 'paper_crumple'
  | 'mallet'
  | 'pluck_click';

export interface ExciterModalPatch {
  readonly modeRatios?: readonly number[];
  readonly modeAmps?: readonly number[];
  readonly modeDecaysSec?: readonly number[];
  readonly modePans?: readonly number[];
  readonly baseDecaySec?: number;
  readonly dampingPermille?: number;
  readonly stereoSpread?: number;
  readonly pan?: number;
  readonly gain?: number;
  readonly exciter?: Float64Array | Float32Array;
  readonly exciterBank?: Readonly<Record<string, Float64Array | Float32Array>>;
  readonly exciterVaultId?: string;
  readonly exciterKind?: ExciterKind;
  readonly exciterWindowMs?: number;
  readonly exciterDryGain?: number;
  readonly bodyGain?: number;
  readonly maxTailSec?: number;
  /** v2 frequency-dependent damping cutoff `f_d` in Hz (capped <= 2400 Hz). */
  readonly freqDampingHz?: number;
  /** v2 velocity-mapped mallet low-pass rolloff (`f_mallet = 900 + 2600 * v^2`). */
  readonly malletLpf?: boolean;
  /** v2 acoustic doublet split for modes 1 and 2 in Hz (0.5..1.2 Hz, both in mid). */
  readonly doubletDetuneHz?: number;
  /** v2 band-limited (900 Hz..5 kHz) dry exciter blend (default 0.10 when v2 enabled). */
  readonly dryExciterGain?: number;
  /** v2 exciter source mode (`'buffer'` or `'mallet_pulse'` 4 ms 2.5 kHz pulse). */
  readonly exciterMode?: 'buffer' | 'mallet_pulse';
}

const MAX_MODES = 32;

function resolveExciterKind(patch: Readonly<ExciterModalPatch>): ExciterKind {
  if (patch.exciterKind) return patch.exciterKind;
  const id = patch.exciterVaultId ?? '';
  if (id.includes('landing_thump')) return 'landing_thump';
  if (id.includes('brush_swatter')) return 'brush_swatter';
  if (id.includes('paper_crumple')) return 'paper_crumple';
  if (id.includes('pen_scratch')) return 'pen_scratch';
  return 'pen_scratch';
}

function buildProceduralExciter(kind: ExciterKind, sr: number, seed: number, vel01: number): Float64Array {
  const rng = new Xoshiro128((seed ^ 0x517cc1b7) >>> 0);
  const durMs =
    kind === 'mallet' ? 12
    : kind === 'pluck_click' ? 8
    : kind === 'landing_thump' ? 32
    : kind === 'brush_swatter' ? 52
    : kind === 'paper_crumple' ? 48
    : 38; // pen_scratch
  const len = Math.max(16, Math.round((durMs * sr) / 1000));
  const out = new Float64Array(len);

  // Simple 1-pole / SVF shaping without closures
  const bpCenter =
    kind === 'landing_thump' ? 280 + 220 * vel01
    : kind === 'brush_swatter' ? 2400 + 2600 * vel01
    : kind === 'paper_crumple' ? 3200 + 3000 * vel01
    : kind === 'mallet' ? 750 + 1100 * vel01
    : kind === 'pluck_click' ? 2200 + 2800 * vel01
    : 2800 + 3400 * vel01;
  const q = kind === 'landing_thump' ? 0.9 : 1.1;
  const g = tan((PI * clamp(bpCenter, 60, sr * 0.42)) / sr);
  const k = 1 / q;
  const a1 = 1 / (1 + g * (g + k));
  const a2 = g * a1;
  const a3 = g * a2;
  let ic1 = 0;
  let ic2 = 0;

  const tauSec =
    kind === 'mallet' ? 0.0025
    : kind === 'pluck_click' ? 0.0018
    : kind === 'landing_thump' ? 0.008
    : 0.011;
  const fadeSamples = Math.max(8, Math.round(0.006 * sr));
  const atkSamples = Math.max(2, Math.round(0.0005 * sr));

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const wn = rng.nextFloat() * 2 - 1;
    // Crackle bursts for paper/pen scratch
    let raw = wn;
    if (kind === 'pen_scratch' || kind === 'paper_crumple') {
      const burst = rng.nextFloat() > 0.86 ? 2.4 : 0.45;
      raw *= burst;
    } else if (kind === 'landing_thump') {
      raw = raw * 0.55 + sin(TAU * 135 * t) * 0.75;
    }
    const v3 = raw - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    const bp = k * v1;
    const env =
      exp(-t / tauSec) *
      (i < atkSamples ? i / atkSamples : 1) *
      (i > len - fadeSamples ? (len - i) / fadeSamples : 1);
    out[i] = (bp * 0.85 + raw * 0.15) * env;
  }
  return out;
}

function buildMalletPulseExciter(sr: number): Float64Array {
  const len = Math.max(16, Math.round(0.004 * sr));
  const out = new Float64Array(len);
  const denom = Math.max(1, len - 1);
  for (let i = 0; i < len; i++) {
    const u = i / denom;
    const t = i / sr;
    const win = 0.5 * (1 - cos(TAU * u));
    out[i] = win * (0.68 + 0.32 * cos(TAU * 2500 * t));
  }
  return out;
}

function applyBandLimitLpfInPlace(buf: Float64Array, cutoffHz: number, sr: number): void {
  if (buf.length === 0) return;
  const fc = clamp(cutoffHz, 100, sr * 0.45);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alpha;
  const b0 = (1 - cw) / (2 * a0);
  const b1 = (1 - cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    buf[i] = y;
  }
}

function prepareExciterWindow(
  src: Float64Array | Float32Array,
  sr: number,
  windowMs: number,
  bandLimitDry = false,
): { drive: Float64Array; dry: Float64Array } {
  const maxWin = Math.max(16, Math.round((windowMs * sr) / 1000));
  const len = Math.min(src.length, maxWin);
  const drive = new Float64Array(len);
  const dry = new Float64Array(len);
  if (len === 0) return { drive, dry };

  let peak = 0;
  for (let i = 0; i < len; i++) {
    const a = Math.abs(src[i]);
    if (a > peak) peak = a;
  }
  const peakNorm = peak > 1e-9 ? 1 / peak : 0;
  const fadeIn = Math.min(len, Math.max(4, Math.round(0.001 * sr)));
  const fadeOut = Math.min(len, Math.max(16, Math.round(0.012 * sr)));
  const fadeOutStart = len - fadeOut;

  // 1-pole HPF (~900 Hz) for crisp dry transient overlay
  const hpCoeff = exp((-TAU * 900) / sr);
  let prevIn = 0;
  let prevHp = 0;
  let sumSq = 0;

  for (let i = 0; i < len; i++) {
    let w = 1.0;
    if (i < fadeIn) w *= i / fadeIn;
    if (i >= fadeOutStart && fadeOut > 0) w *= (len - i) / fadeOut;
    const s = src[i] * peakNorm * w;
    drive[i] = s;
    sumSq += s * s;

    const hp = hpCoeff * (prevHp + s - prevIn);
    prevIn = s;
    prevHp = hp;
    dry[i] = hp;
  }

  // Normalize drive to unit L2 energy so modal accumulation stays calibrated across all exciter lengths.
  const invNorm = sumSq > 1e-12 ? 1 / Math.sqrt(sumSq) : 0;
  for (let i = 0; i < len; i++) {
    drive[i] *= invNorm;
  }
  if (bandLimitDry) {
    applyBandLimitLpfInPlace(dry, 5000, sr);
  }
  return { drive, dry };
}

function renderExciterModalNote(note: CompiledNote, patch: Readonly<ExciterModalPatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const isV2 =
    patch.freqDampingHz !== undefined ||
    patch.malletLpf !== undefined ||
    patch.doubletDetuneHz !== undefined ||
    patch.dryExciterGain !== undefined ||
    patch.exciterMode !== undefined;

  const ratios = patch.modeRatios && patch.modeRatios.length > 0 ? patch.modeRatios : MODAL_PRESETS.free_bar;
  const modeCount = Math.min(MAX_MODES, ratios.length);
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);

  const artScale =
    note.art === NOTE_ART_CODE.accent
      ? 1.25
      : note.art === NOTE_ART_CODE.ghost
        ? 0.45
        : 1.0;
  const artDecayScale = note.art === NOTE_ART_CODE.staccato ? 0.42 : 1.0;

  const dampScale =
    patch.dampingPermille !== undefined
      ? clamp(1.4 - patch.dampingPermille / 1000, 0.2, 1.5)
      : 1.0;
  const baseDecaySec = Math.max(0.02, (patch.baseDecaySec ?? 1.5) * dampScale * artDecayScale);
  const maxTailSec = Math.max(0.05, patch.maxTailSec ?? 6.0);
  const basePan = clamp(patch.pan ?? 0, -1, 1);
  const spread = clamp(patch.stereoSpread ?? 0.35, 0, isV2 ? 0.65 : 1);
  const masterGain = (patch.gain ?? 0.5) * vel01 * artScale;
  const bodyGain = patch.bodyGain ?? 0.85;
  const dryBase = isV2 ? (patch.dryExciterGain ?? patch.exciterDryGain ?? 0.1) : (patch.exciterDryGain ?? 0.24);
  const exciterDryGain = dryBase * (0.45 + 0.55 * vel01);
  const brightExp = 1.2 - 0.55 * vel01;

  // Lookup recorded exciter if present, else procedural deterministic exciter (or v2 mallet pulse)
  const kind = resolveExciterKind(patch);
  const rawExc =
    isV2 && patch.exciterMode === 'mallet_pulse'
      ? buildMalletPulseExciter(sr)
      : patch.exciter ??
        (patch.exciterVaultId && patch.exciterBank ? patch.exciterBank[patch.exciterVaultId] : undefined) ??
        (patch.exciterBank ? patch.exciterBank[kind] : undefined) ??
        buildProceduralExciter(kind, sr, note.seed, vel01);

  const windowMs = clamp(patch.exciterWindowMs ?? 65, isV2 && patch.exciterMode === 'mallet_pulse' ? 4 : 5, 250);
  const { drive, dry } = prepareExciterWindow(rawExc, sr, windowMs, isV2);

  const hasFreqDamping = patch.freqDampingHz !== undefined;
  const fd = hasFreqDamping ? clamp(patch.freqDampingHz!, 100, 2400) : 2400;
  const doubletHz =
    patch.doubletDetuneHz !== undefined && patch.doubletDetuneHz > 0
      ? clamp(patch.doubletDetuneHz, 0.05, 5.0)
      : 0;
  const maxSlots = doubletHz > 0 ? modeCount + 2 : modeCount;

  let fundTau = baseDecaySec;
  if (hasFreqDamping) {
    let fundIdx = 0;
    for (let m = 0; m < modeCount; m++) {
      if (Math.abs(ratios[m] - 1) < 0.02) {
        fundIdx = m;
        break;
      }
    }
    const fundRatio = ratios[fundIdx];
    const fundFreq = f0 * fundRatio;
    const rawFundTau =
      patch.modeDecaysSec && fundIdx < patch.modeDecaysSec.length
        ? patch.modeDecaysSec[fundIdx] * artDecayScale
        : baseDecaySec / pow(Math.max(0.5, fundRatio), 0.55);
    fundTau = Math.max(0.002, rawFundTau / (1 + (fundFreq / fd) * (fundFreq / fd)));
  }

  const cArr = new Float64Array(maxSlots);
  const sArr = new Float64Array(maxSlots);
  const xArr = new Float64Array(maxSlots);
  const yArr = new Float64Array(maxSlots);
  const driveArr = new Float64Array(maxSlots);
  const gLArr = new Float64Array(maxSlots);
  const gRArr = new Float64Array(maxSlots);

  let activeCount = 0;
  let maxTau = 0.05;
  let ampNorm = 0;

  for (let m = 0; m < modeCount; m++) {
    const ratio = ratios[m];
    const freq = f0 * ratio;
    if (freq <= 1 || freq >= sr * 0.46) continue;

    const rawTau =
      patch.modeDecaysSec && m < patch.modeDecaysSec.length
        ? patch.modeDecaysSec[m] * artDecayScale
        : baseDecaySec / pow(Math.max(0.5, ratio), 0.55);
    let tau: number;
    if (hasFreqDamping) {
      const fRatio = freq / fd;
      tau = Math.max(0.002, rawTau / (1 + fRatio * fRatio));
      if (freq > 3000) {
        tau = Math.min(tau, 0.4 * fundTau);
      }
    } else {
      tau = Math.max(0.015, rawTau);
    }
    if (tau > maxTau) maxTau = tau;

    let rawAmp =
      patch.modeAmps && m < patch.modeAmps.length
        ? patch.modeAmps[m]
        : 1 / pow(m + 1, brightExp);
    if (patch.malletLpf) {
      const fMallet = 900 + 2600 * vel01 * vel01;
      const mRatio = freq / fMallet;
      rawAmp *= 1 / (1 + mRatio * mRatio);
    }

    const useDoublet = doubletHz > 0 && (m === 0 || m === 1);
    if (useDoublet) {
      const midPan = clamp(basePan, -0.85, 0.85);
      const midAngle = (midPan + 1) * 0.25 * PI;
      const gLMid = midPan === 0 ? SQRT1_2 : cos(midAngle);
      const gRMid = midPan === 0 ? SQRT1_2 : sin(midAngle);

      const omegaA = (TAU * freq) / sr;
      const rA = exp(-1 / (tau * sr));
      cArr[activeCount] = rA * cos(omegaA);
      sArr[activeCount] = rA * sin(omegaA);
      driveArr[activeCount] = rawAmp;
      gLArr[activeCount] = gLMid;
      gRArr[activeCount] = gRMid;
      ampNorm += rawAmp;
      activeCount++;

      const freqB = freq + doubletHz;
      if (freqB < sr * 0.46) {
        const omegaB = (TAU * freqB) / sr;
        cArr[activeCount] = rA * cos(omegaB);
        sArr[activeCount] = rA * sin(omegaB);
        driveArr[activeCount] = rawAmp * 0.5;
        gLArr[activeCount] = gLMid;
        gRArr[activeCount] = gRMid;
        ampNorm += rawAmp * 0.5;
        activeCount++;
      }
      continue;
    }

    const omega = (TAU * freq) / sr;
    const r = exp(-1 / (tau * sr));
    cArr[activeCount] = r * cos(omega);
    sArr[activeCount] = r * sin(omega);
    driveArr[activeCount] = rawAmp;

    const modePanOffset =
      patch.modePans && m < patch.modePans.length
        ? patch.modePans[m]
        : ratio <= 1.01
          ? 0
          : (m % 2 === 0 ? 1 : -1) * spread * clamp01(m / Math.max(1, modeCount - 1));
    const modePan = clamp(basePan + modePanOffset, isV2 ? -0.85 : -1, isV2 ? 0.85 : 1);
    const angle = (modePan + 1) * 0.25 * PI;
    gLArr[activeCount] = cos(angle);
    gRArr[activeCount] = sin(angle);
    ampNorm += rawAmp;
    activeCount++;
  }

  const noteSamples = Math.max(1, note.end - note.start);
  const naturalTailSamples = Math.ceil(Math.min(maxTailSec, maxTau * 6.91) * sr);
  const totalLen = Math.max(noteSamples, naturalTailSamples, drive.length);

  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  if (activeCount === 0 || ampNorm <= 0) {
    return { start: note.start, l, r };
  }

  const modalScale = (masterGain * bodyGain * 1.4142135623730951) / Math.max(1, Math.sqrt(ampNorm));
  for (let m = 0; m < activeCount; m++) {
    gLArr[m] *= modalScale;
    gRArr[m] *= modalScale;
  }

  const baseAngle = (basePan + 1) * 0.25 * PI;
  const dryGainL = cos(baseAngle) * masterGain * exciterDryGain * 1.4142135623730951;
  const dryGainR = sin(baseAngle) * masterGain * exciterDryGain * 1.4142135623730951;

  const fadeOutSamples = isV2
    ? Math.min(totalLen, Math.max(2, Math.round(0.01 * sr)))
    : Math.min(totalLen, Math.round(0.008 * sr));
  const fadeOutStart = totalLen - fadeOutSamples;
  const excLen = drive.length;

  for (let i = 0; i < totalLen; i++) {
    const exc = i < excLen ? drive[i] : 0;
    const dryS = i < excLen ? dry[i] : 0;
    let accL = dryS * dryGainL;
    let accR = dryS * dryGainR;

    for (let m = 0; m < activeCount; m++) {
      const xm = xArr[m];
      const ym = yArr[m];
      const nx = cArr[m] * xm - sArr[m] * ym + exc * driveArr[m];
      const ny = sArr[m] * xm + cArr[m] * ym;
      xArr[m] = nx;
      yArr[m] = ny;
      accL += ny * gLArr[m];
      accR += ny * gRArr[m];
    }

    if (i >= fadeOutStart && fadeOutSamples > 0) {
      const u = isV2
        ? 0.5 * (1 - cos((PI * (totalLen - 1 - i)) / Math.max(1, fadeOutSamples - 1)))
        : (totalLen - i) / fadeOutSamples;
      accL *= u;
      accR *= u;
    }
    l[i] = accL;
    r[i] = accR;
  }

  return { start: note.start, l, r };
}

export const exciterModalInstrument: Instrument<ExciterModalPatch> = {
  kind: 'exciter_modal',
  version: 1,
  renderNote: renderExciterModalNote,
};
