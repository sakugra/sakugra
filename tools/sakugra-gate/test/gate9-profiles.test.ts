/** W2-A: Gate 9 genre profiles + narrowband-whistle / vacuum-hiss detectors on synthetic signals. */
import { describe, expect, it } from 'vitest';
import { detectHiss, detectNarrowbandWhistle } from '../src/acousticHarshness.ts';
import { ACOUSTIC_SIGHT_TARGETS, GATE9_PROFILES, measureAcousticSight, normalizeGate9Profile, resolveAcousticSightTargets, resolveGate9SonicTargets, S_RAVE_GATE9_OVERLAY } from '../src/acousticSight.ts';
import type { Gate9Input } from '../src/gate9.ts';
import { getSonicMixProfileWindows, runMusicGate } from '../src/musicGate.ts';

const SR = 48000;
let seed = 11;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return (seed >>> 0) / 2147483648 - 1;
};
const sine = (hz: number, amp: number, sec: number): Float32Array => Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));
const dbfs = (db: number): number => Math.pow(10, db / 20);

describe('narrowband whistle detector', () => {
  it('a 4 kHz sine at -30 dBFS fails', () => {
    const r = detectNarrowbandWhistle(sine(4000, dbfs(-30), 2), SR);
    expect(r.detected).toBe(true);
    expect(r.maxRunWindows).toBeGreaterThanOrEqual(3);
    expect(Math.abs(r.freqHz - 4000)).toBeLessThan(10);
    expect(r.overMedianDb).toBeGreaterThanOrEqual(12);
  });

  it('broadband noise passes', () => {
    const noise = Float32Array.from({ length: SR * 2 }, () => 0.3 * rnd());
    expect(detectNarrowbandWhistle(noise, SR).detected).toBe(false);
  });

  it('a tone below 2 kHz passes, and a 2-window blip is not a whistle', () => {
    expect(detectNarrowbandWhistle(sine(500, 0.3, 2), SR).detected).toBe(false);
    expect(detectNarrowbandWhistle(sine(4000, 0.3, 8192 * 1.5 / SR), SR).detected).toBe(false);
  });
});

describe('vacuum hiss detector', () => {
  const sig = (floor: (i: number) => number): Float32Array => {
    const x = sine(220, 0.3, 1);
    for (let i = Math.round(0.4 * SR); i < Math.round(0.5 * SR); i++) x[i] = floor(i);
    return x;
  };
  const vac = [{ startSec: 0.4, endSec: 0.5 }];

  it('a constant > 6 kHz floor inside a vacuum fails', () => {
    const r = detectHiss(sig(() => 0.002 * rnd()), SR, vac);
    expect(r.detected).toBe(true);
    expect(r.floorDb).toBeGreaterThan(-72);
  });

  it('digital silence, a sub-bass-only vacuum and no vacuums pass', () => {
    expect(detectHiss(sig(() => 0), SR, vac).detected).toBe(false);
    expect(detectHiss(sig((i) => 0.01 * Math.sin((2 * Math.PI * 80 * i) / SR)), SR, vac).detected).toBe(false);
    expect(detectHiss(sig(() => 0.002 * rnd()), SR, []).detected).toBe(false);
  });
});

describe('Gate 9 profile registry', () => {
  it('cinematic_impact is byte-identical to the legacy defaults (numbers and sonic targets)', () => {
    const legacy = resolveAcousticSightTargets(), cine = resolveAcousticSightTargets({ profile: 'cinematic_impact' });
    expect({ ...cine, sonicProfile: '', artifactsHard: false }).toEqual({ ...legacy, sonicProfile: '', artifactsHard: false });
    expect(legacy.bodyPct).toEqual(ACOUSTIC_SIGHT_TARGETS.bodyPct);
    expect(resolveGate9SonicTargets('cinematic_impact')).toEqual(resolveGate9SonicTargets());
    expect(normalizeGate9Profile('widescreen-noir')).toBe('cinematic_impact');
    // the comfort profile of the same name still resolves through the comfort canon, not the alias
    expect(resolveAcousticSightTargets({ profile: 'widescreen-noir' }).sonicProfile).toBe('widescreen-noir');
  });

  it('ambient_chamber: 0 vacuums, advisory crest, wider body window, lower onset cap', () => {
    const t = resolveAcousticSightTargets({ profile: 'ambient_chamber' });
    expect(t).toMatchObject({ sonicProfile: 'ambient_chamber', minVacuums: 0, crestHard: false, bodyPct: [20, 42], artifactsHard: true });
    expect(resolveGate9SonicTargets('ambient_chamber').maxNonPercOnsetsPerSec).toBeLessThan(resolveGate9SonicTargets().maxNonPercOnsetsPerSec);
  });

  it('electronic_rave unifies the S-rave overlay with a 12-40% negative-space window', () => {
    expect(resolveGate9SonicTargets('electronic_rave')).toMatchObject({ ...S_RAVE_GATE9_OVERLAY, negativeSpacePct: [12, 40] });
    expect(GATE9_PROFILES.electronic_rave.overlay).toMatchObject(S_RAVE_GATE9_OVERLAY);
    expect(resolveAcousticSightTargets({ profile: 'electronic_rave' })).toMatchObject({
      sonicProfile: 'electronic_rave',
      sub250MaxPct: 68,
      bodyPct: [16, 40],
      minVacuums: 0,
      crestHard: false,
      lraLu: 4,
      artifactsHard: true,
    });
  });
});

