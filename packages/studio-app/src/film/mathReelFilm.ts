/**
 * Declarative Math Reel FilmDoc Compiler & Deterministic Frame Renderer (`mathReelFilm.ts`).
 *
 * Compiles any `MathReelSpec` into a validated `sakugra.film/1` `FilmDoc` with:
 *  - Mandatory algebraic verification (`verifyMathStep`) on every derivation step
 *  - Beat/bar-snapped step cuts (`snapCutsToBars: true`) and `impactHitPoints` on reveal beats
 *  - `kinetic_text` + `hud_overlay` stage layers and zero-AI plate metadata (`ai_generated_pixels: 0`)
 *  - >= 22% `#080A10` negative space and a 0.5s (30-frame) stillness hold at climax
 *  - `renderMathReelFrame` combining linear HDR hairline curves with `drawFrostedPlaque`
 *
 * Browser-clean: zero `node:*` imports, zero `tools/` imports, pure `detMath`.
 */
import {
  FILM_SCHEMA_VERSION,
  FilmDoc,
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  VIDEO_FPS,
  assertValid,
  canonicalJson,
  clamp,
  clamp01,
  cos,
  frameToSample,
  resolveStyleCartridge,
  sampleToFrame,
  sha256Hex,
  sin,
  smoothstep,
  tan,
  utf8,
  type FilmShot,
  type KeyframeCurve,
  type PerspectiveCameraSpec,
  type StageLayerSpec,
  type Transform3DSpec,
} from '@sakugra/contracts';
import {
  drawFrostedPlaque,
  evalPerspectiveCamera,
  renderDeterministicText,
  stageCameraBasis,
  type DecodedPlateSource,
  type RgbaSurface,
} from '@sakugra/pixel-renderer';
import {
  clearHdrCanvas,
  createHdrCanvas,
  formatMathExpr,
  normalizeMathExpr,
  renderMathCurveToHdr,
  tonemapReinhardToRgba,
  verifyMathStep,
  type HdrCanvas,
  type MathCurveKind,
  type MathReelSpec,
  type MathReelStep,
} from '../../../asset-vault/src/p6/mathReelKit.ts';

export const MATH_VOID_BG_HEX = '080A10' as const;
export const MATH_VOID_BG_RGB = [8, 10, 16] as const;
export const CLIMAX_HOLD_FRAMES = 30 as const; // 0.5s stillness hold at 60 fps
export const MIN_NEGATIVE_SPACE_PCT = 22 as const;

const DEFAULT_CARTRIDGE_ID = 'dore_engraving';
const FOV_DEG = 38;
const CAMERA_DISTANCE = 6.2;
const FRAME_HEIGHT = 2 * CAMERA_DISTANCE * tan((FOV_DEG * 3.141592653589793) / 360);
const AXES = ['x', 'y', 'z'] as const;
type Vec3 = [number, number, number];
type PhotoPlate = Extract<DecodedPlateSource, { kind: 'photo_plate' }>;
type VideoPlate = Extract<DecodedPlateSource, { kind: 'video_plate' }>;

export interface PlannedMathStep {
  readonly index: number;
  readonly step: MathReelStep;
  readonly formulaText: string;
  readonly fromFrame: number;
  readonly toFrame: number;
  readonly isReveal: boolean;
  readonly isClimax: boolean;
}

export interface MathReelPlan {
  readonly spec: MathReelSpec;
  readonly curve: MathCurveKind;
  readonly cartridgeId: string;
  readonly durationFrames: number;
  readonly aspect: '16:9' | '9:16' | '1:1';
  readonly steps: readonly PlannedMathStep[];
  readonly climaxIndex: number;
  readonly climaxHoldFrom: number;
  readonly climaxHoldTo: number;
  readonly impactHitPoints: readonly number[];
}

