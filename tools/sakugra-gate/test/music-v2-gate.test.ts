import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TAU,
  cos,
  decodePng,
  exp,
  getComfortTargetsForProfile,
  pngChunkNames,
  sha256Hex,
  sin,
  type MixPlan,
  type Score,
} from '../../../packages/contracts/src/index.ts';
import {
  MUSIC_SIGHT_PLATE_SIZE,
  checkAcousticIntegrity,
  checkAcousticLaw,
  runMusicGate,
  type MusicGateStemInput,
} from '../src/musicGate.ts';

const SR = 48_000;

function readWav24Stereo(wavPath: string): { left: Float64Array; right: Float64Array; sampleRate: number } {
  const buf = readFileSync(wavPath);
  const riff = buf.toString('ascii', 0, 4);
  const wave = buf.toString('ascii', 8, 12);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error(`Invalid WAV header in ${wavPath}`);
  }
  let offset = 12;
  let sampleRate = 48_000;
  let channels = 2;
  let bitsPerSample = 24;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bitsPerSample = buf.readUInt16LE(body + 14);
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = size;
      break;
    }
    offset = body + size + (size & 1);
  }
  if (dataOffset < 0 || bitsPerSample !== 24 || channels !== 2) {
    throw new Error(`Unsupported WAV format in ${wavPath}: ch=${channels}, bits=${bitsPerSample}`);
  }
  const frames = Math.floor(dataSize / 6);
  const left = new Float64Array(frames);
  const right = new Float64Array(frames);
  let p = dataOffset;
  for (let i = 0; i < frames; i++) {
    let l = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16);
    if (l & 0x800000) l |= ~0xffffff;
    let r = buf[p + 3] | (buf[p + 4] << 8) | (buf[p + 5] << 16);
    if (r & 0x800000) r |= ~0xffffff;
    left[i] = l / 8388608;
    right[i] = r / 8388608;
    p += 6;
  }
  return { left, right, sampleRate };
}

function makeSimpleScore(opts: {
  cartridge?: string;
  totalFrames?: number;
  spq?: [number, number];
  sections: { id: string; role: 'intro' | 'theme' | 'build' | 'hush' | 'drop' | 'outro'; startBar: number; bars: number }[];
  vacuumEndSample?: number;
  vacuumFrames?: number;
}): Score {
  const spq = opts.spq ?? [24000, 1]; // 120 BPM at 48 kHz -> 2.0 s/bar
  const totalFrames = opts.totalFrames ?? 600;
  return {
    schema: 'sakugra.score/1',
    id: 'test-v2-score',
    seed: 42,
    salt: 'test_v2_salt',
    composerVersion: '0.2.0',
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames },
    tempo: [{ tick: 0, sample: 0, spq }],
    meter: [{ tick: 0, num: 4, den: 4 }],
    key: { tonicPc: 0, mode: 'aeolian' },
    brief: { arc: 'steady pulse lifts into warm drop', heroes: ['lead'], climaxTick: 11520 },
    sonic: { cartridge: opts.cartridge ?? 'S-A1', visual: ['A01'] },
    tension: [[0, 400], [600, 1000], [1000, 200]],
    anchors: [],
    song: {
      sections: opts.sections.map((s) => ({ ...s, energy: s.role === 'drop' ? 1000 : 500, order: [] })),
      patterns: [],
      tracks: [],
      chords: [],
      automation: [],
      cues:
        opts.vacuumEndSample !== undefined
          ? [{ kind: 'vacuum', endSample: opts.vacuumEndSample, frames: opts.vacuumFrames ?? 6 }]
          : [],
    },
    takes: [],
    locks: [],
    authorship: 'rule_engine',
  };
}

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
  const a0 = 1 + al;
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = (b0 * x[i] + b1 * x1 + b0 * x2 + 2 * c * y1 - (1 - al) * y2) / a0;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}

/** Scale stereo buffer in-place so its integrated LUFS equals `targetLufs`. */
function scaleToLufs(left: Float64Array, right: Float64Array, targetLufs: number): void {
  const cur = checkAcousticIntegrity({ left, right, sampleRate: SR }).metrics.integratedLufs;
  const gain = Math.pow(10, (targetLufs - cur) / 20);
  for (let i = 0; i < left.length; i++) {
    left[i] *= gain;
    right[i] *= gain;
  }
}

/**
 * 12-second (6 bars @ 120 BPM = 2s/bar) synthetic cue engineered to pass ALL Gate 9 v2 checks
 * on `gloss-pulse` (`S-A1`, nominal -15 LUFS):
 *   bar 0..1 (0..4s): theme
 *   bar 2    (4..6s): build
 *   bar 3    (6..8s): hush (alive, vacuum 7.88..8.00s = 120 ms)
 *   bar 4    (8..10s): drop (+3 LU above theme)
 *   bar 5    (10..12s): outro (smooth tail <= -45 dBFS in final 250 ms)
 */
