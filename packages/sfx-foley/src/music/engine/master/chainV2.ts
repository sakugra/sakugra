/**
 * Master Chain v2 & ITU-R BS.1770-4 / EBU R128 Metering (`chainV2.ts`).
 *
 * Pure deterministic DSP using `detMath` only (zero engine transcendentals, zero `**`, zero
 * `Math.random`, zero `Date`/`Intl`/`localeCompare`).
 *
 * Processing topology:
 *  1. Float64 DC blocker (15 Hz 2nd-order Butterworth HPF)
 *  2. Float64 sub-bass mono fold below `monoBelowHz` (default 120 Hz, 4th-order Linkwitz-Riley on Side)
 *  3. Optional Float64 gentle 16 kHz LPF when `profile === 'social'`
 *  4. Deterministic secant loudness normalization toward `targetLufs` (bounded +-40 dB)
 *  5. Single `Math.fround` boundary into Float32 4x oversampled look-ahead true-peak limiter v2
 *     (smooth release stage, guaranteed `<= ceilingDbtp`, exact per-frame gain-reduction logging)
 *  6. Canonical 24-bit `s24le` PCM hash (`sakugra.pcm/1`), 24-bit WAV, optional 16-bit TPDF WAV
 */
import {
  PI,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  SQRT1_2,
  clamp,
  exp,
  log,
  pow,
  sin,
  tan,
} from '@sakugra/contracts';
import { hashCanonicalPcm24 } from '../graph/pcmHash.ts';
import { encodeWav16StereoTpdf, encodeWav24Stereo, type AudioSampleBuffer } from '../graph/wav24.ts';

export type MasterProfile = 'master' | 'social';

export interface StereoBuffer64 {
  readonly l: Float64Array;
  readonly r: Float64Array;
}

export interface LoudnessMetricsV2 {
  readonly lufsI: number;
  readonly lraLu: number;
  readonly spread400Db: number;
  readonly momentaryLufs: Float64Array;
  readonly shortTermLufs: Float64Array;
}

export interface MasterChainV2Options {
  readonly sampleRate?: number;
  /** Target integrated loudness in LUFS (default `-14.0`). */
  readonly targetLufs?: number;
  /** True-peak ceiling in dBTP (default `-1.0` for `master`, `-2.2` for `social`). */
  readonly ceilingDbtp?: number;
  /** Mastering profile: `'master'` (FLAC/24-bit) or `'social'` (AAC-safe ceiling + 16 kHz LPF). */
  readonly profile?: MasterProfile;
  /** Sub-bass mono fold corner frequency in Hz (default `120`; `0` disables). */
  readonly monoBelowHz?: number;
  /** Social profile gentle LPF cutoff in Hz (default `16000` when `profile === 'social'`). */
  readonly socialLowpassHz?: number;
  /** Output bit depth: `24` (default) or `16` (also emits delivery-only TPDF `wav16`). */
  readonly bits?: 24 | 16;
  /** Deterministic seed for delivery-only 16-bit TPDF dither (default `1414`). */
  readonly seed?: number;
  /** Limiter smooth exponential release constant in ms (default `60`; `0` = v1 hold-only release). */
  readonly releaseMs?: number;
  /**
   * Optional explicit static gain in dB before limiting. When provided, bypasses the iterative
   * secant loudness normalizer and applies this single gain directly (leaving default v2 untouched).
   */
  readonly staticGainDb?: number;
}

export interface MasterMetricsV2 {
  readonly lufsI: number;
  readonly truePeakDbtp: number;
  readonly lraLu: number;
  readonly spread400Db: number;
  readonly maxGrDb: number;
  readonly p95GrDb: number;
  readonly limiterGrPerFrameDb: Float64Array;
}

export interface MasterChainV2Result {
  readonly l: Float64Array;
  readonly r: Float64Array;
  readonly pcmSha256: string;
  readonly wav24: Uint8Array;
  readonly wav16?: Uint8Array;
  readonly metrics: MasterMetricsV2;
}

const LN10 = 2.302585092994046;
const log10 = (x: number): number => log(x) / LN10;
const dbToLin = (db: number): number => pow(10, db / 20);

/** `[b0, b1, b2, a1, a2]` with `a0 = 1`. */
type BiquadCoeffs = readonly [number, number, number, number, number];

