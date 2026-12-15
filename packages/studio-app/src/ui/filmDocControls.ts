import {
  ATOMIC_OPERATORS, BLEND_MODES, EDIT_EVENT_KINDS, FILM_TRANSITIONS, LAYER_MASK_KINDS, STYLE_CARTRIDGES, editEventSpan,
  evalKeyframeTrack, frameToSample, sampleToFrame, SAMPLE_RATE, VIDEO_FPS,
  type AtomicOperatorSpec, type EditEventSpec, type FilmDoc, type KeyframeTrack, type LayerMaskSpec, type StageLayerSpec,
} from '@sakugra/contracts';
import { h } from './dom.ts';
import {
  nudgeKineticCue, nudgeLayerTransform, nudgeMaskAperture, perspectiveCamera, putFilmKey, removeAtomicOperator,
  removeCaptionCue, removeFilmLayer, reorderAtomicOperator, setFilmEvents, setLayerBlendMode, setLayerMask,
  toggleBlackoutCut, updateFilmLayer, upsertAtomicOperator, upsertCaptionCue, upsertFilmLayer, upsertKineticTextCue,
} from './filmDocEditor.ts';
import { mountFilmCurveDrawer } from './filmDocCurveDrawer.ts';
import { filmDocTimelineStrip } from './filmDocTimelineStrip.ts';

export interface FilmTrackTarget {
  kind: 'layer' | 'camera' | 'null';
  rigId?: string;
  param: string;
  key: number;
  graph?: 'value' | 'speed';
}

export interface FilmEditorView {
  film: FilmDoc;
  frame: number;
  layerId: string;
  shotIndex: number;
  trackTarget: FilmTrackTarget;
  update(edit: (film: FilmDoc) => FilmDoc): void;
  preview(film: FilmDoc): void;
  report(message: string): void;
  selectLayer(id: string): void;
  selectFrame(frame: number): void;
  repaint(): void;
  mediaControls(): HTMLElement | null;
}

export const filmButton = (text: string, onclick: () => void, disabled = false) =>
  h('button', { type: 'button', text, onclick, disabled });
export const filmField = (label: string, input: HTMLElement) => {
  if (!input.hasAttribute('aria-label')) input.setAttribute('aria-label', label);
  return h('label', { class: 'film-doc-field' }, h('span', { text: label }), input);
};
const row = (...elements: (HTMLElement | null)[]) => h('div', { class: 'film-doc-row' }, ...elements);
const inspector = (title: string, ...elements: (Element | null)[]) => h('section', {},
  h('h3', { text: title }), ...elements);
const options = <T extends string>(values: readonly T[]): Array<[T, string]> => values.map((value) => [value, value.replaceAll('_', ' ')]);

export function filmSelect<T extends string>(choices: readonly (readonly [T, string])[], value: string, change: (next: T) => void) {
  const select = h('select', { onchange: () => change(select.value as T) },
    ...choices.map(([id, label]) => h('option', { value: id, text: label })));
  select.value = value;
  return select;
}

export function filmNumber(value: number | undefined, label: string, change: (next: number) => void,
  attrs: { min?: number; max?: number; step?: number | 'any' } = {}) {
  const input = h('input', { type: 'number', step: 'any', ...attrs, 'aria-label': label });
  if (value !== undefined) input.value = String(value);
  input.addEventListener('change', () => {
    if (Number.isFinite(input.valueAsNumber)) change(input.valueAsNumber);
    else input.value = value === undefined ? '' : String(value);
  });
  return input;
}

export function filmText(value: string, change: (next: string) => void) {
  const input = h('input', { type: 'text', value, onchange: () => change(input.value) });
  return input;
}

function checkbox(label: string, value: boolean, change: (value: boolean) => void) {
  const input = h('input', { type: 'checkbox', checked: value, onchange: () => change(input.checked) });
  return filmField(label, input);
}

const defaults = {
  GaussianBlur: { op: 'GaussianBlur', radiusPx: 2 },
  Threshold: { op: 'Threshold', cutoff: 0.5 },
  FindEdges: { op: 'FindEdges', strength: 1 },
  GradientMap: { op: 'GradientMap', stops: [{ pos: 0, hex: '141311' }, { pos: 1, hex: 'F7F3EA' }] },
  LuminanceDisplace: { op: 'LuminanceDisplace', maxOffsetPx: 2 },
  SelectiveBloom: { op: 'SelectiveBloom', threshold: 0.8, radiusPx: 4, intensity: 0.5 },
  VerticalCRTColumns: { op: 'VerticalCRTColumns', pitchPx: 2, strength: 0.4 },
  AnamorphicFlare: { op: 'AnamorphicFlare', threshold: 0.8, streakLengthPx: 12, intensity: 0.5 },
  HalftoneDotGrid: { op: 'HalftoneDotGrid', cellPx: 6, angleDeg: 30 },
} satisfies Record<AtomicOperatorSpec['op'], AtomicOperatorSpec>;

