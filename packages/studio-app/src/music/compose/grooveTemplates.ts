/**
 * V2 5-Level Velocity Groove Templates & Per-Pack Percussion Engine (`compose/grooveTemplates.ts`).
 *
 * Implements Plan §4.1–§4.3:
 *  - 5-level velocity alphabet (`A=112, B=94, C=76, D=56, g=36`, `.=rest`) compiled directly
 *    to `NoteEvent[]` so `expandPatterns.ts` requires zero changes.
 *  - 4-bar phrase arc scaling (`0.94, 0.97, 1.00, 0.96`) with bar-4 last-4-step turnaround
 *    ramp (`0.90 -> 1.08`).
 *  - First-event cue velocity cap (`<= 94`) and `S-E1` global velocity cap (`<= 94`,
 *    adjacent section mean velocity delta `<= 12`).
 *  - Exact 16-step per-pack groove engines for `S-A1..S-F1`, including `S-C1` break
 *    turnarounds, `S-F1` 4-bar phase-reset 5-step Euclidean tick, and opt-in `pocketUs`.
 *
 * Pure integer/float math only: zero banned `Math.*`, zero `**`, zero `Date`, LF endings.
 */
import {
  PPQ,
  clamp,
  tickToSample,
  type NoteArticulation,
  type NoteEvent,
  type Pattern,
  type Sample,
  type Section,
  type SectionOrderEntry,
  type TempoSeg,
  type Tick,
  type Track,
} from '@sakugra/contracts';
import {
  S_B1_RHYTHM_V2,
  type CartridgeRhythmV2Spec,
  type GrooveLaneV2,
} from '../cartridges/burinFelt.ts';
import { S_A1_RHYTHM_V2 } from '../cartridges/chromeHalo.ts';
import { S_F1_RHYTHM_V2 } from '../cartridges/gildedGrid.ts';
import { S_E1_RHYTHM_V2 } from '../cartridges/liminalHush.ts';
import { S_D1_RHYTHM_V2 } from '../cartridges/noirWidescreen.ts';
import { S_C1_RHYTHM_V2, S_C1_SNARE_TURNAROUND_V2 } from '../cartridges/phosphorBreak.ts';
import type { UnifiedAuthoredSonicCartridge } from '../cartridges/index.ts';
import { programBreakPatterns } from './breakProgrammer.ts';
import type { DrumsPlanResult } from './drums.ts';
import type { PlannedSection } from './form.ts';
import { bjorklund } from './polymeter.ts';

/** Canonical 5-level velocity alphabet from Plan §4.1. */
export const GROOVE_VELOCITY_ALPHABET = {
  A: 112,
  B: 94,
  C: 76,
  D: 56,
  g: 36,
} as const;

export type GrooveSymbol = keyof typeof GROOVE_VELOCITY_ALPHABET;

/** First event of any v2 cue is capped at 94 to eliminate cold-start bangs (§2.7). */
export const FIRST_EVENT_VELOCITY_CAP = 94 as const;

/** Four-bar phrase arc velocity multipliers across `A, A', A, B` (§4.1 #2). */
export const PHRASE_ARC_BAR_SCALES = [0.94, 0.97, 1.0, 0.96] as const;

/** Bar-4 final-4-step turnaround velocity ramp (`0.90 -> 1.08`) (§4.1 #2). */
export const BAR4_TURNAROUND_STEP_SCALES = [0.9, 0.96, 1.02, 1.08] as const;

const ALL_RHYTHM_V2_BY_ID: Readonly<Record<string, CartridgeRhythmV2Spec>> = {
  'S-A1': S_A1_RHYTHM_V2,
  'S-B1': S_B1_RHYTHM_V2,
  'S-C1': S_C1_RHYTHM_V2,
  'S-D1': S_D1_RHYTHM_V2,
  'S-E1': S_E1_RHYTHM_V2,
  'S-F1': S_F1_RHYTHM_V2,
};

