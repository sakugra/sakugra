/**
 * Deterministic Tempo-Synced Stereo Ping-Pong Tape Delay (`pingPongTapeDelay.ts`).
 *
 * Features:
 *  - Tempo sync via `delayBeats` resolved through `ctx.spqAt` when present (fallback `delayMs`)
 *  - Cross-channel L -> R -> L ping-pong feedback loop
 *  - Warm tape 1-pole LPF + subtle deterministic wow/flutter fractional linear interpolation
 *  - Mandatory >= 220 Hz 2nd-order Butterworth HPF on repeats (clean mono low end, wide air)
 *  - Optional envelope ducking against the dry signal
 *
 * Pure Float64 `detMath` only, closure-free hot loop.
 */
import {
  SAMPLE_RATE,
  SQRT1_2,
  TAU,
  clamp,
  clamp01,
  cos,
  exp,
  sin,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';

export const PING_PONG_TAPE_DELAY_KIND = 'ping_pong_tape_delay' as const;

const MIN_REPEAT_HPF_HZ = 220;
const MAX_FEEDBACK = 0.94;
const SPQ_REFRESH_MASK = 63; // refresh ctx.spqAt every 64 samples

export interface PingPongTapeDelayCtx {
  spqAt?(at: number): number;
  readonly sampleRate?: number;
}

export interface PingPongTapeDelayOptions {
  /** Tempo-synced delay length in quarter-note beats (resolved via `ctx.spqAt` when present). */
  readonly delayBeats?: number;
  /** Fallback delay time in ms when `delayBeats` / `ctx.spqAt` is absent (default `375` ms). */
  readonly delayMs?: number;
  /** Fallback BPM if `delayBeats` is given without `ctx.spqAt` (default `120` BPM). */
  readonly bpm?: number;
  /** Ping-pong feedback amount in `[0, 0.94]` (default `0.45`). */
  readonly feedback?: number;
  /** Wet/effect mix in `[0, 1]` (default `0.38`). */
  readonly mix?: number;
  /** Dry passthrough level in `[0, 1]` (default `0` when `mix >= 0.999`, else `1 - mix * 0.25`). */
  readonly dry?: number;
  /** High-pass cutoff on repeats in Hz (enforced `>= 220 Hz`, default `240`). */
  readonly hpfHz?: number;
  /** Warm tape 1-pole LPF cutoff in Hz (default `3800`). */
  readonly lpfHz?: number;
  /** Tape wow modulation depth in ms (default `0.55`). */
  readonly wowDepthMs?: number;
  /** Tape wow modulation rate in Hz (default `0.55`). */
  readonly wowRateHz?: number;
  /** Tape flutter modulation depth in ms (default `0.14`). */
  readonly flutterDepthMs?: number;
  /** Tape flutter modulation rate in Hz (default `4.3`). */
  readonly flutterRateHz?: number;
  /** Stereo width of ping-pong repeats in `[0, 1]` (default `1.0`). */
  readonly width?: number;
  /** Dry-signal envelope ducking amount in `[0, 1]` (default `0.0`). */
  readonly duckAmount?: number;
  /** Enable L -> R -> L cross-channel ping-pong routing (default `true`). */
  readonly pingPong?: boolean;
  /** Sample rate in Hz (default `48000`). */
  readonly sampleRate?: number;
}

/** Read fractional delay sample with linear interpolation from power-of-two ring buffer. */
function readLinearRing(
  buf: Float64Array,
  mask: number,
  writeIdx: number,
  delaySamples: number,
): number {
  const pos = writeIdx - delaySamples;
  const i0 = Math.floor(pos);
  const frac = pos - i0;
  const s0 = buf[i0 & mask];
  const s1 = buf[(i0 + 1) & mask];
  return s0 + (s1 - s0) * frac;
}

function resolveTargetDelaySamples(
  atSample: number,
  delayBeats: number,
  fallbackDelaySamples: number,
  maxDelaySamples: number,
  sr: number,
  bpm: number | undefined,
  ctx?: PingPongTapeDelayCtx,
): number {
  if (delayBeats > 0) {
    if (ctx?.spqAt) {
      const spq = Math.max(1, ctx.spqAt(atSample));
      return clamp(delayBeats * spq, 16, maxDelaySamples);
    }
    if (bpm !== undefined && bpm > 0) {
      const spq = (60 / clamp(bpm, 20, 300)) * sr;
      return clamp(delayBeats * spq, 16, maxDelaySamples);
    }
  }
  return clamp(fallbackDelaySamples, 16, maxDelaySamples);
}

/**
 * Apply deterministic tempo-synced stereo ping-pong tape delay in-place on `(l, r)`.
 */
export function applyPingPongTapeDelay(
  l: Float64Array,
  r: Float64Array,
  opts: PingPongTapeDelayOptions = {},
  ctx?: PingPongTapeDelayCtx,
): void {
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  const sr = opts.sampleRate ?? ctx?.sampleRate ?? SAMPLE_RATE;
  const maxDelaySamples = sr * 4;
  const delayBeats = opts.delayBeats !== undefined ? clamp(opts.delayBeats, 0, 8) : 0;
  const delayMs = clamp(opts.delayMs ?? 375, 1, 4000);
  const fallbackDelaySamples =
    delayBeats > 0 && opts.delayMs === undefined && !ctx?.spqAt && opts.bpm === undefined
      ? delayBeats * 0.5 * sr
      : (delayMs * sr) / 1000;

  const feedback = clamp(opts.feedback ?? 0.45, 0, MAX_FEEDBACK);
  const mix = clamp01(opts.mix ?? 0.38);
  const dry = clamp01(opts.dry ?? (mix >= 0.999 ? 0 : 1 - mix * 0.25));
  const hpfHz = clamp(Math.max(MIN_REPEAT_HPF_HZ, opts.hpfHz ?? 240), MIN_REPEAT_HPF_HZ, 4000);
  const lpfHz = clamp(opts.lpfHz ?? 3800, 400, sr * 0.45);
  const wowDepthSamples = clamp(opts.wowDepthMs ?? 0.55, 0, 6) * 0.001 * sr;
  const wowRateHz = clamp(opts.wowRateHz ?? 0.55, 0.05, 3.0);
  const flutterDepthSamples = clamp(opts.flutterDepthMs ?? 0.14, 0, 2) * 0.001 * sr;
  const flutterRateHz = clamp(opts.flutterRateHz ?? 4.3, 0.5, 16.0);
  const width = clamp01(opts.width ?? 1.0);
  const duckAmount = clamp01(opts.duckAmount ?? 0);
  const pingPong = opts.pingPong ?? true;

  let curDelaySamples = resolveTargetDelaySamples(
    0,
    delayBeats,
    fallbackDelaySamples,
    maxDelaySamples,
    sr,
    opts.bpm,
    ctx,
  );
  let targetDelaySamples = curDelaySamples;
  const delaySlewAlpha = 1 - exp((-TAU * 18) / sr);

  const maxModSamples = Math.ceil(wowDepthSamples + flutterDepthSamples) + 8;
  const minRingNeeded = maxDelaySamples + maxModSamples + 8;
  let bufLen = 1024;
  while (bufLen < minRingNeeded) {
    bufLen <<= 1;
  }
  const mask = bufLen - 1;
  const bufL = new Float64Array(bufLen);
  const bufR = new Float64Array(bufLen);
  const maxTapDelay = bufLen - 4;

  // Mandatory >= 220 Hz 2nd-order Butterworth HPF on repeats
  const w0 = (TAU * hpfHz) / sr;
  const cw = cos(w0);
  const alphaHp = sin(w0) / (2 * SQRT1_2);
  const a0 = 1 + alphaHp;
  const b0 = (1 + cw) / (2 * a0);
  const b1 = -(1 + cw) / a0;
  const b2 = b0;
  const a1 = (-2 * cw) / a0;
  const a2 = (1 - alphaHp) / a0;

  let hpZ1L = 0;
  let hpZ2L = 0;
  let hpZ1R = 0;
  let hpZ2R = 0;

  // Warm tape 1-pole LPF
  const lpAlpha = 1 - exp((-TAU * lpfHz) / sr);
  let lpStateL = 0;
  let lpStateR = 0;

  // Wow & flutter phases
  const wowInc = (TAU * wowRateHz) / sr;
  const flutterInc = (TAU * flutterRateHz) / sr;
  let wowPhase = 0;
  let flutterPhaseL = 0;
  let flutterPhaseR = 1.1;

  // Dry-signal envelope follower for optional ducking
  const attCoeff = 1 - exp(-1 / (0.005 * sr));
  const relCoeff = 1 - exp(-1 / (0.18 * sr));
  let dryEnv = 0;

  const hasDynamicSpq = delayBeats > 0 && ctx?.spqAt !== undefined;
  let writeIdx = 0;

  for (let i = 0; i < n; i++) {
    if (hasDynamicSpq && (i & SPQ_REFRESH_MASK) === 0) {
      targetDelaySamples = resolveTargetDelaySamples(
        i,
        delayBeats,
        fallbackDelaySamples,
        maxDelaySamples,
        sr,
        opts.bpm,
        ctx,
      );
    }
    if (curDelaySamples !== targetDelaySamples) {
      curDelaySamples += (targetDelaySamples - curDelaySamples) * delaySlewAlpha;
    }

    const inL = l[i];
    const inR = r[i];

    const wowMod = wowDepthSamples * sin(wowPhase);
    const flutL = flutterDepthSamples * sin(flutterPhaseL);
    const flutR = flutterDepthSamples * sin(flutterPhaseR);

    const dL = clamp(curDelaySamples + wowMod + flutL, 1, maxTapDelay);
    const dR = clamp(curDelaySamples + wowMod * 0.94 + flutR, 1, maxTapDelay);

    const tapL = readLinearRing(bufL, mask, writeIdx, dL);
    const tapR = readLinearRing(bufR, mask, writeIdx, dR);

    // Mandatory >= 220 Hz repeat HPF
    const hpL = b0 * tapL + hpZ1L;
    hpZ1L = b1 * tapL - a1 * hpL + hpZ2L;
    hpZ2L = b2 * tapL - a2 * hpL;

    const hpR = b0 * tapR + hpZ1R;
    hpZ1R = b1 * tapR - a1 * hpR + hpZ2R;
    hpZ2R = b2 * tapR - a2 * hpR;

    // Warm tape 1-pole LPF
    lpStateL += (hpL - lpStateL) * lpAlpha;
    lpStateR += (hpR - lpStateR) * lpAlpha;

    if (pingPong) {
      const monoIn = 0.5 * (inL + inR);
      bufL[writeIdx & mask] = monoIn + lpStateR * feedback;
      bufR[writeIdx & mask] = lpStateL * feedback;
    } else {
      bufL[writeIdx & mask] = inL + lpStateL * feedback;
      bufR[writeIdx & mask] = inR + lpStateR * feedback;
    }

    let duckGain = 1.0;
    if (duckAmount > 0) {
      const absL = inL < 0 ? -inL : inL;
      const absR = inR < 0 ? -inR : inR;
      const mag = absL > absR ? absL : absR;
      dryEnv += (mag - dryEnv) * (mag > dryEnv ? attCoeff : relCoeff);
      duckGain = 1 / (1 + dryEnv * 8.0 * duckAmount);
    }

    const wetMid = 0.5 * (lpStateL + lpStateR);
    const wetSide = 0.5 * (lpStateL - lpStateR) * width;
    const wetScale = mix * duckGain;

    l[i] = inL * dry + (wetMid + wetSide) * wetScale;
    r[i] = inR * dry + (wetMid - wetSide) * wetScale;

    wowPhase += wowInc;
    if (wowPhase >= TAU) wowPhase -= TAU;
    flutterPhaseL += flutterInc;
    if (flutterPhaseL >= TAU) flutterPhaseL -= TAU;
    flutterPhaseR += flutterInc;
    if (flutterPhaseR >= TAU) flutterPhaseR -= TAU;
    writeIdx++;
  }
}

export const pingPongTapeDelayEffect: Effect & {
  readonly kind: typeof PING_PONG_TAPE_DELAY_KIND;
  process(
    l: Float64Array,
    r: Float64Array,
    spec: EffectSpec,
    ctx?: PingPongTapeDelayCtx,
  ): void;
} = {
  kind: PING_PONG_TAPE_DELAY_KIND,
  tailSamples: SAMPLE_RATE * 3,
  process(
    l: Float64Array,
    r: Float64Array,
    spec: EffectSpec,
    ctx?: PingPongTapeDelayCtx,
  ): void {
    const p = spec.params;
    applyPingPongTapeDelay(
      l,
      r,
      {
        delayBeats: p.delayBeats,
        delayMs: p.delayMs,
        bpm: p.bpm,
        feedback: p.feedback,
        mix: p.mix,
        dry: p.dry,
        hpfHz: p.hpfHz,
        lpfHz: p.lpfHz,
        wowDepthMs: p.wowDepthMs,
        wowRateHz: p.wowRateHz,
        flutterDepthMs: p.flutterDepthMs,
        flutterRateHz: p.flutterRateHz,
        width: p.width,
        duckAmount: p.duckAmount,
        pingPong: p.pingPong !== undefined ? p.pingPong >= 0.5 : undefined,
      },
      ctx,
    );
  },
};
