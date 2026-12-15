/**
 * V2 Phrasing, Alive Hush, Anticipation & Score Orchestrator (`compose/phrase.ts`).
 *
 * Implements Plan §4.1–§4.4 for `composerVersion: '0.2.0'`:
 *  - Alive Hush (beats 1–2 pulse + V pedal + hook fragment, beat 3+ pickup before vacuum)
 *  - `A A' A B` phrasing maps with drop restating theme rhythm cleanly (zero `p_hook_build` bug)
 *  - Bar-line anticipation push written with explicit `midi` inside the previous section
 *  - Per-pack lead/support identities (B1 2-bar sentence + rubato + octave-up drop + sparse ring,
 *    C1 chimes on bars 1/3, D1 braam 1/2-bars pushed 8th early, E1 call/answer + staggered build +
 *    7-beat celesta >= 24 s, F1 metric/contour slides + rest-answering brass plate)
 *
 * Pure integer/float math only: zero banned `Math.*`, zero `**`, zero `Date`, LF endings.
 */
import {
  PPQ,
  SAMPLES_PER_FRAME,
  canonicalJson,
  clamp,
  detHashStringU32,
  sha256Hex,
  tickToSample,
  utf8,
  validateScore,
  type ChordEvent,
  type NoteArticulation,
  type NoteEvent,
  type Pattern,
  type PictureAnchor,
  type Sample,
  type Score,
  type ScoreKey,
  type Section,
  type SectionOrderEntry,
  type TempoSeg,
  type Tick,
  type Track,
} from '@sakugra/contracts';
import { S_B1_SENTENCE_V2, type CartridgeRhythmV2Spec } from '../cartridges/burinFelt.ts';
import { S_E1_CALL_ANSWER_V2 } from '../cartridges/liminalHush.ts';
import type { UnifiedAuthoredSonicCartridge } from '../cartridges/index.ts';
import type { SyncSolveResult } from '../syncSolve.ts';
import { generateBassLockV2 } from './bassLock.ts';
import { computeEighthNoteVacuumFrames } from './breakProgrammer.ts';
import type { PlannedSection } from './form.ts';
import {
  enforceV2VelocityCaps,
  generateGrooveDrumsV2,
  getCartridgeRhythmV2,
  parseVelocitySymbol,
} from './grooveTemplates.ts';
import { chordIntervalsForQuality, degreeToMidi, planHarmony, scaleSemitones, snapMidiToScale } from './harmony.ts';
import { generateHookV2, type HookV2MotifBundle } from './hook.ts';
import { buildV2HarmonyChords, generateOstinatoV2 } from './ostinato.ts';
import { buildTransitions } from './transitions.ts';
import { viterbiVoiceChordsForSections } from './viterbiVoicing.ts';
import { voiceChords, type VoicingResult } from './voicing.ts';

export const COMPOSER_VERSION_V2 = '0.2.0' as const;

export interface ComposeScoreV2Context {
  readonly arc: string;
  readonly cartridge: UnifiedAuthoredSonicCartridge;
  readonly visualIds: readonly string[];
  readonly primaryVisual: string;
  readonly totalFrames: number;
  readonly seed: number;
  readonly salt: string;
  readonly anchors: readonly PictureAnchor[];
  readonly locks: readonly string[];
  readonly forcedKey?: ScoreKey;
  readonly meterNum: number;
  readonly meterDen: number;
  readonly barTicks: Tick;
  readonly sync: SyncSolveResult;
  readonly plannedSections: readonly PlannedSection[];
  readonly usePocket: boolean;
}

export interface ComposeScoreV2Output {
  readonly score: Score;
  readonly scoreSha256: string;
  readonly sync: SyncSolveResult;
}

const toHex8 = (n: number): string => (n >>> 0).toString(16).padStart(8, '0');
const getMidi = (n: NoteEvent, fallback = 62): number => ('midi' in n.p ? n.p.midi : fallback);

function findChordAt(chords: readonly ChordEvent[], tick: Tick): ChordEvent | null {
  let fb: ChordEvent | null = null;
  for (let i = 0; i < chords.length; i++) {
    const c = chords[i];
    if (c.tick <= tick && tick < c.tick + c.durationTicks) return c;
    if (c.tick <= tick) fb = c;
  }
  return fb ?? chords[0] ?? null;
}