function nearestBarFrame(fromFrame: number, bpm: number): number {
  const samplesPerBar = (4 * 60 * SAMPLE_RATE) / bpm;
  const bar = Math.floor(frameToSample(fromFrame) / samplesPerBar);
  const before = sampleToFrame(Math.floor(bar * samplesPerBar));
  const after = sampleToFrame(Math.floor((bar + 1) * samplesPerBar));
  return fromFrame - before < after - fromFrame ? before : after;
}

function resolveAspect(width: number, height: number): '16:9' | '9:16' | '1:1' {
  if (width > height) return '16:9';
  if (width < height) return '9:16';
  return '1:1';
}

function validateSpecAndVerifySteps(spec: MathReelSpec): void {
  if (!/^[a-z0-9][a-z0-9_-]*$/.test(spec.slug)) {
    throw new Error(`MathReelSpec invalid slug "${spec.slug}"`);
  }
  if (!spec.title || spec.title.trim().length === 0) {
    throw new Error('MathReelSpec requires a non-empty title');
  }
  if (!Number.isFinite(spec.bpm) || spec.bpm <= 20 || spec.bpm > 400) {
    throw new RangeError(`MathReelSpec bpm must be in (20, 400], got ${spec.bpm}`);
  }
  if (!Number.isInteger(spec.fps) || spec.fps < 1 || spec.fps > VIDEO_FPS) {
    throw new RangeError(`MathReelSpec fps must be an integer in [1, ${VIDEO_FPS}], got ${spec.fps}`);
  }
  if (!Number.isInteger(spec.width) || !Number.isInteger(spec.height) || spec.width < 64 || spec.height < 64) {
    throw new RangeError(`MathReelSpec dimensions must be integers >= 64, got ${spec.width}x${spec.height}`);
  }
  if (!Array.isArray(spec.steps) || spec.steps.length === 0) {
    throw new Error('MathReelSpec requires at least one step');
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < spec.steps.length; i++) {
    const step = spec.steps[i];
    if (!/^[a-z0-9][a-z0-9_-]*$/.test(step.id)) {
      throw new Error(`MathReelStep invalid id "${step.id}"`);
    }
    if (seenIds.has(step.id)) {
      throw new Error(`MathReelStep duplicate id "${step.id}"`);
    }
    seenIds.add(step.id);
    if (!Number.isFinite(step.beats) || step.beats <= 0) {
      throw new RangeError(`MathReelStep "${step.id}" beats must be > 0, got ${step.beats}`);
    }
    // Parse current expression and verify algebraic equivalence whenever prevExpr is supplied.
    const currAst = normalizeMathExpr(step.expr);
    if (step.prevExpr !== undefined) {
      verifyMathStep(step.prevExpr, currAst, (spec.seed + i * 97 + 1) >>> 0);
    }
  }
}

/**
 * Validate `spec` (including mandatory algebraic verification of every step with `prevExpr`)
 * and build a beat/bar-snapped timeline plan with a 0.5s (30-frame) stillness hold at climax.
 */
