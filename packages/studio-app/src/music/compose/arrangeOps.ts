/**
 * Typed MCP-Safe Arrange Operations, Diff/Invalidation Engine & Taste Translator (`compose/arrangeOps.ts`).
 *
 * Exposes musical intent operations with no raw note editing:
 *  1. `moveDrop`         : shift drop bar within 60..85%, update climaxTick + shift cues atomically
 *  2. `setSectionEnergy` : set section energy in 0..1000 permille
 *  3. `swapInstrument`   : swap a track's vault instrument ID
 *  4. `regenerate`       : lock-aware deterministic regeneration of `hook | drums | bass | harmony`
 *  5. `lock`             : add a track/pattern/section/target ID to `score.locks`
 *  6. `unlock`           : remove an ID from `score.locks`
 *  7. `setTempo`         : set tempo via exact rational `spq`, resyncing cue sample positions
 *  8. `setVacuum`        : clamp vacuum to S2-legal `3..12` whole frames (60..200 ms), updating riser endSample
 *  9. `mute`             : mute or unmute a track inside a specific section
 *
 * Electronic arrangement adds `setPump`, `setSynthGrit`, and `setUnison`.
 *
 * Computes canonical `<bus>:<bar>` invalidation sets sorted with `<`/`>` to match Merkle bar diffing.
 */
import {
  PPQ,
  SAMPLES_PER_FRAME,
  Xoshiro128,
  canonicalJson,
  deriveMusicSeed,
  detHashStringU32,
  sha256Hex,
  tickToSample,
  tickToSampleFromMap,
  utf8,
  validateScore,
  type BusId,
  type MusicCue,
  type NoteEvent,
  type Pattern,
  type Permille,
  type Score,
  type Section,
  type SectionOrderEntry,
  type TempoSeg,
  type Tick,
  type Track,
} from '@sakugra/contracts';
import { S_B1_BURIN_FELT, getSonicCartridge, type AuthoredSonicCartridge } from '../cartridges/burinFelt.ts';
import { expandCues } from '../compile/cues.ts';
import { barToTick, expandScorePatterns, meterBarTicks } from '../compile/expandPatterns.ts';
import { MAX_VACUUM_FRAMES, MIN_VACUUM_FRAMES } from '../lint/s2.ts';
import { FRAME_LOCKED_TEMPOS, bpmToSpq } from '../syncSolve.ts';
import { applyElectronicArrangeOp, invalidateElectronicBars, type ElectronicArrangeOp } from './arrangeOpsElectronic.ts';
import { generateBass } from './bass.ts';
import type { PlannedSection } from './form.ts';
import { planHarmony } from './harmony.ts';
import { generateHook, hookIntervalFingerprint } from './hook.ts';
import { viterbiVoiceChordsForSections } from './viterbiVoicing.ts';

export type RegenerateTarget = 'hook' | 'drums' | 'bass' | 'harmony';

/** MCP-safe musical intent operations (strictly NO `setNotes`). */
export type ArrangeOp =
  | ElectronicArrangeOp
  | { readonly op: 'moveDrop'; readonly toBar: number }
  | { readonly op: 'setSectionEnergy'; readonly sectionId: string; readonly energy: number }
  | { readonly op: 'swapInstrument'; readonly trackId: string; readonly vaultId: string }
  | { readonly op: 'regenerate'; readonly target: RegenerateTarget; readonly seed?: number }
  | { readonly op: 'lock'; readonly id: string }
  | { readonly op: 'unlock'; readonly id: string }
  | { readonly op: 'setTempo'; readonly bpm: number }
  | { readonly op: 'setVacuum'; readonly frames: number }
  | { readonly op: 'mute'; readonly trackId: string; readonly sectionId: string; readonly muted?: boolean };

export interface ArrangeDiff {
  readonly eventsAdded: number;
  readonly eventsRemoved: number;
  readonly eventsChanged: number;
  /** Canonically sorted `<bus>:<bar>` keys matching bar Merkle diffing. */
  readonly stemBarsInvalidated: readonly string[];
}

export interface ApplyArrangeOpsResult {
  readonly score: Score;
  readonly scoreSha256: string;
  readonly diff: ArrangeDiff;
}

const compareCanonical = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const clampInt = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, Math.round(v)));
const getBarTicks = (score: Score): Tick => (score.meter.length > 0 ? meterBarTicks(score.meter[0]) : 4 * PPQ);

function getTotalBars(score: Score): number {
  let maxBar = 0;
  for (let i = 0; i < score.song.sections.length; i++) {
    const s = score.song.sections[i];
    if (s.startBar + s.bars > maxBar) maxBar = s.startBar + s.bars;
  }
  return Math.max(1, maxBar);
}

