/** Aggregate-only acoustic comparison. Reference audio is read once and never retained in a profile. */
import { CANONICAL_SPECTRAL_BANDS as B, log, pow } from '@sakugra/contracts';
import { measureLoudnessV2, measureTruePeakDbtpV2 } from '../../../../sfx-foley/src/music/engine/master/chainV2.ts';
import { fft, hann } from '../../mcp/acousticHarshness.ts';
import { decodeWav } from '../../mcp/acousticSight.ts';

const ENERGY_BANDS = ['sub', 'low', 'body', 'snap', 'air'] as const;
const WIDTH_BANDS = ['sub', 'lowBassStereo', 'air'] as const;
const SCALARS = ['spectralTiltDbPerOctave', 'centroidHz', 'lraLu', 'spread400Db', 'plrDb', 'transientCrestDb', 'integratedLufs'] as const;
type EnergyBand = typeof ENERGY_BANDS[number];
type WidthBand = typeof WIDTH_BANDS[number];
type Scalar = typeof SCALARS[number];

export interface ReferenceAcousticProfile extends Readonly<Record<Scalar, number>> {
  readonly bandEnergyDb: Readonly<Record<EnergyBand, number>>;
  readonly sideMidDb: Readonly<Record<WidthBand, number>>;
}

export interface ReferencePcm {
  readonly left: Float32Array | Float64Array;
  readonly right?: Float32Array | Float64Array;
  readonly sampleRate: number;
}

type Dimension = Scalar | `bandEnergyDb.${EnergyBand}` | `sideMidDb.${WidthBand}`;
type Direction = 'increase' | 'decrease';

export interface ReferenceFixHint {
  readonly dimension: Dimension;
  readonly direction: Direction;
  readonly priority: number;
  readonly instruction: string;
}

export interface ReferenceDistance {
  /** Signed candidate minus reference, in each dimension's original unit. */
  readonly deltas: ReferenceAcousticProfile;
  /** RMS of the deltas scaled by their respective matching tolerances. */
  readonly distanceScore: number;
  readonly status: Readonly<Record<Dimension, 'match' | 'low' | 'high'>>;
  readonly fixHints: readonly ReferenceFixHint[];
}

const db = (power: number): number => 10 * log(power) / log(10);
const square = (value: number): number => value * value;
const ratioDb = (numerator: number, denominator: number): number =>
  db((numerator + 1e-30) / (denominator + 1e-30));

