import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PI,
  TAU,
  cos,
  createMusicReceipt,
  decodePng,
  exp,
  pngChunkNames,
  sha256Hex,
  signMusicReceiptEd25519,
  sin,
  utf8,
  verifyMusicReceipt,
  verifyMusicReceiptEd25519,
  verifyProvenanceReceipt,
  type MixPlan,
  type SakugraMusicReceipt,
} from '../../../packages/contracts/src/index.ts';
import {
  MUSIC_SIGHT_PLATE_SIZE,
  SONIC_MIX_PROFILE_WINDOWS,
  checkAcousticIntegrity,
  checkAcousticLaw,
  computeCanonicalS24LePcmSha256,
  runMusicGate,
  type MusicGateInput,
  type MusicGateStemInput,
} from '../src/musicGate.ts';

const SR = 48_000;

function makePrng(seedInit: number): () => number {
  let s = seedInit | 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return (s >>> 0) / 2147483648 - 1;
  };
}

function biquad(x: Float64Array, type: 'hp' | 'lp', freqHz: number): Float64Array {
  const w = (TAU * freqHz) / SR;
  const al = sin(w) / 1.4142135623730951;
  const c = cos(w);
  const b0 = type === 'hp' ? (1 + c) / 2 : (1 - c) / 2;
  const b1 = type === 'hp' ? -(1 + c) : 1 - c;
  const b2 = b0;
  const a0 = 1 + al;
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b2 * x2 + 2 * c * y1 - (1 - al) * y2) / a0;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

function bandpass(x: Float64Array, hpHz: number, lpHz: number): Float64Array {
  return biquad(biquad(biquad(biquad(x, 'hp', hpHz), 'hp', hpHz), 'hp', hpHz), 'lp', lpHz);
}

function normalizeRms(x: Float64Array, peakCap = 2.6): Float64Array {
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  const rms = Math.sqrt(s / x.length) || 1;
  return x.map((v) => {
    const u = v / rms;
    return Math.abs(u) <= peakCap ? u : Math.sign(u) * peakCap;
  });
}

interface SynthFixture {
  readonly input: MusicGateInput;
  readonly mixPlan: MixPlan;
  readonly left: Float64Array;
  readonly right: Float64Array;
  readonly stems: MusicGateStemInput[];
}

/**
 * Deterministic 10-second (600-frame, 480,000-sample) synthetic reference mix engineered to pass
 * all Tier T (T1..T10) and Tier L (L1..L13) checks simultaneously.
 */
