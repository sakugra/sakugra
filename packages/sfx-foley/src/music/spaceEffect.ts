/**
 * True-stereo convolution space effect in Float64 (`spaceEffect.ts`).
 *
 * Adapts `applyStereoSpaceReverb` / `getAcousticSpaceIr` (`tight_chronograph_booth`,
 * `blasted_rock_tunnel`, `open_mountain_ridge`, `vast_sanctuary`) plus `small_stone_chamber`
 * as an `Effect` for the `verb` bus, enforcing a 200 Hz 2nd-order wet high-pass filter
 * (satisfying both Law S2 and S4).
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
  type AcousticSpace,
  type Effect,
  type EffectSpec,
} from '@sakugra/contracts';
import {
  getAcousticSpaceIr,
  trueStereoReverbWet,
  type StereoImpulseResponse,
} from '../convolutionReverb.ts';

export type SpaceEffectName = AcousticSpace | 'small_stone_chamber';

export const SPACE_NAMES: readonly SpaceEffectName[] = [
  'tight_chronograph_booth',
  'blasted_rock_tunnel',
  'open_mountain_ridge',
  'vast_sanctuary',
  'small_stone_chamber',
] as const;

export const SPACE_CODE: Readonly<Record<SpaceEffectName, number>> = {
  tight_chronograph_booth: 0,
  blasted_rock_tunnel: 1,
  open_mountain_ridge: 2,
  vast_sanctuary: 3,
  small_stone_chamber: 4,
};

const WET_HPF_HZ = 200;
const stoneChamberCache = new Map<string, StereoImpulseResponse>();

function highPass200Float64InPlace(x: Float64Array, n: number, sr: number): void {
  const w0 = (2 * PI * WET_HPF_HZ) / sr;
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
  for (let i = 0; i < n; i++) {
    const v = x[i];
    const y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y;
    x[i] = y;
  }
}

function highPass200Float32InPlace(x: Float32Array, sr: number): void {
  const w0 = (2 * PI * WET_HPF_HZ) / sr;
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
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y;
    x[i] = y;
  }
}

function getSmallStoneChamberIr(sr: number, preDelayMs: number): StereoImpulseResponse {
  const pre = Math.max(0, preDelayMs);
  const key = `${sr}@${pre}`;
  const cached = stoneChamberCache.get(key);
  if (cached) return cached;

  const preSamples = Math.floor((pre / 1000) * sr);
  const bodySamples = Math.max(1024, Math.round(0.32 * sr));
  const len = preSamples + bodySamples;
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  const rng = new Xoshiro128(40991);

  const aLo = 1 - exp((-TAU * 500) / sr);
  const aHi = 1 - exp((-TAU * 4000) / sr);
  const dLo = exp(-6.907755 / (0.3 * sr));
  const dMid = exp(-6.907755 / (0.2 * sr));
  const dHi = exp(-6.907755 / (0.1 * sr));

  let loL = 0;
  let lp4L = 0;
  let loR = 0;
  let lp4R = 0;
  let gLo = 1;
  let gMid = 1;
  let gHi = 1;

  for (let i = preSamples; i < len; i++) {
    const xL = rng.nextFloat() * 2 - 1;
    const xR = rng.nextFloat() * 2 - 1;
    loL += (xL - loL) * aLo;
    lp4L += (xL - lp4L) * aHi;
    loR += (xR - loR) * aLo;
    lp4R += (xR - lp4R) * aHi;

    const fade = i > len - 960 ? (len - i) / 960 : 1;
    const atk = Math.min(1, (i - preSamples) / 48);
    left[i] = (loL * gLo * 1.4 + (lp4L - loL) * gMid + (xL - lp4L) * gHi * 0.8) * fade * atk;
    right[i] = (loR * gLo * 1.4 + (lp4R - loR) * gMid + (xR - lp4R) * gHi * 0.8) * fade * atk;
    gLo *= dLo;
    gMid *= dMid;
    gHi *= dHi;
  }

  for (let e = 0; e < 6; e++) {
    const atL = Math.min(len - 1, preSamples + Math.round((0.007 + 0.034 * rng.nextFloat()) * sr));
    const atR = Math.min(len - 1, preSamples + Math.round((0.007 + 0.034 * rng.nextFloat()) * sr));
    const amp = 0.85 - e * 0.1;
    left[atL] += (e % 2 === 0 ? 1 : -1) * amp;
    right[atR] += (e % 2 === 0 ? -1 : 1) * amp;
  }

  highPass200Float32InPlace(left, sr);
  highPass200Float32InPlace(right, sr);

  let energy = 0;
  for (let i = 0; i < len; i++) energy += left[i] * left[i] + right[i] * right[i];
  const norm = energy > 1e-9 ? 1 / Math.sqrt(energy * 0.5) : 1;
  for (let i = 0; i < len; i++) {
    left[i] *= norm;
    right[i] *= norm;
  }

  const ir: StereoImpulseResponse = {
    space: 'tight_chronograph_booth',
    sampleRate: sr,
    rt60Sec: 0.3,
    wetMix: 0.28,
    left,
    right,
  };
  stoneChamberCache.set(key, ir);
  return ir;
}

function resolveSpaceName(defaultSpace: SpaceEffectName, spec: EffectSpec): SpaceEffectName {
  const code = spec.params.spaceCode;
  if (code !== undefined) {
    const idx = clamp(Math.round(code), 0, SPACE_NAMES.length - 1);
    return SPACE_NAMES[idx];
  }
  const suffix = spec.kind.includes(':') ? spec.kind.split(':')[1] : '';
  if ((SPACE_NAMES as readonly string[]).includes(suffix)) {
    return suffix as SpaceEffectName;
  }
  return defaultSpace;
}

export function createSpaceEffect(defaultSpace: SpaceEffectName = 'vast_sanctuary'): Effect {
  const sr = SAMPLE_RATE;
  return {
    tailSamples: Math.round(2.0 * sr),
    process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
      const n = Math.min(l.length, r.length);
      if (n === 0) return;

      const space = resolveSpaceName(defaultSpace, spec);
      const preDelayMs = clamp(spec.params.preDelayMs ?? (space === 'small_stone_chamber' ? 28 : 35), 0, 120);
      const ir =
        space === 'small_stone_chamber'
          ? getSmallStoneChamberIr(sr, preDelayMs)
          : getAcousticSpaceIr(space, sr, preDelayMs);

      const wet = clamp01(spec.params.wet ?? 1.0);
      const dry = clamp01(spec.params.dry ?? (wet >= 0.999 ? 0 : 1 - wet * 0.35));

      const dryL32 = new Float32Array(n);
      const dryR32 = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        dryL32[i] = l[i];
        dryR32[i] = r[i];
      }

      const conv = trueStereoReverbWet(dryL32, dryR32, ir);
      const wetL = new Float64Array(n);
      const wetR = new Float64Array(n);
      const copyLen = Math.min(n, conv.left.length);
      for (let i = 0; i < copyLen; i++) {
        wetL[i] = conv.left[i];
        wetR[i] = conv.right[i];
      }

      // Enforce 200 Hz wet HPF on the Float64 wet output (S2 + S4)
      highPass200Float64InPlace(wetL, n, sr);
      highPass200Float64InPlace(wetR, n, sr);

      for (let i = 0; i < n; i++) {
        l[i] = l[i] * dry + wetL[i] * wet;
        r[i] = r[i] * dry + wetR[i] * wet;
      }
    },
  };
}

export const spaceEffect: Effect = createSpaceEffect('vast_sanctuary');
