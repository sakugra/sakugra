import {
  FOLEY_CUE_KINDS, NOTE_ART_CODE, PI, SAMPLE_RATE, SAMPLES_PER_FRAME, TAU, Xoshiro128,
  clamp, cos, exp, frameToSample, pow, sin,
  type AudioHitMarkerSpec, type FilmDoc, type FoleyCueKind,
} from '@sakugra/contracts';
import {
  MAX_SAFE_PITCH_SHIFT_CENTS, resampleSinc, synthesizeFoleyCueWithBank, type FoleyStemBank,
} from './foleySynth.ts';
import { CytomicSvf, renderPolyBlepOsc, velocityToCutoffHz, type Stereo } from './musicality.ts';
import { applyFdnReverb } from './music/engine/fx/fdn.ts';
import { hashCanonicalPcm24 } from './music/engine/graph/pcmHash.ts';
import { encodeWav24Stereo } from './music/engine/graph/wav24.ts';
import { modalInstrument, type ModalPatch } from './music/engine/inst/modal.ts';
import {
  masterChainV2, measureLoudnessV2, measureTruePeakDbtpV2, truePeakLimitV2, type StereoBuffer64,
} from './music/engine/master/chainV2.ts';

export interface FilmHitAudioOptions {
  /** Decoded, zero-AI, mono 48 kHz stems keyed by cueRef or canonical vault asset id. */
  readonly stems?: Readonly<Record<string, Float32Array | undefined>>;
  /** Decoded stems for the legacy cinematic FoleyCueKind vocabulary. */
  readonly foleyBank?: FoleyStemBank;
  /** Optional pre-aligned 48 kHz score. Hit and duck points sidechain it, and vacuums hard-mute it. */
  readonly score?: Stereo;
}

export interface FilmHitAudio {
  readonly left: Float32Array;
  readonly right: Float32Array;
  readonly wav24: Uint8Array;
  /** Stereo RMS divided by the loudest frame's RMS. */
  readonly frameRms: Float32Array;
  /** Positive flux in high-frequency energy, normalized to the strongest onset. */
  readonly frameTransient: Float32Array;
  readonly metrics: {
    readonly peakDbtp: number;
    readonly approxLufs: number;
    readonly lraLu: number;
    readonly sampleSha256: string;
    readonly ai_generated_samples: 0;
  };
}

type Cue = FilmDoc['lanes']['sound']['foleyCues'][number];
type SampleSpan = { from: number; to: number }; // end-exclusive

const PAPER = 'audio.foley.paper_crumple';
const BRUSH = 'audio.foley.brush_swatter';
const IMPACT_BODY = 'audio.foley.landing_thump';
const IMPACT_SUB = 'audio.impacts.sub_drop_85_30';
const MASTER_CEILING = -1.5;
const DEFAULT_VACUUM = 6;
const MIN_VACUUM = 4;
const MAX_VACUUM = 12;
const DEFAULT_RISER = 72;

const msToSamples = (ms: number): number => Math.round(ms * SAMPLE_RATE / 1000);
const dbToLinear = (db: number): number => pow(10, clamp(db, -120, 24) / 20);
const centsToRatio = (cents: number): number => pow(2, cents / 1200);
const stereo64 = (n: number): StereoBuffer64 => ({ l: new Float64Array(n), r: new Float64Array(n) });

function markerSamples(marker: AudioHitMarkerSpec, available: number, defaultMs: number): number {
  const desired = marker.durationFrames === undefined ? msToSamples(defaultMs) : frameToSample(marker.durationFrames);
  return Math.min(available, desired);
}

function seedFor(marker: AudioHitMarkerSpec): number {
  let seed = marker.frame | 0;
  for (let i = 0; i < marker.id.length; i++) seed = Math.imul(seed ^ marker.id.charCodeAt(i), 16777619);
  return seed >>> 0;
}

