/**
 * ADAPTER: the Texel Inspector's answer for one texel.
 *
 * Native: `explainTexel` of `@sakugra/pixel-renderer`. It re-runs the kernel on the cell
 * with a trace, so the answer names the owner candidates and their scores, the occlusion-ink
 * measure against each neighbour, the rule flags, and what every pass did to the texel.
 * The cell explained is the cell the sheet holds: same scene, camera, look, stroke modes,
 * render options and applied PixelPatch edits.
 * Pure, no Node or DOM imports.
 */
import { DIRS_8, OCCLUSION_GROUP, PART_CLASS, hashFrameScene } from '@sakugra/contracts';
import { DEFAULT_OPTIONS, decideStrokeModes, explainTexel, resolvePatches, type PatchTarget, type SheetJob, type TexelExplanation } from '@sakugra/pixel-renderer';

export type { InkPair, OwnerCandidate, TexelExplanation, TexelStage } from '@sakugra/pixel-renderer';

export const EXPLAIN_TEXEL_SOURCE = 'pixel-renderer explainTexel';

const GROUP_NAMES: Record<number, string> = Object.fromEntries(Object.entries(OCCLUSION_GROUP).map(([k, v]) => [v, k]));
const CLASS_NAMES: Record<number, string> = Object.fromEntries(Object.entries(PART_CLASS).map(([k, v]) => [v, k]));

export function occlusionGroupName(group: number): string {
  return GROUP_NAMES[group] ?? `group_${group}`;
}

export function partClassName(partClass: number): string {
  return CLASS_NAMES[partClass] ?? `class_${partClass}`;
}

/** The PatchTarget of cell (row, col) of a sheet job: what a PixelPatch is checked against. */
export function cellPatchTarget(job: SheetJob, row: number, col: number, geometryHash?: string): PatchTarget {
  return { clip_id: job.anim, dir: DIRS_8[row], frame: col, geometry_hash: geometryHash ?? hashFrameScene(job.scenes[col]), cell_w: job.camera.cell_w, cell_h: job.camera.cell_h, palette_size: job.palette.colors.length };
}

/** Explain texel (x, y) of cell (row, col) of a sheet job, exactly as `exportSheet(job)` draws it. */
export function explainSheetTexel(job: SheetJob, row: number, col: number, x: number, y: number): TexelExplanation {
  const modes = decideStrokeModes(job.scenes, job.camera, row);
  let opts = job.options ?? DEFAULT_OPTIONS;
  if (job.patches && job.patches.length > 0) {
    const { edits } = resolvePatches(job.patches, cellPatchTarget(job, row, col));
    if (edits.length > 0) opts = { ...opts, edits };
  }
  return explainTexel(job.scenes[col], job.camera, row, job.look, job.ramps, modes, x, y, opts);
}