function resolveCartridgeSafe(cartridgeId: string): AuthoredSonicCartridge {
  try {
    return getSonicCartridge(cartridgeId);
  } catch {
    return S_B1_BURIN_FELT;
  }
}

/** Atomically shift `riser`, `vacuum`, and `impact` cues to align with `dropSample`. */
function shiftCuesToDropSample(cues: readonly MusicCue[], dropSample: number): MusicCue[] {
  const vacCue = cues.find((c) => c.kind === 'vacuum');
  const vacFrames = vacCue && vacCue.kind === 'vacuum' ? vacCue.frames : 8;
  const vacStart = Math.max(0, dropSample - vacFrames * SAMPLES_PER_FRAME);
  return cues.map((c): MusicCue => {
    if (c.kind === 'impact') return { ...c, atSample: dropSample };
    if (c.kind === 'vacuum') return { ...c, endSample: dropSample };
    return { ...c, endSample: vacStart, samples: Math.min(c.samples, vacStart) };
  });
}

function deriveRegenSeed(
  score: Score,
  trackId: string,
  purpose: string,
  seedOverride?: number,
  step = 1,
): number {
  if (seedOverride !== undefined) return Math.trunc(seedOverride);
  return (
    deriveMusicSeed({ salt: score.salt, seed: score.seed, trackId, bar: 0, step, purpose }) & 0x7fffffff
  );
}

/** Resize a section-spanning pattern cleanly when `moveDrop` grows or shrinks a section's bar count. */
function resizeSectionPattern(pattern: Pattern, newBars: number, barTicks: Tick): Pattern {
  const newLen = Math.max(barTicks, newBars * barTicks);
  if (pattern.lengthTicks === newLen) return pattern;
  if (!pattern.notes || pattern.notes.length === 0) return { ...pattern, lengthTicks: newLen };
  if (newLen < pattern.lengthTicks) {
    const trimmed: NoteEvent[] = [];
    for (const n of pattern.notes) {
      if (n.t < newLen) trimmed.push({ ...n, d: Math.max(1, Math.min(n.d, newLen - n.t)) });
    }
    return { ...pattern, lengthTicks: newLen, notes: trimmed };
  }
  const oldBars = Math.max(1, Math.round(pattern.lengthTicks / barTicks));
  const lastBarStart = (oldBars - 1) * barTicks;
  const lastBarNotes = pattern.notes.filter((n) => n.t >= lastBarStart && n.t < oldBars * barTicks);
  const extended = pattern.notes.slice();
  for (let b = oldBars; b < newBars; b++) {
    const shift = (b - (oldBars - 1)) * barTicks;
    for (const n of lastBarNotes) {
      const t = n.t + shift;
      extended.push({ ...n, t, d: Math.max(1, Math.min(n.d, newLen - t)) });
    }
  }
  return { ...pattern, lengthTicks: newLen, notes: extended };
}

/** Compute legal integer dropBar bounds inside the S0/L1 `[60%, 85%]` runtime window. */
function computeLegalDropBarBounds(score: Score): readonly [minBar: number, maxBar: number] {
  const totalBars = getTotalBars(score);
  const totalSamples = score.clock.totalFrames * SAMPLES_PER_FRAME;
  const barTicks = getBarTicks(score);

  let minBar = totalBars;
  let maxBar = 0;
  for (let b = 2; b < totalBars; b++) {
    const sample = tickToSampleFromMap(score.tempo, b * barTicks);
    if (sample * 100 >= totalSamples * 60 && sample * 100 <= totalSamples * 85) {
      if (b < minBar) minBar = b;
      if (b > maxBar) maxBar = b;
    }
  }
  if (minBar > maxBar) {
    const fbMin = Math.max(2, Math.ceil((totalBars * 60) / 100));
    const fbMax = Math.max(fbMin, Math.min(totalBars - 1, Math.floor((totalBars * 85) / 100)));
    return [fbMin, fbMax];
  }
  return [minBar, maxBar];
}

