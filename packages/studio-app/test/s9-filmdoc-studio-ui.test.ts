import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  ATOMIC_OPERATORS, BLEND_MODES, LAYER_MASK_KINDS, cos, exp, sin, encodePng, decodePng, deserializeFilm, evalKeyframeTrack,
  serializeFilm, sha256Hex, verifyProvenanceReceipt, type AtomicOperatorSpec, type FilmDoc, type KeyframeCurve, type LayerMaskSpec,
} from '@sakugra/contracts';
import { hasLocalBrowser, isolatedToolEnv, resolveBrowserLaunch } from '@sakugra/contracts/node-host';
import { chromium, type Browser } from 'playwright-core';
import { handleAtelierRoute } from '../src/atelier/atelierApi.ts';
import { createAtelierFilmDocStore } from '../src/atelier/atelierFilmDoc.ts';
import { renderAtelierPage } from '../src/atelier/atelierPage.ts';
import { renderTimelineFrame } from '../src/mcp/filmFrame.ts';
import { buildApp, REPO_ROOT } from '../src/server/proc.ts';
import { filmScreenNudge } from '../src/ui/filmDocStageNudge.ts';
import { startStudioServer } from '../src/server/server.ts';
import {
  FILM_CURVE_PRESETS, buildCurveEditorSvgData, clampFilmCurveHandle, evalFilmCurve, filmCurveFromKeyframes, filmCurveToKeyframes,
} from '../src/ui/filmDocCurves.ts';
import {
  callableFilmRecipe, createFilmDocController, createStarterFilmDoc, nudgeKineticCue, nudgeLayerTransform,
  nudgeMaskAperture, reorderAtomicOperator, setFilmEvents, setLayerBlendMode, setLayerMask, toggleBlackoutCut,
  upsertAtomicOperator, upsertCaptionCue, upsertFilmLayer, upsertKineticTextCue, validateFilmDoc,
} from '../src/ui/filmDocEditor.ts';

const textLayer = {
  id: 'title', kind: 'kinetic_text', text: 'Sakugra', behavior: 'static', zIndex: 2, colorHex: 'F7F3EA', sizePx: 20,
  transform: { position: [0, 0, 0], scale: [1, 1, 1] },
} satisfies NonNullable<FilmDoc['lanes']['stage']>['layers'][number];
const matte = {
  id: 'matte', kind: 'solid_slab', zIndex: 0, colorHex: '1E3F73', width: 2.5, height: 1.5,
  transform: { position: [0, 0, -0.25] },
} satisfies NonNullable<FilmDoc['lanes']['stage']>['layers'][number];
const filmFixture = () => upsertFilmLayer(upsertKineticTextCue(createStarterFilmDoc(), textLayer), matte);

