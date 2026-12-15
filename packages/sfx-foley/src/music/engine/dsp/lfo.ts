/**
 * Deterministic LFO & MSEG modulation generator in Float64 (`lfo.ts`).
 *
 * Implements the frozen `LfoSpec` contract from `@sakugra/contracts` across all 8 shapes
 * (`sine`, `triangle`, `saw`, `saw_up`, `saw_down`, `square`, `s_and_h`, `mseg`), supporting
 * free-running Hz or tempo-synced beats via `spq`, optional one-pole smoothing, and deterministic
 * `Xoshiro128` sample-and-hold.
 */
import {
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
  evalMseg,
  exp,
  sin,
  type LfoShape,
  type LfoSpec,
  type MsegPoint,
} from '@sakugra/contracts';

export interface LfoState {
  phase: number;
  smoothed: number;
  initialized: boolean;
  shValue: number;
  rng: Xoshiro128;
  readonly spec: LfoSpec;
  readonly smoothCoeff: number;
}

/** Evaluate a stateless LFO waveform in `[-1..1]` at phase `p` in `[0..1)`. */
export function evalLfoShape(
  shape: LfoShape,
  phase01: number,
  shValue = 0,
  mseg?: readonly MsegPoint[],
): number {
  const p = phase01 - Math.floor(phase01);
  if (shape === 'sine') return sin(TAU * p);
  if (shape === 'triangle') {
    return p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
  }
  if (shape === 'saw' || shape === 'saw_up') return 2 * p - 1;
  if (shape === 'saw_down') return 1 - 2 * p;
  if (shape === 'square') return p < 0.5 ? 1 : -1;
  if (shape === 's_and_h') return shValue;
  // mseg: evalMseg returns value in [0..1] or [-1..1]; treat as native value clamped to [-1..1]
  if (mseg && mseg.length > 0) {
    return clamp(evalMseg(mseg, p), -1, 1);
  }
  return sin(TAU * p);
}

/** Create deterministic LFO state from an `LfoSpec` and integer voice seed. */
export function createLfoState(spec: LfoSpec, voiceSeed: number, sr = SAMPLE_RATE): LfoState {
  const baseSeed = ((voiceSeed ^ ((spec.seed ?? 0x9e3779b9) | 0)) >>> 0) || 1;
  const rng = new Xoshiro128(baseSeed);
  const initPhase = ((spec.phase ?? 0) % 1 + 1) % 1;
  const shValue = rng.nextFloat() * 2 - 1;
  const smoothMs = Math.max(0, spec.smoothMs ?? 0);
  const smoothCoeff = smoothMs > 0 ? 1 - exp(-1 / Math.max(1, (smoothMs * 0.001) * sr)) : 1;
  return {
    phase: initPhase,
    smoothed: 0,
    initialized: false,
    shValue,
    rng,
    spec,
    smoothCoeff,
  };
}

export function isTempoSyncedLfo(spec: LfoSpec): boolean {
  return spec.sync === 'tempo' || (spec.sync !== 'free' && spec.syncBeats !== undefined);
}

/**
 * Advance LFO by one sample and return its value (`[-1..1]` if bipolar, `[0..1]` if unipolar).
 *
 * @param st Mutable LFO state
 * @param sr Sample rate in Hz
 * @param spqSamples Samples per quarter note at current position (default `24000` = 120 BPM @ 48 kHz)
 * @param absSample Optional absolute sample index used when `spec.retrigger === false`
 * @param quartersAtSample Optional integrated tempo-map position for a continuous tempo-synced LFO
 */
export function stepLfo(
  st: LfoState,
  sr = SAMPLE_RATE,
  spqSamples = 24000,
  absSample = 0,
  quartersAtSample?: number,
): number {
  const spec = st.spec;
  const isTempoSync = isTempoSyncedLfo(spec);
  const beats = Math.max(1e-4, spec.syncBeats ?? 1);
  let inc: number;
  if (isTempoSync) {
    const cycleSamples = Math.max(1, beats * Math.max(1, spqSamples));
    inc = 1 / cycleSamples;
  } else {
    const hz = clamp(spec.rateHz ?? 1, 0, sr * 0.25);
    inc = hz / sr;
  }

  let phaseNow = st.phase;
  if (spec.retrigger === false && absSample >= 0) {
    const cycles = isTempoSync && quartersAtSample !== undefined ? quartersAtSample / beats : absSample * inc;
    const freePhase = cycles + (spec.phase ?? 0);
    const prevCycle = Math.floor(st.phase);
    const nextCycle = Math.floor(freePhase);
    if (nextCycle !== prevCycle && spec.shape === 's_and_h') {
      st.shValue = st.rng.nextFloat() * 2 - 1;
    }
    st.phase = freePhase;
    phaseNow = freePhase - nextCycle;
  } else {
    phaseNow = st.phase;
    const nextPhase = st.phase + inc;
    if (nextPhase >= 1) {
      st.phase = nextPhase - Math.floor(nextPhase);
      if (spec.shape === 's_and_h') {
        st.shValue = st.rng.nextFloat() * 2 - 1;
      }
    } else {
      st.phase = nextPhase;
    }
  }

  let raw = evalLfoShape(spec.shape, phaseNow, st.shValue, spec.mseg);
  const bipolar = spec.bipolar !== false;
  if (!bipolar) {
    // If MSEG points are already in [0..1], keep them; otherwise remap [-1..1] -> [0..1]
    raw = spec.shape === 'mseg' && spec.mseg && spec.mseg.length > 0 ? clamp01(raw) : 0.5 * (raw + 1);
  }

  if (st.smoothCoeff >= 1 || !st.initialized) {
    st.smoothed = raw;
    st.initialized = true;
    return raw;
  }
  st.smoothed += (raw - st.smoothed) * st.smoothCoeff;
  return st.smoothed;
}
