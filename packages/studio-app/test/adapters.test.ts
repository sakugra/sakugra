/**
 * The adapters: each one is checked against the native export it is wired to (same values as
 * a direct call into the other package), plus the pure rules that live beside them (ring
 * timing, camera ordering, the destination-out fade, the text forms of the recipe
 * parameters, the MediaPipe vendor layout) and the adapter list itself.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DIRS_8, PALETTES, RAMP_SPECS, hashFrameScene, paletteRgb, sha256Hex, standardCamera, type PixelPatch } from '@sakugra/contracts';
import { applyKeyOverrides, runPipeline, synthWalkDense } from '@sakugra/mocap-bridge';
import {
  DEFAULT_OPTIONS,
  LOOKS,
  cellRgba,
  contactSheet,
  decideStrokeModes,
  explainTexel,
  landmarksFromMediaPipe,
  renderCellWith,
  renderPlate,
  renderPortrait,
  renderSheet,
  ringGif,
  syntheticFaceLandmarks,
} from '@sakugra/pixel-renderer';
import { CAST_IDS, CAST_PRESETS, GAMEPLAY_STATES, capsuleManPreset, stateCell } from '@sakugra/rig-core';
import { CAST_PRESET_IDS, PRESET_STATES, getCastPreset, listCastPresets, presetScene, presetStates } from '../src/adapters/castPresets.ts';
import { cellPatchTarget, explainSheetTexel, occlusionGroupName, partClassName } from '../src/adapters/explainTexel.ts';
import { KEY_OVERRIDES_PATTERN, formatKeyOverrides, overridePipeline, parseKeyOverrides } from '../src/adapters/keyOverrides.ts';
import { DEFAULT_LOOK, LOOK_IDS, getLook, listLooks } from '../src/adapters/looks.ts';
import { MEDIAPIPE_FILES, requiredFiles, vendorProblems, vendorUrl } from '../src/adapters/mediapipeVendor.ts';
import { contactSpans, curvesFor, denseCurves, pipelinePreview, solveCapture, syntheticWalkCapture } from '../src/adapters/mocapPipeline.ts';
import { PATCHES_PATTERN, formatPatches, parsePatches, previewPatch } from '../src/adapters/pixelPatch.ts';
import { PLATE_SCALES, diffCount, enlargeCell, focusCrop, indexedCell, paletteOf, plate2up } from '../src/adapters/plates.ts';
import { FACE_LANDMARK_COUNT, PORTRAIT_LOOKS, fadeStep, isVirtualCamera, landmarkCount, portraitOf, sortCameras } from '../src/adapters/portrait.ts';
import { frameAt, ringGifOf, ringSlot, ringTiming } from '../src/adapters/ringGif.ts';
import { finishSheet, renderSheetCell, streamCells } from '../src/adapters/sheetStream.ts';
import { adapterStatus } from '../src/adapters/status.ts';
import { tracerPlan } from '../src/recipes.ts';

const PKG = fileURLToPath(new URL('..', import.meta.url));
const plan = tracerPlan();
const job = plan.job;
const sheet = renderSheet(job);
const rgb = paletteRgb(job.palette);
const row = (d: string): number => (DIRS_8 as readonly string[]).indexOf(d);

describe('cast presets (rig-core)', () => {
  it('lists Capsule-Man and all nine CAST_PRESETS with their own cell, scale, ramps and attire', () => {
    const list = listCastPresets();
    expect(list.map((p) => p.id)).toEqual(['capsule_man', 'hero_vagabond', 'hero_child', 'hero_youth', 'sage_human', 'hero_cloak', 'scout', 'smith', 'water_wraith', 'plate_armor_set']);
    expect(CAST_PRESET_IDS).toEqual([...CAST_IDS]);
    expect(CAST_IDS.length).toBe(9);
    expect(list.every((p) => p.available)).toBe(true);
    expect(Object.fromEntries(list.map((p) => [p.id, p.cell[0]]))).toEqual({ capsule_man: 96, hero_vagabond: 96, hero_child: 64, hero_youth: 64, sage_human: 80, hero_cloak: 64, scout: 80, smith: 96, water_wraith: 80, plate_armor_set: 96 });
    for (const p of list.slice(1)) {
      const native = CAST_PRESETS[p.id as (typeof CAST_IDS)[number]]();
      expect(p.cell).toEqual(native.cell);
      expect(p.metres_per_texel).toBe(native.metres_per_texel);
      expect(p.ramp_spec).toBe(native.ramp_spec);
      expect(RAMP_SPECS[p.ramp_spec], p.id).toBeDefined();
      // every cast member is dressed: castExtras gives it attachments
      expect(p.attire.attachments, p.id).toBeGreaterThan(0);
      expect(p.states).toEqual(['rest', ...GAMEPLAY_STATES]);
    }
    expect(list[0].attire).toEqual({ shells: 0, attachments: 0, glows: 0 });
    // Capsule-Man has no feet: rig-core builds no gameplay state for it, and the list says so
    expect(list[0].states).toEqual(['rest']);
    expect(presetStates(capsuleManPreset())).toEqual(['rest']);
    expect(PRESET_STATES).toEqual(['rest', ...GAMEPLAY_STATES]);
    expect(getCastPreset('scout').id).toBe('scout');
    expect(() => getCastPreset('nobody')).toThrow(/unknown preset "nobody"/);
  });

  it('builds the dressed character on the state cell, and says when an armed state comes out unarmed', () => {
    for (const id of CAST_IDS) {
      const preset = CAST_PRESETS[id]();
      const rest = presetScene(preset);
      expect(rest.cell).toEqual(preset.cell);
      expect(rest.keys).toBe(1);
      // dressed, not the bare body: far more triangles than Capsule-Man's body alone
      const bare = presetScene(capsuleManPreset());
      expect(rest.scene.indices.length, id).toBeGreaterThan(bare.scene.indices.length * 2);
      const slash = presetScene(preset, 'crystal_slash', 3);
      expect(slash.cell).toEqual(stateCell(preset, 'crystal_slash'));
      expect(slash.cell).toEqual([160, 160]);
      expect(slash.keys).toBe(8);
      expect(slash.key).toBe(3);
      if (id === 'scout') {
        expect(slash.weapon).toBeNull();
        expect(slash.weapon_note).toMatch(/drawn unarmed: .*scout has no emissive ramp/);
        expect(slash.scene.indices.length).toBe(rest.scene.indices.length);
      } else {
        expect(slash.weapon, id).toBe('moon_greatsword');
        expect(slash.weapon_note).toBe('');
        expect(slash.scene.indices.length, id).toBeGreaterThan(rest.scene.indices.length);
      }
      const wake = presetScene(preset, 'prone_wake');
      expect(wake.cell).toEqual(stateCell(preset, 'prone_wake'));
      expect(wake.keys).toBe(6);
    }
    const hero = CAST_PRESETS.hero_vagabond();
    expect(hashFrameScene(presetScene(hero, 'walk_unarmed', 2).scene)).toBe(hashFrameScene(presetScene(hero, 'walk_unarmed', 2).scene));
    expect(hashFrameScene(presetScene(hero, 'walk_unarmed', 2).scene)).not.toBe(hashFrameScene(presetScene(hero, 'walk_unarmed', 3).scene));
    expect(() => presetScene(hero, 'walk_unarmed', 8)).toThrow(/key 8 is outside 0\.\.7/);
    expect(() => presetScene(hero, 'moonwalk')).toThrow(/unknown state "moonwalk"/);
    expect(() => presetScene(capsuleManPreset(), 'walk_unarmed')).toThrow(/no bone LeftFoot/);
  });
});

describe('looks (pixel-renderer LOOKS)', () => {
  it('offers all seven looks, each the renderer object itself', () => {
    expect(LOOK_IDS).toEqual(['sakugra_pixel', 'sakugra_pixel_relit', 'carved_woodcut', 'cel_ink', 'portrait_chiaroscuro', 'dore_woodcut', 'maritime_stipple']);
    expect(listLooks().map((l) => l.id)).toEqual(LOOK_IDS);
    expect(listLooks().every((l) => l.available)).toBe(true);
    for (const id of LOOK_IDS) expect(getLook(id)).toBe(LOOKS[id as keyof typeof LOOKS]);
    expect(DEFAULT_LOOK).toBe('sakugra_pixel');
    expect(listLooks().find((l) => l.id === 'sakugra_pixel_relit')?.shading_mode).toBe('relit_flat');
    expect(() => getLook('oil_paint')).toThrow(/unknown look/);
  });
});

describe('Texel Inspector (pixel-renderer explainTexel)', () => {
  it('answers with the native explanation of the cell the sheet holds', () => {
    const modes = decideStrokeModes(job.scenes, job.camera, 0);
    let mesh = 0, ink = 0, none = 0;
    for (let y = 0; y < 96; y += 2) {
      for (let x = 0; x < 96; x += 5) {
        const t = explainSheetTexel(job, 0, 0, x, y);
        expect(t).toEqual(explainTexel(job.scenes[0], job.camera, 0, job.look, job.ramps, modes, x, y, DEFAULT_OPTIONS));
        // and it describes the texel the sheet really has
        const cell = sheet.cells[0][0];
        expect(t.index === null ? 255 : t.index, `${x},${y}`).toBe(cell.index[y * 96 + x]);
        expect(t.why.length).toBeGreaterThan(0);
        if (t.kind === 'mesh') mesh++;
        else if (t.kind === 'none') none++;
        else ink++;
      }
    }
    expect(mesh).toBeGreaterThan(50);
    expect(none).toBeGreaterThan(500);
    expect(ink).toBeGreaterThan(2);
    const t = explainSheetTexel(job, 0, 0, 48, 40);
    expect(t.kind).toBe('mesh');
    expect(t.material_name).toBe('tunic_charcoal');
    expect(t.coverage).toEqual({ samples: 64, needed: 32, opaque: true });
    expect(t.candidates[0]).toMatchObject({ part: 1, samples: 64, score: 64 });
    expect(t.shading).toEqual({ tone: t.shading!.tone, step: 2, steps: 5 });
    expect(t.history.map((h) => h.pass)).toEqual(['resolve', 'shade']);
    expect(occlusionGroupName(t.occlusion_group)).toMatch(/^[a-z_]+$/);
    expect(partClassName(t.candidates[0].part_class)).toMatch(/^[a-z_]+$/);
    expect(() => explainSheetTexel(job, 0, 0, 96, 0)).toThrow(/outside the 96x96 cell/);
  });

  it('explains a patched texel as patched, with the patch in its history', () => {
    const hash = hashFrameScene(job.scenes[1]);
    const patched = tracerPlan({ px: `e/1/${hash}/40.40.6` }).job;
    const t = explainSheetTexel(patched, row('e'), 1, 40, 40);
    expect(t.kind).toBe('patch');
    expect(t.index).toBe(6);
    expect(t.history[t.history.length - 1]).toMatchObject({ kind: 'patch', index: 6 });
    // the same texel one frame on is untouched
    expect(explainSheetTexel(patched, row('e'), 2, 40, 40).kind).not.toBe('patch');
  });
});

describe('PixelPatch (pixel-renderer applyPixelPatch and SheetJob.patches)', () => {
  const hash0 = hashFrameScene(job.scenes[0]);
  const target = cellPatchTarget(job, 0, 0);

  it('keys a patch target on the cell: clip, direction, frame, geometry, size, palette', () => {
    expect(target).toEqual({ clip_id: 'walk', dir: 's', frame: 0, geometry_hash: hash0, cell_w: 96, cell_h: 96, palette_size: job.palette.colors.length });
    expect(cellPatchTarget(job, 6, 2).dir).toBe('w');
    expect(cellPatchTarget(job, 6, 2).geometry_hash).toBe(hashFrameScene(job.scenes[2]));
  });

  it('previews through the renderer: applied on its geometry, refused with the reason otherwise', () => {
    const base = sheet.cells[0][0];
    const patch: PixelPatch = { geometry_hash: hash0, clip_id: 'walk', dir: 's', frame: 0, edits: [{ x: 40, y: 40, index: 6 }, { x: 41, y: 40, index: -1 }] };
    const ok = previewPatch(base, patch, target);
    expect(ok.report).toMatchObject({ status: 'applied', applied: 2 });
    expect(ok.cell.index[40 * 96 + 40]).toBe(6);
    expect(ok.cell.index[40 * 96 + 41]).toBe(255);
    expect(ok.checks).not.toBeNull();
    // the cell given in is not written to
    expect(base.index[40 * 96 + 40]).not.toBe(6);
    expect(diffCount({ w: 96, h: 96, rgba: cellRgba(ok.cell, rgb) }, { w: 96, h: 96, rgba: cellRgba(base, rgb) })).toBe(2);
    const stale = previewPatch(base, { ...patch, geometry_hash: 'ab'.repeat(32) }, target);
    expect(stale.report.status).toBe('stale');
    expect(stale.report.reason).toMatch(/stale: painted on geometry abababababab/);
    expect([...stale.cell.index]).toEqual([...base.index]);
    expect(previewPatch(base, { ...patch, frame: 1 }, target).report.status).toBe('other_cell');
    expect(previewPatch(base, { ...patch, edits: [{ x: 0, y: 40, index: 6 }] }, target).report).toMatchObject({ status: 'invalid', applied: 0 });
    expect(previewPatch(base, { ...patch, edits: [{ x: 40, y: 40, index: 200 }] }, target).report.reason).toMatch(/not on the palette/);
  });

  it('reads and writes the px text form canonically', () => {
    const a: PixelPatch = { geometry_hash: 'cd'.repeat(32), clip_id: 'walk', dir: 'w', frame: 2, edits: [{ x: 9, y: 4, index: 3 }, { x: 2, y: 4, index: -1 }, { x: 5, y: 1, index: 0 }] };
    const b: PixelPatch = { geometry_hash: 'ab'.repeat(32), clip_id: 'walk', dir: 's', frame: 3, edits: [{ x: 1, y: 1, index: 7 }] };
    const c: PixelPatch = { geometry_hash: 'cd'.repeat(32), clip_id: 'walk', dir: 'w', frame: 2, edits: [{ x: 9, y: 4, index: 5 }] };
    const text = formatPatches([a, b, c]);
    // sorted by direction row, frame, hash; edits by y then x; the later write of a texel wins
    expect(text).toBe(`s/3/${'ab'.repeat(32)}/1.1.7;w/2/${'cd'.repeat(32)}/5.1.0,2.4.-1,9.4.5`);
    expect(formatPatches(parsePatches(text, 'walk'))).toBe(text);
    expect(parsePatches(text, 'walk')[1]).toEqual({ geometry_hash: 'cd'.repeat(32), clip_id: 'walk', dir: 'w', frame: 2, edits: [{ x: 5, y: 1, index: 0 }, { x: 2, y: 4, index: -1 }, { x: 9, y: 4, index: 5 }] });
    expect(new RegExp(`^${PATCHES_PATTERN}$`).test(text)).toBe(true);
    expect(new RegExp(`^${PATCHES_PATTERN}$`).test('')).toBe(true);
    expect(new RegExp(`^${PATCHES_PATTERN}$`).test(`${text};`)).toBe(false);
    expect(parsePatches('', 'walk')).toEqual([]);
    expect(formatPatches([])).toBe('');
    expect(() => parsePatches('s/0/nothex/1.1.1', 'walk')).toThrow(/bad PixelPatch/);
    expect(() => parsePatches(`up/0/${'ab'.repeat(32)}/1.1.1`, 'walk')).toThrow(/bad PixelPatch/);
  });

  it('streams a patched job cell by cell exactly as exportSheet draws it', () => {
    const patched = tracerPlan({ px: `s/0/${hash0}/40.40.6,41.40.-1;s/1/${'ab'.repeat(32)}/40.40.6` }).job;
    expect(patched.patches?.length).toBe(2);
    const exp = finishSheet(patched);
    expect(exp.sheet.patchReports?.map((r) => r.status)).toEqual(['applied', 'stale']);
    const one = renderSheetCell(patched, 0, 0);
    // one report per patch addressed to this cell
    expect(one.patch_reports.map((r) => r.status)).toEqual(['applied']);
    expect(renderSheetCell(patched, 0, 1).patch_reports.map((r) => r.status)).toEqual(['stale']);
    expect(renderSheetCell(patched, 0, 2).patch_reports).toEqual([]);
    expect([...one.cell.index]).toEqual([...exp.sheet.cells[0][0].index]);
    expect(one.cell.index[40 * 96 + 40]).toBe(6);
    expect(one.cell.index[40 * 96 + 41]).toBe(255);
    // the stale patch drew nothing on its cell
    expect([...renderSheetCell(patched, 0, 1).cell.index]).toEqual([...sheet.cells[0][1].index]);
    let n = 0;
    for (const c of streamCells(patched, [3, 0])) {
      expect(sha256Hex(c.rgba), `${c.row},${c.col}`).toBe(sha256Hex(cellRgba(exp.sheet.cells[c.row][c.col], rgb)));
      n++;
      if (n === 8) break;
    }
    expect(n).toBe(8);
  });
});

describe('plates (pixel-renderer renderPlate and contactSheet)', () => {
  const cellA = sheet.cells[2][0];
  const cellB = sheet.cells[2][2];
  const a = { w: 96, h: 96, rgba: cellRgba(cellA, rgb) };
  const b = { w: 96, h: 96, rgba: cellRgba(cellB, rgb) };

  it('turns RGBA back into exactly the indexed cell it came from, and refuses an off-palette colour', () => {
    const palette = paletteOf(job.palette.colors);
    expect([...indexedCell(a, palette).index]).toEqual([...cellA.index]);
    const bad = { w: 96, h: 96, rgba: a.rgba.slice() };
    bad.rgba.set([1, 2, 3, 255], 0);
    expect(() => indexedCell(bad, palette)).toThrow(/not .*palette/);
  });

  it('builds the 2-up plate with renderPlate and the focus view with contactSheet, byte for byte', () => {
    expect(PLATE_SCALES).toEqual([12, 13, 14]);
    for (const scale of PLATE_SCALES) {
      const p = plate2up(indexedCell(a, job.palette), indexedCell(b, job.palette), job.palette, { scale, floor: '535047' });
      const native = renderPlate(cellA, cellB, job.palette, { scale, floor: '535047', emission: false });
      expect(p.w).toBe(native.width);
      expect(p.h).toBe(native.height);
      expect(sha256Hex(p.rgba)).toBe(sha256Hex(native.rgba));
      expect(p.crop).toEqual(native.crop);
      expect(p.right_x).toBe(native.crop[2] * scale);
      expect(p.w).toBe(native.crop[2] * scale * 2);
      expect(p.h).toBe(native.crop[3] * scale);
    }
    expect(() => plate2up(cellA, cellB, job.palette, { scale: 11 })).toThrow();
    expect(() => plate2up(cellA, cellB, job.palette, { scale: 15 })).toThrow();
    const view = enlargeCell(cellA, job.palette, 12, '20211d');
    const crop = focusCrop(cellA);
    expect(view.crop).toEqual(crop);
    expect(sha256Hex(view.rgba)).toBe(sha256Hex(contactSheet([[cellA]], job.palette, { scale: 12, floor: '20211d', gap: 0, emission: false, crop }).rgba));
    expect(view.w).toBe(crop[2] * 12);
    expect(view.h).toBe(crop[3] * 12);
    expect(diffCount(a, b)).toBeGreaterThan(100);
    expect(diffCount(a, a)).toBe(0);
  });
});

describe('ring player and ring GIF (pixel-renderer ringGif)', () => {
  it('puts the eight directions on the rim of a 3 x 3 grid like a compass, s at the bottom', () => {
    const slots = [0, 1, 2, 3, 4, 5, 6, 7].map(ringSlot);
    expect(new Set(slots.map((s) => s.join())).size).toBe(8);
    expect(slots.some((s) => s[0] === 1 && s[1] === 1)).toBe(false);
    expect(ringSlot(row('s'))).toEqual([1, 2]);
    expect(ringSlot(row('n'))).toEqual([1, 0]);
    expect(ringSlot(row('e'))).toEqual([2, 1]);
    expect(ringSlot(row('w'))).toEqual([0, 1]);
    expect(() => ringSlot(8)).toThrow(/no direction row 8/);
  });

  it('times frames by rel_duration / fps and loops', () => {
    // 4 frames at 10 fps: 100 ms each
    expect([0, 99, 100, 250, 399, 400, 1234].map((t) => frameAt(t, 10, [1, 1, 1, 1]))).toEqual([0, 0, 1, 2, 3, 0, 0]);
    // a held frame lasts longer
    expect([0, 199, 200, 299, 300].map((t) => frameAt(t, 10, [2, 1, 1]))).toEqual([0, 0, 1, 1, 2]);
    expect(frameAt(-50, 10, [1, 1])).toBe(1);
    expect(frameAt(500, 0, [1, 1])).toBe(0);
    expect(frameAt(500, 10, [])).toBe(0);
  });

  it('encodes the sheet as the native ring GIF: same bytes, a frame per key, the clip timing', () => {
    const timing = ringTiming(job.fps, job.rel_durations);
    // a frame lasts rel_duration / fps seconds, not rel_duration dense ticks
    expect(timing).toEqual({ base_tick_ms: 1000 / job.fps, rel_durations: job.rel_durations });
    expect(ringTiming(10, [1, 2]).base_tick_ms).toBe(100);
    expect(() => ringTiming(0, [1])).toThrow(/fps/);
    const gif = ringGifOf(sheet.cells, job.palette, timing, { scale: 2, floor: '353631' });
    expect(Buffer.from(gif.bytes.subarray(0, 6)).toString('latin1')).toBe('GIF89a');
    expect(sha256Hex(gif.bytes)).toBe(sha256Hex(ringGif(sheet.cells, job.palette, timing, { scale: 2, floor: '353631' })));
    expect(gif.frames).toBe(4);
    expect(gif.delays_cs.length).toBe(4);
    expect(gif.delays_cs).toEqual(job.rel_durations.map((r) => Math.floor((100 * r) / job.fps + 0.5)));
    expect(gif.delays_cs.every((d) => d >= 10)).toBe(true);
    // three cells across and down, plus the renderer's padding
    expect(gif.width).toBeGreaterThan(96 * 2 * 2);
    expect(gif.height).toBeGreaterThan(96 * 2 * 2);
    expect(gif.bytes.length).toBeGreaterThan(10000);
    expect(gif.bytes[gif.bytes.length - 1]).toBe(0x3b);
    const turn = ringGifOf(sheet.cells, job.palette, timing, { scale: 2, layout: 'turn' });
    expect(turn.frames).toBe(8);
    expect(turn.width).toBeLessThan(gif.width);
    expect(sha256Hex(turn.bytes)).not.toBe(sha256Hex(gif.bytes));
  });
});

describe('Portrait Forge (pixel-renderer renderPortrait)', () => {
  /** The synthetic face in the form a face tracker reports it (fractions of the image, y down). */
  const trackerPoints = (aspect: number): Float64Array => {
    const lm = syntheticFaceLandmarks();
    const out = new Float64Array(lm.length);
    for (let i = 0; i < lm.length / 3; i++) {
      out[i * 3] = lm[i * 3] / aspect;
      out[i * 3 + 1] = -lm[i * 3 + 1];
      out[i * 3 + 2] = -lm[i * 3 + 2] / aspect;
    }
    return out;
  };

  it('renders the synthetic face when no capture is given, and says so', () => {
    const p = portraitOf();
    expect(p.source).toBe('synthetic');
    expect(p.look).toBe('portrait_chiaroscuro');
    expect([p.portrait.cell.w, p.portrait.cell.h]).toEqual([160, 160]);
    const native = renderPortrait(syntheticFaceLandmarks(), RAMP_SPECS.hero, { cell: 160, look: LOOKS.portrait_chiaroscuro });
    expect(sha256Hex(p.rgba)).toBe(sha256Hex(cellRgba(native.cell, paletteRgb(PALETTES.hero))));
    expect(p.portrait.report).toEqual(native.report);
    expect(p.portrait.report.landmarks).toBe(468);
    expect(p.portrait.report.triangles).toBeGreaterThan(800);
    expect(p.portrait.report.opaque).toBeGreaterThan(8000);
    expect(p.portrait.report.border).toBe(0);
    expect(p.portrait.report.sobel_ink).toBeGreaterThan(0);
    // stable, and the woodcut is another picture of the same geometry
    expect(sha256Hex(portraitOf().rgba)).toBe(sha256Hex(p.rgba));
    const wood = portraitOf({ look: 'carved_woodcut' });
    expect(wood.portrait.report.geometry_hash).toBe(p.portrait.report.geometry_hash);
    expect(sha256Hex(wood.rgba)).not.toBe(sha256Hex(p.rgba));
    expect(PORTRAIT_LOOKS).toEqual(['portrait_chiaroscuro', 'dore_woodcut', 'maritime_stipple', 'carved_woodcut']);
    expect(sha256Hex(portraitOf({ yaw_deg: 20 }).rgba)).not.toBe(sha256Hex(p.rgba));

    // 2.2.0 sculpted bust + 8-frame talk strip pack
    const pack = portraitOf({ preset: 'hero_vagabond', look: 'dore_woodcut', yaw_deg: 16, with_dialogue_pack: true });
    expect(pack.source).toBe('sculpt');
    expect([pack.bust?.w, pack.bust?.h]).toEqual([180, 216]);
    expect([pack.talk_strip?.w, pack.talk_strip?.h]).toEqual([224, 112]);
    expect(pack.chiaroscuro_score).toBeGreaterThan(0.35);
  });

  it('renders a captured face through landmarksFromMediaPipe, and never swaps in the synthetic one', () => {
    for (const aspect of [1, 4 / 3]) {
      const points = trackerPoints(aspect);
      const p = portraitOf({ points, aspect });
      expect(p.source).toBe('capture');
      const pts = Array.from({ length: 468 }, (_, i) => ({ x: points[i * 3], y: points[i * 3 + 1], z: points[i * 3 + 2] }));
      const native = renderPortrait(landmarksFromMediaPipe(pts, aspect), RAMP_SPECS.hero, { cell: 160, look: LOOKS.portrait_chiaroscuro });
      expect(sha256Hex(p.rgba)).toBe(sha256Hex(cellRgba(native.cell, paletteRgb(PALETTES.hero))));
      expect(p.portrait.report.landmarks).toBe(468);
      expect(p.portrait.report.opaque).toBeGreaterThan(8000);
    }
    // a face turned in the picture gives another portrait than the synthetic one
    const turned = trackerPoints(1);
    for (let i = 0; i < 468; i++) turned[i * 3] = turned[i * 3] * 0.8 + 0.1 * turned[i * 3 + 2];
    expect(sha256Hex(portraitOf({ points: turned }).rgba)).not.toBe(sha256Hex(portraitOf().rgba));
    expect(FACE_LANDMARK_COUNT).toBe(468);
    expect(landmarkCount(new Float32Array(468 * 3))).toBe(468);
    expect(landmarkCount(null)).toBe(0);
    expect(() => portraitOf({ points: new Float32Array(100 * 3) })).toThrow(/needs 468 landmarks, got 100/);
    expect(() => portraitOf({ points: new Float32Array(0) })).toThrow(/needs 468 landmarks, got 0/);
    const nan = trackerPoints(1);
    nan[7] = Number.NaN;
    expect(() => portraitOf({ points: nan })).toThrow(/landmark 2 of the capture is not a finite position/);
    expect(() => portraitOf({ points: trackerPoints(1), aspect: 0 })).toThrow(/aspect/);
    expect(() => portraitOf({ look: 'oil_paint' })).toThrow(/unknown look/);
    expect(() => portraitOf({ ramp_spec: 'nobody' })).toThrow(/unknown ramp spec/);
  });
});