function buildV2PassingCue(profile = 'gloss-pulse'): {
  left: Float64Array;
  right: Float64Array;
  score: Score;
  mixPlan: MixPlan;
} {
  const targets = getComfortTargetsForProfile(profile);
  const frames = 720; // 12.0 s
  const n = frames * 800; // 576,000 samples
  const hitSample = 8 * SR; // 8.0 s
  const vacStart = hitSample - Math.round(0.12 * SR); // 120 ms vacuum
  const bloomEnd = hitSample + Math.round(1.4 * SR);

  const rngL = makePrng(701);
  const rngR = makePrng(702);
  const airL = biquad(biquad(Float64Array.from({ length: n }, () => rngL()), 'hp', 9000), 'lp', 14500);
  const airR = biquad(biquad(Float64Array.from({ length: n }, () => rngR()), 'hp', 9000), 'lp', 14500);

  const left = new Float64Array(n);
  const right = new Float64Array(n);
  let phSub = 0;
  let phBodyL = 0;
  let phBodyR = 0;

  for (let i = 0; i < n; i++) {
    const t = i / SR;
    let env = 0.24; // theme (0..4s)
    if (t >= 4.0 && t < 6.0) {
      env = 0.26; // build
    } else if (t >= 6.0 && i < vacStart) {
      // alive hush (audible > -45 dBFS, no dead air, ~8 LU below drop)
      env = 0.13 + 0.09 * ((t - 6.0) / 1.88);
    } else if (i >= vacStart && i < hitSample) {
      env = 0.0005; // 120 ms declared vacuum (~ -66 dB below hit)
    } else if (t >= 8.0 && t < 10.0) {
      // drop: ~+3.2 LU above theme across the whole section
      const dt = t - 8.0;
      const swell = dt < 0.02 ? 0.15 : 1.0;
      env = swell * 0.36;
    } else if (t >= 10.0) {
      // outro: resolves gently to <= -48 dBFS in final 250 ms
      const u = (t - 10.0) / 2.0;
      env = 0.24 * exp(-u * 3.8) * (t > 11.7 ? Math.max(0, (12.0 - t) / 0.3) : 1);
    }
    const edgeIn = t < 0.05 ? t / 0.05 : 1;
    const mod = 0.85 + 0.15 * sin(TAU * 2.2 * t);

    const fSub = 62 + 8 * sin(TAU * 0.5 * t);
    phSub += (TAU * fSub) / SR;
    const fBody = 440 + 90 * sin(TAU * 0.8 * t);
    phBodyL += (TAU * fBody * 1.003) / SR;
    phBodyR += (TAU * fBody * 0.997) / SR;

    const sub = 0.35 * sin(phSub);
    const bodyL = 0.42 * (sin(phBodyL) + 0.35 * sin(2 * phBodyL));
    const bodyR = 0.42 * (sin(phBodyR) + 0.35 * sin(2 * phBodyR));
    const snap = 0.16 * sin(TAU * 3100 * t + 0.9 * sin(TAU * 380 * t));
    const airGain = i >= hitSample && i < bloomEnd ? 0.35 : 0.2;

    left[i] = edgeIn * env * mod * (sub + bodyL + snap + airGain * airL[i]);
    right[i] = edgeIn * env * mod * (sub + bodyR + snap + airGain * airR[i]);
  }

  // Crisp 5 ms hit transient at hitSample (crest >= 7 dB without spiking peak above ceiling)
  for (let k = 0; k < Math.round(0.015 * SR); k++) {
    const dt = k / SR;
    const burst = 0.55 * exp(-dt / 0.0025) * sin(TAU * 2800 * dt);
    left[hitSample + k] += burst;
    right[hitSample + k] += burst;
  }

  scaleToLufs(left, right, targets.integratedNominalLufs - 0.8);

  const score = makeSimpleScore({
    cartridge: targets.cartridgeId,
    totalFrames: frames,
    sections: [
      { id: 'theme', role: 'theme', startBar: 0, bars: 2 },
      { id: 'build', role: 'build', startBar: 2, bars: 1 },
      { id: 'hush', role: 'hush', startBar: 3, bars: 1 },
      { id: 'drop', role: 'drop', startBar: 4, bars: 1 },
      { id: 'outro', role: 'outro', startBar: 5, bars: 1 },
    ],
    vacuumEndSample: hitSample,
    vacuumFrames: 7,
  });

  const mixPlan: MixPlan = {
    schema: 'sakugra.mixplan/1',
    profile: targets.profile,
    climaxSample: hitSample,
    stems: [
      { trackId: 'drums', role: 'kick', foreground: true, vaultRef: 'audio.foley.landing_thump', gainCdB: 0, panPermille: 0 },
      { trackId: 'bass', role: 'bass', foreground: true, vaultRef: 'music.patches.warm_bass', gainCdB: 0, panPermille: 0 },
      { trackId: 'music', role: 'lead', foreground: true, vaultRef: 'music.patches.felt_piano', gainCdB: 0, panPermille: 0 },
    ],
    ducks: [],
    impacts: [{ riserStart: hitSample - SR, vacuumStart: vacStart, hit: hitSample, bloomEnd }],
    declaredSilences: [[vacStart, hitSample]],
    sectionGainCdB: [],
    master: {
      targetLufsCenti: Math.round(targets.integratedNominalLufs * 100),
      ceilingCdBtp: -100,
      deliveryCeilingCdBtp: -220,
      monoBelowHz: 120,
      bits: 24,
    },
    corrections: [],
  };

  return { left, right, score, mixPlan };
}