/** Copy with short edge fades. The recording's pitch shift always stays in the vault's legal range. */
function prepareStem(src: Float32Array | undefined, length: number, cents: number, attackMs = 0.5): Float32Array | undefined {
  if (!src?.length) return undefined;
  const ratio = centsToRatio(clamp(cents, -MAX_SAFE_PITCH_SHIFT_CENTS, MAX_SAFE_PITCH_SHIFT_CENTS));
  const pitched = ratio === 1 ? src : resampleSinc(src, ratio);
  const n = Math.min(length, pitched.length);
  const out = new Float32Array(n);
  const attack = Math.min(msToSamples(attackMs), Math.max(1, n / 4));
  const release = Math.min(msToSamples(8), Math.max(1, n / 4));
  for (let i = 0; i < n; i++) out[i] = pitched[i] * Math.min(1, i / attack, (n - 1 - i) / release);
  return out;
}

function addStereo(bus: StereoBuffer64, start: number, l: ArrayLike<number>, r: ArrayLike<number>, gain: number): void {
  const n = Math.min(l.length, r.length, bus.l.length - start);
  for (let i = 0; i < n; i++) {
    bus.l[start + i] += l[i] * gain;
    bus.r[start + i] += r[i] * gain;
  }
}

function renderSub(n: number, fromHz: number, toHz: number, glideMs: number, decayMs: number): Float32Array {
  const x = new Float32Array(n);
  const glide = exp(-1 / msToSamples(glideMs));
  const decay = exp(-1 / msToSamples(decayMs));
  let offset = fromHz - toHz;
  let envelope = 1;
  let phase = 0;
  for (let i = 0; i < n; i++) {
    x[i] = sin(phase) * envelope * Math.min(1, i / msToSamples(2), (n - 1 - i) / msToSamples(12));
    phase += (TAU * (toHz + offset)) / SAMPLE_RATE;
    if (phase >= TAU) phase -= TAU;
    offset *= glide;
    envelope *= decay;
  }
  return x;
}

function renderNoiseBurst(
  n: number, rng: Xoshiro128, lowHz: number, highHz: number, decayMs: number, attackMs = 0.5,
): Float32Array {
  const high = new CytomicSvf({ mode: 'hp', smoothMs: 0 });
  const low = new CytomicSvf({ mode: 'lp', smoothMs: 0 });
  const decay = exp(-1 / msToSamples(decayMs));
  const x = new Float32Array(n);
  let env = 1;
  for (let i = 0; i < n; i++) {
    const noise = high.process(rng.nextFloat() * 2 - 1, lowHz);
    x[i] = low.process(noise, highHz) * env * Math.min(1, i / msToSamples(attackMs), (n - 1 - i) / msToSamples(2));
    env *= decay;
  }
  return x;
}

function modalBody(marker: AudioHitMarkerSpec, n: number, hz: number, patch: ModalPatch): StereoBuffer64 {
  const cents = clamp(marker.pitchCents ?? 0, -2400, 2400);
  // The resonator bank has a minimum 50 ms natural tail. Crop it when an authored cue is shorter.
  const voice = modalInstrument.renderNote({
    id: marker.id, track: 0, start: 0, end: n,
    midiCents: 6900 + hz + cents, velocity: 127, seed: seedFor(marker), art: NOTE_ART_CODE.none,
  }, {
    ...patch, maxTailSec: n / SAMPLE_RATE, attackMs: 0.8,
  }, { sampleRate: SAMPLE_RATE, keyTonicPc: 0, tension: () => 0 });
  const l = voice.l.subarray(0, n);
  const r = voice.r.subarray(0, n);
  if (voice.l.length > n) {
    for (let i = Math.max(0, n - msToSamples(6)); i < n; i++) {
      const fade = (n - 1 - i) / Math.min(n, msToSamples(6));
      l[i] *= fade;
      r[i] *= fade;
    }
  }
  return { l, r };
}