describe('Portrait Forge camera rules', () => {
  it('sorts software cameras last and keeps the browser order otherwise', () => {
    const sorted = sortCameras([
      { deviceId: 'a', label: 'OBS Virtual Camera' },
      { deviceId: 'b', label: 'Integrated Webcam (0c45:6a09)' },
      { deviceId: 'c', label: 'Snap Camera' },
      { deviceId: 'd', label: 'OBSBOT Tiny 2' },
      { deviceId: 'e', label: 'OBS-Camera' },
      { deviceId: 'f', label: 'Logitech BRIO' },
    ]);
    expect(sorted.map((d) => d.deviceId)).toEqual(['b', 'd', 'f', 'a', 'c', 'e']);
    expect(sorted.map((d) => d.virtual)).toEqual([false, false, false, true, true, true]);
  });

  it('drops entries without an id (what Chromium lists before permission), duplicates, and names blank labels', () => {
    const sorted = sortCameras([
      { deviceId: '', label: '' },
      { deviceId: 'x', label: '' },
      { deviceId: 'x', label: 'again' },
      { deviceId: 'y', label: '  ' },
    ]);
    expect(sorted).toEqual([
      { deviceId: 'x', label: 'Camera 1', virtual: false },
      { deviceId: 'y', label: 'Camera 2', virtual: false },
    ]);
    expect(sortCameras([])).toEqual([]);
  });

  it('knows a software camera by its label, and does not take a real one for it', () => {
    for (const label of ['OBS Virtual Camera', 'obs-camera', 'DroidCam Source 3', 'NDI Webcam Video 1', 'ManyCam Virtual Webcam', 'Camo', 'XSplit VCam', 'e2eSoft iVCam']) expect(isVirtualCamera(label), label).toBe(true);
    for (const label of ['Integrated Webcam', 'OBSBOT Meet 4K', 'Logitech C920', 'FaceTime HD Camera', 'USB2.0 HD UVC WebCam', 'fake_device_0']) expect(isVirtualCamera(label), label).toBe(false);
  });
});

