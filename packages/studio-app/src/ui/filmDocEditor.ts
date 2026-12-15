import {
  canonicalJson, clamp, evalKeyframeTrack, type FilmDoc,
  type AtomicOperatorSpec, type BlendMode, type CaptionCueSpec, type EditEventSpec, type KeyframeTrack,
  type LayerMaskSpec, type PerspectiveCameraSpec, type StageLayerSpec, type Transform3DSpec,
} from '@sakugra/contracts';
import { h } from './dom.ts';
import {
  editLayerControls, editTrackControls, editTimelineControls, filmButton, filmField, filmNumber, filmSelect, filmText,
  type FilmEditorView, type FilmTrackTarget,
} from './filmDocControls.ts';
import { createFilmMediaPicker, type FilmPreviewMedia } from './filmDocMedia.ts';
import { filmScreenNudge } from './filmDocStageNudge.ts';

import { createStarterFilmDoc, validateFilmDoc } from './filmDocModel.ts';
export { createStarterFilmDoc, validateFilmDoc } from './filmDocModel.ts';

const layersOf = (film: FilmDoc) => film.lanes.stage?.layers ?? [];
const withLayers = (film: FilmDoc, layers: StageLayerSpec[]): FilmDoc =>
  ({ ...film, lanes: { ...film.lanes, stage: { ...film.lanes.stage, layers } } });

function layerById(film: FilmDoc, id: string): StageLayerSpec {
  const layer = layersOf(film).find((entry) => entry.id === id);
  if (!layer) throw new Error(`Unknown layer ${id}`);
  return layer;
}

export function updateFilmLayer(film: FilmDoc, id: string, edit: (layer: StageLayerSpec) => StageLayerSpec): FilmDoc {
  const layer = layerById(film, id);
  return upsertFilmLayer(film, edit(layer));
}

export function upsertFilmLayer(film: FilmDoc, layer: StageLayerSpec): FilmDoc {
  const layers = layersOf(film).slice();
  if (!film.lanes.stage) {
    for (const [index, shot] of film.lanes.shots.entries()) {
      if (shot.subject) layers.push({
        kind: 'mesh_cartridge', id: `shot_${index + 1}_subject`, zIndex: Math.min(layer.zIndex - 1, 0),
        subject: shot.subject, fromFrame: shot.fromFrame, toFrame: shot.toFrame,
        transform: { position: perspectiveCamera(shot).target, autoOrient: 'camera' },
      });
    }
  }
  const index = layers.findIndex(({ id }) => id === layer.id);
  layers[index < 0 ? layers.length : index] = layer;
  return withLayers(film, layers);
}

export function removeFilmLayer(film: FilmDoc, id: string): FilmDoc {
  return withLayers(film, layersOf(film).filter((layer) => layer.id !== id));
}

type LayerNudge = Partial<Record<'x' | 'y' | 'z' | 'scale' | 'rotDeg' | 'opacity', number>>;
export function putFilmKey(track: KeyframeTrack | undefined, frame: number, value: number): KeyframeTrack {
  const before = track ?? [];
  const key = before.find((entry) => entry.frame === frame);
  return [...before.filter((entry) => entry.frame !== frame), { ...key, frame, value }].sort((a, b) => a.frame - b.frame);
}

