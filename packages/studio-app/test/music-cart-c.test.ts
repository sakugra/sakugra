/**
 * Phase 2 Slice `music-cart-c` verification suite:
 *  - `S-C1` Phosphor Break specification, vault ID verification against `vault/index.json`,
 *    S2 8th-note vacuum math (10 frames @ 180 BPM = 166.7 ms, 12 frames @ 150 BPM = 200 ms),
 *    `ostinato: true` growl bass, C11..C15 accents, and `scanTextForLegalIssues` (0 issues)
 *  - `programBreakPatterns` & `buildStutterGateRiserEvents` determinism, 100-salt variation,
 *    clean `hush` dropout, bar-end ghost fills, and accelerating 32nd/64th stutter-gate riser
 *  - Full `Score` assembly passing `validateScore` and S0-S3 + 80/20 `lintScore`
 *  - `crush` + ping-pong `delay` FX integration & `subtractive` mono `< 90 Hz` / `drumSynth` determinism
 *  - Deterministic purity (`detMath` only, zero banned `Math.*`/`**`/`Date`/`localeCompare`, < 35 KB, LF)
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  PPQ,
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  canonicalJson,
  sha256Hex,
  tickToSample,
  utf8,
  validateScore,
  type NoteCtx,
  type PictureAnchor,
  type Score,
  type Section,
  type TempoSeg,
  type Track,
} from '@sakugra/contracts';
import { crushEffect } from '../../sfx-foley/src/music/engine/fx/crush.ts';
import { delayEffect } from '../../sfx-foley/src/music/engine/fx/delay.ts';
import { drumSynthInstrument } from '../../sfx-foley/src/music/engine/inst/drumSynth.ts';
import { subtractiveInstrument } from '../../sfx-foley/src/music/engine/inst/subtractive.ts';
import { scanTextForLegalIssues } from '../src/legal/legalCompliance.ts';
import {
  S_C1_PHOSPHOR_BREAK,
  asAuthoredSonicCartridge,
} from '../src/music/cartridges/phosphorBreak.ts';
import {
  buildStutterGateRiserEvents,
  computeEighthNoteVacuumFrames,
  computeEighthNoteVacuumInfo,
  programBreakPatterns,
} from '../src/music/compose/breakProgrammer.ts';
import { generateBass } from '../src/music/compose/bass.ts';
import { planForm, type PlannedSection } from '../src/music/compose/form.ts';
import { planHarmony } from '../src/music/compose/harmony.ts';
import { generateHook } from '../src/music/compose/hook.ts';
import { buildTransitions } from '../src/music/compose/transitions.ts';
import { voiceChords } from '../src/music/compose/voicing.ts';
import { lintScore } from '../src/music/lint/index.ts';
import { solvePictureSync } from '../src/music/syncSolve.ts';

const THIS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(THIS_DIR, '..', '..', '..');

const BANNED_MATH_METHODS = [
  'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
  'exp', 'expm1', 'log', 'log1p', 'log2', 'log10',
  'pow', 'hypot', 'cbrt', 'random',
].join('|');

const BANNED_PURITY_RE = new RegExp(
  '\\bMath\\.(?:' + BANNED_MATH_METHODS + ')\\b|\\*\\*|\\bDate\\b|\\blocaleCompare\\b|\\bIntl\\b',
  'g',
);

interface VaultIndexJson {
  readonly assets: readonly { readonly id: string }[];
}

function loadVaultAssetIds(): Set<string> {
  const raw = readFileSync(join(REPO_ROOT, 'vault', 'index.json'), 'utf8');
  const parsed = JSON.parse(raw) as VaultIndexJson;
  return new Set(parsed.assets.map((a) => a.id));
}

function stripCommentsAndStrings(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = i + 1 < n ? src[i + 1] : '';
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n) {
        if (src[i] === '*' && i + 1 < n && src[i + 1] === '/') {
          out += '  ';
          i += 2;
          break;
        }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      const q = ch;
      out += ' ';
      i++;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i + 1] === '\n' ? ' \n' : '  ';
          i += 2;
          continue;
        }
        const cur = src[i];
        out += cur === '\n' ? '\n' : ' ';
        i++;
        if (cur === q) break;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

describe('S-C1 Phosphor Break cartridge & S2 8th-note vacuum law', () => {
  it('defines canonical S-C1 free-core Group C specs, vault IDs, ostinato bass, and C11..C15 accents', () => {
    const vaultIds = loadVaultAssetIds();

    expect(S_C1_PHOSPHOR_BREAK.id).toBe('S-C1');
    expect(S_C1_PHOSPHOR_BREAK.title).toBe('Phosphor Break');
    expect(S_C1_PHOSPHOR_BREAK.tier).toBe('free_core');
    expect(S_C1_PHOSPHOR_BREAK.group).toBe('C');
    expect(S_C1_PHOSPHOR_BREAK.pairs).toEqual(['C11', 'C12', 'C13', 'C14', 'C15']);
    expect(S_C1_PHOSPHOR_BREAK.mixProfile).toBe('break-telemetry');
    expect(S_C1_PHOSPHOR_BREAK.tempo).toEqual({
      minBpm: 160,
      maxBpm: 180,
      picksBpm: [180, 150],
    });
    expect(S_C1_PHOSPHOR_BREAK.modes).toEqual(['phrygian', 'aeolian']);

    // Verified vault IR & default hero IDs
    expect(vaultIds.has(S_C1_PHOSPHOR_BREAK.spaceId)).toBe(true);
    expect(vaultIds.has(S_C1_PHOSPHOR_BREAK.heroChain.spaceId)).toBe(true);
    for (const heroId of S_C1_PHOSPHOR_BREAK.defaultHeroVaultIds) {
      expect(vaultIds.has(heroId), `missing hero vault id: ${heroId}`).toBe(true);
    }

    // Voice tracks: glass_bell chimes, glass_pad bed, and mono < 90 Hz growl bass flagged `ostinato: true`
    const chimes = S_C1_PHOSPHOR_BREAK.voiceTracks.find((t) => t.id === 'chimes');
    const bass = S_C1_PHOSPHOR_BREAK.voiceTracks.find((t) => t.id === 'bass');
    expect(chimes?.instrument).toBe('music.patches.glass_bell');
    expect(bass?.ostinato).toBe(true);
    expect(S_C1_PHOSPHOR_BREAK.growlBassPatch.monoBelowHz).toBe(90);
    expect(S_C1_PHOSPHOR_BREAK.growlBassPatch.shape).toBe('saw');

    for (const vt of S_C1_PHOSPHOR_BREAK.voiceTracks) {
      if (!vt.instrument.startsWith('music.props.') && !vt.instrument.startsWith('bespoke.')) {
        expect(vaultIds.has(vt.instrument), `missing voice vault id: ${vt.instrument}`).toBe(true);
      }
    }

    // Percussion lanes all reference real vault recordings with honest `perc:*` need labels
    for (const lane of S_C1_PHOSPHOR_BREAK.percussionKit) {
      expect(vaultIds.has(lane.vaultId), `missing perc vault id: ${lane.vaultId}`).toBe(true);
      expect(lane.need.startsWith('perc:')).toBe(true);
    }

    // Hero chain: 0.8 s (38,400 samples) riser, 10-frame 8th-note vacuum, 4-layer impact
    expect(S_C1_PHOSPHOR_BREAK.heroChain.riserSamples).toBe(38_400);
    expect(S_C1_PHOSPHOR_BREAK.heroChain.vacuumFrames).toBe(10);
    expect(S_C1_PHOSPHOR_BREAK.heroChain.impactLayers).toHaveLength(4);
    for (const layer of S_C1_PHOSPHOR_BREAK.heroChain.impactLayers) {
      if (!layer.startsWith('music.props.')) {
        expect(vaultIds.has(layer), `missing impact layer vault id: ${layer}`).toBe(true);
      }
    }
    expect(vaultIds.has(S_C1_PHOSPHOR_BREAK.propResonators.metallicBar.body.exciterVaultId!)).toBe(true);

    // Music bus FX: crush + ping-pong micro-delay
    const [crushSpec, delaySpec] = S_C1_PHOSPHOR_BREAK.busEffects.music;
    expect(crushSpec.kind).toBe('crush');
    expect(delaySpec.kind).toBe('delay');
    expect(delaySpec.params.pingPong).toBeGreaterThanOrEqual(0.5);

    // C11..C15 accents (<= 3 override fields each)
    for (const code of S_C1_PHOSPHOR_BREAK.pairs) {
      const accent = S_C1_PHOSPHOR_BREAK.accents?.[code];
      expect(accent, `missing accent for ${code}`).toBeDefined();
      expect(Object.keys(accent!).length).toBeLessThanOrEqual(3);
      if (accent?.spaceId) {
        expect(vaultIds.has(accent.spaceId)).toBe(true);
      }
    }
  });

  it('computes exact S2-legal 8th-note vacuum frames at 180 BPM (10 frames = 166.7 ms) and 150 BPM (12 frames = 200 ms)', () => {
    const info180 = computeEighthNoteVacuumInfo([16_000, 1]);
    expect(info180.frames).toBe(10);
    expect(info180.samples).toBe(8_000);
    expect(info180.ms).toBeCloseTo(166.6667, 3);
    expect(info180.ms).toBeGreaterThanOrEqual(60);
    expect(info180.ms).toBeLessThanOrEqual(200);

    const info150 = computeEighthNoteVacuumInfo([19_200, 1]);
    expect(info150.frames).toBe(12);
    expect(info150.samples).toBe(9_600);
    expect(info150.ms).toBe(200);

    // Arbitrary rational spq values clamp strictly within 3..12 frames (60..200 ms S2 window)
    expect(computeEighthNoteVacuumFrames([18_000, 1])).toBe(11); // 160 BPM
    expect(computeEighthNoteVacuumFrames([288_000, 17])).toBe(11); // ~170 BPM rational
    expect(computeEighthNoteVacuumFrames([3_000, 1])).toBe(3); // clamped min
    expect(computeEighthNoteVacuumFrames([48_000, 1])).toBe(12); // clamped max
  });

  it('passes scanTextForLegalIssues with zero trademark or premature registration issues', () => {
    const surfaceText = [
      S_C1_PHOSPHOR_BREAK.id,
      S_C1_PHOSPHOR_BREAK.title,
      S_C1_PHOSPHOR_BREAK.mixProfile,
      ...S_C1_PHOSPHOR_BREAK.heroChain.communicatesPool,
      ...S_C1_PHOSPHOR_BREAK.progressions.map((p) => p.id),
      ...S_C1_PHOSPHOR_BREAK.motifArchetypes.map((m) => m.id),
      ...S_C1_PHOSPHOR_BREAK.pairs.map((c) => S_C1_PHOSPHOR_BREAK.accents?.[c]?.heroMaterial ?? ''),
    ].join('\n');
    expect(scanTextForLegalIssues(surfaceText, 'S-C1_surface')).toEqual([]);

    const cartSrc = readFileSync(join(REPO_ROOT, 'packages/studio-app/src/music/cartridges/phosphorBreak.ts'), 'utf8');
    const progSrc = readFileSync(join(REPO_ROOT, 'packages/studio-app/src/music/compose/breakProgrammer.ts'), 'utf8');
    expect(scanTextForLegalIssues(cartSrc, 'phosphorBreak.ts')).toEqual([]);
    expect(scanTextForLegalIssues(progSrc, 'breakProgrammer.ts')).toEqual([]);
  });
});

describe('Breakbeat slice programmer & stutter-gate riser determinism', () => {
  const sections: readonly PlannedSection[] = [
    { id: 'intro', role: 'intro', startBar: 0, bars: 2, energy: 250 },
    { id: 'theme', role: 'theme', startBar: 2, bars: 4, energy: 550 },
    { id: 'build', role: 'build', startBar: 6, bars: 2, energy: 750 },
    { id: 'hush', role: 'hush', startBar: 8, bars: 1, energy: 120 },
    { id: 'drop', role: 'drop', startBar: 9, bars: 4, energy: 1000 },
    { id: 'break', role: 'break', startBar: 13, bars: 1, energy: 480 },
    { id: 'outro', role: 'outro', startBar: 14, bars: 2, energy: 200 },
  ];

  it('produces identical outputs on repeat seeds and varies across 100 distinct salts', () => {
    const baseOpts = {
      percussionKit: S_C1_PHOSPHOR_BREAK.percussionKit,
      sections,
      barTicks: 4 * PPQ,
      stepsPerBar: 16,
      spq: [16_000, 1] as const,
      dropSample: 576_000,
      seed: 2026,
      salt: 'phosphor_break_salt_0001',
    };

    const runA = programBreakPatterns(baseOpts);
    const runB = programBreakPatterns(baseOpts);
    expect(runA).toEqual(runB);
    expect(runA.vacuumFrames).toBe(10);

    // Clean `hush` dropout (zero orders)
    expect(runA.sectionOrders.hush).toEqual([]);

    // Active syncopated 16-step grids for intro, theme, build, drop, break, outro
    for (const roleId of ['intro', 'theme', 'build', 'drop', 'break', 'outro']) {
      expect(runA.sectionOrders[roleId]?.length, `missing patterns for ${roleId}`).toBeGreaterThan(0);
    }

    // Ghost snares (`~`) appear in programmed snare patterns
    const snarePatternIds = new Set(
      Object.values(runA.sectionOrders)
        .flat()
        .filter((o) => o.trackId === 'snare')
        .map((o) => o.patternId),
    );
    const snareGrids = runA.patterns
      .filter((p) => snarePatternIds.has(p.id))
      .map((p) => p.grid ?? '');
    expect(snareGrids.some((g) => g.includes('~'))).toBe(true);

    // Drop bar 0 yields step 0 (`.`) to S2 hero impact
    const dropFirstKick = runA.sectionOrders.drop.find((o) => o.trackId === 'kick' && o.atBar === 0);
    const dropFirstKickPat = runA.patterns.find((p) => p.id === dropFirstKick?.patternId);
    expect(dropFirstKickPat?.grid?.startsWith('.')).toBe(true);

    // Variation across 100 distinct salts
    const fingerprints = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const res = programBreakPatterns({
        ...baseOpts,
        salt: `phosphor_salt_${String(i).padStart(4, '0')}`,
      });
      fingerprints.add(sha256Hex(utf8(canonicalJson({ patterns: res.patterns, orders: res.sectionOrders }))));
    }
    expect(fingerprints.size).toBeGreaterThanOrEqual(40);
  });

  it('builds a 0.8 s stutter-gate riser with 32nd-note subdivisions accelerating into the 8th-note vacuum mute', () => {
    const dropSample = 576_000; // frame 720
    const rA = buildStutterGateRiserEvents({
      dropSample,
      spq: [16_000, 1],
      seed: 1414,
      salt: 'stutter_salt_001',
    });
    const rB = buildStutterGateRiserEvents({
      dropSample,
      spq: [16_000, 1],
      seed: 1414,
      salt: 'stutter_salt_001',
    });

    expect(rA).toEqual(rB);
    expect(rA.vacuumFrames).toBe(10);
    expect(rA.vacuumSamples).toBe(8_000);
    expect(rA.vacuumEndSample).toBe(dropSample);
    expect(rA.vacuumStartSample).toBe(dropSample - 8_000);
    expect(rA.riserEndSample).toBe(rA.vacuumStartSample);
    expect(rA.riserEndSample - rA.riserStartSample).toBe(38_400);

    const subs = new Set(rA.events.map((e) => e.subdivision));
    expect(subs.has('16th')).toBe(true);
    expect(subs.has('32nd')).toBe(true);
    expect(subs.has('64th')).toBe(true);

    for (let i = 0; i < rA.events.length; i++) {
      const ev = rA.events[i];
      expect(ev.startSample).toBeGreaterThanOrEqual(rA.riserStartSample);
      expect(ev.endSample).toBeLessThanOrEqual(rA.vacuumStartSample);
      expect(ev.gateSamples).toBeGreaterThan(0);
      expect(ev.gateSamples).toBeLessThanOrEqual(ev.endSample - ev.startSample);
      if (i > 0) {
        expect(ev.startSample).toBe(rA.events[i - 1].endSample);
      }
    }
    expect(rA.events[rA.events.length - 1].endSample).toBe(rA.vacuumStartSample);
  });

  it('composes a full S-C1 Score that passes validateScore and S0-S3 + 80/20 lintScore', () => {
    const cartridgeView = asAuthoredSonicCartridge(S_C1_PHOSPHOR_BREAK);
    const totalFrames = 960; // 16 s at 60 fps = 12 bars at 180 BPM
    const anchors: readonly PictureAnchor[] = [
      { frame: 640, kind: 'hitstop', want: 'impact', weight: 10 }, // bar 8 = 66.7%
    ];
    const sync = solvePictureSync({
      totalFrames,
      anchors,
      tempoRange: cartridgeView.tempo,
      preferredBpm: 180,
      meterNum: 4,
      meterDen: 4,
    });
    expect(sync.spq).toEqual([16_000, 1]);
    expect(sync.dropBar).toBe(8);
    expect(sync.dropFrame).toBe(640);

    const barTicks = 4 * PPQ;
    const tempoSeg: TempoSeg = { tick: 0, sample: 0, spq: sync.spq };
    const planned = planForm(sync.totalBars, sync.dropBar);
    const harmony = planHarmony({
      cartridge: cartridgeView,
      sections: planned,
      totalBars: sync.totalBars,
      dropBar: sync.dropBar,
      barTicks,
      seed: 4242,
      salt: 'sc1_score_lint_salt_01',
    });
    const voicing = voiceChords(harmony.chords, planned, barTicks);
    const hook = generateHook({
      cartridge: cartridgeView,
      sections: planned,
      key: harmony.key,
      barTicks,
      seed: 4242,
      salt: 'sc1_score_lint_salt_01',
    });
    const bass = generateBass({
      chords: voicing.voicedChords,
      sections: planned,
      key: harmony.key,
      barTicks,
      seed: 4242,
      salt: 'sc1_score_lint_salt_01',
    });
    const breaks = programBreakPatterns({
      percussionKit: S_C1_PHOSPHOR_BREAK.percussionKit,
      sections: planned,
      barTicks,
      stepsPerBar: 16,
      spq: sync.spq,
      dropSample: sync.dropSample,
      seed: 4242,
      salt: 'sc1_score_lint_salt_01',
    });
    const transitions = buildTransitions({
      cartridge: cartridgeView,
      sections: planned,
      tempoSeg,
      totalFrames,
      totalBars: sync.totalBars,
      barTicks,
      dropBar: sync.dropBar,
      dropTick: sync.dropTick,
      dropSample: sync.dropSample,
      seed: 4242,
      salt: 'sc1_score_lint_salt_01',
    });

    const tracks: Track[] = [
      ...S_C1_PHOSPHOR_BREAK.voiceTracks.map((vt): Track => ({
        id: vt.id,
        role: vt.role,
        mixRole: vt.mixRole,
        instrument: vt.instrument,
        bus: vt.bus,
        gainCdB: vt.gainCdB,
        swingPct: vt.swingPct,
        pocketUs: vt.pocketUs,
        sigmaUs: vt.sigmaUs,
        ...(vt.ostinato !== undefined ? { ostinato: vt.ostinato } : {}),
      })),
      ...breaks.tracks,
    ];

    const compiledSections: Section[] = planned.map((ps): Section => ({
      id: ps.id,
      role: ps.role,
      startBar: ps.startBar,
      bars: ps.bars,
      energy: ps.energy,
      order: [
        ...(hook.sectionOrders[ps.id] ?? []),
        ...(voicing.sectionOrders[ps.id] ?? []),
        ...(bass.sectionOrders[ps.id] ?? []),
        ...(breaks.sectionOrders[ps.id] ?? []),
      ],
    }));

    const score: Score = {
      schema: 'sakugra.score/1',
      id: 'sc1-phosphor-break-test',
      seed: 4242,
      salt: 'sc1_score_lint_salt_01',
      composerVersion: '0.1.0',
      clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames },
      tempo: [tempoSeg],
      meter: [{ tick: 0, num: 4, den: 4 }],
      key: harmony.key,
      brief: {
        arc: 'scanline locks, stutter snaps into sub',
        heroes: [...S_C1_PHOSPHOR_BREAK.defaultHeroVaultIds],
        climaxTick: sync.dropTick,
      },
      sonic: { cartridge: 'S-C1', visual: ['C14'] },
      tension: transitions.tension,
      anchors,
      song: {
        sections: compiledSections,
        patterns: [...hook.patterns, ...voicing.patterns, ...bass.patterns, ...breaks.patterns],
        tracks,
        chords: voicing.voicedChords,
        automation: transitions.automation,
        cues: transitions.cues,
      },
      takes: [],
      locks: [],
      authorship: 'rule_engine',
    };

    expect(validateScore(score)).toEqual([]);
    const lint = lintScore(score);
    expect(lint.issues).toEqual([]);
    expect(lint.ok).toBe(true);
    expect(lint.pullSheet.ok).toBe(true);
    expect(lint.pullSheet.vaultPct).toBeGreaterThanOrEqual(80);
    expect(tickToSample(tempoSeg, sync.dropTick)).toBe(sync.dropSample);
  });
});

describe('Group C FX (crush + ping-pong delay) & DSP instrument integration', () => {
  it('applies crush and ping-pong delay deterministically on a synthetic music-bus buffer', () => {
    const len = SAMPLE_RATE; // 1.0 s
    const runFx = (): { l: Float64Array; r: Float64Array } => {
      const l = new Float64Array(len);
      const r = new Float64Array(len);
      // Synthetic crisp transient burst at start
      for (let i = 0; i < 4000; i++) {
        const env = 1 - i / 4000;
        const val = (((i * 23) % 97) / 48.5 - 1) * env * 0.6;
        l[i] = val;
        r[i] = val;
      }
      const [crushSpec, delaySpec] = S_C1_PHOSPHOR_BREAK.busEffects.music;
      crushEffect.process(l, r, crushSpec);
      delayEffect.process(l, r, delaySpec);
      return { l, r };
    };

    const a = runFx();
    const b = runFx();
    expect(a.l).toEqual(b.l);
    expect(a.r).toEqual(b.r);

    let maxAbs = 0;
    let lrDiff = 0;
    for (let i = 0; i < len; i++) {
      expect(Number.isFinite(a.l[i])).toBe(true);
      expect(Number.isFinite(a.r[i])).toBe(true);
      const absVal = Math.max(Math.abs(a.l[i]), Math.abs(a.r[i]));
      if (absVal > maxAbs) maxAbs = absVal;
      lrDiff += Math.abs(a.l[i] - a.r[i]);
    }
    expect(maxAbs).toBeGreaterThan(0.05);
    // Asymmetric ping-pong delay creates genuine stereo spread after the mono burst
    expect(lrDiff).toBeGreaterThan(0.1);
  });

  it('renders S-C1 growl bass strictly mono < 90 Hz and drumSynth kick/snare deterministically', () => {
    const ctx: NoteCtx = {
      sampleRate: SAMPLE_RATE,
      keyTonicPc: 4,
      tension: () => 0.75,
    };
    const bassNote = {
      id: 'bass_e2',
      track: 0,
      start: 0,
      end: 8_000,
      midiCents: 4000, // E2 = 82.41 Hz < 90 Hz
      velocity: 112,
      seed: 901,
      art: 0,
    };
    const vA = subtractiveInstrument.renderNote(bassNote, S_C1_PHOSPHOR_BREAK.growlBassPatch, ctx);
    const vB = subtractiveInstrument.renderNote(bassNote, S_C1_PHOSPHOR_BREAK.growlBassPatch, ctx);
    expect(vA.l).toEqual(vB.l);
    expect(vA.r).toEqual(vB.r);
    // Strictly mono below 90 Hz
    expect(vA.l).toEqual(vA.r);

    const kick = drumSynthInstrument.renderNote(
      { id: 'k0', track: 1, start: 0, end: 4000, midiCents: 3600, velocity: 118, seed: 11, art: 4 },
      S_C1_PHOSPHOR_BREAK.drumSynthPatches.kick,
      ctx,
    );
    const snare = drumSynthInstrument.renderNote(
      { id: 's0', track: 2, start: 0, end: 4000, midiCents: 3800, velocity: 110, seed: 22, art: 0 },
      S_C1_PHOSPHOR_BREAK.drumSynthPatches.snare,
      ctx,
    );
    expect(kick.l).toEqual(kick.r);
    expect(kick.l.length).toBeGreaterThan(1000);
    expect(snare.l.length).toBeGreaterThan(1000);
    expect(snare.l.every((x) => Number.isFinite(x))).toBe(true);
  });
});

describe('Slice purity, file-size cap (< 35 KB), and LF line endings', () => {
  const OWNED_FILES = [
    'packages/studio-app/src/music/cartridges/phosphorBreak.ts',
    'packages/studio-app/src/music/compose/breakProgrammer.ts',
    'packages/studio-app/test/music-cart-c.test.ts',
  ] as const;

  for (const rel of OWNED_FILES) {
    it(rel + ' uses detMath only (zero banned Math/Date/localeCompare), LF endings, and < 35 KB', () => {
      const raw = readFileSync(join(REPO_ROOT, rel), 'utf8');
      expect(Buffer.byteLength(raw, 'utf8')).toBeLessThan(35 * 1024);
      expect(raw.includes('\r')).toBe(false);

      const stripped = stripCommentsAndStrings(raw);
      const matches = stripped.match(BANNED_PURITY_RE);
      expect(matches).toBeNull();
    });
  }
});
