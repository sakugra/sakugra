/**
 * The Render Kernel: everything the Render Kernel Worker does, written against a small host
 * interface so the same code runs in a real Web Worker (worker.ts) and directly under Node
 * in tests. It runs the registered recipes with the pure CPU kernel and nothing else: no
 * canvas, no WebGL, no clock in anything that reaches a pixel or a hash.
 *
 * A live job streams every 1x cell as it is rendered (the focus row first) plus an enlarged
 * view of the focus cell, then exports the sheet through the recipe's own `finish`, which
 * is the exact call path of the CLI. The streamed cells are compared with the exported
 * sheet before `done` is posted.
 */
import { PALETTES, PixelPatch, RAMP_SPECS, assertValid, decodePng, hashFrameScene, paletteRgb, sha256Hex, standardCamera, type FrameScene, type PaletteSpec, type RampSpec } from '@sakugra/contracts';
import { DEFAULT_OPTIONS, TRANSPARENT, cellRgba, decideStrokeModes, renderCellWith, renderSheet, type CellResult } from '@sakugra/pixel-renderer';
import { PRESET_STATES, getCastPreset, listCastPresets, presetScene } from '../adapters/castPresets.ts';
import { cellPatchTarget, explainSheetTexel } from '../adapters/explainTexel.ts';
import { DEFAULT_LOOK, getLook, listLooks } from '../adapters/looks.ts';
import { previewPatch } from '../adapters/pixelPatch.ts';
import { FLOOR_TONES, PLATE_SCALES, PLATE_SCALE_DEFAULT, diffCount, enlargeCell, indexedCell, paletteOf, plate2up } from '../adapters/plates.ts';
import { PORTRAIT_RAMP_SPEC, portraitOf } from '../adapters/portrait.ts';
import { ringGifOf, ringTiming } from '../adapters/ringGif.ts';
import { finishSheet, streamCells } from '../adapters/sheetStream.ts';
import { adapterStatus } from '../adapters/status.ts';
import { listRecipes, resolveRecipe } from '../recipePacks.ts';
import { type RecipePlan } from '../recipes.ts';
import { type BakeReply, type BakeRequest, type InspectRequest, type JobRequest, type KernelEvent, type KernelRequest, type PatchOutcome, type PatchPreviewRequest, type PlanPreview, type PlateRequest, type PortraitRequest, type PresetRequest, type RingGifRequest } from './protocol.ts';

export interface KernelHost {
  post: (event: KernelEvent, transfer?: ArrayBufferLike[]) => void;
  /** Return to the event loop once, so a queued `cancel` can be delivered. */
  yieldNow: () => Promise<void>;
  /** Wall clock in ms, for timing read-outs only. */
  now: () => number;
  /** Class name of the global scope (`DedicatedWorkerGlobalScope` in a worker). */
  scope: string;
}

const HEX6 = /^[0-9a-f]{6}$/;

function previewMesh(scene: FrameScene, ramps: RampSpec, palette: PaletteSpec): PlanPreview['meshes'][number] {
  const rgb = paletteRgb(palette);
  const nTri = scene.indices.length / 3;
  const colors = new Uint8Array(nTri * 3);
  for (let t = 0; t < nTri; t++) {
    const ramp = ramps.ramps[scene.triMaterialId[t]];
    const index = ramp ? ramp.indices[ramp.indices.length >> 1] : ramps.ink;
    colors[t * 3] = rgb[index * 3];
    colors[t * 3 + 1] = rgb[index * 3 + 1];
    colors[t * 3 + 2] = rgb[index * 3 + 2];
  }
  return { positions: Float32Array.from(scene.positions), indices: scene.indices.slice(), colors };
}

