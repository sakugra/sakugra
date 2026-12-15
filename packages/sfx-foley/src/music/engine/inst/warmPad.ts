/**
 * Warm Pad v2 in deterministic Float64 (`warmPad.ts`).
 *
 * Implements §3.2 bowed & tape pad variants:
 *  - Bowed (S-A1, S-B1, S-D1, S-F1): 2 PolyBLEP saws `+-4 cents` in mid, ZDF SVF LPF
 *    `1.8*f0 + 500 Hz` (Q `0.6`), quadrature amp (`+-7%`) & cutoff (`+-12%`) LFOs at `0.8 Hz`,
 *    body shaping (`+3 dB @ 450 Hz`, `+2 dB @ 1.1 kHz`, `-3 dB @ 3.1 kHz`, optional S-D1 `-2.5 dB @ 280 Hz`),
 *    1.8 kHz breath noise (`-30 dB`), optional S-B1 `5 Hz +-6 cent` vibrato after `0.5 s`,
 *    ADAA (`g = 1.2, b = 0.10`) -> DC block -> post-LPF -> `triChorus` (`k = 0.30`).
 *  - Tape (S-E1): harmonics `1, 2, 3 * f0` (`1/k^2`), `3.5 kHz` LPF, `-3 dB @ 3.1 kHz`,
 *    wow (`0.45 Hz +-4 cents`) + flutter (`7 Hz +-0.7 cent`), ADAA (`g = 1.2, b = 0.08`)
 *    -> DC block -> post-LPF -> `triChorus` (`k = 0.25`).
 *
 * Pure Float64 `detMath` + `Xoshiro128` only. Closure-free hot loops.
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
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
import { applyAdaaTanhInPlace } from '../fx/adaa.ts';
import {
  applyButterworth2InPlace,
  applyCosineTailFadeInPlace,
  applyDcBlockInPlace,
  applyPeakingEq2InPlace,
  applyTriChorusSideInPlace,
} from '../fx/triChorus.ts';

export type WarmPadVariant = 'bowed' | 'tape';

export interface WarmPadPatch {
  /** Pad synthesis variant: `'bowed'` (A/B/D/F) or `'tape'` (E). Default `'bowed'`. */
  readonly variant?: WarmPadVariant;
  /** Master gain (default `0.34`). */
  readonly gain?: number;
  /** Raised-cosine attack time in seconds (default `0.6` bowed, `0.8` tape). */
  readonly attackSec?: number;
  /** Release time in seconds (default `0.9` bowed, `1.2` tape). */
  readonly releaseSec?: number;
  /** Enable S-B1 `5 Hz +-6 cent` vibrato after `0.5 s` (bowed variant only, default `false`). */
  readonly vibrato?: boolean;
  /** Optional S-D1 `280 Hz` peaking EQ cut in dB (e.g. `-2.5`, Q `1.0`). */
  readonly mudCutDb?: number;
  /** ADAA drive `g` (default `1.2`). */
  readonly adaaG?: number;
  /** ADAA asymmetry `b` (default `0.10` bowed, `0.08` tape). */
  readonly adaaB?: number;
  /** Side-only tri-chorus width `k` (default `0.30` bowed, `0.25` tape). */
  readonly chorusK?: number;
  /** Optional static pan `[-0.5, 0.5]` preserving `L + R = 2M` (default `0`). */
  readonly pan?: number;
  /** Optional note sustain duration override in seconds. */
  readonly durSec?: number;
}

