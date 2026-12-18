/**
 * Node-only CC0 stem loader (`foleyBank.ts`): reads vendored `CC0-1.0` `48 kHz` impulse/grain WAV stems from
 * `packages/sfx-foley/vendor/cc0/` (plus optional user `.tools/foley-local/<kind>.wav` overrides) and feeds
 * them to the pure synthesis in `foleySynth.ts` / mastering in `cinemaMixer.ts`. Browsers use `./browser`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PI, TAU, clamp, cos, exp, pow, sin, type CinemaSceneDoc, type FoleyCueKind, type FoleyCueSpec, type TimeWarpPoint } from '@sakugra/contracts';
import { masterCueList, type MasteredCinemaAudio } from './cinemaMixer.ts';
import { FOLEY_SAMPLE_RATE, decodeMonoOrStereoWavToFloat32, resampleSinc, synthesizeFoleyFromStem, type FoleyStemBank } from './foleySynth.ts';
import { CytomicSvf } from './musicality.ts';

const HERE_DIR = dirname(fileURLToPath(import.meta.url));
const VENDOR_CC0_DIR = [
  resolve(HERE_DIR, '..', 'vendor', 'cc0'),
  resolve(HERE_DIR, '..', 'packages', 'sfx-foley', 'vendor', 'cc0'),
  ...(process.env.SAKUGRA_REPO_ROOT ? [resolve(process.env.SAKUGRA_REPO_ROOT, 'packages', 'sfx-foley', 'vendor', 'cc0')] : []),
].find((d) => existsSync(d)) ?? resolve(HERE_DIR, '..', 'vendor', 'cc0');

const STEM_MAP: Record<FoleyCueKind, string> = {
  watch_escapement_tick: 'watch_tick_impulse.wav',
  glass_shatter_heavy: 'glass_modal_grain.wav',
  crystal_shards_settle: 'glass_modal_grain.wav',
  rock_dynamite_blast: 'rock_blast_transient.wav',
  granite_tunnel_crumble: 'rock_blast_transient.wav',
  high_voltage_arc: 'arc_discharge_burst.wav',
  microwave_dish_servo: 'arc_discharge_burst.wav',
  mountain_altitude_wind: 'cloth_whip_transient.wav',
  cloth_whip_fast: 'cloth_whip_transient.wav',
  sub_braam_drop: 'rock_blast_transient.wav',
};

const stemCache = new Map<string, Float32Array>();

/** Decode any supported WAV to mono at `FOLEY_SAMPLE_RATE` (44.1 kHz studio stems are sinc-resampled, not pitched). */
function decodeStemFile(file: string): Float32Array {
  const { samples, sampleRate } = decodeMonoOrStereoWavToFloat32(new Uint8Array(readFileSync(file)));
  return sampleRate === FOLEY_SAMPLE_RATE ? samples : resampleSinc(samples, sampleRate / FOLEY_SAMPLE_RATE);
}

function loadStemSamples(kind: FoleyCueKind, repoRoot?: string): Float32Array {
  if (repoRoot) {
    const localOverride = join(resolve(repoRoot), '.tools', 'foley-local', `${kind}.wav`);
    if (existsSync(localOverride)) {
      const hit = stemCache.get(localOverride);
      if (hit) return hit;
      const decoded = decodeStemFile(localOverride);
      stemCache.set(localOverride, decoded);
      return decoded;
    }
  }
  const stemFile = join(VENDOR_CC0_DIR, STEM_MAP[kind]);
  let cached = stemCache.get(stemFile);
  if (!cached) {
    cached = decodeStemFile(stemFile);
    stemCache.set(stemFile, cached);
  }
  return cached;
}

/** Every cue kind's stem from disk, ready for `masterCueList({ stemBank })` / `synthesizeFoleyCueWithBank`. */
export function loadFoleyStemBank(repoRoot?: string): FoleyStemBank {
  const bank: FoleyStemBank = {};
  for (const kind of Object.keys(STEM_MAP) as FoleyCueKind[]) bank[kind] = loadStemSamples(kind, repoRoot);
  return bank;
}