function applyMoveDrop(score: Score, toBar: number): Score {
  const barTicks = getBarTicks(score);
  const totalBars = getTotalBars(score);
  const [minDrop, maxDrop] = computeLegalDropBarBounds(score);
  const newDropBar = clampInt(toBar, minDrop, maxDrop);

  const oldDropSec = score.song.sections.find((s) => s.role === 'drop');
  const oldDropBar = oldDropSec ? oldDropSec.startBar : Math.round(score.brief.climaxTick / barTicks);
  const newDropTick = newDropBar * barTicks;
  const newDropSample = tickToSampleFromMap(score.tempo, newDropTick);
  const nextCues = shiftCuesToDropSample(score.song.cues, newDropSample);

  if (newDropBar === oldDropBar) {
    return {
      ...score,
      brief: { ...score.brief, climaxTick: newDropTick },
      song: { ...score.song, cues: nextCues },
    };
  }

  const oldByRole = new Map<Section['role'], Section>();
  for (const s of score.song.sections) {
    if (!oldByRole.has(s.role)) oldByRole.set(s.role, s);
  }

  const hushBars = oldByRole.has('hush') ? 1 : 0;
  const preTotal = Math.max(0, newDropBar - hushBars);
  const oldIntroBars = oldByRole.get('intro')?.bars ?? 0;
  const oldBuildBars = oldByRole.get('build')?.bars ?? 0;

  let buildBars = oldBuildBars > 0 && preTotal >= 2 ? 1 : 0;
  let introBars = oldIntroBars > 0 ? Math.min(oldIntroBars, Math.max(1, preTotal - buildBars - 1)) : 0;
  if (introBars + buildBars > preTotal) introBars = Math.max(0, preTotal - buildBars);
  const themeBars = Math.max(0, preTotal - introBars - buildBars);
  if (themeBars === 0 && buildBars === 0 && preTotal > 0) buildBars = preTotal;

  const postTotal = Math.max(1, totalBars - newDropBar);
  const oldOutroBars = oldByRole.get('outro')?.bars ?? 0;
  const outroBars = oldOutroBars > 0 && postTotal >= 2 ? Math.min(oldOutroBars, postTotal - 1) : 0;
  const dropBars = Math.max(1, postTotal - outroBars);

  const patternMap = new Map<string, Pattern>(score.song.patterns.map((p) => [p.id, p]));
  const planSpec: readonly { readonly role: Section['role']; readonly bars: number }[] = [
    { role: 'intro', bars: introBars },
    { role: 'theme', bars: themeBars },
    { role: 'build', bars: buildBars },
    { role: 'hush', bars: hushBars },
    { role: 'drop', bars: dropBars },
    { role: 'outro', bars: outroBars },
  ];

  const nextSections: Section[] = [];
  let cursor = 0;
  for (const spec of planSpec) {
    if (spec.bars <= 0) continue;
    const orig = oldByRole.get(spec.role);
    if (!orig) {
      nextSections.push({
        id: spec.role,
        role: spec.role,
        startBar: cursor,
        bars: spec.bars,
        energy: spec.role === 'drop' ? 1000 : spec.role === 'hush' ? 120 : 500,
        order: [],
      });
      cursor += spec.bars;
      continue;
    }

    const updatedOrder: SectionOrderEntry[] = [];
    for (const ord of orig.order) {
      if (ord.atBar >= spec.bars) continue;
      const pat = patternMap.get(ord.patternId);
      if (!pat) {
        updatedOrder.push(ord);
        continue;
      }
      const availBars = spec.bars - ord.atBar;
      const patBars = Math.max(1, Math.round(pat.lengthTicks / barTicks));
      if (ord.repeat === 1 && patBars === orig.bars && orig.bars !== spec.bars) {
        patternMap.set(pat.id, resizeSectionPattern(pat, availBars, barTicks));
        updatedOrder.push({ ...ord, repeat: 1 });
      } else {
        updatedOrder.push({ ...ord, repeat: Math.max(1, Math.floor(availBars / patBars)) });
      }
    }
    nextSections.push({ ...orig, startBar: cursor, bars: spec.bars, order: updatedOrder });
    cursor += spec.bars;
  }

  const totalSamples = Math.max(1, score.clock.totalFrames * SAMPLES_PER_FRAME);
  const newClimaxPos = clampInt((newDropSample * 1000) / totalSamples, 600, 850);
  const nextTension: [Permille, Permille][] = score.tension
    .map(([pos, val]): [Permille, Permille] => (val >= 950 ? [newClimaxPos, val] : [pos, val]))
    .sort((a, b) => a[0] - b[0]);

  return {
    ...score,
    brief: { ...score.brief, climaxTick: newDropTick },
    tension: nextTension,
    song: {
      ...score.song,
      sections: nextSections,
      patterns: Array.from(patternMap.values()),
      cues: nextCues,
    },
  };
}

function applySetSectionEnergy(score: Score, sectionId: string, energy: number): Score {
  const clamped = clampInt(energy, 0, 1000);
  let found = false;
  const sections = score.song.sections.map((s) => {
    if (s.id !== sectionId) return s;
    found = true;
    return { ...s, energy: clamped };
  });
  if (!found) throw new Error(`setSectionEnergy: unknown sectionId "${sectionId}"`);
  return { ...score, song: { ...score.song, sections } };
}

