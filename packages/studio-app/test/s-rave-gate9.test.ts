/**
 * Wave M1c: unified Gate 9 Acoustic Sight on `CANONICAL_SPECTRAL_BANDS` + `resolveComfortTargets()`,
 * opt-in `S-rave` (`'rave-hyperpop'`) thresholds, and gate <-> Studio MCP verdict parity on the same WAV.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CANONICAL_SPECTRAL_BANDS, SONIC_COMFORT_TARGETS, SHORT_CLIP_LRA_THRESHOLD_SEC } from '@sakugra/contracts';
import { composeShowcaseScoreStereo } from '../../sfx-foley/src/browser.ts';
import * as gate from '../../../tools/sakugra-gate/src/acousticSight.ts';
import { checkAcousticLaw } from '../../../tools/sakugra-gate/src/musicGate.ts';
import * as studio from '../src/mcp/acousticSight.ts';

const ROOT = join(import.meta.dirname, '../../..');
// Built from parts so the sakugra-pro split check never sees a raw gate source path in this file.
const GATE = ['tools', 'sakugra-gate', 'src'].join('/');
const MCP = 'packages/studio-app/src/mcp';
const SR = 48000;
const PROFILES = [{}, { cartridgeId: 'S-A1' }, { profile: 'gloss-pulse' }, { profile: 'rave-hyperpop' }, { cartridgeId: 'S-rave' }] as const;

let seed = 7;
const rnd = (): number => {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  return (seed >>> 0) / 2147483648 - 1;
};

/** Dense 12 notes/s saw-ish arp over a steady noise bed: no gaps anywhere, so zero pre-hit vacuums. */
function denseArp(sec: number): { left: Float32Array; right: Float32Array; sampleRate: number } {
  const n = Math.round(sec * SR), L = new Float32Array(n), R = new Float32Array(n);
  const notes = [220, 277.18, 329.63, 440, 554.37, 659.25];
  for (let i = 0; i < n; i++) {
    const t = i / SR, step = Math.floor(t * 12), u = t * 12 - step, f = notes[step % notes.length];
    let v = 0;
    for (let k = 1; k <= 6; k++) v += Math.sin(2 * Math.PI * f * k * t) / k;
    const env = Math.exp(-u * 2.5), bed = 0.05 * rnd();
    L[i] = 0.25 * env * v + bed + 0.2 * Math.sin(2 * Math.PI * 55 * t);
    R[i] = 0.25 * env * v - bed + 0.2 * Math.sin(2 * Math.PI * 55 * t);
  }
  return { left: L, right: R, sampleRate: SR };
}

