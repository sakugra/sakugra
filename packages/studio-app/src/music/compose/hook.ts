/**
 * 64-Candidate Generate-and-Test Melodic Hook Generator (`compose/hook.ts`).
 *
 * Generates 64 deterministic 2-bar felt-piano melodic hook candidates strictly keyed via
 * `deriveMusicSeed`, evaluates each on 5 musicality criteria (contour arc, stepwise vs leap
 * balance, rhythmic variety, cadence resolution, and range), picks the top candidate
 * deterministically, and derives section-adapted felt-piano & armillary-ring patterns.
 */
import {
  PPQ,
  SAMPLE_RATE,
  Xoshiro128,
  clamp,
  deriveMusicSeed,
  type ChordEvent,
  type NoteArticulation,
  type NoteEvent,
  type Pattern,
  type ScoreKey,
  type SectionOrderEntry,
  type Tick,
} from '@sakugra/contracts';
import type { AuthoredSonicCartridge, BellAccentPattern, MotifArchetype } from '../cartridges/burinFelt.ts';
import type { PlannedSection } from './form.ts';
import { chordIntervalsForQuality, degreeToMidi, snapMidiToScale } from './harmony.ts';

export const HOOK_CANDIDATE_COUNT = 64 as const;

const HOOK_MIN_MIDI = 58; // Bb3
const HOOK_MAX_MIDI = 82; // Bb5

export interface HookScoreBreakdown {
  readonly contour: number;
  readonly intervalBalance: number;
  readonly rhythmVariety: number;
  readonly cadence: number;
  readonly range: number;
  readonly total: number;
}

export interface HookCandidate {
  readonly index: number;
  readonly archetypeId: string;
  readonly notes: readonly NoteEvent[];
  readonly fingerprint: string;
  readonly score: HookScoreBreakdown;
}

export interface HookPlanInput {
  readonly cartridge: AuthoredSonicCartridge;
  readonly sections: readonly PlannedSection[];
  readonly key: ScoreKey;
  readonly barTicks: Tick;
  readonly seed: number;
  readonly salt: string;
}

export interface HookPlanResult {
  readonly winner: HookCandidate;
  readonly candidates: readonly HookCandidate[];
  readonly patterns: readonly Pattern[];
  readonly sectionOrders: Readonly<Record<string, readonly SectionOrderEntry[]>>;
}

function getNoteMidi(n: NoteEvent): number {
  return 'midi' in n.p ? n.p.midi : 60;
}

/**
 * Compute an exact transposition-invariant melodic interval + rhythm ratio fingerprint
 * for salt-diversity verification and similarity checks.
 */
export function hookIntervalFingerprint(notes: readonly NoteEvent[]): string {
  if (notes.length < 2) return '';
  const parts: string[] = [];
  for (let i = 1; i < notes.length; i++) {
    const dp = getNoteMidi(notes[i]) - getNoteMidi(notes[i - 1]);
    const ioi = notes[i].t - notes[i - 1].t;
    const prevIoi = i >= 2 ? notes[i - 1].t - notes[i - 2].t : notes[0].d;
    const ratioQ = prevIoi > 0 ? Math.round((ioi * 4) / prevIoi) : 4;
    parts.push(`${dp >= 0 ? '+' : ''}${dp}:${ratioQ}`);
  }
  return parts.join('|');
}

function clampHookMidi(midi: number, key: ScoreKey): number {
  let m = midi;
  while (m < HOOK_MIN_MIDI) m += 12;
  while (m > HOOK_MAX_MIDI) m -= 12;
  return snapMidiToScale(m, key.tonicPc, key.mode);
}

