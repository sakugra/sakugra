/**
 * Reusable Spectator Board Replay `FilmDoc` Compiler & Renderer (`W3-C2`).
 *
 * Compiles any verified `ReplayLog` + `RulesAdapter<S>` into a validated silent-first
 * 9:16 `FilmDoc` with beat-synced contiguous shot timing, eval-bar confidence swings
 * wired to `signalDrivers` / `hud_overlay`, capture/check/win `impactHitPoints`, and
 * a 4-frame settle hold on the decisive winning move.
 *
 * Browser-clean & deterministic: zero `node:*` imports, zero gate imports, zero
 * native trig/exp/random helpers, pure `detMath`, `<= 35,840 B`, LF endings.
 */
import {
  FILM_SCHEMA_VERSION,
  FilmDoc,
  SAMPLE_RATE,
  SAMPLES_PER_FRAME,
  VIDEO_FPS,
  canonicalJson,
  clamp,
  clamp01,
  hexToRgbTuple,
  roundHalfUp,
  sha256Hex,
  smoothstep,
  utf8,
  type AudioHitMarkerSpec,
  type FilmShot,
  type PerspectiveCameraSpec,
  type StageLayerSpec,
} from '@sakugra/contracts';
import {
  drawFrostedPlaque,
  fillRect,
  measureDeterministicText,
  renderDeterministicText,
  strokeLine,
  type DecodedPlateSource,
  type RgbaSurface,
} from '@sakugra/pixel-renderer';
import {
  verifyAndReplayMatch,
  type ReplayLog,
  type ReplayPlayer,
  type RulesAdapter,
  type VerifiedReplayPly,
} from '../../../asset-vault/src/p6/spectatorReplayKit.ts';
import { validateFilmDoc } from '../ui/filmDocModel.ts';

export const SPECTATOR_REPLAY_SIZE = { width: 1080, height: 1920 } as const;
export const SPECTATOR_BACKGROUND_HEX = '0B0E14';
export const SPECTATOR_HERO_CARTRIDGE = 'dore_engraving';
export const SPECTATOR_SETTLE_HOLD_FRAMES = 4;

type Rgb = readonly [number, number, number];
const RAG: Rgb = [247, 243, 234];
const INK: Rgb = [20, 19, 17];
const VERMILION: Rgb = [214, 54, 31];
const COBALT: Rgb = [30, 63, 115];
const BG_RGB: Rgb = [11, 14, 20];
const PANEL_RGB: Rgb = [17, 22, 34];
const CELL_DARK: Rgb = [20, 26, 38];
const CELL_LIGHT: Rgb = [31, 39, 55];
const RULE_RGB: Rgb = [68, 92, 130];
const MUTED_TEXT: Rgb = [164, 176, 196];
const GOLD_ACCENT: Rgb = [232, 168, 72];