function aggregateSpectrum(left: ReferencePcm['left'], right: ReferencePcm['left'], sampleRate: number) {
  const size = 8192;
  const window = hann(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const mid = new Float64Array(size / 2 + 1);
  const side = new Float64Array(mid.length);
  for (let start = 0; start < left.length; start += size / 2) {
    for (let i = 0; i < size; i++) {
      const l = left[start + i] ?? 0;
      const r = right[start + i] ?? 0;
      re[i] = (l + r) * 0.5 * window[i];
      im[i] = (l - r) * 0.5 * window[i];
    }
    fft(re, im);
    for (let i = 0; i < mid.length; i++) {
      const mirror = (size - i) % size;
      mid[i] += (square(re[i] + re[mirror]) + square(im[i] - im[mirror])) * 0.25;
      side[i] += (square(re[i] - re[mirror]) + square(im[i] + im[mirror])) * 0.25;
    }
    if (start + size >= left.length) break;
  }
  const hzPerBin = sampleRate / size;
  const energyIn = (bins: Float64Array, low: number, high: number): number => {
    const end = Math.min(bins.length, Math.ceil(high / hzPerBin));
    let sum = 0;
    for (let k = Math.ceil(low / hzPerBin); k < end; k++) sum += bins[k];
    return sum;
  };
  const totalIn = (low: number, high: number): number => energyIn(mid, low, high) + energyIn(side, low, high);
  const total = totalIn(...B.full);
  let weighted = 0;
  for (let k = Math.ceil(B.full[0] / hzPerBin); k < mid.length && k * hzPerBin < B.full[1]; k++) {
    weighted += k * hzPerBin * (mid[k] + side[k]);
  }
  const level = (low: number, high: number): number => db(Math.max(1e-9, total ? totalIn(low, high) / total : 0));
  const width = (range: readonly [number, number]): number => {
    const m = energyIn(mid, ...range);
    const s = energyIn(side, ...range);
    return m + s > total * 1e-9 ? Math.max(-90, Math.min(90, ratioDb(s, m))) : -90;
  };

  // Fit one level per exact one-third-octave band. Partial bands at the edges are excluded.
  const octave = pow(2, 1 / 3);
  let n = 0, sumX = 0, sumY = 0, sumXX = 0, sumXY = 0;
  for (let low = B.full[0]; low * octave <= Math.min(B.full[1], sampleRate / 2); low *= octave) {
    const high = low * octave;
    if (Math.ceil(low / hzPerBin) >= Math.ceil(high / hzPerBin)) continue;
    const x = log(low / B.full[0]) / log(2);
    const y = level(low, high);
    n++;
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
  }
  return {
    spectralTiltDbPerOctave: n >= 2 && total > 0 ? (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX) : 0,
    bandEnergyDb: { sub: level(...B.sub), low: level(...B.low), body: level(...B.body), snap: level(...B.snap), air: level(...B.air) },
    centroidHz: total ? weighted / total : 0,
    sideMidDb: { sub: width(B.sub), lowBassStereo: width(B.lowBassStereo), air: width(B.air) },
  };
}

function transientCrest(left: ReferencePcm['left'], right: ReferencePcm['left'], sr: number): number {
  const short = Math.max(1, Math.round(sr * 0.005));
  const long = 10 * short;
  const hop = Math.max(1, Math.round(sr * 0.001));
  const prefix = new Float64Array(left.length + 1);
  for (let i = 0; i < left.length; i++) prefix[i + 1] = prefix[i] + (square(left[i]) + square(right[i])) * 0.5;
  let maxCrest = 0;
  for (let center = Math.floor(long / 2); center <= left.length - Math.ceil(long / 2); center += hop) {
    const start = center - Math.floor(long / 2);
    const shortStart = center - Math.floor(short / 2);
    const shortEnergy = (prefix[shortStart + short] - prefix[shortStart]) / short;
    const longEnergy = (prefix[start + long] - prefix[start]) / long;
    if (shortEnergy > 1e-8) maxCrest = Math.max(maxCrest, ratioDb(shortEnergy, longEnergy));
  }
  return maxCrest;
}

/** Extract finite spectral, stereo, and dynamics scalars from RIFF/WAVE bytes or PCM. */
export function extractReferenceProfile(audio: Uint8Array | ReferencePcm): ReferenceAcousticProfile {
  const { left, right = left, sampleRate } = audio instanceof Uint8Array ? decodeWav(audio) : audio;
  if (!left.length || left.length !== right.length || !Number.isInteger(sampleRate) || sampleRate < 1000) {
    throw new Error('Reference profile requires non-empty aligned PCM at a valid sample rate');
  }
  if (left.some((v) => !Number.isFinite(v)) || right.some((v) => !Number.isFinite(v))) {
    throw new Error('Reference PCM contains non-finite samples');
  }
  const loudness = measureLoudnessV2(left, right, sampleRate);
  const peak = Math.max(-120, measureTruePeakDbtpV2(left, right));
  return {
    ...aggregateSpectrum(left, right, sampleRate),
    lraLu: loudness.lraLu,
    spread400Db: loudness.spread400Db,
    plrDb: peak - loudness.lufsI,
    transientCrestDb: transientCrest(left, right, sampleRate),
    integratedLufs: loudness.lufsI,
  };
}

const tolerance: Readonly<Record<Dimension, number>> = {
  spectralTiltDbPerOctave: 1.5, centroidHz: 300,
  'bandEnergyDb.sub': 3, 'bandEnergyDb.low': 3, 'bandEnergyDb.body': 3, 'bandEnergyDb.snap': 3, 'bandEnergyDb.air': 3,
  'sideMidDb.sub': 4, 'sideMidDb.lowBassStereo': 4, 'sideMidDb.air': 4,
  lraLu: 2, spread400Db: 2, plrDb: 2, transientCrestDb: 2, integratedLufs: 1,
};

const instructions: Readonly<Record<Dimension, readonly [increase: string, decrease: string]>> = {
  spectralTiltDbPerOctave: ['Open the arp low-pass cutoff.', 'Lower the arp low-pass cutoff.'],
  centroidHz: ['Brighten the lead or arp filter.', 'Soften the lead or arp filter.'],
  'bandEnergyDb.sub': ['Raise the mono sub level.', 'Trim the sub level.'],
  'bandEnergyDb.low': ['Raise the low-bass shelf.', 'Reduce low-bass buildup with a low shelf.'],
  'bandEnergyDb.body': ['Raise the body band on the main synth bus.', 'Trim the body band on the main synth bus.'],
  'bandEnergyDb.snap': ['Increase OTT depth on the upper mids.', 'Back off OTT depth on the upper mids.'],
  'bandEnergyDb.air': ['Raise a high shelf on the synth or reverb bus.', 'Ease the high shelf on the synth or reverb bus.'],
  'sideMidDb.sub': ['Check the mono sub crossover and widen only above it.', 'Trim sub stereo width with a mono crossover.'],
  'sideMidDb.lowBassStereo': ['Widen the upper bass above the mono sub.', 'Narrow the low-bass stereo bus.'],
  'sideMidDb.air': ['Widen the lead unison or high-passed reverb.', 'Narrow the lead unison or high-passed reverb.'],
  lraLu: ['Increase the level contrast between sections.', 'Reduce the level contrast between sections.'],
  spread400Db: ['Deepen the sidechain pump.', 'Reduce the sidechain pump depth.'],
  plrDb: ['Reduce limiter drive to give peaks more room.', 'Ease peak levels with controlled bus compression.'],
  transientCrestDb: ['Slow the compressor attack to retain dry transients.', 'Shorten the compressor attack to soften transients.'],
  integratedLufs: ['Raise the mastering loudness target within the true-peak ceiling.', 'Lower the mastering loudness target.'],
};

function numberFields<K extends string>(input: unknown, keys: readonly K[]): Record<K, number> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid referenceProfile object');
  const fields = input as Record<string, unknown>;
  return Object.fromEntries(keys.map((key) => {
    const value = fields[key];
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`referenceProfile.${key} must be a finite number`);
    return [key, value];
  })) as Record<K, number>;
}