/** Generate one 2-bar melodic hook candidate from a seeded PRNG and cartridge archetype. */
function generateSingleCandidate(
  index: number,
  archetype: MotifArchetype,
  key: ScoreKey,
  barTicks: Tick,
  rng: Xoshiro128,
): HookCandidate {
  const twoBarTicks = 2 * barTicks;
  const eighth = Math.max(1, Math.floor(barTicks / 8));
  const totalSlots = Math.max(8, Math.floor(twoBarTicks / eighth));

  // Build 8..11 distinct sorted onset slots across the 2-bar span, keeping slot 0 anchored
  // and a natural breath between sub-phrases.
  const targetNotes = 8 + rng.nextInt(4); // 8, 9, 10, or 11 notes
  const slotSet = new Set<number>([0]);

  // Seed with perturbed archetype rhythm slots first.
  for (let i = 0; i < archetype.rhythmSlots.length; i++) {
    const baseSlot = archetype.rhythmSlots[i];
    const jitter = rng.nextInt(3) - 1; // -1, 0, +1 eighth slot
    const cand = Math.max(0, Math.min(totalSlots - 2, baseSlot + jitter));
    if (slotSet.size < targetNotes) {
      slotSet.add(cand);
    }
  }

  // Ensure a strong final cadence anchor near the end of bar 2 (slot 12..14 for 4/4).
  const cadenceSlot = Math.max(totalSlots - 4, Math.min(totalSlots - 2, totalSlots - 4 + rng.nextInt(3)));
  slotSet.add(cadenceSlot);

  // Fill remaining onset slots deterministically, preserving rhythmic breathing space.
  let guard = 0;
  while (slotSet.size < targetNotes && guard < 48) {
    guard += 1;
    const s = 1 + rng.nextInt(totalSlots - 2);
    // Avoid wall-to-wall 8th runs across the entire middle breath (slot 7).
    if (s === Math.floor(totalSlots / 2) - 1 && slotSet.has(s - 1) && slotSet.has(s + 1)) {
      continue;
    }
    slotSet.add(s);
  }

  const slots = Array.from(slotSet).sort((a, b) => a - b);
  while (slots.length > targetNotes) {
    // Drop an interior slot (keep slot 0 and final cadence slot).
    const dropIdx = 1 + rng.nextInt(slots.length - 2);
    slots.splice(dropIdx, 1);
  }

  // Starting degree: bias toward chord tones (0, 2, 4) with occasional 5th or 6th pickup.
  const startDegrees = [0, 2, 4, 0, 2, 4, 1, 5];
  const baseDeg = startDegrees[rng.nextInt(startDegrees.length)];
  const baseOctave = 4;
  const invert = rng.nextInt(5) === 0 ? -1 : 1;

  // Walk through onset slots guided by contour archetype + seeded step/leap decisions.
  const degrees: number[] = [];
  let curDeg = baseDeg;

  for (let i = 0; i < slots.length; i++) {
    if (i === 0) {
      degrees.push(curDeg);
      continue;
    }

    const isLast = i === slots.length - 1;
    if (isLast) {
      // Cadential resolution onto tonic (0), third (2), or fifth (4) near current register.
      const targets = [0, 2, 4, 0, 7];
      const goalClass = targets[rng.nextInt(targets.length)];
      let bestDeg = goalClass;
      let bestDist = 99;
      for (let oct = -7; oct <= 14; oct += 7) {
        const d = goalClass + oct;
        const dist = Math.abs(d - curDeg);
        if (dist > 0 && dist <= 3 && dist < bestDist) {
          bestDist = dist;
          bestDeg = d;
        }
      }
      curDeg = bestDeg;
      degrees.push(curDeg);
      continue;
    }

    // Interpolate archetype contour target at normalized phrase position.
    const posIdx = Math.min(
      archetype.contourSteps.length - 1,
      Math.floor((i * archetype.contourSteps.length) / slots.length),
    );
    const contourTarget = baseDeg + invert * archetype.contourSteps[posIdx];
    const diff = contourTarget - curDeg;

    // Choose interval step: ~65% stepwise (+/-1, +/-2), ~25% expressive leap (+/-3, +/-4), ~10% repeat.
    const roll = rng.nextInt(100);
    let step: number;
    if (roll < 10) {
      step = 0;
    } else if (roll < 72) {
      const dir = diff > 0 ? 1 : diff < 0 ? -1 : rng.nextInt(2) === 0 ? 1 : -1;
      const mag = rng.nextInt(10) < 7 ? 1 : 2;
      // Occasional contrary ornament for freshness across salts.
      step = rng.nextInt(5) === 0 ? -dir * mag : dir * mag;
    } else {
      const dir = diff >= 0 ? 1 : -1;
      const mag = rng.nextInt(2) === 0 ? 3 : 4;
      step = dir * mag;
    }

    // Apply gap-fill tendency if previous interval was a leap (>= 3 degrees).
    if (i >= 2) {
      const prevStep = degrees[i - 1] - degrees[i - 2];
      if (Math.abs(prevStep) >= 3 && Math.sign(step) === Math.sign(prevStep)) {
        step = prevStep > 0 ? -1 : 1;
      }
    }

    // Prevent > 2 consecutive identical degrees.
    if (i >= 2 && step === 0 && degrees[i - 1] === degrees[i - 2]) {
      step = diff >= 0 ? 1 : -1;
    }

    curDeg = Math.max(-2, Math.min(11, curDeg + step));
    degrees.push(curDeg);
  }

  // Convert slots + scale degrees into integer NoteEvents.
  const notes: NoteEvent[] = [];
  for (let i = 0; i < slots.length; i++) {
    const startTick = slots[i] * eighth;
    const nextTick = i + 1 < slots.length ? slots[i + 1] * eighth : twoBarTicks;
    const gap = Math.max(eighth, nextTick - startTick);
    const isLast = i === slots.length - 1;
    // Slight breathing trim on longer notes; sustain final cadence tone.
    const dur = isLast
      ? Math.max(eighth, twoBarTicks - startTick)
      : gap > 2 * eighth
        ? gap - Math.floor(eighth / 2)
        : gap;

    const rawMidi = degreeToMidi(key.tonicPc, key.mode, degrees[i], baseOctave);
    const midi = clampHookMidi(rawMidi, key);

    const onDownbeat = slots[i] % 8 === 0;
    const onBeat = slots[i] % 2 === 0;
    const baseVel = onDownbeat ? 94 : onBeat ? 84 : 74;
    const velJitter = rng.nextInt(9) - 4;
    const v = Math.max(60, Math.min(108, baseVel + velJitter));

    let art: NoteArticulation | undefined;
    if (onDownbeat) art = 'accent';
    else if (dur >= 2 * eighth) art = 'legato';
    else if (rng.nextInt(5) === 0) art = 'staccato';

    notes.push({
      t: startTick,
      d: Math.max(Math.floor(PPQ / 4), dur),
      p: { midi },
      v,
      art,
    });
  }

  const score = scoreHookCandidate(notes, key, twoBarTicks);
  const fingerprint = hookIntervalFingerprint(notes);

  return {
    index,
    archetypeId: archetype.id,
    notes,
    fingerprint,
    score,
  };
}

