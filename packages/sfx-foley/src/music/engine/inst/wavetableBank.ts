/**
 * Deterministic 11-Octave Band-Limited Mipmapped Wavetable Banks (`wavetableBank.ts`).
 *
 * Every bank is a set of morph frames, each resynthesized into 11 octave mip levels
 * (`WAVETABLE_SIZE = 2048` Float64 samples/frame) by a `detMath`-twiddled radix-2 IFFT that keeps
 * only harmonics `h` with `h * mipMaxFreqHz[mip] <= 24 kHz` (zero foldback at any pitch). Frames
 * come from (a) closed-form legacy spectra, (b) compact vaulted harmonic JSON recipes
 * (`WavetableRecipe`, `<= 16 KB`), or (c) bespoke external single-cycle `.wt` (`vawt`) / `.wav`
 * bytes, analysed by the forward FFT and SHA-256 pinned in the bank receipt.
 *
 * Browser-safe: zero `node:*` imports (hosts read files and pass bytes).
 */
import { PI, SAMPLE_RATE, TAU, clamp, clamp01, cos, exp, pow, sha256Hex, sin } from '@sakugra/contracts';
import { AGGRESSIVE_WAVETABLE_RECIPES } from './aggressiveWavetableRecipes.ts';
import { WAVETABLE_RECIPES } from './wavetableRecipes.ts';

export const WAVETABLE_SIZE = 2048;
export const WAVETABLE_FRAMES = 16;
export const WAVETABLE_MIPS = 11;
export const WAVETABLE_MAX_FRAMES = 64;
/** Highest harmonic representable in a `WAVETABLE_SIZE` table. */
export const WAVETABLE_MAX_HARMONIC = WAVETABLE_SIZE / 2 - 1;
/** Hard size cap for vaulted harmonic recipes (UTF-8 JSON bytes). */
export const WAVETABLE_RECIPE_MAX_BYTES = 16 * 1024;
export const WAVETABLE_BANK_VERSION = 2;

/** Mip `k` serves fundamentals up to `27.5 * 2^k` Hz (A0 .. A10), 11 octaves. */
export const WAVETABLE_MIP_MAX_FREQ_HZ: readonly number[] = [27.5, 55, 110, 220, 440, 880, 1760, 3520, 7040, 14080, 28160];

export const WAVETABLE_PRESETS = ['chrome_glass', 'acid_morph', 'vocal_formant', 'hyper_prism', 'sub_organ'] as const;
export type WavetablePresetId = (typeof WAVETABLE_PRESETS)[number];

/** One recipe keyframe: a harmonic series plus Gaussian formants and explicit partials. */
export interface WavetableRecipeKeyframe {
  /** Series gain (`0` leaves only formants/partials, default `1`). */
  readonly base?: number;
  /** Series amplitude `h^-tilt` (`1` = saw, `2` = triangle-like; default `1`). */
  readonly tilt?: number;
  /** Even-harmonic gain (`0` = square/odd-only, `1` = saw; default `1`). */
  readonly even?: number;
  /** Highest harmonic kept (default all; the mip band-limit always applies). */
  readonly maxHarmonic?: number;
  /** Per-harmonic phase step in radians (`phase_h = h * phaseStep`). */
  readonly phaseStep?: number;
  /** Gaussian spectral bumps `[centerHarmonic, widthHarmonics, gain]`. */
  readonly formants?: readonly (readonly [number, number, number])[];
  /** Explicit additive partials `[harmonic, amp, phaseRad]`. */
  readonly partials?: readonly (readonly [number, number, number])[];
}

/** Compact vaulted harmonic wavetable recipe (`vault/music/wavetables/*.json` `recipe` field). */
export interface WavetableRecipe {
  readonly schema: 'sakugra.wavetable_recipe/1';
  readonly id: string;
  /** Output morph frames `2..64`; keyframes are spread evenly and complex-lerped between. */
  readonly frames: number;
  readonly keyframes: readonly WavetableRecipeKeyframe[];
}