// ---------------------------------------------------------------------------------------------------------------
// BS.1770-4 / EBU R128 K-weighting, integrated loudness, LRA (nearest-rank), and 400 ms spread

/** BS.1770-4 K-weighting: exact 48 kHz Table 1/2 biquads, bilinear pre-warped fallback for other rates. */
function kWeightingBiquads(sr: number): readonly [BiquadCoeffs, BiquadCoeffs] {
  if (sr === 48000) {
    return [
      [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
      [1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621],
    ];
  }
  let K = tan((PI * 1681.974450955533) / sr);
  const Q1 = 0.7071752369554196;
  const Vh = pow(10, 3.999843853973347 / 20);
  const Vb = pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q1 + K * K;
  const stage1: BiquadCoeffs = [
    (Vh + (Vb * K) / Q1 + K * K) / a0,
    (2 * (K * K - Vh)) / a0,
    (Vh - (Vb * K) / Q1 + K * K) / a0,
    (2 * (K * K - 1)) / a0,
    (1 - K / Q1 + K * K) / a0,
  ];
  K = tan((PI * 38.13547087602444) / sr);
  const Q2 = 0.5003270373238773;
  a0 = 1 + K / Q2 + K * K;
  const stage2: BiquadCoeffs = [
    1,
    -2,
    1,
    (2 * (K * K - 1)) / a0,
    (1 - K / Q2 + K * K) / a0,
  ];
  return [stage1, stage2];
}

/** Accumulate K-weighted squared sample energy into 100 ms segment buckets (`segLen` samples each). */
function accumulateKWeightedSegments(
  x: AudioSampleBuffer,
  n: number,
  stage1: BiquadCoeffs,
  stage2: BiquadCoeffs,
  segLen: number,
  segE: Float64Array,
): void {
  const b0 = stage1[0], b1 = stage1[1], b2 = stage1[2], a1 = stage1[3], a2 = stage1[4];
  const r0 = stage2[0], r1 = stage2[1], r2 = stage2[2], ra1 = stage2[3], ra2 = stage2[4];
  let s1 = 0, s2 = 0, t1 = 0, t2 = 0;
  let segIdx = 0;
  let segRem = segLen;
  const maxSegs = segE.length;
  for (let i = 0; i < n; i++) {
    const v = x[i];
    const y1 = b0 * v + s1;
    s1 = b1 * v - a1 * y1 + s2;
    s2 = b2 * v - a2 * y1;
    const y2 = r0 * y1 + t1;
    t1 = r1 * y1 - ra1 * y2 + t2;
    t2 = r2 * y1 - ra2 * y2;
    if (segIdx < maxSegs) {
      segE[segIdx] += y2 * y2;
      segRem--;
      if (segRem === 0) {
        segIdx++;
        segRem = segLen;
      }
    }
  }
}

/** Nearest-rank percentile of a sorted ascending numeric array (`q` in `[0, 1]`). */
export function nearestRankPercentile(sorted: ArrayLike<number>, q: number): number {
  const len = sorted.length;
  if (len === 0) return 0;
  const rank = Math.ceil(clamp(q, 0, 1) * len) - 1;
  return sorted[clamp(rank, 0, len - 1)];
}

/** Compute EBU Tech 3342-style nearest-rank `p95 - p10` range over blocks of `winSegs` 100 ms segments. */
function computeGatedRangeLu(segE: Float64Array, segLen: number, winSegs: number): {
  readonly rangeLu: number;
  readonly blocksLufs: Float64Array;
} {
  const count = Math.max(0, segE.length - winSegs + 1);
  const blocksLufs = new Float64Array(count);
  if (count === 0) return { rangeLu: 0, blocksLufs };

  const denom = winSegs * segLen;
  const absPassed: number[] = [];
  let sumAbs = 0;

  let windowSum = 0;
  for (let k = 0; k < winSegs; k++) windowSum += segE[k];

  for (let s = 0; s < count; s++) {
    if (s > 0) {
      windowSum += segE[s + winSegs - 1] - segE[s - 1];
    }
    const z = windowSum > 0 ? windowSum / denom : 0;
    const lkfs = z > 0 ? -0.691 + 10 * log10(z) : -120;
    blocksLufs[s] = lkfs;
    if (z > 0 && lkfs > -70) {
      absPassed.push(z);
      sumAbs += z;
    }
  }

  if (absPassed.length < 2) return { rangeLu: 0, blocksLufs };

  const relGateLin = (sumAbs / absPassed.length) * 0.01; // -20 LU relative gate
  const relLufs: number[] = [];
  for (let i = 0; i < absPassed.length; i++) {
    const z = absPassed[i];
    if (z > relGateLin) {
      relLufs.push(-0.691 + 10 * log10(z));
    }
  }
  if (relLufs.length < 2) return { rangeLu: 0, blocksLufs };

  relLufs.sort((a, b) => a - b);
  const p95 = nearestRankPercentile(relLufs, 0.95);
  const p10 = nearestRankPercentile(relLufs, 0.1);
  return { rangeLu: Math.max(0, p95 - p10), blocksLufs };
}

/**
 * Full ITU-R BS.1770-4 / EBU R128 loudness analysis in Float64 using `detMath`:
 *  - Integrated LUFS (400 ms momentary blocks, 100 ms hop, -70 LKFS absolute, -10 LU relative)
 *  - EBU Tech 3342 LRA (3 s short-term blocks, -70 / -20 LU gates, nearest-rank p95 - p10)
 *  - 400 ms spread (400 ms momentary blocks, -70 / -20 LU gates, nearest-rank p95 - p10)
 */
export function measureLoudnessV2(
  l: AudioSampleBuffer,
  r: AudioSampleBuffer,
  sampleRate: number = SAMPLE_RATE,
): LoudnessMetricsV2 {
  const n = Math.min(l.length, r.length);
  const segLen = Math.max(1, Math.round(sampleRate * 0.1));
  const numSegs = Math.floor(n / segLen);
  if (numSegs < 4) {
    return {
      lufsI: -70,
      lraLu: 0,
      spread400Db: 0,
      momentaryLufs: new Float64Array(0),
      shortTermLufs: new Float64Array(0),
    };
  }

  const [stage1, stage2] = kWeightingBiquads(sampleRate);
  const segE = new Float64Array(numSegs);
  accumulateKWeightedSegments(l, n, stage1, stage2, segLen, segE);
  accumulateKWeightedSegments(r, n, stage1, stage2, segLen, segE);

  // Integrated LUFS: 400 ms blocks (4 segments), -70 LKFS absolute, -10 LU relative
  const blockCount = numSegs - 3;
  const denom400 = 4 * segLen;
  const absPassed: number[] = [];
  let sumAbs = 0;
  for (let s = 0; s < blockCount; s++) {
    const z = (segE[s] + segE[s + 1] + segE[s + 2] + segE[s + 3]) / denom400;
    if (z > 0 && -0.691 + 10 * log10(z) > -70) {
      absPassed.push(z);
      sumAbs += z;
    }
  }

  let lufsI = -70;
  if (absPassed.length > 0) {
    const relGateLin = (sumAbs / absPassed.length) * 0.1; // -10 LU
    let sumRel = 0;
    let relCount = 0;
    for (let i = 0; i < absPassed.length; i++) {
      if (absPassed[i] > relGateLin) {
        sumRel += absPassed[i];
        relCount++;
      }
    }
    if (relCount > 0) {
      lufsI = -0.691 + 10 * log10(sumRel / relCount);
    }
  }

  const momentary = computeGatedRangeLu(segE, segLen, 4);
  const shortTerm = computeGatedRangeLu(segE, segLen, 30);

  return {
    lufsI,
    lraLu: shortTerm.rangeLu,
    spread400Db: momentary.rangeLu,
    momentaryLufs: momentary.blocksLufs,
    shortTermLufs: shortTerm.blocksLufs,
  };
}

/** Convenience wrapper returning ITU-R BS.1770-4 integrated LUFS in Float64. */
export function measureIntegratedLufsV2(
  l: AudioSampleBuffer,
  r: AudioSampleBuffer,
  sampleRate: number = SAMPLE_RATE,
): number {
  return measureLoudnessV2(l, r, sampleRate).lufsI;
}

// ---------------------------------------------------------------------------------------------------------------
// 4x Oversampled Polyphase True-Peak Meter & Limiter v2 (detMath only)

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 40; k++) {
    const q = x / (2 * k);
    term *= q * q;
    sum += term;
  }
  return sum;
}