/**
 * Deterministic 5-axis musicality scorer (0..1000 total):
 *  1. Contour arc (0..250): clear peak in 45%..80% window + clean start/settle.
 *  2. Stepwise vs leap balance (0..250): ~55..75% stepwise + 1..3 expressive leaps + gap-fill.
 *  3. Rhythmic variety (0..200): multiple IOI lengths + phrase breath + <= 3.5 onsets/sec.
 *  4. Cadence resolution (0..150): ends on tonic/3rd/5th approached by step.
 *  5. Range (0..150): vocal/chamber ambitus of 7..14 semitones.
 */
export interface ScoreHookV2Options {
  /** Rational samples-per-quarter `[num, den]` for exact hard `<= maxOnsetsPerSec` rejection. */
  readonly spq: readonly [number, number];
  /** Hard onset ceiling per 1.0 s window (default `4`). */
  readonly maxOnsetsPerSec?: number;
  /** Active chord progression for strong-beat & long-note chord-tone verification. */
  readonly chords?: readonly ChordEvent[];
  /** Bar length in ticks (default `4 * PPQ`). */
  readonly barTicks?: Tick;
  /** Require at least one rest `>= 480` ticks per bar pair (default `true`). */
  readonly requireRest480?: boolean;
}

/** Return max onset count in any sliding 1.0 s window (with +2% margin and wraparound). */
export function maxOnsetsInOneSecondWindow(
  notes: readonly NoteEvent[],
  spanTicks: Tick,
  spq: readonly [number, number],
): number {
  if (notes.length === 0 || spanTicks <= 0) return 0;
  const oneSecTicks = Math.ceil((SAMPLE_RATE * 1.02 * PPQ * spq[1]) / spq[0]);
  const times = notes.map((n) => n.t).sort((a, b) => a - b);
  const uniqueTimes: number[] = [];
  for (let i = 0; i < times.length; i++) {
    if (uniqueTimes.length === 0 || times[i] !== uniqueTimes[uniqueTimes.length - 1]) {
      uniqueTimes.push(times[i]);
    }
  }
  const doubled = [...uniqueTimes, ...uniqueTimes.map((t) => t + spanTicks)];
  let left = 0;
  let maxCount = 0;
  for (let right = 0; right < doubled.length; right++) {
    while (doubled[right] - doubled[left] >= oneSecTicks) {
      left++;
    }
    const cnt = right - left + 1;
    if (cnt > maxCount) maxCount = cnt;
  }
  return maxCount;
}

function findChordForHookTick(chords: readonly ChordEvent[], tick: Tick): ChordEvent | null {
  if (chords.length === 0) return null;
  let fallback: ChordEvent | null = null;
  for (let i = 0; i < chords.length; i++) {
    const c = chords[i];
    if (c.tick <= tick && tick < c.tick + c.durationTicks) return c;
    if (c.tick <= tick) fallback = c;
  }
  return fallback ?? chords[0];
}

function chordPitchClasses(chord: ChordEvent): Set<number> {
  const ivs = chordIntervalsForQuality(chord.quality);
  const set = new Set<number>();
  for (let i = 0; i < ivs.length; i++) {
    set.add(((chord.rootPc + ivs[i]) % 12 + 12) % 12);
  }
  return set;
}

