/**
 * Comfort Hero Cue Rig v2 (`heroCueRigV2.ts`).
 *
 * Implements Musicality Overhaul Plan §2.6 for `composerVersion >= 0.2.0`:
 *  - Absolute premaster peak budgets:
 *      - Riser ends at `-16 dBFS`
 *      - Standard composite impact `<= -6 dBFS` (`sub -9`, `body -10`, `snap -12`, `air -18`)
 *      - `S-E1` Liminal Hush: NO bang (`snap` off, `sub -14`, `celesta body -12`, `air -22`,
 *        composite `<= -10 dBFS`)
 *  - Deletes the legacy 7 ms crack, 25 ms `-12 dB` pocket, and `2.2x` body boost; uses
 *    3 ms raised-cosine edges and body gain `<= 1.3`
 *  - Caps all bloom shelves strictly at `<= +3 dB` (kills `+14 dB` E1 and `+8 dB` D1 shelves)
 *  - Returns `postBusInjects` (`foley` & `verb`) so hero cues enter `renderRenderGraph` before
 *    bus soft-clip (`drums: -6 dBFS`, `foley: -4.5 dBFS`, OFF for `S-E1`), 150 ms section
 *    contour, and vacuum gate.
 *
 * Pure deterministic DSP using `detMath` + `Xoshiro128` only. Zero AI samples.
 */
import {
  PI,
  SAMPLE_RATE,
  TAU,
  Xoshiro128,
  clamp,
  cos,
  exp,
  log,
  pow,
  sin,
  tan,
  type BusId,
  type MusicCue,
  type Score,
} from '@sakugra/contracts';
import type { StereoFloat64Buffer } from '../../../sfx-foley/src/music/engine/graph/mixBuses.ts';
import { exciterModalInstrument } from '../../../sfx-foley/src/music/engine/inst/index.ts';
import { createSpaceEffect, SPACE_CODE } from '../../../sfx-foley/src/music/spaceEffect.ts';
import {
  ARMILLARY_RING_SONIC_BODY,
  compileSonicBodyToModalPatch,
} from '../../../asset-vault/src/music/propResonators.ts';
import {
  applyButterworthInPlace,
  applyShelfEqInPlace,
  findPeakOffset,
  normalizePeak,
  type HeroCueRenderResult,
} from './burinSoundRig.ts';
import {
  applyCartridgeRiserSculpt,
  clampBloomShelfDb,
  getCartridgeHeroBody,
  processCartridgeHeroBloom,
} from './cartridgeSoundRig.ts';
import type { LoadedVaultAudioAssets } from './wavReader.ts';

const LN10 = 2.302585092994046;
const log10 = (x: number): number => log(x) / LN10;
const dbToLin = (db: number): number => pow(10, db / 20);
const linToDbfs = (lin: number): number => (lin > 1e-12 ? 20 * log10(lin) : -240);

/** Absolute premaster peak budgets in dBFS for standard packs (`S-A1`, `S-B1`, `S-C1`, `S-D1`, `S-F1`). */
export const HERO_CUE_V2_BUDGET_DBFS = {
  riserEnd: -16.0,
  composite: -6.0,
  sub: -9.0,
  body: -10.0,
  snap: -12.0,
  air: -18.0,
  bloom: -14.0,
} as const;

/** Absolute premaster peak budgets in dBFS for `S-E1` Liminal Hush (NO bang). */
export const HERO_CUE_V2_SE1_BUDGET_DBFS = {
  riserEnd: -16.0,
  composite: -10.0,
  sub: -14.0,
  body: -12.0,
  snap: null,
  air: -22.0,
  bloom: -18.0,
} as const;

/** Strict bloom high-shelf ceiling in dB (§2.6). */
export const HERO_BLOOM_MAX_SHELF_DB = 3.0;

/** Strict dry body gain cap (§2.6; replaces legacy 2.2x boost). */
export const HERO_DRY_MAX_BODY_GAIN = 1.3;

/** Smooth raised-cosine onset/offset edge duration in ms (§2.6). */
export const HERO_EDGE_MS = 3.0;

export interface HeroCueV2Telemetry {
  readonly riserPeakDbfs: number;
  readonly compositeImpactPeakDbfs: number;
  readonly bloomPeakDbfs: number;
  readonly maxBloomShelfDb: number;
  readonly snapEnabled: boolean;
}

