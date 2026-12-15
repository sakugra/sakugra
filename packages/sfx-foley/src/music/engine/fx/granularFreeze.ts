/**
 * Deterministic Hann-Windowed Granular Freeze & Rhythmic Stutter (`granularFreeze.ts`).
 *
 * Freezes a captured source window starting at `freezeAtSample` (or normalized
 * `freezePosition`) and tiles overlapping Hann-windowed crystal grains with
 * configurable `grainMs`, `pitchRatio` (e.g. `1.0` unison or `2.0` octave shimmer),
 * rhythmic `stutterSteps`, and deterministic `Xoshiro128` stereo pan jitter.
 *
 * Pure Float64 `detMath` + `Xoshiro128` only.
 */
import {
  PI,
  SAMPLE_RATE,
  SQRT2,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
  cos,
  mod,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';

export const GRANULAR_FREEZE_KIND = 'granular_freeze' as const;

export interface GranularFreezeOptions {
  /** Sample index where the freeze window starts (overrides `freezePosition` when set). */
  readonly freezeAtSample?: number;
  /** Normalized `[0, 1]` buffer position where the freeze window starts (default `0`). */
  readonly freezePosition?: number;
  /** Optional freeze output duration in samples (defaults to remainder of buffer). */
  readonly freezeDurationSamples?: number;
  /** Optional freeze output duration in ms (used when `freezeDurationSamples` is omitted). */
  readonly freezeDurationMs?: number;
  /** Source capture pool duration in ms starting at `freezeAtSample` (default `120` ms). */
  readonly windowMs?: number;
  /** Hann grain length in ms (default `45` ms). */
  readonly grainMs?: number;
  /** Grain overlap factor in `[1, 8]` (default `4`; `2` and `4` are exact Hann COLA). */
  readonly overlap?: number;
  /** Grain pitch/playback ratio in `[0.25, 4.0]` (e.g. `1.0` or `2.0`; default `1.0`). */
  readonly pitchRatio?: number;
  /** Number of rhythmic stutter slices across the freeze span (`0`/`1` = steady; default `0`). */
  readonly stutterSteps?: number;
  /** Active duty cycle `[0.15, 1.0]` per stutter step (default `0.65`). */
  readonly stutterDuty?: number;
  /** Deterministic stereo pan jitter in `[0, 1]` via `Xoshiro128` (default `0.45`). */
  readonly panJitter?: number;
  /** Deterministic grain source offset jitter in `[0, 1]` (default `0.35`). */
  readonly offsetJitter?: number;
  /** Dry/wet mix in `[0, 1]` over the frozen span (default `1.0`). */
  readonly mix?: number;
  /** Deterministic PRNG seed for `Xoshiro128` (default `0x4752414e`). */
  readonly seed?: number;
  /** Sample rate in Hz (default `48000`). */
  readonly sampleRate?: number;
}

/** Triangle-reflected linear interpolation inside `[0, len - 1]` so grains never click at seams. */
function readReflectedLinear(buf: Float64Array, pos: number): number {
  const len = buf.length;
  if (len <= 0) return 0;
  if (len === 1) return buf[0];
  const last = len - 1;
  const period = 2 * last;
  const wrapped = mod(pos, period);
  const rpos = wrapped <= last ? wrapped : period - wrapped;
  const i0 = Math.floor(rpos);
  const i1 = i0 < last ? i0 + 1 : last;
  const frac = rpos - i0;
  return buf[i0] + (buf[i1] - buf[i0]) * frac;
}

/** Compute smooth raised-cosine stutter gate envelope `[0, 1]` at `localIdx`. */
function evalStutterGate(
  localIdx: number,
  stepLen: number,
  duty: number,
  fadeSamples: number,
): number {
  const stepPos = localIdx / stepLen;
  const inStepSamples = (stepPos - Math.floor(stepPos)) * stepLen;
  const activeSamples = stepLen * duty;
  if (inStepSamples >= activeSamples) return 0;

  const edge = Math.min(fadeSamples, activeSamples * 0.25);
  if (edge <= 1) return 1;
  if (inStepSamples < edge) {
    return 0.5 * (1 - cos((PI * inStepSamples) / edge));
  }
  const rem = activeSamples - inStepSamples;
  if (rem < edge) {
    return 0.5 * (1 - cos((PI * rem) / edge));
  }
  return 1;
}

/**
 * Apply deterministic Hann-windowed granular freeze & rhythmic stutter in-place on `(l, r)`.
 */
export function applyGranularFreeze(
  l: Float64Array,
  r: Float64Array,
  opts: GranularFreezeOptions = {},
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  const sr = opts.sampleRate ?? SAMPLE_RATE;
  const mix = clamp01(opts.mix ?? 1.0);
  if (mix <= 0) return;

  const freezeStart =
    opts.freezeAtSample !== undefined
      ? clamp(Math.round(opts.freezeAtSample), 0, n - 1)
      : clamp(Math.round(clamp01(opts.freezePosition ?? 0) * n), 0, n - 1);

  const requestedDur =
    opts.freezeDurationSamples !== undefined
      ? Math.max(0, Math.round(opts.freezeDurationSamples))
      : opts.freezeDurationMs !== undefined
        ? Math.max(0, Math.round((opts.freezeDurationMs * sr) / 1000))
        : n - freezeStart;

  const freezeEnd = Math.min(n, freezeStart + requestedDur);
  const activeLen = freezeEnd - freezeStart;
  if (activeLen <= 0) return;

  const grainMs = clamp(opts.grainMs ?? 45, 8, 250);
  const windowMs = clamp(opts.windowMs ?? 120, 10, 1000);
  const overlap = Math.round(clamp(opts.overlap ?? 4, 1, 8));
  const pitchRatio = clamp(opts.pitchRatio ?? 1.0, 0.25, 4.0);
  const stutterSteps = Math.round(clamp(opts.stutterSteps ?? 0, 0, 64));
  const stutterDuty = clamp(opts.stutterDuty ?? 0.65, 0.15, 1.0);
  const panJitter = clamp01(opts.panJitter ?? 0.45);
  const offsetJitter = clamp01(opts.offsetJitter ?? 0.35);
  const seed = (opts.seed ?? 0x4752414e) >>> 0;

  const grainSamples = Math.max(16, Math.round((grainMs * sr) / 1000));
  const hopSamples = Math.max(1, Math.round(grainSamples / overlap));
  const normScale = overlap <= 1 ? 1.0 : 1.0 / (overlap * 0.5);

  const captureSamples = clamp(Math.round((windowMs * sr) / 1000), 1, n - freezeStart);
  const capL = new Float64Array(captureSamples);
  const capR = new Float64Array(captureSamples);
  for (let i = 0; i < captureSamples; i++) {
    capL[i] = l[freezeStart + i];
    capR[i] = r[freezeStart + i];
  }

  // Precompute Hann window table of length `grainSamples`
  const hann = new Float64Array(grainSamples);
  const denom = Math.max(1, grainSamples - 1);
  for (let k = 0; k < grainSamples; k++) {
    hann[k] = 0.5 * (1 - cos((TAU * k) / denom));
  }

  const wetL = new Float64Array(activeLen);
  const wetR = new Float64Array(activeLen);
  const rng = new Xoshiro128((seed ^ 0x9e3779b9) >>> 0);

  const maxOffset = Math.max(0, captureSamples - 1) * offsetJitter;
  for (let gStart = 0; gStart < activeLen; gStart += hopSamples) {
    const pan = (rng.nextFloat() * 2 - 1) * panJitter;
    const angle = (pan + 1) * 0.25 * PI;
    const gainL = cos(angle) * SQRT2 * normScale;
    const gainR = sin(angle) * SQRT2 * normScale;
    const srcOffset = rng.nextFloat() * maxOffset;

    const kEnd = Math.min(grainSamples, activeLen - gStart);
    for (let k = 0; k < kEnd; k++) {
      const w = hann[k];
      const srcPos = srcOffset + k * pitchRatio;
      const sL = readReflectedLinear(capL, srcPos);
      const sR = readReflectedLinear(capR, srcPos);
      const dst = gStart + k;
      wetL[dst] += sL * w * gainL;
      wetR[dst] += sR * w * gainR;
    }
  }

  const hasStutter = stutterSteps >= 2;
  const stepLen = hasStutter ? activeLen / stutterSteps : activeLen;
  const fadeSamples = Math.max(2, Math.round(0.002 * sr));

  for (let i = 0; i < activeLen; i++) {
    const gate = hasStutter
      ? evalStutterGate(i, stepLen, stutterDuty, fadeSamples)
      : 1.0;
    const idx = freezeStart + i;
    const dryL = l[idx];
    const dryR = r[idx];
    l[idx] = dryL + (wetL[i] * gate - dryL) * mix;
    r[idx] = dryR + (wetR[i] * gate - dryR) * mix;
  }
}

export const granularFreezeEffect: Effect & { readonly kind: typeof GRANULAR_FREEZE_KIND } = {
  kind: GRANULAR_FREEZE_KIND,
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const p = spec.params;
    applyGranularFreeze(l, r, {
      freezeAtSample: p.freezeAtSample,
      freezePosition: p.freezePosition,
      freezeDurationSamples: p.freezeDurationSamples,
      freezeDurationMs: p.freezeDurationMs,
      windowMs: p.windowMs,
      grainMs: p.grainMs,
      overlap: p.overlap,
      pitchRatio: p.pitchRatio,
      stutterSteps: p.stutterSteps,
      stutterDuty: p.stutterDuty,
      panJitter: p.panJitter,
      offsetJitter: p.offsetJitter,
      mix: p.mix,
      seed: p.seed,
    });
  },
};