function snapMidiToChordTone(midi: number, chord: ChordEvent | null, key: ScoreKey): number {
  if (!chord) return clampHookMidi(midi, key);
  const pcs = chordPitchClasses(chord);
  let best = midi;
  let bestDist = 99;
  for (let m = HOOK_MIN_MIDI; m <= HOOK_MAX_MIDI; m++) {
    if (!pcs.has(m % 12)) continue;
    const d = Math.abs(m - midi);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

export function scoreHookCandidate(
  notes: readonly NoteEvent[],
  key: ScoreKey,
  twoBarTicks: Tick,
  v2Opts?: ScoreHookV2Options,
): HookScoreBreakdown {
  if (notes.length < 4) {
    return { contour: 0, intervalBalance: 0, rhythmVariety: 0, cadence: 0, range: 0, total: 0 };
  }

  // V2 hard onset-rate rejection inside scoring (zero post-hoc note deletion!).
  if (v2Opts) {
    const cap = v2Opts.maxOnsetsPerSec ?? 4;
    if (maxOnsetsInOneSecondWindow(notes, twoBarTicks, v2Opts.spq) > cap) {
      return { contour: 0, intervalBalance: 0, rhythmVariety: 0, cadence: 0, range: 0, total: 0 };
    }
  }

  const midis = notes.map(getNoteMidi);
  let minM = midis[0];
  let maxM = midis[0];
  let apexIdx = 0;
  for (let i = 0; i < midis.length; i++) {
    if (midis[i] < minM) minM = midis[i];
    if (midis[i] > maxM) {
      maxM = midis[i];
      apexIdx = i;
    }
  }

  // 1. Contour arc (0..250)
  const apexPos = (notes[apexIdx].t * 1000) / Math.max(1, twoBarTicks);
  let contour = 90;
  if (apexPos >= 450 && apexPos <= 820) contour += 90;
  else if (apexPos >= 300 && apexPos <= 900) contour += 45;
  // Reward unique apex (climactic note only hit once or twice).
  let apexCount = 0;
  for (let i = 0; i < midis.length; i++) {
    if (midis[i] === maxM) apexCount += 1;
  }
  if (apexCount === 1) contour += 45;
  else if (apexCount === 2) contour += 25;
  // Reward settling below apex at phrase close.
  if (midis[midis.length - 1] < maxM) contour += 25;
  contour = Math.min(250, contour);

  // 2. Stepwise vs leap balance (0..250)
  let steps = 0;
  let goodLeaps = 0;
  let hugeLeaps = 0;
  let repeats = 0;
  let gapFills = 0;
  const nIntervals = midis.length - 1;
  for (let i = 1; i < midis.length; i++) {
    const diff = midis[i] - midis[i - 1];
    const ad = Math.abs(diff);
    if (ad === 0) repeats += 1;
    else if (ad <= 2) steps += 1;
    else if (ad <= 7) goodLeaps += 1;
    else if (ad <= 9) goodLeaps += 0.5;
    else hugeLeaps += 1;

    if (i >= 2) {
      const prevDiff = midis[i - 1] - midis[i - 2];
      if (Math.abs(prevDiff) >= 3 && Math.abs(diff) <= 2 && diff !== 0 && Math.sign(diff) !== Math.sign(prevDiff)) {
        gapFills += 1;
      }
    }
  }
  const stepRatio = steps / Math.max(1, nIntervals);
  let intervalBalance = 80;
  if (stepRatio >= 0.5 && stepRatio <= 0.78) intervalBalance += 90;
  else if (stepRatio >= 0.35 && stepRatio <= 0.88) intervalBalance += 45;
  if (goodLeaps >= 1 && goodLeaps <= 3.5) intervalBalance += 45;
  intervalBalance += Math.min(35, gapFills * 18);
  intervalBalance -= hugeLeaps * 40;
  if (repeats > 2) intervalBalance -= (repeats - 2) * 25;
  intervalBalance = Math.max(0, Math.min(250, intervalBalance));

  // 3. Rhythmic variety (0..200)
  const ioiSet = new Set<number>();
  let maxGap = 0;
  for (let i = 1; i < notes.length; i++) {
    const ioi = notes[i].t - notes[i - 1].t;
    ioiSet.add(ioi);
    if (ioi > maxGap) maxGap = ioi;
  }
  let rhythmVariety = 50;
  rhythmVariety += Math.min(90, ioiSet.size * 28);
  // Reward a real breath/hold of at least a quarter note inside the phrase.
  if (maxGap >= PPQ) rhythmVariety += 40;
  if (notes.length >= 8 && notes.length <= 11) rhythmVariety += 20;
  rhythmVariety = Math.max(0, Math.min(200, rhythmVariety));

  // 4. Cadence resolution (0..150)
  const lastMidi = midis[midis.length - 1];
  const prevMidi = midis[midis.length - 2];
  const lastRelPc = ((lastMidi - key.tonicPc) % 12 + 12) % 12;
  let cadence = 20;
  if (lastRelPc === 0) cadence += 90; // Tonic
  else if (lastRelPc === 7) cadence += 70; // Fifth
  else if (lastRelPc === 3 || lastRelPc === 4) cadence += 55; // Third
  const approachStep = Math.abs(lastMidi - prevMidi);
  if (approachStep >= 1 && approachStep <= 2) cadence += 40;
  else if (approachStep <= 4) cadence += 20;
  cadence = Math.min(150, cadence);

  // 5. Range (0..150)
  const ambitus = maxM - minM;
  let range = 40;
  if (ambitus >= 7 && ambitus <= 14) range = 150;
  else if (ambitus >= 5 && ambitus <= 17) range = 105;
  else if (ambitus >= 3 && ambitus <= 20) range = 60;

  // V2 musicality refinements (rest >= 480 ticks, 2..3 off-beat accents, chord-tone alignment).
  if (v2Opts) {
    let maxRest = notes[0].t;
    for (let i = 1; i < notes.length; i++) {
      const rest = notes[i].t - (notes[i - 1].t + notes[i - 1].d);
      if (rest > maxRest) maxRest = rest;
    }
    const tailRest = twoBarTicks - (notes[notes.length - 1].t + notes[notes.length - 1].d);
    if (tailRest > maxRest) maxRest = tailRest;
    if ((v2Opts.requireRest480 ?? true) && maxRest < 480) {
      return { contour: 0, intervalBalance: 0, rhythmVariety: 0, cadence: 0, range: 0, total: 0 };
    }

    let offbeatCount = 0;
    for (let i = 0; i < notes.length; i++) {
      if (notes[i].t % PPQ !== 0) offbeatCount += 1;
    }
    if (offbeatCount >= 2 && offbeatCount <= 3) {
      rhythmVariety = Math.min(200, rhythmVariety + 45);
    } else if (offbeatCount === 0 || offbeatCount > 5) {
      rhythmVariety = Math.max(0, rhythmVariety - 60);
    }

    if (v2Opts.chords && v2Opts.chords.length > 0) {
      let chordAdj = 0;
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        const isStrongOrLong = n.t % (2 * PPQ) === 0 || n.d >= PPQ;
        if (!isStrongOrLong) continue;
        const ch = findChordForHookTick(v2Opts.chords, n.t);
        if (!ch) continue;
        const pcs = chordPitchClasses(ch);
        if (pcs.has(getNoteMidi(n) % 12)) chordAdj += 15;
        else chordAdj -= 40;
      }
      cadence = clamp(cadence + Math.min(45, chordAdj), 0, 150);
    }
  }

  const total = contour + intervalBalance + rhythmVariety + cadence + range;
  return { contour, intervalBalance, rhythmVariety, cadence, range, total };
}

/** Build armillary ring bell accent notes for `drop` and `outro` sections. */
function buildBellPattern(
  bellSpec: BellAccentPattern,
  key: ScoreKey,
  barTicks: Tick,
  sectionBars: number,
  velocityScale: number,
): readonly NoteEvent[] {
  const eighth = Math.max(1, Math.floor(barTicks / 8));
  const twoBarTicks = 2 * barTicks;
  const maxTick = sectionBars * barTicks;
  const notes: NoteEvent[] = [];

  for (let rep = 0; rep * twoBarTicks < maxTick; rep++) {
    const baseTick = rep * twoBarTicks;
    for (let i = 0; i < bellSpec.slots.length; i++) {
      const t = baseTick + bellSpec.slots[i] * eighth;
      if (t >= maxTick) break;
      const midi = degreeToMidi(key.tonicPc, key.mode, bellSpec.degrees[i], 5);
      const d = Math.min(2 * barTicks, maxTick - t);
      const v = Math.max(48, Math.min(124, Math.round(bellSpec.velocities[i] * velocityScale)));
      notes.push({
        t,
        d: Math.max(PPQ, d),
        p: { midi },
        v,
        art: i === 0 ? 'accent' : 'legato',
      });
    }
  }
  return notes;
}

/**
 * Generate 64 candidate felt-piano melodic hooks, pick the highest-scoring candidate
 * deterministically, and build section-adapted `piano` and `ring` patterns.
 */
export function generateHook(input: HookPlanInput): HookPlanResult {
  const archetypes = input.cartridge.motifArchetypes;
  if (archetypes.length === 0) {
    throw new Error(`generateHook: cartridge "${input.cartridge.id}" has no motifArchetypes`);
  }

  const candidates: HookCandidate[] = [];
  for (let c = 0; c < HOOK_CANDIDATE_COUNT; c++) {
    const candSeed = deriveMusicSeed({
      salt: input.salt,
      seed: input.seed,
      trackId: 'piano',
      bar: 0,
      step: c,
      purpose: 'hook_cand',
    });
    const rng = new Xoshiro128(candSeed);
    const archetype = archetypes[rng.nextInt(archetypes.length)];
    candidates.push(generateSingleCandidate(c, archetype, input.key, input.barTicks, rng));
  }

  // Pick top candidate deterministically (ties broken by lowest candidate index).
  let winner = candidates[0];
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].score.total > winner.score.total) {
      winner = candidates[i];
    }
  }

  const patterns: Pattern[] = [];
  const sectionOrders: Record<string, SectionOrderEntry[]> = {};
  const twoBarTicks = 2 * input.barTicks;

  // Pick armillary bell pattern deterministically via identity-keyed seed.
  const bellSeed = deriveMusicSeed({
    salt: input.salt,
    seed: input.seed,
    trackId: 'ring',
    bar: 0,
    step: 0,
    purpose: 'bell_pat',
  });
  const bellRng = new Xoshiro128(bellSeed);
  const bellDropSpec = input.cartridge.bellPatterns[bellRng.nextInt(input.cartridge.bellPatterns.length)];
  const bellOutroSpec = input.cartridge.bellPatterns[input.cartridge.bellPatterns.length - 1];

  // Canonical 2-bar theme hook pattern.
  patterns.push({
    id: 'p_hook_theme',
    lengthTicks: twoBarTicks,
    notes: winner.notes,
  });

  // Sparse 1-bar intro fragment (first 3..4 notes, quiet and spacious).
  const introNotes: NoteEvent[] = winner.notes
    .filter((n) => n.t < input.barTicks)
    .slice(0, 4)
    .map((n) => ({
      ...n,
      v: Math.max(52, n.v - 18),
      art: 'legato',
    }));
  patterns.push({
    id: 'p_hook_intro',
    lengthTicks: input.barTicks,
    notes: introNotes.length > 0 ? introNotes : [{ t: 0, d: 2 * PPQ, p: { midi: degreeToMidi(input.key.tonicPc, input.key.mode, 0, 4) }, v: 64, art: 'legato' }],
  });

  // Build tension fragment (1-bar rising excerpt, stops cleanly before `hush`).
  const buildNotes: NoteEvent[] = winner.notes
    .filter((n) => n.t < input.barTicks - Math.floor(PPQ / 2))
    .map((n) => ({
      ...n,
      p: { midi: clampHookMidi(getNoteMidi(n) + 2, input.key) },
      v: Math.min(112, n.v + 10),
    }));
  patterns.push({
    id: 'p_hook_build',
    lengthTicks: input.barTicks,
    notes: buildNotes.length > 0 ? buildNotes : introNotes,
  });

  // Drop climax hook: bold velocity lift + clear accent on phrase apex.
  const dropNotes: NoteEvent[] = winner.notes.map((n, idx) => ({
    ...n,
    v: Math.min(122, n.v + (idx === 0 ? 18 : 12)),
    art: idx === 0 ? 'accent' : n.art,
  }));
  patterns.push({
    id: 'p_hook_drop',
    lengthTicks: twoBarTicks,
    notes: dropNotes,
  });

  // Outro settling cadence (last 2..3 notes resolving softly onto tonic).
  const tonicMidi = degreeToMidi(input.key.tonicPc, input.key.mode, 0, 4);
  const outroNotes: NoteEvent[] = [
    {
      t: 0,
      d: Math.min(2 * PPQ, Math.floor(input.barTicks / 2)),
      p: { midi: clampHookMidi(getNoteMidi(winner.notes[winner.notes.length - 2] ?? winner.notes[0]), input.key) },
      v: 62,
      art: 'legato',
    },
    {
      t: Math.min(2 * PPQ, Math.floor(input.barTicks / 2)),
      d: Math.max(PPQ, input.barTicks - Math.min(2 * PPQ, Math.floor(input.barTicks / 2))),
      p: { midi: tonicMidi },
      v: 56,
      art: 'legato',
    },
  ];
  patterns.push({
    id: 'p_hook_outro',
    lengthTicks: input.barTicks,
    notes: outroNotes,
  });

  // Schedule section orders for `piano` and `ring`.
  for (const sec of input.sections) {
    const orders: SectionOrderEntry[] = [];
    if (sec.role === 'hush') {
      sectionOrders[sec.id] = orders;
      continue;
    }

    if (sec.role === 'intro') {
      orders.push({ trackId: 'piano', patternId: 'p_hook_intro', atBar: 0, repeat: sec.bars });
    } else if (sec.role === 'theme') {
      const fullPairs = Math.floor(sec.bars / 2);
      if (fullPairs > 0) {
        orders.push({ trackId: 'piano', patternId: 'p_hook_theme', atBar: 0, repeat: fullPairs });
      }
      if (sec.bars % 2 === 1) {
        orders.push({ trackId: 'piano', patternId: 'p_hook_intro', atBar: fullPairs * 2, repeat: 1 });
      }
    } else if (sec.role === 'build') {
      orders.push({ trackId: 'piano', patternId: 'p_hook_build', atBar: 0, repeat: sec.bars });
    } else if (sec.role === 'drop') {
      const fullPairs = Math.floor(sec.bars / 2);
      if (fullPairs > 0) {
        orders.push({ trackId: 'piano', patternId: 'p_hook_drop', atBar: 0, repeat: fullPairs });
      }
      if (sec.bars % 2 === 1) {
        orders.push({ trackId: 'piano', patternId: 'p_hook_build', atBar: fullPairs * 2, repeat: 1 });
      }
      // Scene-struck armillary ring enters right at the drop!
      const ringDropId = `p_ring_${sec.id}`;
      patterns.push({
        id: ringDropId,
        lengthTicks: sec.bars * input.barTicks,
        notes: buildBellPattern(bellDropSpec, input.key, input.barTicks, sec.bars, 1.0),
      });
      orders.push({ trackId: 'ring', patternId: ringDropId, atBar: 0, repeat: 1 });
    } else if (sec.role === 'outro') {
      orders.push({ trackId: 'piano', patternId: 'p_hook_outro', atBar: 0, repeat: 1 });
      const ringOutroId = `p_ring_${sec.id}`;
      patterns.push({
        id: ringOutroId,
        lengthTicks: sec.bars * input.barTicks,
        notes: buildBellPattern(bellOutroSpec, input.key, input.barTicks, sec.bars, 0.72),
      });
      orders.push({ trackId: 'ring', patternId: ringOutroId, atBar: 0, repeat: 1 });
    }

    sectionOrders[sec.id] = orders;
  }

  return {
    winner,
    candidates,
    patterns,
    sectionOrders,
  };
}

