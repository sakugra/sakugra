/**
 * Deterministic Float64 reverse-reverb suction riser (`reverseTail.ts`).
 *
 * Pre-filters the source at `preHpfHz` (>= 200 Hz per S2/S4), renders a deterministic stereo
 * diffuse reverb tail in Float64 via early taps and an 8-line Householder FDN, reverses the
 * tail in-place, shapes a smooth exponential swell, and aligns its peak at `targetEndSample`.
 */
import {
  PI,
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
  cos,
  exp,
  sin,
  type Effect,
  type EffectSpec,
  type Sample,
  type Voice,
} from '@sakugra/contracts';

export interface ReverseTailRiserOptions {
  /** Riser duration in samples (default `48000` = 1.0 s at 48 kHz). */
  readonly tailSamples?: number;
  /** Target sample index where the riser's peak arrives (vacuum start). */
  readonly targetEndSample: Sample;
  /** Exponential decay/swell rate in 1/s (default `4.2`). */
  readonly decayRate?: number;
  /** 2nd-order HPF cutoff on the input source in Hz (default `200`). */
  readonly preHpfHz?: number;
  /** Deterministic PRNG seed for early diffuse velvet taps (default `51423`). */
  readonly seed?: number;
  /** Target peak amplitude in `(0, 1]` (default `0.85`). */
  readonly peakGain?: number;
}

export interface ReverseTailRiserResult extends Voice {
  readonly targetEndSample: Sample;
  readonly peakSample: Sample;
}

const FDN_DELAYS = [907, 1061, 1217, 1381, 1543, 1709, 1877, 2053] as const;
const EARLY_TAPS_L = [0, 67, 149, 263, 409, 613] as const;
const EARLY_TAPS_R = [0, 83, 179, 307, 467, 677] as const;

/** 2nd-order RBJ Butterworth high-pass filter returning a new Float64Array. */
function highPassCopy(
  src: Float64Array | Float32Array,
  outLen: number,
  hz: number,
  sr: number,
): Float64Array {
  const out = new Float64Array(outLen);
  const fc = clamp(hz, 20, sr * 0.45);
  const w0 = (TAU * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * 0.7071067811865476);
  const a0 = 1 + alpha;
  const b0 = (1 + cw) / (2 * a0);
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alpha) / a0;

  let z1 = 0;
  let z2 = 0;
  const copyN = Math.min(src.length, outLen);
  for (let i = 0; i < outLen; i++) {
    const x = i < copyN ? src[i] : 0;
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b2 * x - a2 * y;
    out[i] = y;
  }
  return out;
}

function reverseInPlace(buf: Float64Array): void {
  let i = 0;
  let j = buf.length - 1;
  while (i < j) {
    const tmp = buf[i];
    buf[i] = buf[j];
    buf[j] = tmp;
    i++;
    j--;
  }
}

/**
 * Render a deterministic stereo reverse-reverb suction riser from `sourceL`/`sourceR`
 * whose peak aligns at `targetEndSample`.
 */
