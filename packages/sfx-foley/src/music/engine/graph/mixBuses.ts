/**
 * Deterministic Float64 bus mixing, stem conditioning, section gain, and vacuum gating (`mixBuses.ts`).
 */
import {
  BUS_IDS,
  PI,
  SAMPLE_RATE,
  SQRT2,
  clamp,
  cos,
  pow,
  sin,
  type Bus,
  type BusId,
  type Effect,
  type MixPlan,
  type MixPlanDuck,
  type MixPlanStem,
} from '@sakugra/contracts';
import { applyPlanDuck } from '../fx/planDuck.ts';
import { applyAdaaSoftClipInPlace } from '../fx/adaa.ts';

export interface MixBusesOptions {
  /** Optional buffers injected into buses after bus inserts/ducks/sends and before section/vacuum envelopes. */
  readonly postBusInjects?: Partial<Record<BusId, StereoFloat64Buffer>>;
  /** Optional section gain smoothing ramp in ms (default `5` ms, preserving v1 bytes). */
  readonly sectionRampMs?: number;
  /** Optional ADAA rational soft clipping applied per bus after `postBusInjects` and before section contour. */
  readonly busSoftClip?: Partial<Record<BusId, { readonly thresholdDb: number; readonly kneeRatio?: number }>>;
}

export interface StereoFloat64Buffer {
  readonly l: Float64Array;
  readonly r: Float64Array;
}

export type EffectRegistry = ReadonlyMap<string, Effect> | Readonly<Record<string, Effect>>;

const DRY_BUS_ORDER: readonly BusId[] = ['drums', 'bass', 'music', 'foley', 'vo'] as const;

/** Canonical UTF-16 code-unit string comparison (never localeCompare). */
export function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function cdbToLinear(cdb: number): number {
  return pow(10, cdb / 2000);
}

export function lookupRegistry<T>(reg: ReadonlyMap<string, T> | Readonly<Record<string, T>> | undefined, key: string): T | undefined {
  if (!reg) return undefined;
  if (typeof (reg as ReadonlyMap<string, T>).get === 'function') {
    return (reg as ReadonlyMap<string, T>).get(key);
  }
  const rec = reg as Readonly<Record<string, T>>;
  return Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : undefined;
}

