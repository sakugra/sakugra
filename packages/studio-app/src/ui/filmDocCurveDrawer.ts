import { KEYFRAME_INTERPS, clamp, type KeyframeTrack } from '@sakugra/contracts';
import { h } from './dom.ts';
import { filmField, filmNumber, filmSelect, type FilmTrackTarget } from './filmDocControls.ts';
import {
  CURVE_GRAPH, FILM_CURVE_PRESETS, buildCurveEditorSvgData, clampFilmCurveHandle, filmCurveFromKeyframes, filmCurveToKeyframes,
  springCurveParameters, type FilmCurveSpec,
} from './filmDocCurves.ts';

const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
};

export function mountFilmCurveDrawer(keys: KeyframeTrack, index: number, target: FilmTrackTarget,
  update: (next: KeyframeTrack) => void, preview: (next: KeyframeTrack) => void): HTMLElement {
  const [from, to] = [keys[index], keys[index + 1]];
  let curve = filmCurveFromKeyframes(from, to);
  const withCurve = (spec: FilmCurveSpec) => {
    const next = keys.slice();
    next.splice(index, 2, ...filmCurveToKeyframes(spec, from, to));
    return next;
  };
  const commit = (spec: FilmCurveSpec) => update(withCurve(spec));
  const { width, height, pad } = CURVE_GRAPH;
  const graph = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'film-doc-graph', role: 'img', 'aria-label': 'Keyframe curve' });
  let drag: { field: 'outTangent' | 'inTangent'; pointer: number; min: number; max: number } | undefined;
  const mode = () => target.graph ?? 'value';
  function draw(): void {
    const data = buildCurveEditorSvgData(curve, mode(), drag);
    graph.replaceChildren(
      svg('line', { x1: pad, x2: width - pad, y1: data.zero, y2: data.zero, class: 'film-doc-axis' }),
      svg('path', { d: data.path, class: 'film-doc-curve' }),
      ...data.handles.flatMap(({ field, anchor, x, y }) => [
        svg('line', { x1: anchor.x, y1: anchor.y, x2: x, y2: y, class: 'film-doc-axis' }),
        svg('circle', { cx: x, cy: y, r: 10, 'data-curve-handle': field, class: 'film-doc-handle' }),
      ]),
    );
  }
  graph.addEventListener('pointerdown', (event) => {
    const field = (event.target as SVGElement).getAttribute('data-curve-handle');
    if ((field !== 'outTangent' && field !== 'inTangent') || event.button !== 0) return;
    event.preventDefault();
    const { min, max } = buildCurveEditorSvgData(curve, mode());
    drag = { field, pointer: event.pointerId, min, max };
    graph.setPointerCapture(event.pointerId);
  });
  graph.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    const matrix = graph.getScreenCTM();
    if (!matrix) return;
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const u = clamp((x - pad) / (width - 2 * pad), 0, 1);
    const value = drag.min + (height - pad - y) / (height - 2 * pad) * (drag.max - drag.min);
    const endpoint = drag.field === 'outTangent' ? 0 : 1;
    const v = mode() === 'value' ? value : endpoint + (u - endpoint) * value;
    curve = { ...curve, [drag.field]: clampFilmCurveHandle(u, v, Math.min(-1, drag.min), Math.max(2, drag.max)) };
    draw();
    preview(withCurve(curve));
  });
  graph.addEventListener('pointerup', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag = undefined;
    commit(curve);
  });
  const cancelDrag = () => {
    if (!drag) return;
    drag = undefined;
    curve = filmCurveFromKeyframes(from, to);
    draw();
    preview(keys);
  };
  graph.addEventListener('pointercancel', cancelDrag);
  graph.addEventListener('lostpointercapture', cancelDrag);
  draw();

  const presets = Object.keys(FILM_CURVE_PRESETS) as Array<keyof typeof FILM_CURVE_PRESETS>;
  const controls = h('div', { class: 'film-doc-row' },
    filmField('Preset', filmSelect([['', 'Select preset'], ...presets.map((id): [typeof id, string] => [id, id.replaceAll('_', ' ')])],
      '', (preset) => { if (preset) commit(FILM_CURVE_PRESETS[preset]); })),
    filmField('Interpolation', filmSelect(KEYFRAME_INTERPS.map((id) => [id, id]), curve.interp ?? 'linear',
      (interp) => commit({ ...curve, interp }))),
    filmField('Graph', filmSelect([['value', 'Value'], ['speed', 'Speed']], mode(), (next) => { target.graph = next; draw(); })),
  );
  if (curve.interp === 'bezier') {
    for (const [field, fallback, label] of [
      ['outTangent', [1 / 3, 1 / 3], 'Outgoing'], ['inTangent', [2 / 3, 2 / 3], 'Incoming'],
    ] as const) {
      const [x, y] = curve[field] ?? fallback;
      controls.append(filmField(`${label} time`, filmNumber(x, `${label} handle time`, (next) =>
        commit({ ...curve, [field]: [clamp(next, 0, 1), y] }), { min: 0, max: 1 })),
      filmField(`${label} value`, filmNumber(y, `${label} handle value`, (next) =>
        commit({ ...curve, [field]: [x, next] }))));
    }
  }
  if (curve.interp === 'spring') {
    const { stiffness, damping } = springCurveParameters(curve);
    controls.append(filmField('Stiffness', filmNumber(stiffness, 'Spring stiffness', (next) => commit({ ...curve, stiffness: next }), { min: 0.01 })),
      filmField('Damping', filmNumber(damping, 'Spring damping', (next) => commit({ ...curve, damping: next }), { min: 0 })));
  }
  return h('div', { 'data-film-curve-drawer': '' }, controls, graph);
}