function applySwapInstrument(score: Score, trackId: string, vaultId: string): Score {
  if (!vaultId || vaultId.trim().length === 0) {
    throw new Error('swapInstrument: vaultId must be a non-empty string');
  }
  let found = false;
  const tracks = score.song.tracks.map((t) => {
    if (t.id !== trackId) return t;
    found = true;
    return { ...t, instrument: vaultId.trim() };
  });
  if (!found) throw new Error(`swapInstrument: unknown trackId "${trackId}"`);
  return { ...score, song: { ...score.song, tracks } };
}

function applySetTempo(score: Score, bpm: number): Score {
  const rounded = Math.round(bpm);
  if (rounded <= 0) throw new Error(`setTempo: bpm must be positive, got ${bpm}`);
  const exactLocked = FRAME_LOCKED_TEMPOS.find((t) => t.bpm === rounded);
  const spq = exactLocked ? exactLocked.spq : bpmToSpq(rounded);
  const newTempo: readonly TempoSeg[] = [{ tick: 0, sample: 0, spq }];
  const newDropSample = tickToSample(newTempo[0], score.brief.climaxTick);
  return {
    ...score,
    tempo: newTempo,
    song: { ...score.song, cues: shiftCuesToDropSample(score.song.cues, newDropSample) },
  };
}

function applySetVacuum(score: Score, frames: number): Score {
  const clamped = clampInt(frames, MIN_VACUUM_FRAMES, MAX_VACUUM_FRAMES);
  const vacSamples = clamped * SAMPLES_PER_FRAME;
  const oldToNewVacStart = new Map<number, number>();
  let fallbackVacStart: number | null = null;

  const updatedVacCues: MusicCue[] = score.song.cues.map((c): MusicCue => {
    if (c.kind !== 'vacuum') return c;
    const oldStart = Math.max(0, c.endSample - c.frames * SAMPLES_PER_FRAME);
    const newStart = Math.max(0, c.endSample - vacSamples);
    oldToNewVacStart.set(oldStart, newStart);
    fallbackVacStart = newStart;
    return { ...c, frames: clamped };
  });

  const nextCues: MusicCue[] = updatedVacCues.map((c): MusicCue => {
    if (c.kind !== 'riser') return c;
    const mapped = oldToNewVacStart.get(c.endSample) ?? fallbackVacStart;
    return mapped === null ? c : { ...c, endSample: mapped, samples: Math.min(c.samples, mapped) };
  });

  return { ...score, song: { ...score.song, cues: nextCues } };
}

function applyMute(score: Score, trackId: string, sectionId: string, muted = true): Score {
  if (!score.song.tracks.some((t) => t.id === trackId)) {
    throw new Error(`mute: unknown trackId "${trackId}"`);
  }
  const barTicks = getBarTicks(score);
  let secFound = false;
  const sections = score.song.sections.map((sec) => {
    if (sec.id !== sectionId) return sec;
    secFound = true;
    if (muted) return { ...sec, order: sec.order.filter((o) => o.trackId !== trackId) };
    if (sec.order.some((o) => o.trackId === trackId)) return sec;
    const pat =
      score.song.patterns.find((p) => p.id.includes(trackId) && p.id.includes(sec.id)) ??
      score.song.patterns.find((p) => p.id.includes(trackId) && p.id.includes(sec.role)) ??
      score.song.patterns.find((p) => p.id.includes(trackId));
    if (!pat) return sec;
    const patBars = Math.max(1, Math.round(pat.lengthTicks / barTicks));
    return {
      ...sec,
      order: [...sec.order, { trackId, patternId: pat.id, atBar: 0, repeat: Math.max(1, Math.floor(sec.bars / patBars)) }],
    };
  });
  if (!secFound) throw new Error(`mute: unknown sectionId "${sectionId}"`);
  return { ...score, song: { ...score.song, sections } };
}

