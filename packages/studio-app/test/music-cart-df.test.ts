/**
 * Phase 2 Slice `music-cart-df` verification suite:
 *  - `S-D1` Noir Widescreen & `S-F1` Gilded Grid cartridge specs, vault IDs vs `vault/index.json`,
 *    S2 vacuum bounds (60..200 ms), accent override limits (<= 3), and `scanTextForLegalIssues`
 *  - `fdn8Effect`, `fdn16Effect`, and `applyFdnReverb` determinism, stability/decay, 200 Hz wet HPF,
 *    coprime primes, and source purity
 *  - `braamUnisonInstrument` 3x2 pitch/velocity determinism, mono < 100 Hz sub core, DC check,
 *    louder = brighter, and source purity
 *  - Integration checks for `S-F1` mono-legato `subtractive.renderTrack` & brass-plate `SonicBody`
 *  - File size (< 35 KB) & strict LF line-ending hygiene
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NOTE_ART_CODE,
  SAMPLES_PER_FRAME,
  SAMPLE_RATE,
  type CompiledNote,
  type NoteCtx,
  type Voice,
} from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { compileSonicBodyToModalPatch } from '../../asset-vault/src/music/propResonators.ts';
import {
  FDN16_DELAY_PRIMES,
  FDN8_DELAY_PRIMES,
  applyFdnReverb,
  fdn16Effect,
  fdn8Effect,
} from '../../sfx-foley/src/music/engine/fx/fdn.ts';
import {
  BRAAM_UNISON_LABEL,
  braamUnisonInstrument,
} from '../../sfx-foley/src/music/engine/inst/braamUnison.ts';
import { exciterModalInstrument } from '../../sfx-foley/src/music/engine/inst/exciterModal.ts';
import { subtractiveInstrument } from '../../sfx-foley/src/music/engine/inst/subtractive.ts';
import { scanTextForLegalIssues } from '../src/legal/legalCompliance.ts';
import {
  GILDED_GRID_FDN_SPEC,
  GILDED_MONO_LINE_PATCH,
  GILDED_POLYRHYTHM_GRIDS,
  GILDED_VISUAL_ACCENT_MODES,
  S_F1_GILDED_GRID,
} from '../src/music/cartridges/gildedGrid.ts';
import {
  NOIR_WIDESCREEN_BRAAM_PATCH,
  NOIR_WIDESCREEN_FDN_SPEC,
  S_D1_NOIR_WIDESCREEN,
} from '../src/music/cartridges/noirWidescreen.ts';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const DEFAULT_CTX: NoteCtx = {
  sampleRate: SAMPLE_RATE,
  keyTonicPc: 2,
  tension: () => 0.5,
};

const FORBIDDEN_PURITY_RE =
  /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/g;

function stripCommentsAndStrings(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, ' ');
}

function loadVaultIds(): Set<string> {
  const raw = readFileSync(join(REPO_ROOT, 'vault', 'index.json'), 'utf8');
  const parsed = JSON.parse(raw) as { assets: { id: string }[] };
  return new Set(parsed.assets.map((a) => a.id));
}

function makeNote(
  id: string,
  midiCents: number,
  velocity: number,
  start = 0,
  durSamples = 24000,
  art: number = NOTE_ART_CODE.none,
  seed = 1414,
): CompiledNote {
  return { id, track: 0, start, end: start + durSamples, midiCents, velocity, seed, art };
}

function voiceSha256(v: Voice): string {
  const h = createHash('sha256');
  h.update(String(v.start));
  h.update(new Uint8Array(v.l.buffer, v.l.byteOffset, v.l.byteLength));
  h.update(new Uint8Array(v.r.buffer, v.r.byteOffset, v.r.byteLength));
  return h.digest('hex');
}

function stereoSha256(l: Float64Array, r: Float64Array): string {
  const h = createHash('sha256');
  h.update(new Uint8Array(l.buffer, l.byteOffset, l.byteLength));
  h.update(new Uint8Array(r.buffer, r.byteOffset, r.byteLength));
  return h.digest('hex');
}

function rmsSlice(buf: Float64Array, start: number, end: number): number {
  let sum = 0;
  const s = Math.max(0, start);
  const e = Math.min(buf.length, end);
  const len = Math.max(1, e - s);
  for (let i = s; i < e; i++) {
    sum += buf[i] * buf[i];
  }
  return Math.sqrt(sum / len);
}

function assertFiniteAndActive(l: Float64Array, r: Float64Array, label: string): number {
  expect(l.length, `${label}: empty left`).toBeGreaterThan(0);
  expect(r.length, `${label}: length mismatch`).toBe(l.length);
  let energy = 0;
  for (let i = 0; i < l.length; i++) {
    expect(Number.isFinite(l[i]) && Number.isFinite(r[i]), `${label}: non-finite at ${i}`).toBe(true);
    energy += l[i] * l[i] + r[i] * r[i];
  }
  const rms = Math.sqrt(energy / (2 * l.length));
  expect(rms, `${label}: silent output`).toBeGreaterThan(1e-5);
  return rms;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function isPrime(n: number): boolean {
  if (n < 2) return false;
  for (let d = 2; d * d <= n; d++) {
    if (n % d === 0) return false;
  }
  return true;
}

function correlateAtFreq(x: Float64Array, hz: number, start: number, end: number): number {
  const n = end - start;
  let cSum = 0;
  let sSum = 0;
  for (let i = start; i < end; i++) {
    const ph = (2 * Math.PI * hz * i) / SAMPLE_RATE;
    cSum += x[i] * Math.cos(ph);
    sSum += x[i] * Math.sin(ph);
  }
  return (2 * Math.hypot(cSum, sSum)) / n;
}

describe('Phase 2 Slice music-cart-df: S-D1 Noir Widescreen & S-F1 Gilded Grid', () => {
  it('validates S_D1_NOIR_WIDESCREEN vault IDs, S2 vacuum bounds, accents, and legal compliance', () => {
    const vaultIds = loadVaultIds();

    expect(S_D1_NOIR_WIDESCREEN.id).toBe('S-D1');
    expect(S_D1_NOIR_WIDESCREEN.tier).toBe('pro_studio');
    expect(S_D1_NOIR_WIDESCREEN.group).toBe('D');
    expect(S_D1_NOIR_WIDESCREEN.pairs).toEqual(['D16', 'D17', 'D18', 'D19', 'D20']);
    expect(S_D1_NOIR_WIDESCREEN.mixProfile).toBe('widescreen-noir');
    expect(S_D1_NOIR_WIDESCREEN.tempo).toEqual({ minBpm: 60, maxBpm: 90, picksBpm: [75, 90] });
    expect(S_D1_NOIR_WIDESCREEN.modes).toEqual(['aeolian', 'harmonic_minor']);

    expect(vaultIds.has(S_D1_NOIR_WIDESCREEN.spaceId)).toBe(true);
    expect(vaultIds.has(S_D1_NOIR_WIDESCREEN.heroChain.spaceId)).toBe(true);
    expect(S_D1_NOIR_WIDESCREEN.defaultHeroVaultIds.length).toBeGreaterThanOrEqual(1);
    expect(S_D1_NOIR_WIDESCREEN.defaultHeroVaultIds.length).toBeLessThanOrEqual(3);
    for (const h of S_D1_NOIR_WIDESCREEN.defaultHeroVaultIds) {
      expect(vaultIds.has(h), `missing hero vault id: ${h}`).toBe(true);
    }

    // Chromatic mediant progression steps present
    const hasMediantAlteration = S_D1_NOIR_WIDESCREEN.progressions.some((p) =>
      p.steps.some((s) => s.alterSemis !== undefined && s.alterSemis !== 0),
    );
    expect(hasMediantAlteration).toBe(true);

    // Voice tracks: non-bespoke & non-prop instruments exist in vault/index.json
    for (const vt of S_D1_NOIR_WIDESCREEN.voiceTracks) {
      if (!vt.instrument.startsWith('bespoke.') && !vt.instrument.startsWith('music.props.')) {
        expect(vaultIds.has(vt.instrument), `missing voice track vault id: ${vt.instrument}`).toBe(true);
      }
    }

    // Percussion lanes use verified vault recordings and honest perc:* labels
    for (const lane of S_D1_NOIR_WIDESCREEN.percussionKit) {
      expect(vaultIds.has(lane.vaultId), `missing perc vault id: ${lane.vaultId}`).toBe(true);
      expect(lane.need.startsWith('perc:')).toBe(true);
    }

    // S2 hero chain: 1.5 s riser, 7-frame hitstop vacuum (116.7 ms inside 60..200 ms), 4-layer impact
    expect(S_D1_NOIR_WIDESCREEN.heroChain.riserSamples).toBe(72_000);
    expect(S_D1_NOIR_WIDESCREEN.heroChain.vacuumFrames).toBe(7);
    const vacSamples = S_D1_NOIR_WIDESCREEN.heroChain.vacuumFrames * SAMPLES_PER_FRAME;
    expect(vacSamples).toBe(5_600);
    const vacMs = (vacSamples / SAMPLE_RATE) * 1000;
    expect(vacMs).toBeGreaterThanOrEqual(60);
    expect(vacMs).toBeLessThanOrEqual(200);
    expect(S_D1_NOIR_WIDESCREEN.heroChain.impactLayers).toHaveLength(4);
    for (const layer of S_D1_NOIR_WIDESCREEN.heroChain.impactLayers) {
      if (!layer.startsWith('music.props.')) {
        expect(vaultIds.has(layer), `missing impact layer vault id: ${layer}`).toBe(true);
      }
    }

    // Prop resonators reference verified vault props & exciters
    expect(vaultIds.has(S_D1_NOIR_WIDESCREEN.propResonators.steelRing.propVaultId)).toBe(true);
    expect(vaultIds.has(S_D1_NOIR_WIDESCREEN.propResonators.steelRing.body.exciterVaultId!)).toBe(true);
    expect(vaultIds.has(S_D1_NOIR_WIDESCREEN.propResonators.membraneEnsemble.propVaultId)).toBe(true);
    expect(vaultIds.has(S_D1_NOIR_WIDESCREEN.propResonators.membraneEnsemble.body.exciterVaultId!)).toBe(true);

    // D16..D20 accents <= 3 fields & valid spaceId
    for (const code of S_D1_NOIR_WIDESCREEN.pairs) {
      const acc = S_D1_NOIR_WIDESCREEN.accents?.[code];
      expect(acc, `missing accent ${code}`).toBeDefined();
      expect(Object.keys(acc!).length).toBeLessThanOrEqual(3);
      if (acc?.spaceId) expect(vaultIds.has(acc.spaceId)).toBe(true);
    }

    // Legal compliance scan
    const corpus = [
      S_D1_NOIR_WIDESCREEN.title,
      S_D1_NOIR_WIDESCREEN.mixProfile,
      NOIR_WIDESCREEN_BRAAM_PATCH.label ?? '',
      ...S_D1_NOIR_WIDESCREEN.heroChain.communicatesPool,
      ...Object.values(S_D1_NOIR_WIDESCREEN.accents ?? {}).map((a) => a.heroMaterial ?? ''),
    ].join('\n');
    expect(scanTextForLegalIssues(corpus, 'S_D1_NOIR_WIDESCREEN')).toEqual([]);
    expect(NOIR_WIDESCREEN_FDN_SPEC.params.hpfHz).toBeGreaterThanOrEqual(200);
  });

  it('validates S_F1_GILDED_GRID vault IDs, S2 vacuum bounds, accents, Lydian F28/F29, and legal compliance', () => {
    const vaultIds = loadVaultIds();

    expect(S_F1_GILDED_GRID.id).toBe('S-F1');
    expect(S_F1_GILDED_GRID.tier).toBe('pro_studio');
    expect(S_F1_GILDED_GRID.group).toBe('F');
    expect(S_F1_GILDED_GRID.pairs).toEqual(['F26', 'F27', 'F28', 'F29', 'F30', 'F31', 'F32', 'F33']);
    expect(S_F1_GILDED_GRID.mixProfile).toBe('poster-optical');
    expect(S_F1_GILDED_GRID.tempo).toEqual({ minBpm: 100, maxBpm: 144, picksBpm: [100, 120, 144] });
    expect(S_F1_GILDED_GRID.modes).toEqual(['phrygian', 'dorian', 'lydian']);

    expect(vaultIds.has(S_F1_GILDED_GRID.spaceId)).toBe(true);
    expect(vaultIds.has(S_F1_GILDED_GRID.heroChain.spaceId)).toBe(true);
    for (const h of S_F1_GILDED_GRID.defaultHeroVaultIds) {
      expect(vaultIds.has(h), `missing hero vault id: ${h}`).toBe(true);
    }

    // Modes include Phrygian, Dorian, and Lydian (for F28/F29)
    expect(GILDED_VISUAL_ACCENT_MODES.F28).toBe('lydian');
    expect(GILDED_VISUAL_ACCENT_MODES.F29).toBe('lydian');
    const progModes = new Set(S_F1_GILDED_GRID.progressions.map((p) => p.mode));
    expect(progModes.has('phrygian')).toBe(true);
    expect(progModes.has('dorian')).toBe(true);
    expect(progModes.has('lydian')).toBe(true);

    // Euclidean 5/16, 7/16, and 3+3+2 polymetric grids
    expect(GILDED_POLYRHYTHM_GRIDS.euclid5of16.replace(/[^Xx]/g, '').length).toBe(5);
    expect(GILDED_POLYRHYTHM_GRIDS.euclid7of16.replace(/[^Xx]/g, '').length).toBe(7);
    expect(GILDED_POLYRHYTHM_GRIDS.tresillo332).toBe('X..x..x.X..x..x.');

    for (const vt of S_F1_GILDED_GRID.voiceTracks) {
      if (!vt.instrument.startsWith('bespoke.') && !vt.instrument.startsWith('music.props.')) {
        expect(vaultIds.has(vt.instrument), `missing voice track vault id: ${vt.instrument}`).toBe(true);
      }
    }
    for (const lane of S_F1_GILDED_GRID.percussionKit) {
      expect(vaultIds.has(lane.vaultId), `missing perc vault id: ${lane.vaultId}`).toBe(true);
      expect(lane.need.startsWith('perc:')).toBe(true);
    }

    // S2 hero chain: 1.2 s riser (57,600), 6-frame vacuum (4,800 = 100 ms), 4-layer impact
    expect(S_F1_GILDED_GRID.heroChain.riserSamples).toBe(57_600);
    expect(S_F1_GILDED_GRID.heroChain.vacuumFrames).toBe(6);
    const vacSamples = S_F1_GILDED_GRID.heroChain.vacuumFrames * SAMPLES_PER_FRAME;
    expect(vacSamples).toBe(4_800);
    const vacMs = (vacSamples / SAMPLE_RATE) * 1000;
    expect(vacMs).toBeGreaterThanOrEqual(60);
    expect(vacMs).toBeLessThanOrEqual(200);
    expect(S_F1_GILDED_GRID.heroChain.impactLayers).toHaveLength(4);
    for (const layer of S_F1_GILDED_GRID.heroChain.impactLayers) {
      if (!layer.startsWith('music.props.')) {
        expect(vaultIds.has(layer), `missing impact layer vault id: ${layer}`).toBe(true);
      }
    }

    // Brass plate SonicBody [1, 2.76, 5.40, 8.93]
    const brass = S_F1_GILDED_GRID.propResonators.brassPlate;
    expect(vaultIds.has(brass.propVaultId)).toBe(true);
    expect(vaultIds.has(brass.body.exciterVaultId!)).toBe(true);
    expect(brass.body.material).toBe('brass');
    expect(brass.body.shape).toBe('plate');
    expect(brass.body.modeRatios).toEqual([1, 2.76, 5.4, 8.93]);

    // F26..F33 accents <= 3 fields
    for (const code of S_F1_GILDED_GRID.pairs) {
      const acc = S_F1_GILDED_GRID.accents?.[code];
      expect(acc, `missing accent ${code}`).toBeDefined();
      expect(Object.keys(acc!).length).toBeLessThanOrEqual(3);
      if (acc?.spaceId) expect(vaultIds.has(acc.spaceId)).toBe(true);
    }

    const corpus = [
      S_F1_GILDED_GRID.title,
      S_F1_GILDED_GRID.mixProfile,
      ...S_F1_GILDED_GRID.heroChain.communicatesPool,
      ...Object.values(S_F1_GILDED_GRID.accents ?? {}).map((a) => a.heroMaterial ?? ''),
    ].join('\n');
    expect(scanTextForLegalIssues(corpus, 'S_F1_GILDED_GRID')).toEqual([]);
    expect(GILDED_GRID_FDN_SPEC.params.hpfHz).toBeGreaterThanOrEqual(200);
  });

  it('fdn8Effect and fdn16Effect are deterministic, coprime, stable (decaying smoothly), and enforce 200 Hz wet HPF', () => {
    expect(FDN8_DELAY_PRIMES).toHaveLength(8);
    expect(FDN16_DELAY_PRIMES).toHaveLength(16);
    for (const primes of [FDN8_DELAY_PRIMES, FDN16_DELAY_PRIMES]) {
      for (let i = 0; i < primes.length; i++) {
        expect(isPrime(primes[i])).toBe(true);
        for (let j = i + 1; j < primes.length; j++) {
          expect(gcd(primes[i], primes[j])).toBe(1);
        }
      }
    }

    const n = SAMPLE_RATE * 3;
    for (const [label, fx, spec] of [
      ['fdn8', fdn8Effect, GILDED_GRID_FDN_SPEC],
      ['fdn16', fdn16Effect, NOIR_WIDESCREEN_FDN_SPEC],
    ] as const) {
      const l1 = new Float64Array(n);
      const r1 = new Float64Array(n);
      l1[0] = 1.0;
      r1[0] = -0.85;
      const l2 = l1.slice();
      const r2 = r1.slice();

      fx.process(l1, r1, spec);
      fx.process(l2, r2, spec);

      assertFiniteAndActive(l1, r1, label);
      expect(stereoSha256(l1, r1)).toBe(stereoSha256(l2, r2));

      // Verify smooth energy decay over time (zero blow-up)
      const earlyRms = rmsSlice(l1, 2000, 24000);
      const midRms = rmsSlice(l1, 48000, 72000);
      const lateRms = rmsSlice(l1, 110000, 144000);
      expect(earlyRms).toBeGreaterThan(midRms);
      expect(midRms).toBeGreaterThan(lateRms);
    }

    // Wet 200 Hz HPF check via applyFdnReverb: 50 Hz is heavily attenuated vs 1000 Hz
    const hpfLen = SAMPLE_RATE;
    const hl = new Float64Array(hpfLen);
    const hr = new Float64Array(hpfLen);
    for (let i = 0; i < hpfLen; i++) {
      const s50 = Math.sin((2 * Math.PI * 50 * i) / SAMPLE_RATE);
      const s1k = Math.sin((2 * Math.PI * 1000 * i) / SAMPLE_RATE);
      hl[i] = s50 + s1k;
      hr[i] = s50 + s1k;
    }
    applyFdnReverb(hl, hr, { order: 8, rt60Sec: 1.5, preDelayMs: 0, wet: 1, dry: 0, hpfHz: 200 });
    const amp50 = correlateAtFreq(hl, 50, 12000, hpfLen);
    const amp1k = correlateAtFreq(hl, 1000, 12000, hpfLen);
    expect(amp1k).toBeGreaterThan(0.05);
    const attenDb = 20 * Math.log10(Math.max(1e-12, amp50) / amp1k);
    expect(attenDb).toBeLessThan(-18);
  });

  it('braamUnisonInstrument passes 3x2 pitch/velocity determinism, mono < 100 Hz sub core, DC, and brighter-velocity checks', () => {
    expect(braamUnisonInstrument.kind).toBe('braam_unison');
    expect(BRAAM_UNISON_LABEL).toBe('unison swell');

    const pitches = [4500, 6000, 7200] as const; // A2, C4, C5
    const velocities = [48, 116] as const;

    for (const midiCents of pitches) {
      for (const vel of velocities) {
        const note = makeNote(`braam_${midiCents}_${vel}`, midiCents, vel, 0, 36000, NOTE_ART_CODE.none, 7711);
        const v1 = braamUnisonInstrument.renderNote(note, NOIR_WIDESCREEN_BRAAM_PATCH, DEFAULT_CTX);
        const v2 = braamUnisonInstrument.renderNote(note, NOIR_WIDESCREEN_BRAAM_PATCH, DEFAULT_CTX);
        expect(v1.l).toBeInstanceOf(Float64Array);
        expect(v1.r).toBeInstanceOf(Float64Array);
        assertFiniteAndActive(v1.l, v1.r, `braam @ ${midiCents}/${vel}`);
        expect(voiceSha256(v1)).toBe(voiceSha256(v2));

        // DC <= 0.001
        let sumL = 0;
        let sumR = 0;
        for (let i = 0; i < v1.l.length; i++) {
          sumL += v1.l[i];
          sumR += v1.r[i];
        }
        expect(Math.abs(sumL / v1.l.length)).toBeLessThanOrEqual(0.001);
        expect(Math.abs(sumR / v1.r.length)).toBeLessThanOrEqual(0.001);
      }
    }

    // Sub-octave mono core (< 100 Hz): A1 (55 Hz, midi 3300) stays strictly mono (S/M <= -24 dB)
    const subNote = makeNote('braam_sub', 3300, 116, 0, 36000, NOTE_ART_CODE.none, 99);
    const subVoice = braamUnisonInstrument.renderNote(subNote, NOIR_WIDESCREEN_BRAAM_PATCH, DEFAULT_CTX);
    let midSq = 0;
    let sideSq = 0;
    for (let i = 0; i < subVoice.l.length; i++) {
      const m = 0.5 * (subVoice.l[i] + subVoice.r[i]);
      const s = 0.5 * (subVoice.l[i] - subVoice.r[i]);
      midSq += m * m;
      sideSq += s * s;
    }
    const smDb = 10 * Math.log10(Math.max(1e-24, sideSq) / Math.max(1e-24, midSq));
    expect(smDb).toBeLessThanOrEqual(-24);

    // Louder = brighter/stronger across velocities
    const soft = braamUnisonInstrument.renderNote(makeNote('soft', 4500, 48, 0, 36000), NOIR_WIDESCREEN_BRAAM_PATCH, DEFAULT_CTX);
    const loud = braamUnisonInstrument.renderNote(makeNote('loud', 4500, 116, 0, 36000), NOIR_WIDESCREEN_BRAAM_PATCH, DEFAULT_CTX);
    expect(rmsSlice(loud.l, 0, loud.l.length)).toBeGreaterThan(rmsSlice(soft.l, 0, soft.l.length));
  });

  it('integrates S-F1 mono-legato subtractive line and scene-struck brass-plate & steel-ring resonators', () => {
    const lineNotes: CompiledNote[] = [
      makeNote('g1', 5300, 100, 0, 12000, NOTE_ART_CODE.none, 11),
      makeNote('g2', 6000, 110, 11000, 12000, NOTE_ART_CODE.slide, 12),
      makeNote('g3', 6100, 122, 23000, 12000, NOTE_ART_CODE.accent, 13),
    ];
    const lineA = subtractiveInstrument.renderTrack!(lineNotes, GILDED_MONO_LINE_PATCH, DEFAULT_CTX);
    const lineB = subtractiveInstrument.renderTrack!(lineNotes, GILDED_MONO_LINE_PATCH, DEFAULT_CTX);
    assertFiniteAndActive(lineA.l, lineA.r, 'S-F1 mono-legato line');
    expect(voiceSha256(lineA)).toBe(voiceSha256(lineB));

    const brassPatch = compileSonicBodyToModalPatch(S_F1_GILDED_GRID.propResonators.brassPlate.body);
    const steelPatch = compileSonicBodyToModalPatch(S_D1_NOIR_WIDESCREEN.propResonators.steelRing.body);
    const brassVoice = exciterModalInstrument.renderNote(makeNote('brass', 6500, 115), brassPatch, DEFAULT_CTX);
    const steelVoice = exciterModalInstrument.renderNote(makeNote('steel', 6900, 115), steelPatch, DEFAULT_CTX);
    assertFiniteAndActive(brassVoice.l, brassVoice.r, 'S-F1 brass plate');
    assertFiniteAndActive(steelVoice.l, steelVoice.r, 'S-D1 steel ring');
  });

  it('satisfies detMath purity, < 35 KB file size, strict LF line endings, and zero legal issues across slice files', () => {
    const files = [
      'packages/sfx-foley/src/music/engine/fx/fdn.ts',
      'packages/sfx-foley/src/music/engine/inst/braamUnison.ts',
      'packages/studio-app/src/music/cartridges/noirWidescreen.ts',
      'packages/studio-app/src/music/cartridges/gildedGrid.ts',
    ];
    for (const rel of files) {
      const abs = join(REPO_ROOT, rel);
      const raw = readFileSync(abs);
      expect(raw.byteLength, `${rel} exceeds 35 KB`).toBeLessThan(35 * 1024);
      const text = raw.toString('utf8');
      expect(text.includes('\r\n'), `${rel} contains CRLF`).toBe(false);
      expect(scanTextForLegalIssues(text, rel)).toEqual([]);
      if (rel.startsWith('packages/sfx-foley/src/')) {
        expect(stripCommentsAndStrings(text).match(FORBIDDEN_PURITY_RE) ?? [], `${rel} purity hit`).toEqual([]);
      }
    }
  });
});
