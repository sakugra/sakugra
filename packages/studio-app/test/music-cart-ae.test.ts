/**
 * Phase 2 Slice `music-cart-ae` verification suite:
 *  - `S-A1` Chrome Halo and `S-E1` Liminal Hush cartridge specs vs `vault/index.json` (100% real IDs)
 *  - S2 vacuum bounds (60..200 ms), accent override caps (<= 3 keys), no synthetic room-tone bed in E
 *  - Zero third-party trademarks or premature registration symbols via `scanTextForLegalIssues`
 *  - `tapeStop` & `reverseTail` determinism, finite Float64 output, pitch slowdown, and reverse swell alignment
 *  - Purity (no engine transcendentals / `**` / `Math.random` / `Date`), `< 35 KB` file cap, LF-only line endings
 */
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  TAU,
  sin,
} from '@sakugra/contracts';
import {
  applyTapeStop,
  tapeStopEffect,
} from '../../sfx-foley/src/music/engine/fx/tapeStop.ts';
import {
  renderReverseTailRiser,
  reverseTailEffect,
} from '../../sfx-foley/src/music/engine/fx/reverseTail.ts';
import { scanTextForLegalIssues } from '../src/legal/legalCompliance.ts';
import { S_A1_CHROME_HALO } from '../src/music/cartridges/chromeHalo.ts';
import { S_E1_LIMINAL_HUSH } from '../src/music/cartridges/liminalHush.ts';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(THIS_DIR, '..', '..', '..');

const FORBIDDEN_PURITY_RE =
  /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/g;

function stripCommentsAndStrings(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, '')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, '""');
}

function loadVaultIds(): Set<string> {
  const raw = readFileSync(join(REPO_ROOT, 'vault', 'index.json'), 'utf8');
  const parsed = JSON.parse(raw) as { readonly assets: readonly { readonly id: string }[] };
  return new Set(parsed.assets.map((a) => a.id));
}

function makeStereoSine(length: number, freqHz: number, amp = 0.5): { l: Float64Array; r: Float64Array } {
  const l = new Float64Array(length);
  const r = new Float64Array(length);
  const w = (TAU * freqHz) / SAMPLE_RATE;
  for (let i = 0; i < length; i++) {
    const v = amp * sin(w * i);
    l[i] = v;
    r[i] = v * 0.9;
  }
  return { l, r };
}

function assertAllFinite(buf: Float64Array, label: string): void {
  for (let i = 0; i < buf.length; i++) {
    if (!Number.isFinite(buf[i])) {
      throw new Error(`${label} produced non-finite sample at index ${i}: ${buf[i]}`);
    }
  }
}

function averageZeroCrossingPeriod(buf: Float64Array, start: number, end: number): number {
  const crossings: number[] = [];
  for (let i = start + 1; i < end; i++) {
    if (buf[i - 1] <= 0 && buf[i] > 0) {
      crossings.push(i);
    }
  }
  if (crossings.length < 2) return Infinity;
  let sum = 0;
  for (let k = 1; k < crossings.length; k++) {
    sum += crossings[k] - crossings[k - 1];
  }
  return sum / (crossings.length - 1);
}

function rmsRange(buf: Float64Array, start: number, end: number): number {
  let sumSq = 0;
  const count = Math.max(1, end - start);
  for (let i = start; i < end; i++) {
    sumSq += buf[i] * buf[i];
  }
  return Math.sqrt(sumSq / count);
}