describe('FilmDoc curve drawer and renderer', () => {
  it('evaluates exact endpoints, preserves overshoot and shares the renderer’s Bezier solution', () => {
    const spec = { interp: 'bezier', outTangent: [1 / 3, 0], inTangent: [2 / 3, 1] } as const;
    const easing = { ...spec, outTangent: [...spec.outTangent] as [number, number], inTangent: [...spec.inTangent] as [number, number] };
    expect(evalFilmCurve(easing, 0.25)).toBeCloseTo(0.15625, 14);
    for (const curve of Object.values(FILM_CURVE_PRESETS)) {
      expect([-1, 0, 1, 2].map((u) => evalFilmCurve(curve, u))).toEqual([0, 0, 1, 1]);
    }
    const a = { frame: 0, value: 0 };
    const b = { frame: 18, value: 1 };
    const keys = filmCurveToKeyframes(easing, a, b);
    expect(evalFilmCurve({ ...easing, durationFrames: 18 }, 0.375)).toBe(evalKeyframeTrack(keys, 18 * 0.375));
    expect(evalFilmCurve(FILM_CURVE_PRESETS.spring_pop, 0.25)).toBeGreaterThan(1);
    expect(evalFilmCurve(FILM_CURVE_PRESETS.snap_cut, 0.99)).toBe(0);
  });

  it('uses detMath for critical and underdamped responses with repeatable graph paths and clamped handles', () => {
    const time = 0.25;
    const omega = 13;
    const critical = FILM_CURVE_PRESETS.spring_settle;
    expect(evalFilmCurve(critical, time)).toBe(1 + exp(-omega * time) * -1 * (1 + omega * time));
    const popped = FILM_CURVE_PRESETS.spring_pop;
    const w0 = Math.sqrt(popped.stiffness);
    const zeta = popped.damping / (2 * w0);
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    expect(evalFilmCurve(popped, time)).toBe(1 + exp(-zeta * w0 * time) * (-cos(wd * time) + ((-zeta * w0) / wd) * sin(wd * time)));
    const curve = FILM_CURVE_PRESETS.ease_out_ink;
    const value = buildCurveEditorSvgData(curve, 'value');
    const speed = buildCurveEditorSvgData(curve, 'speed');
    expect(buildCurveEditorSvgData(curve, 'value')).toEqual(value);
    expect(speed.path).not.toBe(value.path);
    expect(speed.handles).toHaveLength(2);
    expect(clampFilmCurveHandle(-0.2, 3)).toEqual([0, 2]);
    expect(clampFilmCurveHandle(1.2, -3)).toEqual([1, -1]);
  });

  it('round-trips the segment easing without losing neighboring or omitted fields', () => {
    const a: KeyframeCurve = { frame: 8, value: 0.1, inTangent: [0.8, 0.9], interp: 'bezier', outTangent: [0.23, 1.4] };
    const b: KeyframeCurve = { frame: 44, value: 0.94, interp: 'spring', stiffness: 170, damping: 0, outTangent: [0.3, 0.4] };
    const curve = filmCurveFromKeyframes(a, b);
    expect(curve.durationFrames).toBe(36);
    expect(JSON.parse(JSON.stringify(filmCurveToKeyframes(curve, a, b)))).toEqual([a, b]);
    const film = upsertKineticTextCue(filmFixture(), { ...textLayer, transform: { ...textLayer.transform, tracks: { opacity: [a, b] } } });
    expect(deserializeFilm(serializeFilm(film))).toEqual(film);
  });
});

