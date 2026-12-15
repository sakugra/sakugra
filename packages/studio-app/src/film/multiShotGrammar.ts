/**
 * Multi-Shot Cinematic Camera Grammar & Bar-Snapped FilmDoc Compiler (`multiShotGrammar.ts`).
 * Browser-clean: zero `node:*` imports, zero `tools/` imports, pure `detMath`, LF-only.
 */
import {
  FILM_SCHEMA_VERSION, FilmDoc, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS,
  clamp, cos, detHash3U32, frameToSample, resolveStyleCartridge, sampleToFrame,
  sha256Hex, sin, splineVec, utf8,
  type FilmShot, type FilmTransition, type KeyframeCurve, type PerspectiveCameraSpec, type StageLayerSpec,
} from '@sakugra/contracts';
import { validateFilmDoc } from '../ui/filmDocModel.ts';

export const DEFAULT_VACUUM_MS = 150 as const;
export const MIN_SETTLE_HOLD_FRAMES = 4 as const;
export const MIN_MULTI_SHOT_COUNT = 6 as const;

export interface CameraKnot {
  readonly t: number;
  readonly pos: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fovDeg: number;
  readonly rollDeg?: number;
}

export interface EvaluatedCatmullRomCamera {
  readonly t: number;
  readonly pos: [number, number, number];
  readonly target: [number, number, number];
  readonly fovDeg: number;
  readonly rollDeg: number;
}

export interface MultiShotArcSpec {
  readonly slug: string;
  readonly title: string;
  readonly bpm: number;
  readonly fps?: number;
  readonly durationSec: number;
  readonly seed: number;
  readonly heroCartridgeId: string;
  readonly accentCartridgeId?: string;
  readonly vacuumMs?: number;
  readonly settleHoldFrames?: number;
  readonly width?: number;
  readonly height?: number;
}

export type MultiShotRole =
  | 'wide_establish' | 'low_approach' | 'macro_detail' | 'blackout_vacuum'
  | 'climax_cut_1' | 'climax_cut_2' | 'climax_cut_3' | 'climax_cut_4'
  | 'settle_hold' | 'horizon_pullout';

export type ShotScaleClass = 'wide' | 'low' | 'macro' | 'medium' | 'blackout' | 'hold';

export interface MultiShotArcShot {
  readonly id: string;
  readonly role: MultiShotRole;
  readonly scaleClass: ShotScaleClass;
  readonly fromFrame: number;
  readonly toFrame: number;
  readonly fromSec: number;
  readonly toSec: number;
  readonly cartridgeId: string;
  readonly transition: FilmTransition;
  readonly beatSyncMode: 'transient' | 'narrative_hold';
  readonly knots: readonly CameraKnot[];
  readonly settleHoldFrames: number;
}

export interface CompiledMultiShotArc {
  readonly doc: FilmDoc;
  readonly shots: readonly MultiShotArcShot[];
  readonly cameraSplines: Readonly<Record<string, readonly CameraKnot[]>>;
  readonly vacuumWindowSec: number;
  readonly vacuumSpan: { readonly fromFrame: number; readonly toFrame: number };
  readonly settleWindow: { readonly fromFrame: number; readonly toFrame: number; readonly frames: number };
}

type Vec3 = [number, number, number];