/** An 8-bit canvas alpha channel under repeated destination-out, as Chromium computes it. */
function eraseAlpha(alpha: number, erase: number): number {
  return Math.round(alpha * (1 - erase));
}

describe('destination-out fade', () => {
  it('follows a straight line and always ends with an outright clear', () => {
    let level = 1;
    let alpha = 255;
    let t = 0;
    const seen: number[] = [];
    let cleared = false;
    while (!cleared && t < 5000) {
      const s = fadeStep(level, 16, 600);
      if (s.clear) {
        alpha = 0;
        cleared = true;
      } else alpha = eraseAlpha(alpha, s.erase);
      expect(s.level).toBeLessThan(level);
      level = s.level;
      seen.push(alpha);
      t += 16;
    }
    expect(cleared).toBe(true);
    expect(alpha).toBe(0);
    expect(level).toBe(0);
    // done within one frame of the asked duration
    expect(t).toBeGreaterThanOrEqual(584);
    expect(t).toBeLessThanOrEqual(616);
    // the 8-bit alpha stays on the straight line (rounding drift of a few steps at most)
    seen.forEach((a, i) => expect(Math.abs(a - 255 * Math.max(0, 1 - ((i + 1) * 16) / 600)), `step ${i}`).toBeLessThan(8));
    expect(seen[18]).toBeGreaterThan(110);
    expect(seen[18]).toBeLessThan(140);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeLessThanOrEqual(seen[i - 1]);
  });

  it('the clear is needed: the same erase repeated on 8 bits leaves a ghost for good', () => {
    let alpha = 255;
    for (let i = 0; i < 10000; i++) alpha = eraseAlpha(alpha, 0.1);
    expect(alpha).toBeGreaterThan(0);
  });

  it('handles a zero duration, a huge frame gap and an already faded layer', () => {
    expect(fadeStep(1, 16, 0)).toEqual({ erase: 1, level: 0, clear: true });
    expect(fadeStep(1, 100000, 600)).toEqual({ erase: 1, level: 0, clear: true });
    expect(fadeStep(0, 16, 600)).toEqual({ erase: 1, level: 0, clear: true });
    const first = fadeStep(1, 60, 600);
    expect(first.clear).toBe(false);
    expect(first.level).toBeCloseTo(0.9, 10);
    expect(first.erase).toBeCloseTo(0.1, 10);
  });
});

