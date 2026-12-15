/**
 * Deterministic Karplus-Strong / damped waveguide pluck in Float64 (`pluck.ts`).
 *
 * Uses a 1-zero brightness-damping loop filter combined with a 1st-order Thiran allpass
 * fractional-delay interpolator and exact phase-delay compensation, keeping fundamental
 * tuning within +-1 cent across the musical range at 48 kHz.
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  atan2,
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

export interface PluckPatch {
  readonly decaySec?: number;
  readonly releaseDecaySec?: number;
  readonly damping?: number;
  readonly brightness?: number;
  readonly pickPosition?: number;
  readonly stereoWidth?: number;
  readonly pan?: number;
  readonly gain?: number;
  readonly dampOnRelease?: boolean;
}

function renderPluckNote(note: CompiledNote, patch: Readonly<PluckPatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const f0 = clamp(440 * pow(2, (note.midiCents - 6900) / 1200), 24, sr * 0.35);
  const artAmp =
    note.art === NOTE_ART_CODE.accent ? 1.25
    : note.art === NOTE_ART_CODE.ghost ? 0.45
    : 1.0;
  const artDecayScale = note.art === NOTE_ART_CODE.staccato ? 0.4 : 1.0;

  // Louder = brighter: lower damping weight `b` on louder notes
  const baseDamp = clamp(patch.damping ?? 0.38, 0.08, 0.5);
  const brightness = clamp01((patch.brightness ?? 0.65) * (0.55 + 0.45 * vel01) * (note.art === NOTE_ART_CODE.accent ? 1.15 : 1));
  const b = clamp(baseDamp * (1.15 - 0.55 * brightness), 0.08, 0.5);

  // Exact phase delay of H(z) = (1 - b) + b * z^-1 at omega0
  const omega0 = (TAU * f0) / sr;
  const lpPhaseDelay = -atan2(-b * sin(omega0), 1 - b + b * cos(omega0)) / omega0;
  const rawPeriod = sr / f0 - lpPhaseDelay;
  const intDelay = Math.max(4, Math.floor(rawPeriod - 0.5));
  const frac = clamp(rawPeriod - intDelay, 0.5, 1.5);
  const eta = (1 - frac) / (1 + frac);

  const decaySec = Math.max(0.06, (patch.decaySec ?? 1.8) * artDecayScale);
  const relDecaySec = Math.max(0.02, patch.releaseDecaySec ?? 0.14);
  const loopLoss = exp(-6.907755 / (decaySec * f0));
  const releaseLoss = exp(-6.907755 / (relDecaySec * f0));

  const noteSamples = Math.max(1, note.end - note.start);
  const tailSamples = patch.dampOnRelease
    ? Math.ceil(relDecaySec * 4.5 * sr)
    : Math.ceil(Math.min(5.0, decaySec * 2.2) * sr);
  const totalLen = patch.dampOnRelease ? noteSamples + tailSamples : Math.max(noteSamples, tailSamples);

  const bufSize = intDelay + 4;
  const ring = new Float64Array(bufSize);

  // Deterministic excitation burst with pick-position comb and DC removal
  const rng = new Xoshiro128((note.seed ^ 0x4b415250) >>> 0);
  const excRaw = new Float64Array(intDelay);
  let lpExc = 0;
  const excAlpha = clamp(0.25 + 0.72 * brightness, 0.15, 0.98);
  for (let i = 0; i < intDelay; i++) {
    const wn = rng.nextFloat() * 2 - 1;
    lpExc += (wn - lpExc) * excAlpha;
    excRaw[i] = lpExc;
  }

  const pickPos = clamp(patch.pickPosition ?? 0.22, 0.05, 0.5);
  const pickDelay = Math.max(1, Math.round(intDelay * pickPos));
  let mean = 0;
  for (let i = 0; i < intDelay; i++) {
    const comb = excRaw[i] - (i >= pickDelay ? excRaw[i - pickDelay] * 0.75 : 0);
    ring[i] = comb;
    mean += comb;
  }
  mean /= intDelay;
  let peak = 0;
  for (let i = 0; i < intDelay; i++) {
    ring[i] -= mean;
    const a = Math.abs(ring[i]);
    if (a > peak) peak = a;
  }
  if (peak > 1e-9) {
    const inv = 1 / peak;
    for (let i = 0; i < intDelay; i++) ring[i] *= inv;
  }

  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const pan = clamp(patch.pan ?? 0, -1, 1);
  const angle = (pan + 1) * 0.25 * PI;
  const gL = cos(angle) * 1.4142135623730951;
  const gR = sin(angle) * 1.4142135623730951;
  const gain = (patch.gain ?? 0.5) * vel01 * artAmp;
  const stereoOffset = clamp(Math.round((patch.stereoWidth ?? 0.35) * 0.00045 * sr), 0, 32);

  let wIdx = intDelay % bufSize;
  let prevS = ring[(wIdx - 1 + bufSize) % bufSize];
  let apXPrev = 0;
  let apYPrev = 0;
  let dcX = 0;
  let dcY = 0;
  const dcR = 0.997;

  const atkSamples = Math.max(1, Math.round(0.0012 * sr));
  const fadeSamples = Math.min(totalLen, Math.round(0.01 * sr));
  const fadeStart = totalLen - fadeSamples;
  const dampOnRel = Boolean(patch.dampOnRelease);

  for (let i = 0; i < totalLen; i++) {
    let rIdx = wIdx - intDelay;
    if (rIdx < 0) rIdx += bufSize;
    const s0 = ring[rIdx];

    // 1-zero damping filter
    const lp = (1 - b) * s0 + b * prevS;
    prevS = s0;

    // Loop attenuation (tightens after note.end if dampOnRelease is enabled)
    const loss = dampOnRel && i >= noteSamples ? releaseLoss : loopLoss;
    const attenuated = lp * loss;

    // Thiran 1st-order allpass fractional delay
    const apOut = eta * attenuated + apXPrev - eta * apYPrev;
    apXPrev = attenuated;
    apYPrev = apOut;

    ring[wIdx] = apOut;

    // DC blocker on output
    const dcOut = apOut - dcX + dcR * dcY;
    dcX = apOut;
    dcY = dcOut;

    let env = gain;
    if (i < atkSamples) env *= i / atkSamples;
    if (i >= fadeStart && fadeSamples > 0) env *= (totalLen - i) / fadeSamples;

    const outVal = dcOut * env;
    l[i] = outVal * gL;
    if (stereoOffset === 0 || i < stereoOffset) {
      r[i] = outVal * gR;
    } else {
      let rTap = wIdx - stereoOffset;
      if (rTap < 0) rTap += bufSize;
      r[i] = ring[rTap] * env * gR;
    }

    wIdx++;
    if (wIdx >= bufSize) wIdx = 0;
  }

  return { start: note.start, l, r };
}

export const pluckInstrument: Instrument<PluckPatch> = {
  kind: 'pluck',
  version: 1,
  renderNote: renderPluckNote,
};