function editOperator(op: AtomicOperatorSpec, refs: Array<[string, string]>, apply: (op: AtomicOperatorSpec) => void): HTMLElement {
  const set = (key: string, value: unknown) => apply({ ...op, [key]: value });
  const fields = op as unknown as Record<string, number | string | boolean | undefined>;
  const num = (key: string, label: string, min?: number, max?: number) =>
    filmField(label, filmNumber(fields[key] as number | undefined, label, (value) => set(key, value), { min, max }));
  const color = (key: string, label: string) => filmField(label, filmText(String(fields[key] ?? ''), (value) => set(key, value || undefined)));
  const ref = (key: string) => filmField('Source layer', filmSelect([['', 'Current layer'], ...refs], String(fields[key] ?? ''),
    (value) => set(key, value || undefined)));
  switch (op.op) {
    case 'GaussianBlur': return row(num('radiusPx', 'Radius (px)', 0));
    case 'Threshold': return row(num('cutoff', 'Cutoff', 0, 1), num('softness', 'Softness', 0), color('inkHex', 'Ink hex'), color('paperHex', 'Paper hex'));
    case 'FindEdges': return row(num('strength', 'Strength', 0), color('inkHex', 'Ink hex'),
      checkbox('Invert edges', op.invert ?? false, (value) => set('invert', value)));
    case 'GradientMap': {
      const change = (index: number, patch: Partial<AtomicGradientStop>) =>
        apply({ ...op, stops: op.stops.map((stop, i) => i === index ? { ...stop, ...patch } : stop).sort((a, b) => a.pos - b.pos) });
      return h('div', {}, ...op.stops.map((stop, i) => row(
        filmField('Stop position', filmNumber(stop.pos, 'Stop position', (pos) => change(i, { pos }), { min: 0, max: 1 })),
        filmField('Stop hex', filmText(stop.hex, (hex) => change(i, { hex }))),
        filmButton('Remove stop', () => apply({ ...op, stops: op.stops.filter((_, j) => i !== j) }), op.stops.length <= 2))),
      filmButton('Add stop', () => apply({ ...op, stops: [...op.stops, { pos: 1, hex: 'F7F3EA' }] })));
    }
    case 'LuminanceDisplace': return row(ref('sourceLayerId'), num('maxOffsetPx', 'Offset (px)'),
      filmField('Axis', filmSelect(options(['xy', 'x', 'y']), op.axis ?? 'xy', (value) => set('axis', value))));
    case 'SelectiveBloom': return row(ref('sourceLayerId'), num('threshold', 'Threshold', 0, 1), num('radiusPx', 'Radius (px)', 0), num('intensity', 'Intensity', 0));
    case 'VerticalCRTColumns': return row(filmField('Pitch (px)', filmSelect(options(['1', '2']), String(op.pitchPx), (value) => set('pitchPx', Number(value)))),
      num('strength', 'Strength', 0, 1), color('phosphorTint', 'Tint hex'));
    case 'AnamorphicFlare': return row(ref('trackLayerId'), num('threshold', 'Threshold', 0, 1), num('streakLengthPx', 'Streak (px)', 0),
      num('intensity', 'Intensity', 0), color('tintHex', 'Tint hex'));
    case 'HalftoneDotGrid': return row(num('cellPx', 'Cell (px)', 0.01), num('angleDeg', 'Angle (°)'), color('inkHex', 'Ink hex'), color('paperHex', 'Paper hex'));
  }
}
type AtomicGradientStop = Extract<AtomicOperatorSpec, { op: 'GradientMap' }>['stops'][number];

