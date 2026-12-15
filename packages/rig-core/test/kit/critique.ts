/**
 * Bridge from a baked bundle to the pixel-only critique of src/critique.ts.
 */
import { critiqueSheet, type CritiqueLimits, type CritiqueReport, type CritiqueSheet } from '../../src/index.ts';
import type { ExportBundle } from './bundle.ts';
import { exportData } from './gates.ts';

const STEPPING = ['walk_unarmed', 'walk_armed', 'run_armed', 'hobble', 'crouch_creep'];

/** The sheets of a bundle as the critique reads them. `lit` follows the manifest: an emission sheet was declared. */
export function sheetOf(b: ExportBundle): CritiqueSheet {
  const d = exportData(b);
  return {
    cell: [b.manifest.cell[0], b.manifest.cell[1]],
    columns: b.manifest.columns,
    rows: 8,
    diffuse: d.diffuse,
    emission: d.emission,
    lit: d.emission !== null,
    loop: b.manifest.loop,
    locomotion: STEPPING.includes(b.manifest.anim),
  };
}

export function critiqueBundle(b: ExportBundle, limits?: CritiqueLimits): CritiqueReport {
  return critiqueSheet(sheetOf(b), limits);
}