/** Animated properties get a key at the playhead; unanimated properties change the transform. */
export function nudgeLayerTransform(film: FilmDoc, id: string, delta: LayerNudge, frame?: number): FilmDoc {
  return updateFilmLayer(film, id, (layer) => {
    const transform: Transform3DSpec = { ...layer.transform };
    const adjust = (param: string, base: number, change: number | undefined, constrain = (value: number) => value) => {
      if (change === undefined || change === 0) return base;
      const track = transform.tracks?.[param];
      if (track) {
        const nextTrack = frame === undefined
          ? track.map((key) => ({ ...key, value: constrain(key.value + change) }))
          : putFilmKey(track, frame, constrain(evalKeyframeTrack(track, frame) + change));
        transform.tracks = { ...transform.tracks, [param]: nextTrack };
        return base;
      }
      return constrain(base + change);
    };
    const axes = ['x', 'y', 'z'] as const;
    if (axes.some((axis) => delta[axis])) {
      transform.position = axes.map((axis, i) => adjust(`position.${axis}`, transform.position[i], delta[axis])) as Transform3DSpec['position'];
    }
    if (delta.scale) {
      transform.scale = axes.map((axis, i) => adjust(`scale.${axis}`, transform.scale?.[i] ?? 1, delta.scale)) as Transform3DSpec['position'];
    }
    if (delta.rotDeg) {
      const [x, y, z] = transform.rotationDeg ?? [0, 0, 0];
      transform.rotationDeg = [x, y, adjust('rotationDeg.z', z, delta.rotDeg)];
    }
    if (delta.opacity) transform.opacity = adjust('opacity', transform.opacity ?? 1, delta.opacity, (value) => clamp(value, 0, 1));
    return { ...layer, transform };
  });
}

export function setLayerBlendMode(film: FilmDoc, id: string, blendMode: BlendMode): FilmDoc {
  return updateFilmLayer(film, id, (layer) => ({ ...layer, blendMode }));
}

export function setLayerMask(film: FilmDoc, id: string, mask: LayerMaskSpec | undefined): FilmDoc {
  return updateFilmLayer(film, id, (layer) => ({ ...layer, mask }));
}

export function nudgeMaskAperture(film: FilmDoc, id: string, change: Partial<Omit<LayerMaskSpec, 'kind'>>): FilmDoc {
  const { mask } = layerById(film, id);
  if (!mask) throw new Error('Choose a layer mask first');
  return setLayerMask(film, id, { ...mask, ...change });
}

export function upsertAtomicOperator(film: FilmDoc, id: string, operator: AtomicOperatorSpec, index?: number): FilmDoc {
  return updateFilmLayer(film, id, (layer) => {
    const operators = layer.operators?.slice() ?? [];
    const at = index ?? operators.length;
    if (!Number.isInteger(at) || at < 0 || at > operators.length) throw new Error('Operator index out of range');
    operators[at] = operator;
    return { ...layer, operators };
  });
}

export function reorderAtomicOperator(film: FilmDoc, id: string, from: number, to: number): FilmDoc {
  return updateFilmLayer(film, id, (layer) => {
    const operators = layer.operators?.slice() ?? [];
    if (!operators[from] || !operators[to]) throw new Error('Operator index out of range');
    operators.splice(to, 0, operators.splice(from, 1)[0]);
    return { ...layer, operators };
  });
}

export function removeAtomicOperator(film: FilmDoc, id: string, index: number): FilmDoc {
  return updateFilmLayer(film, id, (layer) => ({ ...layer, operators: layer.operators?.filter((_, i) => i !== index) }));
}

function withEdit(film: FilmDoc, change: NonNullable<FilmDoc['lanes']['edit']>): FilmDoc {
  return { ...film, lanes: { ...film.lanes, edit: { ...film.lanes.edit, ...change } } };
}

export function setFilmEvents(film: FilmDoc, events: EditEventSpec[]): FilmDoc {
  return withEdit(film, { events });
}

export function toggleBlackoutCut(film: FilmDoc, fromFrame: number, toFrame = fromFrame): FilmDoc {
  const events = film.lanes.edit?.events ?? [];
  const index = events.findIndex((event) => event.kind === 'blackout_vacuum' && event.fromFrame === fromFrame && event.toFrame === toFrame);
  return setFilmEvents(film, index < 0 ? [...events, { kind: 'blackout_vacuum', fromFrame, toFrame }] : events.filter((_, i) => i !== index));
}

export function upsertCaptionCue(film: FilmDoc, cue: CaptionCueSpec): FilmDoc {
  const captions = film.lanes.edit?.captions ?? [];
  return withEdit(film, { captions: captions.some(({ id }) => id === cue.id)
    ? captions.map((entry) => entry.id === cue.id ? cue : entry) : [...captions, cue] });
}

