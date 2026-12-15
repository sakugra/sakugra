/**
 * ADAPTER: the 8-direction ring preview and its GIF file.
 *
 * Native: `ringGif`, `RING_SLOTS` and `ringDelays` of `@sakugra/pixel-renderer`. The GIF
 * is encoded from the cells of the exported sheet (`SheetResult.cells`), so every frame is
 * the sheet's own texels, enlarged by an integer, over a Sakugra floor tone.
 * The on-canvas ring player in the Review deck uses the same compass slots; `frameAt` is its
 * clock (the Godot importer's timing: `rel_duration / fps` seconds per frame).
 * Pure, no Node or DOM imports.
 */
import { type PaletteSpec } from '@sakugra/contracts';
import { RING_SLOTS, ringDelays, ringGif, type CellResult, type RingGifOptions, type RingTiming } from '@sakugra/pixel-renderer';

export const RING_GIF_SOURCE = 'pixel-renderer ringGif';

export type { RingGifOptions, RingTiming };

/** Grid position [column, row] of a direction row index on the 3 x 3 compass (the centre is free; `s` faces the viewer, so it sits at the bottom). */
export function ringSlot(row: number): [number, number] {
  const s = RING_SLOTS[row];
  if (s === undefined) throw new Error(`no direction row ${row}`);
  return [s[0], s[1]];
}

export interface RingGif {
  bytes: Uint8Array;
  /** Logical screen size read back from the GIF header. */
  width: number;
  height: number;
  frames: number;
  /** Delay of each frame, centiseconds. */
  delays_cs: number[];
}

/**
 * GIF timing of an exported sheet. A frame lasts `rel_duration / fps` seconds (the manifest
 * and Godot importer rule), so the unit `ringGif` multiplies each `rel_duration` by is
 * `1000 / fps` milliseconds. It is NOT the clip's `base_tick_ms` (the 5 ms dense tick): with
 * that, a clip whose durations are all 1 would play at the GIF minimum of 20 ms a frame.
 */
export function ringTiming(fps: number, rel_durations: readonly number[]): RingTiming {
  if (!(fps > 0) || !Number.isFinite(fps)) throw new Error('ring GIF: fps must be a positive number');
  return { base_tick_ms: 1000 / fps, rel_durations: [...rel_durations] };
}

/** The ring GIF of a rendered sheet (`cells[row][key]`, eight rows in DIRS_8 order). */
export function ringGifOf(cells: CellResult[][], palette: PaletteSpec, timing: RingTiming, opts: RingGifOptions = {}): RingGif {
  const bytes = ringGif(cells, palette, timing, opts);
  const layout = opts.layout ?? 'ring';
  const delays = layout === 'ring' ? ringDelays(timing) : new Array<number>(8).fill(opts.turn_delay_cs ?? 14);
  return { bytes, width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8), frames: delays.length, delays_cs: delays };
}

/**
 * Frame shown at time `t_ms` of a looping clip. Each frame lasts `rel_duration / fps`
 * seconds, which is how the Godot importer times an exported sheet.
 */
export function frameAt(t_ms: number, fps: number, relDurations: readonly number[]): number {
  if (relDurations.length === 0 || !(fps > 0)) return 0;
  const unit = 1000 / fps;
  let total = 0;
  for (const d of relDurations) total += d * unit;
  let t = t_ms % total;
  if (t < 0) t += total;
  for (let i = 0; i < relDurations.length; i++) {
    t -= relDurations[i] * unit;
    if (t < 0) return i;
  }
  return relDurations.length - 1;
}