export interface HookV2Input {
  readonly cartridge: AuthoredSonicCartridge;
  readonly key: ScoreKey;
  readonly chords: readonly ChordEvent[];
  readonly barTicks: Tick;
  readonly spq: readonly [number, number];
  readonly seed: number;
  readonly salt: string;
  readonly maxOnsetsPerSec?: number;
}

export interface HookV2MotifBundle {
  readonly winner: HookCandidate;
  readonly candidates: readonly HookCandidate[];
  /** Bar `a`: 1-bar core idea on a 16th grid. */
  readonly barA: readonly NoteEvent[];
  /** Bar `a'`: 1-bar varied answer with breath rest & cadence. */
  readonly barAPrime: readonly NoteEvent[];
  /** Bar `b`: 1-bar turnaround/contrast bar with cadence tail. */
  readonly barB: readonly NoteEvent[];
  /** Two-bar combined `[a, a']` motif (`2 * barTicks`). */
  readonly pairNotes: readonly NoteEvent[];
}

/** 16th-grid 1-bar rhythmic motif templates (each leaves breathing room & natural syncopation). */
const V2_ONE_BAR_GRIDS: readonly (readonly number[])[] = [
  [0, 3, 6, 10],
  [0, 4, 7, 10],
  [0, 3, 8, 12],
  [2, 4, 7, 12],
  [0, 6, 10, 14],
  [0, 3, 6, 12],
  [0, 4, 10, 13],
  [2, 6, 8, 12],
];

