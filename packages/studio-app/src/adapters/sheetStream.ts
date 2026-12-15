/**
 * ADAPTER: cell-by-cell rendering for the live stream.
 *
 * Native: `renderCellWith`, `resolvePatches`, `decideStrokeModes` and `exportSheet` of
 * `@sakugra/pixel-renderer`.
 * A streamed cell is rendered with the job's own render options and with the PixelPatch
 * edits the renderer says apply to that cell, which is what `exportSheet` does for the same
 * cell. `exportSheet` has no per-cell callback and takes no finished cells, so the sheet is
 * rendered a second time for the files; the Render Kernel Worker compares every streamed cell
 * with the exported sheet and reports the result (`cells_match_export`).
 * Pure, no Node or DOM imports.
 */
import { hashFrameScene, paletteRgb } from '@sakugra/contracts';
import { DEFAULT_OPTIONS, cellRgba, decideStrokeModes, exportSheet, renderCellWith, resolvePatches, type CellResult, type PatchReport, type SheetJob } from '@sakugra/pixel-renderer';
import { cellPatchTarget } from './explainTexel.ts';

export const SHEET_STREAM_SOURCE = 'pixel-renderer renderCellWith per cell, then exportSheet (rendered twice, compared)';

export interface StreamedCell {
  row: number;
  col: number;
  cell: CellResult;
  /** 1x RGBA of the diffuse layer, exactly what the sheet holds for this cell. */
  rgba: Uint8Array;
  /** Reports of the job's patches that name this cell (empty when none does). */
  patch_reports: PatchReport[];
}

/** One cell of a sheet job as `exportSheet(job)` draws it. `hashes` caches the FrameScene hash per column. */
export function renderSheetCell(job: SheetJob, row: number, col: number, hashes: string[] = []): { cell: CellResult; patch_reports: PatchReport[] } {
  const modes = decideStrokeModes(job.scenes, job.camera, row);
  return renderSheetCellWith(job, row, col, modes, hashes);
}

function renderSheetCellWith(job: SheetJob, row: number, col: number, modes: ReturnType<typeof decideStrokeModes>, hashes: string[]): { cell: CellResult; patch_reports: PatchReport[] } {
  let opts = job.options ?? DEFAULT_OPTIONS;
  let reports: PatchReport[] = [];
  if (job.patches && job.patches.length > 0) {
    const target = cellPatchTarget(job, row, col, (hashes[col] ??= hashFrameScene(job.scenes[col])));
    const mine = job.patches.filter((p) => p.clip_id === target.clip_id && p.dir === target.dir && p.frame === target.frame);
    if (mine.length > 0) {
      const r = resolvePatches(mine, target);
      reports = r.reports;
      if (r.edits.length > 0) opts = { ...opts, edits: r.edits };
    }
  }
  return { cell: renderCellWith(job.scenes[col], job.camera, row, job.look, job.ramps, modes, opts), patch_reports: reports };
}

/** Render the cells of a sheet one at a time, rows in the given order. */
export function* streamCells(job: SheetJob, rowOrder: readonly number[]): Generator<StreamedCell> {
  const rgb = paletteRgb(job.palette);
  const hashes: string[] = [];
  for (const row of rowOrder) {
    const modes = decideStrokeModes(job.scenes, job.camera, row);
    for (let col = 0; col < job.scenes.length; col++) {
      const { cell, patch_reports } = renderSheetCellWith(job, row, col, modes, hashes);
      yield { row, col, cell, rgba: cellRgba(cell, rgb), patch_reports };
    }
  }
}

/** The canonical sheet export (files, manifest and the rendered sheet with its patch reports). */
export function finishSheet(job: SheetJob): ReturnType<typeof exportSheet> {
  return exportSheet(job);
}