export interface WavetableBank {
  readonly id: string;
  readonly tableSize: number;
  readonly numFrames: number;
  readonly numMips: number;
  readonly mipMaxFreqHz: readonly number[];
  /** `mips[mip][frame]`: `Float64Array(tableSize + 3)`, sample `n` at index `n + 1` (wrap guards at both ends). */
  readonly mips: readonly (readonly Float64Array[])[];
  /** `true` for external `.wt`/`.wav` banks (SHA-256 pinned). */
  readonly bespoke: boolean;
  readonly sha256: string | null;
  readonly source: string | null;
}

export interface WavetableBankReceipt {
  readonly id: string;
  readonly bespoke: boolean;
  readonly sha256: string | null;
  readonly source: string | null;
  readonly tableSize: number;
  readonly numFrames: number;
  readonly numMips: number;
  readonly bankVersion: number;
}

export function wavetableBankReceipt(bank: WavetableBank): WavetableBankReceipt {
  return {
    id: bank.id, bespoke: bank.bespoke, sha256: bank.sha256, source: bank.source,
    tableSize: bank.tableSize, numFrames: bank.numFrames, numMips: bank.numMips, bankVersion: WAVETABLE_BANK_VERSION,
  };
}

// ---------------------------------------------------------------- radix-2 FFT (detMath twiddles)

const TWIDDLES = new Map<number, { readonly c: Float64Array; readonly s: Float64Array }>();

function twiddles(n: number): { readonly c: Float64Array; readonly s: Float64Array } {
  let t = TWIDDLES.get(n);
  if (!t) {
    const c = new Float64Array(n / 2);
    const s = new Float64Array(n / 2);
    for (let k = 0; k < n / 2; k++) {
      c[k] = cos((TAU * k) / n);
      s[k] = sin((TAU * k) / n);
    }
    t = { c, s };
    TWIDDLES.set(n, t);
  }
  return t;
}

/**
 * In-place iterative radix-2 complex FFT (unnormalized). `inverse = false` uses `e^{-i...}`,
 * `inverse = true` uses `e^{+i...}` (no `1/N`). `re.length` must be a power of two.
 */
