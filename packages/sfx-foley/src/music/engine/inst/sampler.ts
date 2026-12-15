/**
 * Deterministic Float64 Multisample Instrument (`sampler.ts`).
 *
 * Implements `Instrument<SamplerPatch>` (`kind: 'sampler'`, `version: 1`) in pure `detMath`
 * Float64 arithmetic:
 *  - Selects compiled SFZ region by MIDI key and velocity
 *  - Enforces strict `+-300 cents` pitch-shift clamp (`pow(2, clamp(cents, -300, 300) / 1200)`)
 *  - Plays mono or stereo Float64 sample buffers via 4-point Catmull-Rom cubic Hermite interpolation
 *  - Supports equal-power loop crossfading for `loop_continuous` (and `loop_sustain`) regions
 *  - Shapes dynamics with a smooth raised-cosine attack and exponential decay/release ADSR envelope
 */
import {
  NOTE_ART_CODE,
  PI,
  SAMPLE_RATE,
  clamp,
  cos,
  exp,
  pow,
  sin,
  type CompiledNote,
  type Instrument,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';

export const SAMPLER_MAX_PITCH_SHIFT_CENTS = 300;

export type SamplerLoopMode = 'no_loop' | 'one_shot' | 'loop_continuous' | 'loop_sustain';

export type SamplerAudioBuffer =
  | Float64Array
  | {
      readonly l: Float64Array;
      readonly r?: Float64Array;
      readonly sampleRate?: number;
    };

export interface SamplerRegion {
  /** Sample lookup key matching `patch.sampleBuffers[region.sample]` (matches `CompiledSfzRegion.sample`). */
  readonly sample: string;
  /** Optional inline sample buffer override when not using `patch.sampleBuffers`. */
  readonly buffer?: SamplerAudioBuffer;
  readonly lokey: number;
  readonly hikey: number;
  readonly pitch_keycenter: number;
  readonly lovel: number;
  readonly hivel: number;
  /** Fine tuning offset in cents (default `0`). */
  readonly tune?: number;
  /** Region gain offset in dB (default `0`). */
  readonly volume?: number;
  /** SFZ stereo pan in `[-100, 100]` (default `0`). */
  readonly pan?: number;
  /** Envelope attack time in seconds (default `0.002`). */
  readonly ampeg_attack?: number;
  /** Envelope decay time in seconds (default `0`). */
  readonly ampeg_decay?: number;
  /** Envelope sustain level in percent `0..100` (default `100`). */
  readonly ampeg_sustain?: number;
  /** Envelope release time in seconds (default `0.15`). */
  readonly ampeg_release?: number;
  readonly loop_mode?: SamplerLoopMode;
  readonly loop_start?: number;
  readonly loop_end?: number;
  /** Crossfade window in samples near `loop_end` (default `256`, clamped to `<= loopLen / 4`). */
  readonly loop_crossfade_samples?: number;
  readonly offset?: number;
  readonly end?: number;
}

export interface SamplerPatch {
  readonly regions: readonly SamplerRegion[];
  readonly sampleBuffers?: Readonly<Record<string, SamplerAudioBuffer>>;
  readonly gain?: number;
  /** Patch-level stereo pan offset in `[-1, 1]` (default `0`). */
  readonly pan?: number;
  /** Maximum rendered voice length in seconds (default `8.0`). */
  readonly maxTailSec?: number;
}

interface ResolvedChannels {
  readonly l: Float64Array;
  readonly r: Float64Array;
  readonly isStereo: boolean;
  readonly sampleRate: number;
}

function resolveRegionChannels(
  region: SamplerRegion,
  patch: Readonly<SamplerPatch>,
  fallbackSr: number,
): ResolvedChannels | null {
  const raw = region.buffer ?? patch.sampleBuffers?.[region.sample];
  if (!raw) return null;
  if (raw instanceof Float64Array) {
    if (raw.length === 0) return null;
    return { l: raw, r: raw, isStereo: false, sampleRate: fallbackSr };
  }
  if (raw.l.length === 0) return null;
  const hasR = raw.r !== undefined && raw.r.length === raw.l.length;
  return {
    l: raw.l,
    r: hasR ? raw.r! : raw.l,
    isStereo: hasR,
    sampleRate: raw.sampleRate && raw.sampleRate > 0 ? raw.sampleRate : fallbackSr,
  };
}

/** Deterministic region selector by MIDI key and velocity. */
export function selectSamplerRegion(
  regions: readonly SamplerRegion[],
  midiCents: number,
  velocity: number,
): SamplerRegion | null {
  const key = Math.round(midiCents / 100);
  const vel = clamp(Math.round(velocity), 0, 127);

  let best: SamplerRegion | null = null;
  let bestKeyDist = Infinity;
  let bestKeySpan = Infinity;
  let bestVelSpan = Infinity;

  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    if (key < r.lokey || key > r.hikey) continue;
    if (vel < r.lovel || vel > r.hivel) continue;

    const keyDist = Math.abs(midiCents - r.pitch_keycenter * 100);
    const keySpan = r.hikey - r.lokey;
    const velSpan = r.hivel - r.lovel;

    if (
      best === null ||
      keyDist < bestKeyDist ||
      (keyDist === bestKeyDist && keySpan < bestKeySpan) ||
      (keyDist === bestKeyDist && keySpan === bestKeySpan && velSpan < bestVelSpan)
    ) {
      best = r;
      bestKeyDist = keyDist;
      bestKeySpan = keySpan;
      bestVelSpan = velSpan;
    }
  }
  return best;
}