/** Evaluate a C1-continuous non-uniform Catmull-Rom camera spline at `t`, clamping endpoints. */
export function evalCatmullRomCamera(knots: readonly CameraKnot[], t: number): EvaluatedCatmullRomCamera {
  if (!Array.isArray(knots) || knots.length === 0) throw new Error('evalCatmullRomCamera requires at least one knot');
  if (!Number.isFinite(t)) throw new RangeError(`evalCatmullRomCamera requires finite t, got ${t}`);
  const times = new Array<number>(knots.length);
  const values = new Array<number[]>(knots.length);
  for (let i = 0; i < knots.length; i++) {
    const k = knots[i];
    if (!Number.isFinite(k.t) || (i > 0 && k.t <= knots[i - 1].t)) {
      throw new Error('evalCatmullRomCamera knot times must be finite and strictly increasing');
    }
    times[i] = k.t;
    values[i] = [k.pos[0], k.pos[1], k.pos[2], k.target[0], k.target[1], k.target[2], k.fovDeg, k.rollDeg ?? 0];
  }
  const ct = clamp(t, times[0], times[times.length - 1]);
  const v = splineVec(times, values, false, 1, ct);
  return { t: ct, pos: [v[0], v[1], v[2]], target: [v[3], v[4], v[5]], fovDeg: clamp(v[6], 6, 175), rollDeg: v[7] };
}

function nearestBarFrame(fromFrame: number, bpm: number): number {
  const spb = (4 * 60 * SAMPLE_RATE) / bpm;
  const bar = Math.floor(frameToSample(fromFrame) / spb);
  const before = sampleToFrame(Math.floor(bar * spb));
  const after = sampleToFrame(Math.floor((bar + 1) * spb));
  return fromFrame - before < after - fromFrame ? before : after;
}

function collectBarStarts(durationFrames: number, bpm: number): number[] {
  const spb = (4 * 60 * SAMPLE_RATE) / bpm;
  const starts: number[] = [0];
  for (let bar = 1; ; bar++) {
    const raw = sampleToFrame(Math.floor(bar * spb));
    if (raw >= durationFrames) break;
    const s = nearestBarFrame(raw, bpm);
    if (s > starts[starts.length - 1] && s < durationFrames && s === nearestBarFrame(s, bpm)) starts.push(s);
  }
  return starts;
}

type TplTuple = readonly [MultiShotRole, ShotScaleClass, FilmTransition, boolean, 'transient' | 'narrative_hold', boolean];

const BASE_TPLS: readonly TplTuple[] = [
  ['wide_establish', 'wide', 'HARD_CUT', false, 'transient', false],
  ['low_approach', 'low', 'HARD_CUT', false, 'transient', false],
  ['macro_detail', 'macro', 'WHIP_BLUR', true, 'transient', false],
  ['climax_cut_1', 'wide', 'FLASH_CUT', false, 'transient', false],
  ['climax_cut_2', 'medium', 'HARD_CUT', true, 'transient', false],
  ['climax_cut_3', 'low', 'NEGATIVE_FLASH', false, 'transient', false],
  ['climax_cut_4', 'macro', 'HARD_CUT', true, 'transient', false],
  ['settle_hold', 'hold', 'HARD_CUT', false, 'narrative_hold', true],
  ['horizon_pullout', 'wide', 'HARD_CUT', false, 'narrative_hold', false],
];

function selectShotPlan(barStarts: readonly number[]) {
  const b = barStarts.length;
  if (b >= 9) {
    const c0 = Math.max(3, Math.min(b - 6, Math.round(b * 0.42)));
    const b1 = Math.max(1, Math.floor(c0 / 3));
    const b2 = Math.max(b1 + 1, Math.floor((c0 * 2) / 3));
    const b7 = c0 + 4;
    const b8 = Math.max(b7 + 1, b - Math.max(1, Math.floor((b - b7) / 2)));
    return { chosenBarIndices: [0, b1, b2, c0, c0 + 1, c0 + 2, c0 + 3, b7, b8], templates: BASE_TPLS, dropShotIndex: 3, settleShotIndex: 7 };
  }
  const templates: TplTuple[] = [
    ...BASE_TPLS.slice(0, 5),
    ...(b >= 7 ? [BASE_TPLS[5]] : []),
    ...(b === 8 ? [(['climax_cut_4', 'macro', 'HARD_CUT', true, 'narrative_hold', false] as const)] : []),
  ];
  if (b < 8) {
    const last = templates[templates.length - 1];
    templates[templates.length - 1] = [last[0], last[1], last[2], last[3], 'narrative_hold', false];
  }
  templates.push(BASE_TPLS[8]);
  return { chosenBarIndices: templates.map((_, i) => i), templates, dropShotIndex: 3, settleShotIndex: templates.length - 2 };
}