function nearestChordTone(midi: number, chord: ChordEvent | null, key: ScoreKey, lo = 56, hi = 84): number {
  const scalePcs = new Set<number>(scaleSemitones(key.mode).map((s) => ((key.tonicPc + s) % 12 + 12) % 12));
  if (!chord) return clamp(snapMidiToScale(midi, key.tonicPc, key.mode), lo, hi);
  const pcs = new Set<number>();
  for (const iv of chordIntervalsForQuality(chord.quality)) {
    const pc = ((chord.rootPc + iv) % 12 + 12) % 12;
    if (scalePcs.has(pc)) pcs.add(pc);
  }
  const allowed = pcs.size > 0 ? pcs : scalePcs;
  let best = clamp(snapMidiToScale(midi, key.tonicPc, key.mode), lo, hi);
  let bestDist = 99;
  for (let m = lo; m <= hi; m++) {
    if (!allowed.has(m % 12)) continue;
    const d = Math.abs(m - midi);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

function trimToVacuum(absStart: Tick, dur: Tick, tempoSeg: TempoSeg, vacStart: Sample): Tick {
  if (tickToSample(tempoSeg, absStart) >= vacStart) return 0;
  let d = dur;
  while (d > 60 && tickToSample(tempoSeg, absStart + d) > vacStart) d = Math.max(60, d - 60);
  return d;
}

/** Derive `S-F1` metric/contour slides & accents (replacing legacy `idx % 2`). */
export function applyGildedMetricContourArticulation(notes: readonly NoteEvent[], barTicks: Tick): NoteEvent[] {
  if (notes.length === 0) return [];
  const out: NoteEvent[] = notes.map((n) => ({ ...n }));
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    const inBar = cur.t % barTicks;
    const curM = getMidi(cur);
    const prevM = i > 0 ? getMidi(out[i - 1]) : curM;
    const nextM = i + 1 < out.length ? getMidi(out[i + 1]) : curM;
    const stepFromPrev = Math.abs(curM - prevM);
    const prevGap = i > 0 ? cur.t - out[i - 1].t : PPQ * 2;
    const approachesStrong = inBar === 0 || inBar === Math.floor(barTicks / 2);

    if (inBar === 0 || (inBar % PPQ !== 0 && curM > prevM && curM >= nextM)) {
      out[i] = { ...cur, art: 'accent' };
    } else if (i > 0 && stepFromPrev >= 1 && stepFromPrev <= 3 && prevGap <= PPQ && (approachesStrong || curM < prevM)) {
      out[i] = { ...cur, art: 'slide' };
      const prev = out[i - 1];
      out[i - 1] = { ...prev, d: Math.max(prev.d, cur.t - prev.t + 30) };
    }
  }
  return out;
}

/** Build `S-F1` brass plate hits strictly inside `lead`'s actual rest gaps (§4.2). */
function buildGildedRestAnsweringBrass(
  leadNotes: readonly NoteEvent[],
  secStartTick: Tick,
  secBars: number,
  barTicks: Tick,
  chords: readonly ChordEvent[],
  key: ScoreKey,
  baseVel: number,
): NoteEvent[] {
  const out: NoteEvent[] = [];
  const sorted = [...leadNotes].sort((a, b) => a.t - b.t);
  for (let b = 0; b < secBars; b++) {
    const barStart = b * barTicks;
    const barEnd = barStart + barTicks;
    const inBar = sorted.filter((n) => n.t < barEnd && n.t + n.d > barStart);

    // Collect every genuine rest gap [g0, g1) inside this bar.
    const gaps: [number, number][] = [];
    let cursor = barStart;
    for (const ln of inBar) {
      const s = Math.max(barStart, ln.t);
      const e = Math.min(barEnd, ln.t + ln.d);
      if (s > cursor) gaps.push([cursor, s]);
      if (e > cursor) cursor = e;
    }
    if (barEnd > cursor) gaps.push([cursor, barEnd]);

    let bestGap: [number, number] | null = null;
    for (const g of gaps) {
      if (g[1] - g[0] < 240) continue;
      if (!bestGap || g[1] - g[0] > bestGap[1] - bestGap[0]) bestGap = g;
    }
    if (!bestGap) continue;
    const pad = Math.min(60, Math.floor((bestGap[1] - bestGap[0]) / 4));
    const t = bestGap[0] + pad;
    const d = Math.min(PPQ, bestGap[1] - t - Math.min(30, pad));
    if (d < 120) continue;
    const ch = findChordAt(chords, secStartTick + t);
    const midi = nearestChordTone(degreeToMidi(key.tonicPc, key.mode, 4, 5), ch, key, 64, 84);
    out.push({ t, d, p: { midi }, v: clamp(baseVel, 48, 108), art: 'legato' });
  }
  return out;
}

/** Build `S-B1` two-bar neoclassical sentence melody from v2 hook contour + rubato (§4.2–§4.3). */
function buildBurinSentenceNotes(
  bundle: HookV2MotifBundle,
  chords: readonly ChordEvent[],
  key: ScoreKey,
  secStartTick: Tick,
  barTicks: Tick,
  spq: readonly [number, number],
  octaveShift: number,
  usePocket: boolean,
  velLift: number,
): NoteEvent[] {
  const msToTicks = (ms: number): number => (usePocket ? Math.round((ms * 48 * PPQ * spq[1]) / spq[0]) : 0);
  const srcMidis = bundle.pairNotes.map((n) => getMidi(n, 64));
  const minSrc = Math.min(...srcMidis);
  const apexBase = clamp(Math.max(...srcMidis) + octaveShift, 64, 86);
  const out: NoteEvent[] = [];

  for (let i = 0; i < S_B1_SENTENCE_V2.length; i++) {
    const slot = S_B1_SENTENCE_V2[i];
    const t = clamp(slot.t + msToTicks(slot.rubatoMs), 0, 2 * barTicks - 240);
    const ch = findChordAt(chords, secStartTick + t);
    const srcM = srcMidis[i % srcMidis.length] + octaveShift;
    let midi: number;
    if (slot.role === 'apex') midi = nearestChordTone(apexBase, ch, key, 64, 86);
    else if (slot.role === 'resolve') midi = nearestChordTone(degreeToMidi(key.tonicPc, key.mode, 0, 4) + octaveShift, ch, key, 58, 84);
    else if (slot.role === 'goal' || slot.role === 'cadence') midi = nearestChordTone(srcM, ch, key, 58, 84);
    else midi = clamp(snapMidiToScale(Math.max(minSrc + octaveShift, srcM), key.tonicPc, key.mode), 58, 84);
    const art: NoteArticulation = slot.role === 'goal' || slot.role === 'apex' ? 'accent' : 'legato';
    out.push({ t, d: Math.max(240, Math.min(slot.d, 2 * barTicks - t)), p: { midi }, v: clamp(slot.v + velLift, 48, 112), art });
  }
  return out;
}

/** Build `S-E1` lyrical ambient felt-piano melody & consonant celesta echo answers (§4.2). */
function buildLiminalCallAnswer(
  sec: PlannedSection,
  chords: readonly ChordEvent[],
  key: ScoreKey,
  barTicks: Tick,
  tempoSeg: TempoSeg,
  vacStart: Sample,
  isLong24s: boolean,
): { readonly pianoNotes: NoteEvent[]; readonly celestaNotes: NoteEvent[] } {
  const pianoNotes: NoteEvent[] = [];
  const celestaNotes: NoteEvent[] = [];
  const stepTicks = Math.max(1, Math.floor(barTicks / 16));
  const degMidi = (deg: number, oct: number): number => clamp(degreeToMidi(key.tonicPc, key.mode, deg, oct), 58, 88);

  for (let relBar = 0; relBar < sec.bars; relBar++) {
    const absStart = (sec.startBar + relBar) * barTicks;
    const barOff = relBar * barTicks;
    const ch = findChordAt(chords, absStart);
    const tonic4 = nearestChordTone(degMidi(0, 4), ch, key, 60, 74);
    const third4 = degMidi(2, 4);
    const fifth4 = degMidi(4, 4);
    const sixth4 = degMidi(5, 4);
    const seventh4 = degMidi(6, 4);
    const tonic5 = degMidi(0, 5);
    const celHi = nearestChordTone(degMidi(4, 5), ch, key, 72, 86);
    const celTop = nearestChordTone(degMidi(6, 5), ch, key, 74, 88);

    if (sec.role === 'outro') {
      if (relBar === 0) {
        // Tender resolving 3-note ambient piano cadence -> home tonic
        pianoNotes.push({ t: barOff, d: 4 * stepTicks, p: { midi: fifth4 }, v: 66, art: 'legato' });
        pianoNotes.push({ t: barOff + 4 * stepTicks, d: 4 * stepTicks, p: { midi: third4 }, v: 60, art: 'legato' });
        pianoNotes.push({ t: barOff + 8 * stepTicks, d: 6 * stepTicks, p: { midi: tonic4 }, v: 54, art: 'legato' });
        celestaNotes.push({ t: barOff + 10 * stepTicks, d: 5 * stepTicks, p: { midi: celHi }, v: 52, art: 'legato' });
      }
      continue;
    }

    if (sec.role === 'build') {
      // Staggered build entry: piano enters on beat 2 (step 4), climbing softly into hush so drop blooms clearly!
      const buildPhrase: readonly { s: number; d: number; m: number; v: number }[] = [
        { s: 4, d: 2, m: third4, v: 54 },
        { s: 6, d: 2, m: fifth4, v: 58 },
        { s: 8, d: 2, m: sixth4, v: 60 },
        { s: 10, d: 2, m: seventh4, v: 62 },
        { s: 12, d: 4, m: tonic5, v: 64 },
      ];
      for (const bn of buildPhrase) {
        pianoNotes.push({ t: barOff + bn.s * stepTicks, d: bn.d * stepTicks, p: { midi: bn.m }, v: bn.v, art: 'legato' });
      }
    } else if (sec.role === 'hush') {
      // Tender floating Lydian suspension leading cleanly into the vacuum
      const hushPhrase: readonly { s: number; d: number; m: number; v: number }[] = [
        { s: 0, d: 3, m: seventh4, v: 56 },
        { s: 4, d: 2, m: sixth4, v: 52 },
        { s: 6, d: 3, m: fifth4, v: 48 },
      ];
      for (const hn of hushPhrase) {
        const dur = trimToVacuum(absStart + hn.s * stepTicks, hn.d * stepTicks, tempoSeg, vacStart);
        if (dur > 0) pianoNotes.push({ t: barOff + hn.s * stepTicks, d: dur, p: { midi: hn.m }, v: hn.v, art: 'legato' });
      }
    } else if (sec.role === 'drop') {
      // Soaring lyrical octave-lifted ambient piano phrase on drop (still <= 94 velocity ceiling!)
      const dropPhrase: readonly { s: number; d: number; m: number; v: number }[] = [
        { s: 0, d: 2, m: tonic5, v: 90 },
        { s: 2, d: 2, m: degMidi(2, 5), v: 84 },
        { s: 4, d: 2, m: degMidi(4, 5), v: 92 },
        { s: 6, d: 2, m: degMidi(5, 5), v: 86 },
        { s: 8, d: 2, m: degMidi(6, 5), v: 88 },
        { s: 10, d: 2, m: degMidi(5, 5), v: 84 },
        { s: 12, d: 4, m: degMidi(4, 5), v: 82 },
      ];
      for (const dn of dropPhrase) {
        pianoNotes.push({ t: barOff + dn.s * stepTicks, d: dn.d * stepTicks, p: { midi: dn.m }, v: dn.v, art: 'legato' });
      }
    } else {
      // Singing minimalist felt-piano motif across the 3-second bar (leaves breath for celesta answer!)
      const alt = relBar % 2 === 1;
      const themePhrase: readonly { s: number; d: number; m: number; v: number }[] = alt
        ? [
            { s: 0, d: 2, m: fifth4, v: 62 },
            { s: 2, d: 2, m: sixth4, v: 56 },
            { s: 4, d: 2, m: seventh4, v: 64 },
            { s: 6, d: 4, m: tonic5, v: 60 },
            { s: 12, d: 4, m: fifth4, v: 54 },
          ]
        : [
            { s: 0, d: 2, m: tonic4, v: 62 },
            { s: 2, d: 2, m: third4, v: 56 },
            { s: 4, d: 2, m: fifth4, v: 64 },
            { s: 6, d: 4, m: seventh4, v: 60 },
            { s: 12, d: 4, m: sixth4, v: 54 },
          ];
      for (const tn of themePhrase) {
        pianoNotes.push({ t: barOff + tn.s * stepTicks, d: tn.d * stepTicks, p: { midi: tn.m }, v: tn.v, art: 'legato' });
      }
    }

    if (sec.role === 'hush') {
      for (const s of [10, 14]) {
        const d = trimToVacuum(absStart + s * stepTicks, 2 * stepTicks, tempoSeg, vacStart);
        if (d > 0) celestaNotes.push({ t: barOff + s * stepTicks, d, p: { midi: s === 10 ? celHi : celTop }, v: s === 10 ? 56 : 46, art: 'legato' });
      }
    } else {
      for (let s = 0; s < 16; s++) {
        const p = parseVelocitySymbol(S_E1_CALL_ANSWER_V2.celestaAnswer[s]);
        if (!p) continue;
        const shifted = isLong24s ? (s + relBar * 12) % 16 : s;
        const t = barOff + shifted * stepTicks;
        const baseM = s === 10 ? celHi : celTop;
        const v = clamp(p.velocity + (sec.role === 'drop' ? 8 : 4), 40, 88);
        celestaNotes.push({ t, d: 3 * stepTicks, p: { midi: baseM }, v, art: 'legato' });
        if (sec.role === 'drop') {
          celestaNotes.push({ t, d: 3 * stepTicks, p: { midi: clamp(baseM - 12, 60, 84) }, v: clamp(v - 8, 40, 84), art: 'legato' });
        }
      }
    }
  }
  return { pianoNotes, celestaNotes };
}

/** Build lead & support patterns across all sections following §4.4 phrasing maps. */
function buildV2LeadAndSupport(
  ctx: ComposeScoreV2Context,
  rhythm: CartridgeRhythmV2Spec,
  chords: readonly ChordEvent[],
  key: ScoreKey,
  bundle: HookV2MotifBundle,
  tempoSeg: TempoSeg,
  vacStart: Sample,
): { readonly patterns: readonly Pattern[]; readonly sectionOrders: Readonly<Record<string, readonly SectionOrderEntry[]>> } {
  const { cartridge, plannedSections, barTicks, sync, usePocket, totalFrames } = ctx;
  const leadId = cartridge.leadTrackId;
  const supId = cartridge.supportTrackId;
  const globalCap = rhythm.globalVelocityCap ?? 127;
  const patterns: Pattern[] = [];
  const sectionOrders: Record<string, SectionOrderEntry[]> = {};
  let lastRingAbsBar = -10;

  const pushSec = (sec: PlannedSection, leadNotes: NoteEvent[], supNotes: NoteEvent[]): void => {
    const orders: SectionOrderEntry[] = [];
    if (leadNotes.length > 0) {
      const pid = `p_v2_lead_${sec.id}`;
      patterns.push({ id: pid, lengthTicks: sec.bars * barTicks, notes: leadNotes });
      orders.push({ trackId: leadId, patternId: pid, atBar: 0, repeat: 1 });
    }
    if (supId && supNotes.length > 0) {
      const sid = `p_v2_sup_${sec.id}`;
      patterns.push({ id: sid, lengthTicks: sec.bars * barTicks, notes: supNotes });
      orders.push({ trackId: supId, patternId: sid, atBar: 0, repeat: 1 });
    }
    sectionOrders[sec.id] = orders;
  };

  for (let sIdx = 0; sIdx < plannedSections.length; sIdx++) {
    const sec = plannedSections[sIdx];
    const nextSec = sIdx + 1 < plannedSections.length ? plannedSections[sIdx + 1] : null;
    const secStartTick = sec.startBar * barTicks;

    if (cartridge.id === 'S-E1') {
      const { pianoNotes, celestaNotes } = buildLiminalCallAnswer(sec, chords, key, barTicks, tempoSeg, vacStart, totalFrames >= 1440);
      pushSec(sec, pianoNotes, celestaNotes);
      continue;
    }

    if (cartridge.id === 'S-D1') {
      const braamNotes: NoteEvent[] = [];
      const ringNotes: NoteEvent[] = [];
      const tonicLow = degreeToMidi(key.tonicPc, key.mode, 0, 3);
      const fifthLow = degreeToMidi(key.tonicPc, key.mode, 4, 3);
      if (sec.role === 'theme') {
        braamNotes.push({ t: PPQ, d: barTicks - PPQ - 120, p: { midi: tonicLow }, v: 84, art: 'legato' });
      } else if (sec.role === 'build') {
        braamNotes.push({ t: Math.floor(barTicks / 2), d: Math.floor(barTicks / 2) - 120, p: { midi: fifthLow }, v: 90, art: 'legato' });
      } else if (sec.role === 'hush') {
        const pushTick = barTicks - Math.floor(PPQ / 2);
        const pushDur = trimToVacuum(secStartTick + pushTick, Math.floor(PPQ / 2), tempoSeg, vacStart);
        // Carry the dominant's leading tone through the pickup and resolve at the drop.
        if (pushDur > 0) braamNotes.push({ t: pushTick, d: pushDur, p: { midi: tonicLow - 1 }, v: 88, art: 'legato' });
        const rDur = trimToVacuum(secStartTick + PPQ, PPQ * 2, tempoSeg, vacStart);
        if (rDur > 0) ringNotes.push({ t: PPQ, d: rDur, p: { midi: degreeToMidi(key.tonicPc, key.mode, 4, 5) }, v: 64, art: 'legato' });
      } else if (sec.role === 'drop') {
        braamNotes.push({ t: 0, d: Math.min(sec.bars * barTicks, barTicks - 120), p: { midi: tonicLow }, v: 108, art: 'accent' });
        ringNotes.push({ t: 0, d: PPQ * 2, p: { midi: degreeToMidi(key.tonicPc, key.mode, 0, 5) }, v: 96, art: 'accent' });
        ringNotes.push({ t: Math.floor(barTicks / 2), d: PPQ * 2, p: { midi: degreeToMidi(key.tonicPc, key.mode, 4, 5) }, v: 78, art: 'legato' });
      } else if (sec.role === 'outro') {
        braamNotes.push({ t: 0, d: Math.floor(barTicks * 0.55), p: { midi: fifthLow }, v: 68, art: 'legato' });
        ringNotes.push({ t: 0, d: Math.floor(barTicks * 0.6), p: { midi: degreeToMidi(key.tonicPc, key.mode, 0, 5) }, v: 64, art: 'legato' });
      }
      pushSec(sec, braamNotes, ringNotes);
      continue;
    }

    if (cartridge.id === 'S-B1') {
      const leadNotes: NoteEvent[] = [];
      const ringNotes: NoteEvent[] = [];
      if (sec.role === 'theme' && sec.bars >= 2) {
        for (let p = 0; p < Math.floor(sec.bars / 2); p++) {
          for (const n of buildBurinSentenceNotes(bundle, chords, key, secStartTick + p * 2 * barTicks, barTicks, sync.spq, 0, usePocket, 0)) {
            leadNotes.push({ ...n, t: n.t + p * 2 * barTicks });
          }
        }
      } else if (sec.role === 'build') {
        const halfBar = Math.floor(barTicks / 2);
        const frag = bundle.barA.slice(0, 2);
        for (let k = 0; k < 2; k++) {
          const ch = findChordAt(chords, secStartTick + k * halfBar);
          for (const fn of frag) {
            const t = k * halfBar + (fn.t % halfBar);
            leadNotes.push({ t, d: Math.min(fn.d, halfBar - (t - k * halfBar)), p: { midi: nearestChordTone(getMidi(fn) + k * 2, ch, key, 60, 82) }, v: clamp(fn.v + 4, 56, 98), art: 'legato' });
          }
        }
      } else if (sec.role === 'hush') {
        for (const fn of bundle.barA.filter((n) => n.t < Math.floor(barTicks / 2)).slice(0, 2)) {
          const d = trimToVacuum(secStartTick + fn.t, fn.d, tempoSeg, vacStart);
          if (d > 0) leadNotes.push({ ...fn, d, v: clamp(fn.v - 16, 48, 76), art: 'legato' });
        }
        const pt = Math.floor(barTicks * 0.75);
        const pd = trimToVacuum(secStartTick + pt, Math.floor(PPQ / 2), tempoSeg, vacStart);
        if (pd > 0) leadNotes.push({ t: pt, d: pd, p: { midi: nearestChordTone(degreeToMidi(key.tonicPc, key.mode, 4, 4), findChordAt(chords, secStartTick + pt), key, 60, 80) }, v: 68, art: 'legato' });
      } else if (sec.role === 'drop') {
        const maxTick = sec.bars * barTicks;
        for (const n of buildBurinSentenceNotes(bundle, chords, key, secStartTick, barTicks, sync.spq, 12, usePocket, 10)) {
          if (n.t < maxTick) leadNotes.push({ ...n, d: Math.min(n.d, maxTick - n.t) });
        }
        if (sec.startBar - lastRingAbsBar >= 2) {
          ringNotes.push({ t: 0, d: Math.min(maxTick, PPQ * 3), p: { midi: degreeToMidi(key.tonicPc, key.mode, 0, 5) }, v: 102, art: 'accent' });
          lastRingAbsBar = sec.startBar;
        }
      } else if (sec.role === 'outro') {
        leadNotes.push({ t: 0, d: Math.floor(barTicks * 0.65), p: { midi: degreeToMidi(key.tonicPc, key.mode, 0, 4) }, v: 64, art: 'legato' });
      } else {
        for (const n of bundle.barA) leadNotes.push({ ...n, v: clamp(n.v - 10, 48, 86) });
      }
      pushSec(sec, leadNotes, ringNotes);
      continue;
    }

    // Shared v2 A / A' / A / B phrasing engine for `S-A1`, `S-C1`, `S-F1` (§4.4).
    let leadNotes: NoteEvent[] = [];
    const supNotes: NoteEvent[] = [];

    if (sec.role === 'intro') {
      for (let b = 0; b < sec.bars; b++) {
        for (const n of bundle.barA.slice(0, 3)) {
          const midi = cartridge.id === 'S-C1' ? clamp(getMidi(n) + 12, 72, 88) : getMidi(n);
          leadNotes.push({ ...n, t: b * barTicks + n.t, p: { midi }, v: clamp(n.v - 14, 48, 84), art: 'legato' });
        }
      }
    } else if (sec.role === 'theme') {
      for (let b = 0; b < sec.bars; b++) {
        if (cartridge.id === 'S-C1' && b % 2 === 1) continue; // Chimes bars 1 & 3; bass fills bars 2 & 4
        const slot =
          cartridge.id === 'S-C1'
            ? b % 4 === 2
              ? 'ap'
              : 'a'
            : sec.bars === 3
              ? b === 0
                ? 'a'
                : b === 1
                  ? 'ap'
                  : 'b'
              : b % 4 === 1
                ? 'ap'
                : b % 4 === 3
                  ? 'b'
                  : 'a';
        const src = slot === 'a' ? bundle.barA : slot === 'ap' ? bundle.barAPrime : bundle.barB;
        const barCh = findChordAt(chords, secStartTick + b * barTicks);
        for (const n of src) {
          const baseM = cartridge.id === 'S-C1' ? clamp(getMidi(n) + 12, 72, 88) : getMidi(n);
          const midi =
            cartridge.id === 'S-C1' && b % 4 === 2
              ? nearestChordTone(baseM, barCh, key, 72, 88)
              : baseM;
          leadNotes.push({ ...n, t: b * barTicks + n.t, p: { midi } });
        }
      }
      // §4.1 #8 Bar-line anticipation push written with explicit midi inside previous section.
      if (nextSec && nextSec.role === 'build' && cartridge.id !== 'S-C1') {
        const pushTick = sec.bars * barTicks - Math.floor(PPQ / 2);
        const pushMidi = nearestChordTone(degreeToMidi(key.tonicPc, key.mode, 3, 4), findChordAt(chords, secStartTick + sec.bars * barTicks), key, 60, 80);
        leadNotes = leadNotes.filter((n) => n.t < pushTick).map((n) => (n.t + n.d > pushTick ? { ...n, d: Math.max(120, pushTick - n.t) } : n));
        leadNotes.push({ t: pushTick, d: Math.floor(PPQ / 2), p: { midi: pushMidi }, v: 84, art: 'accent' });
      }
    } else if (sec.role === 'build') {
      const halfBar = Math.floor(barTicks / 2);
      const frag = bundle.barA.filter((n) => n.t < halfBar).slice(0, 2);
      for (let b = 0; b < sec.bars; b++) {
        for (let k = 0; k < 2; k++) {
          const baseT = b * barTicks + k * halfBar;
          const ch = findChordAt(chords, secStartTick + baseT);
          for (const fn of frag) {
            const octUp = cartridge.id === 'S-C1' ? 12 : 0;
            leadNotes.push({ t: baseT + fn.t, d: Math.min(fn.d, halfBar - fn.t - 60), p: { midi: nearestChordTone(getMidi(fn) + octUp + k * 2, ch, key, 60 + octUp, 82 + octUp) }, v: clamp(fn.v + 4 + k * 4, 56, 102), art: k === 1 ? 'accent' : 'legato' });
          }
        }
      }
    } else if (sec.role === 'hush') {
      const octUp = cartridge.id === 'S-C1' ? 12 : 0;
      for (const fn of bundle.barA.filter((n) => n.t < Math.floor(barTicks / 2)).slice(0, 2)) {
        const d = trimToVacuum(secStartTick + fn.t, fn.d, tempoSeg, vacStart);
        if (d > 0) leadNotes.push({ ...fn, d, p: { midi: clamp(getMidi(fn) + octUp, 60, 88) }, v: clamp(fn.v - 18, 48, 74), art: 'legato' });
      }
      const pt = Math.floor(barTicks * 0.75);
      const pd = trimToVacuum(secStartTick + pt, Math.floor(PPQ / 2), tempoSeg, vacStart);
      if (pd > 0) leadNotes.push({ t: pt, d: pd, p: { midi: nearestChordTone(degreeToMidi(key.tonicPc, key.mode, 4, 4) + octUp, findChordAt(chords, secStartTick + pt), key, 60 + octUp, 82 + octUp) }, v: 74, art: 'legato' });
    } else if (sec.role === 'drop') {
      // §4.1 #7 Drop restates theme rhythm cleanly (no `p_hook_build` bug!).
      for (let b = 0; b < sec.bars; b++) {
        if (cartridge.id === 'S-C1' && b % 2 === 1) continue;
        const src = b === 0 ? bundle.barA : b === sec.bars - 1 && sec.bars >= 2 ? bundle.barB : b % 2 === 1 ? bundle.barAPrime : bundle.barA;
        for (const n of src) {
          const midi = cartridge.id === 'S-A1' || cartridge.id === 'S-C1' ? clamp(getMidi(n) + 12, 60, 88) : getMidi(n);
          leadNotes.push({ ...n, t: b * barTicks + n.t, p: { midi }, v: clamp(n.v + 12, 64, Math.min(116, globalCap)), art: n.t === 0 ? 'accent' : n.art });
        }
      }
      if (supId && cartridge.id !== 'S-F1') {
        for (let b = 0; b < sec.bars; b++) {
          supNotes.push({ t: b * barTicks, d: Math.min(barTicks, PPQ * 2), p: { midi: degreeToMidi(key.tonicPc, key.mode, b === 0 ? 0 : 4, 5) }, v: b === 0 ? 104 : 88, art: b === 0 ? 'accent' : 'legato' });
        }
      }
    } else if (sec.role === 'outro') {
      leadNotes.push({ t: 0, d: Math.floor(barTicks * 0.65), p: { midi: degreeToMidi(key.tonicPc, key.mode, 0, 4) }, v: 66, art: 'legato' });
      if (supId) {
        const tSup = cartridge.id === 'S-F1' ? Math.floor(barTicks * 0.75) : 0;
        if (tSup < barTicks - 240) supNotes.push({ t: tSup, d: Math.min(PPQ, barTicks - tSup), p: { midi: degreeToMidi(key.tonicPc, key.mode, 0, 5) }, v: 62, art: 'legato' });
      }
    }

    if (cartridge.id === 'S-F1' && leadNotes.length > 0) {
      leadNotes = applyGildedMetricContourArticulation(leadNotes, barTicks);
      if (supId && (sec.role === 'theme' || sec.role === 'build' || sec.role === 'drop')) {
        supNotes.push(...buildGildedRestAnsweringBrass(leadNotes, secStartTick, sec.bars, barTicks, chords, key, sec.role === 'drop' ? 96 : 80));
      }
    }
    pushSec(sec, leadNotes, supNotes);
  }

  return { patterns, sectionOrders };
}

/** Full `composerVersion: '0.2.0'` deterministic Score orchestrator called from `compose/index.ts`. */
export function composeScoreV2(ctx: ComposeScoreV2Context): ComposeScoreV2Output {
  const { arc, cartridge, visualIds, primaryVisual, totalFrames, seed, salt, anchors, locks, forcedKey, meterNum, meterDen, barTicks, sync, plannedSections, usePocket } = ctx;
  const rhythm = getCartridgeRhythmV2(cartridge.id);
  const tempoSeg: TempoSeg = { tick: 0, sample: 0, spq: sync.spq };

  const transCart = cartridge.useEighthNoteVacuum
    ? { ...cartridge, heroChain: { ...cartridge.heroChain, vacuumFrames: Math.min(11, computeEighthNoteVacuumFrames(sync.spq)) } }
    : cartridge;
  const transitions = buildTransitions({
    cartridge: transCart,
    sections: plannedSections,
    tempoSeg,
    totalFrames,
    totalBars: sync.totalBars,
    barTicks,
    dropBar: sync.dropBar,
    dropTick: sync.dropTick,
    dropSample: sync.dropSample,
    seed,
    salt,
  });

  const vacCue = transitions.cues.find((c) => c.kind === 'vacuum');
  const vacuumFrames = vacCue && vacCue.kind === 'vacuum' ? vacCue.frames : transCart.heroChain.vacuumFrames;
  const vacuumStartSample = Math.max(0, sync.dropSample - vacuumFrames * SAMPLES_PER_FRAME);

  const accentMode = !forcedKey ? cartridge.visualAccentModes?.[primaryVisual] : undefined;
  const harmonyCart = accentMode && cartridge.progressions.some((p) => p.mode === accentMode)
    ? { ...cartridge, progressions: cartridge.progressions.filter((p) => p.mode === accentMode) }
    : cartridge;
  const baseHarmony = planHarmony({
    cartridge: harmonyCart,
    sections: plannedSections,
    totalBars: sync.totalBars,
    dropBar: sync.dropBar,
    barTicks,
    seed,
    salt,
    forcedKey,
  });

  const v2Chords = buildV2HarmonyChords(baseHarmony.chords, plannedSections, baseHarmony.key, rhythm, barTicks);
  const voicingOpts = { aliveHush: true, tempoSeg, vacuumStartSample, velocityCap: rhythm.globalVelocityCap ?? 110 };
  const voicing: VoicingResult = cartridge.id === 'S-B1'
    ? voiceChords(v2Chords, plannedSections, barTicks, voicingOpts)
    : viterbiVoiceChordsForSections(v2Chords, plannedSections, barTicks, undefined, voicingOpts);

  const hookBundle = generateHookV2({ cartridge, key: baseHarmony.key, chords: voicing.voicedChords, barTicks, spq: sync.spq, seed, salt, maxOnsetsPerSec: 4 });
  const leadAndSupport = buildV2LeadAndSupport(ctx, rhythm, voicing.voicedChords, baseHarmony.key, hookBundle, tempoSeg, vacuumStartSample);
  const drums = generateGrooveDrumsV2({ cartridge, rhythm, sections: plannedSections, barTicks, tempoSeg, vacuumStartSample, dropSample: sync.dropSample, spq: sync.spq, seed, salt, usePocket });
  const bass = generateBassLockV2({ cartridgeId: cartridge.id, rhythm, chords: voicing.voicedChords, sections: plannedSections, key: baseHarmony.key, barTicks, tempoSeg, vacuumStartSample, kickStepsByAbsBar: drums.kickStepsByAbsBar, snareStepsByAbsBar: drums.snareStepsByAbsBar, seed, salt });
  const ostinato = generateOstinatoV2({ cartridgeId: cartridge.id, rhythm, chords: voicing.voicedChords, sections: plannedSections, key: baseHarmony.key, barTicks, tempoSeg, vacuumStartSample, usePocket });

  const voiceTracks: Track[] = cartridge.voiceTracks.map((vt): Track => {
    const instrument = vt.id === 'bass' ? rhythm.bassInstrument : vt.id === cartridge.leadTrackId && rhythm.leadInstrument ? rhythm.leadInstrument : vt.instrument;
    return {
      id: vt.id,
      role: vt.role,
      mixRole: vt.mixRole,
      instrument,
      bus: vt.bus,
      gainCdB: vt.gainCdB,
      swingPct: 0,
      pocketUs: usePocket ? (rhythm.pocketUsByTrack[vt.id] ?? 0) : 0,
      sigmaUs: vt.mixRole === 'bass' ? Math.min(vt.sigmaUs, 1000) : Math.min(vt.sigmaUs, 1800),
      ...(vt.ostinato !== undefined ? { ostinato: vt.ostinato } : {}),
    };
  });

  const tracks: Track[] = [...voiceTracks, ...ostinato.tracks, ...drums.tracks];
  const sections: Section[] = plannedSections.map((ps): Section => ({
    id: ps.id,
    role: ps.role,
    startBar: ps.startBar,
    bars: ps.bars,
    energy: ps.energy,
    order: [
      ...(leadAndSupport.sectionOrders[ps.id] ?? []),
      ...(voicing.sectionOrders[ps.id] ?? []),
      ...(bass.sectionOrders[ps.id] ?? []),
      ...(ostinato.sectionOrders[ps.id] ?? []),
      ...(drums.sectionOrders[ps.id] ?? []),
    ],
  }));

  const patterns = enforceV2VelocityCaps(
    [...leadAndSupport.patterns, ...voicing.patterns, ...bass.patterns, ...ostinato.patterns, ...drums.patterns],
    sections,
    barTicks,
    { globalVelocityCap: rhythm.globalVelocityCap, maxAdjacentSectionVelDelta: rhythm.maxAdjacentSectionVelDelta },
  );

  const score: Score = {
    schema: 'sakugra.score/1',
    id: `${cartridge.id.toLowerCase()}-${seed}-${toHex8(detHashStringU32(salt, seed >>> 0))}`,
    seed,
    salt,
    composerVersion: COMPOSER_VERSION_V2,
    clock: { sampleRate: 48000, fps: 60, ppq: 960, totalFrames },
    tempo: [tempoSeg],
    meter: [{ tick: 0, num: meterNum, den: meterDen }],
    key: baseHarmony.key,
    brief: { arc, heroes: [...cartridge.defaultHeroVaultIds], climaxTick: sync.dropTick },
    sonic: { cartridge: cartridge.id, visual: [...visualIds] },
    tension: transitions.tension,
    anchors: [...anchors],
    song: { sections, patterns, tracks, chords: voicing.voicedChords, automation: transitions.automation, cues: transitions.cues },
    takes: [],
    locks: [...locks],
    authorship: 'rule_engine',
  };

  const validationErrors = validateScore(score);
  if (validationErrors.length > 0) {
    throw new Error(`composeScoreV2: generated invalid Score: ${validationErrors.join('; ')}`);
  }
  return { score, scoreSha256: sha256Hex(utf8(canonicalJson(score))), sync };
}