const TP_TAPS = 16;
const TP_LEN = 2 * TP_TAPS;
const TP_PHASES: readonly Float64Array[] = [1, 2, 3].map((phase) => {
  const h = new Float64Array(TP_LEN);
  let sum = 0;
  for (let j = 0; j < TP_LEN; j++) {
    const x = j - TP_TAPS + 1 - phase / 4;
    const w = x / TP_TAPS;
    const val = (sin(PI * x) / (PI * x)) * besselI0(9 * Math.sqrt(Math.max(0, 1 - w * w)));
    h[j] = val;
    sum += val;
  }
  for (let j = 0; j < TP_LEN; j++) h[j] /= sum;
  return h;
});

/**
 * Per-sample 4x oversampled inter-sample peak across channels (zero-padded boundaries per
 * ITU-R BS.1770-4 Annex 2 FIR convolution).
 */
function interSamplePeaks4x(channels: readonly AudioSampleBuffer[], n: number): Float64Array {
  const pk = new Float64Array(n);
  const h1 = TP_PHASES[0];
  const h2 = TP_PHASES[1];
  const h3 = TP_PHASES[2];
  for (let c = 0; c < channels.length; c++) {
    const x = channels[c];
    for (let i = 0; i < n; i++) {
      let m = Math.abs(x[i]);
      const base = i - TP_TAPS + 1;
      if (base >= 0 && base + TP_LEN <= n) {
        let v1 = 0, v2 = 0, v3 = 0;
        for (let j = 0; j < TP_LEN; j++) {
          const s = x[base + j];
          v1 += s * h1[j];
          v2 += s * h2[j];
          v3 += s * h3[j];
        }
        const a1 = Math.abs(v1);
        const a2 = Math.abs(v2);
        const a3 = Math.abs(v3);
        if (a1 > m) m = a1;
        if (a2 > m) m = a2;
        if (a3 > m) m = a3;
      } else {
        let v1 = 0, v2 = 0, v3 = 0;
        const jStart = Math.max(0, -base);
        const jEnd = Math.min(TP_LEN, n - base);
        for (let j = jStart; j < jEnd; j++) {
          const s = x[base + j];
          v1 += s * h1[j];
          v2 += s * h2[j];
          v3 += s * h3[j];
        }
        const a1 = Math.abs(v1);
        const a2 = Math.abs(v2);
        const a3 = Math.abs(v3);
        if (a1 > m) m = a1;
        if (a2 > m) m = a2;
        if (a3 > m) m = a3;
      }
      if (m > pk[i]) pk[i] = m;
    }
  }
  return pk;
}