function rgbFromHex(hex: string | undefined, fallback: Rgb): Rgb {
  if (hex === undefined || !/^#?[\da-fA-F]{6}$/.test(hex)) return fallback;
  return hexToRgbTuple(hex.replace(/^#/, ''));
}

export interface VerifiedReplayFrame extends VerifiedReplayPly {
  readonly shotId: string;
  readonly fromFrame: number;
  readonly toFrame: number;
  readonly prevEvalBar: number;
  readonly cartridgeId: string;
  readonly settleHoldFrames: number;
  readonly players: readonly [ReplayPlayer, ReplayPlayer];
  readonly game: string;
  readonly winner: string | 'draw';
  readonly reason: string;
}

export interface CompiledSpectatorReplayFilm {
  readonly filmDoc: FilmDoc;
  readonly frames: VerifiedReplayFrame[];
}

export interface SpectatorReplayRenderOptions {
  readonly width?: number;
  readonly height?: number;
  readonly showHud?: boolean;
}

function sanitizeFilmId(raw: string, fallback: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!cleaned || !/^[a-z0-9]/.test(cleaned)) return fallback;
  return cleaned;
}

function normalizeHex6(raw: string, fallback: string): string {
  const stripped = raw.replace(/^#/, '').toUpperCase();
  return /^[0-9A-F]{6}$/.test(stripped) ? stripped : fallback;
}

function rgbToHex6(c: Rgb): string {
  return c.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
}

function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp01(t);
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

function drawFittedText(
  surface: RgbaSurface,
  text: string,
  x: number,
  y: number,
  sizePx: number,
  maxWidth: number,
  color: Rgb,
  opts?: { align?: 'left' | 'center' | 'right'; weight?: 'regular' | 'bold'; opacity?: number },
): void {
  if (!text || sizePx <= 0 || maxWidth <= 0) return;
  const weight = opts?.weight ?? 'bold';
  const style = { face: 'editorial_mono' as const, weight, sizePx };
  const measured = measureDeterministicText(text, style).width;
  const fittedSize = measured > maxWidth && measured > 0 ? (sizePx * maxWidth) / measured : sizePx;
  renderDeterministicText(surface.rgba, surface.width, surface.height, text, {
    ...style,
    sizePx: fittedSize,
    x,
    y,
    align: opts?.align ?? 'center',
    colorHex: rgbToHex6(color),
    opacity: opts?.opacity ?? 1,
  });
}

function strokeBox(
  surface: RgbaSurface,
  left: number,
  top: number,
  right: number,
  bottom: number,
  thickness: number,
  color: Rgb,
  opacity = 1,
): void {
  strokeLine(surface, left, top, right, top, thickness, color, opacity);
  strokeLine(surface, right, top, right, bottom, thickness, color, opacity);
  strokeLine(surface, right, bottom, left, bottom, thickness, color, opacity);
  strokeLine(surface, left, bottom, left, top, thickness, color, opacity);
}

function buildShotCamera(fromFrame: number, toFrame: number, settleHoldFrames: number): PerspectiveCameraSpec {
  const landing = settleHoldFrames > 0 ? Math.max(fromFrame, toFrame - settleHoldFrames + 1) : toFrame;
  const zTrack = landing > fromFrame
    ? [
        { frame: fromFrame, value: settleHoldFrames > 0 ? 6.12 : 6.04 },
        { frame: landing, value: 6.0 },
      ]
    : [{ frame: fromFrame, value: 6.0 }];
  return {
    fovDeg: 38,
    near: 0.05,
    far: 40,
    position: [0, 0, zTrack[0].value],
    target: [0, 0, 0],
    tracks: { 'position.z': zTrack },
  };
}

/**
 * Compile a `ReplayLog` + `RulesAdapter<S>` into a validated silent-first 9:16 `FilmDoc`
 * and its verified per-ply frame schedule.
 */
export function compileSpectatorReplayFilmDoc<S>(
  log: ReplayLog,
  adapter: RulesAdapter<S>,
): CompiledSpectatorReplayFilm {
  const verified = verifyAndReplayMatch(log, adapter);
  const width = log.width ?? SPECTATOR_REPLAY_SIZE.width;
  const height = log.height ?? SPECTATOR_REPLAY_SIZE.height;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new Error(`Invalid replay dimensions ${String(width)}x${String(height)}`);
  }

  const bpm = clamp(verified.bpm, 21, 400);
  const beatFrames = Math.max(8, roundHalfUp((60 * VIDEO_FPS) / bpm));
  const shots: FilmShot[] = [];
  const frames: VerifiedReplayFrame[] = [];
  const impactSet = new Set<number>();
  const hitMarkers: AudioHitMarkerSpec[] = [];
  const duckHitPoints: number[] = [];

  let cursor = 0;
  let prevEvalBar = 0;
  let maxEvalSwing = 0;
  let totalEvalSwing = 0;

  for (let i = 0; i < verified.plies.length; i++) {
    const ply = verified.plies[i];
    const isLast = i === verified.plies.length - 1;
    const isWinningMove = Boolean(ply.decisive || (isLast && verified.result.winner !== 'draw'));
    const settleHoldFrames = isWinningMove || isLast ? SPECTATOR_SETTLE_HOLD_FRAMES : 0;
    const extraImpact = ply.capture || ply.check ? Math.max(2, roundHalfUp(beatFrames * 0.25)) : 0;
    const span = Math.max(beatFrames + extraImpact + settleHoldFrames, settleHoldFrames > 0 ? 12 : 8);

    const fromFrame = cursor;
    const toFrame = cursor + span - 1;
    cursor = toFrame + 1;

    const shotId = `ply-${String(ply.ply).padStart(3, '0')}`;
    const perspectiveCamera = buildShotCamera(fromFrame, toFrame, settleHoldFrames);
    shots.push({
      id: shotId,
      fromFrame,
      toFrame,
      cartridgeId: SPECTATOR_HERO_CARTRIDGE,
      transition: 'HARD_CUT',
      beatSyncMode: ply.capture || ply.check || isWinningMove ? 'transient' : 'narrative_hold',
      perspectiveCamera,
      camera: {
        id: 'spectator_stage_camera',
        name: 'Spectator overhead board camera',
        position: perspectiveCamera.position,
        target: perspectiveCamera.target,
        fov: perspectiveCamera.fovDeg,
        handheldShake: 0,
        rollDeg: 0,
      },
    });

    if (ply.capture || ply.check || isWinningMove) {
      impactSet.add(fromFrame);
      hitMarkers.push({
        id: sanitizeFilmId(
          `${isWinningMove ? 'win' : ply.capture ? 'capture' : 'check'}-${ply.ply}`,
          `hit-${ply.ply}`,
        ),
        frame: fromFrame,
        kind: isWinningMove ? 'drop' : ply.capture ? 'print_thunk' : 'style_swap_kick',
        gainDb: isWinningMove ? 0 : -3,
      });
      if (isWinningMove) duckHitPoints.push(fromFrame);
    }

    maxEvalSwing = Math.max(maxEvalSwing, ply.evalSwing);
    totalEvalSwing += ply.evalSwing;

    frames.push({
      ...ply,
      shotId,
      fromFrame,
      toFrame,
      prevEvalBar,
      cartridgeId: SPECTATOR_HERO_CARTRIDGE,
      settleHoldFrames,
      players: verified.players,
      game: verified.game,
      winner: verified.result.winner,
      reason: verified.result.reason,
    });
    prevEvalBar = ply.evalBar;
  }

  const durationFrames = cursor;
  const avgEvalSwing = totalEvalSwing / verified.plies.length;
  const slug = sanitizeFilmId(verified.slug, 'spectator-replay');
  const p0Hex = normalizeHex6(verified.players[0].accentHex, 'D6361F');
  const backdropDigest = sha256Hex(utf8(canonicalJson({
    kind: 'spectator_backdrop_v1',
    slug,
    width,
    height,
    bg: SPECTATOR_BACKGROUND_HEX,
  })));
  const boardDigest = sha256Hex(utf8(canonicalJson({
    kind: 'spectator_board_v1',
    slug,
    width,
    height,
    initialHash: verified.initialHash,
    hashes: verified.plies.map((p) => p.stateHash),
  })));

  const layers: StageLayerSpec[] = [
    {
      id: 'replay_backdrop',
      kind: 'photo_plate',
      zIndex: 0,
      transform: { position: [0, 0, 10], autoOrient: 'camera' },
      plate: {
        path: 'visual.replay.backdrop',
        inputSha256: backdropDigest,
        ai_generated_pixels: 0,
        keyMode: 'none',
      },
    },
    {
      id: 'replay_board',
      kind: 'video_plate',
      zIndex: 1,
      transform: { position: [0, 0, 2], autoOrient: 'camera' },
      plate: {
        path: 'visual.replay.board',
        fps: VIDEO_FPS,
        startFrame: 0,
        inputSha256: boardDigest,
        ai_generated_pixels: 0,
        keyMode: 'none',
      },
    },
    {
      id: 'replay_hud',
      kind: 'hud_overlay',
      zIndex: 2,
      transform: { position: [0, 0, 1], autoOrient: 'camera' },
      hud: {
        showTimeline: true,
        showWaveform: true,
        showCartridgeCode: true,
        showFrameCounter: true,
        accentHex: p0Hex,
        glowIntensity: Number(clamp01(0.18 + maxEvalSwing * 0.72).toFixed(4)),
      },
    },
    {
      id: 'match_banner',
      kind: 'kinetic_text',
      zIndex: 3,
      fromFrame: 0,
      toFrame: durationFrames - 1,
      text: `${verified.players[0].label} VS ${verified.players[1].label}`,
      fontRef: 'editorial_mono',
      behavior: 'static',
      colorHex: 'F7F3EA',
      sizePx: 26,
      transform: { position: [0, 0.78, 1], autoOrient: 'camera' },
    },
  ];

  const impactHitPoints = [...impactSet].sort((a, b) => a - b);
  const filmDoc: FilmDoc = validateFilmDoc({
    schema_version: FILM_SCHEMA_VERSION,
    header: {
      slug,
      title: `${verified.game}: ${verified.players[0].label} vs ${verified.players[1].label}`,
      fps: VIDEO_FPS,
      aspect: '9:16',
      durationFrames,
      bpm,
    },
    clock: {
      sampleRate: SAMPLE_RATE,
      samplesPerFrame: SAMPLES_PER_FRAME,
      snapCutsToBars: false,
    },
    output: { width, height, fps: VIDEO_FPS },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: {
        foleyCues: [],
        duckHitPoints,
        impactHitPoints,
        hitMarkers,
      },
      stage: {
        layers,
        signalDrivers: [
          {
            id: 'eval-swing-hud-glow',
            sourceLayerId: 'replay_board',
            channel: 'luma',
            targetLayerId: 'replay_hud',
            targetParam: 'intensity',
            gain: Number((0.2 + maxEvalSwing * 0.65).toFixed(4)),
            bias: 0.08,
            threshold: 0.15,
          },
          {
            id: 'eval-hud-board-pulse',
            sourceLayerId: 'replay_hud',
            channel: 'alpha',
            targetLayerId: 'replay_board',
            targetParam: 'optic_pulse',
            gain: Number((0.02 + avgEvalSwing * 0.08).toFixed(4)),
            bias: 0,
          },
          {
            id: 'impact-board-pulse',
            sourceLayerId: 'replay_hits',
            channel: 'audio_transient',
            targetLayerId: 'replay_board',
            targetParam: 'optic_pulse',
            gain: 0.05,
          },
        ],
      },
    },
  });

  return { filmDoc, frames };
}

function findFrameEntry(frames: readonly VerifiedReplayFrame[], frameIndex: number): VerifiedReplayFrame {
  for (const entry of frames) {
    if (frameIndex >= entry.fromFrame && frameIndex <= entry.toFrame) return entry;
  }
  return frameIndex <= frames[0].fromFrame ? frames[0] : frames[frames.length - 1];
}

function drawBackdrop(surface: RgbaSurface): void {
  const { rgba, width, height } = surface;
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = BG_RGB[0];
    rgba[i + 1] = BG_RGB[1];
    rgba[i + 2] = BG_RGB[2];
    rgba[i + 3] = 255;
  }
  const margin = Math.round(Math.min(width, height) * 0.035);
  const tick = Math.max(8, Math.round(Math.min(width, height) * 0.025));
  const corners: readonly [number, number, number, number][] = [
    [margin, margin, 1, 1],
    [width - margin, margin, -1, 1],
    [margin, height - margin, 1, -1],
    [width - margin, height - margin, -1, -1],
  ];
  for (const [cx, cy, sx, sy] of corners) {
    strokeLine(surface, cx, cy, cx + sx * tick, cy, 1.5, RULE_RGB, 0.55);
    strokeLine(surface, cx, cy, cx, cy + sy * tick, 1.5, RULE_RGB, 0.55);
  }
}