export function planMathReelTimeline(spec: MathReelSpec): MathReelPlan {
  validateSpecAndVerifySteps(spec);

  const cartridgeId = spec.cartridgeId ?? DEFAULT_CARTRIDGE_ID;
  if (!resolveStyleCartridge(cartridgeId)) {
    throw new Error(`MathReelSpec unknown cartridgeId "${cartridgeId}"`);
  }

  const curve: MathCurveKind = spec.curve ?? 'riemann_orbit';
  const samplesPerBeat = (60 * SAMPLE_RATE) / spec.bpm;

  let climaxIndex = -1;
  for (let i = spec.steps.length - 1; i >= 0; i--) {
    if (spec.steps[i].emphasis === 'climax') {
      climaxIndex = i;
      break;
    }
  }
  if (climaxIndex < 0) {
    for (let i = spec.steps.length - 1; i >= 0; i--) {
      if (spec.steps[i].emphasis === 'reveal') {
        climaxIndex = i;
        break;
      }
    }
  }
  if (climaxIndex < 0) climaxIndex = spec.steps.length - 1;

  const starts: number[] = [];
  let beatCursor = 0;
  for (let i = 0; i < spec.steps.length; i++) {
    const rawFrame = i === 0 ? 0 : sampleToFrame(Math.floor(beatCursor * samplesPerBeat));
    const prevStart = i === 0 ? -1 : starts[i - 1];
    starts.push(Math.max(prevStart + 1, rawFrame));
    beatCursor += spec.steps[i].beats;
  }

  const rawEnd = sampleToFrame(Math.floor(beatCursor * samplesPerBeat));
  const minClimaxEnd = starts[climaxIndex] + CLIMAX_HOLD_FRAMES;
  const durationFrames = Math.max(
    CLIMAX_HOLD_FRAMES,
    starts[spec.steps.length - 1] + 1,
    climaxIndex === spec.steps.length - 1 ? minClimaxEnd : rawEnd,
    rawEnd,
  );

  const plannedSteps: PlannedMathStep[] = spec.steps.map((step, index) => {
    const fromFrame = starts[index];
    const toFrame = index + 1 < starts.length ? starts[index + 1] - 1 : durationFrames - 1;
    const formulaText = typeof step.expr === 'string'
      ? step.expr.trim()
      : formatMathExpr(step.expr);
    const isClimax = index === climaxIndex;
    const isReveal = isClimax || step.emphasis === 'reveal' || index > 0;
    return { index, step, formulaText, fromFrame, toFrame, isReveal, isClimax };
  });

  const climaxSpan = plannedSteps[climaxIndex];
  const climaxHoldTo = climaxSpan.toFrame;
  const climaxHoldFrom = Math.max(climaxSpan.fromFrame, climaxHoldTo - CLIMAX_HOLD_FRAMES + 1);

  const hitSet = new Set<number>();
  for (const s of plannedSteps) {
    if (s.isReveal && s.fromFrame < durationFrames) hitSet.add(s.fromFrame);
  }
  const impactHitPoints = [...hitSet].sort((a, b) => a - b);

  return {
    spec,
    curve,
    cartridgeId,
    durationFrames,
    aspect: resolveAspect(spec.width, spec.height),
    steps: plannedSteps,
    climaxIndex,
    climaxHoldFrom,
    climaxHoldTo,
    impactHitPoints,
  };
}

function positionTracks(from: number, positions: readonly Vec3[]): Record<string, KeyframeCurve[]> {
  return Object.fromEntries(
    AXES.map((axis, i) => [
      `position.${axis}`,
      positions.map((p, j) => ({ frame: from + j, value: p[i] })),
    ]),
  );
}

function buildShotCamera(
  fromFrame: number,
  toFrame: number,
  shotIndex: number,
  shotCount: number,
  holdFrom: number,
  holdTo: number,
): PerspectiveCameraSpec {
  const denom = Math.max(1, shotCount);
  const yawA = -0.22 + (0.44 * shotIndex) / denom;
  const yawB = -0.22 + (0.44 * (shotIndex + 1)) / denom;
  const pitchA = 0.06 + 0.04 * sin(shotIndex * 1.1);
  const pitchB = 0.06 + 0.04 * sin((shotIndex + 1) * 1.1);

  const positions: Vec3[] = [];
  for (let frame = fromFrame; frame <= toFrame; frame++) {
    const evalFrame = frame >= holdFrom && frame <= holdTo ? holdFrom : frame;
    const settleEnd = holdFrom >= fromFrame && holdFrom <= toFrame ? holdFrom : toFrame;
    const u = smoothstep(fromFrame, Math.max(fromFrame + 1, settleEnd), evalFrame);
    const yaw = yawA + (yawB - yawA) * u;
    const pitch = pitchA + (pitchB - pitchA) * u;
    positions.push([
      CAMERA_DISTANCE * sin(yaw) * cos(pitch),
      CAMERA_DISTANCE * sin(pitch),
      CAMERA_DISTANCE * cos(yaw) * cos(pitch),
    ]);
  }
  return {
    position: positions[0],
    target: [0, 0, 0],
    fovDeg: FOV_DEG,
    near: 0.05,
    far: 50,
    tracks: positionTracks(fromFrame, positions),
  };
}