function planPreview(plan: RecipePlan): PlanPreview {
  const { preset, clip, track, dense, dense_source, key_ticks, pipeline } = plan.preview;
  const bones = preset.skeleton.bones;
  const copyDense = (d: typeof dense): PlanPreview['dense'] => (d ? { tick_ms: d.tick_ms, period_ms: d.period_ms, channels: Object.fromEntries(Object.keys(d.channels).map((c) => [c, d.channels[c].slice()])) } : null);
  return {
    preset_id: preset.id,
    clip_id: clip.id,
    bones: bones.map((b) => b.name),
    parents: bones.map((b) => (b.parent === null ? -1 : bones.findIndex((x) => x.name === b.parent))),
    tick_ms: track.tick_ms,
    n_ticks: track.n_ticks,
    period_ms: track.period_ms,
    periodic: track.periodic,
    fps: clip.fps,
    key_ticks: [...key_ticks],
    rel_durations: clip.keys.map((k) => k.rel_duration),
    key_flags: clip.keys.map((k) => ({ ...k.flags })),
    pos: track.pos.slice(),
    rot: track.rot.slice(),
    lengths: bones.map((b) => b.length),
    dense: copyDense(dense),
    dense_source: copyDense(dense_source),
    meshes: plan.job.scenes.map((s) => previewMesh(s, plan.job.ramps, plan.job.palette)),
    // the plan keeps its pipeline result (it is cached per capture), so the page gets copies
    pipeline: pipeline
      ? {
          ...pipeline,
          channels: Object.fromEntries(Object.keys(pipeline.channels).map((c) => [c, { raw: pipeline.channels[c].raw.slice(), filtered: pipeline.channels[c].filtered.slice() }])),
          keys: pipeline.keys.map((k) => ({ ...k })),
          dropped_pins: pipeline.dropped_pins.map((p) => ({ ...p })),
          stages: [...pipeline.stages],
        }
      : null,
  };
}

function previewTransfers(p: PlanPreview): ArrayBufferLike[] {
  const out: ArrayBufferLike[] = [p.pos.buffer, p.rot.buffer];
  for (const d of [p.dense, p.dense_source]) if (d) for (const c of Object.keys(d.channels)) out.push(d.channels[c].buffer);
  for (const m of p.meshes) out.push(m.positions.buffer, m.indices.buffer, m.colors.buffer);
  if (p.pipeline) for (const c of Object.keys(p.pipeline.channels)) out.push(p.pipeline.channels[c].raw.buffer, p.pipeline.channels[c].filtered.buffer);
  return out;
}

function opaqueCount(cell: CellResult): number {
  let n = 0;
  for (let k = 0; k < cell.index.length; k++) if (cell.index[k] !== TRANSPARENT) n++;
  return n;
}

interface Cached {
  ref: string;
  plan: RecipePlan;
  /** The cells of the exported sheet (`cells[row][col]`), once a job has exported it. */
  sheet: CellResult[][] | null;
  /** Unpatched cells for the PixelPatch preview, row * columns + col. */
  base: Map<number, CellResult>;
  /** FrameScene hash per column, filled on demand. */
  hashes: string[];
}

export class Kernel {
  private readonly host: KernelHost;
  private readonly cancelled = new Set<number>();
  private readonly running = new Set<number>();
  private cache: Cached | null = null;

  constructor(host: KernelHost) {
    this.host = host;
  }

  /** Stage 1 protocol, unchanged: run a recipe to completion and return its hashes (and files). */
  bake(req: BakeRequest): BakeReply {
    const scope = this.host.scope;
    let run: () => { hashes: Record<string, string>; dir: string; files: Record<string, Uint8Array> };
    try {
      run = resolveRecipe(req.recipe).run;
    } catch (err) {
      return { id: req.id, ok: false, error: (err as Error).message, scope };
    }
    try {
      const t0 = this.host.now();
      const bundle = run();
      return { id: req.id, ok: true, scope, hashes: bundle.hashes, dir: bundle.dir, files: req.withFiles ? bundle.files : undefined, ms: this.host.now() - t0 };
    } catch (err) {
      return { id: req.id, ok: false, error: String(err), scope };
    }
  }

