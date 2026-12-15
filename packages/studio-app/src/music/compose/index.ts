/**
 * Deterministic Music Composer Entrypoint (`compose/index.ts`).
 *
 * Orchestrates picture-locked sync solving, climax-backwards form planning, modal harmony,
 * minimal-motion & Viterbi 4-voice chord voicing, grounded bass, Atelier Kit / Break /
 * Polymetric percussion, 64-candidate generate-and-test melodic hooks, section transition
 * fills, and S2 hero transitions across ALL 6 sonic cartridges (`S-A1..S-F1`) to emit a
 * frozen integer `Score` (`sakugra.score/1`) with a canonical `scoreSha256`.
 */
import {
  PPQ,
  SAMPLE_RATE,
  canonicalJson,
  detHashStringU32,
  frameToSample,
  sha256Hex,
  tickToSample,
  utf8,
  validateScore,
  type ChordEvent,
  type NoteEvent,
  type Pattern,
  type PictureAnchor,
  type Score,
  type ScoreKey,
  type Section,
  type SectionOrderEntry,
  type TempoSeg,
  type Tick,
  type Track,
} from '@sakugra/contracts';
import {
  S_B1_BURIN_FELT,
  getAuthoredCartridge,
  normalizeVisualCartridgeCode,
  resolveSonicCartridgeForVisual,
  type UnifiedAuthoredSonicCartridge,
} from '../cartridges/index.ts';
import {
  FRAME_LOCKED_TEMPOS,
  bpmToSpq,
  solvePictureSync,
  type SyncSolveResult,
} from '../syncSolve.ts';
import { buildRaveScore, S_RAVE_DEFAULT_BPM } from '../cartridges/raveHyperpop.ts';
import { generateBass } from './bass.ts';
import {
  computeEighthNoteVacuumFrames,
  programBreakPatterns,
} from './breakProgrammer.ts';
import { generateDrums, type DrumsPlanResult } from './drums.ts';
import { applySectionFills } from './fillsGrammar.ts';
import { planForm } from './form.ts';
import { planHarmony } from './harmony.ts';
import { generateHook } from './hook.ts';
import { bjorklund, expandPolymetricGrid } from './polymeter.ts';
import { composeScoreV2 } from './phrase.ts';
import { buildTransitions } from './transitions.ts';
import { viterbiVoiceChordsForSections } from './viterbiVoicing.ts';
import { voiceChords, type VoicingResult } from './voicing.ts';

export const COMPOSER_VERSION = '0.2.0' as const;

export interface ComposeScoreOptions {
  /** S0 feeling-first story arc (1..7 words). */
  readonly arc: string;
  /** Sonic cartridge ID (`S-A1..S-F1` or `S-rave`; defaults to paired visual cartridge or `'S-B1'`). */
  readonly cartridgeId?: string;
  /** Explicit sonic cartridge ID, equivalent to `cartridgeId`. */
  readonly sonicCartridge?: string;
  /** Paired visual cartridge IDs (e.g. `['B07']`). */
  readonly visualCartridgeIds?: readonly string[];
  /** Exact runtime in 60 fps frames. */
  readonly totalFrames: number;
  /** Deterministic integer seed. */
  readonly seed: number;
  /** Project salt string for user/project uniqueness. */
  readonly salt: string;
  /** Picture anchors (cuts, hitstops, keyposes, settles). */
  readonly anchors?: readonly PictureAnchor[];
  /** Optional explicit preferred BPM. */
  readonly preferredBpm?: number;
  /** Optional lock IDs that regeneration must preserve. */
  readonly locks?: readonly string[];
  /** Optional key override (used by curated fixtures). */
  readonly forcedKey?: ScoreKey;
  /** Composer engine version (`'0.1.0'` legacy default; `'0.2.0'` v2 rhythm & musicality overhaul). */
  readonly composerVersion?: '0.1.0' | '0.2.0';
  /** Opt-in microtiming `pocketUs` switch for `'0.2.0'` scores (default `true`; set `false` for A/B). */
  readonly usePocket?: boolean;
}

export interface ComposeScoreResult {
  readonly score: Score;
  readonly scoreSha256: string;
  readonly sync: SyncSolveResult;
}