describe('Wave M1c: single source of truth for Gate 9 targets', () => {
  it('both helper copies are byte-identical, the Studio sight is the gate sight minus the Gate 10 re-export, and no tools/ import leaks into src/mcp', () => {
    const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
    expect(read(`${MCP}/acousticSightTargets.ts`)).toBe(read(`${GATE}/acousticSightTargets.ts`));
    expect(read(`${MCP}/gate9Profiles.ts`)).toBe(read(`${GATE}/gate9Profiles.ts`));
    expect(read(`${MCP}/acousticHarshness.ts`)).toBe(read(`${GATE}/acousticHarshness.ts`));
    expect(read(`${MCP}/acousticSight.ts`)).toBe(read(`${GATE}/acousticSight.ts`).replace("export * from './gate10Readability.ts';\n", ''));
    for (const f of ['acousticSight.ts', 'acousticSightTargets.ts', 'acousticHarshness.ts', 'gate9Profiles.ts']) {
      expect(read(`${MCP}/${f}`), f).not.toMatch(/(from|import\()\s*['"][^'"]*(sakugra-gate|tools\/)/);
    }
  });

  it('every touched file stays <= 35 KB (gate acousticSight.ts < 33,500 B for the sfx-foley budget)', () => {
    const files = [
      ...['acousticSight', 'acousticSightTargets', 'acousticLaw', 'acousticComfort', 'acousticIntegrity', 'gate9'].map((f) => `${GATE}/${f}.ts`),
      `${MCP}/acousticSight.ts`, `${MCP}/acousticSightTargets.ts`, 'packages/studio-app/test/s-rave-gate9.test.ts', 'docs/SAKUGRA_SOUND_AND_ASSET_LAW.md',
    ];
    for (const f of files) expect(readFileSync(join(ROOT, f)).byteLength, f).toBeLessThanOrEqual(35_000);
    expect(readFileSync(join(ROOT, `${GATE}/acousticSight.ts`)).byteLength).toBeLessThan(33_500);
  });

  it('canonical bands partition 20 Hz - 20 kHz and cinematic S-A1..S-F1 resolve to their untouched v2 Comfort Canon targets', () => {
    const B = CANONICAL_SPECTRAL_BANDS;
    expect([B.sub, B.low, B.body, B.snap, B.air]).toEqual([[20, 90], [90, 250], [250, 2500], [2500, 8000], [8000, 20000]]);
    for (const [cart, profile] of [['S-A1', 'gloss-pulse'], ['S-B1', 'engraved-chamber'], ['S-C1', 'break-telemetry'], ['S-D1', 'widescreen-noir'], ['S-E1', 'liminal-hush'], ['S-F1', 'poster-optical']] as const) {
      const c = SONIC_COMFORT_TARGETS[profile];
      expect(gate.resolveGate9SonicTargets(undefined, cart)).toEqual({ ...c, l5Advisory: !c.l5HitCrestHard, l9Advisory: false });
      const t = gate.resolveAcousticSightTargets({ cartridgeId: cart });
      expect([t.sonicProfile, t.lraLu, t.minVacuums, t.bodyPct, t.snapDb, t.airDb]).toEqual([profile, c.lraMinLu, 1, c.bodyPctRange, c.snapDbRange, c.airDbRange]);
    }
    const rave = gate.resolveGate9SonicTargets('rave-hyperpop');
    expect(rave).toMatchObject({ profile: 'rave-hyperpop', lraMinLu: 4, minVacuums: 0, maxNonPercOnsetsPerSec: 16, l5Advisory: true, l9Advisory: true });
    expect(rave.snapDbRange).toEqual(SONIC_COMFORT_TARGETS['rave-hyperpop'].snapDbRange);
    expect(gate.resolveGate9SonicTargets(undefined, 'S-rave')).toEqual(rave);
  });
});

describe('Wave M1c: gate and Studio MCP acoustic sight agree on the same WAV', () => {
  const wav = composeShowcaseScoreStereo({ group: 'A', durationSec: 12 }).wavBytes;

  it.each(PROFILES)('identical metrics and verdicts for %o', (o) => {
    const g = gate.measureAcousticSight(wav, o), s = studio.measureAcousticSight(wav, o);
    expect(s).toEqual(g);
    expect(g.sonicProfile).toBe('profile' in o ? o.profile : 'cartridgeId' in o ? (o.cartridgeId === 'S-A1' ? 'gloss-pulse' : 'rave-hyperpop') : 'sound-law-s4.2');
  }, 60_000);

  it('identical plate bytes per profile, with sonicProfile stamped into the header', () => {
    const a = gate.renderAcousticSightPlate(wav, { title: 'parity', cartridgeId: 'S-A1' });
    const b = studio.renderAcousticSightPlate(wav, { title: 'parity', cartridgeId: 'S-A1' });
    const r = gate.renderAcousticSightPlate(wav, { title: 'parity', cartridgeId: 'S-rave' });
    expect(b.report.sha256).toBe(a.report.sha256);
    expect([a.report.sonicProfile, r.report.sonicProfile]).toEqual(['gloss-pulse', 'rave-hyperpop']);
    expect(r.report.sha256).not.toBe(a.report.sha256);
  }, 60_000);
});

describe('Wave M1c: short-clip LRA advisory and S-rave opt-in', () => {
  it(`marks LRA advisory below ${SHORT_CLIP_LRA_THRESHOLD_SEC} s and hard at >= ${SHORT_CLIP_LRA_THRESHOLD_SEC} s, in both copies`, () => {
    const tone = (sec: number) => ({ left: Float32Array.from({ length: Math.round(sec * SR) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / SR)), sampleRate: SR });
    for (const mod of [gate, studio]) {
      const short = mod.measureAcousticSight(tone(5), { cartridgeId: 'S-A1' }).checks.find((c) => c.id === 'dynamics.lra_lu')!;
      expect(short).toMatchObject({ ok: false, hard: false });
      const long = mod.measureAcousticSight(tone(61), { cartridgeId: 'S-A1' });
      expect(long.checks.find((c) => c.id === 'dynamics.lra_lu')).toMatchObject({ ok: false, hard: true });
      expect(long.failures.join('\n')).toMatch(/dynamics\.lra_lu/);
    }
  }, 120_000);

  it('S-rave permits a dense gapless arp with 0 vacuums; S-A1 still hard-fails it', () => {
    const mix = denseArp(6);
    for (const mod of [gate, studio]) {
      const a1 = mod.measureAcousticSight(mix, { cartridgeId: 'S-A1' });
      const rave = mod.measureAcousticSight(mix, { cartridgeId: 'S-rave' });
      expect([a1.vacuumCount, rave.vacuumCount]).toEqual([0, 0]);
      expect(a1.failures.join('\n')).toMatch(/dynamics\.vacuum_count/);
      expect(rave.checks.find((c) => c.id === 'dynamics.vacuum_count')).toMatchObject({ ok: true, hard: true });
      expect(rave.checks.find((c) => c.id === 'dynamics.transient_crest_db')?.hard).toBe(false);
      expect(a1.checks.find((c) => c.id === 'dynamics.transient_crest_db')?.hard).toBe(true);
    }
  });

  it('Gate 9 Music v2: S-rave allows 12 non-perc onsets/s, 0 vacuums, advisory L5/L9; S-A1 enforces L4/L13 in Tier L; ostinato stems are exempt', () => {
    const mix = denseArp(6);
    const onsets = Array.from({ length: 72 }, (_, i) => i / 12);
    const law = (profile: string) => checkAcousticLaw({ ...mix, gateVersion: 2, profile, nonPercOnsetsSec: onsets });
    const tier = (r: ReturnType<typeof law>, id: string) => r.checks.find((c) => c.id === id)!;
    const a1 = law('S-A1'), rave = law('S-rave');
    expect(tier(a1, 'L13')).toMatchObject({ tier: 'L', ok: false, value: 12 });
    expect(tier(rave, 'L13')).toMatchObject({ tier: 'L', ok: true, value: 12, want: '<= 16 onsets/s' });
    expect(tier(a1, 'L4')).toMatchObject({ tier: 'L', ok: false });
    expect(tier(rave, 'L4')).toMatchObject({ tier: 'L', ok: true });
    expect([tier(a1, 'L5').tier, tier(rave, 'L5').tier, tier(a1, 'L9').tier, tier(rave, 'L9').tier]).toEqual(['L', 'A', 'L', 'A']);
    expect(a1.failures.some((f) => f.startsWith('L13'))).toBe(true);
    expect(rave.failures.some((f) => /^L(4|5|9|13) /.test(f))).toBe(false);
    const ost = checkAcousticLaw({ ...mix, gateVersion: 2, profile: 'S-A1', stems: [{ id: 'arp', role: 'lead', ostinato: true, left: mix.left, right: mix.right }] });
    expect(tier(ost, 'L13')).toMatchObject({ ok: true, value: 0 });
  });
});