/** Look up the canonical v2 rhythm spec for any of the 6 cartridges (`S-A1..S-F1`). */
export function getCartridgeRhythmV2(cartridgeId: string): CartridgeRhythmV2Spec {
  const spec = ALL_RHYTHM_V2_BY_ID[cartridgeId];
  if (!spec) {
    throw new Error(`getCartridgeRhythmV2: unknown cartridge "${cartridgeId}"`);
  }
  return spec;
}

/** Return all 6 canonical v2 rhythm specs in canonical order (`S-A1..S-F1`). */
export function listAllCartridgeRhythmV2(): readonly CartridgeRhythmV2Spec[] {
  return [
    S_A1_RHYTHM_V2,
    S_B1_RHYTHM_V2,
    S_C1_RHYTHM_V2,
    S_D1_RHYTHM_V2,
    S_E1_RHYTHM_V2,
    S_F1_RHYTHM_V2,
  ];
}

/** Assert a groove template string is exact 16 steps using only `A/B/C/D/g/.`. */
export function assertTemplate16(template: string, label: string): void {
  if (template.length !== 16) {
    throw new Error(`assertTemplate16: "${label}" must be 16 steps, got ${template.length} ("${template}")`);
  }
  for (let i = 0; i < 16; i++) {
    const ch = template[i];
    if (ch !== '.' && ch !== 'A' && ch !== 'B' && ch !== 'C' && ch !== 'D' && ch !== 'g') {
      throw new Error(`assertTemplate16: invalid symbol "${ch}" at step ${i} in "${label}"`);
    }
  }
}

/** Parse one template character into base velocity + optional articulation, or `null` for rest. */
export function parseVelocitySymbol(
  ch: string,
): { readonly velocity: number; readonly art?: NoteArticulation } | null {
  if (ch === '.') return null;
  if (ch === 'A') return { velocity: GROOVE_VELOCITY_ALPHABET.A, art: 'accent' };
  if (ch === 'B') return { velocity: GROOVE_VELOCITY_ALPHABET.B };
  if (ch === 'C') return { velocity: GROOVE_VELOCITY_ALPHABET.C };
  if (ch === 'D') return { velocity: GROOVE_VELOCITY_ALPHABET.D };
  if (ch === 'g') return { velocity: GROOVE_VELOCITY_ALPHABET.g, art: 'ghost' };
  throw new Error(`parseVelocitySymbol: unsupported groove symbol "${ch}"`);
}

/** Compute the phrase-arc velocity scale for `(phraseBarIndex, step, isTurnaroundBar)`. */
export function phraseArcScale(
  phraseBarIndex: number,
  step: number,
  isTurnaroundBar: boolean,
): number {
  const barIdx = ((phraseBarIndex % 4) + 4) % 4;
  if (isTurnaroundBar && step >= 12 && step < 16) {
    return BAR4_TURNAROUND_STEP_SCALES[step - 12];
  }
  return PHRASE_ARC_BAR_SCALES[barIdx];
}

export interface TemplateToNotesOptions {
  readonly template: string;
  readonly label: string;
  readonly barTicks: Tick;
  readonly midi: number;
  readonly barOffsetTicks?: Tick;
  readonly phraseBarIndex?: number;
  readonly isTurnaroundBar?: boolean;
  readonly velocityScale?: number;
  readonly velocityCap?: number;
  readonly minStep?: number;
  readonly yieldStepZero?: boolean;
  readonly capFirstHit?: boolean;
  /** Optional absolute bar start tick + tempo + vacuumStartSample to stay clear of S2 vacuum. */
  readonly absBarStartTick?: Tick;
  readonly tempoSeg?: TempoSeg;
  readonly vacuumStartSample?: Sample;
}