function countWords(arc: string): number {
  const trimmed = arc.trim();
  if (trimmed.length === 0) return 0;
  return trimmed.split(/\s+/).filter((w) => w.length > 0).length;
}

function toHex8(n: number): string {
  return (n >>> 0).toString(16).padStart(8, '0');
}

function exactBarsForBpm(
  bpm: number,
  totalSamples: number,
  barTicks: Tick,
): { readonly bars: number; readonly spq: readonly [number, number] } | null {
  const spq = bpmToSpq(bpm);
  const seg: TempoSeg = { tick: 0, sample: 0, spq };
  let bars = 1;
  while (bars <= 256) {
    const end = tickToSample(seg, bars * barTicks);
    if (end === totalSamples) {
      return { bars, spq };
    }
    if (end > totalSamples) return null;
    bars += 1;
  }
  return null;
}

function bestDropChoiceForBars(bars: number): { readonly bar: number; readonly pct: number } | null {
  let best: { readonly bar: number; readonly pct: number } | null = null;
  let bestDist = Infinity;
  const minDropBar = bars >= 3 ? 2 : 1;
  for (let b = minDropBar; b < bars; b++) {
    const pct = (b * 100) / bars;
    if (pct >= 60 && pct <= 85) {
      const dist = Math.abs(pct - 66.6667);
      if (dist < bestDist) {
        bestDist = dist;
        best = { bar: b, pct };
      }
    }
  }
  return best;
}

/**
 * When no explicit `preferredBpm` or picture `anchors` are provided, ensure the chosen tempo
 * tiles `totalFrames * 800` into an exact integer number of bars so `lintS3` (`S3_SECTION_TOTAL_LENGTH`)
 * always holds cleanly for arbitrary clip durations (e.g. 15 s = 900 frames across all 6 packs).
 */