function editMask(view: FilmEditorView, layer: StageLayerSpec, refs: Array<[string, string]>): HTMLElement {
  const { update } = view;
  const { id, mask } = layer;
  const set = (change: Partial<Omit<LayerMaskSpec, 'kind'>>) => update((doc) => nudgeMaskAperture(doc, id, change));
  const preview = (change: Partial<Omit<LayerMaskSpec, 'kind'>>) => view.preview(nudgeMaskAperture(view.film, id, change));
  const kinds = [['', 'None'], ...options(LAYER_MASK_KINDS)] as const;
  const kindSelect = filmField('Mask', filmSelect(kinds, mask?.kind ?? '', (kind) => {
    if (!kind) return update((doc) => setLayerMask(doc, id, undefined));
    let spec: LayerMaskSpec;
    if (kind === 'vector_cutout') {
      spec = { kind, points: [[0.18, 0.18], [0.82, 0.18], [0.82, 0.82], [0.18, 0.82]] };
    } else if (kind === 'starburst_cutout') {
      spec = { kind, innerRadius: 0.18, outerRadius: 0.43, rays: 8 };
    } else {
      const sourceLayerId = mask?.sourceLayerId ?? refs[0]?.[0];
      if (!sourceLayerId) { view.report('Add another layer to use as a matte.'); view.repaint(); return; }
      spec = { kind, sourceLayerId };
    }
    update((doc) => setLayerMask(doc, id, { invert: mask?.invert, featherPx: mask?.featherPx, ...spec }));
  }));
  if (!mask) return row(kindSelect);
  const feather = h('input', { type: 'range', min: 0, max: Math.max(64, mask.featherPx ?? 0), step: 0.25, value: mask.featherPx ?? 0 });
  feather.addEventListener('input', () => preview({ featherPx: Number(feather.value) }));
  feather.addEventListener('change', () => set({ featherPx: Number(feather.value) }));
  const fields = row(kindSelect,
    checkbox('Invert mask', mask.invert ?? false, (invert) => set({ invert })),
    filmField('Feather aperture', feather),
    filmField('Feather (px)', filmNumber(mask.featherPx ?? 0, 'Feather (px)', (featherPx) => set({ featherPx }), { min: 0 })));
  if (mask.kind === 'starburst_cutout') {
    for (const [key, label] of [['innerRadius', 'Inner radius'], ['outerRadius', 'Outer radius'], ['rays', 'Rays']] as const) {
      const value = mask[key]!;
      if (key !== 'rays') {
        const aperture = h('input', { type: 'range', min: 0, max: Math.max(1, value), step: 0.005, value });
        const changedRadius = () => {
          const next = Number(aperture.value);
          return key === 'innerRadius' ? Math.min(next, Math.max(0, mask.outerRadius! - 0.000001))
            : Math.max(next, mask.innerRadius! + 0.000001);
        };
        aperture.addEventListener('input', () => preview({ [key]: changedRadius() }));
        aperture.addEventListener('change', () => set({ [key]: changedRadius() }));
        fields.append(filmField(label + ' aperture', aperture));
      }
      fields.append(filmField(label, filmNumber(value, label, (next) => set({ [key]: next }), { min: key === 'rays' ? 3 : 0, step: key === 'rays' ? 1 : 'any' })));
    }
  } else if (mask.kind === 'vector_cutout') {
    const points = mask.points!;
    fields.append(h('details', {}, h('summary', { text: 'Polygon vertices' }),
      ...points.map(([x, y], i) => {
        const point = (axis: number, value: number) => set({ points: points.map((p, j) => i !== j ? p : axis ? [x, value] : [value, y]) });
        return row(filmField(`Vertex ${i + 1} X`, filmNumber(x, `Vertex ${i + 1} X`, (next) => point(0, next))),
          filmField(`Vertex ${i + 1} Y`, filmNumber(y, `Vertex ${i + 1} Y`, (next) => point(1, next))),
          filmButton('Remove vertex', () => set({ points: points.filter((_, j) => j !== i) }), points.length <= 3));
      }),
      filmButton('Add vertex', () => set({ points: [...points, [0.5, 0.5]] }))));
  } else {
    fields.append(filmField('Matte layer', filmSelect(refs, mask.sourceLayerId!, (sourceLayerId) => set({ sourceLayerId }))));
  }
  return fields;
}

const layerKinds = [
  ['mesh_cartridge', 'Cartridge mesh'], ['kinetic_text', 'Kinetic text'], ['cel_overlay', 'Cel overlay'],
] as const;
const layerLabels: Record<StageLayerSpec['kind'], string> = {
  mesh_cartridge: 'Cartridge mesh', photo_plate: 'Photo plate', video_plate: 'Video plate', sprite_voxel: 'Sprite voxel',
  kinetic_text: 'Kinetic text', cel_overlay: 'Cel overlay', hud_overlay: 'HUD overlay', solid_slab: 'Solid slab',
  sdf_march: 'SDF raymarch',
};