export function fftRadix2InPlace(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  if (n < 2 || (n & (n - 1)) !== 0 || im.length !== n) throw new Error(`fftRadix2InPlace: length ${n} is not a power of two`);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  const { c, s } = twiddles(n);
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = c[k * step];
        const wi = sign * s[k * step];
        const a = i + k;
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

// ---------------------------------------------------------------- spectra -> mipmapped bank

/** Complex harmonic spectrum `c_h = amp_h * e^{i phase_h}` for `h = 0..WAVETABLE_MAX_HARMONIC` (DC ignored). */
interface FrameSpectrum {
  readonly re: Float64Array;
  readonly im: Float64Array;
}

function emptySpectrum(): FrameSpectrum {
  return { re: new Float64Array(WAVETABLE_MAX_HARMONIC + 1), im: new Float64Array(WAVETABLE_MAX_HARMONIC + 1) };
}

/** Max harmonic for mip `k` so that `h * mipMaxFreqHz[k] <= sr / 2`. */
export function wavetableMipMaxHarmonic(mip: number, sr = SAMPLE_RATE): number {
  return clamp(Math.floor((sr * 0.5) / WAVETABLE_MIP_MAX_FREQ_HZ[mip]), 1, WAVETABLE_MAX_HARMONIC);
}

function buildBankFromSpectra(
  id: string,
  spectra: readonly FrameSpectrum[],
  bespoke: boolean,
  sha: string | null,
  source: string | null,
): WavetableBank {
  const n = WAVETABLE_SIZE;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const mips: Float64Array[][] = [];
  const frameScale = new Float64Array(spectra.length);
  for (let mip = 0; mip < WAVETABLE_MIPS; mip++) {
    const maxH = wavetableMipMaxHarmonic(mip);
    const taperFrom = Math.floor(maxH * 0.75);
    const frames: Float64Array[] = [];
    for (let f = 0; f < spectra.length; f++) {
      re.fill(0);
      im.fill(0);
      const sp = spectra[f];
      for (let h = 1; h <= maxH; h++) {
        // Raised-cosine taper over the top quarter of the band softens Gibbs ringing.
        const w = maxH > 8 && h > taperFrom ? 0.5 * (1 + cos((PI * (h - taperFrom)) / (maxH - taperFrom + 1))) : 1;
        re[h] = sp.re[h] * w;
        im[h] = sp.im[h] * w;
      }
      fftRadix2InPlace(re, im, true);
      // Im(sum_h c_h e^{i 2 pi h n / N}) = sum_h amp_h sin(2 pi h n / N + phase_h)
      if (mip === 0) {
        let peak = 0;
        for (let i = 0; i < n; i++) if (Math.abs(im[i]) > peak) peak = Math.abs(im[i]);
        frameScale[f] = peak > 1e-12 ? 1 / peak : 0;
      }
      const t = new Float64Array(n + 3);
      const g = frameScale[f];
      for (let i = 0; i < n; i++) t[i + 1] = im[i] * g;
      t[0] = t[n];
      t[n + 1] = t[1];
      t[n + 2] = t[2];
      frames.push(t);
    }
    mips.push(frames);
  }
  return {
    id, tableSize: n, numFrames: spectra.length, numMips: WAVETABLE_MIPS, mipMaxFreqHz: WAVETABLE_MIP_MAX_FREQ_HZ,
    mips, bespoke, sha256: sha, source,
  };
}

/** Legacy closed-form spectra (Wave M1 initial banks), amplitude + phase at morph `m`, harmonic `h`. */
function legacySpec(preset: WavetablePresetId, m: number, h: number): readonly [number, number] {
  if (preset === 'chrome_glass') {
    const c = 3 + 7 * m;
    const bell = exp(-((h - c) * (h - c)) / 6.0) * 0.55 * m;
    const evenBoost = h % 2 === 0 ? 0.35 + 0.65 * m : 1.0;
    return [(1 / pow(h, 1.8 - 0.9 * m)) * evenBoost + bell, (h * 0.41 * m) % TAU];
  }
  if (preset === 'acid_morph') {
    const c = 2.5 + 14.0 * m;
    return [((h % 2 === 1 ? 1.0 : m) / h) * (1 + 2.2 * exp(-((h - c) * (h - c)) / 5.0)), 0];
  }
  if (preset === 'vocal_formant') {
    const f1 = 2.5 + 2.5 * sin(m * PI);
    const f2 = 5.0 + 11.0 * m;
    const f3 = 14.0 + 8.0 * m;
    const g = exp(-((h - f1) * (h - f1)) / 3.5) + 0.75 * exp(-((h - f2) * (h - f2)) / 6.5) + 0.35 * exp(-((h - f3) * (h - f3)) / 10.0);
    return [(0.35 / h + g) / pow(h, 0.35), 0];
  }
  if (preset === 'hyper_prism') {
    const fifth = h % 3 === 0 ? 0.65 * m : 0;
    const octave = (h & (h - 1)) === 0 ? 0.5 * (1 - 0.4 * m) : 0;
    const c = 4 + 18 * m;
    const shimmer = exp(-((h - c) * (h - c)) / 12.0) * (0.4 + 0.8 * m);
    return [0.7 / pow(h, 1.15 - 0.35 * m) + fifth / pow(h, 0.6) + octave + shimmer, (h * 0.73) % TAU];
  }
  const bars = [1.0, 0.55 * m, 0.35 * m, 0.45 * m * m, 0.12 * m, 0.22 * m * m, 0.08 * m, 0.18 * m * m];
  return [h <= bars.length ? bars[h - 1] : (0.12 * m * m) / (h * 0.5), 0];
}

function legacySpectra(preset: WavetablePresetId): FrameSpectrum[] {
  const out: FrameSpectrum[] = [];
  const hMax = wavetableMipMaxHarmonic(0);
  for (let f = 0; f < WAVETABLE_FRAMES; f++) {
    const m = f / (WAVETABLE_FRAMES - 1);
    const sp = emptySpectrum();
    for (let h = 1; h <= hMax; h++) {
      const [a, ph] = legacySpec(preset, m, h);
      if (a <= 1e-7) continue;
      sp.re[h] = a * cos(ph);
      sp.im[h] = a * sin(ph);
    }
    out.push(sp);
  }
  return out;
}

// ---------------------------------------------------------------- recipes

/** Throw on a malformed recipe; returns it typed. */
export function validateWavetableRecipe(recipe: WavetableRecipe): WavetableRecipe {
  if (recipe.schema !== 'sakugra.wavetable_recipe/1') throw new Error(`wavetable recipe ${recipe.id}: bad schema`);
  if (!Number.isInteger(recipe.frames) || recipe.frames < 2 || recipe.frames > WAVETABLE_MAX_FRAMES) throw new Error(`wavetable recipe ${recipe.id}: frames must be 2..${WAVETABLE_MAX_FRAMES}`);
  if (recipe.keyframes.length < 1 || recipe.keyframes.length > recipe.frames) throw new Error(`wavetable recipe ${recipe.id}: need 1..frames keyframes`);
  const bytes = new TextEncoder().encode(JSON.stringify(recipe)).length;
  if (bytes > WAVETABLE_RECIPE_MAX_BYTES) throw new Error(`wavetable recipe ${recipe.id}: ${bytes} B exceeds 16 KB`);
  return recipe;
}

function keyframeSpectrum(kf: WavetableRecipeKeyframe): FrameSpectrum {
  const sp = emptySpectrum();
  const hMax = Math.min(wavetableMipMaxHarmonic(0), Math.max(1, Math.floor(kf.maxHarmonic ?? WAVETABLE_MAX_HARMONIC)));
  const base = kf.base ?? 1;
  const tilt = kf.tilt ?? 1;
  const even = kf.even ?? 1;
  const step = kf.phaseStep ?? 0;
  const formants = kf.formants ?? [];
  for (let h = 1; h <= hMax; h++) {
    let a = base !== 0 ? (base * (h % 2 === 0 ? even : 1)) / pow(h, tilt) : 0;
    for (const [c, w, g] of formants) {
      const d = (h - c) / Math.max(0.05, w);
      if (d * d < 60) a += g * exp(-0.5 * d * d);
    }
    if (a === 0) continue;
    const ph = step !== 0 ? (h * step) % TAU : 0;
    sp.re[h] = a * cos(ph);
    sp.im[h] = a * sin(ph);
  }
  for (const [h, a, ph] of kf.partials ?? []) {
    const hi = Math.round(h);
    if (hi < 1 || hi > hMax) continue;
    sp.re[hi] += a * cos(ph);
    sp.im[hi] += a * sin(ph);
  }
  return sp;
}

/** Build an 11-mip bank from a vaulted harmonic recipe (keyframes complex-lerped across frames). */
export function buildWavetableBankFromRecipe(recipe: WavetableRecipe): WavetableBank {
  validateWavetableRecipe(recipe);
  const keys = recipe.keyframes.map(keyframeSpectrum);
  const spectra: FrameSpectrum[] = [];
  for (let f = 0; f < recipe.frames; f++) {
    const pos = keys.length === 1 ? 0 : (f / (recipe.frames - 1)) * (keys.length - 1);
    const k0 = Math.min(keys.length - 1, Math.floor(pos));
    const k1 = Math.min(keys.length - 1, k0 + 1);
    const u = pos - k0;
    const sp = emptySpectrum();
    for (let h = 1; h <= WAVETABLE_MAX_HARMONIC; h++) {
      sp.re[h] = keys[k0].re[h] + (keys[k1].re[h] - keys[k0].re[h]) * u;
      sp.im[h] = keys[k0].im[h] + (keys[k1].im[h] - keys[k0].im[h]) * u;
    }
    spectra.push(sp);
  }
  return buildBankFromSpectra(recipe.id, spectra, false, null, null);
}

// ---------------------------------------------------------------- external .wt / .wav bytes

const ascii = (b: Uint8Array, o: number): string => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/**
 * Parse single-cycle frames from `.wt` (`vawt`: u32 waveSize, u16 waveCount, u16 flags; flag `4`
 * = int16 else float32) or RIFF `.wav` (PCM 8/16/24/32, float32; channel 0). For `.wav`,
 * `frameSize` defaults to the whole file when it is a power of two `<= 4096`, else `2048`.
 */
export function parseSingleCycleFrames(bytes: Uint8Array, frameSize?: number): { readonly frameSize: number; readonly frames: Float64Array[] } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let samples: Float64Array;
  let size: number;
  if (bytes.length >= 12 && ascii(bytes, 0) === 'vawt') {
    size = dv.getUint32(4, true);
    const count = dv.getUint16(8, true);
    const int16 = (dv.getUint16(10, true) & 4) !== 0;
    const total = size * count;
    if (12 + total * (int16 ? 2 : 4) > bytes.length) throw new Error('wavetable .wt: truncated data');
    samples = new Float64Array(total);
    for (let i = 0; i < total; i++) samples[i] = int16 ? dv.getInt16(12 + i * 2, true) / 32768 : dv.getFloat32(12 + i * 4, true);
  } else if (bytes.length >= 12 && ascii(bytes, 0) === 'RIFF' && ascii(bytes, 8) === 'WAVE') {
    let fmt = -1;
    let channels = 1;
    let bits = 16;
    let off = 12;
    samples = new Float64Array(0);
    while (off + 8 <= bytes.length) {
      const id = ascii(bytes, off);
      const len = dv.getUint32(off + 4, true);
      const body = off + 8;
      if (id === 'fmt ') {
        fmt = dv.getUint16(body, true);
        channels = Math.max(1, dv.getUint16(body + 2, true));
        bits = dv.getUint16(body + 14, true);
        if (fmt === 0xfffe && len >= 26) fmt = dv.getUint16(body + 24, true);
      } else if (id === 'data') {
        const bps = bits >> 3;
        const n = Math.floor(Math.min(len, bytes.length - body) / (bps * channels));
        samples = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          const p = body + i * bps * channels;
          samples[i] =
            fmt === 3 && bits === 32 ? dv.getFloat32(p, true)
            : bits === 8 ? (bytes[p] - 128) / 128
            : bits === 16 ? dv.getInt16(p, true) / 32768
            : bits === 24 ? ((bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16)) << 8 >> 8) / 8388608
            : dv.getInt32(p, true) / 2147483648;
        }
      }
      off = body + len + (len & 1);
    }
    if (fmt !== 1 && fmt !== 3) throw new Error(`wavetable .wav: unsupported format ${fmt}`);
    const n = samples.length;
    size = frameSize ?? (n > 0 && n <= 4096 && (n & (n - 1)) === 0 ? n : 2048);
  } else {
    throw new Error('wavetable bytes: expected a vawt .wt or RIFF/WAVE .wav single-cycle bank');
  }
  if (size < 32 || size > 4096 || (size & (size - 1)) !== 0) throw new Error(`wavetable: frame size ${size} must be a power of two in 32..4096`);
  const count = Math.floor(samples.length / size);
  if (count < 1) throw new Error('wavetable: no complete single-cycle frame');
  const frames: Float64Array[] = [];
  const take = Math.min(count, WAVETABLE_MAX_FRAMES);
  for (let f = 0; f < take; f++) {
    const src = take === count ? f : Math.round((f * (count - 1)) / (take - 1 || 1));
    frames.push(samples.slice(src * size, src * size + size));
  }
  return { frameSize: size, frames };
}