export function renderReverseTailRiser(
  sourceL: Float64Array | Float32Array,
  sourceR: Float64Array | Float32Array,
  opts: ReverseTailRiserOptions,
): ReverseTailRiserResult {
  const sr = SAMPLE_RATE;
  const targetEnd = Math.max(1, Math.round(opts.targetEndSample));
  const requestedLen = Math.max(16, Math.round(opts.tailSamples ?? sr));
  const voiceStart = Math.max(0, targetEnd - requestedLen);
  const fullLen = requestedLen;
  const decayRate = clamp(opts.decayRate ?? 4.2, 0.5, 16);
  const preHpfHz = clamp(opts.preHpfHz ?? 200, 20, sr * 0.4);
  const peakGain = clamp(opts.peakGain ?? 0.85, 0.01, 1.0);

  // Use unit impulse fallback if caller supplies an empty/silent source.
  let hasEnergy = false;
  const scanN = Math.min(fullLen, Math.max(sourceL.length, sourceR.length));
  for (let i = 0; i < scanN; i++) {
    const al = i < sourceL.length ? Math.abs(sourceL[i]) : 0;
    const ar = i < sourceR.length ? Math.abs(sourceR[i]) : 0;
    if (al > 1e-12 || ar > 1e-12) {
      hasEnergy = true;
      break;
    }
  }

  let srcL = sourceL;
  let srcR = sourceR;
  if (!hasEnergy) {
    const imp = new Float64Array(64);
    imp[0] = 1.0;
    srcL = imp;
    srcR = imp;
  }

  const hpL = highPassCopy(srcL, fullLen, preHpfHz, sr);
  const hpR = highPassCopy(srcR, fullLen, preHpfHz, sr);

  // Deterministic early reflection + velvet shimmer buffer on input.
  const rng = new Xoshiro128((opts.seed ?? 51423) >>> 0);
  const earlyL = new Float64Array(fullLen);
  const earlyR = new Float64Array(fullLen);
  for (let i = 0; i < fullLen; i++) {
    const xL = hpL[i];
    const xR = hpR[i];
    if (xL !== 0 || xR !== 0) {
      for (let t = 0; t < EARLY_TAPS_L.length; t++) {
        const g = 0.45 * exp(-t * 0.32);
        const sgn = t % 2 === 0 ? 1 : -1;
        const dstL = i + EARLY_TAPS_L[t];
        const dstR = i + EARLY_TAPS_R[t];
        if (dstL < fullLen) earlyL[dstL] += xL * g * sgn;
        if (dstR < fullLen) earlyR[dstR] += xR * g * -sgn;
      }
    }
  }

  // 8-channel Householder FDN for dense, metallic-free forward stereo reverb tail.
  const lines: Float64Array[] = [];
  const ptrs = new Int32Array(8);
  const fbGains = new Float64Array(8);
  const lpStates = new Float64Array(8);
  const dampAlpha = 1 - exp((-TAU * 5200) / sr);

  for (let ch = 0; ch < 8; ch++) {
    const dLen = FDN_DELAYS[ch];
    lines.push(new Float64Array(dLen));
    fbGains[ch] = exp((-decayRate * dLen) / sr) * 0.88;
  }

  const fwdL = new Float64Array(fullLen);
  const fwdR = new Float64Array(fullLen);
  const taps = new Float64Array(8);

  for (let i = 0; i < fullLen; i++) {
    const inL = earlyL[i];
    const inR = earlyR[i];
    const velvet = (rng.nextFloat() * 2 - 1) * 1e-4;

    let tapSum = 0;
    for (let ch = 0; ch < 8; ch++) {
      const line = lines[ch];
      const p = ptrs[ch];
      const raw = line[p];
      lpStates[ch] += (raw - lpStates[ch]) * dampAlpha;
      const damped = lpStates[ch] * fbGains[ch];
      taps[ch] = damped;
      tapSum += damped;
    }

    const householder = tapSum * 0.25; // 2/N for N=8
    let outL = inL;
    let outR = inR;

    for (let ch = 0; ch < 8; ch++) {
      const inject = ch % 2 === 0 ? inL + velvet : inR - velvet;
      const nextVal = inject * 0.35 + (taps[ch] - householder);
      const line = lines[ch];
      const p = ptrs[ch];
      line[p] = nextVal;
      ptrs[ch] = p + 1 >= line.length ? 0 : p + 1;

      if (ch % 2 === 0) outL += taps[ch] * 0.32;
      else outR += taps[ch] * 0.32;
    }

    const envDecay = exp((-decayRate * 0.5 * i) / sr);
    fwdL[i] = outL * envDecay;
    fwdR[i] = outR * envDecay;
  }

  // Reverse in-place so the decaying tail becomes an ascending suction riser.
  reverseInPlace(fwdL);
  reverseInPlace(fwdR);

  // Shape smooth exponential swell and soft entry ramp; peak stays aligned at tail end.
  const fullSec = fullLen / sr;
  const swellRate = clamp(decayRate * 0.55, 0.4, 8);
  const entrySamples = Math.max(8, Math.min(2400, Math.floor(fullLen * 0.08)));

  let maxAbs = 0;
  let maxIdx = fullLen - 1;
  for (let i = 0; i < fullLen; i++) {
    const distFromEnd = (fullLen - 1 - i) / sr;
    const expSwell = exp(-swellRate * distFromEnd);
    const entryGain = i < entrySamples ? 0.5 * (1 - cos((PI * i) / entrySamples)) : 1;
    const gain = expSwell * entryGain;
    fwdL[i] *= gain;
    fwdR[i] *= gain;
    const aL = fwdL[i] < 0 ? -fwdL[i] : fwdL[i];
    const aR = fwdR[i] < 0 ? -fwdR[i] : fwdR[i];
    const pk = aL > aR ? aL : aR;
    if (pk >= maxAbs) {
      maxAbs = pk;
      maxIdx = i;
    }
  }

  const norm = maxAbs > 1e-12 ? peakGain / maxAbs : 0;
  for (let i = 0; i < fullLen; i++) {
    fwdL[i] *= norm;
    fwdR[i] *= norm;
  }

  // Trim leading samples if targetEnd < requestedLen while keeping targetEnd alignment exact.
  const trim = requestedLen - (targetEnd - voiceStart);
  if (trim > 0) {
    const outLen = Math.max(1, fullLen - trim);
    const outL = fwdL.slice(trim);
    const outR = fwdR.slice(trim);
    const alignedPeak = Math.max(0, maxIdx - trim);
    return {
      start: voiceStart,
      l: outL,
      r: outR,
      targetEndSample: targetEnd,
      peakSample: voiceStart + Math.min(outLen - 1, alignedPeak),
    };
  }

  return {
    start: voiceStart,
    l: fwdL,
    r: fwdR,
    targetEndSample: targetEnd,
    peakSample: voiceStart + maxIdx,
  };
}

/** Effect adapter summing a reverse-reverb suction riser into stereo buffers before `targetEndSample`. */
export const reverseTailEffect: Effect = {
  tailSamples: 0,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const n = Math.min(l.length, r.length);
    if (n === 0) return;

    const p = spec.params;
    const targetEnd = clamp(Math.round(p.targetEndSample ?? n), 1, n);
    const tailSamples = Math.max(
      16,
      Math.round(p.tailSamples ?? ((p.tailMs ?? 1000) * SAMPLE_RATE) / 1000),
    );
    const mix = clamp01(p.mix ?? 1);
    if (mix <= 0) return;

    const srcStart = Math.max(0, targetEnd - tailSamples);
    const srcLen = Math.max(1, targetEnd - srcStart);
    const srcL = l.slice(srcStart, srcStart + srcLen);
    const srcR = r.slice(srcStart, srcStart + srcLen);

    const riser = renderReverseTailRiser(srcL, srcR, {
      tailSamples,
      targetEndSample: targetEnd,
      decayRate: p.decayRate ?? 4.2,
      preHpfHz: p.preHpfHz ?? 200,
      seed: p.seed ?? 51423,
      peakGain: p.peakGain ?? 0.85,
    });

    const copyEnd = Math.min(n, riser.start + riser.l.length);
    for (let i = riser.start; i < copyEnd; i++) {
      const idx = i - riser.start;
      l[i] += riser.l[idx] * mix;
      r[i] += riser.r[idx] * mix;
    }
  },
};