  /** Phase 1 protocol. Never throws: a failure is posted as an `error` event for the request id. */
  async handle(req: KernelRequest): Promise<void> {
    if (req.type === 'cancel') {
      // Only a job that is still running can be cancelled; a late cancel is dropped.
      if (this.running.has(req.id)) this.cancelled.add(req.id);
      return;
    }
    try {
      if (req.type === 'describe') {
        this.host.post({
          type: 'described',
          id: req.id,
          scope: this.host.scope,
          recipes: listRecipes().map((r) => ({ id: r.id, title: r.title, staged: !!r.plan, params: r.params })),
          adapters: adapterStatus(),
          presets: listCastPresets(),
          preset_states: [...PRESET_STATES],
          looks: listLooks(),
          plate_scales: [...PLATE_SCALES],
        });
      } else if (req.type === 'job') await this.job(req);
      else if (req.type === 'inspect') this.inspect(req);
      else if (req.type === 'plate') this.plate(req);
      else if (req.type === 'preset') this.preset(req);
      else if (req.type === 'patch_preview') this.patchPreview(req);
      else if (req.type === 'ring_gif') this.ringGif(req);
      else if (req.type === 'portrait') this.portrait(req);
      else throw new Error(`unknown request type "${(req as { type: string }).type}"`);
    } catch (err) {
      this.host.post({ type: 'error', id: req.id, error: (err as Error).message ?? String(err) });
    } finally {
      this.running.delete(req.id);
      this.cancelled.delete(req.id);
    }
  }

  /** The plan of a recipe reference, kept while the same reference is asked for again. */
  private planOf(recipe: string, what: string): Cached {
    const resolved = resolveRecipe(recipe);
    if (!resolved.plan) throw new Error(`recipe ${resolved.def.id} has no staged plan, so ${what} is not available for it`);
    if (!this.cache || this.cache.ref !== resolved.ref) this.cache = { ref: resolved.ref, plan: resolved.plan(), sheet: null, base: new Map(), hashes: [] };
    return this.cache;
  }

  private static checkCell(row: number, col: number, columns: number): void {
    if (!Number.isInteger(row) || !Number.isInteger(col) || row < 0 || row > 7 || col < 0 || col >= columns) throw new Error(`cell ${row},${col} is outside the 8 x ${columns} sheet`);
  }