/** Forward-FFT analysis of time-domain single-cycle frames into harmonic spectra. */
function analyseFrames(frames: readonly Float64Array[]): FrameSpectrum[] {
  return frames.map((x) => {
    const m = x.length;
    const re = Float64Array.from(x);
    const im = new Float64Array(m);
    fftRadix2InPlace(re, im, false);
    const sp = emptySpectrum();
    const hMax = Math.min(m / 2 - 1, WAVETABLE_MAX_HARMONIC);
    // X[h] = (M a / 2) e^{i(phase - pi/2)}  =>  a e^{i phase} = (2 / M) i X[h]
    for (let h = 1; h <= hMax; h++) {
      sp.re[h] = (-2 / m) * im[h];
      sp.im[h] = (2 / m) * re[h];
    }
    return sp;
  });
}

const EXTERNAL_BYTES = new Map<string, Uint8Array>();
const BANK_CACHE = new Map<string, WavetableBank>();

/** Hosts (Node, Worker, browser upload) register external bank bytes under a path/key. */
export function registerWavetableBankBytes(path: string, bytes: Uint8Array): void {
  EXTERNAL_BYTES.set(path, bytes);
}

export interface ExternalWavetableRef {
  /** Required SHA-256 (hex) of the exact `.wt`/`.wav` bytes. */
  readonly sha256: string;
  readonly bytes?: Uint8Array;
  /** Key previously passed to `registerWavetableBankBytes`. */
  readonly path?: string;
  readonly frameSize?: number;
}