/** Merge regenerated patterns and section orders while strictly preserving locked tracks/patterns/sections. */
function mergeRegeneratedDomain(
  score: Score,
  affectedTrackIds: ReadonlySet<string>,
  newPatterns: readonly Pattern[],
  newOrdersBySec: Readonly<Record<string, readonly SectionOrderEntry[]>>,
  lockSet: ReadonlySet<string>,
): { readonly patterns: readonly Pattern[]; readonly sections: readonly Section[] } {
  const newPatMap = new Map<string, Pattern>(newPatterns.map((p) => [p.id, p]));
  const protectedPatternIds = new Set<string>(lockSet);
  for (const sec of score.song.sections) {
    const secLocked = lockSet.has(sec.id);
    for (const ord of sec.order) {
      if (secLocked || lockSet.has(ord.trackId)) protectedPatternIds.add(ord.patternId);
    }
  }

  const outPatterns: Pattern[] = [];
  const seen = new Set<string>();
  for (const oldPat of score.song.patterns) {
    const replacement = newPatMap.get(oldPat.id);
    outPatterns.push(replacement && !protectedPatternIds.has(oldPat.id) ? replacement : oldPat);
    seen.add(oldPat.id);
  }
  for (const p of newPatterns) {
    if (!seen.has(p.id)) {
      outPatterns.push(p);
      seen.add(p.id);
    }
  }

  const outSections: Section[] = score.song.sections.map((sec) => {
    if (lockSet.has(sec.id)) return sec;
    const kept: SectionOrderEntry[] = [];
    for (const ord of sec.order) {
      if (!affectedTrackIds.has(ord.trackId) || lockSet.has(ord.trackId) || lockSet.has(ord.patternId)) {
        kept.push(ord);
      }
    }
    for (const ord of newOrdersBySec[sec.id] ?? []) {
      if (affectedTrackIds.has(ord.trackId) && !lockSet.has(ord.trackId) && !lockSet.has(ord.patternId)) {
        kept.push(ord);
      }
    }
    return { ...sec, order: kept };
  });

  return { patterns: outPatterns, sections: outSections };
}