describe('FilmDoc direct manipulation', () => {
  it('round-trips all transform nudges, blend modes, mask kinds, operators, cues, and undo and redo', () => {
    const states: string[] = [];
    const controller = createFilmDocController(filmFixture(), (event) => states.push(event.json));
    const initial = controller.json;
    const apply = controller.apply;
    const move = apply((film) => nudgeLayerTransform(film, 'title', { x: 0.25, y: -0.5, z: 0.75, scale: 0.25, rotDeg: 8, opacity: -0.4 }));
    expect(move.diff).toContainEqual({ op: 'replace', path: '/lanes/stage/layers/0/transform/position/0', value: 0.25 });
    expect(move.filmDoc.lanes.stage?.layers[0].transform).toEqual({
      position: [0.25, -0.5, 0.75], scale: [1.25, 1.25, 1.25], opacity: 0.6, rotationDeg: [0, 0, 8],
    });
    expect(Object.isFrozen(move.filmDoc.lanes.stage?.layers[0].transform)).toBe(true);
    for (const mode of BLEND_MODES) apply((doc) => setLayerBlendMode(doc, 'title', mode));
    for (const kind of LAYER_MASK_KINDS) {
      const mask: LayerMaskSpec = kind === 'vector_cutout' ? { kind, points: [[0, 0], [1, 0], [0, 1]] }
        : kind === 'starburst_cutout' ? { kind, innerRadius: 0.2, outerRadius: 0.4, rays: 12 }
          : { kind, sourceLayerId: 'matte' };
      apply((doc) => setLayerMask(doc, 'title', mask));
    }
    apply((doc) => nudgeMaskAperture(doc, 'title', { outerRadius: 0.45, featherPx: 1.5, invert: true }));
    const operators = [
      { op: 'GaussianBlur', radiusPx: 1 }, { op: 'Threshold', cutoff: 0.3, softness: 0.2, inkHex: '141311', paperHex: 'F7F3EA' },
      { op: 'FindEdges', strength: 0.8, invert: true }, { op: 'GradientMap', stops: [{ pos: 0, hex: '141311' }, { pos: 1, hex: '1E3F73' }] },
      { op: 'LuminanceDisplace', sourceLayerId: 'matte', maxOffsetPx: 2.5, axis: 'y' },
      { op: 'SelectiveBloom', threshold: 0.7, radiusPx: 2, intensity: 0.6 }, { op: 'VerticalCRTColumns', pitchPx: 1, strength: 0.4 },
      { op: 'AnamorphicFlare', threshold: 0.8, streakLengthPx: 4, intensity: 0.5, trackLayerId: 'matte' },
      { op: 'HalftoneDotGrid', cellPx: 4, angleDeg: 45 },
    ] satisfies AtomicOperatorSpec[];
    expect(operators.map(({ op }) => op)).toEqual(ATOMIC_OPERATORS);
    for (const operator of operators) apply((doc) => upsertAtomicOperator(doc, 'title', operator));
    apply((doc) => reorderAtomicOperator(doc, 'title', 0, 8));
    expect(controller.filmDoc.lanes.stage?.layers[0].operators?.at(-1)?.op).toBe('GaussianBlur');
    apply((doc) => upsertAtomicOperator(doc, 'title', { op: 'GaussianBlur', radiusPx: 2 }, 8));
    apply((doc) => nudgeKineticCue(doc, 'title', { text: 'Copperplate', behavior: 'char_stagger', fromFrame: 3, toFrame: 110, sizePx: 28 }));
    apply((doc) => setFilmEvents(doc, [
      { kind: 'polarity_flip', frame: 11, mode: 'paper_white' },
      { kind: 'ab_contrast_hold', fromFrame: 30, splitFrame: 60, toFrame: 89, rawLayerId: 'matte', styledLayerId: 'title' },
      { kind: 'blackout_punch', fromFrame: 90, durationFrames: 2 },
    ]));
    apply((doc) => upsertCaptionCue(doc, { id: 'caption', text: 'One cut', fromFrame: 31, toFrame: 42, position: 'top' }));
    const punch = controller.json;
    apply((doc) => toggleBlackoutCut(doc, 12, 17));
    const final = controller.json;
    expect(controller.undo()?.json).toBe(punch);
    expect(controller.redo()?.json).toBe(final);
    expect(controller.apply((doc) => toggleBlackoutCut(doc, 12, 17)).json).toBe(punch);
    const copy = createFilmDocController(createStarterFilmDoc());
    for (const json of [initial, ...states, final]) {
      expect(copy.importJson(json).json).toBe(json);
      expect(deserializeFilm(serializeFilm(validateFilmDoc(JSON.parse(json))))).toEqual(JSON.parse(json));
    }
    const recipe = JSON.parse(callableFilmRecipe(copy.filmDoc));
    expect(recipe.name).toBe('sakugra_render_film');
    expect(recipe.arguments).toEqual({ filmDoc: JSON.parse(final), alchemy: true });
  });

  it('maps preview pixels through a rolled camera and rotated parent coordinates', () => {
    const film = filmFixture();
    const fromScreen = filmScreenNudge(film, 'title', 0, 0.1, 0, 16 / 9)!;
    expect(fromScreen.x).toBeGreaterThan(0);
    expect(fromScreen.y).toBe(0);
    const shot = film.lanes.shots[0];
    const rolled = { ...film, lanes: { ...film.lanes, shots: [{ ...shot, camera: { ...shot.camera, rollDeg: 90 } }] } };
    const rolledMove = filmScreenNudge(rolled, 'title', 0, 0.1, 0, 16 / 9)!;
    expect(rolledMove.x).toBeCloseTo(0, 12);
    expect(rolledMove.y).toBeCloseTo(fromScreen.x, 12);
    const parented = upsertKineticTextCue(rolled, { ...textLayer, transform: { ...textLayer.transform, parentNullId: 'parent' } });
    parented.lanes.stage!.nullRigs = [{ id: 'parent', position: [0, 0, 0], rotationDeg: [0, 0, 90] }];
    const local = filmScreenNudge(parented, 'title', 0, 0.1, 0, 16 / 9)!;
    expect(local.x).toBeCloseTo(fromScreen.x, 12);
    expect(local.y).toBeCloseTo(0, 12);
  });

  it('keys a tracked nudge at the playhead and makes a rejected change atomic', () => {
    const tracked = upsertKineticTextCue(filmFixture(), { ...textLayer, transform: {
      ...textLayer.transform, tracks: { 'position.x': [{ frame: 0, value: 0 }, { frame: 10, value: 1 }] },
    } });
    const studio = createFilmDocController(tracked);
    studio.apply((doc) => nudgeLayerTransform(doc, 'title', { x: 0.25 }, 5));
    expect(studio.filmDoc.lanes.stage?.layers[0].transform.tracks?.['position.x']).toEqual([
      { frame: 0, value: 0 }, { frame: 5, value: 0.75 }, { frame: 10, value: 1 },
    ]);
    studio.undo();
    expect(() => studio.apply((doc) => setLayerMask(doc, 'title', { kind: 'luma', sourceLayerId: 'missing' }))).toThrow('unknown layer');
    expect(studio.canRedo).toBe(true);
    expect(studio.filmDoc).toEqual(tracked);
    studio.apply((doc) => nudgeLayerTransform(doc, 'title', { y: 0.1 }));
    expect(studio.canRedo).toBe(false);
    expect(() => studio.importJson('{"extra":true}')).toThrow('extra');
  });
});