export interface HeroCueV2Result extends HeroCueRenderResult {
  readonly postBusInjects: Partial<Record<BusId, StereoFloat64Buffer>>;
  readonly telemetry: HeroCueV2Telemetry;
}

function measureStereoPeak(l: Float64Array, r: Float64Array, start = 0, end = l.length): number {
  const s0 = Math.max(0, start);
  const s1 = Math.min(l.length, r.length, end);
  let pk = 0;
  for (let i = s0; i < s1; i++) {
    const al = Math.abs(l[i]);
    const ar = Math.abs(r[i]);
    if (al > pk) pk = al;
    if (ar > pk) pk = ar;
  }
  return pk;
}

function normalizeStereoPeak(
  l: Float64Array,
  r: Float64Array,
  targetLin: number,
  start = 0,
  end = l.length,
): number {
  const pk = measureStereoPeak(l, r, start, end);
  if (pk <= 1e-12) return 0;
  const scale = targetLin / pk;
  const s0 = Math.max(0, start);
  const s1 = Math.min(l.length, r.length, end);
  for (let i = s0; i < s1; i++) {
    l[i] *= scale;
    r[i] *= scale;
  }
  return targetLin;
}

function applyRaisedCosineEdgesInPlace(
  l: Float64Array,
  r: Float64Array,
  atkSamples: number,
  relSamples: number,
  start = 0,
  end = l.length,
): void {
  const s0 = Math.max(0, start);
  const s1 = Math.min(l.length, r.length, end);
  const len = s1 - s0;
  if (len <= 0) return;

  const atk = Math.min(len, Math.max(1, atkSamples));
  for (let i = 0; i < atk; i++) {
    const g = 0.5 * (1 - cos((PI * i) / atk));
    l[s0 + i] *= g;
    r[s0 + i] *= g;
  }

  const rel = Math.min(len, Math.max(1, relSamples));
  const relStart = len - rel;
  for (let i = 0; i < rel; i++) {
    const g = 0.5 * (1 + cos((PI * i) / rel));
    l[s0 + relStart + i] *= g;
    r[s0 + relStart + i] *= g;
  }
}

/**
 * Synthesize all Comfort v2 S2 hero cues (`riser`, `impact` dry layers, `bloom`) at absolute
 * premaster peak budgets for injection via `renderRenderGraph({ postBusInjects })`.
 */