/** Convert a 16-step `A/B/C/D/g/.` template string into exact `NoteEvent[]`. */
export function templateToNotes(opts: TemplateToNotesOptions): NoteEvent[] {
  assertTemplate16(opts.template, opts.label);
  const stepTicks = Math.max(1, Math.floor(opts.barTicks / 16));
  const barOffset = opts.barOffsetTicks ?? 0;
  const phraseBar = opts.phraseBarIndex ?? 0;
  const isTurnaround = opts.isTurnaroundBar ?? false;
  const velScale = opts.velocityScale ?? 1.0;
  const velCap = opts.velocityCap ?? 127;
  const minStep = opts.minStep ?? 0;
  const notes: NoteEvent[] = [];

  for (let step = 0; step < 16; step++) {
    if (step < minStep) continue;
    if (opts.yieldStepZero && step === 0) continue;
    const parsed = parseVelocitySymbol(opts.template[step]);
    if (!parsed) continue;

    const tickInBar = step * stepTicks;
    if (
      opts.absBarStartTick !== undefined &&
      opts.tempoSeg !== undefined &&
      opts.vacuumStartSample !== undefined
    ) {
      const absTick = opts.absBarStartTick + tickInBar;
      if (tickToSample(opts.tempoSeg, absTick) >= opts.vacuumStartSample) {
        continue;
      }
    }

    const arc = phraseArcScale(phraseBar, step, isTurnaround);
    let v = clamp(Math.round(parsed.velocity * arc * velScale), 1, velCap);
    let art = parsed.art;

    if (opts.capFirstHit && notes.length === 0 && v > FIRST_EVENT_VELOCITY_CAP) {
      v = FIRST_EVENT_VELOCITY_CAP;
      if (art === 'accent') art = undefined;
    }

    let dur = stepTicks;
    if (
      opts.absBarStartTick !== undefined &&
      opts.tempoSeg !== undefined &&
      opts.vacuumStartSample !== undefined
    ) {
      const absStart = opts.absBarStartTick + tickInBar;
      while (dur > 60 && tickToSample(opts.tempoSeg, absStart + dur) > opts.vacuumStartSample) {
        dur = Math.max(60, Math.floor(dur / 2));
      }
    }

    notes.push({
      t: barOffset + tickInBar,
      d: dur,
      p: { midi: opts.midi },
      v,
      ...(art !== undefined ? { art } : {}),
    });
  }

  return notes;
}

/** Build a 5-step Euclidean tick pattern for `S-F1` with phase reset every 4 bars (§4.2). */
export function buildGildedFiveStepTickTemplate(barIndexInFourBarCycle: number, isHush: boolean): string {
  const euclid5 = bjorklund(2, 5, 0).pattern; // [true, false, false, true, false]
  const barPhase = ((barIndexInFourBarCycle % 4) + 4) % 4;
  let out = '';
  for (let step = 0; step < 16; step++) {
    const cyclePos = (barPhase * 16 + step) % 5;
    if (!euclid5[cyclePos]) {
      out += '.';
    } else if (isHush) {
      out += step % 4 === 0 ? 'D' : 'g';
    } else {
      out += cyclePos === 0 ? 'C' : 'D';
    }
  }
  return out;
}

export interface DrumsV2Input {
  readonly cartridge: UnifiedAuthoredSonicCartridge;
  readonly rhythm: CartridgeRhythmV2Spec;
  readonly sections: readonly PlannedSection[];
  readonly barTicks: Tick;
  readonly tempoSeg: TempoSeg;
  readonly vacuumStartSample: Sample;
  readonly dropSample: Sample;
  readonly spq: readonly [number, number];
  readonly seed: number;
  readonly salt: string;
  readonly usePocket: boolean;
}

export interface DrumsV2Result extends DrumsPlanResult {
  /** Kick onset steps (0..15) keyed by absolute bar index for `bassLock.ts`. */
  readonly kickStepsByAbsBar: Readonly<Record<number, readonly number[]>>;
  /** Snare/backbeat onset steps (0..15) keyed by absolute bar index for `bassLock.ts`. */
  readonly snareStepsByAbsBar: Readonly<Record<number, readonly number[]>>;
}