function screenPlane(
  cameras: readonly PerspectiveCameraSpec[],
  depth: number,
  yPx: number,
  height: number,
  fromFrame: number,
  toFrame: number,
  widthScale = 1,
): Transform3DSpec {
  const pixelsPerUnit = height / FRAME_HEIGHT;
  const positions: Vec3[] = [];
  for (let frame = fromFrame; frame <= toFrame; frame++) {
    const cam = evalPerspectiveCamera(cameras[frame], frame);
    const { forward } = stageCameraBasis(cam);
    positions.push([
      cam.position[0] + forward[0] * depth,
      cam.position[1] + forward[1] * depth,
      cam.position[2] + forward[2] * depth,
    ]);
  }
  const scale = depth / CAMERA_DISTANCE;
  return {
    position: positions[0],
    autoOrient: 'camera',
    scale: [scale * widthScale, scale, 1],
    anchor: [0, (yPx - height / 2) / pixelsPerUnit, 0],
    tracks: positionTracks(fromFrame, positions),
  };
}

function voidPlateDigest(spec: MathReelSpec): string {
  return sha256Hex(utf8(`visual.environments.math_void_080a10:${spec.width}x${spec.height}`));
}

function curvePlateDigest(spec: MathReelSpec): string {
  return sha256Hex(utf8(canonicalJson({
    path: 'visual.vfx.math_reel_hdr_curve',
    slug: spec.slug,
    seed: spec.seed,
    curve: spec.curve ?? 'riemann_orbit',
    width: spec.width,
    height: spec.height,
    bpm: spec.bpm,
    fps: spec.fps,
    steps: spec.steps.map((s) => ({
      id: s.id,
      expr: typeof s.expr === 'string' ? s.expr : formatMathExpr(s.expr),
      beats: s.beats,
    })),
  })));
}

/**
 * Compile a `MathReelSpec` into a validated `sakugra.film/1` `FilmDoc`.
 * Fails loudly if any step with `prevExpr` fails `verifyMathStep`.
 */