describe('Phase 2 music-cart-ae: S-A1 Chrome Halo & S-E1 Liminal Hush cartridges', () => {
  const vaultIds = loadVaultIds();

  it('verifies every vault ID referenced by S_A1_CHROME_HALO exists in vault/index.json', () => {
    expect(S_A1_CHROME_HALO.id).toBe('S-A1');
    expect(S_A1_CHROME_HALO.title).toBe('Chrome Halo');
    expect(S_A1_CHROME_HALO.tier).toBe('pro_studio');
    expect(S_A1_CHROME_HALO.group).toBe('A');
    expect(S_A1_CHROME_HALO.mixProfile).toBe('gloss-pulse');
    expect(S_A1_CHROME_HALO.tempo).toEqual({ minBpm: 120, maxBpm: 150, picksBpm: [120, 144, 150] });
    expect(S_A1_CHROME_HALO.modes).toEqual(['lydian', 'dorian', 'ionian']);

    expect(vaultIds.has(S_A1_CHROME_HALO.spaceId)).toBe(true);
    expect(vaultIds.has(S_A1_CHROME_HALO.heroChain.spaceId)).toBe(true);
    expect(S_A1_CHROME_HALO.spaceEffect).toBe('open_mountain_ridge');
    expect(S_A1_CHROME_HALO.heroChain.spaceEffect).toBe('open_mountain_ridge');

    for (const id of S_A1_CHROME_HALO.defaultHeroVaultIds) {
      expect(vaultIds.has(id), `missing defaultHeroVaultId: ${id}`).toBe(true);
    }
    for (const vt of S_A1_CHROME_HALO.voiceTracks) {
      if (!vt.instrument.startsWith('music.props.')) {
        expect(vaultIds.has(vt.instrument), `missing voiceTrack vaultId: ${vt.instrument}`).toBe(true);
      }
    }
    for (const lane of S_A1_CHROME_HALO.percussionKit) {
      expect(vaultIds.has(lane.vaultId), `missing perc vaultId: ${lane.vaultId}`).toBe(true);
      expect(lane.need.startsWith('perc:')).toBe(true);
    }
    for (const layer of S_A1_CHROME_HALO.heroChain.impactLayers) {
      if (!layer.startsWith('music.props.')) {
        expect(vaultIds.has(layer), `missing impactLayer vaultId: ${layer}`).toBe(true);
      }
    }
    expect(vaultIds.has(S_A1_CHROME_HALO.propResonators.steelBar.body.exciterVaultId!)).toBe(true);

    expect(S_A1_CHROME_HALO.pairs).toEqual(['A01', 'A02', 'A03', 'A04', 'A05']);
    for (const code of S_A1_CHROME_HALO.pairs) {
      const accent = S_A1_CHROME_HALO.accents?.[code];
      expect(accent, `missing accent ${code}`).toBeDefined();
      expect(Object.keys(accent!).length).toBeLessThanOrEqual(3);
      if (accent?.spaceId) {
        expect(vaultIds.has(accent.spaceId), `missing accent spaceId ${accent.spaceId}`).toBe(true);
      }
    }

    // S-A1 specific synthesis & S2 timing checks
    expect(S_A1_CHROME_HALO.unisonLead.voices).toBe(7);
    expect(S_A1_CHROME_HALO.unisonLead.detuneCents).toBe(18);
    expect(S_A1_CHROME_HALO.heroChain.riserSamples).toBe(48_000);
    expect(S_A1_CHROME_HALO.heroChain.vacuumFrames).toBe(5);
    const vacMs = ((S_A1_CHROME_HALO.heroChain.vacuumFrames * SAMPLES_PER_FRAME) / SAMPLE_RATE) * 1000;
    expect(vacMs).toBeGreaterThanOrEqual(60);
    expect(vacMs).toBeLessThanOrEqual(200);
    expect(S_A1_CHROME_HALO.progressions.some((p) => p.mode === 'lydian')).toBe(true);
    expect(S_A1_CHROME_HALO.progressions.some((p) => p.mode === 'dorian')).toBe(true);
    expect(S_A1_CHROME_HALO.progressions.some((p) => p.mode === 'ionian')).toBe(true);
  });

  it('verifies every vault ID referenced by S_E1_LIMINAL_HUSH exists in vault/index.json and forbids room-tone beds', () => {
    expect(S_E1_LIMINAL_HUSH.id).toBe('S-E1');
    expect(S_E1_LIMINAL_HUSH.title).toBe('Liminal Hush');
    expect(S_E1_LIMINAL_HUSH.tier).toBe('pro_studio');
    expect(S_E1_LIMINAL_HUSH.group).toBe('E');
    expect(S_E1_LIMINAL_HUSH.mixProfile).toBe('liminal-hush');
    expect(S_E1_LIMINAL_HUSH.tempo).toEqual({ minBpm: 55, maxBpm: 80, picksBpm: [60, 75, 80] });
    expect(S_E1_LIMINAL_HUSH.modes).toEqual(['dorian', 'aeolian', 'lydian']);
    expect(S_E1_LIMINAL_HUSH.roomToneBedAllowed).toBe(false);
    expect(S_E1_LIMINAL_HUSH.hushSection.enabled).toBe(true);

    expect(vaultIds.has(S_E1_LIMINAL_HUSH.spaceId)).toBe(true);
    expect(vaultIds.has(S_E1_LIMINAL_HUSH.heroChain.spaceId)).toBe(true);
    for (const id of S_E1_LIMINAL_HUSH.defaultHeroVaultIds) {
      expect(vaultIds.has(id), `missing defaultHeroVaultId: ${id}`).toBe(true);
    }
    for (const vt of S_E1_LIMINAL_HUSH.voiceTracks) {
      expect(vt.id).not.toMatch(/hiss|room_tone|noise_bed/i);
      if (!vt.instrument.startsWith('music.props.')) {
        expect(vaultIds.has(vt.instrument), `missing voiceTrack vaultId: ${vt.instrument}`).toBe(true);
      }
    }
    for (const lane of S_E1_LIMINAL_HUSH.percussionKit) {
      expect(vaultIds.has(lane.vaultId), `missing perc vaultId: ${lane.vaultId}`).toBe(true);
      expect(lane.need.startsWith('perc:')).toBe(true);
    }
    for (const layer of S_E1_LIMINAL_HUSH.heroChain.impactLayers) {
      if (!layer.startsWith('music.props.')) {
        expect(vaultIds.has(layer), `missing impactLayer vaultId: ${layer}`).toBe(true);
      }
    }
    expect(vaultIds.has(S_E1_LIMINAL_HUSH.propResonators.celestaBar.body.exciterVaultId!)).toBe(true);

    expect(S_E1_LIMINAL_HUSH.pairs).toEqual(['E21', 'E22', 'E23', 'E24', 'E25']);
    for (const code of S_E1_LIMINAL_HUSH.pairs) {
      const accent = S_E1_LIMINAL_HUSH.accents?.[code];
      expect(accent, `missing accent ${code}`).toBeDefined();
      expect(Object.keys(accent!).length).toBeLessThanOrEqual(3);
      if (accent?.spaceId) {
        expect(vaultIds.has(accent.spaceId), `missing accent spaceId ${accent.spaceId}`).toBe(true);
      }
    }

    // S-E1 S2 8-frame vacuum (6,400 samples = 133.3 ms in 60..200 ms)
    expect(S_E1_LIMINAL_HUSH.heroChain.vacuumFrames).toBe(8);
    const vacMs = ((S_E1_LIMINAL_HUSH.heroChain.vacuumFrames * SAMPLES_PER_FRAME) / SAMPLE_RATE) * 1000;
    expect(vacMs).toBeGreaterThanOrEqual(60);
    expect(vacMs).toBeLessThanOrEqual(200);
    expect(S_E1_LIMINAL_HUSH.progressions.some((p) => p.mode === 'dorian')).toBe(true);
    expect(S_E1_LIMINAL_HUSH.progressions.some((p) => p.mode === 'aeolian')).toBe(true);
    expect(S_E1_LIMINAL_HUSH.progressions.some((p) => p.mode === 'lydian')).toBe(true);
  });

  it('passes scanTextForLegalIssues with zero trademarks and zero third-party hardware names', () => {
    const aText = [
      S_A1_CHROME_HALO.title,
      ...S_A1_CHROME_HALO.heroChain.communicatesPool,
      ...S_A1_CHROME_HALO.progressions.map((p) => p.id),
      ...S_A1_CHROME_HALO.motifArchetypes.map((m) => m.id),
      ...Object.values(S_A1_CHROME_HALO.accents ?? {}).map((a) => a.heroMaterial ?? ''),
    ].join('\n');
    const eText = [
      S_E1_LIMINAL_HUSH.title,
      ...S_E1_LIMINAL_HUSH.heroChain.communicatesPool,
      ...S_E1_LIMINAL_HUSH.progressions.map((p) => p.id),
      ...S_E1_LIMINAL_HUSH.motifArchetypes.map((m) => m.id),
      ...Object.values(S_E1_LIMINAL_HUSH.accents ?? {}).map((a) => a.heroMaterial ?? ''),
    ].join('\n');

    expect(scanTextForLegalIssues(aText, 'S-A1')).toEqual([]);
    expect(scanTextForLegalIssues(eText, 'S-E1')).toEqual([]);

    const aSrc = readFileSync(join(REPO_ROOT, 'packages/studio-app/src/music/cartridges/chromeHalo.ts'), 'utf8');
    const eSrc = readFileSync(join(REPO_ROOT, 'packages/studio-app/src/music/cartridges/liminalHush.ts'), 'utf8');
    expect(scanTextForLegalIssues(aSrc, 'chromeHalo.ts')).toEqual([]);
    expect(scanTextForLegalIssues(eSrc, 'liminalHush.ts')).toEqual([]);
    expect(aSrc).not.toMatch(/\b808\b|\bRoland\b/i);
    expect(eSrc).not.toMatch(/\b808\b|\bRoland\b/i);
  });
});