function selectLaneTemplate(
  cartridgeId: string,
  trackId: string,
  lane: GrooveLaneV2,
  sec: PlannedSection,
  relBar: number,
): { readonly template: string; readonly isTurnaround: boolean } {
  const isLastBar = relBar === sec.bars - 1;
  const isTurnaroundBar =
    (sec.role === 'theme' && (relBar % 4 === 3 || (sec.bars >= 2 && isLastBar))) ||
    (sec.role === 'drop' && sec.bars >= 2 && isLastBar) ||
    sec.role === 'build';

  // S-C1 every 4th bar snare turnaround (§4.2): second snare moves an 8th later, steps 13-16 = g C B A.
  if (
    cartridgeId === 'S-C1' &&
    trackId === 'snare' &&
    sec.role === 'theme' &&
    relBar % 4 === 3
  ) {
    return { template: S_C1_SNARE_TURNAROUND_V2, isTurnaround: true };
  }

  if (sec.role === 'intro') {
    return { template: lane.intro ?? '................', isTurnaround: false };
  }
  if (sec.role === 'build') {
    return { template: lane.build ?? lane.barB, isTurnaround: true };
  }
  if (sec.role === 'hush') {
    return { template: lane.hush ?? '................', isTurnaround: false };
  }
  if (sec.role === 'outro') {
    return { template: lane.outro ?? '................', isTurnaround: false };
  }
  if (sec.role === 'drop') {
    const useB = sec.bars >= 2 && (relBar % 2 === 1 || isLastBar);
    return {
      template: useB ? (lane.dropB ?? lane.barB) : (lane.dropA ?? lane.barA),
      isTurnaround: useB,
    };
  }
  // `theme` / `break`: A, A', A, B phrasing (`relBar % 4 === 3` or alternating Bar A / Bar B on 2-bar phrases)
  const useB =
    sec.bars === 2 ? relBar === 1 : relBar % 4 === 3 || (cartridgeId === 'S-C1' && relBar % 2 === 1) || (cartridgeId === 'S-E1' && relBar % 2 === 1);
  return {
    template: useB ? lane.barB : lane.barA,
    isTurnaround: isTurnaroundBar,
  };
}

/**
 * Generate all v2 percussion tracks, 5-level velocity `NoteEvent[]` patterns, and section orders
 * for any of the 6 cartridges (`S-A1..S-F1`), plus exact per-bar kick/snare maps for `bassLock.ts`.
 */