function buildPassingFixture(): SynthFixture {
  const frames = 600;
  const n = frames * 800; // 480,000 samples = 10.0 s
  const hitSample = 7 * SR; // 7.0 s = 70.0%
  const vacuumStart = hitSample - Math.round(0.12 * SR); // 120 ms vacuum
  const riserStart = hitSample - Math.round(1.12 * SR);
  const bloomEnd = hitSample + Math.round(1.5 * SR);

  const rngL = makePrng(101);
  const rngR = makePrng(202);
  const rngSnap = makePrng(303);
  const rawNoiseL = Float64Array.from({ length: n }, () => rngL());
  const rawNoiseR = Float64Array.from({ length: n }, () => rngR());
  const rawSnap = Float64Array.from({ length: n }, () => rngSnap());

  const airL = normalizeRms(bandpass(rawNoiseL, 8800, 15000));
  const airR = normalizeRms(bandpass(rawNoiseR, 8800, 15000));
  const snapBand = normalizeRms(bandpass(rawSnap, 2400, 5600));

  const bedL = new Float64Array(n);
  const bedR = new Float64Array(n);
  const leadL = new Float64Array(n);
  const leadR = new Float64Array(n);
  const impactL = new Float64Array(n);
  const impactR = new Float64Array(n);

  // Moving sub + evolving body bed (mono below 150 Hz; continuous AM/FM motion avoids static tone)
  let phSub = 0;
  let phBodyL = 0;
  let phBodyR = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    // Fade in/out at edges, deep hush/vacuum before hit, climax swell at hit..+2.0s
    const edge = t < 0.15 ? t / 0.15 : t > 9.8 ? Math.max(0, (10 - t) / 0.2) : 1;
    let env = 0.12 + 0.08 * Math.max(0, t / 6.0);
    if (i >= riserStart && i < vacuumStart) {
      const u = (i - riserStart) / (vacuumStart - riserStart);
      env = 0.16 + 0.30 * u * u;
    } else if (i >= vacuumStart && i < hitSample) {
      env = 0.0002; // -74 dB floor (> 1e-6 so no false dropout, >= 24 dB below peak)
    } else if (i >= hitSample && i < bloomEnd) {
      const dt = (i - hitSample) / SR;
      // S2: bed swells back in over ~70 ms after the dry snap transient
      const swellIn = dt > 0.025 ? 1 - exp(-(dt - 0.025) / 0.045) : 0;
      env = swellIn * (0.40 * exp(-dt / 1.8) + 0.48);
    } else if (i >= bloomEnd) {
      const dt = (i - bloomEnd) / SR;
      env = 0.55 * exp(-dt / 1.1) + 0.18;
    }
    // Dynamic swell modulation (> 0.6 dB variation every 200 ms)
    const mod = 0.78 + 0.22 * sin(TAU * 2.1 * t);
    const freqSub = 55 + 10 * sin(TAU * 0.45 * t);
    phSub += (TAU * freqSub) / SR;
    // Keep body strictly above 280 Hz so 90-150 Hz remains pure mono
    const fBody = 460 + 140 * sin(TAU * 0.7 * t);
    phBodyL += (TAU * fBody * 1.004) / SR;
    phBodyR += (TAU * fBody * 0.996) / SR;

    const sub = 0.26 * sin(phSub) + 0.14 * sin(2 * phSub);
    const bodyL = 0.20 * (sin(phBodyL) + 0.40 * sin(2 * phBodyL));
    const bodyR = 0.20 * (sin(phBodyR) + 0.40 * sin(2 * phBodyR));
    const airBed = 0.045;
    // Low-crest tonal/FM snap sheen keeps drop peak compact while placing 2-6 kHz energy cleanly in [-14, -8] dB
    const snapBed = 0.045 * snapBand[i] + 0.14 * sin(TAU * 3200 * t + 1.4 * sin(TAU * 430 * t));

    bedL[i] = edge * env * mod * (sub + bodyL + snapBed + airBed * airL[i]);
    bedR[i] = edge * env * mod * (sub + bodyR + snapBed + airBed * airR[i]);
  }

  // Lead melodic notes: 1 onset every 0.8 s before climax (<= 2/s), suppressed during vacuum
  let phLead = 0;
  const noteTimes = [0.4, 1.2, 2.0, 2.8, 3.6, 4.4, 5.2, 7.3, 8.2];
  for (const nt of noteTimes) {
    const s0 = Math.round(nt * SR);
    const dur = Math.round(0.45 * SR);
    for (let k = 0; k < dur && s0 + k < n; k++) {
      const idx = s0 + k;
      if (idx >= vacuumStart && idx < hitSample) continue;
      const dt = k / SR;
      const a = dt < 0.01 ? dt / 0.01 : exp(-(dt - 0.01) / 0.14);
      const vib = 1 + 0.025 * sin(TAU * 5.2 * dt);
      phLead += (TAU * 660 * vib) / SR;
      const amp = (nt >= 7.0 ? 0.16 : 0.08) * a;
      leadL[idx] += amp * (sin(phLead) + 0.35 * sin(3 * phLead));
      leadR[idx] += amp * 0.96 * (sin(phLead + 0.2) + 0.35 * sin(3 * phLead + 0.2));
    }
  }

  // Hero 4-layer impact at hitSample + riser leading into vacuum
  let phRiser = 0;
  for (let i = riserStart; i < vacuumStart; i++) {
    const u = (i - riserStart) / (vacuumStart - riserStart);
    const f = 280 + 1800 * u * u;
    phRiser += (TAU * f) / SR;
    const g = 0.20 * u * u;
    impactL[i] += g * (sin(phRiser) + 0.30 * snapBand[i] + 0.10 * airL[i]);
    impactR[i] += g * (sin(phRiser) + 0.30 * snapBand[i] + 0.10 * airR[i]);
  }

  let phSubDrop = 0;
  for (let k = 0; hitSample + k < n && k < Math.round(1.5 * SR); k++) {
    const i = hitSample + k;
    const dt = k / SR;
    const fSub = 42 + 46 * exp(-dt / 0.09);
    phSubDrop += (TAU * fSub) / SR;
    // 30 ms pre-delay on bloom so the 5ms snap transient sits dry with high crest (>= 10 dB)
    const bloom = dt > 0.03 ? 1 - exp(-(dt - 0.03) / 0.025) : 0;
    const body = bloom * 0.18 * exp(-dt / 0.25) * sin(TAU * 310 * dt);
    const subDrop = bloom * 0.26 * exp(-dt / 0.45) * sin(phSubDrop);
    const airBloom = bloom * 0.08 * exp(-dt / 0.32);
    impactL[i] += body + subDrop + airBloom * airL[i];
    impactR[i] += body + subDrop + airBloom * airR[i];
  }

  // First normalize sustain (bed + lead + riser + bloom) to -14.1 LUFS
  const sumL = new Float64Array(n);
  const sumR = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    sumL[i] = bedL[i] + leadL[i] + impactL[i];
    sumR[i] = bedR[i] + leadR[i] + impactR[i];
  }
  const sustainInt = checkAcousticIntegrity({ left: sumL, right: sumR, sampleRate: SR });
  const gainLin = Math.pow(10, (-14.1 - sustainInt.metrics.integratedLufs) / 20);
  for (let i = 0; i < n; i++) {
    bedL[i] *= gainLin;
    bedR[i] *= gainLin;
    leadL[i] *= gainLin;
    leadR[i] *= gainLin;
    impactL[i] *= gainLin;
    impactR[i] *= gainLin;
  }

  // Add dry 5ms crispy snap burst at hitSample with controlled peak <= 0.72 (-2.8 dBFS / ~-1.6 dBTP)
  let snapMax = 1e-6;
  for (let k = 0; k < Math.round(0.015 * SR) && hitSample + k < n; k++) {
    const dt = k / SR;
    const a = Math.abs(snapBand[hitSample + k] * exp(-dt / 0.0035));
    if (a > snapMax) snapMax = a;
  }
  const snapGain = 0.65 / snapMax;
  for (let k = 0; k < Math.round(0.025 * SR) && hitSample + k < n; k++) {
    const i = hitSample + k;
    const dt = k / SR;
    const snap = snapGain * exp(-dt / 0.0035) * snapBand[i];
    impactL[i] += snap;
    impactR[i] += snap;
  }

  for (let i = 0; i < n; i++) {
    sumL[i] = bedL[i] + leadL[i] + impactL[i];
    sumR[i] = bedR[i] + leadR[i] + impactR[i];
  }

  // Smooth look-ahead peak envelope at 0.72 (-2.85 dBFS / <= -1.4 dBTP) applied uniformly across stems
  const ceil = 0.72;
  const need = new Float64Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    const pk = Math.max(Math.abs(sumL[i]), Math.abs(sumR[i]));
    if (pk > ceil) need[i] = ceil / pk;
  }
  const hold = 960; // 20 ms hold
  const gMin = new Float64Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    if (need[i] < 1) {
      const a = Math.max(0, i - 72);
      const b = Math.min(n, i + hold);
      for (let j = a; j < b; j++) if (need[i] < gMin[j]) gMin[j] = need[i];
    }
  }
  const preG = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) preG[i + 1] = preG[i] + gMin[i];
  const halfSm = 72; // 1.5 ms smoothing
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - halfSm);
    const b = Math.min(n, i + halfSm + 1);
    const g = (preG[b] - preG[a]) / (b - a);
    bedL[i] *= g;
    bedR[i] *= g;
    leadL[i] *= g;
    leadR[i] *= g;
    impactL[i] *= g;
    impactR[i] *= g;
    sumL[i] = bedL[i] + leadL[i] + impactL[i];
    sumR[i] = bedR[i] + leadR[i] + impactR[i];
  }

  // Final micro-trim to -14.0 LUFS
  const postLim = checkAcousticIntegrity({ left: sumL, right: sumR, sampleRate: SR });
  const trimLin = Math.pow(10, (-14.0 - postLim.metrics.integratedLufs) / 20);
  for (let i = 0; i < n; i++) {
    bedL[i] *= trimLin;
    bedR[i] *= trimLin;
    leadL[i] *= trimLin;
    leadR[i] *= trimLin;
    impactL[i] *= trimLin;
    impactR[i] *= trimLin;
    sumL[i] = bedL[i] + leadL[i] + impactL[i];
    sumR[i] = bedR[i] + leadR[i] + impactR[i];
  }

  const mixPlan: MixPlan = {
    schema: 'sakugra.mixplan/1',
    profile: 'engraved-chamber',
    climaxSample: hitSample,
    stems: [
      { trackId: 'lead', role: 'lead', foreground: true, vaultRef: 'music.patches.felt_piano', gainCdB: 0, panPermille: 0 },
      { trackId: 'impact', role: 'hero_impact', foreground: true, vaultRef: 'music.props.armillary_ring', gainCdB: 0, panPermille: 0 },
      { trackId: 'bed', role: 'pad', foreground: true, vaultRef: 'music.patches.glass_pad', gainCdB: 0, panPermille: 0 },
    ],
    ducks: [],
    impacts: [{ riserStart, vacuumStart, hit: hitSample, bloomEnd }],
    declaredSilences: [],
    sectionGainCdB: [],
    master: { targetLufsCenti: -1400, ceilingCdBtp: -100, deliveryCeilingCdBtp: -220, monoBelowHz: 120, bits: 24 },
    corrections: [],
  };

  const stems: MusicGateStemInput[] = [
    { id: 'lead', role: 'lead', foreground: true, left: leadL, right: leadR },
    { id: 'impact', role: 'hero_impact', foreground: true, left: impactL, right: impactR },
    { id: 'bed', role: 'pad', foreground: true, ostinato: true, left: bedL, right: bedR },
  ];

  const pcmSha256 = computeCanonicalS24LePcmSha256(sumL, sumR);
  const input: MusicGateInput = {
    left: sumL,
    right: sumR,
    sampleRate: SR,
    expectedFrames: frames,
    profile: 'engraved-chamber',
    exportProfile: 'master',
    mixPlan,
    pcmSha256,
    repeatPcmSha256: pcmSha256,
    stems,
    premaster: { left: sumL, right: sumR },
    pullSheet: { vaultPct: 100, ok: true },
  };

  return { input, mixPlan, left: sumL, right: sumR, stems };
}

