/**
 * Deterministic Breakbeat Slice & Stutter-Gate Programmer (`compose/breakProgrammer.ts`).
 *
 * Keyed strictly by `deriveMusicSeed` + `Xoshiro128` (zero call-order state, bar-local seeds):
 *  - Computes exact S2-legal 8th-note hard-mute vacuum frames (`round(spq / 2 / 800)` clamped
 *    to `3..12` frames = `60..200 ms`; `10` frames at 180 BPM, `12` frames at 150 BPM)
 *  - Programs syncopated 16-step kick / snare / ghost-snare (`~`) / hat / Atelier-slice grids
 *    for `intro`, `theme`, `build`, `hush` (clean dropout), `drop`, `break`, and `outro`
 *  - Generates deterministic bar-end ghost fills and accelerating 16th -> 32nd -> 64th
 *    stutter-gate riser events leading cleanly into the 8th-note vacuum mute
 */
import {
  SAMPLES_PER_FRAME,
  Xoshiro128,
  clamp,
  deriveMusicSeed,
  type Pattern,
  type Permille,
  type Sample,
  type SectionOrderEntry,
  type Tick,
  type Track,
} from '@sakugra/contracts';
import type { PercussionLaneSpec } from '../cartridges/burinFelt.ts';
import type { PlannedSection } from './form.ts';

export const MIN_S2_VACUUM_FRAMES = 3 as const;
export const MAX_S2_VACUUM_FRAMES = 12 as const;
export const DEFAULT_STUTTER_RISER_SAMPLES = 38_400 as const; // 0.8 s at 48 kHz

export interface EighthNoteVacuumInfo {
  readonly frames: number;
  readonly samples: number;
  readonly ms: number;
}

/**
 * Compute S2-legal 8th-note hard-mute vacuum frames for any rational `spq = [num, den]`.
 *
 * Formula: `round((spq[0] / spq[1]) / 2 / 800)` clamped to `3..12` frames (`60..200 ms`).
 * At 180 BPM (`[16000, 1]`): `10` frames (`8,000` samples = `166.7 ms`).
 * At 150 BPM (`[19200, 1]`): `12` frames (`9,600` samples = `200.0 ms`).
 */
export function computeEighthNoteVacuumFrames(spq: readonly [number, number]): number {
  const num = spq[0];
  const den = spq[1];
  if (!Number.isFinite(num) || !Number.isFinite(den) || num <= 0 || den <= 0) {
    throw new Error(`computeEighthNoteVacuumFrames: invalid rational spq [${num}, ${den}]`);
  }
  const rawFrames = Math.round(num / (2 * den * SAMPLES_PER_FRAME));
  return clamp(rawFrames, MIN_S2_VACUUM_FRAMES, MAX_S2_VACUUM_FRAMES);
}

/** Return exact frames, sample count, and millisecond duration for the 8th-note vacuum mute. */
export function computeEighthNoteVacuumInfo(spq: readonly [number, number]): EighthNoteVacuumInfo {
  const frames = computeEighthNoteVacuumFrames(spq);
  const samples = frames * SAMPLES_PER_FRAME;
  const ms = (samples / 48_000) * 1000;
  return { frames, samples, ms };
}

export interface StutterGateRiserInput {
  /** Exact impact sample (`vacuumEndSample`). */
  readonly dropSample: Sample;
  /** Rational samples-per-quarter `[num, den]`. */
  readonly spq: readonly [num: number, den: number];
  /** Deterministic seed and project salt. */
  readonly seed: number;
  readonly salt: string;
  /** Riser length in samples (defaults to `38,400` = 0.8 s at 48 kHz). */
  readonly riserSamples?: number;
  /** Base pitch in `midiCents` (defaults to `4800` = C3). */
  readonly baseMidiCents?: number;
  /** Pitch sweep range in semitones (defaults to `12`). */
  readonly pitchRiseSemis?: number;
  /** Optional explicit vacuum frame count (defaults to `computeEighthNoteVacuumFrames(spq)`). */
  readonly vacuumFrames?: number;
}

