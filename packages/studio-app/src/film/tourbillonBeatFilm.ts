/**
 * CALIBRE I (Swiss Lever Tourbillon Escapement) declarative FilmDoc & horological optical plates.
 * 4 acts across 1,440 frames (24.000 s @ 60 fps, 150 BPM = 15 exact bars), 9:16 vertical flagship (1080x1920):
 *   Act I   (0..191):    Closed movement reveal + C15 X-ray bridge peel (real 18,000 vph = 5 Hz)
 *   Act II  (192..479):  Oblique 3/4 orbit + 5-stratum axial explosion + friendly drafting callouts
 *   Act III (480..863):  1/12x slow-motion study + circular 3.2x optical watchmaker's loupe on ruby pallet fork
 *   Act IV  (864..1439): Winding tension riser -> 8-frame vacuum freeze (952..959) -> Master Impulse Lock (960) -> Colophon settle
 *
 * Restraint Law: 1 hero cartridge per take (Take A: B09 chiaroscuro_statue; Take B: B06 contour_engraving)
 * + 1 optic accent (C15 technical_xray_4pass bridge peel), >= 22% negative space, 0 AI pixels.
 */
import {
  FILM_SCHEMA_VERSION, FilmDoc, PI, SAMPLE_RATE, SAMPLES_PER_FRAME, TAU, assertValid, atan2, clamp01, cos,
  detHash01, sha256Hex, sin, smoothstep, utf8,
  type FilmShot, type KeyframeCurve, type PerspectiveCameraSpec, type StageLayerSpec, type Transform3DSpec, type Vec3,
} from '@sakugra/contracts';
import { buildAssetPullSheet, p6 } from '@sakugra/asset-vault';
import {
  drawFrostedPlaque, evalPerspectiveCamera, evaluateLightRigAtFrame, stageCameraBasis,
  type DecodedPlateSource, type RgbaSurface,
} from '@sakugra/pixel-renderer';
import {
  TOURBILLON_DISTANCE, TOURBILLON_LIGHT_RIG, TOURBILLON_SIZE,
  drawExplodedCallouts, drawFloatingStoryCard, drawOpticalLoupe, drawTextPro,
  easeOutCubic, easeOutExpo, fillRect, motionWindow, projectCalibrePoint, strokeLine, strokeRing,
  type TourbillonTakeMode,
} from './tourbillonBeatOverlays.ts';
import {
  evalMusicLockedTourbillonState,
  evalTourbillonCamera,
  shadeTourbillonMaterials,
  tourbillonZoomFraming,
} from './filmVaultSources.ts';
import {
  MUSIC_LOCKED_RUBY_SPARK_FRAMES,
  sampleTourbillonStemDrive,
} from './tourbillonMusicSync.ts';

export { TOURBILLON_SIZE, type TourbillonTakeMode };

type CutawayParticleTrigger = p6.CutawayParticleTrigger;
const {
  TOURBILLON_GEOM,
  TOURBILLON_PHASE_EVENTS,
  TOURBILLON_TIMELINE,
  evalTourbillonKinematics,
  rasterizeTourbillonGbuffer,
  renderCutawayParticlesRgba,
  tourbillonEscapementContactPoint,
} = p6;

export const TOURBILLON_AUDIO = {
  music: 'music',
  escapement: 'escapement',
  impulseLock: 'impulse_lock',
} as const;

export const TOURBILLON_BACKGROUND: Readonly<Record<TourbillonTakeMode, string>> = {
  take_a_chiaroscuro: '14110E',
  take_b_copperplate: 'F7F3EA',
};

const HERO_CARTRIDGE: Readonly<Record<TourbillonTakeMode, string>> = {
  take_a_chiaroscuro: 'chiaroscuro_statue',
  take_b_copperplate: 'dore_engraving',
};

const INTERNALS = 'tourbillon_internals';
const BRIDGE = 'tourbillon_bridge_shell';
const { shots: timeline, fps, durationFrames, climaxFrame } = TOURBILLON_TIMELINE;
const FOV = 38;
const DISTANCE = TOURBILLON_DISTANCE;
const HALF_FOV = (FOV * TAU) / 720;
const TAN_HALF_FOV = sin(HALF_FOV) / cos(HALF_FOV);
const FRAME_HEIGHT = 2 * DISTANCE * TAN_HALF_FOV;
const ASPECT = TOURBILLON_SIZE.width / TOURBILLON_SIZE.height;
const AXES = ['x', 'y', 'z'] as const;

const foleyPull = buildAssetPullSheet([
  { need: 'foley:escapement_triple_tick' },
  { need: 'foley:mainspring_wind' },
  { need: 'impact:sub_drop' },
]);

export const tourbillonBeatPixelsPerUnit = (height: number) => height / FRAME_HEIGHT;