export function generateGrooveDrumsV2(input: DrumsV2Input): DrumsV2Result {
  const { cartridge, rhythm, sections, barTicks, tempoSeg, vacuumStartSample, usePocket } = input;

  // Keep `programBreakPatterns` wired for S-C1 to retain its metadata / laneNeeds contract.
  const breakMeta = cartridge.useBreakProgrammer
    ? programBreakPatterns({
        percussionKit: cartridge.percussionKit,
        sections,
        barTicks,
        stepsPerBar: 16,
        seed: input.seed,
        salt: input.salt,
        spq: input.spq,
        dropSample: input.dropSample,
        riserSamples: cartridge.heroChain.riserSamples,
      })
    : null;

  const tracks: Track[] = [];
  const laneNeeds: Record<string, string> = breakMeta ? { ...breakMeta.laneNeeds } : {};

  for (const lane of cartridge.percussionKit) {
    const pocketUs = usePocket ? (rhythm.pocketUsByTrack[lane.trackId] ?? 0) : 0;
    tracks.push({
      id: lane.trackId,
      role: 'perc',
      mixRole: lane.mixRole,
      instrument: lane.vaultId,
      bus: lane.bus,
      drumKey: lane.drumKey,
      gainCdB: lane.gainCdB,
      swingPct: 0,
      pocketUs,
      sigmaUs: lane.mixRole === 'kick' ? Math.min(lane.sigmaUs, 1000) : Math.min(lane.sigmaUs, 1800),
    });
    laneNeeds[lane.trackId] = lane.need;
  }

  const patterns: Pattern[] = [];
  const sectionOrders: Record<string, SectionOrderEntry[]> = {};
  const kickStepsByAbsBar: Record<number, number[]> = {};
  const snareStepsByAbsBar: Record<number, number[]> = {};

  for (const sec of sections) {
    const orders: SectionOrderEntry[] = [];

    for (const lane of cartridge.percussionKit) {
      const notes: NoteEvent[] = [];
      const isKickLane = lane.mixRole === 'kick';
      const isSnareLane =
        lane.mixRole === 'snare' ||
        lane.trackId === 'brush' ||
        lane.trackId === 'slap' ||
        lane.trackId === 'whoosh';

      for (let relBar = 0; relBar < sec.bars; relBar++) {
        const absBar = sec.startBar + relBar;
        const absBarStartTick = absBar * barTicks;
        let template: string;
        let isTurnaround = false;

        if (cartridge.id === 'S-F1' && lane.trackId === 'tick') {
          if (sec.role === 'outro') {
            template = 'D....g..........';
          } else {
            template = buildGildedFiveStepTickTemplate(absBar, sec.role === 'hush');
          }
        } else {
          const grooveSpec = rhythm.percussionGrooves[lane.trackId];
          if (!grooveSpec) continue;
          const picked = selectLaneTemplate(cartridge.id, lane.trackId, grooveSpec, sec, relBar);
          template = picked.template;
          isTurnaround = picked.isTurnaround;
        }

        // §2.6: Kick plays the drop downbeat! Hats and snare yield step 0 on drop bar 0 only.
        const yieldStepZero = sec.role === 'drop' && relBar === 0 && !isKickLane;

        // §2.7 S-E1 staggered build entries: brush enters beat 3 (step 8) instead of beat 1!
        const minStep =
          cartridge.id === 'S-E1' && sec.role === 'build' && lane.trackId === 'brush' ? 8 : 0;

        // Cap cue's first hit (bar 0) at <= 94 (`B`, not `A`) — §2.7 & §4.2 S-D1!
        const capFirstHit = absBar === 0;

        const barNotes = templateToNotes({
          template,
          label: `${cartridge.id}:${lane.trackId}:${sec.id}:b${relBar}`,
          barTicks,
          midi: lane.drumKey,
          barOffsetTicks: relBar * barTicks,
          phraseBarIndex: relBar,
          isTurnaroundBar: isTurnaround,
          velocityCap: rhythm.globalVelocityCap ?? 127,
          minStep,
          yieldStepZero,
          capFirstHit,
          absBarStartTick: sec.role === 'hush' ? absBarStartTick : undefined,
          tempoSeg: sec.role === 'hush' ? tempoSeg : undefined,
          vacuumStartSample: sec.role === 'hush' ? vacuumStartSample : undefined,
        });

        notes.push(...barNotes);

        if (isKickLane) {
          const steps: number[] = [];
          const stepTicks = Math.max(1, Math.floor(barTicks / 16));
          for (const bn of barNotes) {
            steps.push(Math.round((bn.t - relBar * barTicks) / stepTicks));
          }
          kickStepsByAbsBar[absBar] = steps;
        }
        if (isSnareLane) {
          const steps: number[] = [];
          const stepTicks = Math.max(1, Math.floor(barTicks / 16));
          for (const bn of barNotes) {
            steps.push(Math.round((bn.t - relBar * barTicks) / stepTicks));
          }
          snareStepsByAbsBar[absBar] = steps;
        }
      }

      if (notes.length > 0) {
        const patId = `p_v2_drum_${lane.trackId}_${sec.id}`;
        patterns.push({
          id: patId,
          lengthTicks: sec.bars * barTicks,
          notes,
        });
        orders.push({ trackId: lane.trackId, patternId: patId, atBar: 0, repeat: 1 });
      }
    }

    sectionOrders[sec.id] = orders;
  }

  return {
    tracks,
    patterns,
    sectionOrders,
    laneNeeds,
    kickStepsByAbsBar,
    snareStepsByAbsBar,
  };
}

/**
 * Enforce v2 velocity laws across all compiled patterns:
 *  1. First event of any cue is capped at `<= 94` (§2.7).
 *  2. If `globalVelocityCap` is set (e.g. `94` for `S-E1`), no note anywhere exceeds it.
 *  3. If `maxAdjacentSectionVelDelta` is set (e.g. `12` for `S-E1`), clamp section-level
 *     velocities gently so adjacent active sections stay within `<= 12` mean velocity delta.
 */