const SWAP_BODY: ModalPatch = { modeRatios: [1, 1.71, 2.34], modeAmps: [1, 0.8, 0.6], baseDecaySec: 0.02 };
const PRESS_BODY: ModalPatch = { modeRatios: [1, 1.94, 3.17, 6.11], modeAmps: [1, 0.75, 0.44, 0.2], baseDecaySec: 0.05 };
const RATCHET_BODY: ModalPatch = { modeRatios: [1, 2.31, 4.87, 8.39], modeAmps: [1, 0.54, 0.37, 0.22], baseDecaySec: 0.036 };
const CUSTOM_BODY: ModalPatch = { modeRatios: [1, 1.47, 2.69, 4.52], modeAmps: [1, 0.74, 0.45, 0.18], baseDecaySec: 0.042 };
const DROP_BODY: ModalPatch = {
  modeRatios: [1, 1.56, 2.25, 3.02], modeAmps: [0.58, 1, 0.8, 0.43],
  modeDecaysSec: [0.055, 0.053, 0.043, 0.033], stereoSpread: 0.30,
};

const PERCUSSION = {
  style_swap_kick: { ms: 125, tuningCents: -300, body: SWAP_BODY, snap: 0.58, crackMs: 5, sub: 0.29, subHz: 102, stem: PAPER, stemGain: 0.33, gain: 0.60 },
  print_thunk: { ms: 210, tuningCents: -1340, body: PRESS_BODY, snap: 0.39, crackMs: 7, sub: 0.15, subHz: 86, stem: IMPACT_BODY, stemGain: 0.53, gain: 0.81 },
  rig_peel_low: { ms: 155, tuningCents: -1900, body: RATCHET_BODY, snap: 0.38, crackMs: 8, sub: 0.36, subHz: 72, stem: undefined, stemGain: 0.35, gain: 0.64 },
  custom: { ms: 160, tuningCents: -500, body: CUSTOM_BODY, snap: 0.41, crackMs: 9, sub: 0.10, subHz: 104, stem: undefined, stemGain: 0.42, gain: 0.65 },
} as const;

function addPercussion(
  bus: StereoBuffer64, marker: AudioHitMarkerSpec & { kind: keyof typeof PERCUSSION }, opts: FilmHitAudioOptions,
): void {
  const voice = PERCUSSION[marker.kind];
  const start = frameToSample(marker.frame);
  const n = markerSamples(marker, bus.l.length - start, voice.ms);
  const cents = marker.pitchCents ?? 0;
  const pitch = centsToRatio(clamp(cents, -2400, 2400));
  const gain = voice.gain * dbToLinear(marker.gainDb ?? 0);
  const body = modalBody(marker, Math.min(n, msToSamples(voice.ms)), voice.tuningCents, voice.body);
  const sub = renderSub(Math.min(n, msToSamples(85)), voice.subHz * pitch, 41 * pitch, 16, 24);
  const rng = new Xoshiro128(seedFor(marker));
  const snap = renderNoiseBurst(Math.min(n, msToSamples(20)), rng, 2900 * pitch, 8500 * pitch, voice.crackMs);
  const ref = marker.cueRef ?? voice.stem;
  const accent = prepareStem(ref ? opts.stems?.[ref] : undefined, Math.min(n, msToSamples(85)), cents);
  if (accent) addStereo(bus, start, accent, accent, gain * voice.stemGain);
  addStereo(bus, start, body.l, body.r, gain);
  addStereo(bus, start, sub, sub, gain * voice.sub);
  addStereo(bus, start, snap, snap, gain * voice.snap);
}