export function compileMathReelFilmDoc(spec: MathReelSpec): FilmDoc {
  const plan = planMathReelTimeline(spec);
  const { durationFrames, cartridgeId, climaxHoldFrom, climaxHoldTo, impactHitPoints } = plan;

  // Compute strictly increasing bar-snapped shot starts so `snapCutsToBars: true` validates.
  const barStarts: number[] = [0];
  for (const s of plan.steps) {
    if (s.index === 0) continue;
    const snapped = nearestBarFrame(s.fromFrame, spec.bpm);
    if (snapped > barStarts[barStarts.length - 1] && snapped < durationFrames) {
      barStarts.push(snapped);
    }
  }

  const camerasByFrame: PerspectiveCameraSpec[] = new Array(durationFrames);
  const shots: FilmShot[] = barStarts.map((fromFrame, idx) => {
    const toFrame = idx + 1 < barStarts.length ? barStarts[idx + 1] - 1 : durationFrames - 1;
    const containsHold = climaxHoldFrom >= fromFrame && climaxHoldFrom <= toFrame;
    const perspectiveCamera = buildShotCamera(
      fromFrame,
      toFrame,
      idx,
      barStarts.length,
      climaxHoldFrom,
      climaxHoldTo,
    );
    for (let f = fromFrame; f <= toFrame; f++) camerasByFrame[f] = perspectiveCamera;
    const { position, target, fovDeg } = perspectiveCamera;
    return {
      id: `shot_${idx + 1}`,
      fromFrame,
      toFrame,
      cartridgeId,
      transition: 'HARD_CUT',
      beatSyncMode: containsHold ? 'narrative_hold' : 'transient',
      perspectiveCamera,
      camera: {
        id: 'math_stage_cam',
        name: 'Math reel stage camera',
        position,
        target,
        fov: fovDeg,
        handheldShake: 0,
        rollDeg: 0,
      },
    };
  });

  const voidHash = voidPlateDigest(spec);
  const curveHash = curvePlateDigest(spec);

  const layers: StageLayerSpec[] = [
    {
      id: 'backdrop_void',
      kind: 'photo_plate',
      zIndex: 0,
      transform: screenPlane(camerasByFrame, 10, spec.height * 0.5, spec.height, 0, durationFrames - 1),
      plate: {
        path: 'visual.environments.math_void_080a10',
        width: spec.width,
        height: spec.height,
        inputSha256: voidHash,
        ai_generated_pixels: 0,
        keyMode: 'none',
      },
    },
    {
      id: 'math_curve_plate',
      kind: 'video_plate',
      zIndex: 1,
      transform: screenPlane(camerasByFrame, 4, spec.height * 0.5, spec.height, 0, durationFrames - 1),
      plate: {
        path: 'visual.vfx.math_reel_hdr_curve',
        width: spec.width,
        height: spec.height,
        fps: spec.fps,
        startFrame: 0,
        inputSha256: curveHash,
        ai_generated_pixels: 0,
        keyMode: 'none',
      },
    },
    {
      id: 'math_hud',
      kind: 'hud_overlay',
      zIndex: 2,
      transform: screenPlane(
        camerasByFrame,
        1,
        -spec.height * 0.18,
        spec.height,
        0,
        durationFrames - 1,
        0.94,
      ),
      hud: {
        showTimeline: true,
        showWaveform: false,
        showCartridgeCode: true,
        showFrameCounter: true,
        accentHex: 'D6361F',
        glowIntensity: 0,
      },
    },
    ...plan.steps.map((s): StageLayerSpec => {
      const lowerY = spec.height * 0.82;
      const t = screenPlane(camerasByFrame, 1, lowerY, spec.height, s.fromFrame, s.toFrame);
      const fadeEnd = Math.min(s.toFrame, s.fromFrame + 6);
      const opacityTrack = fadeEnd > s.fromFrame
        ? [{ frame: s.fromFrame, value: 0 }, { frame: fadeEnd, value: 1 }]
        : [{ frame: s.fromFrame, value: 1 }];
      const safeLabel = s.step.label.replace(/[\u2013\u2014]/g, '-');
      const safeFormula = s.formulaText.replace(/[\u2013\u2014]/g, '-');
      return {
        id: `step_${s.step.id}`,
        kind: 'kinetic_text',
        zIndex: 3,
        fromFrame: s.fromFrame,
        toFrame: s.toFrame,
        text: `${safeLabel}: ${safeFormula}`,
        fontRef: 'editorial_mono',
        behavior: s.isClimax ? 'static' : 'char_stagger',
        colorHex: 'F7F3EA',
        sizePx: Math.max(16, Math.round(Math.min(spec.width, spec.height) * 0.026)),
        transform: {
          ...t,
          tracks: { ...t.tracks, opacity: opacityTrack },
        },
      };
    }),
  ];

  const climaxReveal = plan.steps[plan.climaxIndex].fromFrame;
  const doc: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: {
      slug: spec.slug,
      title: spec.title,
      fps: VIDEO_FPS,
      aspect: plan.aspect,
      durationFrames,
      bpm: spec.bpm,
    },
    clock: {
      sampleRate: SAMPLE_RATE,
      samplesPerFrame: SAMPLES_PER_FRAME,
      snapCutsToBars: true,
    },
    output: {
      width: spec.width,
      height: spec.height,
      fps: spec.fps,
    },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: {
        foleyCues: [],
        duckHitPoints: [climaxReveal],
        impactHitPoints: [...impactHitPoints],
      },
      stage: {
        layers,
      },
    },
  };

  assertValid(FilmDoc, doc);
  return doc;
}