export function newFilmId(prefix: string, entries: readonly { id: string }[]): string {
  const ids = new Set(entries.map(({ id }) => id));
  let index = 1;
  while (ids.has(`${prefix}_${index}`)) index++;
  return `${prefix}_${index}`;
}

export function editLayerControls(view: FilmEditorView): HTMLElement {
  const { film, layerId, frame, update } = view;
  const layers = film.lanes.stage?.layers ?? [];
  const layer = layers.find(({ id }) => id === layerId);
  const tree = h('div', { class: 'film-doc-tree', role: 'group', 'aria-label': 'Layers' },
    ...[...layers].sort((a, b) => b.zIndex - a.zIndex).map((entry) => {
      const button = filmButton(`${entry.id} · ${layerLabels[entry.kind]}`, () => view.selectLayer(entry.id));
      button.dataset.filmLayer = entry.id;
      button.setAttribute('aria-pressed', String(entry === layer));
      return button;
    }));
  const kind = filmSelect(layerKinds, 'kinetic_text', () => {});
  const add = filmButton('Add layer', () => {
    const id = newFilmId(kind.value, layers);
    const base = { id, zIndex: Math.max(-1, ...layers.map((entry) => entry.zIndex)) + 1, transform: { position: [0, 0, 0] as [number, number, number] } };
    let entry: StageLayerSpec;
    switch (kind.value) {
      case 'mesh_cartridge': entry = { ...base, kind: 'mesh_cartridge', subject: { kind: 'vault_cast', castRef: 'capsule_man' } }; break;
      case 'cel_overlay': entry = { ...base, kind: 'cel_overlay', cel: { fps: 12, mode: 'strokes',
        strokes: [{ fromFrame: frame, toFrame: film.header.durationFrames - 1, colorHex: 'D6361F', widthPx: 2, points: [[20, 35], [48, 57], [74, 30]] }] } }; break;
      default: entry = { ...base, kind: 'kinetic_text', text: 'Title', behavior: 'char_stagger', colorHex: 'F7F3EA', sizePx: 24, fromFrame: frame }; break;
    }
    update((doc) => entry.kind === 'kinetic_text' ? upsertKineticTextCue(doc, entry) : upsertFilmLayer(doc, entry));
    view.selectLayer(id);
  });
  const panel = inspector('Layer stack', tree, row(filmField('New layer type', kind), add), view.mediaControls());
  if (!layer) return panel;

  const { transform } = layer;
  const value = (param: string, fallback: number) => transform.tracks?.[param] ? evalKeyframeTrack(transform.tracks[param], frame) : fallback;
  const field = (key: 'x' | 'y' | 'z' | 'scale' | 'rotDeg' | 'opacity', label: string, current: number) =>
    filmField(label, filmNumber(current, label, (next) => update((doc) => nudgeLayerTransform(doc, layerId, { [key]: next - current }, frame))));
  const refs = layers.filter(({ id }) => id !== layerId).map(({ id }): [string, string] => [id, id]);
  const opKind = filmSelect(options(ATOMIC_OPERATORS), 'GaussianBlur', () => {});
  const ops = layer.operators ?? [];
  const end = film.header.durationFrames - 1;
  const number = (label: string, n: number, edit: (value: number) => Partial<StageLayerSpec>, min?: number, max?: number) =>
    filmField(label, filmNumber(n, label, (next) => update((doc) => updateFilmLayer(doc, layerId, (entry) => ({ ...entry, ...edit(next) }) as StageLayerSpec)),
      { min, max, step: 1 }));

  panel.append(
    inspector('Transform', row(field('x', 'X', value('position.x', transform.position[0])), field('y', 'Y', value('position.y', transform.position[1])),
      field('z', 'Z', value('position.z', transform.position[2])), field('scale', 'Scale', value('scale.x', transform.scale?.[0] ?? 1)),
      field('rotDeg', 'Rotation (°)', value('rotationDeg.z', transform.rotationDeg?.[2] ?? 0)), field('opacity', 'Opacity', value('opacity', transform.opacity ?? 1))),
    row(number('Stack order', layer.zIndex, (zIndex) => ({ zIndex })),
      number('Layer in', layer.fromFrame ?? 0, (fromFrame) => ({ fromFrame }), 0, end),
      number('Layer out', layer.toFrame ?? end, (toFrame) => ({ toFrame }), 0, end),
      filmButton('Remove layer', () => update((doc) => removeFilmLayer(doc, layerId))))),
    inspector('Compositing',
      row(filmField('Blend mode', filmSelect(options(BLEND_MODES), layer.blendMode ?? 'Normal',
        (mode) => update((doc) => setLayerBlendMode(doc, layerId, mode)))),
      filmField('Cartridge override', filmSelect([['', 'Inherit shot'], ...STYLE_CARTRIDGES.map((cart): [string, string] => [cart.id, cart.title])],
        layer.cartridgeId ?? '', (cartridgeId) => update((doc) => updateFilmLayer(doc, layerId, (entry) => ({ ...entry, cartridgeId: cartridgeId || undefined })))))),
      editMask(view, layer, refs),
      ...ops.map((op, i) => h('fieldset', {}, h('legend', { text: op.op }),
        editOperator(op, refs, (next) => update((doc) => upsertAtomicOperator(doc, layerId, next, i))),
        row(filmButton('Move earlier', () => update((doc) => reorderAtomicOperator(doc, layerId, i, i - 1)), i === 0),
          filmButton('Move later', () => update((doc) => reorderAtomicOperator(doc, layerId, i, i + 1)), i === ops.length - 1),
          filmButton('Remove operator', () => update((doc) => removeAtomicOperator(doc, layerId, i)))))),
      row(filmField('Atomic operator', opKind), filmButton('Add operator',
        () => update((doc) => upsertAtomicOperator(doc, layerId, defaults[opKind.value as AtomicOperatorSpec['op']]))))),
  );
  if (layer.kind === 'kinetic_text') {
    const set = (change: Parameters<typeof nudgeKineticCue>[2]) => update((doc) => nudgeKineticCue(doc, layerId, change));
    panel.append(inspector('Kinetic text',
      filmField('Text', filmText(layer.text, (text) => set({ text }))),
      row(filmField('Behavior', filmSelect(options(['static', 'char_stagger', 'cursor_block', 'object_sub', 'scatter_3d'] as const), layer.behavior,
        (behavior) => set({ behavior }))),
      filmField('Size (px)', filmNumber(layer.sizePx, 'Text size (px)', (sizePx) => set({ sizePx }), { min: 1 })),
      filmField('Text hex', filmText(layer.colorHex, (colorHex) => set({ colorHex }))),
      filmField('Font reference', filmText(layer.fontRef ?? '', (fontRef) => set({ fontRef: fontRef || undefined }))))));
  }
  return panel;
}