function resolveExactBarPreferredBpm(
  cartridge: UnifiedAuthoredSonicCartridge,
  totalFrames: number,
  barTicks: Tick,
  accentBpm: number | undefined,
  composerVersion: '0.1.0' | '0.2.0' = '0.1.0',
): number | undefined {
  const totalSamples = frameToSample(totalFrames);
  const isV2 = composerVersion === '0.2.0';

  if (accentBpm !== undefined) {
    const exact = exactBarsForBpm(accentBpm, totalSamples, barTicks);
    const bestDrop = exact ? bestDropChoiceForBars(exact.bars) : null;
    if (exact && exact.bars >= 4 && bestDrop !== null && (!isV2 || exact.bars - bestDrop.bar >= 2)) {
      return accentBpm;
    }
  }

  const pickSet = new Set<number>(cartridge.tempo.picksBpm);
  const lockedSet = new Set<number>(FRAME_LOCKED_TEMPOS.map((t) => t.bpm));
  let bestBpm: number | undefined;
  let bestScore = Infinity;

  for (let bpm = cartridge.tempo.minBpm; bpm <= cartridge.tempo.maxBpm; bpm++) {
    const exact = exactBarsForBpm(bpm, totalSamples, barTicks);
    if (!exact || exact.bars < 4) continue;
    const bestDrop = bestDropChoiceForBars(exact.bars);
    if (bestDrop === null) continue;
    const dropPct = bestDrop.pct;

    let score = Math.abs(dropPct - 66.6667) * 10;
    if (isV2) {
      // §4.0: replace "fewer than 5 bars: +250" with "no outro bar: +700" so S-D1/S-E1 resolve to 80 BPM, 5 bars.
      const hasOutro = exact.bars - bestDrop.bar >= 2;
      if (!hasOutro) score += 700;
    } else if (exact.bars < 5) {
      score += 250; // Legacy v1: prefer >= 5 bars
    }
    if (dropPct < 61.5 || dropPct > 82.0) score += 450; // Keep drop clear of 60% momentary window boundary
    if (pickSet.has(bpm)) score -= 80;
    if (lockedSet.has(bpm)) score -= 40;
    if (exact.spq[1] === 1) score -= 20;

    if (score < bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }

  return bestBpm ?? accentBpm;
}

/**
 * Enforce Law S1 (`<= 4` non-percussion, non-ostinato onsets per second, including repeat
 * wraparound) for high-BPM cartridges (`> 120 BPM`) without reducing melodic richness.
 */
function enforceMaxOnsetsPerSecOnNotes(
  notes: readonly NoteEvent[],
  lengthTicks: Tick,
  spq: readonly [number, number],
  maxOnsetsPerSec = 4,
): readonly NoteEvent[] {
  if (notes.length <= maxOnsetsPerSec || lengthTicks <= 0) return notes;
  // Slightly conservative window (+2% margin) so humanizer jitter cannot push an extra onset inside 1.000 s.
  const oneSecTicks = Math.ceil(((SAMPLE_RATE * 1.02) * PPQ * spq[1]) / spq[0]);
  if (lengthTicks <= oneSecTicks && notes.length <= maxOnsetsPerSec) return notes;

  const sorted = [...notes].sort((a, b) => a.t - b.t);
  const kept: NoteEvent[] = [];

  const fitsWindow = (candidate: NoteEvent): boolean => {
    const allTicks = [...kept.map((n) => n.t), candidate.t].sort((a, b) => a - b);
    // Check across 2 concatenated repeats to guarantee wraparound compliance.
    const doubled = [...allTicks, ...allTicks.map((t) => t + lengthTicks)];
    let left = 0;
    for (let right = 0; right < doubled.length; right++) {
      while (doubled[right] - doubled[left] >= oneSecTicks) {
        left++;
      }
      if (right - left + 1 > maxOnsetsPerSec) {
        return false;
      }
    }
    return true;
  };

  for (let i = 0; i < sorted.length; i++) {
    const note = sorted[i];
    if (fitsWindow(note)) {
      kept.push(note);
    }
  }

  // Re-adjust durations slightly so no note overlaps the next kept note awkwardly.
  return kept.map((n, idx) => {
    if (idx + 1 >= kept.length) return n;
    const gap = kept[idx + 1].t - n.t;
    return gap > 0 && n.d > gap ? { ...n, d: Math.max(Math.floor(PPQ / 4), gap) } : n;
  });
}

function adaptLeadPatternForCartridge(
  pat: Pattern,
  cartridge: UnifiedAuthoredSonicCartridge,
  spq: readonly [number, number],
  bpmMilli: number,
): Pattern {
  if (!pat.notes || pat.notes.length === 0) return pat;
  let notes = pat.notes;

  if (bpmMilli > 120_000) {
    // On `drop`, leave 1 onset/sec headroom for the paired support resonator (`steel`, `brass_plate`).
    const maxPerSec = pat.id === 'p_hook_drop' && cartridge.supportTrackId !== null ? 3 : 4;
    notes = enforceMaxOnsetsPerSecOnNotes(notes, pat.lengthTicks, spq, maxPerSec);
  }

  if (cartridge.id === 'S-D1') {
    // Rich cinema-noir register (MIDI 45..70) keeping all 7 unison braam voices active + mono sub core.
    notes = notes.map((n) => {
      if (!('midi' in n.p)) return n;
      const shifted = Math.max(45, n.p.midi - 12);
      return { ...n, p: { midi: shifted } };
    });
  } else if (cartridge.id === 'S-F1') {
    // Engage `subtractiveInstrument.renderTrack` mono-legato slides & crisp accents on stepwise moves.
    notes = notes.map((n, idx) => {
      if (idx === 0) return { ...n, art: 'accent' };
      const prev = notes[idx - 1];
      if ('midi' in n.p && 'midi' in prev.p) {
        const diff = Math.abs(n.p.midi - prev.p.midi);
        if (diff >= 1 && diff <= 3 && idx % 2 === 1) {
          return { ...n, art: 'slide' };
        }
      }
      return n;
    });
  }

  return notes === pat.notes ? pat : { ...pat, notes };
}

function enrichGildedPolymetricDrums(
  drums: DrumsPlanResult,
  sections: readonly ReturnType<typeof planForm>[number][],
  barTicks: Tick,
  stepsPerBar: number,
): DrumsPlanResult {
  const dropSec = sections.find((s) => s.role === 'drop');
  if (!dropSec || dropSec.bars < 2 || stepsPerBar !== 16) return drums;

  const euclid5 = bjorklund(2, 5, 0);
  const poly = expandPolymetricGrid(euclid5.pattern, dropSec.bars * 16, 5, 16);
  const newPatterns = [...drums.patterns];
  const newOrders: Record<string, SectionOrderEntry[]> = {};
  for (const [secId, entries] of Object.entries(drums.sectionOrders)) {
    if (secId !== dropSec.id) {
      newOrders[secId] = [...entries];
      continue;
    }
    const filtered = entries.filter((e) => e.trackId !== 'tick');
    for (let b = 0; b < dropSec.bars; b++) {
      const rawGrid = poly.barGrids[b] ?? poly.barGrids[0];
      const grid = b === 0 ? '.' + rawGrid.slice(1) : rawGrid;
      const patId = `p_poly_tick_drop_${b}`;
      newPatterns.push({ id: patId, lengthTicks: barTicks, grid });
      filtered.push({ trackId: 'tick', patternId: patId, atBar: b, repeat: 1 });
    }
    newOrders[secId] = filtered;
  }

  return {
    ...drums,
    patterns: newPatterns,
    sectionOrders: newOrders,
  };
}

/**
 * Compose a deterministic, picture-locked `Score` (`sakugra.score/1`) for any of the 6
 * sonic cartridges (`S-A1..S-F1`) and compute its canonical SHA-256 digest.
 */
export function composeScore(opts: ComposeScoreOptions): ComposeScoreResult {
  const arc = opts.arc.trim();
  const words = countWords(arc);
  if (words === 0 || words > 7) {
    throw new Error(`composeScore: S0 brief arc must be 1..7 words, got ${words} ("${opts.arc}")`);
  }
  if (!Number.isInteger(opts.seed)) {
    throw new Error(`composeScore: seed must be an integer, got ${opts.seed}`);
  }
  if (typeof opts.salt !== 'string' || opts.salt.length === 0) {
    throw new Error('composeScore: salt must be a non-empty string');
  }

  const resolvedCartridgeId =
    opts.sonicCartridge ?? opts.cartridgeId ??
    (opts.visualCartridgeIds && opts.visualCartridgeIds.length > 0
      ? resolveSonicCartridgeForVisual(opts.visualCartridgeIds[0])
      : 'S-B1');
  const cartridge = getAuthoredCartridge(resolvedCartridgeId);
  const visualIds = opts.visualCartridgeIds?.length
    ? [...opts.visualCartridgeIds]
    : cartridge.id === 'S-B1' ? ['B07'] : cartridge.pairs.slice(0, 1);

  const primaryVisual = visualIds[0] ? normalizeVisualCartridgeCode(visualIds[0]) ?? visualIds[0] : '';
  const anchors = opts.anchors ? [...opts.anchors] : [];
  const meterNum = 4;
  const meterDen = 4;
  const barTicks = Math.floor((meterNum * PPQ * 4) / meterDen);
  const stepsPerBar = meterNum * 4;

  const composerVersion = opts.composerVersion ?? COMPOSER_VERSION;

  // Apply per-visual accent tempo pick when caller did not specify an explicit preferredBpm.
  let resolvedPreferredBpm = opts.preferredBpm;
  if (resolvedPreferredBpm === undefined && cartridge.accents) {
    const accent = cartridge.accents[primaryVisual];
    if (accent?.tempoPickBpm !== undefined) {
      resolvedPreferredBpm = accent.tempoPickBpm;
    }
  }
  if (cartridge.id === 'S-rave') {
    resolvedPreferredBpm ??= S_RAVE_DEFAULT_BPM;
    if (!(resolvedPreferredBpm >= cartridge.tempo.minBpm && resolvedPreferredBpm <= cartridge.tempo.maxBpm)) {
      throw new Error('composeScore: S-rave tempo must be within 128–150 BPM');
    }
  } else if (opts.preferredBpm === undefined && anchors.length === 0) {
    resolvedPreferredBpm = resolveExactBarPreferredBpm(
      cartridge,
      opts.totalFrames,
      barTicks,
      resolvedPreferredBpm,
      composerVersion,
    );
  }

  // 1. Picture-lock rational sync solver.
  const sync = solvePictureSync({
    totalFrames: opts.totalFrames,
    anchors,
    tempoRange: cartridge.tempo,
    preferredBpm: resolvedPreferredBpm,
    meterNum,
    meterDen,
  });

  const tempoSeg: TempoSeg = { tick: 0, sample: 0, spq: sync.spq };

  // 2. Climax-backwards form planner.
  const plannedSections = planForm(sync.totalBars, sync.dropBar);
  if (cartridge.id === 'S-rave') {
    const score = buildRaveScore(opts, visualIds, sync, plannedSections, barTicks);
    const errors = validateScore(score);
    if (errors.length) throw new Error(`composeScore: invalid S-rave score: ${errors.join('; ')}`);
    return { score, scoreSha256: sha256Hex(utf8(canonicalJson(score))), sync };
  }

  // Dispatch v2 rhythm, groove, bass-lock, ostinato, and alive-hush engine when `0.2.0` is selected.
  if (composerVersion === '0.2.0') {
    return composeScoreV2({
      arc,
      cartridge,
      visualIds,
      primaryVisual,
      totalFrames: opts.totalFrames,
      seed: opts.seed,
      salt: opts.salt,
      anchors,
      locks: opts.locks ? [...opts.locks] : [],
      forcedKey: opts.forcedKey,
      meterNum,
      meterDen,
      barTicks,
      sync,
      plannedSections,
      usePocket: opts.usePocket ?? true,
    });
  }

  // 3. Modal harmony (respecting per-visual accent mode such as F28/F29 -> Lydian).
  const accentMode = !opts.forcedKey ? cartridge.visualAccentModes?.[primaryVisual] : undefined;
  const harmonyCartridge =
    accentMode && cartridge.progressions.some((p) => p.mode === accentMode)
      ? {
          ...cartridge,
          progressions: cartridge.progressions.filter((p) => p.mode === accentMode),
        }
      : cartridge;

  const harmony = planHarmony({
    cartridge: harmonyCartridge,
    sections: plannedSections,
    totalBars: sync.totalBars,
    dropBar: sync.dropBar,
    barTicks,
    seed: opts.seed,
    salt: opts.salt,
    forcedKey: opts.forcedKey,
  });

  // 4. Chord voicing (`voiceChords` kept verbatim for S-B1; Viterbi 4-voice DP for S-A1/C1/D1/E1/F1).
  const voicing: VoicingResult =
    cartridge.id === 'S-B1'
      ? voiceChords(harmony.chords, plannedSections, barTicks)
      : viterbiVoiceChordsForSections(harmony.chords, plannedSections, barTicks);

  // 5. 64-candidate generate-and-test melodic hook + support prop resonator accents.
  const hook = generateHook({
    cartridge,
    sections: plannedSections,
    key: harmony.key,
    barTicks,
    seed: opts.seed,
    salt: opts.salt,
  });

  const isLegacyB1 = cartridge.id === 'S-B1';
  const hookPatterns: Pattern[] = isLegacyB1
    ? [...hook.patterns]
    : hook.patterns
        .filter((p) => cartridge.supportTrackId !== null || !p.id.startsWith('p_ring_'))
        .map((p) => {
          if (p.id.startsWith('p_hook_')) {
            return adaptLeadPatternForCartridge(p, cartridge, sync.spq, sync.bpmMilli);
          }
          if (p.id.startsWith('p_ring_') && p.notes && sync.bpmMilli > 120_000) {
            return {
              ...p,
              notes: enforceMaxOnsetsPerSecOnNotes(p.notes, p.lengthTicks, sync.spq, 1),
            };
          }
          return p;
        });

  const remapHookOrders = (entries: readonly SectionOrderEntry[]): SectionOrderEntry[] => {
    if (isLegacyB1) return [...entries];
    const out: SectionOrderEntry[] = [];
    for (const e of entries) {
      if (e.trackId === 'piano') {
        out.push({ ...e, trackId: cartridge.leadTrackId });
      } else if (e.trackId === 'ring') {
        if (cartridge.supportTrackId !== null) {
          out.push({ ...e, trackId: cartridge.supportTrackId });
        }
      } else {
        out.push(e);
      }
    }
    return out;
  };

  // 6. Grounded root/fifth/approach bass (ostinato: true keeps S1 stream budget clean).
  const bass = generateBass({
    chords: voicing.voicedChords,
    sections: plannedSections,
    key: harmony.key,
    barTicks,
    seed: opts.seed,
    salt: opts.salt,
  });

  // 7. Percussion (`programBreakPatterns` for S-C1, polymetric enrichment for S-F1, `generateDrums` for others).
  let drums: DrumsPlanResult;
  if (cartridge.useBreakProgrammer) {
    drums = programBreakPatterns({
      percussionKit: cartridge.percussionKit,
      sections: plannedSections,
      barTicks,
      stepsPerBar,
      seed: opts.seed,
      salt: opts.salt,
      spq: sync.spq,
      dropSample: sync.dropSample,
      riserSamples: cartridge.heroChain.riserSamples,
    });
  } else {
    drums = generateDrums({
      cartridge,
      sections: plannedSections,
      barTicks,
      stepsPerBar,
      seed: opts.seed,
      salt: opts.salt,
    });
    if (cartridge.usePolymeterDrums) {
      drums = enrichGildedPolymetricDrums(drums, plannedSections, barTicks, stepsPerBar);
    }
  }

  // 8. S2 transitions (with dynamic 8th-note hard mute vacuum for S-C1, clamped <= 11 frames for L4 margin).
  const transitionCartridge = cartridge.useEighthNoteVacuum
    ? {
        ...cartridge,
        heroChain: {
          ...cartridge.heroChain,
          vacuumFrames: Math.min(11, computeEighthNoteVacuumFrames(sync.spq)),
        },
      }
    : cartridge;

  const transitions = buildTransitions({
    cartridge: transitionCartridge,
    sections: plannedSections,
    tempoSeg,
    totalFrames: opts.totalFrames,
    totalBars: sync.totalBars,
    barTicks,
    dropBar: sync.dropBar,
    dropTick: sync.dropTick,
    dropSample: sync.dropSample,
    seed: opts.seed,
    salt: opts.salt,
  });

  // Assemble voice + percussion tracks in canonical deterministic order.
  const tracks: Track[] = [
    ...cartridge.voiceTracks.map((vt): Track => ({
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
    ...drums.tracks,
  ];

  // Assemble patterns without duplicate IDs.
  let patterns: Pattern[] = [
    ...hookPatterns,
    ...voicing.patterns,
    ...bass.patterns,
    ...drums.patterns,
  ];

  // Assemble sections with merged track orders.
  let sections: Section[] = plannedSections.map((ps): Section => {
    const order: SectionOrderEntry[] = [
      ...remapHookOrders(hook.sectionOrders[ps.id] ?? []),
      ...(voicing.sectionOrders[ps.id] ?? []),
      ...(bass.sectionOrders[ps.id] ?? []),
      ...(drums.sectionOrders[ps.id] ?? []),
    ];
    return {
      id: ps.id,
      role: ps.role,
      startBar: ps.startBar,
      bars: ps.bars,
      energy: ps.energy,
      order,
    };
  });

  // Apply deterministic percussion transition fills on Phase 2 non-break cartridges (`S-A1`, `S-D1`, `S-E1`, `S-F1`).
  if (!isLegacyB1 && !cartridge.useBreakProgrammer) {
    const nonPercLocks = tracks.filter((t) => t.role !== 'perc').map((t) => t.id);
    const filled = applySectionFills(sections, patterns, tracks, opts.seed, opts.salt, {
      barTicks,
      locks: [...nonPercLocks, 'hush', ...(opts.locks ?? [])],
    });
    sections = [...filled.sections];
    patterns = [...filled.patterns];
  }

  const saltTag = toHex8(detHashStringU32(opts.salt, opts.seed >>> 0));
  const idSlug = `${cartridge.id.toLowerCase()}-${opts.seed}-${saltTag}`;

  const score: Score = {
    schema: 'sakugra.score/1',
    id: idSlug,
    seed: opts.seed,
    salt: opts.salt,
    composerVersion,
    clock: {
      sampleRate: 48000,
      fps: 60,
      ppq: 960,
      totalFrames: opts.totalFrames,
    },
    tempo: [tempoSeg],
    meter: [{ tick: 0, num: meterNum, den: meterDen }],
    key: harmony.key,
    brief: {
      arc,
      heroes: [...cartridge.defaultHeroVaultIds],
      climaxTick: sync.dropTick,
    },
    sonic: {
      cartridge: cartridge.id,
      visual: visualIds,
    },
    tension: transitions.tension,
    anchors,
    song: {
      sections,
      patterns,
      tracks,
      chords: voicing.voicedChords,
      automation: transitions.automation,
      cues: transitions.cues,
    },
    takes: [],
    locks: opts.locks ? [...opts.locks] : [],
    authorship: 'rule_engine',
  };

  const validationErrors = validateScore(score);
  if (validationErrors.length > 0) {
    throw new Error(`composeScore: generated invalid Score: ${validationErrors.join('; ')}`);
  }

  const scoreSha256 = sha256Hex(utf8(canonicalJson(score)));
  return { score, scoreSha256, sync };
}

/**
 * Curated deterministic vertical-slice fixture matching section 3.4 of the Sakugra Music Plan:
 *  - 12 bars, 120 BPM (`spq = [24000, 1]`), 1,440 frames (1,152,000 samples)
 *  - Key: D Dorian (`tonicPc: 2, mode: 'dorian'`)
 *  - Sections: `intro (0..2) -> theme (2..6) -> build (6..7) -> hush (7..8) -> drop (8..11) -> outro (11..12)`
 *  - Drop at bar 8 / frame 960 / sample 768,000 (66.7%), Dm7 `[50, 57, 62, 65]`
 *  - Vacuum: 8 frames at frame 952 (`761,600..768,000`)
 *  - Riser: 1.5 s (`72,000` samples) at frame 862 (`689,600..761,600`)
 */
export function createBurinNocturneFixtureScore(
  seed = 1414,
  salt = 'burin_nocturne_v1_salt_000000001',
): ComposeScoreResult {
  const anchors: readonly PictureAnchor[] = [
    { frame: 960, kind: 'hitstop', want: 'impact', weight: 10 },
  ];
  const barTicks = 4 * PPQ;
  const sync = solvePictureSync({
    totalFrames: 1440,
    anchors,
    tempoRange: S_B1_BURIN_FELT.tempo,
    preferredBpm: 120,
    meterNum: 4,
    meterDen: 4,
  });

  const tempoSeg: TempoSeg = { tick: 0, sample: 0, spq: [24000, 1] };
  const planned = planForm(12, 8);
  const key: ScoreKey = { tonicPc: 2, mode: 'dorian' };

  // Curated D Dorian progression resolving via A7 (harmonic minor cadence) into Dm7 [50, 57, 62, 65] at bar 8.
  const chords: ChordEvent[] = [
    { tick: 0 * barTicks, durationTicks: barTicks, rootPc: 2, quality: 'm7', bassPc: 2, midi: [50, 57, 62, 65] },
    { tick: 1 * barTicks, durationTicks: barTicks, rootPc: 2, quality: 'm7', bassPc: 2, midi: [50, 57, 60, 65] },
    { tick: 2 * barTicks, durationTicks: barTicks, rootPc: 2, quality: 'm7', bassPc: 2, midi: [50, 57, 62, 65] },
    { tick: 3 * barTicks, durationTicks: barTicks, rootPc: 7, quality: '7', bassPc: 7, midi: [50, 55, 59, 65] },
    { tick: 4 * barTicks, durationTicks: barTicks, rootPc: 0, quality: 'maj7', bassPc: 0, midi: [48, 55, 59, 64] },
    { tick: 5 * barTicks, durationTicks: barTicks, rootPc: 9, quality: 'm7', bassPc: 9, midi: [48, 55, 57, 64] },
    { tick: 6 * barTicks, durationTicks: barTicks, rootPc: 4, quality: 'm7', bassPc: 4, midi: [50, 55, 59, 64] },
    { tick: 7 * barTicks, durationTicks: barTicks, rootPc: 9, quality: '7', bassPc: 9, midi: [49, 55, 57, 64] },
    { tick: 8 * barTicks, durationTicks: barTicks, rootPc: 2, quality: 'm7', bassPc: 2, midi: [50, 57, 62, 65] },
    { tick: 9 * barTicks, durationTicks: barTicks, rootPc: 7, quality: '7', bassPc: 7, midi: [50, 55, 59, 65] },
    { tick: 10 * barTicks, durationTicks: barTicks, rootPc: 0, quality: 'maj7', bassPc: 0, midi: [48, 55, 59, 64] },
    { tick: 11 * barTicks, durationTicks: barTicks, rootPc: 2, quality: 'm9', bassPc: 2, midi: [50, 57, 62, 65, 69] },
  ];

  const voicing = voiceChords(chords, planned, barTicks);
  const fixtureChords: ChordEvent[] = voicing.voicedChords.map((c, idx) =>
    idx === 8 ? { ...c, midi: [50, 57, 62, 65] } : c,
  );

  const hook = generateHook({
    cartridge: S_B1_BURIN_FELT,
    sections: planned,
    key,
    barTicks,
    seed,
    salt,
  });

  const bass = generateBass({
    chords: fixtureChords,
    sections: planned,
    key,
    barTicks,
    seed,
    salt,
  });

  const drums = generateDrums({
    cartridge: S_B1_BURIN_FELT,
    sections: planned,
    barTicks,
    stepsPerBar: 16,
    seed,
    salt,
  });

  const transitions = buildTransitions({
    cartridge: S_B1_BURIN_FELT,
    sections: planned,
    tempoSeg,
    totalFrames: 1440,
    totalBars: 12,
    barTicks,
    dropBar: 8,
    dropTick: 8 * barTicks,
    dropSample: 768_000,
    seed,
    salt,
    communicatesOverride: 'the held line finally lets go',
  });

  const tracks: Track[] = [
    ...S_B1_BURIN_FELT.voiceTracks.map((vt): Track => ({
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
    ...drums.tracks,
  ];

  const patterns: Pattern[] = [
    ...hook.patterns,
    ...voicing.patterns,
    ...bass.patterns,
    ...drums.patterns,
  ];

  const sections: Section[] = planned.map((ps): Section => ({
    id: ps.id,
    role: ps.role,
    startBar: ps.startBar,
    bars: ps.bars,
    energy: ps.energy,
    order: [
      ...(hook.sectionOrders[ps.id] ?? []),
      ...(voicing.sectionOrders[ps.id] ?? []),
      ...(bass.sectionOrders[ps.id] ?? []),
      ...(drums.sectionOrders[ps.id] ?? []),
    ],
  }));

  const score: Score = {
    schema: 'sakugra.score/1',
    id: 'burin-nocturne-fixture',
    seed,
    salt,
    composerVersion: '0.1.0',
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames: 1440 },
    tempo: [tempoSeg],
    meter: [{ tick: 0, num: 4, den: 4 }],
    key,
    brief: {
      arc: 'ink dries, breath held, bell breaks',
      heroes: ['music.patches.felt_piano', 'music.props.armillary_ring'],
      climaxTick: 8 * barTicks,
    },
    sonic: { cartridge: 'S-B1', visual: ['B07'] },
    tension: transitions.tension,
    anchors,
    song: {
      sections,
      patterns,
      tracks,
      chords: fixtureChords,
      automation: transitions.automation,
      cues: transitions.cues,
    },
    takes: [],
    locks: [],
    authorship: 'rule_engine',
  };

  const errors = validateScore(score);
  if (errors.length > 0) {
    throw new Error(`createBurinNocturneFixtureScore: invalid fixture: ${errors.join('; ')}`);
  }

  const scoreSha256 = sha256Hex(utf8(canonicalJson(score)));
  return { score, scoreSha256, sync };
}

export * from '../syncSolve.ts';
export * from '../cartridges/burinFelt.ts';
export * from './form.ts';
export * from './harmony.ts';
export * from './voicing.ts';
export * from './bass.ts';
export * from './drums.ts';
export * from './hook.ts';
export * from './transitions.ts';
export * from './grooveTemplates.ts';
export * from './bassLock.ts';
export * from './ostinato.ts';
export * from './phrase.ts';