export function removeCaptionCue(film: FilmDoc, id: string): FilmDoc {
  return withEdit(film, { captions: film.lanes.edit?.captions?.filter((cue) => cue.id !== id) ?? [] });
}

type KineticTextCue = Extract<StageLayerSpec, { kind: 'kinetic_text' }>;
export function upsertKineticTextCue(film: FilmDoc, cue: KineticTextCue): FilmDoc {
  return upsertFilmLayer(film, cue);
}

export function nudgeKineticCue(film: FilmDoc, id: string, change: Partial<Pick<KineticTextCue,
  'fromFrame' | 'toFrame' | 'text' | 'sizePx' | 'behavior' | 'colorHex' | 'fontRef'>>): FilmDoc {
  const layer = layerById(film, id);
  if (layer.kind !== 'kinetic_text') throw new Error(`Layer ${id} is not kinetic text`);
  return upsertKineticTextCue(film, { ...layer, ...change });
}

export function perspectiveCamera(shot: FilmDoc['lanes']['shots'][number]): PerspectiveCameraSpec {
  return shot.perspectiveCamera ?? {
    position: shot.camera.position, target: shot.camera.target, rollDeg: shot.camera.rollDeg,
    fovDeg: shot.camera.fov, near: 0.01, far: 1000,
    motionBlurShutter: 'mode' in shot.camera ? (shot.camera.shutterAngleDeg ?? 0) / 360 : undefined,
  };
}

export type FilmDocDiff =
  | { op: 'add' | 'replace'; path: string; value: unknown }
  | { op: 'remove'; path: string };

function diffJson(before: unknown, after: unknown, path = ''): FilmDocDiff[] {
  if (Object.is(before, after)) return [];
  if (before === undefined) return [{ op: 'add', path, value: after }];
  if (after === undefined) return [{ op: 'remove', path }];
  if (Array.isArray(before) && Array.isArray(after) && before.length === after.length) {
    return before.flatMap((value, index) => diffJson(value, after[index], `${path}/${index}`));
  }
  if (before && after && typeof before === 'object' && typeof after === 'object' && !Array.isArray(before) && !Array.isArray(after)) {
    const a = before as Record<string, unknown>;
    const b = after as Record<string, unknown>;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort().flatMap((key) =>
      diffJson(Object.hasOwn(a, key) ? a[key] : undefined, Object.hasOwn(b, key) ? b[key] : undefined,
        `${path}/${key.replaceAll('~', '~0').replaceAll('/', '~1')}`));
  }
  return canonicalJson(before) === canonicalJson(after) ? [] : [{ op: 'replace', path, value: after }];
}

function freezeJson<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freezeJson);
    Object.freeze(value);
  }
  return value;
}

const snapshot = (json: string) => freezeJson(validateFilmDoc(JSON.parse(json)));
export type FilmDocChange = { filmDoc: FilmDoc; json: string; diff: FilmDocDiff[] };