export function enforceV2VelocityCaps(
  patterns: readonly Pattern[],
  sections: readonly Section[],
  barTicks: Tick,
  opts: {
    readonly globalVelocityCap?: number;
    readonly maxAdjacentSectionVelDelta?: number;
  },
): Pattern[] {
  const patMap = new Map<string, Pattern>();
  for (const p of patterns) {
    patMap.set(p.id, p);
  }

  // 1. Find earliest onset tick across all sections.
  let earliestTick = Number.MAX_SAFE_INTEGER;
  for (const sec of sections) {
    const secStartTick = sec.startBar * barTicks;
    for (const ord of sec.order) {
      const pat = patMap.get(ord.patternId);
      if (!pat?.notes) continue;
      const ordOrigin = secStartTick + ord.atBar * barTicks;
      for (const n of pat.notes) {
        const absT = ordOrigin + n.t;
        if (absT < earliestTick) earliestTick = absT;
      }
    }
  }

  // Track which pattern IDs contain notes at `earliestTick` (and offset to check).
  const firstEventPatterns = new Set<string>();
  const firstEventLocalTick = new Map<string, Set<number>>();
  if (earliestTick < Number.MAX_SAFE_INTEGER) {
    for (const sec of sections) {
      const secStartTick = sec.startBar * barTicks;
      for (const ord of sec.order) {
        const pat = patMap.get(ord.patternId);
        if (!pat?.notes) continue;
        const ordOrigin = secStartTick + ord.atBar * barTicks;
        for (const n of pat.notes) {
          if (ordOrigin + n.t === earliestTick) {
            firstEventPatterns.add(pat.id);
            let set = firstEventLocalTick.get(pat.id);
            if (!set) {
              set = new Set<number>();
              firstEventLocalTick.set(pat.id, set);
            }
            set.add(n.t);
          }
        }
      }
    }
  }

  const globalCap = opts.globalVelocityCap ?? 127;
  const out = patterns.map((p): Pattern => {
    if (!p.notes || p.notes.length === 0) return p;
    const isFirstPat = firstEventPatterns.has(p.id);
    const localTicks = firstEventLocalTick.get(p.id);
    let changed = false;
    const nextNotes = p.notes.map((n): NoteEvent => {
      const isEarliest = isFirstPat && localTicks?.has(n.t) === true;
      const cap = isEarliest ? Math.min(globalCap, FIRST_EVENT_VELOCITY_CAP) : globalCap;
      if (n.v <= cap) return n;
      changed = true;
      return {
        ...n,
        v: cap,
        ...(isEarliest && n.art === 'accent' ? { art: undefined } : {}),
      };
    });
    return changed ? { ...p, notes: nextNotes } : p;
  });

  // 2. Adjacent section mean velocity delta smoothing (for S-E1: <= 12 velocity delta).
  const maxDelta = opts.maxAdjacentSectionVelDelta;
  if (maxDelta !== undefined && maxDelta > 0) {
    const outMap = new Map<string, Pattern>();
    for (const p of out) outMap.set(p.id, p);

    const sectionMeanVel = (sec: Section): number | null => {
      let sum = 0;
      let count = 0;
      for (const ord of sec.order) {
        const pat = outMap.get(ord.patternId);
        if (!pat?.notes) continue;
        for (const n of pat.notes) {
          sum += n.v;
          count += 1;
        }
      }
      return count > 0 ? sum / count : null;
    };

    let prevMean: number | null = null;
    for (const sec of sections) {
      const curMean = sectionMeanVel(sec);
      if (curMean === null) continue;
      if (prevMean !== null && Math.abs(curMean - prevMean) > maxDelta) {
        const targetMean =
          curMean > prevMean ? prevMean + maxDelta - 1 : prevMean - maxDelta + 1;
        const shift = Math.round(targetMean - curMean);
        const secPatIds = new Set(sec.order.map((o) => o.patternId));
        for (const pid of secPatIds) {
          const pat = outMap.get(pid);
          if (!pat?.notes) continue;
          const adjusted: Pattern = {
            ...pat,
            notes: pat.notes.map((n) => ({
              ...n,
              v: clamp(n.v + shift, 28, globalCap),
            })),
          };
          outMap.set(pid, adjusted);
        }
        prevMean = sectionMeanVel(sec);
      } else {
        prevMean = curMean;
      }
    }

    return out.map((p) => outMap.get(p.id) ?? p);
  }

  return out;
}