/** 4-point Catmull-Rom cubic Hermite interpolation at fractional sample index `pos`. */
function sampleCatmullRom(buf: Float64Array, pos: number, minIdx: number, maxIdx: number): number {
  const i1 = Math.floor(pos);
  const t = pos - i1;
  const i0 = i1 - 1 < minIdx ? minIdx : i1 - 1 > maxIdx ? maxIdx : i1 - 1;
  const i1c = i1 < minIdx ? minIdx : i1 > maxIdx ? maxIdx : i1;
  const i2 = i1 + 1 < minIdx ? minIdx : i1 + 1 > maxIdx ? maxIdx : i1 + 1;
  const i3 = i1 + 2 < minIdx ? minIdx : i1 + 2 > maxIdx ? maxIdx : i1 + 2;

  const y0 = buf[i0];
  const y1 = buf[i1c];
  const y2 = buf[i2];
  const y3 = buf[i3];

  const a0 = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
  const a1 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
  const a2 = -0.5 * y0 + 0.5 * y2;
  const a3 = y1;
  return ((a0 * t + a1) * t + a2) * t + a3;
}

function renderSamplerNote(
  note: CompiledNote,
  patch: Readonly<SamplerPatch>,
  ctx: NoteCtx,
): Voice {
  const sr = ctx.sampleRate || SAMPLE_RATE;
  const vel01 = clamp(note.velocity, 0, 127) / 127;
  if (vel01 <= 0 || !patch.regions || patch.regions.length === 0) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const region = selectSamplerRegion(patch.regions, note.midiCents, note.velocity);
  if (!region) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const channels = resolveRegionChannels(region, patch, sr);
  if (!channels) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  const srcLen = channels.l.length;
  const startOffset = clamp(Math.floor(region.offset ?? 0), 0, srcLen - 1);
  const rawEnd = region.end !== undefined ? Math.floor(region.end) : srcLen - 1;
  const endIdx = clamp(rawEnd, startOffset, srcLen - 1);
  if (endIdx <= startOffset) {
    return { start: note.start, l: new Float64Array(1), r: new Float64Array(1) };
  }

  // Strict +-300 cents anti-impersonation pitch-ratio clamp.
  const rawCents = note.midiCents - region.pitch_keycenter * 100 + (region.tune ?? 0);
  const clampedCents = clamp(rawCents, -SAMPLER_MAX_PITCH_SHIFT_CENTS, SAMPLER_MAX_PITCH_SHIFT_CENTS);
  const pitchRatio = pow(2, clampedCents / 1200) * (channels.sampleRate / sr);

  const loopMode: SamplerLoopMode = region.loop_mode ?? 'no_loop';
  const rawLoopStart = region.loop_start !== undefined ? Math.floor(region.loop_start) : startOffset;
  const rawLoopEnd = region.loop_end !== undefined ? Math.floor(region.loop_end) : endIdx;
  const canLoop =
    (loopMode === 'loop_continuous' || loopMode === 'loop_sustain') &&
    rawLoopStart >= startOffset &&
    rawLoopEnd > rawLoopStart + 1 &&
    rawLoopEnd <= endIdx;
  const loopStart = canLoop ? rawLoopStart : startOffset;
  const loopEnd = canLoop ? rawLoopEnd : endIdx;
  const loopLen = canLoop ? loopEnd - loopStart : 0;
  const xfadeSamples = canLoop
    ? clamp(Math.floor(region.loop_crossfade_samples ?? 256), 0, Math.floor(loopLen / 4))
    : 0;
  const xfadeStart = loopEnd - xfadeSamples;

  const artGain =
    note.art === NOTE_ART_CODE.accent
      ? 1.2
      : note.art === NOTE_ART_CODE.ghost
        ? 0.5
        : 1.0;
  const artReleaseScale = note.art === NOTE_ART_CODE.staccato ? 0.45 : 1.0;

  const attackSec = Math.max(0.0005, region.ampeg_attack ?? 0.002);
  const decaySec = Math.max(0, region.ampeg_decay ?? 0);
  const sustainLevel = clamp((region.ampeg_sustain ?? 100) / 100, 0, 1);
  const releaseSec = Math.max(0.002, (region.ampeg_release ?? 0.15) * artReleaseScale);
  const maxTailSamples = Math.max(1, Math.round(Math.max(0.05, patch.maxTailSec ?? 8.0) * sr));

  const attackSamples = Math.max(1, Math.round(attackSec * sr));
  const decaySamples = Math.max(0, Math.round(decaySec * sr));
  const releaseSamples = Math.max(1, Math.round(releaseSec * sr));

  const noteSamples = Math.max(1, note.end - note.start);
  const oneShotSamples = Math.max(1, Math.ceil((endIdx - startOffset) / Math.max(1e-6, pitchRatio)));
  const desiredLen =
    loopMode === 'one_shot'
      ? oneShotSamples
      : loopMode === 'loop_continuous'
        ? noteSamples + releaseSamples
        : Math.min(noteSamples + releaseSamples, oneShotSamples);
  const totalLen = clamp(desiredLen, 1, maxTailSamples);

  const l = new Float64Array(totalLen);
  const r = new Float64Array(totalLen);

  // Region dB volume, velocity, articulation, and constant-power stereo pan.
  const regionVolGain = pow(10, clamp(region.volume ?? 0, -60, 24) / 20);
  const baseGain = (patch.gain ?? 1.0) * regionVolGain * vel01 * artGain;
  const combinedPan = clamp((patch.pan ?? 0) + clamp(region.pan ?? 0, -100, 100) / 100, -1, 1);
  const panAngle = (combinedPan + 1) * 0.25 * PI;
  const panL = cos(panAngle) * 1.4142135623730951;
  const panR = sin(panAngle) * 1.4142135623730951;
  const gL = baseGain * panL;
  const gR = baseGain * panR;

  const srcL = channels.l;
  const srcR = channels.r;
  const isStereo = channels.isStereo;
  const fadeOutSamples = Math.min(32, Math.floor(totalLen / 4));
  const fadeOutStart = totalLen - fadeOutSamples;

  let pos = startOffset;
  let env = 0;
  let releaseStartEnv = sustainLevel;
  let enteredRelease = false;

  for (let i = 0; i < totalLen; i++) {
    const inGate = loopMode === 'one_shot' || i < noteSamples;
    const loopActive =
      canLoop && (loopMode === 'loop_continuous' || (loopMode === 'loop_sustain' && inGate));

    if (loopActive) {
      if (pos >= loopEnd) {
        const overflow = pos - loopStart;
        pos = loopStart + (overflow - Math.floor(overflow / loopLen) * loopLen);
      }
    } else if (pos > endIdx) {
      break;
    }

    // Evaluate ADSR envelope smoothly in Float64.
    if (inGate) {
      if (i < attackSamples) {
        env = 0.5 * (1 - cos((PI * i) / attackSamples));
      } else if (decaySamples > 0) {
        const dIdx = i - attackSamples;
        env = sustainLevel + (1 - sustainLevel) * exp((-4.605170185988091 * dIdx) / decaySamples);
      } else {
        env = sustainLevel;
      }
      releaseStartEnv = env;
    } else {
      if (!enteredRelease) {
        enteredRelease = true;
      }
      const rIdx = i - noteSamples;
      env = releaseStartEnv * exp((-6.907755278982137 * rIdx) / releaseSamples);
    }

    if (i >= fadeOutStart && fadeOutSamples > 0) {
      env *= (totalLen - i) / fadeOutSamples;
    }

    // 4-point Catmull-Rom cubic Hermite sample read with optional equal-power loop crossfade.
    let sL = sampleCatmullRom(srcL, pos, startOffset, endIdx);
    let sR = isStereo ? sampleCatmullRom(srcR, pos, startOffset, endIdx) : sL;

    if (loopActive && xfadeSamples > 0 && pos >= xfadeStart && pos < loopEnd) {
      const u = (pos - xfadeStart) / xfadeSamples;
      const wOut = cos(0.5 * PI * u);
      const wIn = sin(0.5 * PI * u);
      const prePos = loopStart - xfadeSamples + (pos - xfadeStart);
      const altPos = prePos >= startOffset ? prePos : loopStart + (pos - xfadeStart);
      const altL = sampleCatmullRom(srcL, altPos, startOffset, endIdx);
      const altR = isStereo ? sampleCatmullRom(srcR, altPos, startOffset, endIdx) : altL;
      sL = sL * wOut + altL * wIn;
      sR = sR * wOut + altR * wIn;
    }

    l[i] = sL * env * gL;
    r[i] = sR * env * gR;
    pos += pitchRatio;
  }

  return { start: note.start, l, r };
}

export const samplerInstrument: Instrument<SamplerPatch> = {
  kind: 'sampler',
  version: 1,
  renderNote: renderSamplerNote,
};