export function createFilmDocController(initial: FilmDoc, onChange?: (change: FilmDocChange) => void) {
  let json = canonicalJson(validateFilmDoc(initial));
  let current = snapshot(json);
  const past: string[] = [];
  const future: string[] = [];
  const publish = (next: FilmDoc, nextJson: string) => {
    const diff = diffJson(current, next);
    current = next;
    json = nextJson;
    const change = { filmDoc: current, json, diff };
    onChange?.(change);
    return change;
  };
  const apply = (edit: (film: FilmDoc) => FilmDoc): FilmDocChange => {
    const nextJson = canonicalJson(validateFilmDoc(edit(current)));
    if (nextJson === json) return { filmDoc: current, json, diff: [] };
    const next = snapshot(nextJson);
    past.push(json);
    if (past.length > 80) past.shift();
    future.length = 0;
    return publish(next, nextJson);
  };
  const travel = (from: string[], to: string[]) => {
    const next = from.pop();
    if (next === undefined) return;
    to.push(json);
    return publish(snapshot(next), next);
  };
  return {
    get filmDoc() { return current; },
    get json() { return json; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    apply, importJson: (input: string) => apply(() => validateFilmDoc(JSON.parse(input))),
    undo: () => travel(past, future), redo: () => travel(future, past),
  };
}

export function callableFilmRecipe(filmDoc: FilmDoc, media?: FilmPreviewMedia): string {
  return canonicalJson({ name: 'sakugra_render_film', arguments: { filmDoc, alchemy: true, media } });
}

interface FilmDocEditorOptions {
  initial?: FilmDoc;
  token: () => string | null | undefined | Promise<string | null | undefined>;
  onChange?: (change: FilmDocChange) => void;
}

export function createFilmDocEditorPanel(options: FilmDocEditorOptions): HTMLElement {
  const controller = createFilmDocController(options.initial ?? createStarterFilmDoc(), options.onChange);
  let layerId = '';
  let shotIndex = 0;
  let frame = 0;
  let pendingPreview: { filmDoc: FilmDoc; frame: number } | undefined;
  let previewScheduled = false;
  const trackTarget: FilmTrackTarget = { kind: 'layer', param: 'position.x', key: 0 };
  const mediaPicker = createFilmMediaPicker(() => ({ film: controller.filmDoc, layerId, frame }), report, preview);
  const stateLine = h('p', { role: 'status', 'data-film-status': '' });
  const previewLine = h('p', { role: 'status', 'data-film-preview-status': '' });
  const el = h('section', { class: 'film-doc-editor', 'aria-label': 'Film workbench', 'data-film-doc-editor': '' });
  const plate = h('img', { tabindex: 0, draggable: false, alt: 'Film preview. Drag or use the arrow keys to move the selected layer.', 'data-film-preview': '' });
  const body = h('div', { class: 'film-doc-layout' });
  const jsonBox = h('textarea', { rows: 5, spellcheck: false, 'data-film-json': '' });
  const recipeBox = h('textarea', { rows: 4, readOnly: true, 'aria-label': 'Callable MCP recipe', hidden: true });
  const frameSlider = h('input', { type: 'range', min: 0, max: 119, value: 0, 'aria-label': 'Preview frame' });
  const frameNumber = filmNumber(0, 'Preview frame number', (value) => scrub(value), { min: 0, step: 1 });
  const undo = filmButton('Undo', () => history('undo'));
  const redo = filmButton('Redo', () => history('redo'));

  function report(message: string): void {
    stateLine.textContent = message;
  }

  async function api(path = '', body?: unknown) {
    const token = await options.token();
    if (!token) throw new Error('Open Sakugra Studio with its local server to load, save, or preview a film.');
    const response = await fetch('/api/film-doc' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'X-Sakugra-Token': token, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }

  function preview(filmDoc = controller.filmDoc): void {
    if (!options.token()) {
      previewLine.textContent = 'Connect to the local Studio server to preview.';
      return;
    }
    pendingPreview = { filmDoc, frame };
    schedulePreview();
  }

  function schedulePreview(): void {
    if (previewScheduled || !pendingPreview) return;
    previewScheduled = true;
    setTimeout(async () => {
      const next = pendingPreview!;
      pendingPreview = undefined;
      previewLine.textContent = 'Rendering frame…';
      try {
        const result = await api('/preview', { ...next, media: mediaPicker.get(next.filmDoc) });
        if (frame !== next.frame) return;
        plate.src = 'data:image/png;base64,' + result.png_base64;
        plate.dataset.frameSha256 = result.rgbaSha256;
        previewLine.textContent = result.missingMedia.length
          ? `Frame ${frame} · Missing media for ${result.missingMedia.join(', ')}` : `Frame ${frame} · 0 AI-generated pixels`;
      } catch (error) {
        if (frame === next.frame) previewLine.textContent = error instanceof Error ? error.message : String(error);
      } finally {
        previewScheduled = false;
        schedulePreview();
      }
    }, 60);
  }

  function update(edit: (film: FilmDoc) => FilmDoc): void {
    try {
      const change = controller.apply(edit);
      if (change.diff.length) paint();
      report('');
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
      paint(false, false);
    }
  }

  function history(direction: 'undo' | 'redo'): void {
    if (controller[direction]()) paint();
  }

  function scrub(value: number, rebuild = true): void {
    frame = clamp(Math.round(value), 0, controller.filmDoc.header.durationFrames - 1);
    const active = controller.filmDoc.lanes.shots.findIndex((shot) => frame <= shot.toFrame);
    if (shotIndex !== active) { shotIndex = active; trackTarget.key = 0; }
    if (rebuild) paint(false);
    else { updateTransport(); preview(); }
  }

  function updateTransport(): void {
    frameSlider.max = frameNumber.max = String(controller.filmDoc.header.durationFrames - 1);
    frameSlider.value = frameNumber.value = String(frame);
  }

  function paint(syncJson = true, refresh = true): void {
    const film = controller.filmDoc;
    const layers = layersOf(film);
    if (!layers.some((layer) => layer.id === layerId)) layerId = layers[0]?.id ?? '';
    frame = Math.min(frame, film.header.durationFrames - 1);
    shotIndex = film.lanes.shots.findIndex((shot) => frame <= shot.toFrame);
    updateTransport();
    undo.disabled = !controller.canUndo;
    redo.disabled = !controller.canRedo;
    if (syncJson) {
      jsonBox.value = controller.json;
      recipeBox.hidden = true;
    }
    const view: FilmEditorView = {
      film, frame, layerId, shotIndex, trackTarget, update, preview, report,
      selectLayer(id) { layerId = id; Object.assign(trackTarget, { kind: 'layer', key: 0 }); paint(false, false); },
      selectFrame: scrub, repaint: () => paint(false, false), mediaControls: () => mediaPicker.controls(view),
    };
    const shot = film.lanes.shots[shotIndex];
    const tree = h('section', { 'aria-label': 'Shots and layers' },
      filmField('Shot', filmSelect(film.lanes.shots.map((entry, i) => [String(i), `${entry.label ?? entry.id} · ${entry.fromFrame}–${entry.toFrame}`]),
        String(shotIndex), (value) => scrub(film.lanes.shots[Number(value)].fromFrame))),
      filmField('Shot label', filmText(shot.label ?? '', (label) => update((doc) => ({
        ...doc, lanes: { ...doc.lanes, shots: doc.lanes.shots.map((entry, i) => i === shotIndex ? { ...entry, label: label || undefined } : entry) },
      })))),
      editLayerControls(view));
    const detailSections = (root: HTMLElement) => [...root.querySelectorAll('details')];
    const opened = detailSections(body).map((details) => details.open ? details.firstElementChild?.textContent : undefined);
    body.replaceChildren(tree, h('div', {}, editTrackControls(view), editTimelineControls(view)));
    detailSections(body).forEach((details, index) => {
      if (opened[index] === details.firstElementChild?.textContent) details.open = true;
    });
    if (refresh) preview();
  }

  let drag: { pointer: number; x: number; y: number; width: number; height: number; film: FilmDoc; id: string; frame: number } | undefined;
  plate.addEventListener('pointerdown', (event) => {
    if (!layerId || !plate.hasAttribute('src') || event.button !== 0) return;
    const { width, height } = plate.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, width, height, film: controller.filmDoc, id: layerId, frame };
    plate.setPointerCapture(event.pointerId);
  });
  function dragged(event: PointerEvent): FilmDoc | undefined {
    if (!drag || drag.pointer !== event.pointerId || drag.film !== controller.filmDoc || drag.frame !== frame) return;
    const { film, id, width, height } = drag;
    const scale = film.lanes.stage?.processProof4Panel ? 2 : 1;
    const delta = filmScreenNudge(film, id, frame, scale * (event.clientX - drag.x) / width,
      scale * (drag.y - event.clientY) / height, width / height);
    if (delta) return nudgeLayerTransform(film, id, delta, frame);
  }
  plate.addEventListener('pointermove', (event) => {
    const next = dragged(event);
    if (next) preview(next);
  });
  plate.addEventListener('pointerup', (event) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const next = dragged(event);
    drag = undefined;
    if (next) update(() => next);
    preview();
  });
  const cancelDrag = () => { if (drag) { drag = undefined; preview(); } };
  plate.addEventListener('pointercancel', cancelDrag);
  plate.addEventListener('lostpointercapture', cancelDrag);
  plate.addEventListener('keydown', (event) => {
    const axis = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
    if (!axis || !layerId) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.05 : 0.005;
    const { width, height } = plate.getBoundingClientRect();
    if (width === 0 || height === 0) return;
    const delta = filmScreenNudge(controller.filmDoc, layerId, frame, axis[0] * step, axis[1] * step, width / height);
    if (delta) update((film) => nudgeLayerTransform(film, layerId, delta, frame));
  });
  el.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (!(event.ctrlKey || event.metaKey) || !['z', 'y'].includes(event.key.toLowerCase())
      || (event.target instanceof HTMLElement && event.target.matches('input, textarea, select, [contenteditable]'))) return;
    event.preventDefault();
    history(event.shiftKey || event.key.toLowerCase() === 'y' ? 'redo' : 'undo');
  });
  frameSlider.addEventListener('input', () => scrub(Number(frameSlider.value), false));
  frameSlider.addEventListener('change', () => scrub(Number(frameSlider.value)));

  async function run(work: () => Promise<void>): Promise<void> {
    try { await work(); } catch (error) { report(error instanceof Error ? error.message : String(error)); }
  }
  const file = h('input', { type: 'file', accept: '.json,application/json', 'aria-label': 'Open FilmDoc JSON' });
  function importJson(json: string): void {
    controller.importJson(json);
    paint();
    report('FilmDoc loaded.');
  }
  function downloadJson(): void {
    const href = URL.createObjectURL(new Blob([controller.json + '\n'], { type: 'application/json' }));
    h('a', { href, download: `${controller.filmDoc.header.slug}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  }
  file.addEventListener('change', () => void run(async () => {
    try { if (file.files?.[0]) importJson(await file.files[0].text()); }
    finally { file.value = ''; }
  }));
  el.append(
    h('h2', { text: 'Film workbench' }),
    h('div', { class: 'film-doc-row' }, undo, redo,
      filmButton('Load saved film', () => void run(async () => {
        const saved = await api();
        mediaPicker.load(validateFilmDoc(saved.filmDoc), saved.media);
        importJson(canonicalJson(saved.filmDoc));
      })),
      filmButton('Save film', () => void run(async () => { await api('', { filmDoc: controller.filmDoc, media: mediaPicker.get(controller.filmDoc) }); report('FilmDoc saved.'); })),
      filmButton('Refresh preview', () => preview())),
    stateLine, h('div', { class: 'film-doc-stage' }, plate), previewLine,
    h('div', { class: 'film-doc-row' }, frameSlider, frameNumber),
    body,
    h('details', {}, h('summary', { text: 'FilmDoc JSON' }), filmField('Canonical FilmDoc JSON', jsonBox),
      h('div', { class: 'film-doc-row' },
        filmButton('Import JSON', () => void run(async () => importJson(jsonBox.value))), file,
        filmButton('Download JSON', downloadJson),
        filmButton('Copy Callable MCP Recipe', () => void run(async () => {
          const recipe = callableFilmRecipe(controller.filmDoc, mediaPicker.get(controller.filmDoc));
          try {
            await navigator.clipboard.writeText(recipe);
            report('MCP recipe copied.');
          } catch {
            recipeBox.hidden = false;
            recipeBox.value = recipe;
            recipeBox.focus();
            recipeBox.select();
            if (document.execCommand('copy')) {
              recipeBox.hidden = true;
              report('MCP recipe copied.');
            } else report('Copy the selected MCP recipe.');
          }
        }))), recipeBox),
  );
  paint();
  return el;
}