describe('Gate 9 v2 Purity & Size Invariants', () => {
  it('keeps acousticLaw.ts < 34,000 bytes and all gate src files < 35 KB, LF-only, detMath-pure', () => {
    const files = [
      '../src/acousticComfort.ts',
      '../src/acousticIntegrity.ts',
      '../src/acousticLaw.ts',
      '../src/musicGate.ts',
      '../src/acousticSightMusic.ts',
    ];
    for (const f of files) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      const bytes = Buffer.byteLength(src, 'utf8');
      expect(bytes, f).toBeLessThan(35 * 1024);
      if (f === '../src/acousticLaw.ts') {
        expect(bytes, 'acousticLaw.ts must be < 34,000 bytes').toBeLessThan(34_000);
      }
      expect(src.includes('\r\n'), f).toBe(false);
      const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(codeOnly, f).not.toMatch(/Math\.(sin|cos|tan|exp|log|log10|log2|pow|atan2|hypot|cbrt|random)\b/);
      expect(codeOnly, f).not.toMatch(/\*\*/);
      expect(codeOnly, f).not.toMatch(/\bnew Date\b|\bDate\.now\b|\.localeCompare\b|\bIntl\b/);
    }
  });
});

describe('Gate 9 v2 Revised Rules (T1, L1, L3, L4, L5, L6, L7, L8, L11, A.negative_space)', () => {
  const base = buildV2PassingCue('gloss-pulse');

  it('passes all Tier T and Tier L (L1..L19) checks on a compliant v2 reference cue', () => {
    const res = runMusicGate({
      left: base.left,
      right: base.right,
      sampleRate: SR,
      profile: 'gloss-pulse',
      score: base.score,
      mixPlan: base.mixPlan,
      limiterGrDb: { maxDb: 2.1, p95Db: 0.7 },
      eqMovesDb: [0.5, -1.2, 1.8],
      nonPercOnsetsSec: [0.5, 1.5, 2.5, 8.2],
      gateVersion: 2,
      renderSightPlate: false,
    });
    expect(res.failures).toEqual([]);
    expect(res.pass).toBe(true);
    expect(res.tierTPass).toBe(true);
    expect(res.tierLPass).toBe(true);
    for (const id of ['L14', 'L15', 'L16', 'L17', 'L18', 'L19']) {
      expect(res.checks.find((c) => c.id === id)?.ok, id).toBe(true);
    }
  });

  it('T1 v2: enforces per-profile [nominal - 4.0, nominal + 0.5] LUFS', () => {
    const n = 2 * SR;
    const mkTone = (targetLufs: number): { l: Float64Array; r: Float64Array } => {
      const l = Float64Array.from({ length: n }, (_, i) => 0.2 * sin((TAU * 440 * i) / SR));
      const r = l.slice();
      scaleToLufs(l, r, targetLufs);
      return { l, r };
    };
    const atM18 = mkTone(-18.0);
    const atM21 = mkTone(-21.0);
    const atM14 = mkTone(-14.0);
    const atM25 = mkTone(-25.0);

    // widescreen-noir nominal -18 => [-22.0, -17.5]
    expect(checkAcousticIntegrity({ left: atM18.l, right: atM18.r, profile: 'widescreen-noir', gateVersion: 2 }).checks.find((c) => c.id === 'T1')?.ok).toBe(true);
    expect(checkAcousticIntegrity({ left: atM21.l, right: atM21.r, profile: 'widescreen-noir', gateVersion: 2 }).checks.find((c) => c.id === 'T1')?.ok).toBe(true);
    expect(checkAcousticIntegrity({ left: atM14.l, right: atM14.r, profile: 'widescreen-noir', gateVersion: 2 }).checks.find((c) => c.id === 'T1')?.ok).toBe(false);
    // liminal-hush nominal -20 => [-24.0, -19.5]
    expect(checkAcousticIntegrity({ left: atM21.l, right: atM21.r, profile: 'liminal-hush', gateVersion: 2 }).checks.find((c) => c.id === 'T1')?.ok).toBe(true);
    expect(checkAcousticIntegrity({ left: atM18.l, right: atM18.r, profile: 'liminal-hush', gateVersion: 2 }).checks.find((c) => c.id === 'T1')?.ok).toBe(false);
    expect(checkAcousticIntegrity({ left: atM25.l, right: atM25.r, profile: 'liminal-hush', gateVersion: 2 }).checks.find((c) => c.id === 'T1')?.ok).toBe(false);
  });

  it('L1 v2: accepts momentary peak anywhere inside drop section (> 0.5 s after climax) and fails outside drop', () => {
    const n = 10 * SR;
    const score = makeSimpleScore({
      totalFrames: 600,
      sections: [
        { id: 'theme', role: 'theme', startBar: 0, bars: 3 }, // 0..6s
        { id: 'drop', role: 'drop', startBar: 3, bars: 2 },   // 6..10s
      ],
    });
    // Peak at 9.2 s (inside drop, 3.2 s after climaxSample=6s -> passes v2, fails v1!)
    const lateDrop = Float64Array.from({ length: n }, (_, i) => {
      const t = i / SR;
      const amp = t >= 8.8 && t <= 9.6 ? 0.45 : 0.15;
      return amp * sin(TAU * 440 * t);
    });
    const passV2 = checkAcousticLaw({
      left: lateDrop,
      right: lateDrop,
      score,
      mixPlan: { ...base.mixPlan, climaxSample: 6 * SR },
      gateVersion: 2,
    });
    expect(passV2.checks.find((c) => c.id === 'L1')?.ok).toBe(true);

    // Peak at 2.0 s (inside theme -> fails v2)
    const earlyTheme = Float64Array.from({ length: n }, (_, i) => {
      const t = i / SR;
      const amp = t >= 1.5 && t <= 2.5 ? 0.5 : 0.15;
      return amp * sin(TAU * 440 * t);
    });
    const failV2 = checkAcousticLaw({ left: earlyTheme, right: earlyTheme, score, gateVersion: 2 });
    expect(failV2.checks.find((c) => c.id === 'L1')?.ok).toBe(false);
  });

  it('L3 v2: fuses drums+foley and excludes verb; fails when 4 distinct fused streams are active', () => {
    const n = SR;
    const mk = (freq: number): Float64Array =>
      Float64Array.from({ length: n }, (_, i) => 0.15 * sin((TAU * freq * i) / SR));
    const fiveFusedToThree: MusicGateStemInput[] = [
      { id: 'drums', bus: 'drums', left: mk(90), right: mk(90) },
      { id: 'foley', bus: 'foley', left: mk(2400), right: mk(2400) },
      { id: 'bass', bus: 'bass', left: mk(120), right: mk(120) },
      { id: 'music', bus: 'music', left: mk(440), right: mk(440) },
      { id: 'verb', bus: 'verb', left: mk(660), right: mk(660) },
    ];
    const passRes = checkAcousticLaw({
      left: mk(440),
      right: mk(440),
      stems: fiveFusedToThree,
      gateVersion: 2,
    });
    expect(passRes.checks.find((c) => c.id === 'L3')?.ok).toBe(true);
    expect(passRes.metrics.maxActiveForegroundStems).toBe(3);

    const fourDistinct: MusicGateStemInput[] = [
      { id: 'drums', bus: 'drums', left: mk(90), right: mk(90) },
      { id: 'bass', bus: 'bass', left: mk(120), right: mk(120) },
      { id: 'music', bus: 'music', left: mk(440), right: mk(440) },
      { id: 'vo', bus: 'vo', left: mk(880), right: mk(880) },
    ];
    const failRes = checkAcousticLaw({
      left: mk(440),
      right: mk(440),
      stems: fourDistinct,
      gateVersion: 2,
    });
    expect(failRes.checks.find((c) => c.id === 'L3')?.ok).toBe(false);
    expect(failRes.metrics.maxActiveForegroundStems).toBe(4);
  });

  it('L4 & L5 v2: enforces 6.0 dB crest (hard A-D/F, advisory S-E1) and S-E1 12 dB / 40..200 ms soft dip', () => {
    const n = 4 * SR;
    const hit = 2 * SR;
    const vacStart = hit - Math.round(0.055 * SR); // 55 ms soft dip
    const softDip = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      let env = 0.25;
      if (i >= vacStart && i < hit) env = 0.04; // ~16 dB dip (< 24 dB, >= 12 dB)
      else if (i >= hit) env = 0.32;
      softDip[i] = env * sin(TAU * 440 * t);
    }
    const plan: MixPlan = {
      ...base.mixPlan,
      impacts: [{ riserStart: hit - SR, vacuumStart: vacStart, hit, bloomEnd: hit + SR }],
    };

    // On liminal-hush (S-E1): 55 ms / 16 dB dip PASSES L4, and low crest L5 is advisory (Tier A)
    const e1 = checkAcousticLaw({ left: softDip, right: softDip, profile: 'liminal-hush', mixPlan: plan, gateVersion: 2 });
    expect(e1.checks.find((c) => c.id === 'L4')?.ok).toBe(true);
    const e1L5 = e1.checks.find((c) => c.id === 'L5');
    expect(e1L5?.tier).toBe('A');
    expect(e1.failures.some((f) => f.startsWith('L5'))).toBe(false);

    // On gloss-pulse (S-A1): same 55 ms / 16 dB dip FAILS L4 and low crest FAILS hard Tier L L5
    const a1 = checkAcousticLaw({ left: softDip, right: softDip, profile: 'gloss-pulse', mixPlan: plan, gateVersion: 2 });
    expect(a1.checks.find((c) => c.id === 'L4')?.ok).toBe(false);
    const a1L5 = a1.checks.find((c) => c.id === 'L5');
    expect(a1L5?.tier).toBe('L');
    expect(a1L5?.ok).toBe(false);

    // Hit crest ~6.6 dB passes v2 (>= 6.0) on gloss-pulse while failing v1 (>= 7.5)
    const modCrest = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      let env = 0.2;
      if (i >= hit - Math.round(0.1 * SR) && i < hit) env = 0.001;
      else if (i >= hit && i < hit + Math.round(0.005 * SR)) env = 0.48;
      else if (i >= hit + Math.round(0.005 * SR)) env = 0.22;
      modCrest[i] = env * sin(TAU * 600 * t);
    }
    const plan2: MixPlan = {
      ...base.mixPlan,
      impacts: [{ riserStart: hit - SR, vacuumStart: hit - Math.round(0.1 * SR), hit, bloomEnd: hit + SR }],
    };
    const crestV2 = checkAcousticLaw({ left: modCrest, right: modCrest, profile: 'gloss-pulse', mixPlan: plan2, gateVersion: 2 });
    const crestV1 = checkAcousticLaw({ left: modCrest, right: modCrest, profile: 'gloss-pulse', mixPlan: plan2, gateVersion: 1 });
    expect(crestV2.metrics.minHitCrestDb).toBeGreaterThanOrEqual(6.0);
    expect(crestV2.metrics.minHitCrestDb).toBeLessThan(7.5);
    expect(crestV2.checks.find((c) => c.id === 'L5')?.ok).toBe(true);
    expect(crestV1.checks.find((c) => c.id === 'L5')?.ok).toBe(false);
  });

  it('L6 v2: passes when bloom air band is absent (< -45 dBFS) and fails loud out-of-bounds air', () => {
    const n = 2 * SR;
    // Pure 400 Hz tone: zero air (< -45 dBFS)
    const noAir = Float64Array.from({ length: n }, (_, i) => 0.25 * sin((TAU * 400 * i) / SR));
    expect(checkAcousticLaw({ left: noAir, right: noAir, gateVersion: 2 }).checks.find((c) => c.id === 'L6')?.ok).toBe(true);
    expect(checkAcousticLaw({ left: noAir, right: noAir, gateVersion: 1 }).checks.find((c) => c.id === 'L6')?.ok).toBe(false);

    // Loud pure-side 11 kHz air (+infinity side/mid -> fails v2)
    const badAirL = Float64Array.from({ length: n }, (_, i) => 0.2 * sin((TAU * 400 * i) / SR) + 0.1 * sin((TAU * 11000 * i) / SR));
    const badAirR = Float64Array.from({ length: n }, (_, i) => 0.2 * sin((TAU * 400 * i) / SR) - 0.1 * sin((TAU * 11000 * i) / SR));
    expect(checkAcousticLaw({ left: badAirL, right: badAirR, gateVersion: 2 }).checks.find((c) => c.id === 'L6')?.ok).toBe(false);
  });

  it('L7 v2: enforces spread400 window [7, 16] dB ([5, 14] for liminal-hush)', () => {
    const n = 10 * SR;
    // ~9 dB spread -> passes v2 gloss-pulse [7,16], fails v1 (>= 12)
    const midSpread = Float64Array.from({ length: n }, (_, i) => {
      const t = i / SR;
      const amp = t < 2.5 ? 0.10 : 0.28;
      return amp * sin(TAU * 440 * t);
    });
    const mV2 = checkAcousticLaw({ left: midSpread, right: midSpread, profile: 'gloss-pulse', gateVersion: 2 });
    expect(mV2.metrics.spread400Db).toBeGreaterThanOrEqual(7);
    expect(mV2.metrics.spread400Db).toBeLessThanOrEqual(11.5);
    expect(mV2.checks.find((c) => c.id === 'L7')?.ok).toBe(true);

    // ~19 dB canyon -> fails v2 (> 16)
    const canyon = Float64Array.from({ length: n }, (_, i) => {
      const t = i / SR;
      const amp = t < 2.5 ? 0.035 : 0.35;
      return amp * sin(TAU * 440 * t);
    });
    expect(checkAcousticLaw({ left: canyon, right: canyon, profile: 'gloss-pulse', gateVersion: 2 }).checks.find((c) => c.id === 'L7')?.ok).toBe(false);

    // ~6 dB spread -> passes liminal-hush [5, 14], fails gloss-pulse [7, 16]
    const gentle = Float64Array.from({ length: n }, (_, i) => {
      const t = i / SR;
      const amp = t < 2.5 ? 0.14 : 0.28;
      return amp * sin(TAU * 440 * t);
    });
    expect(checkAcousticLaw({ left: gentle, right: gentle, profile: 'liminal-hush', gateVersion: 2 }).checks.find((c) => c.id === 'L7')?.ok).toBe(true);
    expect(checkAcousticLaw({ left: gentle, right: gentle, profile: 'gloss-pulse', gateVersion: 2 }).checks.find((c) => c.id === 'L7')?.ok).toBe(false);
  });

  it('L8 v2: enforces drop minus theme contrast in [+1.5, +5.0] LU ([0.0, +3.5] for liminal-hush)', () => {
    const n = 8 * SR;
    const score = makeSimpleScore({
      totalFrames: 480,
      sections: [
        { id: 'theme', role: 'theme', startBar: 0, bars: 2 }, // 0..4s
        { id: 'drop', role: 'drop', startBar: 2, bars: 2 },   // 4..8s
      ],
    });
    const mkContrast = (dropGainDb: number): Float64Array => {
      const g = Math.pow(10, dropGainDb / 20);
      return Float64Array.from({ length: n }, (_, i) => (i < 4 * SR ? 0.15 : 0.15 * g) * sin((TAU * 440 * i) / SR));
    };
    const plus3 = mkContrast(3.0);
    const plus7 = mkContrast(7.0);
    const plus08 = mkContrast(0.8);

    expect(checkAcousticLaw({ left: plus3, right: plus3, score, profile: 'gloss-pulse', gateVersion: 2 }).checks.find((c) => c.id === 'L8')?.ok).toBe(true);
    expect(checkAcousticLaw({ left: plus7, right: plus7, score, profile: 'gloss-pulse', gateVersion: 2 }).checks.find((c) => c.id === 'L8')?.ok).toBe(false);
    expect(checkAcousticLaw({ left: plus08, right: plus08, score, profile: 'gloss-pulse', gateVersion: 2 }).checks.find((c) => c.id === 'L8')?.ok).toBe(false);
    expect(checkAcousticLaw({ left: plus08, right: plus08, score, profile: 'liminal-hush', gateVersion: 2 }).checks.find((c) => c.id === 'L8')?.ok).toBe(true);
  });

  it('L11 v2: enforces upper limits only in Tier L and reports lower bounds as Tier A advisories', () => {
    const n = 2 * SR;
    // Warm body-heavy signal (440 Hz only: sub250=0%, snap<<-14, air<<-20)
    const warm = Float64Array.from({ length: n }, (_, i) => 0.25 * sin((TAU * 440 * i) / SR));
    const warmV2 = checkAcousticLaw({ left: warm, right: warm, gateVersion: 2 });
    expect(warmV2.checks.find((c) => c.id === 'L11')?.ok).toBe(true);
    expect(warmV2.advisories.some((a) => a.startsWith('A.l11_snap_floor'))).toBe(true);
    expect(warmV2.advisories.some((a) => a.startsWith('A.l11_air_floor'))).toBe(true);

    // Harsh 4 kHz dominance (snap > -8 dB) -> fails Tier L L11
    const harsh = Float64Array.from({ length: n }, (_, i) => 0.25 * sin((TAU * 4000 * i) / SR));
    expect(checkAcousticLaw({ left: harsh, right: harsh, gateVersion: 2 }).checks.find((c) => c.id === 'L11')?.ok).toBe(false);
  });

  it('A.sonic_negative_space v2: requires 22..40% and ignores blocks <= -45 LUFS', () => {
    const n = 10 * SR;
    // 55% quiet audible (-26 LUFS) + 45% loud (-14 LUFS) -> > 40% hollowness flagged
    const hollow = Float64Array.from({ length: n }, (_, i) => (i < 5.5 * SR ? 0.08 : 0.35) * sin((TAU * 440 * i) / SR));
    const hollowRes = checkAcousticLaw({ left: hollow, right: hollow, gateVersion: 2 });
    expect(hollowRes.metrics.sonicNegativeSpacePct).toBeGreaterThan(40);
    expect(hollowRes.checks.find((c) => c.id === 'A.sonic_negative_space')?.ok).toBe(false);

    // 40% dead silence (-100 LUFS) + 60% steady loud (-14 LUFS) -> dead silence NOT counted!
    const deadVoid = Float64Array.from({ length: n }, (_, i) => (i < 4 * SR ? 0 : 0.35 * sin((TAU * 440 * i) / SR)));
    const deadRes = checkAcousticLaw({ left: deadVoid, right: deadVoid, gateVersion: 2 });
    expect(deadRes.metrics.sonicNegativeSpacePct).toBeLessThan(10);
    expect(deadRes.checks.find((c) => c.id === 'A.sonic_negative_space')?.ok).toBe(false);
  });
});