/** Build (or fetch cached) a bespoke bank from external bytes; throws on SHA-256 mismatch. */
export function buildWavetableBankFromBytes(ref: ExternalWavetableRef): WavetableBank {
  const want = ref.sha256.toLowerCase();
  const cached = BANK_CACHE.get(`sha256:${want}:${ref.frameSize ?? 0}`);
  if (cached) return cached;
  const bytes = ref.bytes ?? (ref.path !== undefined ? EXTERNAL_BYTES.get(ref.path) : undefined);
  if (!bytes) throw new Error(`wavetable: external bank ${ref.path ?? '(bytes)'} not provided/registered`);
  const got = sha256Hex(bytes);
  if (got !== want) throw new Error(`wavetable: external bank SHA-256 mismatch (${got} != ${want})`);
  const { frames } = parseSingleCycleFrames(bytes, ref.frameSize);
  const bank = buildBankFromSpectra(`external:${want.slice(0, 12)}`, analyseFrames(frames), true, want, ref.path ?? null);
  BANK_CACHE.set(`sha256:${want}:${ref.frameSize ?? 0}`, bank);
  return bank;
}

// ---------------------------------------------------------------- lookup + sampling

export function isWavetableBankId(id: string): boolean {
  return (
    (WAVETABLE_PRESETS as readonly string[]).includes(id) ||
    id in WAVETABLE_RECIPES ||
    id in AGGRESSIVE_WAVETABLE_RECIPES
  );
}