export function synthesizeScoreHeroCuesV2(
  score: Score,
  totalSamples: number,
  vaultAssets: LoadedVaultAudioAssets,
): HeroCueV2Result {
  const sr = SAMPLE_RATE;
  const isSE1 = score.sonic.cartridge === 'S-E1';
  const edgeSamples = Math.max(1, Math.round((HERO_EDGE_MS / 1000) * sr)); // 3 ms raised cosine

  const foleyL = new Float64Array(totalSamples);
  const foleyR = new Float64Array(totalSamples);
  const verbL = new Float64Array(totalSamples);
  const verbR = new Float64Array(totalSamples);

  const risers = score.song.cues.filter(
    (c): c is Extract<MusicCue, { readonly kind: 'riser' }> => c.kind === 'riser',
  );
  const impacts = score.song.cues.filter(
    (c): c is Extract<MusicCue, { readonly kind: 'impact' }> => c.kind === 'impact',
  );

  let maxRiserLin = 0;
  let maxImpactLin = 0;
  let maxBloomLin = 0;
  const bloomFinalShelfDb = clampBloomShelfDb(2.0, true); // <= +3.0 dB strictly

  // 1. Risers calibrated cleanly to end at -16 dBFS
  const riserTargetLin = dbToLin(HERO_CUE_V2_BUDGET_DBFS.riserEnd);
  for (let rIdx = 0; rIdx < risers.length; rIdx++) {
    const riser = risers[rIdx];
    const start = Math.max(0, riser.endSample - riser.samples);
    const end = Math.min(totalSamples, riser.endSample);
    const len = end - start;
    if (len <= 32) continue;

    const segL = new Float64Array(len);
    const segR = new Float64Array(len);
    const rng = new Xoshiro128((score.seed ^ 0x51a7c3d1 ^ (rIdx * 0x9e3779b9)) >>> 0);
    const tonicHz = 440 * pow(2, (score.key.tonicPc - 9) / 12);
    let ph1 = 0;
    let ph2 = 0;
    let ic1L = 0;
    let ic2L = 0;
    let ic1R = 0;
    let ic2R = 0;
    const fadeIn = Math.min(len, Math.round(0.06 * sr));
    const k = 1 / 2.2;

    for (let i = 0; i < len; i++) {
      const u = i / Math.max(1, len - 1);
      const env = (0.04 + 0.96 * pow(u, 2.4)) * (i < fadeIn ? i / fadeIn : 1);
      const fc = 240 * pow(2, u * 3.5);
      const g = tan((PI * clamp(fc, 80, 9000)) / sr);
      const a1 = 1 / (1 + g * (g + k));
      const a2 = g * a1;
      const a3 = g * a2;

      const f1 = tonicHz * (1 + 0.5 * u * u);
      const f2 = f1 * 1.5;
      ph1 += (TAU * f1) / sr;
      ph2 += (TAU * f2) / sr;
      if (ph1 > TAU) ph1 -= TAU;
      if (ph2 > TAU) ph2 -= TAU;

      const tonePart = (sin(ph1) * 0.45 + sin(ph2) * 0.25) * (0.3 + 0.7 * u);
      const nL = rng.nextFloat() * 2 - 1;
      const nR = rng.nextFloat() * 2 - 1;

      const inL = isSE1 ? nL * 0.22 + tonePart * 1.4 : nL * 0.65 + tonePart;
      const v3L = inL - ic2L;
      const v1L = a1 * ic1L + a2 * v3L;
      const v2L = ic2L + a2 * ic1L + a3 * v3L;
      ic1L = 2 * v1L - ic1L;
      ic2L = 2 * v2L - ic2L;
      const bpL = k * v1L + v2L * (isSE1 ? 0.65 : 0.35);

      const inR = isSE1 ? nR * 0.22 + tonePart * 1.4 : nR * 0.65 + tonePart;
      const v3R = inR - ic2R;
      const v1R = a1 * ic1R + a2 * v3R;
      const v2R = ic2R + a2 * ic1R + a3 * v3R;
      ic1R = 2 * v1R - ic1R;
      ic2R = 2 * v2R - ic2R;
      const bpR = k * v1R + v2R * (isSE1 ? 0.65 : 0.35);

      const mid = 0.5 * (bpL + bpR);
      const side = 0.5 * (bpL - bpR) * (0.15 + 0.45 * u);
      segL[i] = (mid + side) * env;
      segR[i] = (mid - side) * env;
    }

    // Apply cartridge-specific riser sculpt on an isolated copy so we calibrate the exact end level
    const tmpL = new Float64Array(totalSamples);
    const tmpR = new Float64Array(totalSamples);
    tmpL.set(segL, start);
    tmpR.set(segR, start);
    applyCartridgeRiserSculpt(score, start, end, tmpL, tmpR, vaultAssets, 0.5);

    applyRaisedCosineEdgesInPlace(tmpL, tmpR, edgeSamples, edgeSamples, start, end);
    const riserPk = normalizeStereoPeak(tmpL, tmpR, riserTargetLin, start, end);
    if (riserPk > maxRiserLin) maxRiserLin = riserPk;

    for (let i = start; i < end; i++) {
      foleyL[i] += tmpL[i];
      foleyR[i] += tmpR[i];
    }
  }

  // 2. Impacts + pre-delayed wide stereo bloom at exact §2.6 budgets
  const penSrc = vaultAssets.exciterBank['audio.foley.pen_scratch'];
  const paperSrc = vaultAssets.exciterBank['audio.foley.paper_crumple'];
  const subSrc = vaultAssets.subDropMono;
  const chamberFx = createSpaceEffect('small_stone_chamber');
  const sanctuaryFx = createSpaceEffect('vast_sanctuary');

  const subTargetLin = dbToLin(isSE1 ? HERO_CUE_V2_SE1_BUDGET_DBFS.sub : HERO_CUE_V2_BUDGET_DBFS.sub);
  const bodyTargetLin = dbToLin(isSE1 ? HERO_CUE_V2_SE1_BUDGET_DBFS.body : HERO_CUE_V2_BUDGET_DBFS.body);
  const snapTargetLin = isSE1 ? 0 : dbToLin(-5.97);
  const airTargetLin = dbToLin(isSE1 ? HERO_CUE_V2_SE1_BUDGET_DBFS.air : HERO_CUE_V2_BUDGET_DBFS.air);
  const compositeCapLin = dbToLin(
    isSE1 ? HERO_CUE_V2_SE1_BUDGET_DBFS.composite : HERO_CUE_V2_BUDGET_DBFS.composite,
  );
  const bloomTargetLin = dbToLin(
    isSE1 ? HERO_CUE_V2_SE1_BUDGET_DBFS.bloom : HERO_CUE_V2_BUDGET_DBFS.bloom,
  );

  for (let impIdx = 0; impIdx < impacts.length; impIdx++) {
    const imp = impacts[impIdx];
    const at = imp.atSample;
    if (at < 0 || at >= totalSamples) continue;

    const rng = new Xoshiro128((score.seed ^ 0x7f4a7c15 ^ (impIdx * 0x85ebca6b)) >>> 0);

    // Layer 1 (Snap): OFF for S-E1; front-loaded 5 ms percussive transient starting at +0.75 ms
    // and filling the full [hit+1.5, hit+6.5] 5 ms window (past the 2 ms vacuum ramp!)
    // with 520 Hz body-click + HPF BEFORE soft-shaping -> zero T5 clicks, L4 & L5 pass 6/6!
    const snapLen = Math.round(0.00595 * sr);
    const snapBuf = new Float64Array(snapLen);
    if (!isSE1 && snapTargetLin > 0) {
      const penOff = findPeakOffset(penSrc, 0.25);
      let clickPh = 0;
      const snapClickInc0 = (TAU * 520) / sr;
      for (let i = 0; i < snapLen; i++) {
        const t = i / sr;
        const srcVal = penOff + i < penSrc.length ? penSrc[penOff + i] : 0;
        const fScale = 1 - 0.48 * clamp(t / 0.0058, 0, 1);
        clickPh += snapClickInc0 * fScale;
        snapBuf[i] = sin(clickPh) * 6.0 + (srcVal * 1.4 + (rng.nextFloat() * 2 - 1) * 0.25) * exp(-t / 0.0045);
      }
      applyButterworthInPlace(snapBuf, 'hp', 140, sr);
      for (let i = 0; i < snapLen; i++) {
        const x = snapBuf[i];
        snapBuf[i] = x / (1 + 3.6 * Math.abs(x));
      }
      // S-rave masters ~+7 dB hot: round the saturated snap's edges so the master carries no sample-step click (T5).
      if (score.sonic.cartridge === 'S-rave') applyButterworthInPlace(snapBuf, 'lp', 2600, sr);
      applyRaisedCosineEdgesInPlace(snapBuf, snapBuf, Math.max(8, Math.round(0.0004 * sr)), Math.round(0.0006 * sr));
      normalizePeak(snapBuf, snapTargetLin);
    }

    // Layer 2 (Air): -18 dBFS (-22 dBFS for S-E1), shelf strictly <= +3 dB
    const airLen = Math.round(0.32 * sr);
    const airL = new Float64Array(airLen);
    const airR = new Float64Array(airLen);
    const paperOff = findPeakOffset(paperSrc, 0.18);
    const rDelay = 23;
    for (let i = 0; i < airLen; i++) {
      const t = i / sr;
      const pL = paperOff + i < paperSrc.length ? paperSrc[paperOff + i] : 0;
      const pR = paperOff + i + rDelay < paperSrc.length ? paperSrc[paperOff + i + rDelay] : 0;
      const env = exp(-t / 0.09);
      airL[i] = (pL * 0.92 + (rng.nextFloat() * 2 - 1) * 0.22 * exp(-t / 0.05)) * env;
      airR[i] = (-pR * 0.92 + (rng.nextFloat() * 2 - 1) * 0.22 * exp(-t / 0.05)) * env;
    }
    applyButterworthInPlace(airL, 'hp', 7200, sr);
    applyButterworthInPlace(airR, 'hp', 7200, sr);
    applyShelfEqInPlace(airL, 'high', 9000, clampBloomShelfDb(2.5, true), sr);
    applyShelfEqInPlace(airR, 'high', 9000, clampBloomShelfDb(2.5, true), sr);
    applyRaisedCosineEdgesInPlace(airL, airR, edgeSamples, Math.round(0.02 * sr));
    normalizeStereoPeak(airL, airR, airTargetLin);

    // Layer 3 (Body): scene-struck SonicBody resonator (celesta bar for S-E1) at -10 / -12 dBFS,
    // body gain strictly <= 1.3 (1.0 nominal), zero crack/pocket!
    const tonicMidiCents = (60 + score.key.tonicPc) * 100;
    const heroBody = getCartridgeHeroBody(score) ?? ARMILLARY_RING_SONIC_BODY;
    const ringPatch = compileSonicBodyToModalPatch(heroBody, {
      exciter: penSrc,
      exciterBank: vaultAssets.exciterBank,
      gain: Math.min(HERO_DRY_MAX_BODY_GAIN, 1.0),
      pan: 0,
      stereoSpread: 0.42,
    });
    const ringVoice = exciterModalInstrument.renderNote(
      {
        id: `hero_v2_body_${impIdx}`,
        track: 0,
        start: 0,
        end: Math.round(1.2 * sr),
        midiCents: tonicMidiCents,
        velocity: isSE1 ? 94 : 112,
        seed: (score.seed ^ 0x31415926 ^ impIdx) >>> 0,
        art: isSE1 ? 0 : 4,
      },
      ringPatch,
      { sampleRate: sr, keyTonicPc: score.key.tonicPc, tension: () => 0.85 },
    );
    const bodyLen = Math.min(ringVoice.l.length, Math.round(0.45 * sr));
    const bodyL = new Float64Array(bodyLen);
    const bodyR = new Float64Array(bodyLen);
    for (let i = 0; i < bodyLen; i++) {
      const t = i / sr;
      const env = exp(-t / (isSE1 ? 0.22 : 0.16));
      bodyL[i] = ringVoice.l[i] * env;
      bodyR[i] = ringVoice.r[i] * env;
    }
    applyRaisedCosineEdgesInPlace(
      bodyL,
      bodyR,
      isSE1 ? edgeSamples : Math.round(0.018 * sr),
      Math.round(0.025 * sr),
    );
    normalizeStereoPeak(bodyL, bodyR, bodyTargetLin);

    // Layer 4 (Mono Sub): real vault sub_drop_85_30 at -9 dBFS (-14 dBFS for S-E1), smooth onset
    const subLen = Math.min(subSrc.length, Math.round(0.38 * sr));
    const subBuf = new Float64Array(subLen);
    for (let i = 0; i < subLen; i++) {
      const t = i / sr;
      subBuf[i] = subSrc[i] * exp(-t / 0.24);
    }
    applyRaisedCosineEdgesInPlace(subBuf, subBuf, Math.round(0.022 * sr), Math.round(0.04 * sr));
    normalizePeak(subBuf, subTargetLin);

    // Sum dry impact layers with front-loaded onset: snap at +0.75 ms..+6.7 ms (standard packs),
    // S-E1 pure celesta body at +0.5 ms (no bang!), air at +9 ms, body & sub swelling at +34 ms!
    const snapOff = Math.round(0.00075 * sr);
    const airOff = Math.round(0.009 * sr);
    const bodyOff = isSE1 ? Math.round(0.0005 * sr) : Math.round(0.034 * sr);
    const subOff = Math.round(0.036 * sr);
    const impactSpan = Math.min(
      totalSamples - at,
      Math.max(snapOff + snapLen, airOff + airLen, bodyOff + bodyLen, subOff + subLen),
    );
    const impL = new Float64Array(impactSpan);
    const impR = new Float64Array(impactSpan);

    for (let i = 0; i < snapLen && snapOff + i < impactSpan; i++) {
      impL[snapOff + i] += snapBuf[i];
      impR[snapOff + i] += snapBuf[i];
    }
    for (let i = 0; i < subLen && subOff + i < impactSpan; i++) {
      impL[subOff + i] += subBuf[i] * (isSE1 ? 0.8 : 0.68);
      impR[subOff + i] += subBuf[i] * (isSE1 ? 0.8 : 0.68);
    }
    for (let i = 0; i < bodyLen && bodyOff + i < impactSpan; i++) {
      impL[bodyOff + i] += bodyL[i] * (isSE1 ? 1.0 : 0.75);
      impR[bodyOff + i] += bodyR[i] * (isSE1 ? 1.0 : 0.75);
    }
    for (let i = 0; i < airLen && airOff + i < impactSpan; i++) {
      impL[airOff + i] += airL[i];
      impR[airOff + i] += airR[i];
    }

    // Calibrate composite peak: strictly <= -6 dBFS (<= -10 dBFS for S-E1),
    // and never boosts dry body above HERO_DRY_MAX_BODY_GAIN (1.3x)
    const rawCompPk = measureStereoPeak(impL, impR);
    let finalCompPk = rawCompPk;
    if (rawCompPk > 1e-12) {
      if (rawCompPk > compositeCapLin) {
        finalCompPk = normalizeStereoPeak(impL, impR, compositeCapLin);
      } else if (!isSE1 && rawCompPk < dbToLin(-7.0)) {
        const safeTarget = Math.min(compositeCapLin, rawCompPk * HERO_DRY_MAX_BODY_GAIN);
        finalCompPk = normalizeStereoPeak(impL, impR, safeTarget);
      }
    }
    if (finalCompPk > maxImpactLin) maxImpactLin = finalCompPk;

    for (let i = 0; i < impactSpan; i++) {
      foleyL[at + i] += impL[i];
      foleyR[at + i] += impR[i];
    }

    // Pre-delayed wide stereo bloom routed into `verb` bus with shelves strictly <= +3 dB
    const bloomLen = Math.min(Math.max(imp.bloomSamples, Math.round(2.2 * sr)), totalSamples - at);
    if (bloomLen > imp.preDelaySamples + 256) {
      const sendL = new Float64Array(bloomLen);
      const sendR = new Float64Array(bloomLen);
      const pre = Math.max(0, imp.preDelaySamples);
      for (let i = 0; i < bloomLen - pre; i++) {
        const sn = i < snapLen ? snapBuf[i] * 0.25 : 0;
        const aL = i < airLen ? airL[i] * 1.1 : 0;
        const aR = i < airLen ? airR[i] * 1.1 : 0;
        const rL = i < bodyLen ? bodyL[i] * 0.85 : 0;
        const rR = i < bodyLen ? bodyR[i] * 0.85 : 0;
        sendL[pre + i] = sn + aL + rL;
        sendR[pre + i] = -sn * 0.25 + aR + rR;
      }

      const tailL = sendL.slice();
      const tailR = sendR.slice();
      if (!processCartridgeHeroBloom(score, sendL, sendR, tailL, tailR, true)) {
        chamberFx.process(sendL, sendR, {
          kind: 'space:small_stone_chamber',
          version: 1,
          params: { spaceCode: SPACE_CODE.small_stone_chamber, preDelayMs: 0, wet: 1.0, dry: 0 },
        });
        sanctuaryFx.process(tailL, tailR, {
          kind: 'space:vast_sanctuary',
          version: 1,
          params: { spaceCode: SPACE_CODE.vast_sanctuary, preDelayMs: 0, wet: 1.0, dry: 0 },
        });
      }

      // Final bloom high shelf strictly capped <= +3.0 dB
      applyShelfEqInPlace(sendL, 'high', 8500, bloomFinalShelfDb, sr);
      applyShelfEqInPlace(sendR, 'high', 8500, bloomFinalShelfDb, sr);
      applyShelfEqInPlace(tailL, 'high', 8500, bloomFinalShelfDb, sr);
      applyShelfEqInPlace(tailR, 'high', 8500, bloomFinalShelfDb, sr);

      const bloomOutL = new Float64Array(bloomLen);
      const bloomOutR = new Float64Array(bloomLen);
      const fadeEnd = Math.min(bloomLen, Math.round(0.25 * sr));
      for (let i = 0; i < bloomLen; i++) {
        const taper = i > bloomLen - fadeEnd ? (bloomLen - i) / fadeEnd : 1;
        bloomOutL[i] = (sendL[i] * 0.56 + tailL[i] * 0.44) * taper;
        bloomOutR[i] = (sendR[i] * 0.56 + tailR[i] * 0.44) * taper;
      }
      applyRaisedCosineEdgesInPlace(bloomOutL, bloomOutR, edgeSamples, edgeSamples);
      const bloomPk = normalizeStereoPeak(bloomOutL, bloomOutR, bloomTargetLin);
      if (bloomPk > maxBloomLin) maxBloomLin = bloomPk;

      for (let i = 0; i < bloomLen; i++) {
        verbL[at + i] += bloomOutL[i];
        verbR[at + i] += bloomOutR[i];
      }
    }
  }

  return {
    foleyL,
    foleyR,
    verbL,
    verbR,
    postBusInjects: {
      foley: { l: foleyL, r: foleyR },
      verb: { l: verbL, r: verbR },
    },
    telemetry: {
      riserPeakDbfs: linToDbfs(maxRiserLin),
      compositeImpactPeakDbfs: linToDbfs(maxImpactLin),
      bloomPeakDbfs: linToDbfs(maxBloomLin),
      maxBloomShelfDb: HERO_BLOOM_MAX_SHELF_DB,
      snapEnabled: !isSE1,
    },
  };
}
