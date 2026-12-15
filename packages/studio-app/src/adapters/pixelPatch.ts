/**
 * ADAPTER: PixelPatch touch-up (brush strokes with undo and redo).
 *
 * Native: `applyPixelPatch` (the editor preview on a finished cell, with its report and gate
 * checks), `checkPixelPatch` and `SheetJob.patches` of `@sakugra/pixel-renderer`, which
 * draws a patch inside the kernel when the sheet is exported.
 * A patch reaches an export as a recipe parameter (`px`): the text form below is part of the
 * canonical recipe reference written to `telemetry.recipe`, so the CLI and gate 2 reproduce a
 * patched sheet from the reference alone. The renderer decides whether a patch applies: a
 * patch painted on other geometry is reported `stale` and is not drawn.
 * This file holds the brush history and the text form. Pure, no Node or DOM imports.
 */
import { DIRS_8, PixelPatch, assertValid, type Dir } from '@sakugra/contracts';
import { applyPixelPatch, type CellResult, type PatchReport, type PatchResult, type PatchTarget } from '@sakugra/pixel-renderer';

export type { PatchReport, PatchResult, PatchTarget } from '@sakugra/pixel-renderer';

export const PIXEL_PATCH_SOURCE = 'pixel-renderer applyPixelPatch (preview) and SheetJob.patches (export)';

export interface PatchEdit {
  x: number;
  y: number;
  /** Palette index, or -1 to erase. */
  index: number;
}

/** One brush stroke: the edits it made, in order (a texel appears at most once per stroke). */
export type Stroke = PatchEdit[];

/** Undo/redo history of brush strokes on one cell. */
export class PatchHistory {
  private done: Stroke[] = [];
  private undone: Stroke[] = [];
  private open: Map<string, PatchEdit> | null = null;

  /** A history holding `edits` as one committed stroke (how a patch read from a recipe reference comes back). */
  static fromEdits(edits: readonly PatchEdit[]): PatchHistory {
    const h = new PatchHistory();
    if (edits.length > 0) h.done.push(edits.map((e) => ({ x: e.x, y: e.y, index: e.index })));
    return h;
  }

  /** Start a stroke (pointer down). */
  begin(): void {
    this.open = new Map();
  }

  /** Paint one texel inside the open stroke. Repeats on the same texel keep the last index. */
  paint(x: number, y: number, index: number): void {
    if (!this.open) this.begin();
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0) throw new Error('paint: texel must be a non-negative integer position');
    if (!Number.isInteger(index) || index < -1 || index > 254) throw new Error('paint: index must be a palette index or -1');
    this.open!.set(`${x},${y}`, { x, y, index });
  }

  /** Close the stroke (pointer up). An empty stroke leaves no history entry. */
  commit(): boolean {
    const s = this.open ? [...this.open.values()] : [];
    this.open = null;
    if (s.length === 0) return false;
    this.done.push(s);
    this.undone = [];
    return true;
  }

  /** Drop the open stroke without a history entry. */
  abort(): void {
    this.open = null;
  }

  get canUndo(): boolean {
    return this.done.length > 0;
  }
  get canRedo(): boolean {
    return this.undone.length > 0;
  }
  get strokeCount(): number {
    return this.done.length;
  }

  undo(): boolean {
    const s = this.done.pop();
    if (!s) return false;
    this.undone.push(s);
    return true;
  }

  redo(): boolean {
    const s = this.undone.pop();
    if (!s) return false;
    this.done.push(s);
    return true;
  }

  clear(): void {
    this.done = [];
    this.undone = [];
    this.open = null;
  }

  /** Net edits of the committed strokes plus the open one: the last write per texel, sorted by y then x. */
  edits(): PatchEdit[] {
    const last = new Map<string, PatchEdit>();
    for (const s of this.done) for (const e of s) last.set(`${e.x},${e.y}`, e);
    if (this.open) for (const e of this.open.values()) last.set(`${e.x},${e.y}`, e);
    return [...last.values()].sort((a, b) => a.y - b.y || a.x - b.x);
  }

  /** The contract PixelPatch for these edits, or null when there are none. */
  toPatch(geometry_hash: string, clip_id: string, row: number, frame: number): PixelPatch | null {
    const edits = this.edits();
    if (edits.length === 0) return null;
    const patch: PixelPatch = { geometry_hash, clip_id, dir: DIRS_8[row], frame, edits };
    assertValid(PixelPatch, patch, 'PixelPatch');
    return patch;
  }
}