function addRiser(bus: StereoBuffer64, marker: AudioHitMarkerSpec, endSample: number, opts: FilmHitAudioOptions): void {
  const start = frameToSample(marker.frame);
  const n = endSample - start;
  if (n <= 0) return;
  const seconds = n / SAMPLE_RATE;
  const pitch = centsToRatio(clamp(marker.pitchCents ?? 0, -2400, 2400));
  const gain = 0.49 * dbToLinear(marker.gainDb ?? 0);
  const tone = renderPolyBlepOsc((t) => 295 * pitch * pow(2, t / seconds), n);
  const filter = new CytomicSvf({ mode: 'lp', q: 1.4, smoothMs: 0 });
  const airBand = new CytomicSvf({ mode: 'bp', q: 0.85, smoothMs: 0 });
  const rng = new Xoshiro128(seedFor(marker));
  const brush = prepareStem(opts.stems?.[marker.cueRef ?? BRUSH], n, marker.pitchCents ?? 0);
  const brushStart = n - (brush?.length ?? 0);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const cutoff = velocityToCutoffHz(u, 300, 6800);
    const env = gain * (0.08 + 0.92 * u * u) * Math.min(1, i / msToSamples(5), (n - 1 - i) / msToSamples(3));
    const air = airBand.process(rng.nextFloat() * 2 - 1, cutoff);
    const mono = 0.28 * filter.process(tone[i], cutoff) + 0.42 * air + 0.42 * (brush?.[i - brushStart] ?? 0);
    const side = 0.16 * (air - prev) * (1 - u);
    bus.l[start + i] += (mono + side) * env;
    bus.r[start + i] += (mono - side) * env;
    prev = air;
  }
}

function addDrop(bus: StereoBuffer64, marker: AudioHitMarkerSpec, opts: FilmHitAudioOptions): void {
  const start = frameToSample(marker.frame);
  const available = bus.l.length - start;
  const tail = Math.min(available, msToSamples(2450));
  const n = markerSamples(marker, tail, 510);
  const cents = marker.pitchCents ?? 0;
  const pitch = centsToRatio(clamp(cents, -300, 300));
  const gain = 1.25 * dbToLinear(marker.gainDb ?? 0);
  const rng = new Xoshiro128(seedFor(marker));

  const body = modalBody(marker, Math.min(n, msToSamples(260)), -980, DROP_BODY);
  const thump = prepareStem(opts.stems?.[marker.cueRef ?? IMPACT_BODY], n, cents);
  const sub = prepareStem(opts.stems?.[IMPACT_SUB], n, cents)
    ?? renderSub(Math.min(n, msToSamples(510)), 85 * pitch, 31 * pitch, 70, 118);
  const snap = renderNoiseBurst(Math.min(n, msToSamples(22)), rng, 3550 * pitch, 8800 * pitch, 3.7);
  const airL = renderNoiseBurst(Math.min(n, msToSamples(190)), rng, 10300 * pitch, 17400 * pitch, 48, 1.5);
  const airR = renderNoiseBurst(airL.length, rng, 10300 * pitch, 17400 * pitch, 48, 1.5);
  const wet = stereo64(tail);

  for (let i = 0; i < tail; i++) {
    const air = 0.41 * ((airL[i] ?? 0) - (airR[i] ?? 0));
    const crack = 1.9 * (snap[i] ?? 0);
    const strike = 0.72 * (thump?.[i] ?? 0);
    const bass = 0.25 * (sub[i] ?? 0);
    const l = 0.70 * (body.l[i] ?? 0) + strike;
    const r = 0.70 * (body.r[i] ?? 0) + strike;
    bus.l[start + i] += gain * (crack + air + l + bass);
    bus.r[start + i] += gain * (crack - air + r + bass);
    // Feed stereo air and modal body separately. The swept sub stays dry and mono.
    wet.l[i] = l + 0.17 * crack + air;
    wet.r[i] = r + 0.17 * crack - air;
  }
  applyFdnReverb(wet.l, wet.r, {
    rt60Sec: 1.95, preDelayMs: 29, damping: 0.42, width: 1, wet: 1, dry: 0,
  });
  addStereo(bus, start, wet.l, wet.r, gain * 0.62);
}

function isLegacyFoleyKind(ref: string): ref is FoleyCueKind {
  return FOLEY_CUE_KINDS.some((kind) => kind === ref);
}