type ArcDef = readonly [Vec3, Vec3, Vec3, Vec3, Vec3, Vec3, number, number, number, number, number];
const ARC_TABLE: Readonly<Record<Exclude<MultiShotRole, 'blackout_vacuum' | 'settle_hold'>, ArcDef>> = {
  wide_establish: [[-2.8, 2.1, 7.6], [-1.1, 1.7, 7.1], [0.9, 1.45, 6.6], [2.2, 1.35, 6.2], [0, 0.75, 0], [0, 0.85, 0], 48, 44, -1.5, 0.5, 0.22],
  low_approach: [[1.8, -0.55, 4.9], [0.95, -0.35, 4.1], [-0.35, -0.15, 3.3], [-0.95, 0.12, 2.75], [0, 0.9, 0], [0, 1.05, 0], 40, 34, 2.5, -1.5, 0.18],
  macro_detail: [[-0.75, 0.92, 2.15], [-0.25, 1.02, 1.88], [0.28, 1.08, 1.72], [0.62, 1.04, 1.65], [0, 0.95, 0.05], [0, 0.98, 0.05], 26, 22, -2, 1.5, 0.08],
  climax_cut_1: [[-2.1, 0.1, 6.4], [-0.7, 0.45, 5.5], [0.75, 0.85, 4.9], [1.6, 1.1, 4.5], [0, 0.95, 0], [0, 0.9, 0], 54, 48, -4.5, 2.0, 0.12],
  climax_cut_2: [[1.45, 1.35, 2.75], [0.6, 1.18, 2.55], [-0.35, 1.04, 2.45], [-1.05, 0.96, 2.35], [0, 1.0, 0], [0, 0.95, 0], 30, 28, 3.0, -2.5, 0.1],
  climax_cut_3: [[-1.65, -0.4, 4.1], [-0.5, 0.25, 3.6], [0.65, 0.8, 3.25], [1.35, 1.15, 3.0], [0, 0.85, 0], [0, 1.0, 0], 46, 42, -8.5, 7.5, 0.12],
  climax_cut_4: [[0.42, 1.15, 2.05], [0.18, 1.06, 1.86], [-0.08, 0.99, 1.76], [-0.22, 0.95, 1.72], [0, 0.96, 0.04], [0, 0.96, 0.04], 25, 22, 1.5, 0, 0.05],
  horizon_pullout: [[0.25, 1.05, 3.25], [0.15, 1.25, 4.9], [0.05, 1.55, 6.8], [0, 1.85, 8.6], [0, 0.95, 0], [0, 1.05, 0], 34, 45, 0, 0, 0.08],
};