/** Node convenience: `synthesizeFoleyFromStem` with the stem read from disk. */
export function synthesizeFoleyCueMono(
  cue: FoleyCueSpec,
  roundRobinIndex = 0,
  opts: { repoRoot?: string; timeWarp?: readonly TimeWarpPoint[]; unsafeAllowWidePitchShift?: boolean } = {},
): { samples: Float32Array; reversed: boolean; pitchCentsApplied: number } {
  return synthesizeFoleyFromStem(cue, loadStemSamples(cue.kind, opts.repoRoot), roundRobinIndex, opts);
}

export function renderSingleFoleyCuePreview(cue: FoleyCueSpec, roundRobinIndex = 0) {
  return synthesizeFoleyCueMono(cue, roundRobinIndex);
}

/**
 * Render and master all `FoleyCueSpec` stems + acoustic-space convolution reverb + music/voiceover
 * sidechain ducking for a `CinemaSceneDoc` at `48 kHz`, normalized to `-14.0 LUFS` (`-1.0 dBTP` ceiling).
 * A missing `musicBed` is silence: no drone is substituted (Law S3 bans the static default bed).
 */
export function renderAndMasterCinemaAudio(
  doc: CinemaSceneDoc,
  opts: {
    repoRoot?: string;
    musicBed?: { left: Float32Array; right: Float32Array } | null;
    voiceoverMono?: Float32Array | null;
    targetLufs?: number;
  } = {},
): MasteredCinemaAudio {
  return masterCueList({
    cues: doc.foleyCues,
    durationSec: doc.duration,
    timeWarp: doc.timeWarp,
    acousticSpace: doc.acousticSpace,
    musicBed: opts.musicBed,
    voiceoverMono: opts.voiceoverMono,
    targetLufs: opts.targetLufs,
    stemBank: loadFoleyStemBank(opts.repoRoot),
  });
}

// ------------------------------------------------------------------ rhythmic clockwork foley (0 AI samples)
// Deterministic phase-accumulator synthesis promoted from the Video 3 watchmaker reel: mix-in-place helpers.

export type ClockworkTickKind = 'tick' | 'tock' | 'pinion' | 'latch';

/** Groove grid locked so beat `hitBeat` lands exactly on `hitSec` (`beat = hitSec / hitBeat`). */
export function lockedBeatGrid(hitSec: number, hitBeat: number): { beat: number; eighth: number; sixteenth: number; bpm: number; at: (beats: number) => number } {
  if (!(hitSec > 0) || !(hitBeat > 0)) throw new Error('lockedBeatGrid: hitSec and hitBeat must be > 0');
  const beat = hitSec / hitBeat;
  return { beat, eighth: beat / 2, sixteenth: beat / 4, bpm: 60 / beat, at: (beats) => beats * beat };
}