describe('Atelier FilmDoc endpoints', () => {
  const context = { token: 'studio-film-test-token', filmDocs: createAtelierFilmDocStore() };
  async function api(path = '', body?: unknown, headers?: Record<string, string>) {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), {
      url: '/api/film-doc' + path,
      method: body === undefined ? 'GET' : 'POST',
      headers: { host: '127.0.0.1', 'x-sakugra-token': context.token, 'content-type': 'application/json', ...headers },
    });
    let status = 0;
    let result: Uint8Array | undefined;
    const res = { writeHead: (code: number) => { status = code; }, end: (data: Uint8Array) => { result = data; } };
    expect(await handleAtelierRoute(req as unknown as IncomingMessage, res as unknown as ServerResponse, context)).toBe(true);
    return new Response(result && new Uint8Array(result), { status });
  }

  it('requires a same-origin session and rejects malformed saves, preview frames and dimensions', async () => {
    expect((await api('', undefined, { 'x-sakugra-token': '' })).status).toBe(403);
    expect((await api('/preview', {}, { origin: 'http://elsewhere.invalid' })).status).toBe(403);
    expect((await api('', { filmDoc: { bad: true } })).status).toBe(400);
    expect((await api('/preview', { frame: 120 })).status).toBe(400);
    expect((await api('/preview', { width: 641 })).status).toBe(400);
    const defaultDoc = await (await api()).json();
    expect(defaultDoc.filmDoc).toEqual(createStarterFilmDoc());
  });

  it('saves canonical JSON, previews staged changes deterministically, and shares pixels with the MCP renderer', async () => {
    const filmDoc = filmFixture();
    const post = await api('', { filmDoc });
    expect(post.status).toBe(200);
    const saved = await post.json();
    expect(validateFilmDoc(saved.filmDoc)).toEqual(filmDoc);
    expect(createAtelierFilmDocStore().read().filmDoc).toEqual(createStarterFilmDoc());
    expect(await (await api()).json()).toEqual(saved);
    const render = async (doc?: FilmDoc) => {
      const result = await api('/preview', { filmDoc: doc, frame: 5, width: 96, height: 54 });
      expect(result.status, result.status !== 200 ? await result.clone().text() : '').toBe(200);
      return result.json();
    };
    const first = await render();
    expect(first).toEqual(await render(filmDoc));
    expect(first).toMatchObject({ frame: 5, width: 96, height: 54, ai_generated_pixels: 0, ai_generated_samples: 0, missingMedia: [] });
    const png = Buffer.from(first.png_base64, 'base64');
    expect(sha256Hex(png)).toBe(first.sha256);
    expect(verifyProvenanceReceipt(first.receipt, { 'film-preview.png': png })).toEqual([]);
    const mcp = renderTimelineFrame({ film: filmDoc, filmSha256: saved.filmSha256, width: 96, height: 54, cartridgeIds: ['dore_engraving'], alchemy: true }, 5);
    expect(decodePng(png).rgba).toEqual(mcp.rgba);
    expect((await render(nudgeLayerTransform(filmDoc, 'title', { x: 0.75 }))).rgbaSha256).not.toBe(first.rgbaSha256);
    const black = await render(upsertCaptionCue(toggleBlackoutCut(filmDoc, 4, 6),
      { id: 'overlap', fromFrame: 0, toFrame: 10, text: 'Caption' }));
    expect(decodePng(Buffer.from(black.png_base64, 'base64')).rgba.every((byte, i) => byte === (i % 4 === 3 ? 255 : 0))).toBe(true);
  });

  it('previews attested photo and video inputs, flags missing files, and rejects a photo hash mismatch', async () => {
    const png = encodePng(32, 32, new Uint8Array(32 * 32 * 4).fill(255));
    const inputSha256 = sha256Hex(png);
    const photo = { kind: 'photo_plate', id: 'photo', zIndex: 0, transform: { position: [0, 0, 0] },
      plate: { path: 'photo.png', inputSha256, ai_generated_pixels: 0 } } as const;
    const filmDoc = upsertFilmLayer(upsertFilmLayer(createStarterFilmDoc(), { ...photo, transform: { position: [0, 0, 0] } }),
      { ...photo, kind: 'video_plate', id: 'video', zIndex: 1, transform: { position: [0, 0, 0] },
        plate: { ...photo.plate, path: 'video.mp4', fps: 30, startFrame: 3 } });
    const media = { photos: { photo: Buffer.from(png).toString('base64') },
      videos: { video: { inputSha256, ai_generated_pixels: 0, frames: { 5: Buffer.from(png).toString('base64') } } } };
    const result = await (await api('/preview', { filmDoc, frame: 4, width: 32, height: 18, media })).json();
    expect(result.missingMedia).toEqual([]);
    const missing = await (await api('/preview', { filmDoc, frame: 5, width: 32, height: 18 })).json();
    expect(missing.missingMedia).toEqual(['photo', 'video']);
    expect(missing.rgbaSha256).not.toBe(result.rgbaSha256);
    const mismatched = encodePng(2, 2, new Uint8Array(16).fill(0));
    expect((await api('/preview', { filmDoc, media: { photos: { photo: Buffer.from(mismatched).toString('base64') } } })).status).toBe(400);
  });

  it('renders attached mesh geometry and the built-in film-plan vault subjects', async () => {
    const filmDoc = upsertFilmLayer(createStarterFilmDoc(), {
      kind: 'mesh_cartridge', id: 'mesh', zIndex: 0, transform: { position: [0, 0, 0] },
      subject: { kind: 'mesh_import', meshPath: 'triangle.obj' },
    });
    const preview = { filmDoc, width: 96, height: 54 };
    const empty = await (await api('/preview', preview)).json();
    expect(empty.missingMedia).toEqual(['mesh']);
    const obj = Buffer.from('v -1 -1 0\nv 1 -1 0\nv 0 1 0\nf 1 2 3\n').toString('base64');
    const filled = await (await api('/preview', { ...preview, media: { meshes: { 'triangle.obj': obj } } })).json();
    expect(filled.missingMedia).toEqual([]);
    expect(filled.rgbaSha256).not.toBe(empty.rgbaSha256);
    const starter = createStarterFilmDoc();
    const shot = starter.lanes.shots[0];
    const plan = { ...starter, lanes: { ...starter.lanes, stage: undefined,
      shots: [{ ...shot, subject: { kind: 'vault_cast', castRef: 'founder_bust' } }] } };
    const subject = await (await api('/preview', { ...preview, filmDoc: plan })).json();
    expect(subject.rgbaSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(subject.rgbaSha256).not.toBe(empty.rgbaSha256);
  });

});