function formatEvalLabel(evalCp: number, winner: string | 'draw', isFinal: boolean): string {
  if (isFinal && winner !== 'draw') return 'DECISIVE';
  if (evalCp === 0) return '0.00';
  const pawns = evalCp / 100;
  const sign = pawns > 0 ? '+' : '-';
  const abs = Math.abs(pawns);
  const whole = Math.floor(abs);
  const tenths = Math.floor((abs - whole) * 10 + 0.5);
  const carry = tenths === 10 ? 1 : 0;
  return `${sign}${whole + carry}.${tenths % 10}`;
}

/**
 * Deterministic 9:16 RGBA frame renderer for verified board replays.
 * Draws player header pills, animated eval bar, tactical board grid, piece glyphs,
 * move ticker plaque, and editorial framing with >= 22% negative space.
 */
export function renderSpectatorReplayFrame(
  compiled: CompiledSpectatorReplayFilm,
  frameIndex: number,
  opts: SpectatorReplayRenderOptions = {},
): RgbaSurface {
  const width = opts.width ?? compiled.filmDoc.output?.width ?? SPECTATOR_REPLAY_SIZE.width;
  const height = opts.height ?? compiled.filmDoc.output?.height ?? SPECTATOR_REPLAY_SIZE.height;
  const surface: RgbaSurface = { rgba: new Uint8Array(Math.max(0, width * height * 4)), width, height };
  if (width <= 0 || height <= 0 || compiled.frames.length === 0) return surface;

  const duration = compiled.filmDoc.header.durationFrames;
  const frame = clamp(Math.floor(frameIndex), 0, duration - 1);
  const entry = findFrameEntry(compiled.frames, frame);
  const localFrame = frame - entry.fromFrame;
  const isFinalShot = entry.ply === compiled.frames[compiled.frames.length - 1].ply;
  const settled = entry.settleHoldFrames > 0 && frame >= entry.toFrame - entry.settleHoldFrames + 1;

  const [p0, p1] = entry.players;
  const p0Rgb = rgbFromHex(p0.accentHex, VERMILION);
  const p1Rgb = rgbFromHex(p1.accentHex, COBALT);

  drawBackdrop(surface);

  const padX = Math.round(width * 0.08);
  const bandW = width - padX * 2;
  const titleY = Math.round(height * 0.052);
  const titleSize = Math.max(9, Math.round(height * 0.015));
  drawFittedText(
    surface,
    `${entry.game.toUpperCase()}  |  PLY ${String(entry.ply).padStart(2, '0')}/${String(compiled.frames.length).padStart(2, '0')}`,
    width / 2,
    titleY,
    titleSize,
    bandW,
    MUTED_TEXT,
    { align: 'center', weight: 'bold' },
  );

  // Player header pills (two side-by-side frosted plaques).
  const pillTop = Math.round(height * 0.084);
  const pillH = Math.max(24, Math.round(height * 0.064));
  const pillGap = Math.max(8, Math.round(width * 0.025));
  const pillW = Math.floor((bandW - pillGap) / 2);

  for (let idx = 0; idx < 2; idx++) {
    const player = entry.players[idx];
    const pRgb = idx === 0 ? p0Rgb : p1Rgb;
    const active = entry.actorIndex === idx;
    const isWinner = isFinalShot && entry.winner === player.id;
    const px = idx === 0 ? padX : padX + pillW + pillGap;
    drawFrostedPlaque(surface, {
      x: px,
      y: pillTop,
      width: pillW,
      height: pillH,
      fillRgb: PANEL_RGB,
      fillOpacity: active || isWinner ? 0.94 : 0.78,
      shadow: false,
      topEdge: { color: active || isWinner ? pRgb : RULE_RGB, widthPx: active || isWinner ? 2 : 1 },
      bottomEdge: { color: RULE_RGB, widthPx: 1, opacity: 0.6 },
      accentBar: { side: idx === 0 ? 'left' : 'right', widthPx: Math.max(3, Math.round(width * 0.008)), color: pRgb },
    });
    const roleTag = isWinner ? 'WINNER' : active ? 'MOVED' : 'READY';
    drawFittedText(
      surface,
      player.label,
      px + pillW / 2,
      pillTop + pillH * 0.22,
      Math.max(9, pillH * 0.28),
      pillW - 22,
      RAG,
      { align: 'center', weight: 'bold' },
    );
    drawFittedText(
      surface,
      roleTag,
      px + pillW / 2,
      pillTop + pillH * 0.6,
      Math.max(7, pillH * 0.2),
      pillW - 22,
      active || isWinner ? pRgb : MUTED_TEXT,
      { align: 'center', weight: 'regular' },
    );
  }

  // Live animated eval bar (smoothed over first 8 frames of shot).
  const evalSlide = smoothstep(0, Math.min(8, entry.toFrame - entry.fromFrame), localFrame);
  const liveEval = settled ? entry.evalBar : entry.prevEvalBar + (entry.evalBar - entry.prevEvalBar) * evalSlide;
  const p0Share = clamp(0.5 + 0.45 * liveEval, 0.05, 0.95);

  const evalTop = Math.round(height * 0.172);
  const evalH = Math.max(16, Math.round(height * 0.026));
  drawFrostedPlaque(surface, {
    x: padX,
    y: evalTop,
    width: bandW,
    height: evalH,
    fillRgb: PANEL_RGB,
    fillOpacity: 0.9,
    shadow: false,
    topEdge: { color: RULE_RGB, widthPx: 1 },
    bottomEdge: { color: RULE_RGB, widthPx: 1 },
  });
  const splitX = Math.round(padX + bandW * p0Share);
  fillRect(surface, padX + 2, evalTop + 2, splitX, evalTop + evalH - 2, p0Rgb, 0.92);
  fillRect(surface, splitX, evalTop + 2, padX + bandW - 2, evalTop + evalH - 2, p1Rgb, 0.92);
  const midX = Math.round(padX + bandW * 0.5);
  fillRect(surface, midX - 1, evalTop - 2, midX + 1, evalTop + evalH + 2, RAG, 0.9);
  drawFittedText(
    surface,
    `EVAL ${formatEvalLabel(entry.evalCp, entry.winner, isFinalShot)}`,
    width / 2,
    evalTop + evalH + Math.max(4, Math.round(height * 0.006)),
    Math.max(8, Math.round(height * 0.012)),
    bandW,
    MUTED_TEXT,
    { align: 'center', weight: 'bold' },
  );

  // Main board grid centered in vertical middle (leaving generous negative space).
  const { cols, rows, cells } = entry.board;
  const boardMax = Math.floor(Math.min(width * 0.78, height * 0.43));
  const cellW = Math.max(8, Math.floor(boardMax / Math.max(1, cols)));
  const cellH = Math.max(8, Math.floor(boardMax / Math.max(1, rows)));
  const gridW = cellW * cols;
  const gridH = cellH * rows;
  const boardLeft = Math.round((width - gridW) / 2);
  const boardTop = Math.round(height * 0.495 - gridH / 2);
  const framePad = Math.max(6, Math.round(boardMax * 0.022));

  drawFrostedPlaque(surface, {
    x: boardLeft - framePad,
    y: boardTop - framePad,
    width: gridW + framePad * 2,
    height: gridH + framePad * 2,
    fillRgb: PANEL_RGB,
    fillOpacity: 0.92,
    shadow: { dx: 0, dy: Math.max(4, Math.round(height * 0.006)), color: INK, opacity: 0.48 },
    topEdge: { color: RULE_RGB, widthPx: 1.5 },
    bottomEdge: { color: RULE_RGB, widthPx: 1.5 },
  });

  const impactFade = entry.capture || entry.check || entry.decisive
    ? 1 - smoothstep(0, Math.min(10, entry.toFrame - entry.fromFrame + 1), localFrame)
    : 0;
  const activeAccent = entry.actorIndex === 0 ? p0Rgb : p1Rgb;

  for (const cell of cells) {
    const cx0 = boardLeft + cell.col * cellW;
    const cy0 = boardTop + cell.row * cellH;
    const cx1 = cx0 + cellW;
    const cy1 = cy0 + cellH;
    const isLight = (cell.col + cell.row) % 2 === 1;
    fillRect(surface, cx0, cy0, cx1, cy1, isLight ? CELL_LIGHT : CELL_DARK, 1);

    if (cell.highlight) {
      const hlColor = entry.decisive ? GOLD_ACCENT : activeAccent;
      fillRect(surface, cx0 + 1, cy0 + 1, cx1 - 1, cy1 - 1, hlColor, 0.24 + 0.28 * impactFade);
      strokeBox(surface, cx0 + 1.5, cy0 + 1.5, cx1 - 1.5, cy1 - 1.5, Math.max(1.5, cellW * 0.045), hlColor, 0.88);
    }

    if (cell.owner > 0 && cell.piece) {
      const ownerRgb = cell.owner === 1 ? p0Rgb : p1Rgb;
      const inset = Math.max(2, Math.round(Math.min(cellW, cellH) * 0.16));
      const tx0 = cx0 + inset;
      const ty0 = cy0 + inset;
      const tx1 = cx1 - inset;
      const ty1 = cy1 - inset;
      fillRect(surface, tx0, ty0, tx1, ty1, lerpRgb(INK, ownerRgb, 0.35), 0.96);
      strokeBox(surface, tx0, ty0, tx1, ty1, Math.max(1.5, cellW * 0.04), ownerRgb, 0.95);
      const glyphSize = Math.max(8, Math.round(Math.min(cellW, cellH) * 0.42));
      drawFittedText(
        surface,
        cell.piece,
        (cx0 + cx1) / 2,
        cy0 + (cellH - glyphSize) / 2,
        glyphSize,
        cellW - inset * 2 - 4,
        RAG,
        { align: 'center', weight: 'bold' },
      );
    }
  }

  for (let c = 0; c <= cols; c++) {
    const gx = boardLeft + c * cellW;
    strokeLine(surface, gx, boardTop, gx, boardTop + gridH, 1, RULE_RGB, 0.55);
  }
  for (let r = 0; r <= rows; r++) {
    const gy = boardTop + r * cellH;
    strokeLine(surface, boardLeft, gy, boardLeft + gridW, gy, 1, RULE_RGB, 0.55);
  }
  const borderColor = impactFade > 0.05 && entry.decisive ? GOLD_ACCENT : RULE_RGB;
  strokeBox(surface, boardLeft, boardTop, boardLeft + gridW, boardTop + gridH, 2, borderColor, 0.92);

  // Subtle board coordinate ticks (a..f / 1..rows).
  const coordSize = Math.max(6, Math.round(Math.min(cellW, cellH) * 0.2));
  for (let c = 0; c < cols; c++) {
    const fileChar = String.fromCharCode(97 + c);
    drawFittedText(
      surface,
      fileChar,
      boardLeft + (c + 0.5) * cellW,
      boardTop + gridH + Math.max(3, Math.round(framePad * 0.4)),
      coordSize,
      cellW,
      MUTED_TEXT,
      { align: 'center', weight: 'regular' },
    );
  }

  // Bottom move ticker / status plaque.
  const tickerTop = Math.round(height * 0.765);
  const tickerH = Math.max(28, Math.round(height * 0.082));
  const tag = entry.decisive ? 'DECISIVE' : entry.capture ? 'CAPTURE' : entry.check ? 'CHECK' : 'MOVE';
  const tickerColor = entry.decisive ? GOLD_ACCENT : activeAccent;
  drawFrostedPlaque(surface, {
    x: padX,
    y: tickerTop,
    width: bandW,
    height: tickerH,
    fillRgb: PANEL_RGB,
    fillOpacity: 0.92,
    shadow: false,
    topEdge: { color: tickerColor, widthPx: 2 },
    bottomEdge: { color: RULE_RGB, widthPx: 1 },
    accentBar: { side: 'left', widthPx: Math.max(4, Math.round(width * 0.01)), color: tickerColor },
    progressBar: {
      progress01: (frame + 1) / Math.max(1, duration),
      heightPx: Math.max(2, Math.round(tickerH * 0.06)),
      color: tickerColor,
    },
  });

  const headline = isFinalShot
    ? `${entry.winner === 'draw' ? 'DRAW' : `${entry.winner.toUpperCase()} WINS`}  |  ${entry.action.toUpperCase()}`
    : `PLY ${String(entry.ply).padStart(2, '0')}  |  ${entry.action.toUpperCase()}  |  ${tag}`;
  drawFittedText(
    surface,
    headline,
    padX + bandW / 2,
    tickerTop + tickerH * 0.2,
    Math.max(10, tickerH * 0.27),
    bandW - 28,
    RAG,
    { align: 'center', weight: 'bold' },
  );
  const subline = isFinalShot ? entry.reason : (entry.note ?? `${entry.players[entry.actorIndex].label}`);
  drawFittedText(
    surface,
    subline,
    padX + bandW / 2,
    tickerTop + tickerH * 0.58,
    Math.max(8, tickerH * 0.2),
    bandW - 28,
    MUTED_TEXT,
    { align: 'center', weight: 'regular' },
  );

  return surface;
}