describe('Gate 9 Music: Unified Passing Fixture + Tier T & Tier L Pass/Fail Coverage', () => {
  const base = buildPassingFixture();

  it('passes all Tier T (T1..T10) and Tier L (L1..L13) checks on the reference fixture', () => {
    const res = runMusicGate(base.input);
    expect(res.failures).toEqual([]);
    expect(res.tierTPass).toBe(true);
    expect(res.tierLPass).toBe(true);
    expect(res.pass).toBe(true);
    for (const id of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10']) {
      expect(res.checks.find((c) => c.id === id)?.ok, id).toBe(true);
    }
    for (const id of ['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8', 'L9', 'L10', 'L11', 'L12', 'L13']) {
      expect(res.checks.find((c) => c.id === id)?.ok, id).toBe(true);
    }
  });

  // ---- Tier T (T1..T10) failing & passing assertions
  it('T1: fails integrated loudness outside -14.0 +- 0.5 LUFS', () => {
    const quietL = base.left.map((x) => x * 0.5); // -6 dB -> -20 LUFS
    const quietR = base.right.map((x) => x * 0.5);
    const res = checkAcousticIntegrity({ ...base.input, left: quietL, right: quietR });
    expect(res.checks.find((c) => c.id === 'T1')?.ok).toBe(false);
  });

  it('T2: fails true peak > -1.0 dBTP (master) and > -2.2 dBTP (social)', () => {
    const hotL = base.left.slice();
    const hotR = base.right.slice();
    hotL[10000] = 0.95; // -0.44 dBTP > -1.0
    const masterRes = checkAcousticIntegrity({ ...base.input, left: hotL, right: hotR, exportProfile: 'master' });
    expect(masterRes.checks.find((c) => c.id === 'T2')?.ok).toBe(false);

    // Base fixture has peak around -1.4..-1.7 dBTP: passes master (-1.0) but fails social (-2.2)
    const socialFail = checkAcousticIntegrity({ ...base.input, exportProfile: 'social' });
    expect(socialFail.checks.find((c) => c.id === 'T2')?.ok).toBe(false);

    // Attenuated by -1.2 dB passes social T2
    const socialL = base.left.map((x) => x * 0.85);
    const socialR = base.right.map((x) => x * 0.85);
    const socialPass = checkAcousticIntegrity({ ...base.input, left: socialL, right: socialR, exportProfile: 'social' });
    expect(socialPass.checks.find((c) => c.id === 'T2')?.ok).toBe(true);
  });

  it('T3: fails on 3+ consecutive clipped samples >= 0.9999', () => {
    const clipL = base.left.slice();
    clipL[20000] = 0.99995;
    clipL[20001] = 1.0;
    clipL[20002] = 0.99999;
    const res = checkAcousticIntegrity({ ...base.input, left: clipL });
    expect(res.checks.find((c) => c.id === 'T3')?.ok).toBe(false);
  });

  it('T4: fails on DC offset > 0.001', () => {
    const dcL = base.left.map((x) => x + 0.005);
    const res = checkAcousticIntegrity({ ...base.input, left: dcL });
    expect(res.checks.find((c) => c.id === 'T4')?.ok).toBe(false);
  });

  it('T5: fails on undeclared dropout > 5 ms and on unmasked click, passes when silence is declared', () => {
    const dropL = base.left.slice();
    const dropR = base.right.slice();
    for (let i = 60_000; i < 61_000; i++) {
      dropL[i] = 0;
      dropR[i] = 0;
    }
    const failDrop = checkAcousticIntegrity({ ...base.input, left: dropL, right: dropR });
    expect(failDrop.checks.find((c) => c.id === 'T5')?.ok).toBe(false);

    const declaredOk = checkAcousticIntegrity({
      ...base.input,
      left: dropL,
      right: dropR,
      mixPlan: { ...base.mixPlan, declaredSilences: [[60_000, 61_000]] },
    });
    expect(declaredOk.checks.find((c) => c.id === 'T5')?.ok).toBe(true);

    // Unmasked single-sample click
    const clickL = base.left.slice();
    clickL[48_000] = 0.75;
    const failClick = checkAcousticIntegrity({ ...base.input, left: clickL });
    expect(failClick.checks.find((c) => c.id === 'T5')?.ok).toBe(false);
  });

  it('T6: fails when sample length drifts from expectedFrames * 800', () => {
    const res = checkAcousticIntegrity({ ...base.input, expectedFrames: 601 });
    expect(res.checks.find((c) => c.id === 'T6')?.ok).toBe(false);
  });

  it('T7: fails when repeatPcmSha256 mismatches pcmSha256', () => {
    const res = checkAcousticIntegrity({ ...base.input, repeatPcmSha256: '0'.repeat(64) });
    expect(res.checks.find((c) => c.id === 'T7')?.ok).toBe(false);
  });

  it('T8: fails when stereo channels are out-of-phase (mono fold-down loss < -3.0 dB)', () => {
    const invR = base.left.map((x) => -x);
    const res = checkAcousticIntegrity({ ...base.input, left: base.left, right: invR });
    expect(res.checks.find((c) => c.id === 'T8')?.ok).toBe(false);
  });

  it('T9: fails when buffer contains NaN or Infinity', () => {
    const nanL = base.left.slice();
    nanL[1234] = Number.NaN;
    const res = checkAcousticIntegrity({ ...base.input, left: nanL });
    expect(res.checks.find((c) => c.id === 'T9')?.ok).toBe(false);
  });

  it('T10: fails stem null test when premaster deviates from sum of stems (> -90 dBFS)', () => {
    const badPmL = base.left.map((x) => x * 0.99); // -40 dB residual
    const res = checkAcousticIntegrity({ ...base.input, premaster: { left: badPmL, right: base.right } });
    expect(res.checks.find((c) => c.id === 'T10')?.ok).toBe(false);
  });

  // ---- Tier L (L1..L13) failing assertions
  it('L1: fails when momentary peak sits outside 60..85% or > 0.5 s from climaxSample', () => {
    const wrongClimax = checkAcousticLaw({
      ...base.input,
      mixPlan: { ...base.mixPlan, climaxSample: 2 * SR },
    });
    expect(wrongClimax.checks.find((c) => c.id === 'L1')?.ok).toBe(false);

    // Put huge peak at 20% of runtime
    const earlyL = base.left.slice();
    const earlyR = base.right.slice();
    for (let i = 1.8 * SR; i < 2.4 * SR; i++) {
      earlyL[i] = 0.8 * sin((TAU * 440 * i) / SR);
      earlyR[i] = earlyL[i];
    }
    const earlyRes = checkAcousticLaw({
      ...base.input,
      left: earlyL,
      right: earlyR,
      mixPlan: { ...base.mixPlan, climaxSample: Math.round(2.1 * SR) },
    });
    expect(earlyRes.checks.find((c) => c.id === 'L1')?.ok).toBe(false);
  });

  it('L2: fails when a rival momentary peak within 1.0 LU sits > 4.0 s from climax', () => {
    const rivalL = base.left.slice();
    const rivalR = base.right.slice();
    for (let i = Math.round(1.0 * SR); i < Math.round(1.6 * SR); i++) {
      rivalL[i] = 0.78 * sin((TAU * 1200 * i) / SR);
      rivalR[i] = rivalL[i];
    }
    const res = checkAcousticLaw({ ...base.input, left: rivalL, right: rivalR });
    expect(res.checks.find((c) => c.id === 'L2')?.ok).toBe(false);
  });

  it('L3: fails when > 3 foreground streams are declared or active concurrently', () => {
    const planFail = checkAcousticLaw({
      ...base.input,
      mixPlan: {
        ...base.mixPlan,
        stems: [
          ...base.mixPlan.stems,
          { trackId: 'extra', role: 'support', foreground: true, vaultRef: 'music.patches.glass_bell', gainCdB: 0, panPermille: 0 },
        ],
      },
    });
    expect(planFail.checks.find((c) => c.id === 'L3')?.ok).toBe(false);

    // 4 equal-level active stems
    const s = base.left.map((x) => x * 0.25);
    const stemFail = checkAcousticLaw({
      ...base.input,
      stems: [
        { id: 's1', foreground: true, left: s, right: s },
        { id: 's2', foreground: true, left: s, right: s },
        { id: 's3', foreground: true, left: s, right: s },
        { id: 's4', foreground: false, left: s, right: s },
      ],
    });
    expect(stemFail.checks.find((c) => c.id === 'L3')?.ok).toBe(false);
  });

  it('L4: fails when pre-hit vacuum is missing or > 200 ms (tightened from 250 ms)', () => {
    const badHit = 3 * SR;
    const noVac = checkAcousticLaw({
      ...base.input,
      mixPlan: {
        ...base.mixPlan,
        impacts: [{ riserStart: badHit - SR, vacuumStart: badHit - 5760, hit: badHit, bloomEnd: badHit + SR }],
      },
    });
    expect(noVac.checks.find((c) => c.id === 'L4')?.ok).toBe(false);

    // 230 ms vacuum (would pass old 250 ms cap, MUST fail tightened 200 ms cap)
    const vac230L = base.left.slice();
    const vac230R = base.right.slice();
    const hit = base.mixPlan.impacts[0].hit;
    for (let i = hit - Math.round(0.23 * SR); i < hit; i++) {
      vac230L[i] = 0.0001;
      vac230R[i] = 0.0001;
    }
    const fail230 = checkAcousticLaw({ ...base.input, left: vac230L, right: vac230R });
    expect(fail230.checks.find((c) => c.id === 'L4')?.ok).toBe(false);
  });

  it('L5: fails when hit crest 5 ms vs 50 ms is < 7.5 dB', () => {
    const n = 4 * SR;
    const swellL = new Float64Array(n);
    const swellR = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const v = 0.4 * sin(TAU * 440 * t);
      swellL[i] = v;
      swellR[i] = v;
    }
    const res = checkAcousticLaw({
      left: swellL,
      right: swellR,
      sampleRate: SR,
      mixPlan: { ...base.mixPlan, climaxSample: 3 * SR, impacts: [] },
    });
    expect(res.checks.find((c) => c.id === 'L5')?.ok).toBe(false);
  });

  it('L6: fails when bloom air side/mid is mono (outside [-4.0, +3.0] dB)', () => {
    const res = checkAcousticLaw({ ...base.input, left: base.left, right: base.left });
    expect(res.checks.find((c) => c.id === 'L6')?.ok).toBe(false);
  });

  it('L7: fails when spread400 < 12 dB (and checks LRA >= 11 LU for widescreen-noir >= 60 s)', () => {
    const flatN = 4 * SR;
    const flat = Float64Array.from({ length: flatN }, (_, i) => 0.25 * sin((TAU * 500 * i) / SR));
    const flatRes = checkAcousticLaw({ left: flat, right: flat, sampleRate: SR });
    expect(flatRes.checks.find((c) => c.id === 'L7')?.ok).toBe(false);

    // 60 s fixture with high spread400 (> 12 dB) but LRA ~ 9 LU: passes standard (8 LU), fails widescreen-noir (11 LU)
    const n60 = 60 * SR;
    const buf60 = new Float64Array(n60);
    for (let i = 0; i < n60; i++) {
      const t = i / SR;
      const amp = t < 45 ? 0.22 : 0.48;
      // 18 s of 1 s alternating 0.22 / 1.0 gives >10% of 400ms blocks ~13 dB quieter while 3s LRA stays ~9.3 LU
      const burst = t < 18 && Math.floor(t) % 2 === 0 ? 0.22 : 1;
      buf60[i] = amp * burst * sin(TAU * 440 * t);
    }
    const std60 = checkAcousticLaw({ left: buf60, right: buf60, sampleRate: SR, profile: 'engraved-chamber' });
    const noir60 = checkAcousticLaw({ left: buf60, right: buf60, sampleRate: SR, profile: 'widescreen-noir' });
    expect(std60.checks.find((c) => c.id === 'L7')?.ok).toBe(true);
    expect(noir60.checks.find((c) => c.id === 'L7')?.ok).toBe(false);
  });

  it('L8: fails when climax contrast vs pre-climax median is < 6.0 LU', () => {
    const flatN = 8 * SR;
    const flat = Float64Array.from({ length: flatN }, (_, i) => 0.3 * sin((TAU * 330 * i) / SR));
    const res = checkAcousticLaw({
      left: flat,
      right: flat,
      sampleRate: SR,
      mixPlan: { ...base.mixPlan, climaxSample: 6 * SR },
    });
    expect(res.checks.find((c) => c.id === 'L8')?.ok).toBe(false);
  });

  it('L9: fails when a stem holds a static tone > 400 ms (within 0.5 dB and 1% centroid)', () => {
    const drone = Float64Array.from({ length: 2 * SR }, (_, i) => 0.25 * sin((TAU * 220 * i) / SR));
    const res = checkAcousticLaw({
      ...base.input,
      stems: [...base.stems, { id: 'drone', left: drone, right: drone }],
    });
    expect(res.checks.find((c) => c.id === 'L9')?.ok).toBe(false);
  });

  it('L10: fails when 20..90 Hz or 90..150 Hz side/mid exceeds mono ceiling', () => {
    const wideSubL = base.left.slice();
    const wideSubR = base.right.slice();
    for (let i = 0; i < wideSubL.length; i++) {
      const t = i / SR;
      wideSubL[i] += 0.25 * sin(TAU * 55 * t);
      wideSubR[i] -= 0.25 * sin(TAU * 55 * t); // pure side sub!
    }
    const resSub = checkAcousticLaw({ ...base.input, left: wideSubL, right: wideSubR });
    expect(resSub.checks.find((c) => c.id === 'L10')?.ok).toBe(false);

    const wide120L = base.left.slice();
    const wide120R = base.right.slice();
    for (let i = 0; i < wide120L.length; i++) {
      const t = i / SR;
      wide120L[i] += 0.25 * sin(TAU * 120 * t);
      wide120R[i] -= 0.25 * sin(TAU * 120 * t);
    }
    const res120 = checkAcousticLaw({ ...base.input, left: wide120L, right: wide120R });
    expect(res120.checks.find((c) => c.id === 'L10')?.ok).toBe(false);
  });

  it('L11: fails when spectral balance (<250 Hz >= 65% or snap/air outside windows)', () => {
    const muddy = Float64Array.from({ length: 2 * SR }, (_, i) => 0.4 * sin((TAU * 80 * i) / SR));
    const res = checkAcousticLaw({ left: muddy, right: muddy, sampleRate: SR });
    expect(res.checks.find((c) => c.id === 'L11')?.ok).toBe(false);
  });

  it('L12: fails when pull sheet vaultPct < 80 or ok === false', () => {
    const lowPct = checkAcousticLaw({ ...base.input, pullSheet: { vaultPct: 75, ok: true } });
    expect(lowPct.checks.find((c) => c.id === 'L12')?.ok).toBe(false);
    const notOk = checkAcousticLaw({ ...base.input, pullSheet: { vaultPct: 95, ok: false } });
    expect(notOk.checks.find((c) => c.id === 'L12')?.ok).toBe(false);
  });

  it('L13: fails when non-percussion non-ostinato onsets exceed 4 per second', () => {
    const res = checkAcousticLaw({
      ...base.input,
      nonPercOnsetsSec: [1.0, 1.15, 1.3, 1.45, 1.6, 1.75], // 6 onsets in < 1 s
    });
    expect(res.checks.find((c) => c.id === 'L13')?.ok).toBe(false);
  });

  it('provides all 6 profile windows and evaluates Tier A advisories without failing Tier T/L', () => {
    expect(Object.keys(SONIC_MIX_PROFILE_WINDOWS)).toEqual([
      'gloss-pulse',
      'engraved-chamber',
      'break-telemetry',
      'widescreen-noir',
      'liminal-hush',
      'poster-optical',
    ]);
    const res = runMusicGate({
      ...base.input,
      limiterGrDb: { maxDb: 7.5, p95Db: 4.0 },
    });
    expect(res.pass).toBe(true);
    expect(res.advisories.some((a) => a.startsWith('A.limiter_gr'))).toBe(true);
  });
});