// Fixed face-on stage camera at DISTANCE (5.2 m) looking at [0, 0, 0]:
// True 3D camera orbit, 6 music-locked macro zoom-ins (`1.0x -> 2.55x`), and per-kick lens punch
// run natively at full 1080x1920 resolution inside `evalTourbillonCamera(frame)` + `tourbillonZoomFraming`,
// keeping PBR underpainting, SoftLight/X-ray mesh layers, sparks, and HUD 100% pixel-aligned at every zoom!
function stageCamera(from: number, to: number): PerspectiveCameraSpec {
  const pos: Vec3 = [0, 0, DISTANCE];
  return {
    position: pos,
    target: [0, 0, 0],
    fovDeg: FOV,
    near: 0.05,
    far: 30,
    tracks: {
      'position.x': [{ frame: from, value: 0 }, { frame: to, value: 0 }],
      'position.y': [{ frame: from, value: 0 }, { frame: to, value: 0 }],
      'position.z': [{ frame: from, value: DISTANCE }, { frame: to, value: DISTANCE }],
    },
  };
}

const SHOT_LIST = Object.values(timeline);
const CAMERAS = SHOT_LIST.map(({ from, to }) => stageCamera(from, to));
const CAMERA_FRAMES = SHOT_LIST.flatMap(({ from, to }, i) =>
  Array.from({ length: to - from + 1 }, (_, j) => {
    const camera = evalPerspectiveCamera(CAMERAS[i], from + j);
    return { position: camera.position, ...stageCameraBasis(camera) };
  }),
);

function positionTracks(from: number, positions: readonly Vec3[]): Record<string, KeyframeCurve[]> {
  return Object.fromEntries(AXES.map((axis, i) => [
    `position.${axis}`, positions.map((p, j) => ({ frame: from + j, value: p[i] })),
  ]));
}

function screenPlane(depth: number): Transform3DSpec {
  const positions = CAMERA_FRAMES.map(({ position, forward }): Vec3 => [
    position[0] + forward[0] * depth,
    position[1] + forward[1] * depth,
    position[2] + forward[2] * depth,
  ]);
  const scale = depth / DISTANCE;
  return { position: positions[0], autoOrient: 'camera', scale: [scale, scale, 1], tracks: positionTracks(0, positions) };
}

/** Build deterministic particle triggers locked strictly to the real musical snare/kick hits & Bar 10 drop! */
const DROP_RING_FRAMES: readonly { readonly frame: number; readonly count: number; readonly intensity: number; readonly rMul: number }[] = [
  { frame: 192, count: 8, intensity: 0.65, rMul: 0.92 },   // Bar 2: Exploded stack opening
  { frame: 960, count: 16, intensity: 1.0, rMul: 1.0 },    // Bar 10: Master Impulse Lock DROP 1!
  { frame: 1152, count: 12, intensity: 0.90, rMul: 0.85 }, // Bar 12: Drop 3 Peak macro heart!
];

const TRIGGERS: readonly CutawayParticleTrigger[] = [
  ...MUSIC_LOCKED_RUBY_SPARK_FRAMES.map((ef, idx): CutawayParticleTrigger => {
    const st = evalMusicLockedTourbillonState(ef);
    const contact = tourbillonEscapementContactPoint(st);
    const { x01, y01 } = projectCalibrePoint(ef, contact.world, TOURBILLON_SIZE.width, TOURBILLON_SIZE.height);
    return {
      frame: ef,
      kind: 'spark_snap',
      seed: 1800 + idx * 13,
      intensity01: ef === climaxFrame ? 1 : 0.86,
      originX01: x01,
      originY01: y01,
      angleRad: st.cageRad + (st.activePallet === 'entry' ? 0.8 : -0.8),
    };
  }),
  ...DROP_RING_FRAMES.flatMap(({ frame: df, count, intensity, rMul }, bIdx) =>
    Array.from({ length: count }, (_, k): CutawayParticleTrigger => {
      const a = (k / count) * TAU;
      const r = TOURBILLON_GEOM.cageOuterR * rMul;
      const p: Vec3 = [r * cos(a), TOURBILLON_GEOM.cageCenter[1] + r * sin(a), 0.14];
      const { x01, y01 } = projectCalibrePoint(df, p, TOURBILLON_SIZE.width, TOURBILLON_SIZE.height);
      return {
        frame: df,
        kind: 'torque_flow',
        seed: 9000 + bIdx * 100 + k * 11,
        intensity01: intensity,
        originX01: x01,
        originY01: y01,
        angleRad: a + PI * 0.5,
      };
    }),
  ),
];

const LIGHT_RIG = TOURBILLON_LIGHT_RIG;

const PLATE_PATHS = {
  backdrop_plate: 'visual.environments.horology_vernier_plate',
  material_underpainting: 'visual.props.tourbillon_material_underpainting',
  cutaway_particles: 'visual.vfx.tourbillon_cutaway_particles',
  horology_overlays: 'visual.vfx.tourbillon_loupe_and_hud',
} as const;
type PlateId = keyof typeof PLATE_PATHS;
const plateDigest = (id: PlateId, mode: TourbillonTakeMode) => sha256Hex(utf8(`${PLATE_PATHS[id]}/${mode}/v1`));