/** 4x oversampled true peak in dBTP using deterministic Kaiser-windowed sinc polyphase FIR. */
export function measureTruePeakDbtpV2(l: AudioSampleBuffer, r: AudioSampleBuffer): number {
  const n = Math.min(l.length, r.length);
  if (n === 0) return -180;
  const pk = interSamplePeaks4x([l, r], n);
  let peak = 1e-9;
  for (let i = 0; i < n; i++) {
    if (pk[i] > peak) peak = pk[i];
  }
  return 20 * log10(peak);
}

/** Monotone-deque sliding minimum of `a` over `[o - back, o + fwd]` for every `o`. */
function slidingMin64(a: Float64Array, back: number, fwd: number): Float64Array {
  const n = a.length;
  const out = new Float64Array(n);
  const dq = new Int32Array(n);
  let h = 0;
  let t = 0;
  for (let i = 0; i < n + fwd; i++) {
    if (i < n) {
      const val = a[i];
      while (t > h && a[dq[t - 1]] >= val) t--;
      dq[t++] = i;
    }
    const o = i - fwd;
    if (o < 0) continue;
    while (dq[h] < o - back) h++;
    out[o] = a[dq[h]];
  }
  return out;
}

const TP_MARGIN_DB = 0.05;

/**
 * Float32 4x oversampled look-ahead true-peak limiter v2 with smooth exponential release stage
 * and exact composite gain-envelope tracking.
 *
 * Keeps delivered 4x true peak `<= ceilingDbtp - 0.05 dB` while preventing abrupt post-hold release
 * distortion on low-frequency material.
 */