function buildShotKnots(
  role: MultiShotRole, fromSec: number, toSec: number, seed: number,
  shotIdx: number, settleHoldSec: number, holdWhole: boolean, holdTail: boolean,
): CameraKnot[] {
  const span = Math.max(1 / VIDEO_FPS, toSec - fromSec);
  if (role === 'settle_hold' || holdWhole) {
    const pos: Vec3 = [0.25 * cos(seed % 7), 1.05, 3.2];
    return [{ t: fromSec, pos, target: [0, 0.95, 0], fovDeg: 34, rollDeg: 0 }, { t: toSec, pos, target: [0, 0.95, 0], fovDeg: 34, rollDeg: 0 }];
  }
  const [p0, p1, p2, p3, tgt0, tgt3, f0, f3, r0, r3, jAmp] = ARC_TABLE[role === 'blackout_vacuum' ? 'macro_detail' : role];
  const j = (s: number) => ((((detHash3U32(seed | 0, (shotIdx + 1) | 0, s, 0x9e3779b9) & 0xffffff) / 0x1000000) * 2) - 1) * jAmp;
  const mid: Vec3 = [(tgt0[0] + tgt3[0]) * 0.5, (tgt0[1] + tgt3[1]) * 0.5 + 0.03 * sin(shotIdx + 1), (tgt0[2] + tgt3[2]) * 0.5];
  const knots: CameraKnot[] = [
    { t: fromSec, pos: [p0[0] + j(1), p0[1], p0[2]], target: tgt0, fovDeg: f0, rollDeg: r0 },
    { t: fromSec + span * 0.34, pos: p1, target: mid, fovDeg: f0 + (f3 - f0) * 0.36, rollDeg: r0 + (r3 - r0) * 0.4 },
    { t: fromSec + span * 0.68, pos: p2, target: mid, fovDeg: f0 + (f3 - f0) * 0.74, rollDeg: r0 + (r3 - r0) * 0.78 },
    { t: toSec, pos: [p3[0] + j(2), p3[1], p3[2]], target: tgt3, fovDeg: f3, rollDeg: r3 },
  ];
  if (holdTail && span > settleHoldSec + 2 / VIDEO_FPS) {
    const hs = toSec - settleHoldSec;
    const a = evalCatmullRomCamera(knots, hs);
    return [...knots.filter((k) => k.t < hs - 1e-4), { t: hs, pos: a.pos, target: a.target, fovDeg: a.fovDeg, rollDeg: a.rollDeg }, { t: toSec, pos: a.pos, target: a.target, fovDeg: a.fovDeg, rollDeg: a.rollDeg }];
  }
  return knots;
}

const TRACK_KEYS = ['position.x', 'position.y', 'position.z', 'target.x', 'target.y', 'target.z', 'fovDeg', 'rollDeg'] as const;

function buildPerspectiveCamera(fromFrame: number, toFrame: number, knots: readonly CameraKnot[], settleFrom?: number, settleTo?: number): PerspectiveCameraSpec {
  const frames: number[] = [];
  const step = Math.max(1, Math.ceil((toFrame - fromFrame + 1) / 28));
  for (let f = fromFrame; f <= toFrame; f += step) frames.push(f);
  for (const m of [settleFrom, settleTo, toFrame]) if (m !== undefined && m >= fromFrame && m <= toFrame && !frames.includes(m)) frames.push(m);
  frames.sort((a, b) => a - b);
  const buckets: KeyframeCurve[][] = TRACK_KEYS.map(() => []);
  for (const f of frames) {
    const c = evalCatmullRomCamera(knots, settleFrom !== undefined && settleTo !== undefined && f >= settleFrom && f <= settleTo ? settleFrom / VIDEO_FPS : f / VIDEO_FPS);
    const vals = [c.pos[0], c.pos[1], c.pos[2], c.target[0], c.target[1], c.target[2], c.fovDeg, c.rollDeg];
    for (let k = 0; k < 8; k++) buckets[k].push({ frame: f, value: vals[k] });
  }
  const first = evalCatmullRomCamera(knots, fromFrame / VIDEO_FPS);
  return { position: first.pos, target: first.target, fovDeg: first.fovDeg, rollDeg: first.rollDeg, near: 0.05, far: 80, tracks: Object.fromEntries(TRACK_KEYS.map((key, i) => [key, buckets[i]])) };
}