export function parseReferenceProfile(input: unknown): ReferenceAcousticProfile {
  const scalars = numberFields(input, SCALARS);
  const profile = input as Record<string, unknown>;
  return { ...scalars, bandEnergyDb: numberFields(profile.bandEnergyDb, ENERGY_BANDS), sideMidDb: numberFields(profile.sideMidDb, WIDTH_BANDS) };
}

const numberProperties = (keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, { type: 'number' }]));
export const REFERENCE_PROFILE_SCHEMA = {
  type: 'object',
  required: [...SCALARS, 'bandEnergyDb', 'sideMidDb'],
  additionalProperties: false,
  properties: {
    ...numberProperties(SCALARS),
    bandEnergyDb: { type: 'object', required: [...ENERGY_BANDS], additionalProperties: false, properties: numberProperties(ENERGY_BANDS) },
    sideMidDb: { type: 'object', required: [...WIDTH_BANDS], additionalProperties: false, properties: numberProperties(WIDTH_BANDS) },
  },
} as const;

/** Compare aggregates and rank corrections by how far each dimension exceeds its tolerance. */
export function computeReferenceDistance(candidate: ReferenceAcousticProfile, reference: ReferenceAcousticProfile): ReferenceDistance {
  const status = {} as Record<Dimension, 'match' | 'low' | 'high'>;
  const fixHints: ReferenceFixHint[] = [];
  let sumSquares = 0;
  let count = 0;
  const delta = (dimension: Dimension, actual: number, target: number): number => {
    const d = actual - target;
    const priority = Math.abs(d) / tolerance[dimension];
    status[dimension] = priority <= 1 ? 'match' : d < 0 ? 'low' : 'high';
    if (priority > 1) {
      const direction = d < 0 ? 'increase' : 'decrease';
      fixHints.push({ dimension, direction, priority, instruction: instructions[dimension][d < 0 ? 0 : 1] });
    }
    sumSquares += priority * priority;
    count++;
    return d;
  };

  const deltas: ReferenceAcousticProfile = {
    ...Object.fromEntries(SCALARS.map((key) => [key, delta(key, candidate[key], reference[key])])) as Record<Scalar, number>,
    bandEnergyDb: Object.fromEntries(ENERGY_BANDS.map((key) =>
      [key, delta(`bandEnergyDb.${key}`, candidate.bandEnergyDb[key], reference.bandEnergyDb[key])])) as Record<EnergyBand, number>,
    sideMidDb: Object.fromEntries(WIDTH_BANDS.map((key) =>
      [key, delta(`sideMidDb.${key}`, candidate.sideMidDb[key], reference.sideMidDb[key])])) as Record<WidthBand, number>,
  };
  fixHints.sort((a, b) => b.priority - a.priority);
  return { deltas, distanceScore: Math.sqrt(sumSquares / count), status, fixHints };
}