function applyRegenerate(score: Score, target: RegenerateTarget, seedOverride?: number): Score {
  const lockSet = new Set<string>(score.locks);
  if (lockSet.has(target)) return score;

  const cartridge = resolveCartridgeSafe(score.sonic.cartridge);
  const barTicks = getBarTicks(score);
  const totalBars = getTotalBars(score);
  const planned: PlannedSection[] = score.song.sections.map((s) => ({
    id: s.id,
    role: s.role,
    startBar: s.startBar,
    bars: s.bars,
    energy: s.energy,
  }));

  if (target === 'hook') {
    const hookTrackIds = new Set<string>(['piano', 'ring']);
    if (!Array.from(hookTrackIds).some((id) => !lockSet.has(id))) return score;

    const currentPat = score.song.patterns.find((p) => p.id === 'p_hook_theme');
    const curFp = currentPat?.notes ? hookIntervalFingerprint(currentPat.notes) : '';
    const baseSeed = deriveRegenSeed(
      score,
      'piano',
      'regen_hook',
      seedOverride,
      detHashStringU32(curFp, 0x51a7) & 0xffff,
    );

    let hookRes = generateHook({
      cartridge,
      sections: planned,
      key: score.key,
      barTicks,
      seed: baseSeed,
      salt: seedOverride !== undefined ? score.salt : `${score.salt}:regen`,
    });
    for (let attempt = 1; attempt <= 6 && hookRes.winner.fingerprint === curFp; attempt++) {
      hookRes = generateHook({
        cartridge,
        sections: planned,
        key: score.key,
        barTicks,
        seed: (baseSeed + attempt * 7919) & 0x7fffffff,
        salt: `${score.salt}:regen:${attempt}`,
      });
    }

    const merged = mergeRegeneratedDomain(score, hookTrackIds, hookRes.patterns, hookRes.sectionOrders, lockSet);
    return { ...score, song: { ...score.song, patterns: merged.patterns, sections: merged.sections } };
  }

  if (target === 'bass') {
    if (lockSet.has('bass')) return score;
    const bassRes = generateBass({
      chords: score.song.chords,
      sections: planned,
      key: score.key,
      barTicks,
      seed: deriveRegenSeed(score, 'bass', 'regen_bass', seedOverride),
      salt: `${score.salt}:regen_bass`,
    });
    const merged = mergeRegeneratedDomain(score, new Set(['bass']), bassRes.patterns, bassRes.sectionOrders, lockSet);
    return { ...score, song: { ...score.song, patterns: merged.patterns, sections: merged.sections } };
  }

  if (target === 'drums') {
    const percTrackIds = new Set(score.song.tracks.filter((t) => t.role === 'perc').map((t) => t.id));
    if (Array.from(percTrackIds).every((id) => lockSet.has(id))) return score;

    const regenSeed = deriveRegenSeed(score, 'drums', 'regen_drums', seedOverride);
    const regenSalt = `${score.salt}:regen_drums`;
    const newPatterns: Pattern[] = [];
    const patSeen = new Set<string>();
    const newOrders: Record<string, SectionOrderEntry[]> = {};
    const currentPatById = new Map(score.song.patterns.map((p) => [p.id, p]));
    const addPat = (id: string, grid: string): void => {
      if (!patSeen.has(id)) {
        newPatterns.push({ id, lengthTicks: barTicks, grid });
        patSeen.add(id);
      }
    };

    for (const sec of planned) {
      const orders: SectionOrderEntry[] = [];
      if (sec.role === 'intro' || sec.role === 'hush' || sec.role === 'outro') {
        newOrders[sec.id] = orders;
        continue;
      }
      for (const lane of cartridge.percussionKit) {
        if (!percTrackIds.has(lane.trackId) || lockSet.has(lane.trackId)) continue;
        if (sec.role === 'theme' && lane.trackId === 'scrape') continue;
        const pool = sec.role === 'build' ? lane.grids.build : sec.role === 'drop' ? lane.grids.drop : lane.grids.theme;
        const rng = new Xoshiro128(
          deriveMusicSeed({ salt: regenSalt, seed: regenSeed, trackId: lane.trackId, bar: sec.startBar, step: 0, purpose: `regen_${sec.role}` }),
        );
        let picked = pool[rng.nextInt(pool.length)];
        const patId = `p_drum_${lane.trackId}_${sec.role}`;
        if (currentPatById.get(patId)?.grid === picked && pool.length > 1) {
          picked = pool[(pool.indexOf(picked) + 1) % pool.length];
        }
        if (sec.role === 'build') {
          addPat(patId, picked.length > 2 ? picked.slice(0, picked.length - 2) + '..' : picked);
          orders.push({ trackId: lane.trackId, patternId: patId, atBar: 0, repeat: sec.bars, fill: 'dropout' });
        } else if (sec.role === 'drop') {
          const drop0Id = `p_drum_${lane.trackId}_drop_0`;
          addPat(drop0Id, '.' + picked.slice(1));
          orders.push({ trackId: lane.trackId, patternId: drop0Id, atBar: 0, repeat: 1 });
          if (sec.bars > 1) {
            addPat(patId, picked);
            orders.push({ trackId: lane.trackId, patternId: patId, atBar: 1, repeat: sec.bars - 1 });
          }
        } else {
          addPat(patId, picked);
          orders.push({ trackId: lane.trackId, patternId: patId, atBar: 0, repeat: sec.bars });
        }
      }
      newOrders[sec.id] = orders;
    }

    const merged = mergeRegeneratedDomain(score, percTrackIds, newPatterns, newOrders, lockSet);
    return { ...score, song: { ...score.song, patterns: merged.patterns, sections: merged.sections } };
  }

  // target === 'harmony'
  if (lockSet.has('pad')) return score;
  const dropSec = score.song.sections.find((s) => s.role === 'drop');
  const dropBar = dropSec ? dropSec.startBar : Math.round(score.brief.climaxTick / barTicks);
  const harmony = planHarmony({
    cartridge,
    sections: planned,
    totalBars,
    dropBar,
    barTicks,
    seed: deriveRegenSeed(score, 'harmony', 'regen_harmony', seedOverride),
    salt: `${score.salt}:regen_harmony`,
    forcedKey: score.key,
  });

  const lockedBarSet = new Set<number>();
  for (const sec of score.song.sections) {
    if (lockSet.has(sec.id)) {
      for (let b = sec.startBar; b < sec.startBar + sec.bars; b++) lockedBarSet.add(b);
    }
  }
  const mergedRawChords = harmony.chords.map((c, idx) =>
    lockedBarSet.has(idx) && score.song.chords[idx] ? score.song.chords[idx] : c,
  );
  const voiced = viterbiVoiceChordsForSections(mergedRawChords, planned, barTicks);
  const merged = mergeRegeneratedDomain(score, new Set(['pad']), voiced.patterns, voiced.sectionOrders, lockSet);
  return {
    ...score,
    song: { ...score.song, chords: voiced.voicedChords, patterns: merged.patterns, sections: merged.sections },
  };
}