describe('Gate 9 v2 New Hard Checks (L14..L19) & Sight Plate', () => {
  const base = buildV2PassingCue('gloss-pulse');

  it('L14: enforces per-profile limiter max & p95 GR caps', () => {
    const pass = checkAcousticLaw({ ...base, profile: 'gloss-pulse', limiterGrDb: { maxDb: 2.8, p95Db: 0.9 }, gateVersion: 2 });
    expect(pass.checks.find((c) => c.id === 'L14')?.ok).toBe(true);

    const failMax = checkAcousticLaw({ ...base, profile: 'gloss-pulse', limiterGrDb: { maxDb: 3.4, p95Db: 0.9 }, gateVersion: 2 });
    expect(failMax.checks.find((c) => c.id === 'L14')?.ok).toBe(false);

    const failE1 = checkAcousticLaw({ ...base, profile: 'liminal-hush', limiterGrDb: { maxDb: 1.8, p95Db: 0.4 }, gateVersion: 2 });
    expect(failE1.checks.find((c) => c.id === 'L14')?.ok).toBe(false);
  });

  it('L15: enforces short-term and momentary loudness caps and ST-I <= 5.0 LU', () => {
    const pass = checkAcousticLaw({ left: base.left, right: base.right, profile: 'gloss-pulse', gateVersion: 2 });
    expect(pass.checks.find((c) => c.id === 'L15')?.ok).toBe(true);

    // Hot buffer at -11 LUFS violates gloss-pulse ST cap (-12) and M cap (-10.5)
    const hotL = base.left.slice();
    const hotR = base.right.slice();
    scaleToLufs(hotL, hotR, -11.0);
    const fail = checkAcousticLaw({ left: hotL, right: hotR, profile: 'gloss-pulse', gateVersion: 2 });
    expect(fail.checks.find((c) => c.id === 'L15')?.ok).toBe(false);
  });

  it('L16: catches dead air > 250 ms outside declared vacuums while excluding declared vacuums', () => {
    // Base has a 120 ms declared vacuum and passes L16
    const pass = checkAcousticLaw({ left: base.left, right: base.right, score: base.score, mixPlan: base.mixPlan, gateVersion: 2 });
    expect(pass.checks.find((c) => c.id === 'L16')?.ok).toBe(true);

    // Carve a 500 ms dead void at 2.0..2.5 s -> fails L16
    const voidL = base.left.slice();
    const voidR = base.right.slice();
    for (let i = 2 * SR; i < Math.round(2.5 * SR); i++) {
      voidL[i] = 0;
      voidR[i] = 0;
    }
    const fail = checkAcousticLaw({ left: voidL, right: voidR, score: base.score, mixPlan: base.mixPlan, gateVersion: 2 });
    expect(fail.checks.find((c) => c.id === 'L16')?.ok).toBe(false);
    expect(fail.metrics.comfort!.maxDeadAirMs).toBeGreaterThan(400);
  });

  it('L17: catches early pre-drop 1 s spike within 1.0 LU of (or louder than) drop', () => {
    const pass = checkAcousticLaw({ left: base.left, right: base.right, score: base.score, mixPlan: base.mixPlan, gateVersion: 2 });
    expect(pass.checks.find((c) => c.id === 'L17')?.ok).toBe(true);

    // Boost 2.0..3.0 s (pre-drop) by 2.5x so pre-drop beats drop
    const spikeL = base.left.slice();
    const spikeR = base.right.slice();
    for (let i = 2 * SR; i < 3 * SR; i++) {
      spikeL[i] *= 2.5;
      spikeR[i] *= 2.5;
    }
    const fail = checkAcousticLaw({ left: spikeL, right: spikeR, score: base.score, mixPlan: base.mixPlan, gateVersion: 2 });
    expect(fail.checks.find((c) => c.id === 'L17')?.ok).toBe(false);
  });

  it('L18: enforces mix EQ band moves within +-2.0 dB', () => {
    const pass = checkAcousticLaw({ left: base.left, right: base.right, eqMovesDb: [0.0, -2.0, 1.9], gateVersion: 2 });
    expect(pass.checks.find((c) => c.id === 'L18')?.ok).toBe(true);

    const failPos = checkAcousticLaw({ left: base.left, right: base.right, eqMovesDb: [1.5, 2.5], gateVersion: 2 });
    expect(failPos.checks.find((c) => c.id === 'L18')?.ok).toBe(false);

    const failNeg = checkAcousticLaw({ left: base.left, right: base.right, eqMovesDb: [-2.2], gateVersion: 2 });
    expect(failNeg.checks.find((c) => c.id === 'L18')?.ok).toBe(false);
  });

  it('L19: enforces clean ending (final 250 ms RMS <= -36 dBFS)', () => {
    const pass = checkAcousticLaw({ left: base.left, right: base.right, gateVersion: 2 });
    expect(pass.checks.find((c) => c.id === 'L19')?.ok).toBe(true);

    // Cut off abruptly at loud level in the last 250 ms
    const abruptL = base.left.slice();
    const abruptR = base.right.slice();
    const start = abruptL.length - Math.round(0.3 * SR);
    for (let i = start; i < abruptL.length; i++) {
      abruptL[i] = 0.25 * sin((TAU * 300 * i) / SR);
      abruptR[i] = abruptL[i];
    }
    const fail = checkAcousticLaw({ left: abruptL, right: abruptR, gateVersion: 2 });
    expect(fail.checks.find((c) => c.id === 'L19')?.ok).toBe(false);
    expect(fail.metrics.comfort!.final250msRmsDbfs).toBeGreaterThan(-20);
  });

  it('renders a deterministic v2 Copperplate Sight Plate with L14..L19 badges and zero #FFE845', () => {
    const a = runMusicGate({
      left: base.left,
      right: base.right,
      sampleRate: SR,
      profile: 'gloss-pulse',
      score: base.score,
      mixPlan: base.mixPlan,
      limiterGrDb: { maxDb: 2.2, p95Db: 0.8 },
      eqMovesDb: [0.5, 1.0],
      gateVersion: 2,
      sightPlateTitle: 'V2 Comfort Proof',
      renderSightPlate: true,
    });
    const b = runMusicGate({
      left: base.left,
      right: base.right,
      sampleRate: SR,
      profile: 'gloss-pulse',
      score: base.score,
      mixPlan: base.mixPlan,
      limiterGrDb: { maxDb: 2.2, p95Db: 0.8 },
      eqMovesDb: [0.5, 1.0],
      gateVersion: 2,
      sightPlateTitle: 'V2 Comfort Proof',
      renderSightPlate: true,
    });
    expect(a.plate).toBeDefined();
    expect(a.plate!.sha256).toBe(b.plate!.sha256);
    expect(pngChunkNames(a.plate!.png)).toEqual(['IHDR', 'IDAT', 'IEND']);
    const decoded = decodePng(a.plate!.png);
    expect([decoded.width, decoded.height]).toEqual([MUSIC_SIGHT_PLATE_SIZE.width, MUSIC_SIGHT_PLATE_SIZE.height]);
    for (let i = 0; i < decoded.rgba.length; i += 4) {
      expect(decoded.rgba[i] === 255 && decoded.rgba[i + 1] === 232 && decoded.rgba[i + 2] === 69).toBe(false);
    }
  });
});