/** Build zero-AI decoded plate sources matching a compiled spectator replay `FilmDoc`. */
export function spectatorReplayPlateSources(
  compiled: CompiledSpectatorReplayFilm,
  width?: number,
  height?: number,
): Readonly<Record<string, DecodedPlateSource>> {
  const w = width ?? compiled.filmDoc.output?.width ?? SPECTATOR_REPLAY_SIZE.width;
  const h = height ?? compiled.filmDoc.output?.height ?? SPECTATOR_REPLAY_SIZE.height;
  const layers = compiled.filmDoc.lanes.stage?.layers ?? [];
  const backdropLayer = layers.find((l) => l.id === 'replay_backdrop' && l.kind === 'photo_plate');
  const boardLayer = layers.find((l) => l.id === 'replay_board' && l.kind === 'video_plate');

  const backdropSurface: RgbaSurface = { rgba: new Uint8Array(w * h * 4), width: w, height: h };
  drawBackdrop(backdropSurface);

  const duration = compiled.filmDoc.header.durationFrames;
  return {
    replay_backdrop: {
      kind: 'photo_plate',
      width: w,
      height: h,
      rgba: backdropSurface.rgba,
      inputSha256: backdropLayer?.kind === 'photo_plate'
        ? backdropLayer.plate.inputSha256
        : sha256Hex(backdropSurface.rgba),
      ai_generated_pixels: 0,
    },
    replay_board: {
      kind: 'video_plate',
      width: w,
      height: h,
      ai_generated_pixels: 0,
      inputSha256: boardLayer?.kind === 'video_plate'
        ? boardLayer.plate.inputSha256
        : sha256Hex(utf8(compiled.filmDoc.header.slug)),
      frameAt: (frame) => Number.isInteger(frame) && frame >= 0 && frame < duration
        ? renderSpectatorReplayFrame(compiled, frame, { width: w, height: h }).rgba
        : undefined,
    },
  };
}