/** Workshop backdrop: warm espresso-walnut desk-lamp studio halo & delicate champagne vernier (Take A) or rag drafting plate (Take B). */
function renderBackdropRgba(width: number, height: number, mode: TourbillonTakeMode): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const dark = mode === 'take_a_chiaroscuro';
  const cx = width * 0.5;
  const cy = height * 0.47;
  const unit = Math.min(width, height);
  const rInner = unit * 0.365;
  const rOuter = unit * 0.445;

  for (let y = 0; y < height; y++) {
    const dy = y + 0.5 - cy;
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - cx;
      const r = Math.hypot(dx, dy);
      const grain = (detHash01(x, y, 404) - 0.5) * (dark ? 3.5 : 7);

      let R = dark ? 20 : 247;
      let G = dark ? 17 : 243;
      let B = dark ? 14 : 234;

      // Warm watchmaker desk-lamp pool (slightly offset upper-left) + gentle studio shadow cradling the watch.
      const lampR = Math.hypot(dx + unit * 0.14, dy + unit * 0.16);
      const lamp01 = clamp01(lampR / (unit * 0.85));
      const rad01 = clamp01(r / (unit * 0.65));
      if (dark) {
        const pool = (1 - lamp01) * (1 - lamp01);
        R += pool * 34;
        G += pool * 25;
        B += pool * 15;
        // Soft natural contact drop shadow directly beneath the movement.
        const shDist = Math.hypot(dx - unit * 0.025, dy - unit * 0.032);
        const drop = clamp01(1 - shDist / (unit * 0.40));
        R -= drop * drop * 16;
        G -= drop * drop * 13;
        B -= drop * drop * 10;
      } else {
        const edge = rad01 * rad01 * 11;
        R -= edge;
        G -= edge * 0.9;
        B -= edge * 0.7;
      }

      // Ultra-delicate champagne-gold horological degree ring & 60-second ticks.
      const onRing = Math.abs(r - rOuter) < 0.85 || Math.abs(r - rInner) < 0.65;
      let tick = false;
      if (r >= rOuter && r <= rOuter + unit * 0.020) {
        const deg = (atan2(dy, dx) * 360) / TAU;
        const idx = Math.round(deg / 6);
        const len = unit * (idx % 5 === 0 ? 0.020 : 0.010);
        if (r - rOuter <= len && Math.abs(deg - idx * 6) * (TAU / 360) * r < 0.72) tick = true;
      }
      if (onRing || tick) {
        if (dark) {
          R += tick ? 38 : 20;
          G += tick ? 30 : 16;
          B += tick ? 17 : 10;
        } else {
          R -= tick ? 58 : 30;
          G -= tick ? 46 : 24;
          B -= tick ? 24 : 14;
        }
      }

      const o = (y * width + x) * 4;
      rgba[o] = Math.max(0, Math.min(255, Math.round(R + grain)));
      rgba[o + 1] = Math.max(0, Math.min(255, Math.round(G + grain)));
      rgba[o + 2] = Math.max(0, Math.min(255, Math.round(B + grain)));
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}

type AudioEnvelopesMap = Readonly<Record<string, { readonly frameRms?: ArrayLike<number>; readonly frameTransient?: ArrayLike<number> }>>;

/** Render the physical horological material underpainting driven by music-locked kinematics & real audio stems! */
function renderMaterialUnderpaintingRgba(
  width: number,
  height: number,
  frame: number,
  mode: TourbillonTakeMode,
  envelopes?: AudioEnvelopesMap,
): Uint8Array {
  const st = evalMusicLockedTourbillonState(frame);
  const pose = evalTourbillonCamera(frame);
  const stemDrive = sampleTourbillonStemDrive(frame, envelopes);
  const { cameraWidth, targetOffset } = tourbillonZoomFraming(pose, width, height);
  const g = rasterizeTourbillonGbuffer(width, height, st, {
    layer: 'internals',
    yawRad: pose.yaw,
    pitchRad: pose.pitch,
    cameraWidth,
    targetOffset,
  });
  const baseRig = evaluateLightRigAtFrame(LIGHT_RIG, frame);
  const keyBoost = 1 + stemDrive.music01 * 0.24 + stemDrive.bass01 * 0.18;
  const rimBoost = 1 + stemDrive.drums01 * 0.42;
  const rig = {
    ...baseRig,
    key: baseRig.key ? { ...baseRig.key, intensity: baseRig.key.intensity * keyBoost } : undefined,
    rim: baseRig.rim ? { ...baseRig.rim, intensity: baseRig.rim.intensity * rimBoost } : undefined,
  };
  return shadeTourbillonMaterials(g, rig, frame, st.rubyFlash01, mode, stemDrive);
}

type Rgb = readonly [number, number, number];