  private async job(req: JobRequest): Promise<void> {
    const { host } = this;
    const id = req.id;
    const t0 = host.now();
    this.running.add(id);
    const scale = req.scale ?? PLATE_SCALE_DEFAULT;
    const floor = req.floor ?? FLOOR_TONES[1];
    if (!HEX6.test(floor)) throw new Error('floor must be an rrggbb colour');
    host.post({ type: 'stage', id, stage: 'plan' });
    const resolved = resolveRecipe(req.recipe);
    if (!resolved.plan) {
      this.unstaged(req, resolved.run, resolved.ref, t0);
      return;
    }
    const plan = resolved.plan();
    const job = plan.job;
    const columns = job.scenes.length;
    const focus = req.focus ?? { row: 0, col: 0 };
    if (!Number.isInteger(focus.row) || !Number.isInteger(focus.col) || focus.row < 0 || focus.row > 7 || focus.col < 0 || focus.col >= columns) throw new Error(`focus ${focus.row},${focus.col} is outside the 8 x ${columns} sheet`);
    const preview = planPreview(plan);
    const hashes = job.scenes.map((s) => hashFrameScene(s));
    host.post(
      {
        type: 'planned',
        id,
        ref: plan.ref,
        dir: plan.dir,
        params: resolved.params,
        cell: [job.camera.cell_w, job.camera.cell_h],
        columns,
        metres_per_texel: job.camera.metres_per_texel,
        palette_id: job.palette.id,
        palette: [...job.palette.colors],
        // the geometry_hash a PixelPatch is keyed on, one per key column
        geometry: [...hashes],
        anim: job.anim,
        preview,
      },
      previewTransfers(preview),
    );
    const tPlan = host.now();
    await host.yieldNow();
    if (this.cancelled.has(id)) {
      host.post({ type: 'cancelled', id, after_cells: 0 });
      return;
    }

    host.post({ type: 'stage', id, stage: 'cells' });
    const rowOrder = [focus.row, ...[0, 1, 2, 3, 4, 5, 6, 7].filter((r) => r !== focus.row)];
    const streamed = new Map<number, Uint8Array>();
    const total = 8 * columns;
    let seq = 0;
    for (const c of streamCells(job, rowOrder)) {
      streamed.set(c.row * columns + c.col, c.rgba);
      const copy = c.rgba.slice();
      seq++;
      host.post({ type: 'cell', id, row: c.row, col: c.col, w: c.cell.w, h: c.cell.h, rgba: copy, seq, total }, [copy.buffer]);
      if (c.row === focus.row && c.col === focus.col) {
        const view = enlargeCell(c.cell, job.palette, scale, floor);
        host.post({ type: 'view', id, row: c.row, col: c.col, scale, w: view.w, h: view.h, rgba: view.rgba }, [view.rgba.buffer]);
      }
      await host.yieldNow();
      if (this.cancelled.has(id)) {
        host.post({ type: 'cancelled', id, after_cells: seq });
        return;
      }
    }
    const tCells = host.now();

    host.post({ type: 'stage', id, stage: 'export' });
    const exp = finishSheet(job);
    const bundle = plan.finish(exp);
    const tExport = host.now();

    host.post({ type: 'stage', id, stage: 'verify' });
    const sheet = decodePng(bundle.files[bundle.manifest.files.diffuse.path]);
    const W = job.camera.cell_w;
    const H = job.camera.cell_h;
    let match = sheet.width === W * columns && sheet.height === H * 8 && streamed.size === total;
    for (let row = 0; match && row < 8; row++) {
      for (let col = 0; match && col < columns; col++) {
        const got = streamed.get(row * columns + col)!;
        for (let y = 0; match && y < H; y++) {
          const o = ((row * H + y) * sheet.width + col * W) * 4;
          for (let i = 0; i < W * 4; i++) {
            if (sheet.rgba[o + i] !== got[y * W * 4 + i]) {
              match = false;
              break;
            }
          }
        }
      }
    }
    this.cache = { ref: plan.ref, plan, sheet: exp.sheet.cells, base: new Map(), hashes };
    const patchReports: PatchOutcome[] = (job.patches ?? []).map((p, i) => ({ dir: p.dir, frame: p.frame, edits: p.edits.length, ...(exp.sheet.patchReports?.[i] ?? { status: 'invalid' as const, applied: 0, reason: 'the sheet gave no report for this patch' }) }));
    const files = req.withFiles ? bundle.files : undefined;
    host.post({
      type: 'done',
      id,
      ok: true,
      scope: host.scope,
      ref: plan.ref,
      dir: bundle.dir,
      hashes: bundle.hashes,
      files,
      cells_match_export: match,
      patch_reports: patchReports,
      cells: seq,
      ms: host.now() - t0,
      ms_plan: tPlan - t0,
      ms_cells: tCells - tPlan,
      ms_export: tExport - tCells,
    });
  }