/** Measure percentage of pixels matching `#080A10` (within tolerance) in an RGBA8 frame. */
export function measureVoidNegativeSpacePct(
  rgba: Uint8Array,
  bgRgb: readonly [number, number, number] = MATH_VOID_BG_RGB,
  tolerance = 24,
): number {
  const count = Math.floor(rgba.length / 4);
  if (count === 0) return 0;
  let voidCount = 0;
  for (let o = 0; o < rgba.length; o += 4) {
    if (
      Math.abs(rgba[o] - bgRgb[0]) <= tolerance
      && Math.abs(rgba[o + 1] - bgRgb[1]) <= tolerance
      && Math.abs(rgba[o + 2] - bgRgb[2]) <= tolerance
    ) {
      voidCount++;
    }
  }
  return Math.round((voidCount / count) * 10000) / 100;
}

export interface MathReelRenderOptions {
  readonly hdrScratch?: HdrCanvas;
  readonly outRgba?: Uint8Array;
  readonly plan?: MathReelPlan;
}

export interface MathReelRenderedFrame {
  readonly width: number;
  readonly height: number;
  readonly frame: number;
  readonly rgba: Uint8Array;
  readonly sha256: string;
  readonly ai_generated_pixels: 0;
  readonly negativeSpacePct: number;
  readonly stepId: string;
  readonly inClimaxHold: boolean;
}

/**
 * Render one deterministic RGBA8 frame for `spec` at `frame`, combining the linear HDR
 * hairline curve canvas with a frosted editorial step plaque (`drawFrostedPlaque`).
 */
export function renderMathReelFrame(
  spec: MathReelSpec,
  frame: number,
  opts: MathReelRenderOptions = {},
): MathReelRenderedFrame {
  const plan = opts.plan ?? planMathReelTimeline(spec);
  const clampedFrame = clamp(Math.floor(frame), 0, plan.durationFrames - 1);
  const inClimaxHold = clampedFrame >= plan.climaxHoldFrom && clampedFrame <= plan.climaxHoldTo;
  const evalFrame = inClimaxHold ? plan.climaxHoldFrom : clampedFrame;

  const active = plan.steps.find((s) => evalFrame >= s.fromFrame && evalFrame <= s.toFrame)
    ?? plan.steps[plan.steps.length - 1];

  const hdr = opts.hdrScratch?.width === spec.width && opts.hdrScratch.height === spec.height
    ? opts.hdrScratch
    : createHdrCanvas(spec.width, spec.height);
  clearHdrCanvas(hdr);

  const progress01 = 0.08 + 0.92 * smoothstep(0, Math.max(1, plan.climaxHoldFrom), evalFrame);
  const accent01 = active.isClimax ? 1 : active.step.emphasis === 'reveal' ? 0.55 : 0.2;
  renderMathCurveToHdr(hdr, plan.curve, progress01, spec.seed, accent01);

  const rgba = tonemapReinhardToRgba(hdr, {
    bgRgb: MATH_VOID_BG_RGB,
    exposure: 1.05,
    whitePoint: 3.6,
    outRgba: opts.outRgba,
  });

  // Compact frosted editorial plaque in the lower band, preserving >= 22% #080A10 void.
  const surface: RgbaSurface = { rgba, width: spec.width, height: spec.height };
  const minDim = Math.min(spec.width, spec.height);
  const plaqueW = Math.round(spec.width * 0.84);
  const plaqueH = Math.max(44, Math.round(spec.height * 0.125));
  const plaqueX = Math.round((spec.width - plaqueW) * 0.5);
  const plaqueY = Math.round(spec.height * 0.80);
  const stepSpan = Math.max(1, active.toFrame - active.fromFrame);
  const stepProg = inClimaxHold ? 1 : clamp01((evalFrame - active.fromFrame) / stepSpan);
  const accentRgb: readonly [number, number, number] = active.isClimax ? [214, 54, 31] : [92, 168, 230];
  const plaqueEnter = inClimaxHold ? 1 : smoothstep(active.fromFrame, Math.min(active.toFrame, active.fromFrame + 8), evalFrame);

  drawFrostedPlaque(surface, {
    x: plaqueX,
    y: plaqueY,
    width: plaqueW,
    height: plaqueH,
    fillRgb: [14, 18, 28],
    fillOpacity: 0.88,
    opacity: 0.25 + 0.75 * plaqueEnter,
    shadow: false,
    topEdge: { color: accentRgb, widthPx: 1.2, opacity: 0.9 },
    accentBar: { side: 'left', widthPx: Math.max(3, Math.round(minDim * 0.005)), color: accentRgb, opacity: 0.95 },
    progressBar: { progress01: stepProg, heightPx: 3, color: accentRgb, opacity: 0.92 },
  });

  const padX = Math.round(plaqueW * 0.04);
  const labelSize = Math.max(10, Math.round(plaqueH * 0.22));
  const exprSize = Math.max(12, Math.round(plaqueH * 0.28));
  renderDeterministicText(rgba, spec.width, spec.height, active.step.label.toUpperCase(), {
    x: plaqueX + padX,
    y: plaqueY + Math.round(plaqueH * 0.18),
    sizePx: labelSize,
    face: 'editorial_mono',
    colorHex: active.isClimax ? 'D6361F' : '5CA8E6',
    opacity: 0.25 + 0.75 * plaqueEnter,
  });
  renderDeterministicText(rgba, spec.width, spec.height, active.formulaText, {
    x: plaqueX + padX,
    y: plaqueY + Math.round(plaqueH * 0.52),
    sizePx: exprSize,
    face: 'editorial_mono',
    colorHex: 'F7F3EA',
    opacity: 0.25 + 0.75 * plaqueEnter,
  });

  const negativeSpacePct = measureVoidNegativeSpacePct(rgba);

  return {
    width: spec.width,
    height: spec.height,
    frame: clampedFrame,
    rgba,
    sha256: sha256Hex(rgba),
    ai_generated_pixels: 0,
    negativeSpacePct,
    stepId: active.step.id,
    inClimaxHold,
  };
}