/** Cached deterministic bank for a legacy preset id or a vaulted recipe id. */
export function getWavetableBank(id: string = 'chrome_glass'): WavetableBank {
  let bank = BANK_CACHE.get(id);
  if (bank) return bank;
  if ((WAVETABLE_PRESETS as readonly string[]).includes(id)) {
    bank = buildBankFromSpectra(id, legacySpectra(id as WavetablePresetId), false, null, null);
  } else if (id in WAVETABLE_RECIPES) {
    bank = buildWavetableBankFromRecipe(WAVETABLE_RECIPES[id]);
  } else if (id in AGGRESSIVE_WAVETABLE_RECIPES) {
    bank = buildWavetableBankFromRecipe(
      AGGRESSIVE_WAVETABLE_RECIPES[id as keyof typeof AGGRESSIVE_WAVETABLE_RECIPES],
    );
  } else {
    throw new Error(`wavetable: unknown bank '${id}'`);
  }
  BANK_CACHE.set(id, bank);
  return bank;
}

/** Lowest alias-free mip for instantaneous frequency `freqHz` (`h * f <= sr / 2` for every stored `h`). */
export function selectWavetableMip(bank: WavetableBank, freqHz: number): number {
  const f = Math.abs(freqHz);
  for (let m = 0; m < bank.numMips - 1; m++) if (f <= bank.mipMaxFreqHz[m]) return m;
  return bank.numMips - 1;
}