function addFoley(bus: StereoBuffer64, cue: Cue, opts: FilmHitAudioOptions, roundRobin: number): void {
  const start = frameToSample(cue.frame);
  const maxSamples = bus.l.length - start;
  const duration = Math.min(maxSamples, cue.durationFrames === undefined ? maxSamples : frameToSample(cue.durationFrames));
  let samples = prepareStem(opts.stems?.[cue.cueRef], duration, cue.pitchCents ?? 0);
  if (!samples && isLegacyFoleyKind(cue.cueRef)) {
    const rendered = synthesizeFoleyCueWithBank({
      ...cue,
      kind: cue.cueRef,
      startSec: start / SAMPLE_RATE,
      durationSec: cue.durationFrames === undefined ? undefined : duration / SAMPLE_RATE,
      gainDb: cue.gainDb ?? 0,
      pan: cue.pan ?? 0,
    }, roundRobin % 8, { stemBank: opts.foleyBank }).samples;
    samples = prepareStem(rendered, duration, 0);
  }
  if (!samples) return;
  const angle = ((cue.pan ?? 0) + 1) * PI / 4;
  const gain = dbToLinear(cue.gainDb ?? 0);
  if (cue.space) {
    const wet = stereo64(Math.min(maxSamples, samples.length + msToSamples(500)));
    wet.l.set(samples.map((x) => x * cos(angle)));
    wet.r.set(samples.map((x) => x * sin(angle)));
    const size = { tight_chronograph_booth: 0.45, blasted_rock_tunnel: 0.85, open_mountain_ridge: 1, vast_sanctuary: 1.4 }[cue.space];
    applyFdnReverb(wet.l, wet.r, { size, rt60Sec: size, wet: 0.2, dry: 1 });
    addStereo(bus, start, wet.l, wet.r, gain);
    return;
  }
  const l = gain * cos(angle);
  const r = gain * sin(angle);
  for (let i = 0; i < samples.length; i++) {
    bus.l[start + i] += samples[i] * l;
    bus.r[start + i] += samples[i] * r;
  }
}

function nextAtOrAfter(sorted: readonly number[], frame: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const middle = Math.floor((lo + hi) / 2);
    if (sorted[middle] < frame) lo = middle + 1;
    else hi = middle;
  }
  return sorted[lo] ?? Infinity;
}

function planVacuums(markers: readonly AudioHitMarkerSpec[], drops: readonly number[], filmEnd: number): SampleSpan[] {
  const spans: SampleSpan[] = [];
  const linkedDrops = new Set<number>();
  for (const { kind, frame, durationFrames, vacuumSamples } of markers) {
    if (kind !== 'silence_vacuum') continue;
    // A vacuum at a drop labels its lead-in. A nearby earlier marker labels the start of the gap.
    const next = nextAtOrAfter(drops, frame);
    if (next - frame <= MAX_VACUUM) {
      const length = next === frame
        ? clamp(durationFrames ?? DEFAULT_VACUUM, MIN_VACUUM, MAX_VACUUM)
        : Math.max(MIN_VACUUM, next - frame);
      const samples = next === frame ? vacuumSamples ?? frameToSample(length) : frameToSample(length);
      spans.push({ from: Math.max(0, frameToSample(next) - samples), to: frameToSample(next) });
      linkedDrops.add(next);
    } else {
      const end = Math.min(filmEnd, frame + clamp(durationFrames ?? DEFAULT_VACUUM, MIN_VACUUM, MAX_VACUUM));
      spans.push({ from: frameToSample(frame), to: frameToSample(end) });
    }
  }
  let previousDrop = 0;
  for (const frame of drops) {
    if (!linkedDrops.has(frame)) spans.push({ from: frameToSample(Math.max(previousDrop + 1, frame - DEFAULT_VACUUM, 0)), to: frameToSample(frame) });
    previousDrop = frame;
  }
  // Keep even tightly spaced authored drops audible on their exact frame.
  const dropSamples = drops.map(frameToSample);
  return spans.map(({ from, to }) => ({
    from: Math.max(from, (nextAtOrAfter(dropSamples, from) < to ? to - SAMPLES_PER_FRAME : from)), to,
  }))
    .filter(({ from, to }) => from < to)
    .sort((a, b) => a.from - b.from);
}