export function truePeakLimitV2(
  left: Float32Array,
  right: Float32Array,
  ceilingDbtp = -1.0,
  sampleRate: number = SAMPLE_RATE,
  releaseMs = 60,
): { readonly left: Float32Array; readonly right: Float32Array; readonly gainEnvelope: Float64Array } {
  const n = Math.min(left.length, right.length);
  const c = dbToLin(ceilingDbtp - TP_MARGIN_DB);
  const la = Math.max(1, Math.round(0.0015 * sampleRate));
  const hold = Math.max(TP_TAPS + la, Math.round(0.04 * sampleRate));
  const relCoeff = releaseMs > 0 ? exp(-1000 / (releaseMs * sampleRate)) : 0;

  let curL = left.slice(0, n);
  let curR = right.slice(0, n);
  const gainEnvelope = new Float64Array(n);
  gainEnvelope.fill(1);

  for (let pass = 0; pass < 4; pass++) {
    const pk = interSamplePeaks4x([curL, curR], n);
    const need = new Float64Array(n);
    let over = false;
    for (let i = 0; i < n; i++) {
      if (pk[i] > c) {
        need[i] = c / pk[i];
        over = true;
      } else {
        need[i] = 1;
      }
    }
    if (!over) break;

    const gHold = slidingMin64(need, hold, la + TP_TAPS);
    if (relCoeff > 0) {
      let state = 1;
      for (let i = 0; i < n; i++) {
        const target = gHold[i];
        if (target < state) {
          state = target;
        } else {
          state = target - relCoeff * (target - state);
        }
        gHold[i] = state;
      }
    }

    const prefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + gHold[i];

    const nextL = new Float32Array(n);
    const nextR = new Float32Array(n);
    for (let o = 0; o < n; o++) {
      const a = Math.max(0, o - la);
      const b = Math.min(n, o + la + 1);
      const g = (prefix[b] - prefix[a]) / (b - a);
      nextL[o] = Math.fround(curL[o] * g);
      nextR[o] = Math.fround(curR[o] * g);
      gainEnvelope[o] *= g;
    }
    curL = nextL;
    curR = nextR;
  }

  // Final hard safety trim guaranteeing true peak <= ceilingDbtp - TP_MARGIN_DB
  const finalPk = interSamplePeaks4x([curL, curR], n);
  let maxPk = 0;
  for (let i = 0; i < n; i++) {
    if (finalPk[i] > maxPk) maxPk = finalPk[i];
  }
  if (maxPk > c) {
    const trim = c / maxPk;
    for (let i = 0; i < n; i++) {
      curL[i] = Math.fround(curL[i] * trim);
      curR[i] = Math.fround(curR[i] * trim);
      gainEnvelope[i] *= trim;
    }
  }

  return { left: curL, right: curR, gainEnvelope };
}

// ---------------------------------------------------------------------------------------------------------------
// Float64 Pre-Master Conditioning Filters (ZDF SVF in Float64, detMath only)

function applySvfFloat64InPlace(
  buf: Float64Array,
  mode: 'hp' | 'lp',
  cutoffHz: number,
  sampleRate: number,
  q = SQRT1_2,
): void {
  const fc = clamp(cutoffHz, 5, sampleRate * 0.49);
  const g = tan((PI * fc) / sampleRate);
  const k = 1 / q;
  const a1 = 1 / (1 + g * (g + k));
  const a2 = g * a1;
  const a3 = g * a2;
  let ic1 = 0;
  let ic2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    const v3 = x - ic2;
    const v1 = a1 * ic1 + a2 * v3;
    const v2 = ic2 + a2 * ic1 + a3 * v3;
    ic1 = 2 * v1 - ic1;
    ic2 = 2 * v2 - ic2;
    buf[i] = mode === 'lp' ? v2 : x - k * v1 - v2;
  }
}