describe('Phase 2 music-cart-ae: tapeStop & reverseTail FX', () => {
  it('applyTapeStop and tapeStopEffect are deterministic, finite, and decelerate pitch cleanly', () => {
    const n = 48_000;
    const a = makeStereoSine(n, 440, 0.7);
    const b = makeStereoSine(n, 440, 0.7);

    applyTapeStop(a.l, a.r, { startSample: 12_000, durationSamples: 24_000, curvePower: 2.0 });
    applyTapeStop(b.l, b.r, { startSample: 12_000, durationSamples: 24_000, curvePower: 2.0 });

    assertAllFinite(a.l, 'tapeStop.l');
    assertAllFinite(a.r, 'tapeStop.r');
    expect(a.l).toEqual(b.l);
    expect(a.r).toEqual(b.r);

    // Pre-stop region remains at ~440 Hz (~109.09 samples/cycle), deceleration drops pitch (longer period)
    const dryPeriod = averageZeroCrossingPeriod(a.l, 1000, 11_000);
    const earlyStopPeriod = averageZeroCrossingPeriod(a.l, 12_500, 20_000);
    const lateStopPeriod = averageZeroCrossingPeriod(a.l, 22_000, 33_000);

    expect(dryPeriod).toBeGreaterThan(104);
    expect(dryPeriod).toBeLessThan(114);
    expect(earlyStopPeriod).toBeGreaterThan(dryPeriod * 1.15);
    expect(lateStopPeriod).toBeGreaterThan(earlyStopPeriod * 1.5);

    // Effect interface matches direct helper
    const c = makeStereoSine(n, 440, 0.7);
    tapeStopEffect.process(c.l, c.r, {
      kind: 'tape_stop',
      version: 1,
      params: { startSample: 12_000, durationSamples: 24_000, curvePower: 2.0 },
    });
    expect(c.l).toEqual(a.l);
    expect(c.r).toEqual(a.r);
  });

  it('renderReverseTailRiser is deterministic, finite, swells exponentially, and aligns peak at targetEndSample', () => {
    const imp = new Float64Array(480);
    imp[0] = 1.0;
    const targetEnd = 96_000;
    const tailSamples = 48_000;

    const r1 = renderReverseTailRiser(imp, imp, {
      tailSamples,
      targetEndSample: targetEnd,
      decayRate: 4.2,
      preHpfHz: 200,
    });
    const r2 = renderReverseTailRiser(imp, imp, {
      tailSamples,
      targetEndSample: targetEnd,
      decayRate: 4.2,
      preHpfHz: 200,
    });

    assertAllFinite(r1.l, 'reverseTail.l');
    assertAllFinite(r1.r, 'reverseTail.r');
    expect(r1.l).toEqual(r2.l);
    expect(r1.r).toEqual(r2.r);

    expect(r1.start).toBe(targetEnd - tailSamples);
    expect(r1.start + r1.l.length).toBe(targetEnd);
    expect(r1.targetEndSample).toBe(targetEnd);
    // Peak aligns right at targetEndSample (within the final few samples before vacuum)
    expect(targetEnd - r1.peakSample).toBeLessThanOrEqual(16);

    // Monotonic swell across quarters of the reverse riser
    const q = tailSamples / 4;
    const rmsQ1 = rmsRange(r1.l, 0, q);
    const rmsQ2 = rmsRange(r1.l, q, 2 * q);
    const rmsQ3 = rmsRange(r1.l, 2 * q, 3 * q);
    const rmsQ4 = rmsRange(r1.l, 3 * q, tailSamples);
    expect(rmsQ2).toBeGreaterThan(rmsQ1);
    expect(rmsQ3).toBeGreaterThan(rmsQ2);
    expect(rmsQ4).toBeGreaterThan(rmsQ3);

    // Effect adapter runs cleanly in-place
    const buf = makeStereoSine(64_000, 330, 0.25);
    reverseTailEffect.process(buf.l, buf.r, {
      kind: 'reverse_tail',
      version: 1,
      params: { tailSamples: 24_000, targetEndSample: 48_000, decayRate: 4.0, preHpfHz: 200, mix: 0.7 },
    });
    assertAllFinite(buf.l, 'reverseTailEffect.l');
    assertAllFinite(buf.r, 'reverseTailEffect.r');
  });

  it('enforces audio purity, < 35 KB size cap, and LF-only line endings on all 4 new source files', () => {
    const files = [
      'packages/sfx-foley/src/music/engine/fx/tapeStop.ts',
      'packages/sfx-foley/src/music/engine/fx/reverseTail.ts',
      'packages/studio-app/src/music/cartridges/chromeHalo.ts',
      'packages/studio-app/src/music/cartridges/liminalHush.ts',
    ];
    for (const rel of files) {
      const abs = join(REPO_ROOT, rel);
      expect(statSync(abs).size, `${rel} exceeded 35 KB`).toBeLessThan(35 * 1024);
      const src = readFileSync(abs, 'utf8');
      expect(src.includes('\r'), `${rel} contains CR line endings`).toBe(false);
      expect(stripCommentsAndStrings(src).match(FORBIDDEN_PURITY_RE), `${rel} purity violation`).toBeNull();
    }
  });
});
