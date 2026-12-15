/**
 * Atelier Kit Percussion Expander (`compose/drums.ts`).
 *
 * Expands honest physical percussion lanes (`perc:low_drum`, `perc:brush_hit`,
 * `perc:paper_air`, `perc:pen_scrape`) from the cartridge's 3+3+2 groove tables
 * with section-aware builds, complete `hush` dropout, and drop impact clearance.
 */
import {
  Xoshiro128,
  deriveMusicSeed,
  type Pattern,
  type SectionOrderEntry,
  type Tick,
  type Track,
} from '@sakugra/contracts';
import type { AuthoredSonicCartridge, PercussionLaneSpec } from '../cartridges/burinFelt.ts';
import type { PlannedSection } from './form.ts';

export interface DrumsPlanInput {
  readonly cartridge: AuthoredSonicCartridge;
  readonly sections: readonly PlannedSection[];
  readonly barTicks: Tick;
  readonly stepsPerBar: number;
  readonly seed: number;
  readonly salt: string;
}

export interface DrumsPlanResult {
  readonly tracks: readonly Track[];
  readonly patterns: readonly Pattern[];
  readonly sectionOrders: Readonly<Record<string, readonly SectionOrderEntry[]>>;
  readonly laneNeeds: Readonly<Record<string, string>>;
}

/** Fit a 16-step canonical grid cleanly to `stepsPerBar` (e.g. 16 for 4/4, 12 for 3/4). */
function fitGridToBar(grid: string, stepsPerBar: number): string {
  if (grid.length === stepsPerBar) return grid;
  if (grid.length > stepsPerBar) return grid.slice(0, stepsPerBar);
  let out = grid;
  while (out.length < stepsPerBar) {
    out += grid;
  }
  return out.slice(0, stepsPerBar);
}

/** Mute step 0 of a grid on the exact impact bar so the 4-layer S2 impact owns `dropSample`. */
function yieldDownbeat(grid: string): string {
  if (grid.length === 0) return grid;
  return '.' + grid.slice(1);
}

/** Mute the final two 16th steps of the build bar to prepare cleanly for the `hush` section. */
function trimPreHush(grid: string): string {
  if (grid.length <= 2) return grid;
  return grid.slice(0, grid.length - 2) + '..';
}

function pickGrid(
  lane: PercussionLaneSpec,
  pool: readonly string[],
  salt: string,
  seed: number,
  bar: number,
  purpose: string,
): string {
  const s = deriveMusicSeed({
    salt,
    seed,
    trackId: lane.trackId,
    bar,
    step: 0,
    purpose,
  });
  const rng = new Xoshiro128(s);
  return pool[rng.nextInt(pool.length)];
}

/**
 * Generate Atelier Kit percussion tracks, grid patterns, and section orders.
 * Enforces honest need labels (`perc:low_drum`, `perc:brush_hit`, `perc:paper_air`, `perc:pen_scrape`).
 */
export function generateDrums(input: DrumsPlanInput): DrumsPlanResult {
  const tracks: Track[] = [];
  const laneNeeds: Record<string, string> = {};

  for (const lane of input.cartridge.percussionKit) {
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
  const patternById = new Map<string, Pattern>();
  const ensurePattern = (id: string, grid: string): string => {
    if (!patternById.has(id)) {
      const p: Pattern = { id, lengthTicks: input.barTicks, grid };
      patternById.set(id, p);
      patterns.push(p);
    }
    return id;
  };

  const sectionOrders: Record<string, SectionOrderEntry[]> = {};

  for (const sec of input.sections) {
    const orders: SectionOrderEntry[] = [];

    // Complete percussion silence during `intro`, `hush`, and `outro` for wide dynamics & S2 clarity.
    if (sec.role === 'intro' || sec.role === 'hush' || sec.role === 'outro') {
      sectionOrders[sec.id] = orders;
      continue;
    }

    for (const lane of input.cartridge.percussionKit) {
      if (sec.role === 'theme') {
        // In `theme`, run the core 3+3+2 low drum + paper air + gentle brush (hold pen scrape for build/drop).
        if (lane.trackId === 'scrape') continue;
        const baseGrid =
          lane.trackId === 'thump'
            ? lane.grids.theme[0] // Lock signature 3+3+2 `X..x..x.X..x..x.` as theme backbone.
            : pickGrid(lane, lane.grids.theme, input.salt, input.seed, sec.startBar, 'drums_theme');
        const fitted = fitGridToBar(baseGrid, input.stepsPerBar);
        const patId = ensurePattern(`p_drum_${lane.trackId}_theme`, fitted);
        orders.push({ trackId: lane.trackId, patternId: patId, atBar: 0, repeat: sec.bars });
      } else if (sec.role === 'build') {
        // Tension build with all four Atelier Kit textures, clearing final 2 steps before `hush`.
        const baseGrid = pickGrid(lane, lane.grids.build, input.salt, input.seed, sec.startBar, 'drums_build');
        const fitted = trimPreHush(fitGridToBar(baseGrid, input.stepsPerBar));
        const patId = ensurePattern(`p_drum_${lane.trackId}_build`, fitted);
        orders.push({
          trackId: lane.trackId,
          patternId: patId,
          atBar: 0,
          repeat: sec.bars,
          fill: 'dropout',
        });
      } else if (sec.role === 'drop') {
        const baseGrid =
          lane.trackId === 'thump'
            ? lane.grids.drop[0] // Signature 3+3+2 pulse returns at full force.
            : pickGrid(lane, lane.grids.drop, input.salt, input.seed, sec.startBar, 'drums_drop');
        const fitted = fitGridToBar(baseGrid, input.stepsPerBar);

        // Bar 0 of drop yields step 0 to the S2 4-layer impact cue; remaining drop bars hit full.
        const impactBarGrid = yieldDownbeat(fitted);
        const patImpact = ensurePattern(`p_drum_${lane.trackId}_drop_0`, impactBarGrid);
        orders.push({ trackId: lane.trackId, patternId: patImpact, atBar: 0, repeat: 1 });

        if (sec.bars > 1) {
          const patMain = ensurePattern(`p_drum_${lane.trackId}_drop`, fitted);
          orders.push({ trackId: lane.trackId, patternId: patMain, atBar: 1, repeat: sec.bars - 1 });
        }
      }
    }

    sectionOrders[sec.id] = orders;
  }

  return { tracks, patterns, sectionOrders, laneNeeds };
}
