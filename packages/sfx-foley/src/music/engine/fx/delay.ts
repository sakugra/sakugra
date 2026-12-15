/**
 * Stereo / ping-pong delay with HPF/LPF feedback damping in Float64 (`delay.ts`).
 */
import { PI, SAMPLE_RATE, TAU, clamp, clamp01, exp, type Effect, type EffectSpec } from '@sakugra/contracts';

export const delayEffect: Effect = {
  tailSamples: SAMPLE_RATE * 2,
  process(l: Float64Array, r: Float64Array, spec: EffectSpec): void {
    const n = Math.min(l.length, r.length);
    if (n === 0) return;

    const p = spec.params;
    const sr = SAMPLE_RATE;
    const delaySamples = Math.max(
      1,
      Math.min(sr * 2, Math.round(p.delaySamples ?? ((p.delayMs ?? 250) * sr) / 1000)),
    );
    const delayR = Math.max(
      1,
      Math.min(sr * 2, Math.round(p.delaySamplesR ?? delaySamples)),
    );
    const pingPong = (p.pingPong ?? 1) >= 0.5;
    const feedback = clamp(p.feedback ?? 0.36, 0, 0.92);
    const mix = clamp01(p.mix ?? 0.25);
    const hpfHz = clamp(p.hpfHz ?? 240, 20, 4000);
    const lpfHz = clamp(p.lpfHz ?? 5500, 500, sr * 0.45);
    const width = clamp01(p.width ?? 1);

    const bufL = new Float64Array(delaySamples);
    const bufR = new Float64Array(delayR);
    let idxL = 0;
    let idxR = 0;

    // 1-pole feedback HPF & LPF coefficients
    const hpCoeff = exp((-TAU * hpfHz) / sr);
    const lpAlpha = 1 - exp((-TAU * lpfHz) / sr);
    let hpInL = 0;
    let hpOutL = 0;
    let lpStateL = 0;
    let hpInR = 0;
    let hpOutR = 0;
    let lpStateR = 0;

    const dryGain = 1 - mix * 0.25;
    const midSideScale = width;
    void PI;

    for (let i = 0; i < n; i++) {
      const inL = l[i];
      const inR = r[i];
      const tapL = bufL[idxL];
      const tapR = bufR[idxR];

      // Feedback damping filters
      const hpL = hpCoeff * (hpOutL + tapL - hpInL);
      hpInL = tapL;
      hpOutL = hpL;
      lpStateL += (hpL - lpStateL) * lpAlpha;

      const hpR = hpCoeff * (hpOutR + tapR - hpInR);
      hpInR = tapR;
      hpOutR = hpR;
      lpStateR += (hpR - lpStateR) * lpAlpha;

      if (pingPong) {
        const monoIn = 0.5 * (inL + inR);
        bufL[idxL] = monoIn + lpStateR * feedback;
        bufR[idxR] = lpStateL * feedback;
      } else {
        bufL[idxL] = inL + lpStateL * feedback;
        bufR[idxR] = inR + lpStateR * feedback;
      }

      idxL++;
      if (idxL >= delaySamples) idxL = 0;
      idxR++;
      if (idxR >= delayR) idxR = 0;

      const wetMid = 0.5 * (tapL + tapR);
      const wetSide = 0.5 * (tapL - tapR) * midSideScale;
      l[i] = inL * dryGain + (wetMid + wetSide) * mix;
      r[i] = inR * dryGain + (wetMid - wetSide) * mix;
    }
  },
};