  /** A plain function recipe: no plan to stage, so run it and slice the finished sheet into cells. */
  private unstaged(req: JobRequest, run: () => ReturnType<RecipePlan['finish']>, ref: string, t0: number): void {
    const { host } = this;
    const id = req.id;
    host.post({ type: 'stage', id, stage: 'export' });
    const bundle = run();
    const sheet = decodePng(bundle.files[bundle.manifest.files.diffuse.path]);
    const [W, H] = bundle.manifest.cell;
    const columns = bundle.manifest.columns;
    const total = 8 * columns;
    let seq = 0;
    host.post({ type: 'stage', id, stage: 'cells' });
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < columns; col++) {
        const rgba = new Uint8Array(W * H * 4);
        for (let y = 0; y < H; y++) rgba.set(sheet.rgba.subarray(((row * H + y) * sheet.width + col * W) * 4, ((row * H + y) * sheet.width + (col + 1) * W) * 4), y * W * 4);
        seq++;
        host.post({ type: 'cell', id, row, col, w: W, h: H, rgba, seq, total }, [rgba.buffer]);
      }
    }
    const ms = host.now() - t0;
    host.post({ type: 'done', id, ok: true, scope: host.scope, ref, dir: bundle.dir, hashes: bundle.hashes, files: req.withFiles ? bundle.files : undefined, cells_match_export: true, patch_reports: [], cells: seq, ms, ms_plan: 0, ms_cells: 0, ms_export: ms });
  }

  /** Texel Inspector: pixel-renderer explainTexel on the cell the sheet holds. */
  private inspect(req: InspectRequest): void {
    const c = this.planOf(req.recipe, 'the Texel Inspector');
    const job = c.plan.job;
    Kernel.checkCell(req.row, req.col, job.scenes.length);
    this.host.post({ type: 'inspected', id: req.id, ref: c.ref, texel: explainSheetTexel(job, req.row, req.col, req.x, req.y) });
  }

  /** A/B plate: pixel-renderer renderPlate of two cells given as RGBA of palette colours. */
  private plate(req: PlateRequest): void {
    const floor = req.floor ?? FLOOR_TONES[1];
    if (!HEX6.test(floor)) throw new Error('floor must be an rrggbb colour');
    if (!Array.isArray(req.palette) || req.palette.length < 2 || req.palette.length > 255 || req.palette.some((c) => typeof c !== 'string' || !HEX6.test(c))) throw new Error('plate: palette must be 2 to 255 rrggbb colours');
    for (const im of [req.a, req.b]) if (im.rgba.length !== im.w * im.h * 4) throw new Error('plate: rgba length does not match w x h');
    const palette = paletteOf(req.palette);
    const p = plate2up(indexedCell(req.a, palette), indexedCell(req.b, palette), palette, { scale: req.scale ?? PLATE_SCALE_DEFAULT, floor });
    this.host.post({ type: 'plated', id: req.id, w: p.w, h: p.h, rgba: p.rgba, crop: p.crop, scale: p.scale, right_x: p.right_x, diff: diffCount(req.a, req.b) }, [p.rgba.buffer]);
  }

  /** Cast preview: the dressed preset (rig-core appendCharacter + castExtras) in 8 directions on its stateCell. */
  private preset(req: PresetRequest): void {
    const preset = getCastPreset(req.preset);
    const ramps = Object.prototype.hasOwnProperty.call(RAMP_SPECS, preset.ramp_spec) ? RAMP_SPECS[preset.ramp_spec] : undefined;
    const palette = ramps ? PALETTES[ramps.palette] : undefined;
    if (!ramps || !palette) throw new Error(`preset ${preset.id}: ramp spec "${preset.ramp_spec}" is not in the contracts palettes`);
    const lookId = req.look ?? DEFAULT_LOOK;
    const look = getLook(lookId);
    const posed = presetScene(preset, req.state ?? 'rest', req.key ?? 0);
    const camera = standardCamera(posed.cell[0], posed.cell[1], preset.metres_per_texel);
    const rgb = paletteRgb(palette);
    const cells: { row: number; w: number; h: number; rgba: Uint8Array; opaque: number }[] = [];
    for (let row = 0; row < 8; row++) {
      const cell = renderCellWith(posed.scene, camera, row, look, ramps, decideStrokeModes([posed.scene], camera, row), DEFAULT_OPTIONS);
      cells.push({ row, w: cell.w, h: cell.h, rgba: cellRgba(cell, rgb), opaque: opaqueCount(cell) });
    }
    const widths = new Map<string, { tube: string; bone: string; width_tx: number }>();
    for (const t of preset.tubes) {
      for (const r of t.rings) {
        const w = (2 * r.rx) / preset.metres_per_texel;
        const k = `${t.id}/${r.bone}`;
        if (!widths.has(k) || widths.get(k)!.width_tx < w) widths.set(k, { tube: t.id, bone: r.bone, width_tx: w });
      }
    }
    this.host.post(
      {
        type: 'preset_cells',
        id: req.id,
        preset: preset.id,
        state: posed.state,
        key: posed.key,
        keys: posed.keys,
        look: lookId,
        cell: [camera.cell_w, camera.cell_h],
        metres_per_texel: camera.metres_per_texel,
        palette_id: palette.id,
        weapon: posed.weapon,
        weapon_note: posed.weapon_note,
        triangles: posed.scene.indices.length / 3,
        strokes: posed.scene.strokeSwitchGroup.length,
        cells,
        widths_tx: [...widths.values()],
      },
      cells.map((c) => c.rgba.buffer),
    );
  }

  /** PixelPatch brush preview: pixel-renderer applyPixelPatch on the unpatched cell. */
  private patchPreview(req: PatchPreviewRequest): void {
    const c = this.planOf(req.recipe, 'the PixelPatch brush');
    const job = c.plan.job;
    const columns = job.scenes.length;
    Kernel.checkCell(req.row, req.col, columns);
    const key = req.row * columns + req.col;
    let base = c.base.get(key);
    if (!base) {
      base = renderCellWith(job.scenes[req.col], job.camera, req.row, job.look, job.ramps, decideStrokeModes(job.scenes, job.camera, req.row), job.options ?? DEFAULT_OPTIONS);
      c.base.set(key, base);
    }
    let cell = base;
    let report = null;
    let checks = null;
    if (req.patch !== null) {
      assertValid(PixelPatch, req.patch, 'PixelPatch');
      const r = previewPatch(base, req.patch, cellPatchTarget(job, req.row, req.col, (c.hashes[req.col] ??= hashFrameScene(job.scenes[req.col]))));
      cell = r.cell;
      report = r.report;
      checks = r.checks;
    }
    const rgba = cellRgba(cell, paletteRgb(job.palette));
    this.host.post({ type: 'patch_previewed', id: req.id, ref: c.ref, row: req.row, col: req.col, w: cell.w, h: cell.h, rgba, report, checks }, [rgba.buffer]);
  }

  /** The ring GIF of a recipe's sheet: pixel-renderer ringGif on the cells of the exported sheet. */
  private ringGif(req: RingGifRequest): void {
    const c = this.planOf(req.recipe, 'the ring GIF');
    const job = c.plan.job;
    c.sheet ??= renderSheet(job).cells;
    const scale = req.scale ?? 2;
    if (!Number.isInteger(scale) || scale < 1 || scale > 8) throw new Error('ring GIF scale must be an integer 1..8');
    const layout = req.layout ?? 'ring';
    if (layout !== 'ring' && layout !== 'turn') throw new Error('ring GIF layout must be "ring" or "turn"');
    const gif = ringGifOf(c.sheet, job.palette, ringTiming(job.fps, job.rel_durations), { scale, floor: req.floor ?? FLOOR_TONES[1], layout });
    this.host.post({ type: 'ring_gif', id: req.id, ref: c.ref, bytes: gif.bytes, width: gif.width, height: gif.height, frames: gif.frames, delays_cs: gif.delays_cs, scale, layout, sha256: sha256Hex(gif.bytes) }, [gif.bytes.buffer]);
  }

  /** Portrait Forge: pixel-renderer renderPortrait / renderSculptedPortrait / bust & talk strip. */
  private portrait(req: PortraitRequest): void {
    const p = portraitOf({
      look: req.look,
      ramp_spec: req.ramp_spec,
      preset: req.preset,
      points: req.points,
      aspect: req.aspect,
      yaw_deg: req.yaw_deg,
      pitch_deg: req.pitch_deg,
      roll_deg: req.roll_deg,
      cheek_hollow: req.cheek_hollow,
      brow_veil: req.brow_veil,
      jaw_stubble: req.jaw_stubble,
      cranium_hair: req.cranium_hair,
      mocap_blend: req.mocap_blend,
      photo_luma: req.photo_luma,
      photo_w: req.photo_w,
      photo_h: req.photo_h,
      with_dialogue_pack: req.with_dialogue_pack,
    });
    const cell = p.portrait.cell;
    const transfers: ArrayBufferLike[] = [p.rgba.buffer];
    if (p.bust) transfers.push(p.bust.rgba.buffer);
    if (p.talk_strip) transfers.push(p.talk_strip.rgba.buffer);
    this.host.post(
      {
        type: 'portrait',
        id: req.id,
        w: cell.w,
        h: cell.h,
        rgba: p.rgba,
        source: p.source,
        look: p.look,
        ramp_spec: req.ramp_spec ?? PORTRAIT_RAMP_SPEC,
        palette_id: p.palette.id,
        report: p.portrait.report,
        chiaroscuro_score: p.chiaroscuro_score,
        sha256: sha256Hex(p.rgba),
        ...(p.bust ? { bust: p.bust } : {}),
        ...(p.talk_strip ? { talk_strip: p.talk_strip } : {}),
      },
      transfers,
    );
  }
}