function hermite(t: Float64Array, i: number, x: number): number {
  const xm1 = t[i];
  const x0 = t[i + 1];
  const x1 = t[i + 2];
  const x2 = t[i + 3];
  const c1 = 0.5 * (x1 - xm1);
  const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
  const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
  return ((c3 * x + c2) * x + c1) * x + x0;
}

/** Cubic Hermite phase interpolation within a frame, linear morph across frames (`morph01` in `[0..1]`). */
export function sampleWavetableMip(bank: WavetableBank, phase01: number, morph01: number, freqHz: number): number {
  const frames = bank.mips[selectWavetableMip(bank, freqHz)];
  const fPos = clamp01(morph01) * (bank.numFrames - 1);
  const f0 = Math.floor(fPos);
  const f1 = Math.min(bank.numFrames - 1, f0 + 1);
  const fFrac = fPos - f0;
  const p = phase01 - Math.floor(phase01);
  const idxF = p * bank.tableSize;
  const i0 = Math.min(bank.tableSize - 1, Math.floor(idxF));
  const x = idxF - i0;
  const s0 = hermite(frames[f0], i0, x);
  if (f1 === f0 || fFrac === 0) return s0;
  return s0 + (hermite(frames[f1], i0, x) - s0) * fFrac;
}

export const WAVETABLE_WARP_MODES = ['none', 'bend', 'sync', 'fm', 'fold'] as const;
export type WavetableWarpMode = (typeof WAVETABLE_WARP_MODES)[number];

/** Spectral bandwidth multiplier of a warp (used to pick a higher, still alias-free mip). */
export function phaseWarpBandwidth(mode: WavetableWarpMode, amount: number, fmRatio = 2): number {
  const a = clamp01(amount);
  if (mode === 'sync') return 1 + 7 * a;
  if (mode === 'fold') return 1 + 3 * a;
  if (mode === 'fm') return 1 + 2 * a * Math.max(1, fmRatio);
  if (mode === 'bend') return 1 + 1.5 * a;
  return 1;
}

/**
 * In-loop phase warp of `phase01` (`amount` in `[0..1]`):
 * `bend` power-curve, `sync` virtual hard-sync ratio `1..8`, `fm` self phase-modulation at
 * `fmRatio`, `fold` mirrored phase fold `1..4x`.
 */
export function applyPhaseWarp(phase01: number, mode: WavetableWarpMode, amount: number, fmRatio = 2): number {
  const a = clamp01(amount);
  if (mode === 'none' || a <= 1e-9) return phase01;
  const p = phase01 - Math.floor(phase01);
  if (mode === 'bend') return p < 0.5 ? 0.5 * pow(2 * p, 1 + 2.5 * a) : 1 - 0.5 * pow(2 - 2 * p, 1 / (1 + 2.5 * a));
  if (mode === 'sync') {
    const sp = p * (1 + 7 * a);
    return sp - Math.floor(sp);
  }
  if (mode === 'fm') {
    const q = p + 0.35 * a * sin(TAU * fmRatio * p);
    return q - Math.floor(q);
  }
  const q = p * (1 + 3 * a);
  const t = q - 2 * Math.floor(q * 0.5);
  return t > 1 ? 2 - t : t;
}