describe('Mocap & Curve Lab (mocap-bridge runPipeline and applyKeyOverrides)', () => {
  const preset = capsuleManPreset();
  const capture = syntheticWalkCapture('clean');
  const result = solveCapture(capture, preset.skeleton, { id: 'lab', rest_pose: preset.rest_pose });
  const preview = pipelinePreview(result, 'test capture');

  it('solves the capture with runPipeline and shows its raw (stage 4) and filtered (stage 5) curves', () => {
    const native = runPipeline(capture, preset.skeleton, { id: 'lab', rest_pose: preset.rest_pose, weapon: null });
    expect(result.clip).toEqual(native.clip);
    expect(result.keys.keys.map((k) => k.tick)).toEqual(native.keys.keys.map((k) => k.tick));
    const n = native.cache.track.n;
    expect(preview.n_ticks).toBe(n);
    expect(preview.tick_ms).toBe(native.cache.track.tick_ms);
    expect(n).toBeGreaterThan(60);
    expect(Object.keys(preview.channels).length).toBe(native.cache.effectors.length * 3);
    for (const e of native.cache.effectors) {
      for (const [axis, name] of ['x', 'y', 'z'].entries()) {
        const set = curvesFor(preview, `${e.id}.${name}`);
        expect(set.raw).not.toBeNull();
        expect(set.raw!.length).toBe(n);
        expect(set.filtered.length).toBe(n);
        for (const i of [0, 1, Math.floor(n / 2), n - 1]) {
          expect(set.raw![i]).toBe(e.raw[i * 3 + axis]);
          expect(set.filtered[i]).toBe(e.filtered[i * 3 + axis]);
        }
        expect(set.raw_note).toMatch(/raw: stage 4/);
        expect(set.unit).toBe('m');
      }
    }
    // the cartoon filter really moved something: raw and filtered are two curves, not one drawn twice
    const leg = curvesFor(preview, `${native.cache.effectors.find((e) => e.id.startsWith('leg'))!.id}.y`);
    let moved = 0;
    for (let i = 0; i < n; i++) if (Math.abs(leg.raw![i] - leg.filtered[i]) > 1e-4) moved++;
    expect(moved).toBeGreaterThan(n / 4);
    expect(() => curvesFor(preview, 'tail.x')).toThrow(/unknown channel "tail\.x"/);
    expect(preview.keys.map((k) => k.tick)).toEqual(result.keys.keys.map((k) => k.tick));
    expect(preview.keys.map((k) => k.rel_duration)).toEqual(result.clip.keys.map((k) => k.rel_duration));
    expect(preview.stages.length).toBe(7);
    expect(preview.stages[0]).toMatch(/^1 condition: frames_in \d+/);
    expect(preview.stages[5]).toMatch(/^6 keys: \d+ keys at ticks 0 /);
    expect(preview.capture).toBe('test capture');
    // the noisy capture is another capture
    expect(syntheticWalkCapture('noisy')).not.toEqual(capture);
  });

  it('a recipe with no capture behind it has one curve and no raw curve, and says why', () => {
    const dense = synthWalkDense(600);
    const set = denseCurves(dense, 'hip_l');
    expect(set.filtered).toBe(dense.channels.hip_l);
    expect(set.raw).toBeNull();
    expect(set.raw_note).toMatch(/no raw curve: .*no capture behind it/);
    expect(set.n_ticks).toBe(600 / dense.tick_ms);
    expect(set.unit).toBe('rad');
    expect(() => denseCurves(dense, 'tail')).toThrow(/unknown channel "tail"/);
  });

  it('applies pin, move and retime through applyKeyOverrides and writes them canonically', () => {
    const list = parseKeyOverrides('pin:7,move:3:44,retime:2:9');
    expect(list).toEqual([{ kind: 'pin', tick: 7 }, { kind: 'move', key: 3, to_tick: 44 }, { kind: 'retime', key: 2, rel_duration: 9 }]);
    expect(formatKeyOverrides(list)).toBe('pin:7,move:3:44,retime:2:9');
    expect(new RegExp(`^${KEY_OVERRIDES_PATTERN}$`).test('pin:7,move:3:44,retime:2:9')).toBe(true);
    expect(new RegExp(`^${KEY_OVERRIDES_PATTERN}$`).test('pin:7,')).toBe(false);
    expect(new RegExp(`^${KEY_OVERRIDES_PATTERN}$`).test('')).toBe(true);
    expect(parseKeyOverrides('')).toEqual([]);
    expect(() => parseKeyOverrides('pin')).toThrow(/bad key override "pin"/);
    expect(() => parseKeyOverrides('nudge:1:2')).toThrow(/bad key override/);

    expect(overridePipeline(result, [])).toBe(result);
    const before = result.keys.keys.map((k) => k.tick);
    expect(before).not.toContain(7);
    const pinned = overridePipeline(result, [{ kind: 'pin', tick: 7 }]);
    expect(pinned.clip).toEqual(applyKeyOverrides(result, [{ kind: 'pin', tick: 7 }]).clip);
    const key7 = pinned.keys.keys.find((k) => k.tick === 7)!;
    expect(key7).toMatchObject({ pinned: true, reason: 'override' });
    expect(pinned.keys.keys.length).toBe(before.length);
    // stages 1 to 5 are not run again: the dense cache is the same object
    expect(pinned.cache).toBe(result.cache);
    const to = before[2] + 2;
    const moved = overridePipeline(result, [{ kind: 'move', key: 2, to_tick: to }]);
    // the walk is symmetric, so the key half a cycle on moves with it
    expect(result.keys.symmetric).toBe(true);
    expect(moved.keys.keys.map((k) => k.tick)).toEqual(before.map((t, i) => (i === 2 || i === 2 + before.length / 2 ? t + 2 : t)));
    expect(moved.keys.keys[2].moved).toBe(true);
    const retimed = overridePipeline(result, [{ kind: 'retime', key: 1, rel_duration: 9 }]);
    expect(retimed.clip.keys[1].rel_duration).toBe(9);
    expect(retimed.keys.keys.map((k) => k.tick)).toEqual(before);
    // an override that cannot be honoured throws; nothing is silently dropped
    expect(() => overridePipeline(result, [{ kind: 'move', key: 99, to_tick: 5 }])).toThrow();
    expect(() => overridePipeline(result, [{ kind: 'pin', tick: 100000 }])).toThrow();
  });

  it('turns per-key contact flags into spans', () => {
    expect(contactSpans([true, true, false, false])).toEqual([[0, 1]]);
    expect(contactSpans([false, true, true, false, true])).toEqual([
      [1, 2],
      [4, 4],
    ]);
    expect(contactSpans([true, false, false, true])).toEqual([
      [0, 0],
      [3, 3],
    ]);
    expect(contactSpans([false, false])).toEqual([]);
    expect(contactSpans([])).toEqual([]);
  });
});