describe('Gate 9 v2 Real v1 Master Calibration (§2.9 Proof)', () => {
  const V1_DEMOS_DIR = join(import.meta.dirname, '../../../out/music_demos');
  const V1_PACKS: readonly {
    readonly id: string;
    readonly slug: string;
    readonly profile: string;
    readonly eqMovesDb: readonly number[];
    readonly disliked: boolean;
  }[] = [
    { id: 'S-A1', slug: 's_a1_chrome_halo', profile: 'gloss-pulse', eqMovesDb: [1.5, 8.8], disliked: true },
    { id: 'S-B1', slug: 's_b1_burin_felt', profile: 'engraved-chamber', eqMovesDb: [3.4, 7.5], disliked: true },
    { id: 'S-C1', slug: 's_c1_phosphor_break', profile: 'break-telemetry', eqMovesDb: [1.2, 2.0], disliked: false },
    { id: 'S-D1', slug: 's_d1_noir_widescreen', profile: 'widescreen-noir', eqMovesDb: [10.5, 16.5], disliked: true },
    { id: 'S-E1', slug: 's_e1_liminal_hush', profile: 'liminal-hush', eqMovesDb: [2.5, 19.8], disliked: true },
    { id: 'S-F1', slug: 's_f1_gilded_grid', profile: 'poster-optical', eqMovesDb: [4.5, 11.5], disliked: true },
  ];

  it('fails ALL 5 disliked v1 masters and specifically catches S-D1 dead air (L16), early spike (L17), EQ (L18), and abrupt ending (L19)', () => {
    if (!existsSync(V1_DEMOS_DIR)) {
      return; // Graceful skip only when local demo directory is absent in CI
    }

    const summary: Record<string, readonly string[]> = {};

    for (const pack of V1_PACKS) {
      const packDir = join(V1_DEMOS_DIR, pack.slug);
      const wavPath = join(packDir, 'master_48k24.wav');
      const scorePath = join(packDir, 'score.json');
      const receiptPath = join(packDir, 'receipt.json');
      expect(existsSync(wavPath), wavPath).toBe(true);

      const wav = readWav24Stereo(wavPath);
      const score = JSON.parse(readFileSync(scorePath, 'utf8')) as Score;
      const receipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as {
        audio: { pull_sheet: { vault_pct: number; ok: boolean } };
      };

      const declaredSilences: [number, number][] = [];
      for (const cue of score.song.cues) {
        if (cue.kind === 'vacuum') {
          declaredSilences.push([Math.max(0, cue.endSample - cue.frames * 800), cue.endSample]);
        }
      }
      const impactCue = score.song.cues.find((c) => c.kind === 'impact');
      const climaxSample = impactCue && impactCue.kind === 'impact' ? impactCue.atSample : Math.round(wav.left.length * 0.7);
      const minimalPlan: MixPlan = {
        schema: 'sakugra.mixplan/1',
        profile: pack.profile,
        climaxSample,
        stems: [],
        ducks: [],
        impacts: [],
        declaredSilences,
        sectionGainCdB: [],
        master: { targetLufsCenti: -1400, ceilingCdBtp: -100, deliveryCeilingCdBtp: -220, monoBelowHz: 120, bits: 24 },
        corrections: [],
      };

      const res = runMusicGate({
        left: wav.left,
        right: wav.right,
        sampleRate: wav.sampleRate,
        profile: pack.profile,
        score,
        mixPlan: minimalPlan,
        pullSheet: { vaultPct: receipt.audio.pull_sheet.vault_pct, ok: receipt.audio.pull_sheet.ok },
        eqMovesDb: pack.eqMovesDb,
        gateVersion: 2,
        renderSightPlate: false,
      });

      const failedIds = res.checks.filter((c) => (c.tier === 'T' || c.tier === 'L') && !c.ok).map((c) => c.id);
      summary[pack.id] = failedIds;

      if (pack.disliked) {
        expect(res.pass, `${pack.id} (${pack.slug}) v1 master must FAIL Gate 9 v2`).toBe(false);
        expect(failedIds, `${pack.id} should fail L18 EQ sanity`).toContain('L18');
      }

      if (pack.id === 'S-C1') {
        // Phosphor Break ("decent") has zero dead air, clean drop margin, balanced contrast, and EQ <= 2 dB
        expect(failedIds).not.toContain('L16');
        expect(failedIds).not.toContain('L17');
        expect(failedIds).not.toContain('L18');
        expect(failedIds).not.toContain('L8');
      }
      if (pack.id === 'S-D1') {
        expect(failedIds, 'S-D1 must fail L7 (spread400 > 16 dB canyon)').toContain('L7');
        expect(failedIds, 'S-D1 must fail L16 (dead air)').toContain('L16');
        expect(failedIds, 'S-D1 must fail L17 (early pre-drop spike)').toContain('L17');
        expect(failedIds, 'S-D1 must fail L18 (EQ hacks)').toContain('L18');
        expect(failedIds, 'S-D1 must fail L19 (abrupt ending)').toContain('L19');
      }
      if (pack.id === 'S-E1') {
        expect(failedIds, 'S-E1 must fail T1 (6 LU too loud)').toContain('T1');
        expect(failedIds, 'S-E1 must fail L8 (excessive drop contrast)').toContain('L8');
        expect(failedIds, 'S-E1 must fail L15 (loudness caps)').toContain('L15');
        expect(failedIds, 'S-E1 must fail L16 (dead air)').toContain('L16');
        expect(failedIds, 'S-E1 must fail L18 (EQ hacks)').toContain('L18');
        expect(failedIds, 'S-E1 must fail L19 (abrupt ending)').toContain('L19');
      }
      if (pack.id === 'S-F1') {
        expect(failedIds, 'S-F1 must fail L8 (excessive +8 LU drop spike)').toContain('L8');
        expect(failedIds, 'S-F1 must fail L16 (dead air)').toContain('L16');
        expect(failedIds, 'S-F1 must fail L18 (EQ hacks)').toContain('L18');
      }
    }

    // Verify calibration summary populated for all 6 packs
    expect(Object.keys(summary)).toEqual(['S-A1', 'S-B1', 'S-C1', 'S-D1', 'S-E1', 'S-F1']);
  });
});