describe('detectors wired into the acoustic sight', () => {
  const whistle = { left: sine(4000, dbfs(-30), 4), sampleRate: SR };

  it('advisory warning on the legacy default profile, hard failure on a Gate 9 profile or when requested', () => {
    const legacy = measureAcousticSight(whistle);
    expect(legacy.warnings.join('\n')).toMatch(/harshness\.narrowband_whistle/);
    expect(legacy.checks.some((c) => c.id === 'spectral.narrowband_whistle')).toBe(false);

    const ambient = measureAcousticSight(whistle, { profile: 'ambient_chamber' });
    expect(ambient.checks.find((c) => c.id === 'spectral.narrowband_whistle')).toMatchObject({ ok: false, hard: true });
    expect(ambient.failures.join('\n')).toMatch(/spectral\.narrowband_whistle/);
    expect(ambient.warnings.join('\n')).not.toMatch(/narrowband_whistle/);

    const forced = measureAcousticSight(whistle, { enforceArtifacts: true });
    expect(forced.checks.find((c) => c.id === 'spectral.narrowband_whistle')?.hard).toBe(true);
  });

  it('noise passes both detectors under ambient_chamber', () => {
    const noise = { left: Float32Array.from({ length: SR * 3 }, () => 0.1 * rnd()), sampleRate: SR };
    const m = measureAcousticSight(noise, { profile: 'ambient_chamber' });
    expect(m.checks.filter((c) => c.id.startsWith('spectral.') && /whistle|hiss/.test(c.id)).map((c) => c.ok)).toEqual([true, true]);
  });

  it('vacuum hiss is advisory on legacy default and hard-fails under calibrated profiles', () => {
    const n = SR * 2;
    const x = Float32Array.from({ length: n }, (_, i) => {
      const t = i / SR;
      // 0.3..0.42s vacuum with constant -60 dBFS hiss, followed by a sharp 0.42s hit decaying cleanly
      if (t >= 0.3 && t < 0.42) return 0.002 * rnd();
      if (t >= 0.42) return 0.8 * Math.sin(2 * Math.PI * 180 * t) * Math.exp(-(t - 0.42) * 200);
      return 0.25 * Math.sin(2 * Math.PI * 220 * t);
    });
    const audio = { left: x, sampleRate: SR };
    const legacy = measureAcousticSight(audio);
    expect(legacy.vacuumCount).toBeGreaterThanOrEqual(1);
    expect(legacy.warnings.join('\n')).toMatch(/harshness\.vacuum_hiss/);
    expect(legacy.checks.some((c) => c.id === 'spectral.vacuum_hiss')).toBe(false);

    const cine = measureAcousticSight(audio, { profile: 'cinematic_impact' });
    expect(cine.checks.find((c) => c.id === 'spectral.vacuum_hiss')).toMatchObject({ ok: false, hard: true });
    expect(cine.failures.join('\n')).toMatch(/spectral\.vacuum_hiss/);
  });

  it('runMusicGate and Gate9Input accept Gate9Profile while keeping default behavior backward compatible', () => {
    const cineInput: Gate9Input = { video: 'unused.mp4', profile: 'cinematic_impact' };
    expect(cineInput.profile).toBe('cinematic_impact');
    expect(getSonicMixProfileWindows('electronic_rave').profile).toBe('rave-hyperpop');

    const pad = Float32Array.from({ length: SR * 4 }, (_, i) => 0.18 * Math.sin((2 * Math.PI * 330 * i) / SR));
    const onsets3 = [0.1, 0.4, 0.7, 1.5, 2.5, 3.5]; // 3 onsets in 1 s: passes legacy (<= 4), fails ambient_chamber (<= 2)
    const def = runMusicGate({ left: pad, sampleRate: SR, gateVersion: 2, nonPercOnsetsSec: onsets3, renderSightPlate: false });
    const amb = runMusicGate({ left: pad, sampleRate: SR, gateVersion: 2, profile: 'ambient_chamber', nonPercOnsetsSec: onsets3, renderSightPlate: false });
    const rave = runMusicGate({ left: pad, sampleRate: SR, gateVersion: 2, profile: 'electronic_rave', nonPercOnsetsSec: onsets3, renderSightPlate: false });

    expect(def.tierL.checks.find((c) => c.id === 'L4')?.ok).toBe(false);
    expect(def.tierL.checks.find((c) => c.id === 'L13')).toMatchObject({ ok: true, want: '<= 4 onsets/s' });
    expect(amb.tierL.checks.find((c) => c.id === 'L4')?.ok).toBe(true);
    expect(amb.tierL.checks.find((c) => c.id === 'L5')?.tier).toBe('A');
    expect(amb.tierL.checks.find((c) => c.id === 'L13')).toMatchObject({ ok: false, want: '<= 2 onsets/s' });
    expect(rave.tierT.checks.find((c) => c.id === 'T1')?.want).toContain('rave-hyperpop');
    expect(rave.tierL.checks.find((c) => c.id === 'L4')?.ok).toBe(true);
    expect(rave.tierL.checks.find((c) => c.id === 'L13')).toMatchObject({ ok: true, want: '<= 16 onsets/s' });
  });
});