/**
 * V2 chord-aware 16th-grid melodic hook generator (§4.1 #5–#6):
 *  - Generates 64 deterministic 1-bar ideas `a` on a 16th grid and derives `a'` + `b`.
 *  - Snaps every strong-beat and long note (`d >= PPQ`) to chord tones.
 *  - Enforces `<= 4` onsets/s and `>= 480`-tick breath rest INSIDE `scoreHookCandidate`
 *    (hard reject, zero post-hoc note deletion!).
 */
export function generateHookV2(input: HookV2Input): HookV2MotifBundle {
  const { cartridge, key, chords, barTicks, spq, seed, salt } = input;
  const archetypes = cartridge.motifArchetypes;
  const maxOnsets = input.maxOnsetsPerSec ?? 4;
  const stepTicks = Math.max(1, Math.floor(barTicks / 16));
  const twoBarTicks = 2 * barTicks;
  const scoreOpts: ScoreHookV2Options = {
    spq,
    maxOnsetsPerSec: maxOnsets,
    chords,
    barTicks,
    requireRest480: true,
  };

  const candidates: HookCandidate[] = [];
  const barAMap: NoteEvent[][] = [];
  const barAPrimeMap: NoteEvent[][] = [];

  for (let c = 0; c < HOOK_CANDIDATE_COUNT; c++) {
    const candSeed = deriveMusicSeed({
      salt,
      seed,
      trackId: 'hook_v2',
      bar: 0,
      step: c,
      purpose: 'hook_v2_cand',
    });
    const rng = new Xoshiro128(candSeed);
    const archetype = archetypes[rng.nextInt(archetypes.length)];
    const baseGrid = V2_ONE_BAR_GRIDS[rng.nextInt(V2_ONE_BAR_GRIDS.length)];

    // Build 1-bar idea `a` (3..4 notes on 16th grid, guaranteed <= 4/s even at 160 BPM).
    const aStepsSet = new Set<number>();
    for (let i = 0; i < baseGrid.length; i++) {
      const jitter = i === 0 ? 0 : rng.nextInt(3) - 1;
      aStepsSet.add(clamp(baseGrid[i] + jitter, 0, 13));
    }
    const aSteps = Array.from(aStepsSet).sort((a, b) => a - b);
    while (aSteps.length > 4) {
      aSteps.splice(1 + rng.nextInt(aSteps.length - 2), 1);
    }

    const startDegs = [0, 2, 4, 0, 4];
    let deg = startDegs[rng.nextInt(startDegs.length)];
    const aNotes: NoteEvent[] = [];
    for (let i = 0; i < aSteps.length; i++) {
      const s = aSteps[i];
      if (i > 0) {
        const cIdx = Math.min(archetype.contourSteps.length - 1, i);
        const delta = archetype.contourSteps[cIdx] - archetype.contourSteps[cIdx - 1];
        const step = delta === 0 ? (rng.nextInt(2) === 0 ? 1 : -1) : clamp(delta, -3, 3);
        deg = clamp(deg + step, -1, 9);
      }
      const startTick = s * stepTicks;
      const nextTick = i + 1 < aSteps.length ? aSteps[i + 1] * stepTicks : barTicks;
      // Leave a clean breath before bar 2 if final note is near end.
      const rawDur =
        i === aSteps.length - 1
          ? Math.min(nextTick - startTick, Math.max(stepTicks * 2, barTicks - startTick - 480))
          : Math.max(stepTicks, nextTick - startTick - Math.floor(stepTicks / 2));
      const d = Math.max(stepTicks, rawDur);
      const rawMidi = clampHookMidi(degreeToMidi(key.tonicPc, key.mode, deg, 4), key);
      const isStrongOrLong = s % 4 === 0 || d >= PPQ;
      const ch = findChordForHookTick(chords, startTick);
      const midi = isStrongOrLong ? snapMidiToChordTone(rawMidi, ch, key) : rawMidi;
      const onOffbeat = s % 4 !== 0;
      const v = clamp((s === 0 ? 88 : onOffbeat ? 82 : 76) + (rng.nextInt(7) - 3), 58, 98);
      aNotes.push({
        t: startTick,
        d,
        p: { midi },
        v,
        art: s === 0 ? 'accent' : d >= PPQ ? 'legato' : undefined,
      });
    }

    // Derive `a'` (bar 2): rhythmic echo of `a` with apex climb & cadential settle onto chord tone.
    const aPrimeNotes: NoteEvent[] = [];
    const shiftDeg = rng.nextInt(2) === 0 ? 1 : 2;
    const apSteps = aSteps.length >= 4 ? [aSteps[0], aSteps[1], Math.min(10, aSteps[2] + 1)] : [...aSteps];
    for (let i = 0; i < apSteps.length; i++) {
      const s = apSteps[i];
      const isLast = i === apSteps.length - 1;
      const startTick = s * stepTicks;
      const nextTick = i + 1 < apSteps.length ? apSteps[i + 1] * stepTicks : barTicks - 480;
      const d = isLast
        ? Math.max(stepTicks * 2, Math.min(PPQ * 2, barTicks - startTick - 480))
        : Math.max(stepTicks, nextTick - startTick - Math.floor(stepTicks / 2));
      const baseNote = aNotes[Math.min(i, aNotes.length - 1)];
      let rawMidi = getNoteMidi(baseNote) + (isLast ? -2 : shiftDeg);
      if (i === 1 && !isLast) rawMidi += 2; // Clear melodic apex in 50..75% of bar pair!
      rawMidi = clampHookMidi(rawMidi, key);
      const ch = findChordForHookTick(chords, barTicks + startTick);
      let midi = s % 4 === 0 || d >= PPQ || isLast ? snapMidiToChordTone(rawMidi, ch, key) : rawMidi;
      if (isLast) {
        // Resolve cadence cleanly onto tonic, third, or fifth.
        const tonicMidi = clampHookMidi(degreeToMidi(key.tonicPc, key.mode, 0, 4), key);
        const fifthMidi = clampHookMidi(degreeToMidi(key.tonicPc, key.mode, 4, 4), key);
        midi = Math.abs(midi - tonicMidi) <= Math.abs(midi - fifthMidi) ? tonicMidi : fifthMidi;
      }
      const v = clamp(baseNote.v + (i === 1 ? 6 : isLast ? -4 : 0), 58, 102);
      aPrimeNotes.push({
        t: startTick,
        d,
        p: { midi },
        v,
        art: i === 1 ? 'accent' : 'legato',
      });
    }

    const pairNotes: NoteEvent[] = [
      ...aNotes,
      ...aPrimeNotes.map((n) => ({ ...n, t: n.t + barTicks })),
    ];
    const score = scoreHookCandidate(pairNotes, key, twoBarTicks, scoreOpts);
    candidates.push({
      index: c,
      archetypeId: archetype.id,
      notes: pairNotes,
      fingerprint: hookIntervalFingerprint(pairNotes),
      score,
    });
    barAMap.push(aNotes);
    barAPrimeMap.push(aPrimeNotes);
  }

  let bestIdx = 0;
  for (let i = 1; i < candidates.length; i++) {
    if (candidates[i].score.total > candidates[bestIdx].score.total) {
      bestIdx = i;
    }
  }

  // Deterministic guaranteed-valid fallback if an extreme tempo ever rejected all 64 candidates.
  if (candidates[bestIdx].score.total === 0) {
    const ch0 = findChordForHookTick(chords, 0);
    const ch1 = findChordForHookTick(chords, barTicks);
    const t0 = snapMidiToChordTone(degreeToMidi(key.tonicPc, key.mode, 0, 4), ch0, key);
    const t2 = snapMidiToChordTone(degreeToMidi(key.tonicPc, key.mode, 2, 4), ch0, key);
    const t4 = snapMidiToChordTone(degreeToMidi(key.tonicPc, key.mode, 4, 4), ch1, key);
    const fallbackA: NoteEvent[] = [
      { t: 0, d: PPQ, p: { midi: t0 }, v: 86, art: 'accent' },
      { t: Math.floor(PPQ * 1.5), d: PPQ, p: { midi: t2 }, v: 78, art: 'legato' },
    ];
    const fallbackAP: NoteEvent[] = [
      { t: 0, d: Math.floor(PPQ * 1.5), p: { midi: t4 }, v: 92, art: 'accent' },
      { t: PPQ * 2, d: PPQ, p: { midi: t0 }, v: 76, art: 'legato' },
    ];
    const fbPair = [...fallbackA, ...fallbackAP.map((n) => ({ ...n, t: n.t + barTicks }))];
    const fbCand: HookCandidate = {
      index: bestIdx,
      archetypeId: archetypes[0].id,
      notes: fbPair,
      fingerprint: hookIntervalFingerprint(fbPair),
      score: scoreHookCandidate(fbPair, key, twoBarTicks, scoreOpts),
    };
    const barB = buildBarBFromMotif(fallbackA, fallbackAP, key, chords, barTicks);
    return {
      winner: fbCand,
      candidates,
      barA: fallbackA,
      barAPrime: fallbackAP,
      barB,
      pairNotes: fbPair,
    };
  }

  const winner = candidates[bestIdx];
  const barA = barAMap[bestIdx];
  const barAPrime = barAPrimeMap[bestIdx];
  const barB = buildBarBFromMotif(barA, barAPrime, key, chords, barTicks);

  return {
    winner,
    candidates,
    barA,
    barAPrime,
    barB,
    pairNotes: winner.notes,
  };
}

function buildBarBFromMotif(
  barA: readonly NoteEvent[],
  barAPrime: readonly NoteEvent[],
  key: ScoreKey,
  chords: readonly ChordEvent[],
  barTicks: Tick,
): NoteEvent[] {
  const base = barAPrime.length >= 2 ? barAPrime : barA;
  const ch = findChordForHookTick(chords, 3 * barTicks);
  const out: NoteEvent[] = [];
  for (let i = 0; i < base.length; i++) {
    const n = base[i];
    const isLast = i === base.length - 1;
    const rawMidi = clampHookMidi(getNoteMidi(n) + (isLast ? 0 : 2), key);
    const midi = isLast
      ? snapMidiToChordTone(degreeToMidi(key.tonicPc, key.mode, 4, 4), ch, key)
      : snapMidiToChordTone(rawMidi, ch, key);
    out.push({
      ...n,
      p: { midi },
      v: clamp(n.v + (isLast ? 4 : 2), 58, 102),
      art: isLast ? 'legato' : n.art,
    });
  }
  return out;
}