function inlineBlep(p: number, dt: number): number {
  if (dt <= 0) return 0;
  if (p < dt) {
    const x = p / dt;
    return x + x - x * x - 1;
  }
  if (p > 1 - dt) {
    const x = (p - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

function renderWarmPadNote(
  note: CompiledNote,
  patch: Readonly<WarmPadPatch>,
  ctx: NoteCtx,
): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const variant: WarmPadVariant = patch.variant ?? 'bowed';
  const f0 = 440 * pow(2, (note.midiCents - 6900) / 1200);
  const artScale =
    note.art === NOTE_ART_CODE.accent
      ? 1.15
      : note.art === NOTE_ART_CODE.ghost
        ? 0.55
        : 1.0;

  const rawNoteSamples = Math.max(1, note.end - note.start);
  const durSamples =
    patch.durSec !== undefined ? Math.max(1, Math.round(patch.durSec * sr)) : rawNoteSamples;
  const noteSamples = Math.max(1, Math.round(durSamples * (note.art === NOTE_ART_CODE.staccato ? 0.65 : 1.0)));

  const atkSec = Math.max(0.01, patch.attackSec ?? (variant === 'tape' ? 0.8 : 0.6));
  const relSec = Math.max(0.05, patch.releaseSec ?? (variant === 'tape' ? 1.2 : 0.9));
  const atkSamples = Math.max(Math.round(0.004 * sr), Math.round(atkSec * sr));
  // Release tail reaches < -95 dBFS before 20 ms cosine fade
  const relSamples = Math.max(Math.round(0.1 * sr), Math.round(relSec * 2.1 * sr));
  const totalLen = noteSamples + relSamples;

  const gain = (patch.gain ?? 0.34) * (0.35 + 0.65 * vel01) * artScale;
  const rng = new Xoshiro128((note.seed ^ 0x3c6ef372) >>> 0);
  const mid = new Float64Array(totalLen);

  // Release multiplier so exp(-t / tau) drops by ~45 dB per `relSec` (~105 dB at 2.1*relSec)
  const relTauSamples = (relSec / 5.2) * sr;
  const relMul = exp(-1 / Math.max(1, relTauSamples));
  let noteEnv = 0;
  let freezeEnv = 1;
  let relEnv = 1;

  if (variant === 'bowed') {
    const detMinus = pow(2, -4 / 1200);
    const detPlus = pow(2, 4 / 1200);
    let p1 = rng.nextFloat();
    let p2 = rng.nextFloat();

    // Quadrature LFO at 0.8 Hz: amp +-7% (cos) & cutoff +-12% (sin)
    let lfoPh = rng.nextFloat() * TAU;
    const lfoInc = (TAU * 0.8) / sr;

    // Optional S-B1 vibrato: 5 Hz +-6 cents after 0.5 s
    const vibEnabled = patch.vibrato === true;
    const vibDelaySamples = Math.round(0.5 * sr);
    const vibRampSamples = Math.round(0.25 * sr);
    let vibPh = 0;
    const vibInc = (TAU * 5.0) / sr;

    // Seeded breath noise band-limited around 1.8 kHz at -30 dB
    const breathBuf = new Float64Array(totalLen);
    for (let i = 0; i < totalLen; i++) {
      breathBuf[i] = rng.nextFloat() * 2 - 1;
    }
    applyButterworth2InPlace(breathBuf, 'hp', 1250, sr, 0.9);
    applyButterworth2InPlace(breathBuf, 'lp', 2500, sr, 0.9);
    const breathGain = pow(10, -30 / 20) * 1.6;

    // Cytomic ZDF SVF at 1.8*f0 + 500 Hz, Q = 0.6
    const baseFc = clamp(1.8 * f0 + 500, 120, sr * 0.42);
    const kSvf = 1 / 0.6;
    const maxFc = sr * 0.44;
    let ic1 = 0;
    let ic2 = 0;

    for (let i = 0; i < totalLen; i++) {
      if (i < noteSamples) {
        noteEnv = i < atkSamples ? 0.5 * (1 - cos((PI * i) / atkSamples)) : 1;
        freezeEnv = noteEnv;
      } else {
        relEnv *= relMul;
        noteEnv = freezeEnv * relEnv;
      }

      const ampLfo = 1 + 0.07 * cos(lfoPh);
      const cutLfo = 1 + 0.12 * sin(lfoPh);
      lfoPh += lfoInc;
      if (lfoPh >= TAU) lfoPh -= TAU;

      let vibRatio = 1;
      if (vibEnabled && i > vibDelaySamples) {
        const ramp = clamp01((i - vibDelaySamples) / vibRampSamples);
        const cents = 6 * ramp * sin(vibPh);
        vibRatio = pow(2, cents / 1200);
        vibPh += vibInc;
        if (vibPh >= TAU) vibPh -= TAU;
      }

      const dt1 = clamp((f0 * detMinus * vibRatio) / sr, 0, 0.48);
      const dt2 = clamp((f0 * detPlus * vibRatio) / sr, 0, 0.48);

      const saw1 = 2 * p1 - 1 - inlineBlep(p1, dt1);
      const saw2 = 2 * p2 - 1 - inlineBlep(p2, dt2);
      p1 += dt1;
      if (p1 >= 1) p1 -= 1;
      p2 += dt2;
      if (p2 >= 1) p2 -= 1;

      const src = 0.5 * (saw1 + saw2) * 0.55 + breathBuf[i] * breathGain;

      const fc = clamp(baseFc * cutLfo, 80, maxFc);
      const g = tan((PI * fc) / sr);
      const a1 = 1 / (1 + g * (g + kSvf));
      const a2 = g * a1;
      const a3 = g * a2;
      const v3 = src - ic2;
      const v1 = a1 * ic1 + a2 * v3;
      const v2 = ic2 + a2 * ic1 + a3 * v3;
      ic1 = 2 * v1 - ic1;
      ic2 = 2 * v2 - ic2;

      mid[i] = v2 * noteEnv * ampLfo * gain;
    }

    // Body shaping EQ: +3 dB @ 450 Hz, +2 dB @ 1.1 kHz, -3 dB @ 3.1 kHz (Q 1.0), optional S-D1 mud cut
    applyPeakingEq2InPlace(mid, 450, 1.0, 3.0, sr);
    applyPeakingEq2InPlace(mid, 1100, 1.0, 2.0, sr);
    applyPeakingEq2InPlace(mid, 3100, 1.0, -3.0, sr);
    if (patch.mudCutDb !== undefined && Math.abs(patch.mudCutDb) > 0.01) {
      applyPeakingEq2InPlace(mid, 280, 1.0, patch.mudCutDb, sr);
    }

    // ADAA saturation + DC block + post-ADAA low-pass filter
    applyAdaaTanhInPlace(mid, patch.adaaG ?? 1.2, patch.adaaB ?? 0.1);
    applyDcBlockInPlace(mid, 20, sr);
    applyButterworth2InPlace(mid, 'lp', 6500, sr);
  } else {
    // Tape variant (S-E1): sines at 1, 2, 3 * f0 (1/k^2 gains), wow 0.45 Hz +-4c, flutter 7 Hz +-0.7c
    let ph1 = rng.nextFloat();
    let ph2 = rng.nextFloat();
    let ph3 = rng.nextFloat();
    let wowPh = rng.nextFloat() * TAU;
    let flutPh = rng.nextFloat() * TAU;
    const wowInc = (TAU * 0.45) / sr;
    const flutInc = (TAU * 7.0) / sr;

    // Normalize 1 + 1/4 + 1/9 harmonic sum
    const harmNorm = 0.5;
    for (let i = 0; i < totalLen; i++) {
      if (i < noteSamples) {
        noteEnv = i < atkSamples ? 0.5 * (1 - cos((PI * i) / atkSamples)) : 1;
        freezeEnv = noteEnv;
      } else {
        relEnv *= relMul;
        noteEnv = freezeEnv * relEnv;
      }

      const modCents = 4.0 * sin(wowPh) + 0.7 * sin(flutPh);
      wowPh += wowInc;
      if (wowPh >= TAU) wowPh -= TAU;
      flutPh += flutInc;
      if (flutPh >= TAU) flutPh -= TAU;

      const fMod = f0 * pow(2, modCents / 1200);
      const dt1 = clamp(fMod / sr, 0, 0.48);
      const dt2 = clamp((2 * fMod) / sr, 0, 0.48);
      const dt3 = clamp((3 * fMod) / sr, 0, 0.48);

      const s1 = sin(TAU * ph1);
      const s2 = dt2 < 0.46 ? 0.25 * sin(TAU * ph2) : 0;
      const s3 = dt3 < 0.46 ? (1 / 9) * sin(TAU * ph3) : 0;

      ph1 += dt1;
      if (ph1 >= 1) ph1 -= 1;
      ph2 += dt2;
      if (ph2 >= 1) ph2 -= 1;
      ph3 += dt3;
      if (ph3 >= 1) ph3 -= 1;

      mid[i] = (s1 + s2 + s3) * harmNorm * noteEnv * gain;
    }

    // 3.5 kHz LPF + -3 dB @ 3.1 kHz
    applyButterworth2InPlace(mid, 'lp', 3500, sr);
    applyPeakingEq2InPlace(mid, 3100, 1.0, -3.0, sr);
    if (patch.mudCutDb !== undefined && Math.abs(patch.mudCutDb) > 0.01) {
      applyPeakingEq2InPlace(mid, 280, 1.0, patch.mudCutDb, sr);
    }

    // ADAA saturation + DC block + post-ADAA low-pass filter
    applyAdaaTanhInPlace(mid, patch.adaaG ?? 1.2, patch.adaaB ?? 0.08);
    applyDcBlockInPlace(mid, 20, sr);
    applyButterworth2InPlace(mid, 'lp', 4500, sr);
  }

  // Pan preserving exact mono sum `L + R = 2M`, then side-only tri-chorus width
  const pan = clamp(patch.pan ?? 0, -0.5, 0.5);
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  const gL = 1 - pan;
  const gR = 1 + pan;
  for (let i = 0; i < totalLen; i++) {
    const s = mid[i];
    l[i] = s * gL;
    r[i] = s * gR;
  }

  const defaultK = variant === 'tape' ? 0.25 : 0.3;
  applyTriChorusSideInPlace(l, r, {
    k: patch.chorusK ?? defaultK,
    seed: note.seed ^ 0x13572468,
    sampleRate: sr,
  });

  // Final 20 ms cosine fade so both mid and tri-chorus side reach exact 0 (< -80 dBFS)
  applyCosineTailFadeInPlace(l, r, Math.round(0.02 * sr));
  return { start: note.start, l, r };
}

export const warmPadInstrument: Instrument<WarmPadPatch> = {
  kind: 'warm_pad',
  version: 1,
  renderNote: renderWarmPadNote,
};