describe('W5-B: warm_nocturne, horror_quiet, and harmonic whistle exemption', () => {
  it('resolves warm_nocturne and horror_quiet via both canonical keys and hyphenated aliases', () => {
    expect(normalizeGate9Profile('warm-nocturne')).toBe('warm_nocturne');
    expect(normalizeGate9Profile('horror-quiet')).toBe('horror_quiet');

    const warm = resolveAcousticSightTargets({ profile: 'warm-nocturne' });
    expect(warm).toMatchObject({
      sonicProfile: 'warm_nocturne',
      minVacuums: 0,
      crestHard: false,
      lraLu: 6,
      bodyPct: [22, 65],
      snapPct: [0, 18],
      airPct: [0, 12],
      centroidHz: [320, 2200],
      artifactsHard: true,
    });
    expect(resolveGate9SonicTargets('warm-nocturne')).toMatchObject({
      profile: 'engraved-chamber',
      maxNonPercOnsetsPerSec: 4,
      l5Advisory: true,
    });

    const horror = resolveAcousticSightTargets({ profile: 'horror-quiet' });
    expect(horror).toMatchObject({
      sonicProfile: 'horror_quiet',
      minVacuums: 0,
      crestHard: false,
      lraLu: 8,
      bodyPct: [18, 58],
      snapPct: [0, 20],
      airPct: [0, 12],
      artifactsHard: true,
    });
    expect(resolveGate9SonicTargets('horror-quiet')).toMatchObject({
      profile: 'liminal-hush',
      l5Advisory: true,
      l9Advisory: true,
      maxNonPercOnsetsPerSec: 3,
    });
  });

  it('warm felt-piano spectrum passes warm_nocturne including spectral & stereo checks', () => {
    const n = SR * 4;
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      const env = Math.min(1, t / 0.05) * Math.exp(-0.25 * (t % 1.0));
      // Warm felt-piano triad (220, 277.18, 329.63, 440, 554.37, 659.25 Hz) + gentle 9.5 kHz air shimmer
      const body =
        0.18 * Math.sin(2 * Math.PI * 220 * t) +
        0.15 * Math.sin(2 * Math.PI * 329.63 * t) +
        0.14 * Math.sin(2 * Math.PI * 440 * t) +
        0.10 * Math.sin(2 * Math.PI * 659.25 * t) +
        0.05 * Math.sin(2 * Math.PI * 880 * t);
      const air = 0.008 * Math.sin(2 * Math.PI * 9500 * t);
      L[i] = env * (body + air);
      R[i] = env * (body - air);
    }
    const m = measureAcousticSight({ left: L, right: R, sampleRate: SR }, { profile: 'warm_nocturne' });
    expect(m.sonicProfile).toBe('warm_nocturne');
    expect(m.spectralPass).toBe(true);
    expect(m.pass).toBe(true);
  });

  it('exempts a clean harmonic chord partial around 2200 Hz while still failing a pure 4000 Hz whistle', () => {
    const n = SR * 2;
    const chord = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      // 550 Hz fundamental + 2nd (1100 Hz) + 3rd (1650 Hz) + 4th harmonic (2200 Hz)
      chord[i] =
        0.28 * Math.sin(2 * Math.PI * 550 * t) +
        0.20 * Math.sin(2 * Math.PI * 1100 * t) +
        0.12 * Math.sin(2 * Math.PI * 1650 * t) +
        0.08 * Math.sin(2 * Math.PI * 2200 * t) +
        0.003 * rnd();
    }
    expect(detectNarrowbandWhistle(chord, SR).detected).toBe(false);

    const chordWithWhistle = Float32Array.from(chord, (v, i) => v + 0.25 * Math.sin((2 * Math.PI * 4000 * i) / SR));
    const whistleRes = detectNarrowbandWhistle(chordWithWhistle, SR);
    expect(whistleRes.detected).toBe(true);
    expect(Math.abs(whistleRes.freqHz - 4000)).toBeLessThan(15);
  });
});