/** Build deterministic zero-AI `PhotoPlate` and `VideoPlate` sources matching `compileMathReelFilmDoc`. */
export function createMathReelPlateSources(spec: MathReelSpec): {
  readonly backdrop_void: PhotoPlate;
  readonly math_curve_plate: VideoPlate;
} {
  const plan = planMathReelTimeline(spec);
  const { width, height } = spec;
  const worldHeight = FRAME_HEIGHT;
  const worldWidth = (FRAME_HEIGHT * width) / height;

  const voidRgba = new Uint8Array(width * height * 4);
  for (let o = 0; o < voidRgba.length; o += 4) {
    voidRgba[o] = MATH_VOID_BG_RGB[0];
    voidRgba[o + 1] = MATH_VOID_BG_RGB[1];
    voidRgba[o + 2] = MATH_VOID_BG_RGB[2];
    voidRgba[o + 3] = 255;
  }

  const hdrScratch = createHdrCanvas(width, height);
  return {
    backdrop_void: {
      kind: 'photo_plate',
      width,
      height,
      worldWidth,
      worldHeight,
      rgba: voidRgba,
      inputSha256: voidPlateDigest(spec),
      ai_generated_pixels: 0,
    },
    math_curve_plate: {
      kind: 'video_plate',
      width,
      height,
      worldWidth,
      worldHeight,
      inputSha256: curvePlateDigest(spec),
      ai_generated_pixels: 0,
      frameAt: (frame: number) => Number.isInteger(frame) && frame >= 0 && frame < plan.durationFrames
        ? renderMathReelFrame(spec, frame, { hdrScratch, plan }).rgba
        : undefined,
    },
  };
}