function addAnticipation(
  bus: StereoBuffer64, markers: readonly AudioHitMarkerSpec[], vacuums: readonly SampleSpan[],
  drops: readonly number[], filmEnd: number, opts: FilmHitAudioOptions,
): void {
  const stops = vacuums.map(({ from }) => from);
  const authoredEnds = new Set<number>();
  for (const marker of markers) {
    if (marker.kind !== 'riser') continue;
    const start = frameToSample(marker.frame);
    const stop = nextAtOrAfter(stops, start + 1);
    const duration = marker.durationFrames === undefined
      ? (stop - start <= frameToSample(108) ? stop - start : frameToSample(DEFAULT_RISER))
      : frameToSample(marker.durationFrames);
    const end = Math.min(frameToSample(filmEnd), start + duration, stop);
    addRiser(bus, marker, end, opts);
    if (end - start >= frameToSample(36)) authoredEnds.add(end);
  }
  const leadInByDrop = new Map<number, number>();
  for (const { from, to } of vacuums) if (!leadInByDrop.has(to)) leadInByDrop.set(to, from);
  let previous = 0;
  for (const frame of drops) {
    const dropSample = frameToSample(frame);
    const end = leadInByDrop.get(dropSample) ?? dropSample;
    if (!authoredEnds.has(end)) {
      const start = Math.max(previous, Math.ceil(end / SAMPLES_PER_FRAME) - DEFAULT_RISER);
      addRiser(bus, { id: 'drop_riser', kind: 'riser', frame: start }, end, opts);
    }
    previous = frame;
  }
}

function mixSupport(
  hero: StereoBuffer64, support: StereoBuffer64, frames: readonly number[], score: Stereo | undefined,
): void {
  const points = [...new Set(frames)].sort((a, b) => a - b);
  const attack = msToSamples(3);
  const hold = msToSamples(200);
  const release = msToSamples(150);
  let point = 0;
  let last = -Infinity;
  for (let i = 0; i < hero.l.length; i++) {
    if (i === frameToSample(points[point] ?? Infinity)) last = frameToSample(points[point++]);
    const until = frameToSample(points[point] ?? Infinity) - i;
    const anticipation = clamp(1 - until / attack, 0, 1);
    const recovery = clamp(1 - (i - last - hold) / release, 0, 1);
    const gain = 1 - 0.5 * Math.max(anticipation, recovery);
    hero.l[i] += (support.l[i] + (score?.left[i] ?? 0)) * gain;
    hero.r[i] += (support.r[i] + (score?.right[i] ?? 0)) * gain;
  }
}

function silenceVacuums(
  l: Float64Array | Float32Array, r: Float64Array | Float32Array, spans: readonly SampleSpan[], ramp: boolean,
): void {
  for (const { from: start, to: end } of spans) {
    if (ramp) {
      const fade = msToSamples(3);
      for (let i = Math.max(0, start - fade); i < start; i++) {
        const gain = (start - 1 - i) / fade;
        l[i] *= gain;
        r[i] *= gain;
      }
    }
    l.fill(0, start, end);
    r.fill(0, start, end);
  }
}

function framesFromAudio(left: Float32Array, right: Float32Array, count: number): Pick<FilmHitAudio, 'frameRms' | 'frameTransient'> {
  const frameRms = new Float32Array(count);
  const frameTransient = new Float32Array(count);
  let maxRms = 0;
  let maxTransient = 0;
  let prevL = 0;
  let prevR = 0;
  let prevDetail = 0;
  for (let frame = 0; frame < count; frame++) {
    const start = frameToSample(frame);
    let energy = 0;
    let detail = 0;
    for (let i = start; i < start + SAMPLES_PER_FRAME; i++) {
      const l = left[i];
      const r = right[i];
      const dl = l - prevL;
      const dr = r - prevR;
      energy += l * l + r * r;
      detail += dl * dl + dr * dr;
      prevL = l;
      prevR = r;
    }
    const rms = Math.sqrt(energy / (2 * SAMPLES_PER_FRAME));
    const detailRms = Math.sqrt(detail / (2 * SAMPLES_PER_FRAME));
    const onset = energy > 0 ? Math.max(0, detailRms - 1.25 * prevDetail) : 0;
    frameRms[frame] = rms;
    frameTransient[frame] = onset;
    maxRms = Math.max(maxRms, frameRms[frame]);
    maxTransient = Math.max(maxTransient, frameTransient[frame]);
    prevDetail = detailRms;
  }
  if (maxRms > 0) for (let i = 0; i < count; i++) frameRms[i] /= maxRms;
  if (maxTransient > 0) for (let i = 0; i < count; i++) frameTransient[i] = Math.sqrt(frameTransient[i] / maxTransient);
  return { frameRms, frameTransient };
}

