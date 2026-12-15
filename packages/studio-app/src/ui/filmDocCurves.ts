import {
  clamp, evalKeyframeTrack, SPRING_DEFAULT_DAMPING, SPRING_DEFAULT_STIFFNESS, VIDEO_FPS, type KeyframeCurve,
} from '@sakugra/contracts';

type EasingFields = Pick<KeyframeCurve, 'interp' | 'outTangent' | 'stiffness' | 'damping'>;
export interface FilmCurveSpec extends EasingFields {
  inTangent?: KeyframeCurve['inTangent'];
  durationFrames?: number;
}

export const FILM_CURVE_PRESETS = {
  linear: { interp: 'linear' },
  ease_out_ink: { interp: 'bezier', outTangent: [0.16, 1], inTangent: [0.3, 1] },
  snap_cut: { interp: 'step' },
  spring_pop: { interp: 'spring', stiffness: 240, damping: 12 },
  spring_settle: { interp: 'spring', stiffness: 169, damping: 26 },
} satisfies Record<string, FilmCurveSpec>;

/** Read and write only the fields owned by this segment, retaining implicit defaults. */
export function filmCurveFromKeyframes(from: KeyframeCurve, to: KeyframeCurve): FilmCurveSpec {
  const { interp, outTangent, stiffness, damping } = from;
  return { interp, outTangent, stiffness, damping, inTangent: to.inTangent, durationFrames: to.frame - from.frame };
}

export function filmCurveToKeyframes(spec: FilmCurveSpec, from: KeyframeCurve, to: KeyframeCurve): [KeyframeCurve, KeyframeCurve] {
  const { interp, outTangent, stiffness, damping, inTangent } = spec;
  return [
    { ...from, interp, outTangent: outTangent && [...outTangent], stiffness, damping },
    { ...to, inTangent: inTangent && [...inTangent] },
  ];
}

function unitSegment(spec: FilmCurveSpec): [KeyframeCurve, KeyframeCurve] {
  return filmCurveToKeyframes(spec, { frame: 0, value: 0 }, { frame: spec.durationFrames ?? VIDEO_FPS, value: 1 });
}

/** Uses the renderer's detMath-backed interpolation and the same film-clock spring duration. */
export function evalFilmCurve(spec: FilmCurveSpec, u: number): number {
  const keys = unitSegment(spec);
  return evalKeyframeTrack(keys, clamp(u, 0, 1) * keys[1].frame);
}

export function clampFilmCurveHandle(x: number, y: number, minValue = -1, maxValue = 2): [number, number] {
  return [clamp(x, 0, 1), clamp(y, minValue, maxValue)];
}

export function springCurveParameters(spec: FilmCurveSpec) {
  return { stiffness: spec.stiffness ?? SPRING_DEFAULT_STIFFNESS, damping: spec.damping ?? SPRING_DEFAULT_DAMPING };
}

export const CURVE_GRAPH = { width: 320, height: 148, pad: 12 } as const;

export function buildCurveEditorSvgData(spec: FilmCurveSpec, graph: 'value' | 'speed' = 'value',
  range?: { min: number; max: number }) {
  const keys = unitSegment(spec);
  const count = 96;
  const values = Array.from({ length: count + 1 }, (_, i) => evalKeyframeTrack(keys, i / count * keys[1].frame));
  const samples = graph === 'value' ? values : values.map((value, i) => (
    i === 0 ? (values[1] - value) * count : (value - values[i - 1]) * count
  ));
  const tangents = spec.interp === 'bezier' ? {
    outTangent: spec.outTangent ?? [1 / 3, 1 / 3],
    inTangent: spec.inTangent ?? [2 / 3, 2 / 3],
  } : undefined;
  const handles = tangents ? ([
    { field: 'outTangent', u: tangents.outTangent[0], value: tangents.outTangent[1], end: 0 },
    { field: 'inTangent', u: tangents.inTangent[0], value: tangents.inTangent[1], end: 1 },
  ] as const).map((handle) => ({
    ...handle,
    graphValue: graph === 'value' ? handle.value
      : (handle.value - handle.end) / ((handle.u - handle.end) || (handle.end ? -0.01 : 0.01)),
  })) : [];
  const controls = handles.map(({ graphValue }) => graphValue);
  const min = range?.min ?? Math.min(graph === 'value' ? -0.15 : 0, ...samples, ...controls);
  const max = range?.max ?? Math.max(graph === 'value' ? 1.15 : 1, ...samples, ...controls);
  const { width, height, pad } = CURVE_GRAPH;
  const point = (u: number, value: number) => ({
    x: pad + u * (width - 2 * pad),
    y: height - pad - (value - min) / (max - min) * (height - 2 * pad),
  });
  const path = samples.map((value, i) => {
    const { x, y } = point(i / count, value);
    return `${i === 0 ? 'M' : 'L'}${x.toFixed(3)} ${y.toFixed(3)}`;
  }).join(' ');
  return { path, min, max, zero: point(0, 0).y, handles: handles.map(({ field, u, graphValue, end }) => ({
    field, anchor: point(end, graph === 'value' ? end : graphValue), ...point(u, graphValue),
  })) };
}