describe('MediaPipe vendor layout', () => {
  it('names only same-origin paths under /vendor/mediapipe/', () => {
    for (const task of ['face', 'pose', 'hand'] as const) {
      for (const f of requiredFiles(task)) {
        expect(vendorUrl(f).startsWith('/vendor/mediapipe/')).toBe(true);
        expect(f).not.toMatch(/^[a-z]+:|\/\/|\.\./);
      }
    }
    expect(requiredFiles('face')).toContain(MEDIAPIPE_FILES.models.face);
    expect(requiredFiles('face')).not.toContain(MEDIAPIPE_FILES.models.pose);
  });

  it('says what is missing', () => {
    const all = requiredFiles('pose');
    expect(vendorProblems(all, 'pose')).toEqual([]);
    expect(vendorProblems(all.map((f) => f.replace(/\//g, '\\')), 'pose')).toEqual([]);
    expect(vendorProblems(all, 'face')).toEqual(['missing models/face_landmarker.task']);
    expect(vendorProblems([], 'hand').length).toBe(4);
  });
});

describe('adapter list', () => {
  it('names a real file for every adapter, each with the ADAPTER header naming its native export', () => {
    const list = adapterStatus();
    expect(list.map((a) => a.id)).toEqual(['cast_presets', 'explain_texel', 'pixel_patch', 'plates', 'ring_gif', 'looks', 'sheet_stream', 'portrait', 'mocap_pipeline', 'key_overrides', 'mediapipe_vendor']);
    for (const a of list) {
      const path = join(PKG, a.file);
      expect(existsSync(path), a.file).toBe(true);
      const text = readFileSync(path, 'utf8');
      expect(text, a.file).toMatch(/\* ADAPTER: /);
      expect(text, a.file).toMatch(/\* Native: /);
      expect(a.native.length).toBeGreaterThan(5);
      expect(a.today.length).toBeGreaterThan(20);
    }
    // nothing sits in src/adapters without being listed (status.ts is the list itself)
    const files = readdirSync(join(PKG, 'src', 'adapters')).filter((f) => f !== 'status.ts');
    expect(files.sort()).toEqual(list.map((a) => a.file.replace('src/adapters/', '')).sort());
  });

  it('every native export is present and every adapter is wired to it; no stand-in is left', () => {
    const list = adapterStatus();
    expect(list.filter((a) => !a.wired).map((a) => a.id)).toEqual([]);
    // the vendored bundle is a directory on disk, not an export: the kernel cannot see it, and says so with null
    expect(list.filter((a) => a.native_present !== true).map((a) => [a.id, a.native_present])).toEqual([['mediapipe_vendor', null]]);
    // no adapter source still carries stand-in code or the old "waits for" header
    for (const a of list) {
      const text = readFileSync(join(PKG, a.file), 'utf8');
      expect(text, a.file).not.toMatch(/Waits for|fallback|not available in this build|Available\(\)/i);
    }
    // each adapter that names a package imports that package
    const pkgOf: Record<string, string> = { 'rig-core': '@sakugra/rig-core', 'pixel-renderer': '@sakugra/pixel-renderer', 'mocap-bridge': '@sakugra/mocap-bridge' };
    for (const a of list) {
      const name = Object.keys(pkgOf).find((k) => a.native.startsWith(k));
      if (name) expect(readFileSync(join(PKG, a.file), 'utf8'), a.file).toContain(`from '${pkgOf[name]}'`);
    }
  });
});