/**
 * The editor preview: `patch` painted on a finished cell by the renderer's own
 * `applyPixelPatch`. The cell comes back untouched, with the reason, when the patch does not
 * apply (other geometry, another cell, an edit on the 1 px border or off the palette).
 */
export function previewPatch(cell: CellResult, patch: PixelPatch, target: PatchTarget): PatchResult {
  return applyPixelPatch(cell, patch, target);
}

// ------------------------------------------------------------------ text form (the `px` recipe parameter)

/** Longest `px` value a recipe accepts. A patched texel costs about 9 characters, a patched cell 70 more. */
export const PATCHES_MAX_LENGTH = 8000;

const EDIT = '\\d{1,3}\\.\\d{1,3}\\.(?:-1|\\d{1,3})';
const ONE = `(?:${DIRS_8.join('|')})/\\d{1,3}/[0-9a-f]{64}/${EDIT}(?:,${EDIT})*`;
/** Pattern source of the whole `px` value. */
export const PATCHES_PATTERN = `(?:${ONE}(?:;(?!$)|$))*`;
const ONE_RE = new RegExp(`^${ONE}$`);

/**
 * Canonical text of a patch list: `dir/frame/geometry_hash/x.y.index,...` per patch, patches
 * joined by `;`, sorted by direction row, frame and hash; edits sorted by y then x, the last
 * write per texel kept. Empty string = no patch. The clip id is not written: a recipe's
 * patches are always for its own clip.
 */
export function formatPatches(patches: readonly PixelPatch[]): string {
  const cells = new Map<string, { dir: Dir; frame: number; hash: string; edits: Map<string, PatchEdit> }>();
  for (const p of patches) {
    const key = `${p.dir}/${p.frame}/${p.geometry_hash}`;
    let c = cells.get(key);
    if (!c) cells.set(key, (c = { dir: p.dir, frame: p.frame, hash: p.geometry_hash, edits: new Map() }));
    for (const e of p.edits) c.edits.set(`${e.x},${e.y}`, { x: e.x, y: e.y, index: e.index });
  }
  return [...cells.values()]
    .sort((a, b) => DIRS_8.indexOf(a.dir) - DIRS_8.indexOf(b.dir) || a.frame - b.frame || (a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0))
    .map((c) => `${c.dir}/${c.frame}/${c.hash}/${[...c.edits.values()].sort((a, b) => a.y - b.y || a.x - b.x).map((e) => `${e.x}.${e.y}.${e.index}`).join(',')}`)
    .join(';');
}

/** Read the text form back into contract PixelPatch objects for clip `clip_id`. Throws on a malformed value. */
export function parsePatches(text: string, clip_id: string): PixelPatch[] {
  if (text === '') return [];
  const out: PixelPatch[] = [];
  for (const item of text.split(';')) {
    if (!ONE_RE.test(item)) throw new Error(`bad PixelPatch "${item.slice(0, 40)}" (expected dir/frame/geometry_hash/x.y.index,...)`);
    const [dir, frame, hash, list] = item.split('/');
    const edits = list.split(',').map((e) => {
      const [x, y, index] = e.split('.').map(Number);
      return { x, y, index };
    });
    const patch: PixelPatch = { geometry_hash: hash, clip_id, dir: dir as Dir, frame: Number(frame), edits };
    assertValid(PixelPatch, patch, 'PixelPatch');
    out.push(patch);
  }
  return out;
}