export interface StutterGateEvent {
  readonly id: string;
  readonly index: number;
  readonly subdivision: '16th' | '32nd' | '64th';
  readonly startSample: Sample;
  readonly endSample: Sample;
  readonly gateSamples: Sample;
  readonly midiCents: number;
  readonly velocity: number;
  readonly cutoffNormPermille: Permille;
}

export interface StutterGateRiserResult {
  readonly riserStartSample: Sample;
  readonly riserEndSample: Sample;
  readonly vacuumStartSample: Sample;
  readonly vacuumEndSample: Sample;
  readonly vacuumFrames: number;
  readonly vacuumSamples: number;
  readonly events: readonly StutterGateEvent[];
}

/**
 * Build deterministic stutter-gate riser events accelerating through 16th -> 32nd -> 64th
 * subdivisions into the S2-legal 8th-note vacuum mute before `dropSample`.
 */
export function buildStutterGateRiserEvents(input: StutterGateRiserInput): StutterGateRiserResult {
  if (!Number.isInteger(input.seed)) {
    throw new Error(`buildStutterGateRiserEvents: seed must be an integer, got ${input.seed}`);
  }
  if (typeof input.salt !== 'string' || input.salt.length === 0) {
    throw new Error('buildStutterGateRiserEvents: salt must be a non-empty string');
  }
  if (!Number.isInteger(input.dropSample) || input.dropSample < 0) {
    throw new Error(`buildStutterGateRiserEvents: dropSample must be >= 0 integer, got ${input.dropSample}`);
  }

  const vacuumFrames =
    input.vacuumFrames !== undefined
      ? clamp(Math.round(input.vacuumFrames), MIN_S2_VACUUM_FRAMES, MAX_S2_VACUUM_FRAMES)
      : computeEighthNoteVacuumFrames(input.spq);
  const vacuumSamples = vacuumFrames * SAMPLES_PER_FRAME;
  const vacuumEndSample = input.dropSample;
  const vacuumStartSample = Math.max(0, vacuumEndSample - vacuumSamples);

  const requestedRiser = Math.max(0, Math.round(input.riserSamples ?? DEFAULT_STUTTER_RISER_SAMPLES));
  const riserLen = Math.min(requestedRiser, vacuumStartSample);
  const riserEndSample = vacuumStartSample;
  const riserStartSample = riserEndSample - riserLen;

  const events: StutterGateEvent[] = [];
  if (riserLen < 120) {
    return {
      riserStartSample,
      riserEndSample,
      vacuumStartSample,
      vacuumEndSample,
      vacuumFrames,
      vacuumSamples,
      events,
    };
  }

  const spqFloat = input.spq[0] / input.spq[1];
  const step16 = Math.max(240, Math.round(spqFloat / 4));
  const step32 = Math.max(120, Math.round(spqFloat / 8));
  const step64 = Math.max(60, Math.round(spqFloat / 16));

  const baseMidiCents = input.baseMidiCents ?? 4800;
  const pitchRiseSemis = input.pitchRiseSemis ?? 12;

  let cursor = riserStartSample;
  let index = 0;

  while (cursor < riserEndSample) {
    const u = (cursor - riserStartSample) / riserLen;
    const subdivision: StutterGateEvent['subdivision'] =
      u < 0.35 ? '16th' : u < 0.78 ? '32nd' : '64th';
    const rawStep =
      subdivision === '16th' ? step16 : subdivision === '32nd' ? step32 : step64;
    const baseDuty =
      subdivision === '16th' ? 0.62 : subdivision === '32nd' ? 0.56 : 0.5;

    const endSample = Math.min(riserEndSample, cursor + rawStep);
    const dur = endSample - cursor;
    if (dur < 24) break;

    const evSeed = deriveMusicSeed({
      salt: input.salt,
      seed: input.seed,
      trackId: 'stutter_riser',
      bar: 0,
      step: index,
      purpose: 'stutter_gate',
    });
    const rng = new Xoshiro128(evSeed);
    const dutyJitter = (rng.nextFloat() - 0.5) * 0.1;
    const gateSamples = clamp(Math.round(dur * (baseDuty + dutyJitter)), Math.min(32, dur), dur);

    // Monotonic upward pitch climb quantized to integer midiCents, with subtle harmonic shimmer on 32nd/64th
    const uMid = (cursor - riserStartSample + dur * 0.5) / riserLen;
    const shimmerCents = subdivision === '64th' && rng.nextInt(3) === 0 ? 1200 : 0;
    const midiCents = Math.round(baseMidiCents + uMid * pitchRiseSemis * 100 + shimmerCents);
    const velocity = clamp(Math.round(68 + uMid * 56 + (rng.nextInt(5) - 2)), 1, 127);
    const cutoffNormPermille = clamp(Math.round(220 + uMid * 760), 0, 1000);

    events.push({
      id: `stutter_${String(index).padStart(3, '0')}`,
      index,
      subdivision,
      startSample: cursor,
      endSample,
      gateSamples,
      midiCents,
      velocity,
      cutoffNormPermille,
    });

    cursor = endSample;
    index++;
  }

  return {
    riserStartSample,
    riserEndSample,
    vacuumStartSample,
    vacuumEndSample,
    vacuumFrames,
    vacuumSamples,
    events,
  };
}