/** Editorial horological header, kinetic per-act story cards, live audio-stem telemetry strip, and Act IV-C colophon. */
function renderHorologyOverlayRgba(
  width: number,
  height: number,
  frame: number,
  mode: TourbillonTakeMode,
  envelopes?: AudioEnvelopesMap,
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  const s: RgbaSurface = { width, height, rgba };
  const st = evalMusicLockedTourbillonState(frame);
  const dark = mode === 'take_a_chiaroscuro';

  const ink: Rgb = dark ? [246, 239, 226] : [20, 19, 17];
  const brass: Rgb = dark ? [222, 182, 104] : [132, 92, 34];
  const warmBlue: Rgb = dark ? [136, 176, 224] : [30, 63, 115];
  const coral: Rgb = [224, 92, 66];
  const panelBg: Rgb = dark ? [24, 20, 17] : [244, 239, 228];
  const pose = evalTourbillonCamera(frame);
  const stemDrive = sampleTourbillonStemDrive(frame, envelopes);
  const { kick01, snare01 } = pose.pulse;
  const beatP = clamp01(Math.max(stemDrive.drums01, kick01 * 0.85));

  const zoomScrim = dark ? smoothstep(1.22, 1.85, pose.zoom) : 0;
  if (zoomScrim > 0.01) {
    const topBand = Math.round(height * 0.135);
    const botStart = Math.round(height * 0.835);
    for (let y = 0; y < topBand; y++) {
      const a = Math.pow(1 - y / topBand, 1.5) * 0.72 * zoomScrim;
      const aByte = Math.round(255 * a);
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        rgba[o] = 14; rgba[o + 1] = 11; rgba[o + 2] = 9; rgba[o + 3] = aByte;
      }
    }
    for (let y = botStart; y < height; y++) {
      const a = Math.pow((y - botStart) / (height - botStart), 1.4) * 0.58 * zoomScrim;
      const aByte = Math.round(255 * a);
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        rgba[o] = 14; rgba[o + 1] = 11; rgba[o + 2] = 9; rgba[o + 3] = aByte;
      }
    }
  }

  const padX = Math.round(width * 0.065);
  const topY = Math.round(height * 0.050);
  const ruleDraw = easeOutExpo(clamp01((frame - 2) / 22));
  const eyeIn = easeOutExpo(clamp01((frame - 4) / 22));
  const titleIn = easeOutExpo(clamp01((frame - 8) / 24));
  const dropPunch = frame >= climaxFrame && frame < climaxFrame + 16 ? Math.pow(1 - (frame - climaxFrame) / 16, 2.4) : 0;

  drawTextPro(
    s,
    'HOW A TOURBILLON TICKS',
    padX - Math.round((1 - eyeIn) * width * 0.05),
    topY,
    Math.round(height * 0.0115),
    width * 0.44,
    brass,
    { face: 'editorial_mono', weight: 'bold', align: 'left', opacity: eyeIn, trackingPx: 1.4 + (1 - eyeIn) * 4.5, shadow: dark },
  );

  const titleColor: Rgb = dropPunch > 0.05 && dark
    ? [Math.min(255, Math.round(ink[0] + 9 * dropPunch)), Math.min(255, Math.round(ink[1] + 8 * dropPunch)), Math.min(255, Math.round(ink[2] + 12 * dropPunch))]
    : ink;
  drawTextPro(
    s,
    'SWISS LEVER ESCAPEMENT',
    padX,
    topY + Math.round(height * 0.0225) + Math.round((1 - titleIn) * height * 0.014),
    Math.round(height * 0.0272),
    width * 0.87,
    titleColor,
    {
      face: 'grotesk_display',
      weight: 'bold',
      align: 'left',
      opacity: titleIn,
      trackingPx: 0.8 + (1 - titleIn) * 3.8 + dropPunch * 1.4,
      scaleX: 1 + dropPunch * 0.024,
      scaleY: 1 + dropPunch * 0.024,
      shadow: dark,
    },
  );
  const ruleY = topY + Math.round(height * 0.0635);
  strokeLine(s, padX, ruleY, padX + (width - padX * 2) * ruleDraw, ruleY, 1.5, st.vacuumActive ? warmBlue : brass, 0.92);

  const actDefs: readonly { readonly from: number; readonly to: number; readonly label: string; readonly accent: Rgb }[] = [
    { from: 0, to: 192, label: 'INSIDE THE MOVEMENT', accent: warmBlue },
    { from: 192, to: 480, label: 'HOW POWER FLOWS', accent: brass },
    { from: 480, to: 864, label: 'SLOW MOTION · 1/12X', accent: coral },
    { from: 864, to: 952, label: 'WINDING TENSION', accent: brass },
    { from: 952, to: 960, label: 'HOLDING BREATH', accent: warmBlue },
    { from: 960, to: 1344, label: 'FULL CADENCE', accent: coral },
    { from: 1344, to: 1440, label: 'SETTLING TO REST', accent: warmBlue },
  ];
  for (const act of actDefs) {
    const enterDur = act.from === 952 || act.from === 960 ? 5 : 16;
    const exitDur = act.to === 952 || act.to === 960 ? 3 : 10;
    const win = motionWindow(frame, act.from + (act.from === 0 ? 6 : 0), enterDur, act.to - exitDur, exitDur);
    if (!win.active) continue;
    const pillH = Math.max(20, Math.round(height * 0.0195));
    const pillW = Math.round(width * 0.39);
    const slideX = Math.round(width * 0.075 * win.shift01);
    const px1 = width - padX + slideX;
    const px0 = px1 - pillW;
    const py0 = topY - Math.round(height * 0.0035);
    drawFrostedPlaque(s, {
      x: px0,
      y: py0,
      width: pillW,
      height: pillH,
      fillRgb: panelBg,
      fillOpacity: dark ? 0.82 : 0.88,
      opacity: win.alpha,
      accentBar: { side: 'right', widthPx: 3, color: act.accent, opacity: 0.96 },
    });
    const dotR = Math.max(2.5, Math.round(width * 0.004 * (0.85 + 0.35 * beatP)));
    strokeRing(s, px0 + 12, py0 + Math.round(pillH * 0.5), dotR, dotR, act.accent, (0.65 + 0.35 * beatP) * win.alpha);
    drawTextPro(s, act.label, px1 - 12, py0 + Math.round(pillH * 0.22), Math.round(height * 0.0108), pillW - 38, act.accent, {
      face: 'editorial_mono',
      weight: 'bold',
      align: 'right',
      opacity: win.alpha,
      trackingPx: 0.9 + (1 - win.enter) * 3.0,
      shadow: dark,
    });
  }

  // 3) Clean Per-Act Story Cards synced 1:1 to our 5 silky cinema camera moves (never frantic!).
  const cardY = Math.round(height * 0.138);
  const cardW = Math.round(width * 0.56);

  // Act I (Bars 0..1): Full reveal (left)
  drawFloatingStoryCard(
    s, 'left', padX, cardY, cardW,
    'ACT I · CALIBRE REVEAL', 'SAPPHIRE BRIDGE PEELS', 'EXPOSING 18,000 BEATS PER HOUR',
    brass, ink, brass, panelBg, dark,
    motionWindow(frame, 30, 20, 174, 14),
  );

  // Bar 3 (f282..374): MACRO CLOSE-UP 1 -> Mainspring Barrel & Meshing Power Gears ratcheting to the kick!
  drawFloatingStoryCard(
    s, 'left', padX, cardY, Math.round(width * 0.58),
    'CLOSE-UP · POWER GEARS', 'RATCHETING TO THE BEAT', 'MAINSPRING & TRAIN LOCKED TO KICK',
    brass, ink, brass, panelBg, dark,
    motionWindow(frame, 286, 18, 366, 14),
    0.18 + 0.82 * stemDrive.bass01,
  );

  // Bars 5..7 (f490..754): MACRO CLOSE-UP 2 -> Act III 1/12x Slow-Mo Ruby Escapement + Sapphire Loupe!
  drawFloatingStoryCard(
    s, 'left', padX, cardY, cardW,
    'ACT III · 1/12X MACRO', 'THREE MOVES PER TICK', 'UNLOCK · GENTLE KICK · CRISP LOCK',
    coral, ink, brass, panelBg, dark,
    motionWindow(frame, 492, 20, 744, 14),
  );

  // Bar 9 (f866..950): Winding Tension with live coil bar filling smoothly to Frame 952!
  const windProg = clamp01((frame - 864) / (952 - 864));
  drawFloatingStoryCard(
    s, 'right', width - padX, cardY, Math.round(width * 0.52),
    'ACT IV · STORED ENERGY', 'WINDING MAINSPRING', 'COILING TOWARD IMPULSE DROP',
    brass, ink, brass, panelBg, dark,
    motionWindow(frame, 868, 16, 948, 4),
    windProg,
  );

  // Vacuum Freeze Whisper (Frames 952..959: centered minimalist cinema whisper!)
  if (st.vacuumActive) {
    const vacA = easeOutCubic(clamp01((frame - 952) / 3));
    drawTextPro(s, 'HOLDING BREATH', width * 0.5, Math.round(height * 0.160), Math.round(height * 0.0155), width * 0.72, warmBlue, {
      face: 'editorial_mono',
      weight: 'bold',
      align: 'center',
      opacity: 0.92 * vacA,
      trackingPx: 6.5,
      shadow: dark,
    });
  }

  // Bars 10..11 (f960..1140): DROP 1 & 2 -> Full-Calibre Power Shot (left)
  drawFloatingStoryCard(
    s, 'left', padX, cardY, Math.round(width * 0.58),
    'BAR 10 · FULL CADENCE', 'MASTER IMPULSE LOCK', 'ALL 16 PARTS LOCKED TO THE GROOVE',
    coral, ink, brass, panelBg, dark,
    motionWindow(frame, 960, 12, 1132, 14),
    0.20 + 0.80 * stemDrive.music01,
  );

  // Bar 12 + early Bar 13 (f1160..1280): MACRO CLOSE-UP 3 -> Breathing Blue Hairspring & Ruby Escapement (right)
  drawFloatingStoryCard(
    s, 'right', width - padX, cardY, Math.round(width * 0.58),
    'CLOSE-UP · TOURBILLON HEART', 'BREATHING BLUE HAIRSPRING', 'SWELLING WITH THE SINGING SYNTH',
    warmBlue, ink, brass, panelBg, dark,
    motionWindow(frame, 1160, 18, 1272, 14),
    0.20 + 0.80 * stemDrive.music01,
  );

  drawExplodedCallouts(s, frame, st, mode);
  drawOpticalLoupe(s, frame, st, mode);

  const botIn = easeOutExpo(clamp01((frame - 10) / 24));
  const botSlideY = Math.round((1 - botIn) * height * 0.042);
  const bTop = Math.round(height * 0.858) + botSlideY;
  const bBot = Math.round(height * 0.934) + botSlideY;
  const colW = Math.round((width - padX * 2) / 3);
  drawFrostedPlaque(s, {
    x: padX,
    y: bTop,
    width: width - padX * 2,
    height: bBot - bTop,
    fillRgb: panelBg,
    fillOpacity: 0.90,
    opacity: botIn,
    shadow: dark ? { dx: 4, dy: 5, color: [6, 5, 4], opacity: 0.42 } : false,
    topEdge: { color: st.vacuumActive ? warmBlue : (dropPunch > 0.1 || snare01 > 0.55 ? coral : brass), widthPx: 1.8 + snare01 * 0.9, opacity: 1 },
    bottomEdge: { color: brass, widthPx: 1.2, opacity: 0.7 },
  });

  const paceStr = st.vacuumActive ? 'PAUSED' : st.speedScale < 0.15 ? 'SLOW-MO' : `${(st.rateHz).toFixed(1)} TICKS/S`;
  drawTextPro(s, 'HEARTBEAT', padX + 14, bTop + Math.round(height * 0.011), Math.round(height * 0.0102), colW - 20, brass, {
    face: 'editorial_mono', weight: 'regular', align: 'left', opacity: botIn * 0.9, trackingPx: 1.0, shadow: dark,
  });
  drawTextPro(s, paceStr, padX + 14, bTop + Math.round(height * 0.030), Math.round(height * 0.0185), colW - 20, ink, {
    face: 'editorial_mono', weight: 'bold', align: 'left', opacity: botIn, trackingPx: 0.4, shadow: dark,
  });
  // Live 3-stem audio meter (BASS gold, SYNTH blue, DRUMS coral) dancing directly from real master stems!
  const meterW = Math.floor((colW - 36) / 3);
  const meterY = bBot - 9;
  const stems: readonly (readonly [number, Rgb])[] = [
    [stemDrive.bass01, brass],
    [stemDrive.music01, warmBlue],
    [stemDrive.drums01, coral],
  ];
  stems.forEach(([val, col], idx) => {
    const mx = padX + 14 + idx * (meterW + 4);
    fillRect(s, mx, meterY, mx + meterW, meterY + 3, dark ? [44, 38, 32] : [220, 214, 202], 0.7 * botIn);
    fillRect(s, mx, meterY, mx + Math.round(meterW * (0.12 + 0.88 * val)), meterY + 3, col, 0.92 * botIn);
  });

  const c2x = padX + colW;
  strokeLine(s, c2x, bTop + 10, c2x, bBot - 10, 1, brass, 0.65 * botIn);
  drawTextPro(s, 'EACH TICK', c2x + 14, bTop + Math.round(height * 0.011), Math.round(height * 0.0102), colW - 20, brass, {
    face: 'editorial_mono', weight: 'regular', align: 'left', opacity: botIn * 0.9, trackingPx: 1.0, shadow: dark,
  });
  const phases: readonly { readonly id: p6.TourbillonPhase; readonly label: string }[] = [
    { id: 'unlock', label: 'UNL' },
    { id: 'impulse', label: 'KICK' },
    { id: 'drop_lock', label: 'LOCK' },
  ];
  const pillW = Math.max(24, Math.floor((colW - 32) / 3));
  const pillY = bTop + Math.round(height * 0.031);
  const pillH = Math.max(18, Math.round(height * 0.024));
  phases.forEach((ph, idx) => {
    const px = c2x + 12 + idx * (pillW + 4);
    const active = !st.vacuumActive && st.escapementPhase === ph.id;
    const fill: Rgb = active ? (ph.id === 'impulse' ? coral : warmBlue) : dark ? [38, 33, 28] : [224, 218, 206];
    fillRect(s, px, pillY, px + pillW, pillY + pillH, fill, (active ? 0.96 : 0.78) * botIn);
    if (active) strokeLine(s, px, pillY, px + pillW, pillY, 2.0, [252, 238, 210], 0.9 * botIn);
    drawTextPro(s, ph.label, px + pillW * 0.5, pillY + Math.round(pillH * 0.24), Math.round(height * 0.010), pillW - 4, active ? [247, 243, 234] : ink, {
      face: 'editorial_mono', weight: 'bold', align: 'center', opacity: botIn, trackingPx: 0.6,
    });
  });

  const c3x = padX + colW * 2;
  strokeLine(s, c3x, bTop + 10, c3x, bBot - 10, 1, brass, 0.65 * botIn);
  const scaleStr = st.vacuumActive ? 'STILL' : st.speedScale < 0.15 ? '1/12X MACRO' : st.speedScale < 0.95 ? `${st.speedScale.toFixed(2)}X` : 'REAL TIME';
  drawTextPro(s, 'TIME SCALE', c3x + 14, bTop + Math.round(height * 0.011), Math.round(height * 0.0102), colW - 20, brass, {
    face: 'editorial_mono', weight: 'regular', align: 'left', opacity: botIn * 0.9, trackingPx: 1.0, shadow: dark,
  });
  drawTextPro(s, scaleStr, c3x + 14, bTop + Math.round(height * 0.030), Math.round(height * 0.018), colW - 20, st.speedScale < 0.2 ? coral : ink, {
    face: 'editorial_mono', weight: 'bold', align: 'left', opacity: botIn, trackingPx: 0.4, shadow: dark,
  });

  if (frame >= TOURBILLON_TIMELINE.colophonStartFrame) {
    const colIn = easeOutExpo(clamp01((frame - TOURBILLON_TIMELINE.colophonStartFrame) / 36));
    const colSlide = Math.round((1 - colIn) * height * 0.026);
    const colWBox = Math.round(width * 0.62);
    const colHBox = Math.round(height * 0.056);
    const cx0 = Math.round((width - colWBox) * 0.5);
    const cy = Math.round(height * 0.772) + colSlide;
    const halfExpand = Math.round(colWBox * 0.5 * colIn);
    drawFrostedPlaque(s, {
      x: cx0,
      y: cy,
      width: colWBox,
      height: colHBox,
      fillRgb: panelBg,
      fillOpacity: 0.90,
      opacity: colIn,
      shadow: dark ? { dx: 4, dy: 5, color: [6, 5, 4], opacity: 0.45 } : false,
      topEdge: { color: brass, widthPx: 1.8, opacity: 1, halfSpanPx: halfExpand, centerX: width * 0.5 },
      bottomEdge: { color: brass, widthPx: 1.0, opacity: 0.5, halfSpanPx: halfExpand, centerX: width * 0.5 },
    });
    drawTextPro(s, 'SAKUGRA ATELIER · CALIBRE I', width * 0.5, cy + Math.round(height * 0.012), Math.round(height * 0.0135), colWBox - 24, ink, {
      face: 'grotesk_display', weight: 'bold', align: 'center', opacity: colIn, trackingPx: 1.4 + (1 - colIn) * 4.0, shadow: dark,
    });
    drawTextPro(s, 'HAND-CODED · ZERO-AI · DETERMINISTIC', width * 0.5, cy + Math.round(height * 0.034), Math.round(height * 0.0096), colWBox - 24, brass, {
      face: 'editorial_mono', weight: 'bold', align: 'center', opacity: colIn * 0.92, trackingPx: 1.6, shadow: dark,
    });
  }

  return rgba;
}

