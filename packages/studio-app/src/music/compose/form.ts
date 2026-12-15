/**
 * Climax-Backwards Musical Form Planner (`compose/form.ts`).
 *
 * Places `intro -> theme -> build -> hush -> drop -> outro` around the solved `dropBar`
 * so `hush` immediately precedes `drop`, `drop` begins on the exact climax downbeat
 * (`60%..85%` of runtime), and all bars `[0, totalBars)` are tiled contiguously.
 */
import type { Permille, SectionRole } from '@sakugra/contracts';

export interface PlannedSection {
  readonly id: string;
  readonly role: SectionRole;
  readonly startBar: number;
  readonly bars: number;
  readonly energy: Permille;
}

const SECTION_ENERGY: Readonly<Record<SectionRole, Permille>> = {
  intro: 250,
  theme: 550,
  build: 750,
  hush: 120,
  drop: 1000,
  break: 480,
  outro: 200,
};

/**
 * Plan a climax-backwards form tiling `[0, totalBars)` around `dropBar`.
 *
 * For the canonical Burin Nocturne slice (`totalBars = 12`, `dropBar = 8`), this emits:
 * `intro (0..2) -> theme (2..6) -> build (6..7) -> hush (7..8) -> drop (8..11) -> outro (11..12)`.
 */
export function planForm(totalBars: number, dropBar: number): readonly PlannedSection[] {
  if (!Number.isInteger(totalBars) || totalBars < 2) {
    throw new Error(`planForm: totalBars must be an integer >= 2, got ${totalBars}`);
  }
  if (!Number.isInteger(dropBar) || dropBar < 1 || dropBar >= totalBars) {
    throw new Error(`planForm: dropBar (${dropBar}) must sit in 1..${totalBars - 1}`);
  }

  const sections: PlannedSection[] = [];
  const pushSection = (role: SectionRole, startBar: number, bars: number): void => {
    if (bars <= 0) return;
    sections.push({
      id: role,
      role,
      startBar,
      bars,
      energy: SECTION_ENERGY[role],
    });
  };

  // Pre-drop planning worked backwards from `dropBar`.
  const hushBars = 1;
  const preRem = dropBar - hushBars;

  let introBars = 0;
  let themeBars = 0;
  let buildBars = 0;

  if (preRem >= 7) {
    buildBars = preRem >= 10 ? 2 : 1;
    const beforeBuild = preRem - buildBars;
    introBars = Math.min(4, Math.max(1, Math.floor(beforeBuild / 3)));
    themeBars = beforeBuild - introBars;
  } else if (preRem >= 4) {
    buildBars = 1;
    introBars = 1;
    themeBars = preRem - buildBars - introBars;
  } else if (preRem === 3) {
    buildBars = 1;
    themeBars = 2;
  } else if (preRem === 2) {
    buildBars = 1;
    themeBars = 1;
  } else if (preRem === 1) {
    buildBars = 1;
  }

  let cursor = 0;
  pushSection('intro', cursor, introBars);
  cursor += introBars;
  pushSection('theme', cursor, themeBars);
  cursor += themeBars;
  pushSection('build', cursor, buildBars);
  cursor += buildBars;
  pushSection('hush', cursor, hushBars);
  cursor += hushBars;

  // Post-drop planning from `dropBar` to `totalBars`.
  const postBars = totalBars - dropBar;
  const outroBars = postBars >= 6 ? 2 : postBars >= 2 ? 1 : 0;
  const dropBars = postBars - outroBars;

  pushSection('drop', cursor, dropBars);
  cursor += dropBars;
  pushSection('outro', cursor, outroBars);
  cursor += outroBars;

  if (cursor !== totalBars) {
    throw new Error(`planForm: internal tiling mismatch (${cursor} !== ${totalBars})`);
  }

  return sections;
}