describe('Gate 9 Music Sight Plate PNG Determinism & Palette', () => {
  const base = buildPassingFixture();

  it('renders a deterministic 960x640 Copperplate PNG with valid magic bytes and zero #FFE845', () => {
    const a = runMusicGate({ ...base.input, sightPlateTitle: 'Burin Nocturne' });
    const b = runMusicGate({ ...base.input, sightPlateTitle: 'Burin Nocturne' });
    expect(a.plate).toBeDefined();
    expect(b.plate).toBeDefined();
    const pngA = a.plate!.png;
    const pngB = b.plate!.png;

    expect(Array.from(pngA.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(pngChunkNames(pngA)).toEqual(['IHDR', 'IDAT', 'IEND']);
    const decoded = decodePng(pngA);
    expect([decoded.width, decoded.height]).toEqual([MUSIC_SIGHT_PLATE_SIZE.width, MUSIC_SIGHT_PLATE_SIZE.height]);
    expect(a.plate!.sha256).toBe(b.plate!.sha256);
    expect(sha256Hex(pngA)).toBe(sha256Hex(pngB));

    // Verify no cartoon yellow (#FFE845 = 255, 232, 69) anywhere in plate pixels
    for (let i = 0; i < decoded.rgba.length; i += 4) {
      const isYellow = decoded.rgba[i] === 255 && decoded.rgba[i + 1] === 232 && decoded.rgba[i + 2] === 69;
      expect(isYellow).toBe(false);
    }
  });
});

describe('Provenance Receipt 1.1.0 & Ed25519 Verification', () => {
  function sampleReceipt(): SakugraMusicReceipt {
    const wavBytes = utf8('RIFF-dummy-wav');
    return createMusicReceipt({
      bundleId: 'burin-nocturne',
      seed: 1414,
      projectSalt: '0123456789abcdef0123456789abcdef',
      engineBuild: { composer: '0.1.0', engine: '0.1.0', chain: 2 },
      authorship: { composition: 'rule_engine', human_inputs: [] },
      styleCartridges: ['B07'],
      kernels: ['maritime_cluster_1bit'],
      assets: [{ path: 'master_48k24.wav', bytes: wavBytes.byteLength, sha256: sha256Hex(wavBytes), format: 'wav' }],
      audio: {
        score_sha256: 'a'.repeat(64),
        master: { pcm_sha256: 'b'.repeat(64), pcm_format: 's24le', lufs_i: -14.0, true_peak_dbtp: -1.1 },
        instruments: [
          {
            vault_id: 'music.patches.felt_piano',
            manifest_sha256: 'c'.repeat(64),
            license: 'LicenseRef-Sakugra-Studio-Original',
            source: 'deterministic_dsp',
          },
        ],
        dsp: [{ preset_id: 's_b1_felt', module_sha256: 'd'.repeat(64) }],
        pull_sheet: { vault_pct: 100, ok: true },
        merkle: { chunk: 'bar', root: 'e'.repeat(64) },
        similarity: { result: 'no_match_in_corpus' },
      },
    });
  }

  it('verifies valid 1.1.0 receipt via both verifyMusicReceipt and verifyProvenanceReceipt', () => {
    const r = sampleReceipt();
    expect(verifyMusicReceipt(r)).toEqual([]);
    expect(verifyProvenanceReceipt(r)).toEqual([]);
  });

  it('fails verification when zero_ai_attestation, authorship, or audio.master.pcm_sha256 is tampered', () => {
    const r = sampleReceipt();

    const tamperedSamples: SakugraMusicReceipt = {
      ...r,
      zero_ai_attestation: { ...r.zero_ai_attestation, ai_generated_samples: 1 as unknown as 0 },
    };
    expect(verifyMusicReceipt(tamperedSamples).length).toBeGreaterThanOrEqual(2);
    expect(verifyProvenanceReceipt(tamperedSamples).length).toBeGreaterThanOrEqual(2);

    const tamperedAuthorship: SakugraMusicReceipt = {
      ...r,
      authorship: { ...r.authorship, composition: 'human' },
    };
    expect(verifyMusicReceipt(tamperedAuthorship)[0]).toMatch(/tree_sha256 mismatch/);
    expect(verifyProvenanceReceipt(tamperedAuthorship)[0]).toMatch(/tree_sha256 mismatch/);

    const tamperedPcm: SakugraMusicReceipt = {
      ...r,
      audio: { ...r.audio, master: { ...r.audio.master, pcm_sha256: 'f'.repeat(64) } },
    };
    expect(verifyMusicReceipt(tamperedPcm)[0]).toMatch(/tree_sha256 mismatch/);
    expect(verifyProvenanceReceipt(tamperedPcm)[0]).toMatch(/tree_sha256 mismatch/);

    const tamperedPullSheet: SakugraMusicReceipt = {
      ...r,
      audio: { ...r.audio, pull_sheet: { vault_pct: 50, ok: false } },
    };
    expect(verifyMusicReceipt(tamperedPullSheet).length).toBeGreaterThanOrEqual(2);
  });

  it('supports optional WebCrypto Ed25519 signature creation and verification', async () => {
    const kp = (await globalThis.crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
    const r = sampleReceipt();
    const signed = await signMusicReceiptEd25519(r, kp.privateKey, kp.publicKey);
    expect(await verifyMusicReceiptEd25519(signed, undefined, { requireSignature: true })).toEqual([]);

    const badSig: SakugraMusicReceipt = {
      ...signed,
      signature: { ...signed.signature!, sig_hex: '00'.repeat(64) },
    };
    const errs = await verifyMusicReceiptEd25519(badSig, undefined, { requireSignature: true });
    expect(errs.some((e) => e.includes('Ed25519'))).toBe(true);
  });
});

describe('Gate 9 Music Purity & File Size Invariants', () => {
  it('enforces detMath purity (zero forbidden Math.*, **, Date, localeCompare) and < 35 KB size', () => {
    const files = [
      '../src/acousticIntegrity.ts',
      '../src/acousticLaw.ts',
      '../src/musicGate.ts',
      '../src/acousticSightMusic.ts',
    ];
    for (const f of files) {
      const url = new URL(f, import.meta.url);
      const src = readFileSync(url, 'utf8');
      expect(Buffer.byteLength(src, 'utf8'), f).toBeLessThan(35 * 1024);
      expect(src.includes('\r\n'), f).toBe(false);
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(codeOnly, f).not.toMatch(/Math\.(sin|cos|tan|exp|log|log10|log2|pow|atan2|hypot|cbrt|random)\b/);
      expect(codeOnly, f).not.toMatch(/\*\*/);
      expect(codeOnly, f).not.toMatch(/\bnew Date\b|\bDate\.now\b|\.localeCompare\b/);
    }
    const receiptSrc = readFileSync(new URL('../../../packages/contracts/src/music/receipt.ts', import.meta.url), 'utf8');
    expect(receiptSrc).not.toMatch(/from 'node:/);
  });
});