type PhotoPlate = Extract<DecodedPlateSource, { kind: 'photo_plate' }>;
type VideoPlate = Extract<DecodedPlateSource, { kind: 'video_plate' }>;

export function tourbillonBeatPlateSources(
  mode: TourbillonTakeMode,
  width: number = TOURBILLON_SIZE.width,
  height: number = TOURBILLON_SIZE.height,
  envelopes?: AudioEnvelopesMap,
) {
  const base = {
    width,
    height,
    ai_generated_pixels: 0,
    worldWidth: FRAME_HEIGHT * (width / height),
    worldHeight: FRAME_HEIGHT,
    filter: 'nearest',
  } as const;
  const video = (id: PlateId, render: (frame: number) => Uint8Array): VideoPlate => ({
    ...base,
    kind: 'video_plate',
    inputSha256: plateDigest(id, mode),
    frameAt: (frame) => (Number.isInteger(frame) && frame >= 0 && frame < durationFrames ? render(frame) : undefined),
  });
  const backdrop_plate: PhotoPlate = {
    ...base,
    kind: 'photo_plate',
    inputSha256: plateDigest('backdrop_plate', mode),
    rgba: renderBackdropRgba(width, height, mode),
  };
  return {
    backdrop_plate,
    material_underpainting: video('material_underpainting', (frame) => renderMaterialUnderpaintingRgba(width, height, frame, mode, envelopes)),
    cutaway_particles: video('cutaway_particles', (frame) => renderCutawayParticlesRgba(width, height, frame, TRIGGERS)),
    horology_overlays: video('horology_overlays', (frame) => renderHorologyOverlayRgba(width, height, frame, mode, envelopes)),
  };
}