/**
 * Render a film's sound lane on its fixed 48 kHz / 60 fps clock. Legacy impact points fill in
 * unmarked drops. Unresolved external foley refs contribute silence; callers can supply decoded stems.
 * True-peak limiting preserves sample indices. LRA measures the authored arc and may be zero when
 * the film is too short for a 3 s window or when it contains no dynamics.
 */
export function renderFilmHitPointAudio(film: FilmDoc, opts: FilmHitAudioOptions = {}): FilmHitAudio {
  const duration = film.header.durationFrames;
  const inFilm = (frame: number): boolean => frame >= 0 && frame < duration;
  const { hitMarkers = [], impactHitPoints, duckHitPoints, foleyCues } = film.lanes.sound;
  const markers = hitMarkers.filter(({ frame }) => inFilm(frame));
  const explicitDrops = new Set(markers.filter(({ kind }) => kind === 'drop').map(({ frame }) => frame));
  for (const frame of impactHitPoints) {
    if (inFilm(frame) && !explicitDrops.has(frame)) {
      markers.push({ id: 'legacy_impact', kind: 'drop', frame });
      explicitDrops.add(frame);
    }
  }
  const drops = [...explicitDrops].sort((a, b) => a - b);
  const vacuums = planVacuums(markers, drops, duration);
  const totalSamples = frameToSample(duration);
  const hero = stereo64(totalSamples);
  const support = stereo64(totalSamples);
  addAnticipation(hero, markers, vacuums, drops, duration, opts);
  for (const marker of markers) {
    switch (marker.kind) {
      case 'drop': addDrop(hero, marker, opts); break;
      case 'style_swap_kick':
      case 'print_thunk':
      case 'rig_peel_low':
      case 'custom': addPercussion(support, { ...marker, kind: marker.kind }, opts); break;
    }
  }
  const cueCounts = new Map<string, number>();
  for (const cue of foleyCues) {
    if (!inFilm(cue.frame)) continue;
    const count = cueCounts.get(cue.cueRef) ?? 0;
    addFoley(support, cue, opts, count);
    cueCounts.set(cue.cueRef, count + 1);
  }
  mixSupport(hero, support, [...drops, ...duckHitPoints.filter(inFilm)], opts.score);
  silenceVacuums(hero.l, hero.r, vacuums, true);

  const master = masterChainV2(hero, { targetLufs: -14, ceilingDbtp: MASTER_CEILING });
  let left: Float32Array = Float32Array.from(master.l);
  let right: Float32Array = Float32Array.from(master.r);
  // The master's DC and side filters have memory. Gate their residual during the authored gap.
  silenceVacuums(left, right, vacuums, false);
  let peakDbtp = measureTruePeakDbtpV2(left, right);
  if (peakDbtp > MASTER_CEILING) {
    ({ left, right } = truePeakLimitV2(left, right, MASTER_CEILING));
    peakDbtp = measureTruePeakDbtpV2(left, right);
  }
  const { lufsI, lraLu } = measureLoudnessV2(left, right);
  return {
    left, right, wav24: encodeWav24Stereo(left, right),
    ...framesFromAudio(left, right, duration),
    metrics: { peakDbtp, approxLufs: lufsI, lraLu, sampleSha256: hashCanonicalPcm24(left, right), ai_generated_samples: 0 },
  };
}