/** Build a canonical event signature map and bus/bar coordinates for exact diff & invalidation. */
function buildScoreEventIndex(
  score: Score,
): Map<string, { readonly sig: string; readonly bus: BusId; readonly bar: number }> {
  const out = new Map<string, { readonly sig: string; readonly bus: BusId; readonly bar: number }>();
  const trackMap = new Map<string, Track>(score.song.tracks.map((t) => [t.id, t]));
  const secEnergy = new Map<string, number>(score.song.sections.map((s) => [s.id, s.energy]));

  const expanded = expandScorePatterns(score);
  for (let t = 0; t < expanded.length; t++) {
    for (const n of expanded[t]) {
      const track = trackMap.get(n.trackId);
      if (!track) continue;
      const energy = secEnergy.get(n.sectionId) ?? 500;
      const sig = `${track.instrument}|${track.gainCdB}|${energy}|${n.startSample}|${n.endSample}|${n.midiCents}|${n.velocity}|${n.art}`;
      out.set(`note:${n.id}`, { sig, bus: track.bus, bar: n.bar });
    }
  }

  const cueRes = expandCues(score.song.cues);
  const totalBars = getTotalBars(score);
  const sampleToBar = (sample: number): number => {
    let chosen = 0;
    for (let b = 0; b < totalBars; b++) {
      if (tickToSampleFromMap(score.tempo, barToTick(score.meter, b)) <= sample) chosen = b;
      else break;
    }
    return chosen;
  };

  for (let i = 0; i < cueRes.events.length; i++) {
    const ev = cueRes.events[i];
    const sig = `${ev.type}|${ev.sample}|${ev.dur}|${ev.vel}|${ev.communicates ?? ''}`;
    out.set(`cue:${ev.type}:${i}`, { sig, bus: 'foley', bar: sampleToBar(ev.sample) });
  }
  return out;
}

/** Compute exact event-level diff and canonically sorted `<bus>:<bar>` stem invalidation list. */
function computeArrangeDiff(before: Score, after: Score): ArrangeDiff {
  const prevIdx = buildScoreEventIndex(before);
  const nextIdx = buildScoreEventIndex(after);
  let eventsAdded = 0;
  let eventsRemoved = 0;
  let eventsChanged = 0;
  const invalidated = new Map<string, { readonly bus: BusId; readonly bar: number }>();
  const mark = (bus: BusId, bar: number): void => {
    const key = `${bus}:${bar}`;
    if (!invalidated.has(key)) invalidated.set(key, { bus, bar });
  };

  for (const [key, prev] of prevIdx) {
    const next = nextIdx.get(key);
    if (!next) {
      eventsRemoved += 1;
      mark(prev.bus, prev.bar);
    } else if (next.sig !== prev.sig) {
      eventsChanged += 1;
      mark(prev.bus, prev.bar);
      mark(next.bus, next.bar);
    }
  }
  for (const [key, next] of nextIdx) {
    if (!prevIdx.has(key)) {
      eventsAdded += 1;
      mark(next.bus, next.bar);
    }
  }

  invalidateElectronicBars(before, after, getTotalBars(after), mark);
  const stemBarsInvalidated = Array.from(invalidated.entries())
    .sort((a, b) => compareCanonical(a[1].bus, b[1].bus) || a[1].bar - b[1].bar)
    .map(([key]) => key);

  return { eventsAdded, eventsRemoved, eventsChanged, stemBarsInvalidated };
}

/**
 * Apply an ordered list of typed MCP-safe `ArrangeOp`s to a frozen `Score`, returning the
 * updated `Score`, canonical `scoreSha256`, and exact event + `<bus>:<bar>` invalidation diff.
 */
export function applyArrangeOps(score: Score, ops: readonly ArrangeOp[]): ApplyArrangeOpsResult {
  let current = score;
  for (const op of ops) {
    switch (op.op) {
      case 'moveDrop':
        current = applyMoveDrop(current, op.toBar);
        break;
      case 'setSectionEnergy':
        current = applySetSectionEnergy(current, op.sectionId, op.energy);
        break;
      case 'swapInstrument':
        current = applySwapInstrument(current, op.trackId, op.vaultId);
        break;
      case 'regenerate':
        current = applyRegenerate(current, op.target, op.seed);
        break;
      case 'lock':
        current = current.locks.includes(op.id) ? current : { ...current, locks: [...current.locks, op.id] };
        break;
      case 'unlock':
        current = current.locks.includes(op.id)
          ? { ...current, locks: current.locks.filter((x) => x !== op.id) }
          : current;
        break;
      case 'setTempo':
        current = applySetTempo(current, op.bpm);
        break;
      case 'setVacuum':
        current = applySetVacuum(current, op.frames);
        break;
      case 'mute':
        current = applyMute(current, op.trackId, op.sectionId, op.muted ?? true);
        break;
      case 'setPump':
      case 'setSynthGrit':
      case 'setUnison':
        current = applyElectronicArrangeOp(current, op);
        break;
      default: {
        const badOp = (op as { readonly op?: string }).op ?? 'unknown';
        throw new Error(
          `applyArrangeOps: unsupported operation "${badOp}". Allowed MCP-safe ops: moveDrop, setSectionEnergy, swapInstrument, regenerate, lock, unlock, setTempo, setVacuum, mute, setPump, setSynthGrit, setUnison`,
        );
      }
    }
  }

  const errors = validateScore(current);
  if (errors.length > 0) {
    throw new Error(`applyArrangeOps: resulting score failed validation: ${errors.join('; ')}`);
  }

  return {
    score: current,
    scoreSha256: sha256Hex(utf8(canonicalJson(current))),
    diff: computeArrangeDiff(score, current),
  };
}