function plateLayer(id: PlateId, mode: TourbillonTakeMode, zIndex: number, depth: number): StageLayerSpec {
  const plate = { path: PLATE_PATHS[id], inputSha256: plateDigest(id, mode), ai_generated_pixels: 0, keyMode: 'none' } as const;
  const base = { id, zIndex, transform: screenPlane(depth) };
  return id === 'backdrop_plate'
    ? { ...base, kind: 'photo_plate', plate }
    : { ...base, kind: 'video_plate', plate: { ...plate, fps, startFrame: 0 } };
}

export function buildTourbillonBeatFilmDoc(opts?: { mode?: TourbillonTakeMode }): FilmDoc {
  const mode = opts?.mode ?? 'take_a_chiaroscuro';
  const hero = HERO_CARTRIDGE[mode];
  const shots: FilmShot[] = SHOT_LIST.map(({ id, from, to }, i) => {
    const perspectiveCamera = structuredClone(CAMERAS[i]);
    const { position, target, fovDeg } = perspectiveCamera;
    return {
      id,
      fromFrame: from,
      toFrame: to,
      cartridgeId: hero,
      transition: 'HARD_CUT',
      perspectiveCamera,
      camera: {
        id: 'tourbillon_camera',
        name: 'Calibre I horological stage camera',
        position,
        target,
        fov: fovDeg,
        handheldShake: 0,
        rollDeg: 0,
      },
    };
  });

  const peel = Array.from({ length: durationFrames }, (_, frame) => evalTourbillonKinematics(frame).bridgePeel01);
  const layers: StageLayerSpec[] = [
    plateLayer('backdrop_plate', mode, 0, 10),
    plateLayer('material_underpainting', mode, 1, 5.22),
    {
      id: 'tourbillon_internals',
      kind: 'mesh_cartridge',
      zIndex: 2,
      cartridgeId: hero,
      subject: { kind: 'vault_cast', castRef: INTERNALS },
      blendMode: mode === 'take_a_chiaroscuro' ? 'SoftLight' : 'Multiply',
      transform: { position: [0, 0, 0], opacity: mode === 'take_a_chiaroscuro' ? 0.15 : 0.62 },
    },
    {
      id: 'tourbillon_bridge_shell',
      kind: 'mesh_cartridge',
      zIndex: 3,
      cartridgeId: 'technical_xray_4pass',
      subject: { kind: 'vault_cast', castRef: BRIDGE },
      transform: {
        position: [0, 0, 0],
        tracks: {
          'position.z': peel.map((v, frame) => ({ frame, value: 0.65 * v })),
          'rotationDeg.y': peel.map((v, frame) => ({ frame, value: -18 * v })),
          opacity: peel.map((v, frame) => ({ frame, value: Math.max(0.08, 0.88 - 0.78 * v) })),
        },
      },
    },
    plateLayer('cutaway_particles', mode, 4, 1.15),
    plateLayer('horology_overlays', mode, 5, 1.0),
  ];

  const [tickHit, windHit, subHit] = foleyPull.vault_hits;
  const doc: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: {
      slug: `tourbillon-calibre-1-${mode.replaceAll('_', '-')}`,
      title: 'CALIBRE I · SWISS LEVER TOURBILLON',
      fps,
      aspect: '9:16',
      durationFrames,
      bpm: TOURBILLON_TIMELINE.bpm,
    },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    output: { ...TOURBILLON_SIZE, fps },
    lanes: {
      model: { castRefs: [INTERNALS, BRIDGE], propRefs: [] },
      surface: {},
      light: LIGHT_RIG,
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: {
        foleyCues: [
          ...TOURBILLON_PHASE_EVENTS
            .filter((e) => e.phase === 'impulse' || e.phase === 'master_lock')
            .map((e) => ({ id: `esc-imp-${e.frame}-${e.beatIndex}`, frame: e.frame, cueRef: tickHit.assetId })),
          { id: 'crown-wind-riser', frame: TOURBILLON_TIMELINE.riserStartFrame, cueRef: windHit.assetId },
          { id: 'master-lock-sub', frame: climaxFrame, cueRef: subHit.assetId },
        ].sort((a, b) => a.frame - b.frame),
        duckHitPoints: [climaxFrame],
        impactHitPoints: [climaxFrame],
      },
      stage: {
        layers,
        signalDrivers: [
          { id: 'esc-optic-pulse', sourceLayerId: TOURBILLON_AUDIO.escapement, channel: 'audio_transient', targetLayerId: 'tourbillon_internals', targetParam: 'optic_pulse', gain: 0.035 },
          { id: 'lock-optic-pulse', sourceLayerId: TOURBILLON_AUDIO.impulseLock, channel: 'audio_transient', targetLayerId: 'tourbillon_internals', targetParam: 'optic_pulse', gain: 0.08 },
        ],
      },
    },
  };
  assertValid(FilmDoc, doc);
  return doc;
}