/** Compile a bar-snapped, contiguous, `validateFilmDoc`-valid multi-shot `FilmDoc`. */
export function compileMultiShotArc(spec: MultiShotArcSpec): CompiledMultiShotArc {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(spec.slug)) throw new Error(`Invalid slug "${spec.slug}"`);
  if (!spec.title?.trim()) throw new Error('Title required');
  if (!Number.isFinite(spec.bpm) || spec.bpm <= 20 || spec.bpm > 400) throw new RangeError(`bpm out of range: ${spec.bpm}`);
  const fps = spec.fps ?? VIDEO_FPS;
  if (!Number.isInteger(fps) || fps < 1 || fps > VIDEO_FPS) throw new RangeError(`fps out of range: ${fps}`);
  if (!Number.isFinite(spec.durationSec) || spec.durationSec <= 0) throw new RangeError(`durationSec must be > 0`);
  const hero = resolveStyleCartridge(spec.heroCartridgeId);
  if (!hero) throw new Error(`Unknown heroCartridgeId "${spec.heroCartridgeId}"`);
  const accent = spec.accentCartridgeId !== undefined ? resolveStyleCartridge(spec.accentCartridgeId) : undefined;
  if (spec.accentCartridgeId !== undefined && !accent) throw new Error(`Unknown accentCartridgeId "${spec.accentCartridgeId}"`);
  const vacuumMs = spec.vacuumMs ?? DEFAULT_VACUUM_MS;
  if (!Number.isFinite(vacuumMs) || vacuumMs <= 0) throw new RangeError(`vacuumMs must be > 0`);

  const settleHoldFrames = Math.max(MIN_SETTLE_HOLD_FRAMES, Math.round(spec.settleHoldFrames ?? MIN_SETTLE_HOLD_FRAMES));
  const width = Math.max(64, Math.round(spec.width ?? 1080));
  const height = Math.max(64, Math.round(spec.height ?? 1920));
  const aspect: FilmDoc['header']['aspect'] = width > height ? '16:9' : width < height ? '9:16' : '1:1';
  const durationFrames = Math.max(1, Math.round(spec.durationSec * VIDEO_FPS));
  const barStarts = collectBarStarts(durationFrames, spec.bpm);
  if (barStarts.length < MIN_MULTI_SHOT_COUNT) throw new RangeError(`Need >= ${MIN_MULTI_SHOT_COUNT} bars (got ${barStarts.length})`);

  const { chosenBarIndices, templates, dropShotIndex, settleShotIndex } = selectShotPlan(barStarts);
  const shotBounds = templates.map((_, i) => ({
    fromFrame: barStarts[chosenBarIndices[i]],
    toFrame: i + 1 < templates.length ? barStarts[chosenBarIndices[i + 1]] - 1 : durationFrames - 1,
  }));

  const [df, dt] = [shotBounds[dropShotIndex].fromFrame, shotBounds[dropShotIndex - 1]];
  const vacFrames = Math.min(Math.max(1, Math.round((vacuumMs / 1000) * VIDEO_FPS)), dt.toFrame - dt.fromFrame + 1);
  const [vacFrom, vacTo] = [df - vacFrames, df - 1];
  const vacuumWindowSec = vacFrames / VIDEO_FPS;

  const ss = shotBounds[settleShotIndex];
  const actSettle = Math.min(settleHoldFrames, ss.toFrame - ss.fromFrame + 1);
  const settleFrom = templates[settleShotIndex][5] ? ss.fromFrame : Math.max(ss.fromFrame, ss.toFrame - actSettle + 1);
  const settleWindow = { fromFrame: settleFrom, toFrame: ss.toFrame, frames: ss.toFrame - settleFrom + 1 };

  const cameraSplines: Record<string, readonly CameraKnot[]> = {};
  const shots: MultiShotArcShot[] = [];
  const filmShots: FilmShot[] = [];

  for (let i = 0; i < templates.length; i++) {
    const [role, scaleClass, transition, useAccent, beatSyncMode, tplStatic] = templates[i];
    const { fromFrame, toFrame } = shotBounds[i];
    const [fromSec, toSec] = [fromFrame / VIDEO_FPS, toFrame / VIDEO_FPS];
    const cartridgeId = useAccent && accent ? accent.id : hero.id;
    const isSettle = i === settleShotIndex;
    const knots = buildShotKnots(role, fromSec, toSec, spec.seed, i, actSettle / VIDEO_FPS, isSettle && tplStatic, isSettle && !tplStatic);
    cameraSplines[role] = knots;
    const pc = buildPerspectiveCamera(fromFrame, toFrame, knots, isSettle ? settleFrom : undefined, isSettle ? ss.toFrame : undefined);
    filmShots.push({
      id: role, fromFrame, toFrame, cartridgeId, transition,
      label: role.replace(/_/g, ' '), beatSyncMode, perspectiveCamera: pc,
      camera: { id: 'multishot_spline_cam', name: 'Multi-shot spline camera', position: pc.position, target: pc.target, fov: pc.fovDeg, handheldShake: 0, rollDeg: pc.rollDeg ?? 0 },
      ...(i === templates.length - 1 ? { receiptCard: { fromFrame: Math.max(fromFrame, toFrame - Math.min(24, toFrame - fromFrame)), toFrame, title: 'SAKUGRA ZERO-AI RECEIPT', showHash: true, showZeroAiBadge: true, scope: 'film' as const } } : {}),
    });
    shots.push({ id: role, role, scaleClass, fromFrame, toFrame, fromSec, toSec, cartridgeId, transition, beatSyncMode, knots, settleHoldFrames: isSettle ? settleWindow.frames : 0 });
  }

  const plateHash = sha256Hex(utf8(`visual.environments.multishot_void:${spec.slug}:${spec.seed}:${width}x${height}`));
  const title = spec.title.replace(/[\u2013\u2014]/g, '-');
  const layers: StageLayerSpec[] = [
    { id: 'backdrop_void', kind: 'photo_plate', zIndex: 0, transform: { position: [0, 0, 0], autoOrient: 'camera' }, plate: { path: 'visual.environments.math_void_080a10', width, height, inputSha256: plateHash, ai_generated_pixels: 0, keyMode: 'none' } },
    { id: 'multishot_hud', kind: 'hud_overlay', zIndex: 1, transform: { position: [0, 0, 0.5], autoOrient: 'camera' }, hud: { showTimeline: true, showWaveform: false, showCartridgeCode: true, showFrameCounter: true, accentHex: 'D6361F', glowIntensity: 0 } },
    { id: 'arc_title_card', kind: 'kinetic_text', zIndex: 2, fromFrame: 0, toFrame: Math.min(durationFrames - 1, Math.max(30, shotBounds[0].toFrame)), text: title, fontRef: 'editorial_mono', behavior: 'static', colorHex: 'F7F3EA', sizePx: Math.max(18, Math.round(Math.min(width, height) * 0.026)), transform: { position: [0, 0.72, 1], autoOrient: 'camera' } },
  ];
  const impactHitPoints = [...new Set([df, ...filmShots.slice(dropShotIndex, settleShotIndex).map((s) => s.fromFrame)])].sort((a, b) => a - b);

  const doc = validateFilmDoc({
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: spec.slug, title, fps: VIDEO_FPS, aspect, durationFrames, bpm: spec.bpm },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME, snapCutsToBars: true },
    output: { width, height, fps },
    lanes: {
      model: { castRefs: [], propRefs: [] }, surface: {}, motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots: filmShots, comp: { postFx: [] },
      sound: {
        foleyCues: [], duckHitPoints: [df], impactHitPoints,
        hitMarkers: [
          { id: 'pre_drop_vacuum', kind: 'silence_vacuum', frame: vacFrom, durationFrames: vacFrames },
          { id: 'climax_drop', kind: 'drop', frame: df, cueRef: 'impact.sub_drop' },
          { id: 'settle_hold_hit', kind: 'print_thunk', frame: settleFrom, cueRef: 'foley.landing_thump' },
        ],
      },
      stage: { layers },
      edit: { events: [{ kind: 'blackout_vacuum', fromFrame: vacFrom, toFrame: vacTo, colorHex: '000000' }] },
    },
  });
  return { doc, shots, cameraSplines, vacuumWindowSec, vacuumSpan: { fromFrame: vacFrom, toFrame: vacTo }, settleWindow };
}