/** Sub-bass mono fold: high-pass the Side channel with 4th-order Linkwitz-Riley (2x Butterworth HPF). */
function monoFoldSideBelowHz(l: Float64Array, r: Float64Array, cutoffHz: number, sampleRate: number): void {
  const n = l.length;
  const side = new Float64Array(n);
  const mid = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mid[i] = 0.5 * (l[i] + r[i]);
    side[i] = 0.5 * (l[i] - r[i]);
  }
  applySvfFloat64InPlace(side, 'hp', cutoffHz, sampleRate, SQRT1_2);
  applySvfFloat64InPlace(side, 'hp', cutoffHz, sampleRate, SQRT1_2);
  for (let i = 0; i < n; i++) {
    l[i] = mid[i] + side[i];
    r[i] = mid[i] - side[i];
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Stem Null Test & Master Chain v2

/**
 * Compute the RMS difference in dBFS between the linear sum of `stems` and `premaster`.
 * A lossless Float64 stem bus sum returns `<= -90 dBFS` (`-240 dBFS` when bit-identical).
 */
export function stemNullTestDbfs(stems: readonly StereoBuffer64[], premaster: StereoBuffer64): number {
  const n = Math.min(premaster.l.length, premaster.r.length);
  if (n === 0) return -240;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    let sumL = 0;
    let sumR = 0;
    for (let s = 0; s < stems.length; s++) {
      const stem = stems[s];
      if (i < stem.l.length) sumL += stem.l[i];
      if (i < stem.r.length) sumR += stem.r[i];
    }
    const dL = sumL - premaster.l[i];
    const dR = sumR - premaster.r[i];
    sumSq += dL * dL + dR * dR;
  }
  const rms = Math.sqrt(sumSq / (2 * n));
  if (rms <= 1e-12) return -240;
  return 20 * log10(rms);
}

/** Summarize per-sample limiter gain envelope into 60 fps per-frame peak GR (positive dB). */
function summarizeLimiterGr(
  gainEnvelope: Float64Array,
  sampleRate: number,
): { readonly maxGrDb: number; readonly p95GrDb: number; readonly limiterGrPerFrameDb: Float64Array } {
  const n = gainEnvelope.length;
  const frameSamples = sampleRate === SAMPLE_RATE ? SAMPLES_PER_FRAME : Math.max(1, Math.round(sampleRate / 60));
  const frameCount = Math.ceil(n / frameSamples);
  const perFrame = new Float64Array(frameCount);
  let maxGrDb = 0;

  for (let f = 0; f < frameCount; f++) {
    const start = f * frameSamples;
    const end = Math.min(n, start + frameSamples);
    let minGain = 1;
    for (let i = start; i < end; i++) {
      if (gainEnvelope[i] < minGain) minGain = gainEnvelope[i];
    }
    const grDb = minGain < 1 ? -20 * log10(Math.max(1e-9, minGain)) : 0;
    perFrame[f] = grDb;
    if (grDb > maxGrDb) maxGrDb = grDb;
  }

  const sorted = Array.from(perFrame).sort((a, b) => a - b);
  const p95GrDb = nearestRankPercentile(sorted, 0.95);
  return { maxGrDb, p95GrDb, limiterGrPerFrameDb: perFrame };
}

/**
 * Run Master Chain v2 on a Float64 stereo premaster buffer.
 *
 * Performs Float64 DC blocking, sub-bass mono folding, optional social-profile 16 kHz low-pass,
 * deterministic loudness normalization to `targetLufs`, a single `Math.fround` boundary into the
 * Float32 4x true-peak limiter v2, and canonical 24-bit `s24le` hashing + WAV encoding.
 */