type TrackOwner = { tracks?: Record<string, KeyframeTrack> };
function targetOwner(view: FilmEditorView): TrackOwner | undefined {
  const { film, layerId, shotIndex, trackTarget } = view;
  if (trackTarget.kind === 'layer') return film.lanes.stage?.layers.find((layer) => layer.id === layerId)?.transform;
  if (trackTarget.kind === 'camera') return perspectiveCamera(film.lanes.shots[shotIndex]);
  return film.lanes.stage?.nullRigs?.find((rig) => rig.id === trackTarget.rigId);
}

const vec = (name: string) => ['x', 'y', 'z'].map((axis) => `${name}.${axis}`);
const trackParams = {
  layer: [...vec('position'), ...vec('rotationDeg'), ...vec('scale'), ...vec('anchor'), 'opacity'],
  camera: [...vec('position'), ...vec('target'), ...vec('up'), 'fovDeg', 'near', 'far', 'rollDeg', 'motionBlurShutter'],
  null: [...vec('position'), ...vec('rotationDeg'), ...vec('scale'), 'orbitSpeedDegPerSec'],
};

export function editTrackControls(view: FilmEditorView): HTMLElement {
  const { film, frame, trackTarget: target } = view;
  const rigs = film.lanes.stage?.nullRigs ?? [];
  const targets: Array<[string, string]> = [['layer', 'Selected layer'], ['camera', 'Shot camera'],
    ...rigs.map((rig): [string, string] => [`null:${rig.id}`, `Null · ${rig.id}`])];
  const scope = filmSelect(targets, target.kind === 'null' ? `null:${target.rigId}` : target.kind, (choice) => {
    const [kind, rigId] = choice.split(':');
    Object.assign(target, { kind, rigId, param: 'position.x', key: 0 });
    view.repaint();
  });
  const panel = inspector('Keyframe curves', filmField('Track owner', scope));
  const owner = targetOwner(view);
  if (!owner) return panel;
  const params = trackParams[target.kind];
  if (!params.includes(target.param)) { target.param = params[0]; target.key = 0; }
  const keys = owner.tracks?.[target.param];
  const keyIndex = Math.max(0, Math.min(target.key, (keys?.length ?? 1) - 1));
  const param = target.param;
  const stage = film.lanes.stage;
  const withKeys = (doc: FilmDoc, next: KeyframeTrack | undefined): FilmDoc => {
    const tracks = { ...owner.tracks };
    if (next?.length) tracks[param] = next;
    else delete tracks[param];
    if (target.kind === 'layer') return updateFilmLayer(doc, view.layerId, (entry) => ({ ...entry, transform: { ...entry.transform, tracks } }));
    if (target.kind === 'camera') return {
      ...doc, lanes: { ...doc.lanes, shots: doc.lanes.shots.map((shot, i) =>
        i === view.shotIndex ? { ...shot, perspectiveCamera: { ...perspectiveCamera(shot), tracks } } : shot) },
    };
    return { ...doc, lanes: { ...doc.lanes, stage: { ...stage!, nullRigs: rigs.map((rig) => rig.id === target.rigId ? { ...rig, tracks } : rig) } } };
  };
  const updateKeys = (next: KeyframeTrack | undefined) => view.update((doc) => withKeys(doc, next));
  const stageValue = owner as TrackOwner & Record<string, number | number[] | undefined>;
  const [field, axis] = param.split('.');
  const base = axis ? (stageValue[field] as number[] | undefined)?.[['x', 'y', 'z'].indexOf(axis)] : stageValue[field] as number | undefined;
  panel.append(row(filmField('Property', filmSelect(options(params), param, (next) => { target.param = next; target.key = 0; view.repaint(); })),
    filmButton('Add key at playhead', () => {
      const value = keys ? evalKeyframeTrack(keys, frame) : base ?? (field === 'scale' || field === 'opacity' || param === 'up.y' ? 1 : 0);
      const next = putFilmKey(keys, frame, value);
      target.key = next.findIndex((key) => key.frame === frame);
      updateKeys(next);
    }, keys?.some((key) => key.frame === frame))));
  if (!keys) return panel;
  const key = keys[keyIndex];
  const replace = (patch: Partial<typeof key>) => updateKeys(keys.map((entry, i) => i === keyIndex ? { ...entry, ...patch } : entry));
  panel.append(
    row(filmField('Keyframe', filmSelect(keys.map((entry, i) => [String(i), `Frame ${entry.frame}`]), String(keyIndex),
      (next) => { target.key = Number(next); view.repaint(); })),
    filmField('Key frame', filmNumber(key.frame, 'Key frame', (next) => replace({ frame: next }),
      { min: (keys[keyIndex - 1]?.frame ?? -1) + 1, max: (keys[keyIndex + 1]?.frame ?? film.header.durationFrames) - 1, step: 1 })),
    filmField('Key value', filmNumber(key.value, 'Key value', (value) => replace({ value }))),
    filmButton('Go to key', () => view.selectFrame(key.frame)),
    filmButton('Remove key', () => updateKeys(keys.filter((_, i) => i !== keyIndex)))),
  );
  if (keys[keyIndex + 1]) panel.append(mountFilmCurveDrawer(keys, keyIndex, target, updateKeys, (next) => view.preview(withKeys(film, next))));
  return panel;
}