it('builds the shared browser workbench under the main-thread bundle budget', async () => {
  const tmp = mkdtempSync(join(REPO_ROOT, '.tools', 'tmp', 's9-film-build-'));
  try {
    await buildApp(tmp);
    const assets = join(tmp, 'assets');
    const scripts = readdirSync(assets).filter((name) => name.endsWith('.js') && !name.includes('worker'));
    expect(scripts).toContain('film-workbench.js');
    const bytes = scripts.reduce((total, name) => total + readFileSync(join(assets, name)).length, 0);
    expect(bytes).toBeLessThan(2_300_000);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}, 60_000);

it.runIf(hasLocalBrowser())('mounts the same workbench in Studio and on the phone and edits a curve by dragging', async (test) => {
  const tmp = mkdtempSync(join(REPO_ROOT, '.tools', 'tmp', 's9-film-browser-'));
  let server: Awaited<ReturnType<typeof startStudioServer>> | undefined;
  let browser: Browser | undefined;
  try {
    const appRoot = join(tmp, 'app');
    await buildApp(appRoot);
    try { server = await startStudioServer({ port: 0, appRoot, containRoot: tmp, exportRoot: join(tmp, 'out'), sessionFile: null }); }
    catch (error) {
      if (['EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) return test.skip();
      throw error;
    }
    const { executablePath, channel, extraArgs } = resolveBrowserLaunch()!;
    const env = isolatedToolEnv(REPO_ROOT);
    if (process.platform === 'linux') env.TMPDIR = env.TMP = env.TEMP = '/tmp';
    browser = await chromium.launch({ executablePath, channel, args: extraArgs, env });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(server.url + 'atelier');
    await page.locator('[data-tab=shot]').click();
    await page.locator('[data-atelier-film] > summary').click();
    const panel = page.locator('[data-film-doc-editor]');
    await panel.getByRole('button', { name: 'Add layer', exact: true }).click();
    await panel.getByRole('button', { name: 'Add key at playhead' }).click();
    const frame = panel.getByLabel('Preview frame number');
    await frame.fill('40');
    await frame.press('Tab');
    await panel.getByRole('button', { name: 'Add key at playhead' }).click();
    await panel.getByLabel('Keyframe', { exact: true }).selectOption('0');
    await panel.getByLabel('Preset', { exact: true }).selectOption('ease_out_ink');
    const knob = panel.locator('[data-curve-handle=outTangent]');
    await knob.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const bounds = (await knob.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 + 20, bounds.y + bounds.height / 2 + 10, { steps: 3 });
    await page.mouse.up();
    const json = JSON.parse(await panel.locator('[data-film-json]').inputValue());
    expect(json.lanes.stage.layers[0].transform.tracks['position.x'][0].outTangent).not.toEqual(FILM_CURVE_PRESETS.ease_out_ink.outTangent);
    await panel.getByRole('button', { name: 'Save film', exact: true }).click();
    await panel.getByText('FilmDoc saved.').waitFor();
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto(server.url);
    await page.locator('[data-workspace=stage]').waitFor({ state: 'attached' });
    await page.locator('[data-tab=stage]').click();
    await page.locator('[data-stage-film]').click();
    await page.locator('.ws-stage [data-film-doc-editor]').getByRole('button', { name: 'Load saved film' }).click();
    await page.getByText('FilmDoc loaded.').waitFor();
    expect(JSON.parse(await page.locator('.ws-stage [data-film-json]').inputValue())).toEqual(json);
  } finally {
    await browser?.close();
    await server?.close();
    rmSync(tmp, { recursive: true, force: true });
  }
}, 60_000);

describe('Film workbench shipping laws', () => {
  it('uses the Sakugra palette and browser-clean source within the file-size cap', () => {
    const ui = join(REPO_ROOT, 'packages/studio-app/src/ui');
    for (const path of readdirSync(ui).filter((name) => /^filmDoc.*\.ts$/.test(name)).map((name) => join(ui, name))) {
      const bytes = readFileSync(path);
      expect(bytes.length, path).toBeLessThan(35_840);
      expect(bytes.toString('utf8')).not.toMatch(/Sakugra|Diffuse|#FFE845|(?:from\s*|import\s*\(\s*)['"]node:|\r/);
    }
    const markup = renderAtelierPage({ token: 'session', nonce: 'nonce' });
    for (const hex of ['F7F3EA', '141311', 'D6361F', '1E3F73']) expect(markup).toContain('#' + hex);
    expect(markup).toContain('/atelier-workbench/assets/film-workbench.js');
  });
});
