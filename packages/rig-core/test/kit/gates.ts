/**
 * The in-process half of sakugra-gate for a baked bundle: gates 3 to 7 are pure functions
 * of the export data, so the tests run them without touching the disk. Gates 1, 2 and 8 need
 * stripcheck.py, fresh Node processes and Godot; scripts/bake.ts runs those.
 */
import { decodePng, type GateResult, type Image } from '@sakugra/contracts';
import { gate3OrphansClearance, gate4LimbWidthSeams, gate5Motion, gate6LoopFixedPoint, gate7Normals, type ExportData } from '../../../../tools/sakugra-gate/src/gates.ts';
import type { ExportBundle } from './bundle.ts';

export function exportData(b: ExportBundle): ExportData {
  const png = (ref: { path: string } | null): Image | null => (ref ? decodePng(b.files[ref.path]) : null);
  return { manifest: b.manifest, telemetry: b.telemetry, diffuse: png(b.manifest.files.diffuse)!, normal: png(b.manifest.files.normal), emission: png(b.manifest.files.emission), fileHashes: b.hashes };
}

export function pureGates(b: ExportBundle): GateResult[] {
  const d = exportData(b);
  return [gate3OrphansClearance(d), gate4LimbWidthSeams(d), gate5Motion(d), gate6LoopFixedPoint(d), gate7Normals(d)];
}

/** Failures of the pure gates, one line each (empty = all pass or skip). */
export function gateFailures(b: ExportBundle): string[] {
  return pureGates(b).flatMap((g) => (g.status === 'fail' ? g.failures.map((f) => `gate ${g.id}: ${f}`) : []));
}

/** Cells of the emission sheet that carry no opaque texel, as "row,col" (gate 1 rejects any). */
export function emptyEmissionCells(b: ExportBundle): string[] {
  const d = exportData(b);
  const [W, H] = b.manifest.cell;
  const out: string[] = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < b.manifest.columns; col++) {
      let n = 0;
      if (d.emission) for (let y = 0; y < H && !n; y++) for (let x = 0; x < W; x++) if (d.emission.rgba[((row * H + y) * d.emission.width + col * W + x) * 4 + 3]) n++;
      if (!n) out.push(`${row},${col}`);
    }
  }
  return out;
}