export interface BreakProgramInput {
  readonly percussionKit: readonly PercussionLaneSpec[];
  readonly sections: readonly PlannedSection[];
  readonly barTicks: Tick;
  readonly stepsPerBar: number;
  readonly seed: number;
  readonly salt: string;
  readonly spq?: readonly [num: number, den: number];
  readonly dropSample?: Sample;
  readonly riserSamples?: number;
}

export interface BreakProgramResult {
  readonly tracks: readonly Track[];
  readonly patterns: readonly Pattern[];
  readonly sectionOrders: Readonly<Record<string, readonly SectionOrderEntry[]>>;
  readonly laneNeeds: Readonly<Record<string, string>>;
  readonly vacuumFrames: number;
  readonly stutterRiser?: StutterGateRiserResult;
}

const INTRO_PAPER_GRIDS: readonly string[] = [
  'x...x...x...x...',
  'x.....x...x.....',
  'x...x.....x.x...',
];

const INTRO_SCRAPE_GRIDS: readonly string[] = [
  '....~.......~...',
  '......~.......~.',
  '..~.......~.....',
];

const GHOST_FILL_TAILS: Readonly<Record<string, readonly string[]>> = {
  kick: ['..x.', '.x..', 'x..x', '...x'],
  snare: ['~x~X', '~~X~', 'x~X~', '~xX.'],
  paper: ['xxxx', 'X.xx', 'xxXx', 'x.xX'],
  scrape: ['~.~.', '.x~.', 'x.~.', '..~x'],
};

function fitGridToBar(grid: string, stepsPerBar: number): string {
  if (grid.length === stepsPerBar) return grid;
  if (grid.length > stepsPerBar) return grid.slice(0, stepsPerBar);
  let out = grid;
  while (out.length < stepsPerBar) {
    out += grid;
  }
  return out.slice(0, stepsPerBar);
}

function yieldDownbeat(grid: string): string {
  if (grid.length === 0) return grid;
  return '.' + grid.slice(1);
}

function trimPreHush(grid: string): string {
  if (grid.length <= 2) return grid;
  return grid.slice(0, grid.length - 2) + '..';
}

function thinOutroGrid(grid: string): string {
  if (grid.length <= 8) return grid;
  const head = grid.slice(0, Math.floor(grid.length / 2));
  return head + '.'.repeat(grid.length - head.length);
}

function stripAccentsToGhosts(grid: string): string {
  let out = '';
  for (let i = 0; i < grid.length; i++) {
    const ch = grid[i];
    out += ch === 'X' || ch === 'x' ? '~' : ch;
  }
  return out;
}

function applyBarEndGhostFill(grid: string, trackId: string, rng: Xoshiro128): string {
  if (grid.length < 8) return grid;
  const pool = GHOST_FILL_TAILS[trackId] ?? GHOST_FILL_TAILS.snare;
  const tail = pool[rng.nextInt(pool.length)];
  const cut = Math.max(0, grid.length - tail.length);
  return grid.slice(0, cut) + tail.slice(0, grid.length - cut);
}

function pickFromPool(
  trackId: string,
  pool: readonly string[],
  salt: string,
  seed: number,
  bar: number,
  purpose: string,
): { readonly grid: string; readonly rng: Xoshiro128 } {
  const s = deriveMusicSeed({
    salt,
    seed,
    trackId,
    bar,
    step: 0,
    purpose,
  });
  const rng = new Xoshiro128(s);
  return { grid: pool[rng.nextInt(pool.length)], rng };
}