function biquadInPlace(
  x: Float64Array,
  n: number,
  mode: 'hp' | 'lp',
  hz: number,
  sr: number,
): void {
  const fc = clamp(hz, 15, sr * 0.46);
  const w0 = (2 * PI * fc) / sr;
  const cw = cos(w0);
  const alpha = sin(w0) / (2 * 0.7071067811865476);
  const a0 = 1 + alpha;
  const b0 = mode === 'hp' ? (1 + cw) / (2 * a0) : (1 - cw) / (2 * a0);
  const b1 = mode === 'hp' ? -(1 + cw) / a0 : (1 - cw) / a0;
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

/** Apply stem HPF/LPF, gainCdB, and constant-power panPermille in place on a track stem buffer. */
export function applyStemConditioning(
  stemBuf: StereoFloat64Buffer,
  stemPlan: MixPlanStem | undefined,
  sr = SAMPLE_RATE,
): void {
  if (!stemPlan) return;
  const { l, r } = stemBuf;
  const n = Math.min(l.length, r.length);
  if (n === 0) return;

  if (stemPlan.hpfHz !== undefined && stemPlan.hpfHz > 15) {
    biquadInPlace(l, n, 'hp', stemPlan.hpfHz, sr);
    biquadInPlace(r, n, 'hp', stemPlan.hpfHz, sr);
  }
  if (stemPlan.lpfHz !== undefined && stemPlan.lpfHz < sr * 0.46) {
    biquadInPlace(l, n, 'lp', stemPlan.lpfHz, sr);
    biquadInPlace(r, n, 'lp', stemPlan.lpfHz, sr);
  }

  const gain = cdbToLinear(stemPlan.gainCdB);
  const pan = clamp(stemPlan.panPermille, -1000, 1000) / 1000;
  if (gain === 1 && pan === 0) return;

  const angle = (pan + 1) * 0.25 * PI;
  const gL = cos(angle) * SQRT2 * gain;
  const gR = sin(angle) * SQRT2 * gain;
  for (let i = 0; i < n; i++) {
    l[i] *= gL;
    r[i] *= gR;
  }
}

function buildSectionGainEnvelope(
  length: number,
  mixPlan: MixPlan | undefined,
  sr: number,
  rampMs = 5,
  vacEnv?: Float64Array | null,
): Float64Array | null {
  if (!mixPlan || mixPlan.sectionGainCdB.length === 0) return null;
  const target = new Float64Array(length);
  target.fill(1.0);
  for (let s = 0; s < mixPlan.sectionGainCdB.length; s++) {
    const seg = mixPlan.sectionGainCdB[s];
    const i0 = Math.max(0, Math.min(length, Math.round(seg.from)));
    const i1 = Math.max(i0, Math.min(length, Math.round(seg.to)));
    const g = cdbToLinear(seg.cdB);
    for (let i = i0; i < i1; i++) {
      target[i] = g;
    }
  }
  // Symmetric smoothing pass across section transitions so gain steps never click (default 5 ms for v1 parity).
  // When a longer v2 ramp is active and audio is muted inside a declared vacuum (vacEnv[i] === 0),
  // snap the envelope silently to target[i] so the drop downbeat hits at exact 0 dB with zero lag.
  const ramp = Math.max(1, Math.round((Math.max(0.5, rampMs) / 1000) * sr));
  const env = new Float64Array(length);
  let cur = target[0];
  const coeff = 1 / ramp;
  for (let i = 0; i < length; i++) {
    if (vacEnv && vacEnv[i] === 0) {
      cur = target[i];
    } else {
      cur += (target[i] - cur) * coeff;
    }
    env[i] = cur;
  }
  return env;
}

function buildVacuumGateEnvelope(length: number, mixPlan: MixPlan | undefined, sr: number): Float64Array | null {
  if (!mixPlan || mixPlan.declaredSilences.length === 0) return null;
  const env = new Float64Array(length);
  env.fill(1.0);
  const fade = Math.max(1, Math.round(0.002 * sr)); // 2 ms anti-click ramps at vacuum boundaries

  for (let k = 0; k < mixPlan.declaredSilences.length; k++) {
    const [rawStart, rawEnd] = mixPlan.declaredSilences[k];
    const vacStart = Math.max(0, Math.min(length, Math.round(rawStart)));
    const vacEnd = Math.max(vacStart, Math.min(length, Math.round(rawEnd)));

    // Pre-vacuum 2 ms fade down into exact silence at vacStart
    const pre0 = Math.max(0, vacStart - fade);
    for (let i = pre0; i < vacStart; i++) {
      const u = (i - (vacStart - fade)) / fade;
      const g = 0.5 * (1 + cos(PI * u));
      if (g < env[i]) env[i] = g;
    }

    // Exact 0.0 inside declared silence [vacStart, vacEnd)
    for (let i = vacStart; i < vacEnd; i++) {
      env[i] = 0;
    }

    // Post-vacuum 2 ms fade back up from vacEnd
    const post1 = Math.min(length, vacEnd + fade);
    for (let i = vacEnd; i < post1; i++) {
      const u = (i - vacEnd) / fade;
      const g = 0.5 * (1 - cos(PI * u));
      if (g < env[i]) env[i] = g;
    }
  }
  return env;
}

export function createEmptyBusMap(length: number): Record<BusId, StereoFloat64Buffer> {
  return {
    drums: { l: new Float64Array(length), r: new Float64Array(length) },
    bass: { l: new Float64Array(length), r: new Float64Array(length) },
    music: { l: new Float64Array(length), r: new Float64Array(length) },
    foley: { l: new Float64Array(length), r: new Float64Array(length) },
    vo: { l: new Float64Array(length), r: new Float64Array(length) },
    verb: { l: new Float64Array(length), r: new Float64Array(length) },
  };
}

function processSingleBus(
  busId: BusId,
  busSpec: Bus | undefined,
  buses: Record<BusId, StereoFloat64Buffer>,
  length: number,
  effects: EffectRegistry,
  ducksByBus: ReadonlyMap<BusId, MixPlanDuck[]>,
): void {
  const buf = buses[busId];
  if (busSpec) {
    for (let k = 0; k < busSpec.inserts.length; k++) {
      const spec = busSpec.inserts[k];
      const fx = lookupRegistry(effects, spec.kind);
      if (!fx) {
        throw new Error(`mixBuses: unknown effect kind "${spec.kind}" on bus "${busId}"`);
      }
      fx.process(buf.l, buf.r, spec);
    }
  }

  const ducks = ducksByBus.get(busId);
  if (ducks && ducks.length > 0) {
    applyPlanDuck(buf.l, buf.r, ducks);
  }

  const busGain = busSpec ? cdbToLinear(busSpec.gainCdB) : 1.0;
  if (busGain !== 1.0) {
    for (let i = 0; i < length; i++) {
      buf.l[i] *= busGain;
      buf.r[i] *= busGain;
    }
  }

  if (busId !== 'verb' && busSpec && busSpec.sendToVerbCdB !== null) {
    const sendGain = cdbToLinear(busSpec.sendToVerbCdB);
    if (sendGain > 0) {
      const verb = buses.verb;
      for (let i = 0; i < length; i++) {
        verb.l[i] += buf.l[i] * sendGain;
        verb.r[i] += buf.r[i] * sendGain;
      }
    }
  }
}

/**
 * Process bus inserts, plan ducks, bus gains, verb sends, section gains, and vacuum gates,
 * then sum all 6 buses into `premaster` so `sum(buses) === premaster` identically.
 */
export function mixBuses(
  length: number,
  buses: Record<BusId, StereoFloat64Buffer>,
  busSpecs: readonly Bus[],
  effects: EffectRegistry,
  mixPlan?: MixPlan,
  sr = SAMPLE_RATE,
  extra?: MixBusesOptions,
): StereoFloat64Buffer {
  const busSpecMap = new Map<BusId, Bus>();
  for (let i = 0; i < busSpecs.length; i++) {
    busSpecMap.set(busSpecs[i].id, busSpecs[i]);
  }

  const ducksByBus = new Map<BusId, MixPlanDuck[]>();
  if (mixPlan) {
    for (let i = 0; i < mixPlan.ducks.length; i++) {
      const d = mixPlan.ducks[i];
      let arr = ducksByBus.get(d.target);
      if (!arr) {
        arr = [];
        ducksByBus.set(d.target, arr);
      }
      arr.push(d);
    }
  }

  for (let b = 0; b < DRY_BUS_ORDER.length; b++) {
    const id = DRY_BUS_ORDER[b];
    processSingleBus(id, busSpecMap.get(id), buses, length, effects, ducksByBus);
  }
  processSingleBus('verb', busSpecMap.get('verb'), buses, length, effects, ducksByBus);

  if (extra?.postBusInjects) {
    for (let b = 0; b < BUS_IDS.length; b++) {
      const id = BUS_IDS[b];
      const inj = extra.postBusInjects[id];
      if (!inj) continue;
      const dst = buses[id];
      const copyLen = Math.min(length, inj.l.length, inj.r.length);
      for (let i = 0; i < copyLen; i++) {
        dst.l[i] += inj.l[i];
        dst.r[i] += inj.r[i];
      }
    }
  }

  if (extra?.busSoftClip) {
    for (let b = 0; b < BUS_IDS.length; b++) {
      const id = BUS_IDS[b];
      const clip = extra.busSoftClip[id];
      if (!clip) continue;
      const dst = buses[id];
      applyAdaaSoftClipInPlace(dst.l, clip.thresholdDb, clip.kneeRatio ?? 0.7);
      applyAdaaSoftClipInPlace(dst.r, clip.thresholdDb, clip.kneeRatio ?? 0.7);
    }
  }

  const vacEnv = buildVacuumGateEnvelope(length, mixPlan, sr);
  const secEnv = buildSectionGainEnvelope(
    length,
    mixPlan,
    sr,
    extra?.sectionRampMs ?? 5,
    extra?.sectionRampMs !== undefined ? vacEnv : undefined,
  );
  if (secEnv || vacEnv) {
    for (let b = 0; b < BUS_IDS.length; b++) {
      const buf = buses[BUS_IDS[b]];
      for (let i = 0; i < length; i++) {
        const g = (secEnv ? secEnv[i] : 1) * (vacEnv ? vacEnv[i] : 1);
        buf.l[i] *= g;
        buf.r[i] *= g;
      }
    }
  }

  const premasterL = new Float64Array(length);
  const premasterR = new Float64Array(length);
  for (let b = 0; b < BUS_IDS.length; b++) {
    const buf = buses[BUS_IDS[b]];
    for (let i = 0; i < length; i++) {
      premasterL[i] += buf.l[i];
      premasterR[i] += buf.r[i];
    }
  }

  return { l: premasterL, r: premasterR };
}