const detHash01 = (i: number, s: number): number => {
  let h = Math.imul(i ^ Math.imul(s, 0x9e3779b1), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const panGains = (pan: number): [number, number] => {
  const a = (clamp(pan, -1, 1) * 0.5 + 0.5) * (PI * 0.5);
  return [cos(a), sin(a)];
};

/**
 * Warm Swiss walnut-and-brass watchmaker escapement tick / tock / brushed pinion / caliper latch.
 * Clean harmonic woody-brass resonators + crisp, short, non-fatiguing rhythmic transient.
 */
export function addWatchTick(
  L: Float32Array,
  R: Float32Array,
  sr: number,
  tSec: number,
  amp: number,
  pan: number,
  kind: ClockworkTickKind,
  brightness: number,
  seed: number,
): void {
  const i0 = Math.round(tSec * sr);
  const durSec = kind === 'pinion' ? 0.036 : kind === 'latch' ? 0.092 : 0.062;
  const dur = Math.round(durSec * sr);
  const [gL, gR] = panGains(pan);

  // Harmonic walnut + brass bridge modes (TICK is a clean 4th above TOCK for instant groove!)
  const cfg =
    kind === 'tick'
      ? { f: [540, 1440, 2880, 4320], a: [0.34, 0.30, 0.28, 0.16], d: [62, 105, 165, 240], clickHz: 4200, clickDec: 220, clickAmt: 1.45, airAmt: 0.42 }
      : kind === 'tock'
        ? { f: [405, 1080, 2160, 3240], a: [0.38, 0.28, 0.22, 0.12], d: [58, 98, 155, 225], clickHz: 3500, clickDec: 240, clickAmt: 1.15, airAmt: 0.30 }
        : kind === 'latch'
          ? { f: [480, 1280, 2560, 3840], a: [0.34, 0.34, 0.34, 0.22], d: [48, 82, 125, 185], clickHz: 4600, clickDec: 185, clickAmt: 1.85, airAmt: 0.62 }
          : { f: [1850, 3700, 5550, 7400], a: [0.18, 0.24, 0.18, 0.10], d: [145, 200, 260, 340], clickHz: 5400, clickDec: 155, clickAmt: 1.35, airAmt: 0.58 };

  const ph = cfg.f.map((_, m) => detHash01(m + 3, seed) * TAU);
  const bpClick = new CytomicSvf({ mode: 'bp', sampleRate: sr, smoothMs: 0, q: 1.15 });
  const hpAirL = new CytomicSvf({ mode: 'hp', sampleRate: sr, smoothMs: 0, q: 0.7 });
  const hpAirR = new CytomicSvf({ mode: 'hp', sampleRate: sr, smoothMs: 0, q: 0.7 });
  const lpAirL = new CytomicSvf({ mode: 'lp', sampleRate: sr, smoothMs: 0, q: 0.7 });
  const lpAirR = new CytomicSvf({ mode: 'lp', sampleRate: sr, smoothMs: 0, q: 0.7 });
  const clickFreq = cfg.clickHz * (0.92 + 0.20 * brightness);
  const airScale = cfg.airAmt * (0.72 + 0.56 * brightness);

  for (let k = 0; k < dur; k++) {
    const idx = i0 + k;
    if (idx < 0 || idx >= L.length) continue;
    const t = k / sr;
    const atk = Math.min(1, t / 0.0007);

    let body = 0;
    for (let m = 0; m < cfg.f.length; m++) {
      ph[m] += (TAU * cfg.f[m]) / sr;
      body += sin(ph[m]) * cfg.a[m] * exp(-t * cfg.d[m]);
    }

    // Smoothly band-limited rhythmic transient (crisp wood-brush / pallet click, never scratchy)
    const impEnv = exp(-t * cfg.clickDec) + (t >= 0.0032 ? exp(-(t - 0.0032) * (cfg.clickDec * 1.25)) * 0.44 : 0);
    const nC = (detHash01(k, seed + 17) * 2 - 1) * impEnv;
    const click = bpClick.process(nC, clickFreq) * cfg.clickAmt * (0.72 + 0.48 * brightness);

    // Silky band-limited stereo air shimmer (9.2-15.5 kHz, wide decorrelated, short percussive breath)
    const airEnv = exp(-t * 175);
    const aL = lpAirL.process(hpAirL.process((detHash01(k, seed + 59) * 2 - 1) * airEnv, 9200), 15500) * airScale;
    const aR = lpAirR.process(hpAirR.process((detHash01(k, seed + 97) * 2 - 1) * airEnv, 9600), 15800) * airScale;

    const core = (body + click) * atk * amp;
    const sideAir = (aL - aR) * 0.62 * atk * amp;
    const midAir = (aL + aR) * 0.14 * atk * amp;
    L[idx] += core * gL + midAir + sideAir;
    R[idx] += core * gR + midAir - sideAir;
  }
}

/**
 * Deep, round mechanical pendulum / oak-and-iron downbeat thump (strictly mono low-end).
 */
export function addPendulumThump(
  mono: Float32Array,
  sr: number,
  tSec: number,
  amp: number,
  fStart = 108,
  fEnd = 52,
  decay = 14.0,
): void {
  const i0 = Math.round(tSec * sr);
  const dur = Math.round(0.24 * sr);
  let phLo = 0;
  let phWood = 0;
  for (let k = 0; k < dur; k++) {
    const idx = i0 + k;
    if (idx < 0 || idx >= mono.length) continue;
    const t = k / sr;
    const atk = Math.min(1, t / 0.003);
    const f = fEnd + (fStart - fEnd) * exp(-t / 0.026);
    phLo += (TAU * f) / sr;
    phWood += (TAU * 190) / sr;
    const sub = sin(phLo) * exp(-t * decay);
    const oak = sin(phWood) * exp(-t * 50) * 0.18;
    mono[idx] += (sub + oak) * atk * amp;
  }
}

/**
 * Warm, majestic cast-bronze sanctuary bell/housing resonance.
 * Clean harmonic-architectural overtones — warm and resonant, never clangy!
 */
export function addWarmBronzeBell(
  L: Float32Array,
  R: Float32Array,
  sr: number,
  tSec: number,
  amp: number,
  fundamentalHz: number,
  durSec: number,
  seed: number,
): void {
  const i0 = Math.round(tSec * sr);
  const len = Math.min(L.length - i0, Math.round(durSec * sr));
  if (len <= 0) return;
  const partials: readonly [number, number, number, number][] = [
    [0.5, 0.34, 1.25, 0.0],
    [1.0, 0.36, 1.85, -0.06],
    [1.498, 0.22, 2.6, 0.14],
    [2.002, 0.24, 3.2, -0.22],
    [3.005, 0.18, 4.6, 0.30],
    [4.01, 0.15, 6.2, -0.36],
    [6.02, 0.11, 8.8, 0.44],
    [8.03, 0.07, 12.5, -0.52],
  ];
  const ph = partials.map((_, k) => detHash01(k + 13, seed) * TAU);
  for (let k = 0; k < len; k++) {
    const idx = i0 + k;
    if (idx < 0) continue;
    const t = k / sr;
    const atk = Math.min(1, t / 0.004);
    let sL = 0;
    let sR = 0;
    for (let m = 0; m < partials.length; m++) {
      const [ratio, a, dec, pan] = partials[m];
      const settle = 1 + 0.003 * exp(-t * 22);
      ph[m] += (TAU * fundamentalHz * ratio * settle) / sr;
      const v = sin(ph[m]) * a * exp(-t * dec) * atk;
      const [gL, gR] = panGains(pan);
      sL += v * gL;
      sR += v * gR;
    }
    L[idx] += sL * amp;
    R[idx] += sR * amp;
  }
}

/**
 * Silky pink-shaped air brush / spring tension breath (zero AM buzz, zero harsh static).
 */
export function addVelvetBreath(
  L: Float32Array,
  R: Float32Array,
  sr: number,
  tStart: number,
  tEnd: number,
  amp: number,
  f0: number,
  f1: number,
  seed: number,
): void {
  const i0 = Math.max(0, Math.round(tStart * sr));
  const i1 = Math.min(L.length, Math.round(tEnd * sr));
  const len = Math.max(1, i1 - i0);
  const lpL = new CytomicSvf({ mode: 'lp', sampleRate: sr, smoothMs: 0, q: 0.85 });
  const lpR = new CytomicSvf({ mode: 'lp', sampleRate: sr, smoothMs: 0, q: 0.85 });
  const hpL = new CytomicSvf({ mode: 'hp', sampleRate: sr, smoothMs: 0, q: 0.7 });
  const hpR = new CytomicSvf({ mode: 'hp', sampleRate: sr, smoothMs: 0, q: 0.7 });
  let pkL = 0;
  let pkR = 0;
  for (let k = 0; k < len; k++) {
    const idx = i0 + k;
    const u = k / len;
    const env = Math.min(1, u / 0.14) * Math.min(1, (1 - u) / 0.04) * (0.16 + 0.84 * u * u);
    const wL = detHash01(k, seed + 31) * 2 - 1;
    const wR = detHash01(k, seed + 71) * 2 - 1;
    pkL = pkL * 0.88 + wL * 0.12;
    pkR = pkR * 0.88 + wR * 0.12;
    const fc = f0 * pow(f1 / f0, u);
    const xL = hpL.process(lpL.process(pkL * 3.2, fc), 260);
    const xR = hpR.process(lpR.process(pkR * 3.2, fc * 1.06), 260);
    L[idx] += xL * env * amp;
    R[idx] += xR * env * amp;
  }
}
