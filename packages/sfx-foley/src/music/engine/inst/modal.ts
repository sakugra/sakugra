/**
 * Deterministic damped-sinusoid modal resonator bank in Float64 (`modal.ts`).
 *
 * Uses coupled 2-pole rotation (`x_n = c*x - s*y; y_n = s*x + c*y` scaled by per-mode decay `r`)
 * in completely closure-free, allocation-free Float64 inner sample loops.
 * Fundamental tuning is exact within +-0.01 cents at 48 kHz.
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
  TAU,
  clamp,
  clamp01,
  cos,
  exp,
  pow,
  sin,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';

export const MODAL_PRESETS = {
  free_bar: [1, 2.76, 5.40, 8.93],
  armillary_ring: [0.5, 1, 1.2, 1.5, 2],
  membrane: [1, 1.59, 2.14, 2.30, 2.65],
  bell: [0.5, 1, 1.183, 1.506, 2, 2.514, 3.011],
  plate: [1, 1.58, 2.24, 2.92, 3.64, 4.41],
} as const;

export interface ModalPatch {
  readonly modeRatios?: readonly number[];
  readonly modeAmps?: readonly number[];
  readonly modeDecaysSec?: readonly number[];
  readonly modePans?: readonly number[];
  readonly baseDecaySec?: number;
  readonly stereoSpread?: number;
  readonly pan?: number;
  readonly gain?: number;
  readonly attackMs?: number;
  readonly inharmonicity?: number;
  readonly maxTailSec?: number;
  readonly dampOnRelease?: boolean;
  readonly releaseDecaySec?: number;
}

export const DEFAULT_MODAL_PATCH: Required<
  Pick<ModalPatch, 'modeRatios' | 'baseDecaySec' | 'stereoSpread' | 'pan' | 'gain' | 'attackMs' | 'inharmonicity' | 'maxTailSec'>
> = {
  modeRatios: MODAL_PRESETS.free_bar,
  baseDecaySec: 1.4,
  stereoSpread: 0.35,
  pan: 0,
  gain: 0.45,
  attackMs: 1.5,
  inharmonicity: 0,
  maxTailSec: 6.0,
};

const MAX_MODES = 32;

function renderModalNote(note: CompiledNote, patch: Readonly<ModalPatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const ratios = patch.modeRatios && patch.modeRatios.length > 0 ? patch.modeRatios : DEFAULT_MODAL_PATCH.modeRatios;
  const modeCount = Math.min(MAX_MODES, ratios.length);
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);

  const artScale =
    note.art === NOTE_ART_CODE.accent
      ? 1.25
      : note.art === NOTE_ART_CODE.ghost
        ? 0.45
        : 1.0;
  const artDecayScale = note.art === NOTE_ART_CODE.staccato ? 0.42 : 1.0;

  const baseDecaySec = Math.max(0.02, (patch.baseDecaySec ?? DEFAULT_MODAL_PATCH.baseDecaySec) * artDecayScale);
  const maxTailSec = Math.max(0.05, patch.maxTailSec ?? DEFAULT_MODAL_PATCH.maxTailSec);
  const basePan = clamp(patch.pan ?? DEFAULT_MODAL_PATCH.pan, -1, 1);
  const spread = clamp(patch.stereoSpread ?? DEFAULT_MODAL_PATCH.stereoSpread, 0, 1);
  const inharm = Math.max(0, patch.inharmonicity ?? DEFAULT_MODAL_PATCH.inharmonicity);
  const masterGain = (patch.gain ?? DEFAULT_MODAL_PATCH.gain) * vel01 * artScale;
  const brightExp = 1.25 - 0.55 * vel01; // louder = brighter upper partials

  const cArr = new Float64Array(modeCount);
  const sArr = new Float64Array(modeCount);
  const xArr = new Float64Array(modeCount);
  const yArr = new Float64Array(modeCount);
  const gLArr = new Float64Array(modeCount);
  const gRArr = new Float64Array(modeCount);

  let activeCount = 0;
  let maxTau = 0.05;
  let ampNorm = 0;

  for (let m = 0; m < modeCount; m++) {
    const ratio = ratios[m];
    const k = m + 1;
    const freq = f0 * ratio * (1 + inharm * k * k);
    if (freq <= 1 || freq >= sr * 0.46) continue;

    const tau = Math.max(
      0.015,
      patch.modeDecaysSec && m < patch.modeDecaysSec.length
        ? patch.modeDecaysSec[m] * artDecayScale
        : baseDecaySec / pow(Math.max(0.5, ratio), 0.55),
    );
    if (tau > maxTau) maxTau = tau;

    const rawAmp =
      patch.modeAmps && m < patch.modeAmps.length
        ? patch.modeAmps[m]
        : 1 / pow(m + 1, brightExp);

    const omega = (TAU * freq) / sr;
    const r = exp(-1 / (tau * sr));
    cArr[activeCount] = r * cos(omega);
    sArr[activeCount] = r * sin(omega);
    // Start in sine phase: y = 0 at i = 0, x = amp so sample 0 is 0 and sample 1 is amp*r*sin(omega).
    xArr[activeCount] = rawAmp;
    yArr[activeCount] = 0;

    // Keep fundamental (ratio <= 1) centered at basePan; spread upper modes symmetrically.
    const modePanOffset =
      patch.modePans && m < patch.modePans.length
        ? patch.modePans[m]
        : ratio <= 1.01
          ? 0
          : (m % 2 === 0 ? 1 : -1) * spread * clamp01(m / Math.max(1, modeCount - 1));
    const modePan = clamp(basePan + modePanOffset, -1, 1);
    const angle = (modePan + 1) * 0.25 * PI;
    gLArr[activeCount] = cos(angle);
    gRArr[activeCount] = sin(angle);
    ampNorm += rawAmp;
    activeCount++;
  }

  const noteSamples = Math.max(1, note.end - note.start);
  const naturalTailSamples = Math.ceil(Math.min(maxTailSec, maxTau * 6.91) * sr);
  const releaseTailSamples = patch.dampOnRelease
    ? Math.ceil((patch.releaseDecaySec ?? 0.12) * 5 * sr)
    : 0;
  const totalLen = Math.max(
    1,
    patch.dampOnRelease
      ? Math.min(Math.ceil(maxTailSec * sr), noteSamples + releaseTailSamples)
      : Math.max(noteSamples, naturalTailSamples),
  );

  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  if (activeCount === 0 || ampNorm <= 0) {
    return { start: note.start, l, r };
  }

  const scale = (masterGain * 1.4142135623730951) / Math.max(1, Math.sqrt(ampNorm));
  for (let m = 0; m < activeCount; m++) {
    gLArr[m] *= scale;
    gRArr[m] *= scale;
  }

  const attackSamples = Math.max(1, Math.round(((patch.attackMs ?? DEFAULT_MODAL_PATCH.attackMs) * sr) / 1000));
  const fadeOutSamples = Math.min(totalLen, Math.round(0.006 * sr));
  const fadeOutStart = totalLen - fadeOutSamples;
  const dampStart = patch.dampOnRelease ? noteSamples : totalLen;
  const dampCoeff = patch.dampOnRelease ? exp(-1 / (Math.max(0.01, patch.releaseDecaySec ?? 0.12) * sr)) : 1;
  let dampEnv = 1.0;

  for (let i = 0; i < totalLen; i++) {
    let accL = 0;
    let accR = 0;
    for (let m = 0; m < activeCount; m++) {
      const xm = xArr[m];
      const ym = yArr[m];
      accL += ym * gLArr[m];
      accR += ym * gRArr[m];
      xArr[m] = cArr[m] * xm - sArr[m] * ym;
      yArr[m] = sArr[m] * xm + cArr[m] * ym;
    }

    let env = 1.0;
    if (i < attackSamples) {
      env = 0.5 * (1 - cos((PI * i) / attackSamples));
    }
    if (i >= dampStart) {
      dampEnv *= dampCoeff;
      env *= dampEnv;
    }
    if (i >= fadeOutStart && fadeOutSamples > 0) {
      const u = (totalLen - i) / fadeOutSamples;
      env *= u;
    }
    l[i] = accL * env;
    r[i] = accR * env;
  }

  return { start: note.start, l, r };
}

export const modalInstrument: Instrument<ModalPatch> = {
  kind: 'modal',
  version: 1,
  renderNote: renderModalNote,
};