/**
 * Deterministically program syncopated 16-step breakbeat & Atelier-slice patterns
 * across all section roles (`intro`, `theme`, `build`, `hush`, `drop`, `break`, `outro`),
 * with bar-end ghost fills and clean `hush` dropout.
 */
export function programBreakPatterns(input: BreakProgramInput): BreakProgramResult {
  if (!Number.isInteger(input.seed)) {
    throw new Error(`programBreakPatterns: seed must be an integer, got ${input.seed}`);
  }
  if (typeof input.salt !== 'string' || input.salt.length === 0) {
    throw new Error('programBreakPatterns: salt must be a non-empty string');
  }

  const tracks: Track[] = [];
  const laneNeeds: Record<string, string> = {};

  for (const lane of input.percussionKit) {
    tracks.push({
      id: lane.trackId,
      role: 'perc',
      mixRole: lane.mixRole,
      instrument: lane.vaultId,
      bus: lane.bus,
      drumKey: lane.drumKey,
      gainCdB: lane.gainCdB,
      swingPct: lane.swingPct,
      pocketUs: lane.pocketUs,
      sigmaUs: lane.sigmaUs,
    });
    laneNeeds[lane.trackId] = lane.need;
  }

  const patterns: Pattern[] = [];
  const patternByKey = new Map<string, string>();
  const ensurePattern = (prefix: string, grid: string): string => {
    const key = `${prefix}::${grid}`;
    const existing = patternByKey.get(key);
    if (existing) return existing;
    const id = `${prefix}_${String(patterns.length).padStart(3, '0')}`;
    patternByKey.set(key, id);
    patterns.push({ id, lengthTicks: input.barTicks, grid });
    return id;
  };

  const sectionOrders: Record<string, SectionOrderEntry[]> = {};

  for (const sec of input.sections) {
    const orders: SectionOrderEntry[] = [];

    // Clean dropout during `hush` so the 8th-note hard-mute vacuum enters unobstructed.
    if (sec.role === 'hush') {
      sectionOrders[sec.id] = orders;
      continue;
    }

    for (let relBar = 0; relBar < sec.bars; relBar++) {
      const absBar = sec.startBar + relBar;
      const isLastBarInSection = relBar === sec.bars - 1;

      for (const lane of input.percussionKit) {
        if (sec.role === 'intro') {
          if (lane.trackId === 'paper') {
            const { grid } = pickFromPool(
              lane.trackId,
              INTRO_PAPER_GRIDS,
              input.salt,
              input.seed,
              absBar,
              'brk_intro',
            );
            const fitted = fitGridToBar(grid, input.stepsPerBar);
            const patId = ensurePattern(`p_brk_${lane.trackId}_intro`, fitted);
            orders.push({ trackId: lane.trackId, patternId: patId, atBar: relBar, repeat: 1 });
          } else if (lane.trackId === 'scrape') {
            const { grid } = pickFromPool(
              lane.trackId,
              INTRO_SCRAPE_GRIDS,
              input.salt,
              input.seed,
              absBar,
              'brk_intro',
            );
            const fitted = fitGridToBar(grid, input.stepsPerBar);
            const patId = ensurePattern(`p_brk_${lane.trackId}_intro`, fitted);
            orders.push({ trackId: lane.trackId, patternId: patId, atBar: relBar, repeat: 1 });
          } else if (lane.trackId === 'snare' && isLastBarInSection && sec.bars >= 2) {
            const pickupGrid = fitGridToBar('............~.~x', input.stepsPerBar);
            const patId = ensurePattern(`p_brk_${lane.trackId}_intro_pick`, pickupGrid);
            orders.push({ trackId: lane.trackId, patternId: patId, atBar: relBar, repeat: 1 });
          }
          continue;
        }

        if (sec.role === 'theme') {
          const { grid, rng } = pickFromPool(
            lane.trackId,
            lane.grids.theme,
            input.salt,
            input.seed,
            absBar,
            'brk_theme',
          );
          let fitted = fitGridToBar(grid, input.stepsPerBar);
          if (isLastBarInSection && (lane.trackId === 'snare' || lane.trackId === 'paper')) {
            fitted = applyBarEndGhostFill(fitted, lane.trackId, rng);
          }
          const patId = ensurePattern(`p_brk_${lane.trackId}_theme`, fitted);
          orders.push({ trackId: lane.trackId, patternId: patId, atBar: relBar, repeat: 1 });
          continue;
        }

        if (sec.role === 'build') {
          const { grid, rng } = pickFromPool(
            lane.trackId,
            lane.grids.build,
            input.salt,
            input.seed,
            absBar,
            'brk_build',
          );
          let fitted = fitGridToBar(grid, input.stepsPerBar);
          if (isLastBarInSection) {
            fitted = trimPreHush(applyBarEndGhostFill(fitted, lane.trackId, rng));
          } else if (rng.nextInt(2) === 0) {
            fitted = applyBarEndGhostFill(fitted, lane.trackId, rng);
          }
          const patId = ensurePattern(`p_brk_${lane.trackId}_build`, fitted);
          orders.push({
            trackId: lane.trackId,
            patternId: patId,
            atBar: relBar,
            repeat: 1,
            ...(isLastBarInSection ? { fill: 'dropout' as const } : {}),
          });
          continue;
        }

        if (sec.role === 'drop') {
          const { grid, rng } = pickFromPool(
            lane.trackId,
            lane.grids.drop,
            input.salt,
            input.seed,
            absBar,
            'brk_drop',
          );
          let fitted = fitGridToBar(grid, input.stepsPerBar);
          if (relBar === 0) {
            // Yield step 0 to the 4-layer S2 impact cue (snare + glass crack + metallic bar + mono sub).
            fitted = yieldDownbeat(fitted);
          } else if (relBar % 2 === 1 || isLastBarInSection) {
            fitted = applyBarEndGhostFill(fitted, lane.trackId, rng);
          }
          const patId = ensurePattern(`p_brk_${lane.trackId}_drop`, fitted);
          orders.push({ trackId: lane.trackId, patternId: patId, atBar: relBar, repeat: 1 });
          continue;
        }

        if (sec.role === 'break') {
          if (lane.trackId === 'kick') continue;
          const { grid } = pickFromPool(
            lane.trackId,
            lane.grids.theme,
            input.salt,
            input.seed,
            absBar,
            'brk_break',
          );
          let fitted = fitGridToBar(grid, input.stepsPerBar);
          if (lane.trackId === 'snare') {
            fitted = stripAccentsToGhosts(fitted);
          }
          const patId = ensurePattern(`p_brk_${lane.trackId}_break`, fitted);
          orders.push({ trackId: lane.trackId, patternId: patId, atBar: relBar, repeat: 1 });
          continue;
        }

        // `outro`: tail-off across bar 0 first half, leaving clean decay tail afterward
        if (sec.role === 'outro' && relBar === 0 && lane.trackId !== 'kick') {
          const { grid } = pickFromPool(
            lane.trackId,
            lane.grids.theme,
            input.salt,
            input.seed,
            absBar,
            'brk_outro',
          );
          let fitted = thinOutroGrid(fitGridToBar(grid, input.stepsPerBar));
          if (lane.trackId === 'snare') {
            fitted = stripAccentsToGhosts(fitted);
          }
          const patId = ensurePattern(`p_brk_${lane.trackId}_outro`, fitted);
          orders.push({ trackId: lane.trackId, patternId: patId, atBar: relBar, repeat: 1 });
        }
      }
    }

    sectionOrders[sec.id] = orders;
  }

  const spq = input.spq ?? ([16_000, 1] as const);
  const vacuumFrames = computeEighthNoteVacuumFrames(spq);
  const stutterRiser =
    input.dropSample !== undefined
      ? buildStutterGateRiserEvents({
          dropSample: input.dropSample,
          spq,
          seed: input.seed,
          salt: input.salt,
          riserSamples: input.riserSamples,
          vacuumFrames,
        })
      : undefined;

  return {
    tracks,
    patterns,
    sectionOrders,
    laneNeeds,
    vacuumFrames,
    ...(stutterRiser !== undefined ? { stutterRiser } : {}),
  };
}