/**
 * Translate plain-English creative taste phrases into typed MCP-safe `ArrangeOp[]`
 * for Phase 3's `sakugra_adjust` verb.
 */
export function translateMusicAdjustPhrase(phrase: string, score: Score): ArrangeOp[] {
  const norm = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  const barTicks = getBarTicks(score);
  const dropSec = score.song.sections.find((s) => s.role === 'drop');
  const buildSec = score.song.sections.find((s) => s.role === 'build');
  const themeSec = score.song.sections.find((s) => s.role === 'theme');
  const currentDropBar = dropSec ? dropSec.startBar : Math.round(score.brief.climaxTick / barTicks);
  const vacCue = score.song.cues.find((c) => c.kind === 'vacuum');
  const currentVacFrames = vacCue && vacCue.kind === 'vacuum' ? vacCue.frames : 8;

  const ops: ArrangeOp[] = [];

  if (norm.includes('hit harder') || norm.includes('punchier') || norm.includes('bigger drop')) {
    if (buildSec) ops.push({ op: 'setSectionEnergy', sectionId: buildSec.id, energy: Math.max(250, buildSec.energy - 200) });
    if (dropSec) ops.push({ op: 'setSectionEnergy', sectionId: dropSec.id, energy: 1000 });
    ops.push({ op: 'setVacuum', frames: clampInt(Math.max(currentVacFrames, 8), MIN_VACUUM_FRAMES, MAX_VACUUM_FRAMES) });
  }
  if (norm.includes('more air') || norm.includes('airier') || norm.includes('breathe')) {
    ops.push({ op: 'setVacuum', frames: clampInt(currentVacFrames + 2, MIN_VACUUM_FRAMES, MAX_VACUUM_FRAMES) });
    if (buildSec) ops.push({ op: 'setSectionEnergy', sectionId: buildSec.id, energy: Math.max(200, buildSec.energy - 120) });
    const airTrack = score.song.tracks.find((t) => t.id === 'scrape' || t.mixRole === 'hats');
    if (airTrack && buildSec) ops.push({ op: 'mute', trackId: airTrack.id, sectionId: buildSec.id, muted: false });
  }
  if (norm.includes('later drop') || norm.includes('delay drop') || norm.includes('push drop')) {
    ops.push({ op: 'moveDrop', toBar: currentDropBar + 1 });
  }
  if (norm.includes('earlier drop') || norm.includes('sooner drop') || norm.includes('pull drop')) {
    ops.push({ op: 'moveDrop', toBar: currentDropBar - 1 });
  }
  if (norm.includes('more space') || norm.includes('sparser') || norm.includes('less busy')) {
    if (themeSec) {
      const secondary =
        score.song.tracks.find((t) => t.id === 'brush' && themeSec.order.some((o) => o.trackId === t.id)) ??
        score.song.tracks.find((t) => t.role === 'perc' && t.mixRole !== 'kick' && themeSec.order.some((o) => o.trackId === t.id));
      if (secondary) ops.push({ op: 'mute', trackId: secondary.id, sectionId: themeSec.id, muted: true });
      ops.push({ op: 'setSectionEnergy', sectionId: themeSec.id, energy: Math.max(250, themeSec.energy - 150) });
    }
    ops.push({ op: 'setVacuum', frames: clampInt(currentVacFrames + 2, MIN_VACUUM_FRAMES, MAX_VACUUM_FRAMES) });
  }
  if (norm.includes('tighter vacuum') || norm.includes('shorter vacuum') || norm.includes('snappier vacuum')) {
    ops.push({ op: 'setVacuum', frames: clampInt(currentVacFrames - 2, MIN_VACUUM_FRAMES, MAX_VACUUM_FRAMES) });
  }
  if (norm.includes('lock hook') || norm.includes('keep hook')) {
    ops.push({ op: 'lock', id: 'hook' });
    if (score.song.tracks.some((t) => t.id === 'piano')) ops.push({ op: 'lock', id: 'piano' });
  }
  if (norm.includes('new hook') || norm.includes('different hook') || norm.includes('fresh hook')) {
    ops.push({ op: 'regenerate', target: 'hook' });
  }

  return ops;
}