export function masterChainV2(
  premaster: StereoBuffer64,
  options: MasterChainV2Options = {},
): MasterChainV2Result {
  const sampleRate = options.sampleRate ?? SAMPLE_RATE;
  const profile: MasterProfile = options.profile ?? 'master';
  const targetLufs = options.targetLufs ?? -14.0;
  const ceilingDbtp = options.ceilingDbtp ?? (profile === 'social' ? -2.2 : -1.0);
  const monoBelowHz = options.monoBelowHz ?? 120;
  const socialLowpassHz = options.socialLowpassHz ?? (profile === 'social' ? 16000 : 0);
  const bits = options.bits ?? 24;
  const seed = options.seed ?? 1414;
  const releaseMs = options.releaseMs ?? 60;

  const n = Math.min(premaster.l.length, premaster.r.length);
  const workL = new Float64Array(n);
  const workR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    workL[i] = Number.isFinite(premaster.l[i]) ? premaster.l[i] : 0;
    workR[i] = Number.isFinite(premaster.r[i]) ? premaster.r[i] : 0;
  }

  // 1. Float64 DC blocker (15 Hz HPF)
  if (n > 0) {
    applySvfFloat64InPlace(workL, 'hp', 15, sampleRate, SQRT1_2);
    applySvfFloat64InPlace(workR, 'hp', 15, sampleRate, SQRT1_2);
  }

  // 2. Float64 sub-bass mono fold below monoBelowHz
  if (n > 0 && monoBelowHz > 0) {
    monoFoldSideBelowHz(workL, workR, monoBelowHz, sampleRate);
  }

  // 3. Optional gentle LPF for social profile (default 16 kHz)
  if (n > 0 && profile === 'social' && socialLowpassHz > 0) {
    applySvfFloat64InPlace(workL, 'lp', socialLowpassHz, sampleRate, SQRT1_2);
    applySvfFloat64InPlace(workR, 'lp', socialLowpassHz, sampleRate, SQRT1_2);
  }

  // 4 & 5. Deterministic secant loudness normalization + single Math.fround boundary + Float32 limiter
  const applyGainAndLimit = (gainDb: number): {
    readonly left: Float32Array;
    readonly right: Float32Array;
    readonly gainEnvelope: Float64Array;
  } => {
    const g = dbToLin(gainDb);
    const f32L = new Float32Array(n);
    const f32R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      f32L[i] = Math.fround(workL[i] * g);
      f32R[i] = Math.fround(workR[i] * g);
    }
    return truePeakLimitV2(f32L, f32R, ceilingDbtp, sampleRate, releaseMs);
  };

  const rawLufs = measureIntegratedLufsV2(workL, workR, sampleRate);
  let limited: {
    readonly left: Float32Array;
    readonly right: Float32Array;
    readonly gainEnvelope: Float64Array;
  };

  if (options.staticGainDb !== undefined) {
    limited = n === 0 ? applyGainAndLimit(0) : applyGainAndLimit(options.staticGainDb);
  } else if (rawLufs <= -70 || n === 0) {
    limited = applyGainAndLimit(0);
  } else {
    let gainDb = clamp(targetLufs - rawLufs, -40, 40);
    let prevGain = 0;
    let prevLufs = rawLufs;
    limited = applyGainAndLimit(gainDb);
    for (let it = 0; it < 10; it++) {
      const lufs = measureIntegratedLufsV2(limited.left, limited.right, sampleRate);
      const err = targetLufs - lufs;
      if (Math.abs(err) <= 0.03) break;
      const slope = gainDb === prevGain ? 1 : clamp((lufs - prevLufs) / (gainDb - prevGain), 0.1, 1);
      prevGain = gainDb;
      prevLufs = lufs;
      const nextGain = clamp(gainDb + err / slope, -40, 40);
      if (nextGain === gainDb) break;
      gainDb = nextGain;
      limited = applyGainAndLimit(gainDb);
    }
  }

  const outL = new Float64Array(n);
  const outR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    outL[i] = limited.left[i];
    outR[i] = limited.right[i];
  }

  const loudness = measureLoudnessV2(outL, outR, sampleRate);
  const truePeakDbtp = measureTruePeakDbtpV2(outL, outR);
  const gr = summarizeLimiterGr(limited.gainEnvelope, sampleRate);

  const pcmSha256 = hashCanonicalPcm24(outL, outR, sampleRate);
  const wav24 = encodeWav24Stereo(outL, outR, sampleRate);
  const wav16 = bits === 16 ? encodeWav16StereoTpdf(outL, outR, seed, sampleRate) : undefined;

  return {
    l: outL,
    r: outR,
    pcmSha256,
    wav24,
    ...(wav16 !== undefined ? { wav16 } : {}),
    metrics: {
      lufsI: loudness.lufsI,
      truePeakDbtp,
      lraLu: loudness.lraLu,
      spread400Db: loudness.spread400Db,
      maxGrDb: gr.maxGrDb,
      p95GrDb: gr.p95GrDb,
      limiterGrPerFrameDb: gr.limiterGrPerFrameDb,
    },
  };
}