const silenceLabels = ['Blackout vacuum', 'Blackout punch', 'Polarity flip', 'A/B hold'];
export function editTimelineControls(view: FilmEditorView): HTMLElement {
  const { film, frame, update, shotIndex } = view;
  const last = film.header.durationFrames - 1;
  const { shots } = film.lanes;
  const shot = shots[shotIndex];
  const events = film.lanes.edit?.events ?? [];
  const layers = film.lanes.stage?.layers ?? [];
  const refs = layers.map(({ id }): [string, string] => [id, id]);
  const editShots = (change: (shots: FilmDoc['lanes']['shots']) => FilmDoc['lanes']['shots']) =>
    update((doc) => ({ ...doc, lanes: { ...doc.lanes, shots: change(doc.lanes.shots) } }));
  const editShot = (change: Partial<typeof shot>) => editShots((entries) => entries.map((entry, i) => i === shotIndex ? { ...entry, ...change } : entry));
  const n = (label: string, value: number, change: (next: number) => void, min = 0, max = last) =>
    filmField(label, filmNumber(value, label, change, { min, max, step: 1 }));
  const setEvent = (i: number, event: EditEventSpec) => update((doc) => {
    const next = events.slice();
    next[i] = event;
    return setFilmEvents(doc, next);
  });
  const beatFrame = (at: number, beats = 1) => {
    const step = beats * 60 * SAMPLE_RATE / (film.header.bpm ?? 120);
    const candidate = Math.round(frameToSample(at) / step);
    const lastBeat = Math.floor((frameToSample(last + 1) - 1) / step);
    return sampleToFrame(Math.floor(Math.min(candidate, lastBeat) * step));
  };
  const kind = filmSelect(EDIT_EVENT_KINDS.map((entry, i) => [entry, silenceLabels[i]]), 'blackout_vacuum', () => {});
  const addSilence = () => {
    const beat = beatFrame(frame);
    switch (kind.value) {
      case 'blackout_vacuum': return setEvent(events.length, { kind: 'blackout_vacuum', fromFrame: frame, toFrame: Math.min(last, frame + 5) });
      case 'blackout_punch': {
        const downbeat = beatFrame(frame, 4);
        return setEvent(events.length, { kind: 'blackout_punch', fromFrame: downbeat, durationFrames: Math.min(2, last - downbeat + 1) });
      }
      case 'polarity_flip': return setEvent(events.length, { kind: 'polarity_flip', frame, mode: 'paper_white' });
      default:
        if (layers.length < 2) return view.report('Add two layers for the A/B hold.');
        return setEvent(events.length, { kind: 'ab_contrast_hold', fromFrame: beat,
          splitFrame: Math.min(last, Math.max(beat + 1, beatFrame(beat + Math.round(60 * VIDEO_FPS / (film.header.bpm ?? 120))))),
          toFrame: Math.min(last, beat + Math.ceil(120 * VIDEO_FPS / (film.header.bpm ?? 120)) - 1),
          rawLayerId: layers[0].id, styledLayerId: layers[1].id });
    }
  };
  const captions = film.lanes.edit?.captions ?? [];
  function trimShot(entry: typeof shot, fromFrame: number, toFrame: number): typeof shot {
    const fit = <T extends { fromFrame: number; toFrame: number }>(span: T | undefined) =>
      span && span.fromFrame <= toFrame && span.toFrame >= fromFrame
        ? { ...span, fromFrame: Math.max(span.fromFrame, fromFrame), toFrame: Math.min(span.toFrame, toFrame) }
        : undefined;
    return { ...entry, fromFrame, toFrame, peel: fit(entry.peel), receiptCard: fit(entry.receiptCard) };
  }
  return inspector('Cuts, silence & captions',
    filmDocTimelineStrip(film, frame, view.selectFrame),
    row(filmField('Shot cartridge', filmSelect(STYLE_CARTRIDGES.map((cart) => [cart.id, cart.title]), shot.cartridgeId,
      (cartridgeId) => editShot({ cartridgeId }))),
    filmField('Transition', filmSelect(options(FILM_TRANSITIONS), shot.transition, (transition) => editShot({ transition }))),
    filmField('Aspect', filmSelect(options(['16:9', '9:16', '1:1'] as const), film.header.aspect,
      (aspect) => update((doc) => ({ ...doc, header: { ...doc.header, aspect } }))))),
    row(shotIndex > 0 ? n('Cut starts', shot.fromFrame, (fromFrame) => editShots((entries) => entries.map((entry, i) =>
      i === shotIndex - 1 ? trimShot(entry, entry.fromFrame, fromFrame - 1)
        : i === shotIndex ? trimShot(entry, fromFrame, entry.toFrame) : entry)),
    shots[shotIndex - 1].fromFrame + 1, shot.toFrame) : null,
    filmButton('Split shot at playhead', () => editShots((entries) => entries.flatMap((entry, i) => i !== shotIndex ? [entry] : [
      trimShot(entry, entry.fromFrame, frame - 1),
      { ...trimShot(entry, frame, entry.toFrame), id: newFilmId('shot', entries) },
    ])), frame <= shot.fromFrame)),
    h('div', { class: 'film-doc-strip', 'aria-label': 'Visual silence track' },
      ...events.map((event, i) => {
        const [from, to] = editEventSpan(event);
        const label = silenceLabels[EDIT_EVENT_KINDS.indexOf(event.kind)];
        const updateEvent = (change: Partial<EditEventSpec>) => setEvent(i, { ...event, ...change } as EditEventSpec);
        let fields: HTMLElement;
        switch (event.kind) {
          case 'polarity_flip': fields = row(n('Flip frame', event.frame, (next) => updateEvent({ frame: next })),
            filmField('Polarity', filmSelect(options(['paper_white', 'void_black', 'solid_ink'] as const), event.mode, (mode) => updateEvent({ mode }))),
            filmField('Ink hex', filmText(event.inkHex ?? '', (inkHex) => updateEvent({ inkHex: inkHex || undefined }))));
            break;
          case 'blackout_punch': fields = row(n('Punch start', from, (fromFrame) => updateEvent({ fromFrame })),
            n('Length', event.durationFrames, (durationFrames) => updateEvent({ durationFrames }), 1, last - from + 1),
            filmButton('Snap punch to downbeat', () => {
              const fromFrame = beatFrame(from, 4);
              updateEvent({ fromFrame, durationFrames: Math.min(event.durationFrames, last - fromFrame + 1) });
            }));
            break;
          case 'ab_contrast_hold': fields = row(n('Hold in', from, (fromFrame) => updateEvent({ fromFrame })),
            n('Swap frame', event.splitFrame, (splitFrame) => updateEvent({ splitFrame }), from, to),
            n('Hold out', to, (toFrame) => updateEvent({ toFrame })),
            filmField('A layer', filmSelect(refs, event.rawLayerId, (rawLayerId) => updateEvent({ rawLayerId }))),
            filmField('B layer', filmSelect(refs, event.styledLayerId, (styledLayerId) => updateEvent({ styledLayerId }))),
            filmButton('Snap swap to beat', () => updateEvent({ splitFrame: Math.max(from, Math.min(to, beatFrame(event.splitFrame))) })));
            break;
          default: fields = row(n('Vacuum in', from, (fromFrame) => updateEvent({ fromFrame })), n('Vacuum out', to, (toFrame) => updateEvent({ toFrame })));
        }
        return h('fieldset', {}, h('legend', { text: `${label} · ${from}–${to}` }), fields,
          row(filmButton('Go to silence cue', () => view.selectFrame(from)),
            filmButton('Remove silence cue', () => update((doc) => setFilmEvents(doc, events.filter((_, j) => i !== j))))));
      })),
    row(filmField('Silence cue', kind), filmButton('Add silence cue', addSilence),
      filmButton('Toggle blackout at playhead', () => update((doc) => toggleBlackoutCut(doc, frame)))),
    h('div', { class: 'film-doc-strip', 'aria-label': 'Caption track' },
      ...captions.map((cue) => {
        const set = (patch: Partial<typeof cue>) => update((doc) => upsertCaptionCue(doc, { ...cue, ...patch }));
        return h('fieldset', {}, h('legend', { text: `${cue.id} · ${cue.fromFrame}–${cue.toFrame}` }),
          filmField('Caption text', filmText(cue.text, (text) => set({ text }))),
          row(n('Caption in', cue.fromFrame, (fromFrame) => set({ fromFrame })),
            n('Caption out', cue.toFrame, (toFrame) => set({ toFrame })),
            filmField('Safe-zone position', filmSelect(options(['bottom', 'center', 'top'] as const), cue.position ?? 'bottom', (position) => set({ position }))),
            filmField('Caption style', filmSelect(options(['clean', 'editorial', 'terminal'] as const), cue.style ?? 'clean', (style) => set({ style }))),
            filmField('Caption text hex', filmText(cue.colorHex ?? '', (colorHex) => set({ colorHex: colorHex || undefined }))),
            filmField('Caption ground hex', filmText(cue.bgHex ?? '', (bgHex) => set({ bgHex: bgHex || undefined })))),
          row(filmButton('Go to caption', () => view.selectFrame(cue.fromFrame)),
            filmButton('Remove caption', () => update((doc) => removeCaptionCue(doc, cue.id)))));
      }),
      filmButton('Add caption', () => update((doc) => upsertCaptionCue(doc,
        { id: newFilmId('caption', captions), text: 'Caption', fromFrame: frame, toFrame: Math.min(last, frame + 59) })))),
  );
}
