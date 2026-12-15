/**
 * Atelier Kit percussion & clean pitch-envelope drum synthesizer in Float64 (`drumSynth.ts`).
 *
 * All names are strictly trademark-clean (`"long sine sub"`, `"kick"`, `"snare"`, `"closed_hat"`,
 * `"open_hat"`, `"rim"`, `"clap"`, `"tom"`, `"low_drum"`, `"brush_hit"`, `"paper_air"`, `"scrape"`).
 * Low-frequency kicks and sub voices stay strictly mono; `renderTrack` supports hi-hat choke groups.
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  clamp,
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

export type DrumVoiceKind =
  | 'kick'
  | 'long sine sub'
  | 'snare'
  | 'closed_hat'
  | 'open_hat'
  | 'rim'
  | 'clap'
  | 'tom'
  | 'low_drum'
  | 'brush_hit'
  | 'paper_air'
  | 'scrape';

export interface DrumSynthPatch {
  readonly drumKind?: DrumVoiceKind;
  readonly gain?: number;
  readonly pan?: number;
  readonly decaySec?: number;
  readonly toneHz?: number;
  readonly subHz?: number;
  readonly pitchDropHz?: number;
  readonly pitchEnvMs?: number;
  readonly brightness?: number;
  readonly exciter?: Float64Array | Float32Array;
  readonly exciterBank?: Readonly<Record<string, Float64Array | Float32Array>>;
}

function resolveDrumKind(note: CompiledNote, patch: Readonly<DrumSynthPatch>): DrumVoiceKind {
  if (patch.drumKind) return patch.drumKind;
  const midi = Math.round(note.midiCents / 100);
  if (midi === 35) return 'long sine sub';
  if (midi === 36) return 'kick';
  if (midi === 37) return 'rim';
  if (midi === 38 || midi === 40) return 'snare';
  if (midi === 39) return 'clap';
  if (midi === 41 || midi === 43 || midi === 45) return 'tom';
  if (midi === 42 || midi === 44) return 'closed_hat';
  if (midi === 46) return 'open_hat';
  if (midi === 47) return 'low_drum';
  if (midi === 48) return 'brush_hit';
  if (midi === 49) return 'paper_air';
  if (midi === 50) return 'scrape';
  return 'kick';
}

function renderKickOrSub(
  sr: number,
  vel01: number,
  gain: number,
  isLongSub: boolean,
  patch: Readonly<DrumSynthPatch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? (isLongSub ? 0.65 : 0.34), 0.08, 2.0);
  const n = Math.max(16, Math.ceil(durSec * sr));
  const l = new Float64Array(n);
  const r = new Float64Array(n);

  const fEnd = clamp(patch.subHz ?? (isLongSub ? 42 : 48), 28, 120);
  const fDrop = Math.max(10, patch.pitchDropHz ?? (isLongSub ? 78 : 115));
  const pitchTau = clamp((patch.pitchEnvMs ?? (isLongSub ? 28 : 20)) / 1000, 0.004, 0.12);
  const ampTau = isLongSub ? durSec * 0.38 : durSec * 0.28;
  const atkSamples = Math.max(1, Math.round(0.002 * sr));
  const fadeSamples = Math.min(n, Math.round(0.025 * sr));
  const fadeStart = n - fadeSamples;

  let ph = 0;
  let clickPh = 0;
  const clickGain = isLongSub ? 0.14 : 0.25 + 0.15 * vel01;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = fEnd + fDrop * exp(-t / pitchTau);
    ph += (TAU * f) / sr;
    if (ph > TAU) ph -= TAU;
    clickPh += (TAU * (1650 + 900 * vel01)) / sr;
    if (clickPh > TAU) clickPh -= TAU;

    const body = sin(ph) * exp(-t / ampTau);
    const click = sin(clickPh) * exp(-t / 0.0045) * clickGain;
    let env = 1.0;
    if (i < atkSamples) env = i / atkSamples;
    if (i >= fadeStart && fadeSamples > 0) env *= (n - i) / fadeSamples;

    const s = (body + click) * env * gain;
    l[i] = s;
    r[i] = s; // strictly mono low end
  }
  return { l, r };
}

function renderTomOrLowDrum(
  sr: number,
  vel01: number,
  gain: number,
  note: CompiledNote,
  isLowDrum: boolean,
  patch: Readonly<DrumSynthPatch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? (isLowDrum ? 0.36 : 0.32), 0.08, 1.5);
  const n = Math.max(16, Math.ceil(durSec * sr));
  const l = new Float64Array(n);
  const r = new Float64Array(n);

  const midi = Math.round(note.midiCents / 100);
  const baseHz = patch.toneHz ?? (isLowDrum ? 68 : midi === 45 ? 128 : midi === 43 ? 102 : 82);
  const fDrop = baseHz * 0.72;
  const pitchTau = 0.022;
  const ampTau = durSec * 0.32;
  const atkSamples = Math.max(1, Math.round(0.002 * sr));
  const fadeSamples = Math.min(n, Math.round(0.02 * sr));
  const fadeStart = n - fadeSamples;

  const exc = patch.exciter ?? (patch.exciterBank ? patch.exciterBank['audio.foley.landing_thump'] ?? patch.exciterBank['landing_thump'] : undefined);
  const excLen = exc ? Math.min(exc.length, Math.round(0.06 * sr)) : 0;

  let ph = 0;
  let ph2 = 0;
  const rng = new Xoshiro128((note.seed ^ 0x3b9aca07) >>> 0);

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = baseHz + fDrop * exp(-t / pitchTau);
    ph += (TAU * f) / sr;
    ph2 += (TAU * f * 1.59) / sr;
    if (ph > TAU) ph -= TAU;
    if (ph2 > TAU) ph2 -= TAU;

    const membrane = sin(ph) * exp(-t / ampTau) + 0.24 * sin(ph2) * exp(-t / (ampTau * 0.5));
    const thump = i < excLen && exc ? exc[i] * 0.45 * exp(-t / 0.025) : (rng.nextFloat() * 2 - 1) * 0.22 * exp(-t / 0.006);
    let env = 1.0;
    if (i < atkSamples) env = i / atkSamples;
    if (i >= fadeStart && fadeSamples > 0) env *= (n - i) / fadeSamples;

    const s = (membrane + thump * (0.6 + 0.4 * vel01)) * env * gain;
    l[i] = s;
    r[i] = s;
  }
  return { l, r };
}

function renderSnare(
  sr: number,
  vel01: number,
  gain: number,
  pan: number,
  seed: number,
  patch: Readonly<DrumSynthPatch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? 0.26, 0.06, 1.0);
  const n = Math.max(16, Math.ceil(durSec * sr));
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0x9e3779b9) >>> 0);

  const f1 = patch.toneHz ?? 186;
  const f2 = f1 * 1.76;
  const hpFreq = 1600 + 1800 * vel01;
  const lpFreq = 6800 + 3600 * vel01;

  // ZDF SVF coefficients for noise wire shaping
  const gHp = tan((PI * hpFreq) / sr);
  const kHp = 1 / 0.7071;
  const a1Hp = 1 / (1 + gHp * (gHp + kHp));
  const a2Hp = gHp * a1Hp;
  const a3Hp = gHp * a2Hp;

  const gLp = tan((PI * lpFreq) / sr);
  const kLp = 1 / 0.7071;
  const a1Lp = 1 / (1 + gLp * (gLp + kLp));
  const a2Lp = gLp * a1Lp;
  const a3Lp = gLp * a2Lp;

  let ic1H = 0;
  let ic2H = 0;
  let ic1L = 0;
  let ic2L = 0;
  let ph1 = 0;
  let ph2 = 0;

  const angle = (pan + 1) * 0.25 * PI;
  const gL = cos(angle) * 1.4142135623730951;
  const gR = sin(angle) * 1.4142135623730951;
  const fadeSamples = Math.min(n, Math.round(0.015 * sr));
  const fadeStart = n - fadeSamples;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const fDrop = 1 + 0.55 * exp(-t / 0.014);
    ph1 += (TAU * f1 * fDrop) / sr;
    ph2 += (TAU * f2 * fDrop) / sr;
    if (ph1 > TAU) ph1 -= TAU;
    if (ph2 > TAU) ph2 -= TAU;

    const body = (sin(ph1) * 0.6 + sin(ph2) * 0.4) * exp(-t / 0.055);

    const wn = rng.nextFloat() * 2 - 1;
    const v3h = wn - ic2H;
    const v1h = a1Hp * ic1H + a2Hp * v3h;
    const v2h = ic2H + a2Hp * ic1H + a3Hp * v3h;
    ic1H = 2 * v1h - ic1H;
    ic2H = 2 * v2h - ic2H;
    const hpOut = wn - kHp * v1h - v2h;

    const v3l = hpOut - ic2L;
    const v1l = a1Lp * ic1L + a2Lp * v3l;
    const v2l = ic2L + a2Lp * ic1L + a3Lp * v3l;
    ic1L = 2 * v1l - ic1L;
    ic2L = 2 * v2l - ic2L;
    const wire = v2l * exp(-t / (0.07 + 0.03 * vel01)) * (0.65 + 0.35 * vel01);

    let env = 1.0;
    if (i < 24) env = i / 24;
    if (i >= fadeStart && fadeSamples > 0) env *= (n - i) / fadeSamples;

    const s = (body * 0.65 + wire * 0.85) * env * gain;
    l[i] = s * gL;
    r[i] = s * gR;
  }
  return { l, r };
}

function renderHat(
  sr: number,
  vel01: number,
  gain: number,
  pan: number,
  seed: number,
  isOpen: boolean,
  patch: Readonly<DrumSynthPatch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? (isOpen ? 0.38 : 0.085), 0.025, 1.5);
  const n = Math.max(16, Math.ceil(durSec * sr));
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0x6a09e667) >>> 0);

  // 6 inharmonic metallic square/triangle partials
  const freqs = [296, 421, 563, 749, 987, 1341];
  const ph = new Float64Array(6);
  const inc = new Float64Array(6);
  for (let m = 0; m < 6; m++) {
    inc[m] = freqs[m] / sr;
    ph[m] = rng.nextFloat();
  }

  const hpHz = 6200 + 1800 * vel01;
  const gHp = tan((PI * hpHz) / sr);
  const kHp = 1 / 0.85;
  const a1 = 1 / (1 + gHp * (gHp + kHp));
  const a2 = gHp * a1;
  const a3 = gHp * a2;
  let ic1 = 0;
  let ic2 = 0;

  const ampTau = isOpen ? durSec * 0.32 : durSec * 0.25;
  const angle = (pan + 1) * 0.25 * PI;
  const gL = cos(angle) * 1.4142135623730951;
  const gR = sin(angle) * 1.4142135623730951;
  const fadeSamples = Math.min(n, Math.round(0.008 * sr));
  const fadeStart = n - fadeSamples;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let metal = 0;
    for (let m = 0; m < 6; m++) {
      let p = ph[m] + inc[m];
      if (p >= 1) p -= 1;
      ph[m] = p;
      metal += p < 0.5 ? 1 : -1;
    }
    metal = metal * (1 / 6) * 0.72 + (rng.nextFloat() * 2 - 1) * 0.28;

    const v3 = metal - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    const hpOut = metal - kHp * v1 - v2;

    let env = exp(-t / ampTau);
    if (i < 12) env *= i / 12;
    if (i >= fadeStart && fadeSamples > 0) env *= (n - i) / fadeSamples;

    const s = hpOut * env * gain * 0.65;
    l[i] = s * gL;
    r[i] = s * gR;
  }
  return { l, r };
}

function renderRimOrClap(
  sr: number,
  vel01: number,
  gain: number,
  pan: number,
  seed: number,
  isClap: boolean,
): { l: Float64Array; r: Float64Array } {
  const durSec = isClap ? 0.22 : 0.08;
  const n = Math.max(16, Math.ceil(durSec * sr));
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0xbb67ae85) >>> 0);

  const angle = (pan + 1) * 0.25 * PI;
  const gL = cos(angle) * 1.4142135623730951;
  const gR = sin(angle) * 1.4142135623730951;

  if (!isClap) {
    let ph1 = 0;
    let ph2 = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph1 += (TAU * 465) / sr;
      ph2 += (TAU * 1680) / sr;
      const body = sin(ph1) * exp(-t / 0.012) * 0.55 + sin(ph2) * exp(-t / 0.005) * 0.45;
      const click = (rng.nextFloat() * 2 - 1) * exp(-t / 0.002) * 0.35;
      const s = (body + click) * (i < 12 ? i / 12 : 1) * gain * 0.85;
      l[i] = s * gL;
      r[i] = s * gR;
    }
    return { l, r };
  }

  // Multi-burst clap through bandpass SVF
  const gBp = tan((PI * (1200 + 600 * vel01)) / sr);
  const kBp = 1 / 1.1;
  const a1 = 1 / (1 + gBp * (gBp + kBp));
  const a2 = gBp * a1;
  const a3 = gBp * a2;
  let ic1 = 0;
  let ic2 = 0;
  const burst1 = Math.round(0.011 * sr);
  const burst2 = Math.round(0.022 * sr);
  const burst3 = Math.round(0.034 * sr);

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const wn = rng.nextFloat() * 2 - 1;
    const v3 = wn - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    const bp = kBp * v1;

    let env = 0;
    if (i < burst1) env = exp(-i / (0.003 * sr));
    else if (i < burst2) env = exp(-(i - burst1) / (0.003 * sr));
    else if (i < burst3) env = exp(-(i - burst2) / (0.003 * sr));
    else env = exp(-(i - burst3) / (0.042 * sr)) * 0.9;

    const s = bp * env * gain * 1.1;
    l[i] = s * gL;
    r[i] = s * gR;
  }
  return { l, r };
}

function renderAtelierFoleyPerc(
  sr: number,
  vel01: number,
  gain: number,
  pan: number,
  seed: number,
  kind: 'brush_hit' | 'paper_air' | 'scrape',
  patch: Readonly<DrumSynthPatch>,
): { l: Float64Array; r: Float64Array } {
  const durSec = clamp(patch.decaySec ?? (kind === 'paper_air' ? 0.19 : 0.15), 0.04, 0.8);
  const n = Math.max(16, Math.ceil(durSec * sr));
  const l = new Float64Array(n);
  const r = new Float64Array(n);
  const rng = new Xoshiro128((seed ^ 0xa54ff53a) >>> 0);

  const bankKey =
    kind === 'brush_hit' ? 'audio.foley.brush_swatter'
    : kind === 'paper_air' ? 'audio.foley.paper_crumple'
    : 'audio.foley.pen_scratch';
  const shortKey =
    kind === 'brush_hit' ? 'brush_swatter'
    : kind === 'paper_air' ? 'paper_crumple'
    : 'pen_scratch';
  const exc = patch.exciter ?? (patch.exciterBank ? patch.exciterBank[bankKey] ?? patch.exciterBank[shortKey] : undefined);

  const centerHz =
    kind === 'brush_hit' ? 2800 + 2200 * vel01
    : kind === 'paper_air' ? 4600 + 3600 * vel01
    : 3400 + 2800 * vel01;
  const gBp = tan((PI * centerHz) / sr);
  const kBp = 1 / 0.85;
  const a1 = 1 / (1 + gBp * (gBp + kBp));
  const a2 = gBp * a1;
  const a3 = gBp * a2;
  let ic1 = 0;
  let ic2 = 0;

  const angle = (pan + 1) * 0.25 * PI;
  const gL = cos(angle) * 1.4142135623730951;
  const gR = sin(angle) * 1.4142135623730951;
  const tau = kind === 'paper_air' ? 0.048 : kind === 'brush_hit' ? 0.036 : 0.028;
  const fadeSamples = Math.min(n, Math.round(0.012 * sr));
  const fadeStart = n - fadeSamples;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const raw =
      exc && i < exc.length
        ? exc[i]
        : (rng.nextFloat() * 2 - 1) * (kind === 'scrape' && rng.nextFloat() > 0.85 ? 2.2 : 0.7);
    const v3 = raw - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    const bp = kBp * v1;

    let env = exp(-t / tau);
    if (i < 16) env *= i / 16;
    if (i >= fadeStart && fadeSamples > 0) env *= (n - i) / fadeSamples;

    const s = (bp * 0.75 + raw * 0.25) * env * gain;
    l[i] = s * gL;
    r[i] = s * gR;
  }
  return { l, r };
}

function renderDrumNote(note: CompiledNote, patch: Readonly<DrumSynthPatch>, ctx: NoteCtx): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const artScale =
    note.art === NOTE_ART_CODE.accent ? 1.25
    : note.art === NOTE_ART_CODE.ghost ? 0.42
    : 1.0;
  const gain = (patch.gain ?? 0.75) * vel01 * artScale;
  const pan = clamp(patch.pan ?? 0, -1, 1);
  const kind = resolveDrumKind(note, patch);

  if (kind === 'kick' || kind === 'long sine sub') {
    const { l, r } = renderKickOrSub(sr, vel01, gain, kind === 'long sine sub', patch);
    return { start: note.start, l, r };
  }
  if (kind === 'low_drum' || kind === 'tom') {
    const { l, r } = renderTomOrLowDrum(sr, vel01, gain, note, kind === 'low_drum', patch);
    return { start: note.start, l, r };
  }
  if (kind === 'snare') {
    const { l, r } = renderSnare(sr, vel01, gain, pan, note.seed, patch);
    return { start: note.start, l, r };
  }
  if (kind === 'closed_hat' || kind === 'open_hat') {
    const { l, r } = renderHat(sr, vel01, gain, pan, note.seed, kind === 'open_hat', patch);
    return { start: note.start, l, r };
  }
  if (kind === 'rim' || kind === 'clap') {
    const { l, r } = renderRimOrClap(sr, vel01, gain, pan, note.seed, kind === 'clap');
    return { start: note.start, l, r };
  }
  const { l, r } = renderAtelierFoleyPerc(sr, vel01, gain, pan, note.seed, kind, patch);
  return { start: note.start, l, r };
}

function renderDrumTrack(notes: readonly CompiledNote[], patch: Readonly<DrumSynthPatch>, ctx: NoteCtx): Voice {
  if (notes.length === 0) {
    return { start: 0, l: new Float64Array(1), r: new Float64Array(1) };
  }
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const sorted = [...notes].sort((a, b) =>
    a.start !== b.start ? a.start - b.start : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  const trackStart = sorted[0].start;
  const rendered: { voice: Voice; kind: DrumVoiceKind }[] = [];
  let maxEnd = trackStart + 1;

  for (let i = 0; i < sorted.length; i++) {
    const n = sorted[i];
    const kind = resolveDrumKind(n, patch);
    const v = renderDrumNote(n, patch, ctx);
    rendered.push({ voice: v, kind });
    const vEnd = v.start + v.l.length;
    if (vEnd > maxEnd) maxEnd = vEnd;
  }

  // Apply hi-hat choke: any closed_hat chokes active earlier open_hat voices with a 4 ms fade.
  const chokeFade = Math.max(1, Math.round(0.004 * sr));
  for (let i = 0; i < rendered.length; i++) {
    if (rendered[i].kind !== 'open_hat') continue;
    const openV = rendered[i].voice;
    for (let j = i + 1; j < rendered.length; j++) {
      if (rendered[j].kind !== 'closed_hat') continue;
      const chokeAt = rendered[j].voice.start;
      const rel = chokeAt - openV.start;
      if (rel >= 0 && rel < openV.l.length) {
        const endFade = Math.min(openV.l.length, rel + chokeFade);
        for (let k = rel; k < endFade; k++) {
          const g = 1 - (k - rel) / chokeFade;
          openV.l[k] *= g;
          openV.r[k] *= g;
        }
        for (let k = endFade; k < openV.l.length; k++) {
          openV.l[k] = 0;
          openV.r[k] = 0;
        }
        break;
      }
    }
  }

  const totalLen = Math.max(1, maxEnd - trackStart);
  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);
  for (let i = 0; i < rendered.length; i++) {
    const v = rendered[i].voice;
    const off = v.start - trackStart;
    for (let k = 0; k < v.l.length; k++) {
      l[off + k] += v.l[k];
      r[off + k] += v.r[k];
    }
  }
  return { start: trackStart, l, r };
}

export const drumSynthInstrument: Instrument<DrumSynthPatch> = {
  kind: 'drum_synth',
  version: 1,
  renderNote: renderDrumNote,
  renderTrack: renderDrumTrack,
};
