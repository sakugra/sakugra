import {
  clamp01, cos, sin, smoothstep,
  type FilmDoc, type Vec3,
} from '@sakugra/contracts';
import { p6 } from '@sakugra/asset-vault';
import {
  drawFrostedPlaque, drawKineticCallout, evaluateLightRigAtFrame, measureDeterministicText,
  renderDeterministicText, type RgbaSurface,
} from '@sakugra/pixel-renderer';
import {
  evalTourbillonCamera,
  shadeTourbillonMaterials,
  tourbillonZoomFraming,
} from './tourbillonVaultSource.ts';

export type TourbillonTakeMode = 'take_a_chiaroscuro' | 'take_b_copperplate';
export const TOURBILLON_SIZE = { width: 1080, height: 1920 } as const;
export const TOURBILLON_DISTANCE = 5.2;

const {
  TOURBILLON_GEOM,
  TOURBILLON_TIMELINE,
  evalTourbillonKinematics,
  rasterizeTourbillonGbuffer,
  tourbillonEscapementContactPoint,
} = p6;
const { climaxFrame } = TOURBILLON_TIMELINE;

type Rgb = readonly [number, number, number];

export function blendPx(s: RgbaSurface, x: number, y: number, c: Rgb, a = 1): void {
  const xi = Math.round(x), yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= s.width || yi >= s.height || a <= 0) return;
  const o = (yi * s.width + xi) * 4;
  const alpha = clamp01(a);
  s.rgba[o] = Math.round(s.rgba[o] * (1 - alpha) + c[0] * alpha);
  s.rgba[o + 1] = Math.round(s.rgba[o + 1] * (1 - alpha) + c[1] * alpha);
  s.rgba[o + 2] = Math.round(s.rgba[o + 2] * (1 - alpha) + c[2] * alpha);
  s.rgba[o + 3] = Math.max(s.rgba[o + 3], Math.round(255 * alpha));
}

export function fillRect(s: RgbaSurface, x0: number, y0: number, x1: number, y1: number, c: Rgb, a = 1): void {
  const l = Math.max(0, Math.floor(Math.min(x0, x1))), r = Math.min(s.width - 1, Math.ceil(Math.max(x0, x1)));
  const t = Math.max(0, Math.floor(Math.min(y0, y1))), b = Math.min(s.height - 1, Math.ceil(Math.max(y0, y1)));
  for (let y = t; y <= b; y++) for (let x = l; x <= r; x++) blendPx(s, x, y, c, a);
}

export function strokeLine(s: RgbaSurface, x0: number, y0: number, x1: number, y1: number, widthPx: number, c: Rgb, a = 1): void {
  const dx = x1 - x0, dy = y1 - y0;
  const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * 1.5));
  const r = Math.max(0, Math.floor((widthPx - 1) * 0.5));
  for (let i = 0; i <= steps; i++) {
    const px = x0 + (dx * i) / steps, py = y0 + (dy * i) / steps;
    for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) blendPx(s, px + ox, py + oy, c, a);
  }
}

export function strokeRing(s: RgbaSurface, cx: number, cy: number, radius: number, widthPx: number, c: Rgb, a = 1): void {
  const hw = Math.max(0.65, widthPx * 0.5);
  const rOut = radius + hw, rIn = Math.max(0, radius - hw);
  const l = Math.max(0, Math.floor(cx - rOut - 1)), r = Math.min(s.width - 1, Math.ceil(cx + rOut + 1));
  const t = Math.max(0, Math.floor(cy - rOut - 1)), b = Math.min(s.height - 1, Math.ceil(cy + rOut + 1));
  for (let y = t; y <= b; y++) {
    const dy = y - cy;
    for (let x = l; x <= r; x++) {
      const d = Math.hypot(x - cx, dy);
      if (d >= rIn && d <= rOut) blendPx(s, x, y, c, a);
    }
  }
}

export function cameraAnglesAt(frame: number) {
  const pose = evalTourbillonCamera(frame);
  return { yaw: pose.yaw, pitch: pose.pitch, distance: TOURBILLON_DISTANCE, pose };
}

/** Project a 3D calibre point onto normalized [0..1] screen coordinates matching `tourbillonZoomFraming`. */
export function projectCalibrePoint(frame: number, [x, y, z]: Vec3, width: number, height: number): { x01: number; y01: number } {
  const pose = evalTourbillonCamera(frame);
  const { cameraWidth, targetOffset } = tourbillonZoomFraming(pose, width, height);
  const sy = sin(pose.yaw), cy = cos(pose.yaw), sp = sin(pose.pitch), cp = cos(pose.pitch);
  const right: Vec3 = [cy, 0, -sy];
  const up: Vec3 = [-sy * sp, cp, -cy * sp];
  const dot = (axis: Vec3) => (x - targetOffset[0]) * axis[0] + (y - targetOffset[1]) * axis[1] + (z - targetOffset[2]) * axis[2];
  return {
    x01: 0.5 + dot(right) / cameraWidth,
    y01: 0.5 - dot(up) / (cameraWidth / (width / height)),
  };
}

/** Dramatic 3-point horological workshop lighting (raking warm brass key, slate fill, crisp steel rim). */
function buildHorologyLights(): NonNullable<FilmDoc['lanes']['light']> {
  return {
    key: [
      { frame: 0, position: [-2.4, 2.5, 2.2], colorHex: 'F6D49B', intensity: 1.05 },
      { frame: 360, position: [-2.1, 2.7, 2.4], colorHex: 'F8DCAA', intensity: 1.18 },
      { frame: 672, position: [-1.8, 2.4, 2.6], colorHex: 'FCE4BC', intensity: 1.24 },
      { frame: 955, position: [-2.6, 2.1, 1.7], colorHex: 'B8C6E4', intensity: 0.45 }, // vacuum hush (952..959)
      { frame: 960, position: [-1.7, 2.5, 2.8], colorHex: 'FFF0D4', intensity: 1.48 }, // master impulse flash (Bar 10 drop)
      { frame: 1152, position: [-2.0, 2.5, 2.4], colorHex: 'F8DCAA', intensity: 1.22 },
      { frame: 1439, position: [-2.4, 2.3, 2.0], colorHex: 'EBD0A4', intensity: 0.88 },
    ],
    fill: [
      { frame: 0, position: [2.8, -0.4, 1.8], colorHex: '5E769C', intensity: 0.24 },
      { frame: 955, position: [2.8, -0.4, 1.8], colorHex: '4C6082', intensity: 0.14 },
      { frame: 960, position: [2.8, -0.2, 2.0], colorHex: '88A4CC', intensity: 0.36 },
      { frame: 1439, position: [2.8, -0.4, 1.8], colorHex: '5E769C', intensity: 0.22 },
    ],
    rim: [
      { frame: 0, position: [1.5, 2.2, -2.6], colorHex: 'DCE8FA', intensity: 2.2 },
      { frame: 955, position: [1.5, 2.2, -2.6], colorHex: 'B8CCE8', intensity: 1.1 },
      { frame: 960, position: [1.2, 2.4, -2.4], colorHex: 'FFF4E0', intensity: 3.1 },
      { frame: 1439, position: [1.5, 2.2, -2.6], colorHex: 'DCE8FA', intensity: 1.8 },
    ],
  };
}

export const TOURBILLON_LIGHT_RIG = buildHorologyLights();

const rgbHex = (c: Rgb): string => c.map((v) => v.toString(16).padStart(2, '0')).join('');

export const easeOutExpo = (t: number): number => {
  const x = clamp01(t);
  return x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
};
export const easeOutCubic = (t: number): number => {
  const x = 1 - clamp01(t);
  return 1 - x * x * x;
};
const easeInCubic = (t: number): number => {
  const x = clamp01(t);
  return x * x * x;
};
const easeOutBack = (t: number, s = 1.45): number => {
  const x = clamp01(t) - 1;
  return 1 + (s + 1) * x * x * x + s * x * x;
};

/** Snappy enter/exit motion window returning alpha [0..1] and directional slide offset [-1..+1]. */
export function motionWindow(frame: number, enterStart: number, enterDur: number, exitStart: number, exitDur: number) {
  if (frame < enterStart || frame >= exitStart + exitDur) {
    return { active: false, alpha: 0, enter: 0, exit: 1, shift01: 1 };
  }
  const eRaw = clamp01((frame - enterStart) / Math.max(1, enterDur));
  const xRaw = frame > exitStart ? clamp01((frame - exitStart) / Math.max(1, exitDur)) : 0;
  const enter = easeOutExpo(eRaw);
  const exit = easeInCubic(xRaw);
  const alpha = clamp01(Math.min(easeOutCubic(eRaw * 1.25), 1 - exit));
  // shift01: 1 -> 0 on enter, 0 -> -1 on exit
  const shift01 = (1 - enter) - exit;
  return { active: alpha > 0.01, alpha, enter, exit, shift01 };
}

/** 150 BPM quarter-note beat pulse (24 frames/beat): sharp attack, silky exponential decay. */
export function beatPulse150(frame: number, st: p6.TourbillonKinematicsState): number {
  if (st.vacuumActive) return 0;
  const beatPos = (frame % 24) / 24;
  return Math.pow(1 - beatPos, 3.2);
}

interface TextProOpts {
  readonly face?: 'editorial_mono' | 'grotesk_display' | 'condensed_poster';
  readonly weight?: 'light' | 'regular' | 'bold';
  readonly align?: 'left' | 'center' | 'right';
  readonly opacity?: number;
  readonly trackingPx?: number;
  readonly shadow?: boolean;
  readonly scaleX?: number;
  readonly scaleY?: number;
}

export function drawTextPro(
  s: RgbaSurface,
  text: string,
  x: number,
  y: number,
  sizePx: number,
  maxW: number,
  color: Rgb,
  opts: TextProOpts = {},
): number {
  const opacity = clamp01(opts.opacity ?? 1);
  if (opacity <= 0.01) return 0;
  const face = opts.face ?? 'editorial_mono';
  const weight = opts.weight ?? 'bold';
  const align = opts.align ?? 'left';
  const trackingPx = opts.trackingPx ?? 0;
  const scaleX = opts.scaleX ?? 1;
  const scaleY = opts.scaleY ?? 1;
  const style = { face, weight, sizePx, trackingPx, kerning: true, scaleX, scaleY };
  const measured = measureDeterministicText(text, style).width;
  const sz = measured > maxW && measured > 0 ? (sizePx * maxW) / measured : sizePx;
  const finalW = Math.min(measured, maxW);
  if (opts.shadow) {
    const shOff = Math.max(1.5, sz * 0.065);
    renderDeterministicText(s.rgba, s.width, s.height, text, {
      ...style,
      sizePx: sz,
      x: x + shOff,
      y: y + shOff * 1.15,
      align,
      colorHex: '080604',
      opacity: opacity * 0.62,
    });
  }
  renderDeterministicText(s.rgba, s.width, s.height, text, {
    ...style,
    sizePx: sz,
    x,
    y,
    align,
    colorHex: rgbHex(color),
    opacity,
  });
  return finalW;
}

/** High-craft editorial floating card with frosted glass fill, crisp leading accent bar, and animated tracking. */
export function drawFloatingStoryCard(
  s: RgbaSurface,
  side: 'left' | 'right',
  anchorX: number,
  y: number,
  cardW: number,
  eyebrow: string,
  headline: string,
  subline: string,
  accent: Rgb,
  ink: Rgb,
  brass: Rgb,
  panelBg: Rgb,
  dark: boolean,
  win: ReturnType<typeof motionWindow>,
  progress01?: number,
): void {
  if (!win.active) return;
  const { width: W, height: H } = s;
  const slidePx = Math.round(W * 0.085 * win.shift01) * (side === 'left' ? -1 : 1);
  const x0 = side === 'left' ? anchorX + slidePx : anchorX - cardW + slidePx;
  const cardH = Math.round(H * (subline ? 0.074 : 0.056));
  const a = win.alpha;

  const barW = Math.max(3, Math.round(W * 0.0045));
  drawFrostedPlaque(s, {
    x: x0,
    y,
    width: cardW,
    height: cardH,
    fillRgb: panelBg,
    fillOpacity: dark ? 0.86 : 0.92,
    opacity: a,
    shadow: dark ? { dx: 4, dy: 6, color: [6, 5, 4], opacity: 0.42 } : false,
    topEdge: { color: dark ? [246, 224, 182] : brass, widthPx: 1.2, opacity: dark ? 0.34 : 0.55 },
    bottomEdge: { color: brass, widthPx: 1.0, opacity: 0.28 },
    accentBar: { side, widthPx: barW, color: accent, opacity: 0.96 },
  });

  const pad = Math.round(W * 0.020);
  const tx = side === 'left' ? x0 + pad + barW : x0 + cardW - pad - barW;
  const textMaxW = cardW - pad * 2 - barW;
  const trackAnim = (1 - win.enter) * 4.5;

  drawTextPro(s, eyebrow, tx, y + Math.round(H * 0.010), Math.round(H * 0.010), textMaxW, accent, {
    face: 'editorial_mono',
    weight: 'bold',
    align: side,
    opacity: a * 0.95,
    trackingPx: 1.2 + trackAnim * 0.6,
    shadow: dark,
  });
  drawTextPro(s, headline, tx, y + Math.round(H * 0.0255), Math.round(H * 0.0175), textMaxW, ink, {
    face: 'grotesk_display',
    weight: 'bold',
    align: side,
    opacity: a,
    trackingPx: 0.5 + trackAnim,
    shadow: dark,
  });
  if (subline) {
    drawTextPro(s, subline, tx, y + Math.round(H * 0.049), Math.round(H * 0.0098), textMaxW, brass, {
      face: 'editorial_mono',
      weight: 'regular',
      align: side,
      opacity: a * 0.88,
      trackingPx: 0.9 + trackAnim * 0.3,
      shadow: dark,
    });
  }
  if (progress01 !== undefined) {
    const pY = y + cardH - 3;
    const pLen = Math.round(cardW * clamp01(progress01));
    if (side === 'left') fillRect(s, x0, pY, x0 + pLen, y + cardH, accent, 0.9 * a);
    else fillRect(s, x0 + cardW - pLen, pY, x0 + cardW, y + cardH, accent, 0.9 * a);
  }
}

/** Draw the Act III circular 3.2x optical watchmaker's loupe tracking the ruby pallet fork & club-tooth escape wheel. */
export function drawOpticalLoupe(
  s: RgbaSurface,
  frame: number,
  st: p6.TourbillonKinematicsState,
  mode: TourbillonTakeMode,
): void {
  const alpha = clamp01(st.loupeOpacity01);
  if (alpha <= 0.01) return;

  const { width: W, height: H } = s;
  const dark = mode === 'take_a_chiaroscuro';
  const slide01 = 1 - easeOutCubic(alpha);
  const rLoupe = Math.round(Math.min(W, H) * 0.215 * (0.90 + 0.10 * easeOutCubic(alpha)));
  const lcx = Math.round(W * 0.72 + W * 0.055 * slide01);
  const lcy = Math.round(H * 0.67 + H * 0.030 * slide01);
  const dim = rLoupe * 2 + 4;

  // Rasterize a 3.2x magnified G-buffer centered rock-steady between pallet pivot & escape wheel center (zero ruby-flip jumping!).
  const contact = tourbillonEscapementContactPoint(st);
  const focus: Vec3 = [
    (contact.palletPivotWorld[0] + contact.escapeCenterWorld[0]) * 0.5,
    (contact.palletPivotWorld[1] + contact.escapeCenterWorld[1]) * 0.5,
    (contact.palletPivotWorld[2] + contact.escapeCenterWorld[2]) * 0.5,
  ];
  const { yaw, pitch } = cameraAnglesAt(frame);
  const macroG = rasterizeTourbillonGbuffer(dim, dim, st, {
    layer: 'internals',
    yawRad: yaw * 0.35,
    pitchRad: pitch * 0.35,
    cameraWidth: 0.52,
    targetOffset: focus,
  });
  const rig = evaluateLightRigAtFrame(TOURBILLON_LIGHT_RIG, frame);
  const macroRgba = shadeTourbillonMaterials(macroG, rig, frame, st.rubyFlash01, mode);

  // Leader line from actual 3D contact point on the watch to the circular loupe bezel.
  const proj = projectCalibrePoint(frame, contact.world, W, H);
  const sx = Math.round(proj.x01 * W);
  const sy = Math.round(proj.y01 * H);
  const coral: Rgb = [224, 92, 66];
  const brass: Rgb = dark ? [222, 182, 104] : [132, 92, 34];
  const ink: Rgb = dark ? [246, 239, 226] : [20, 19, 17];
  const bgFill: Rgb = dark ? [20, 17, 14] : [242, 236, 224];

  const ringPulse = 1 + 0.16 * st.rubyFlash01;
  strokeRing(s, sx, sy, Math.max(8, Math.round(W * 0.018 * ringPulse)), 2, coral, alpha);
  const dx = lcx - sx, dy = lcy - sy;
  const dist = Math.hypot(dx, dy) || 1;
  const ex = Math.round(lcx - (dx / dist) * (rLoupe + 4));
  const ey = Math.round(lcy - (dy / dist) * (rLoupe + 4));
  strokeLine(s, sx, sy, sx + (ex - sx) * easeOutExpo(alpha), sy + (ey - sy) * easeOutExpo(alpha), Math.max(1.5, W * 0.0022), brass, alpha);

  // Composite magnified horological interior strictly inside the circular optical sapphire lens.
  const r2 = rLoupe * rLoupe;
  const x0 = Math.max(0, lcx - rLoupe);
  const x1 = Math.min(W - 1, lcx + rLoupe);
  const y0 = Math.max(0, lcy - rLoupe);
  const y1 = Math.min(H - 1, lcy + rLoupe);
  for (let y = y0; y <= y1; y++) {
    const ly = y - lcy;
    const my = Math.min(dim - 1, Math.max(0, ly + rLoupe + 2));
    for (let x = x0; x <= x1; x++) {
      const lx = x - lcx;
      const d2 = lx * lx + ly * ly;
      if (d2 > r2) continue;
      const mx = Math.min(dim - 1, Math.max(0, lx + rLoupe + 2));
      const mo = (my * dim + mx) * 4;
      const so = (y * W + x) * 4;
      const nxL = lx / rLoupe;
      const nyL = ly / rLoupe;
      const edge01 = Math.sqrt(d2) / rLoupe;
      const domeVignette = edge01 > 0.76 ? ((edge01 - 0.76) / 0.24) ** 2 : 0;
      const glassArc = clamp01(1 - Math.abs(edge01 - 0.78) * 7.5) * clamp01((-nxL * 0.72 - nyL * 0.69) - 0.25);
      const hasMesh = macroRgba[mo + 3] > 0;
      const sr = hasMesh ? macroRgba[mo] : bgFill[0];
      const sg = hasMesh ? macroRgba[mo + 1] : bgFill[1];
      const sb = hasMesh ? macroRgba[mo + 2] : bgFill[2];
      const vMul = 1 - domeVignette * (dark ? 0.26 : 0.10);
      const glint = glassArc * (dark ? 78 : 42);
      const fr = Math.max(0, Math.min(255, Math.round(sr * vMul + glint * 1.04)));
      const fg = Math.max(0, Math.min(255, Math.round(sg * vMul + glint * 0.96)));
      const fb = Math.max(0, Math.min(255, Math.round(sb * vMul + glint * 0.86)));
      const a = alpha;
      s.rgba[so] = Math.round(s.rgba[so] * (1 - a) + fr * a);
      s.rgba[so + 1] = Math.round(s.rgba[so + 1] * (1 - a) + fg * a);
      s.rgba[so + 2] = Math.round(s.rgba[so + 2] * (1 - a) + fb * a);
      s.rgba[so + 3] = Math.max(s.rgba[so + 3], Math.round(255 * a));
    }
  }

  // Turned champagne-brass & warm satin steel loupe bezel (refined, approachable craft).
  strokeRing(s, lcx, lcy, rLoupe + 3, Math.max(4, Math.round(W * 0.0065)), brass, alpha);
  strokeRing(s, lcx, lcy, rLoupe - 3, 1.5, dark ? [246, 232, 202] : [90, 72, 46], alpha);

  // Kinetic phase badge under the loupe with snappy vertical kick on active ruby transitions!
  const phaseLabel =
    st.escapementPhase === 'unlock' ? '1. RUBY UNLOCKS'
      : st.escapementPhase === 'impulse' ? '2. GENTLE KICK'
        : st.escapementPhase === 'drop_lock' ? '3. CRISP LOCK'
          : 'FREE SWING';
  const kickLift = Math.round(st.rubyFlash01 * 5);
  const badgeW = Math.round(rLoupe * 1.62);
  const badgeH = Math.max(26, Math.round(H * 0.028));
  const bx0 = lcx - Math.round(badgeW * 0.5);
  const by0 = lcy + rLoupe - Math.round(badgeH * 0.52) - kickLift;
  const isAccent = st.escapementPhase === 'impulse' || st.escapementPhase === 'unlock';
  drawFrostedPlaque(s, {
    x: bx0,
    y: by0,
    width: badgeW,
    height: badgeH,
    fillRgb: dark ? [24, 20, 17] : [247, 243, 234],
    fillOpacity: 0.94,
    opacity: alpha,
    shadow: dark ? { dx: 3, dy: 4, color: [6, 5, 4], opacity: 0.45 } : false,
    topEdge: { color: st.escapementPhase === 'impulse' ? coral : brass, widthPx: 2.2, opacity: 1 },
    bottomEdge: { color: brass, widthPx: 1.2, opacity: 0.55 },
  });
  drawTextPro(s, phaseLabel, lcx, by0 + Math.round(badgeH * 0.24), Math.max(11, Math.round(H * 0.0132)), badgeW - 14, isAccent ? (st.escapementPhase === 'impulse' ? coral : [252, 214, 146]) : ink, {
    face: 'editorial_mono',
    weight: 'bold',
    align: 'center',
    opacity: alpha,
    trackingPx: 1.0,
    shadow: dark,
  });

  // Sleek top loupe tag gliding into place above the bezel.
  const topTagW = Math.round(rLoupe * 1.50);
  const topTagH = Math.max(22, Math.round(H * 0.022));
  const tx0 = lcx - Math.round(topTagW * 0.5);
  const ty0 = lcy - rLoupe - topTagH - 8 - Math.round(14 * slide01);
  drawFrostedPlaque(s, {
    x: tx0,
    y: ty0,
    width: topTagW,
    height: topTagH,
    fillRgb: dark ? [24, 20, 17] : [247, 243, 234],
    fillOpacity: 0.92,
    opacity: alpha,
    shadow: dark ? { dx: 2, dy: 3, color: [6, 5, 4], opacity: 0.4 } : false,
    topEdge: { color: brass, widthPx: 1.5, opacity: 1 },
    bottomEdge: { color: brass, widthPx: 1.0, opacity: 0.45 },
  });
  drawTextPro(s, 'CLOSE-UP LOUPE · 1/12X', lcx, ty0 + Math.round(topTagH * 0.22), Math.max(10, Math.round(H * 0.011)), topTagW - 12, brass, {
    face: 'editorial_mono',
    weight: 'bold',
    align: 'center',
    opacity: alpha,
    trackingPx: 1.1,
    shadow: dark,
  });
}

/** Draw Act II staggered kinetic drafting leader lines & floating glass callout tabs (domino-synced to 150 BPM). */
export function drawExplodedCallouts(
  s: RgbaSurface,
  frame: number,
  st: p6.TourbillonKinematicsState,
  mode: TourbillonTakeMode,
): void {
  const actAlpha = smoothstep(0.18, 0.72, st.explode01);
  if (actAlpha <= 0.01) return;
  const { width: W, height: H } = s;
  const dark = mode === 'take_a_chiaroscuro';
  const rule: Rgb = dark ? [218, 178, 96] : [30, 63, 115];
  const textCol: Rgb = dark ? [247, 243, 234] : [20, 19, 17];
  const panelBg: Rgb = dark ? [24, 20, 17] : [246, 241, 231];
  const vermilion: Rgb = [224, 78, 52];
  const e = st.explode01;

  const strata: readonly { readonly num: string; readonly label: string; readonly p: Vec3; readonly side: 'left' | 'right'; readonly yFrac: number; readonly staggerFrames: number }[] = [
    { num: '01', label: 'COILED MAINSPRING', p: [TOURBILLON_GEOM.barrelCenter[0], TOURBILLON_GEOM.barrelCenter[1], TOURBILLON_GEOM.strataZ.barrel + TOURBILLON_GEOM.explodeDeltaZ.barrel * e], side: 'left', yFrac: 0.205, staggerFrames: 0 },
    { num: '02', label: 'POWER GEARS', p: [TOURBILLON_GEOM.thirdWheelCenter[0], TOURBILLON_GEOM.thirdWheelCenter[1], TOURBILLON_GEOM.strataZ.goingTrain + TOURBILLON_GEOM.explodeDeltaZ.goingTrain * e], side: 'right', yFrac: 0.205, staggerFrames: 12 },
    { num: '03', label: 'SPINNING CAGE', p: [-0.28, TOURBILLON_GEOM.cageCenter[1] - 0.34, TOURBILLON_GEOM.strataZ.tourbillonCage + TOURBILLON_GEOM.explodeDeltaZ.tourbillonCage * e], side: 'left', yFrac: 0.735, staggerFrames: 24 },
    { num: '04', label: 'BREATHING HAIRSPRING', p: [0.18, TOURBILLON_GEOM.cageCenter[1] + 0.14, TOURBILLON_GEOM.strataZ.balanceHairspring + TOURBILLON_GEOM.explodeDeltaZ.balanceHairspring * e], side: 'right', yFrac: 0.765, staggerFrames: 36 },
  ];

  const fontSz = Math.max(10, Math.round(H * 0.0118));
  const pillH = Math.max(24, Math.round(H * 0.028));
  const pillW = Math.round(W * 0.405);

  for (const item of strata) {
    // Domino in cleanly on Bar 2 wide exploded showcase (f198..284), whipping out cleanly before Bar 3's macro zoom!
    const enterStart = 198 + item.staggerFrames;
    const exitStart = 272 + Math.round(item.staggerFrames * 0.2);
    const win = motionWindow(frame, enterStart, 18, exitStart, 14);
    const a = win.alpha * actAlpha;
    if (a <= 0.01) continue;

    const proj = projectCalibrePoint(frame, item.p, W, H);
    const sx = Math.round(proj.x01 * W);
    const sy = Math.round(proj.y01 * H);
    const marginX = item.side === 'left' ? Math.round(W * 0.055) : Math.round(W * 0.945);
    const ly = Math.round(H * item.yFrac);
    const elbowX = item.side === 'left' ? Math.round(W * 0.28) : Math.round(W * 0.72);

    const ringPop = easeOutBack(clamp01((frame - enterStart) / 14));
    const drawP = easeOutExpo(clamp01((frame - enterStart) / 18));
    const slidePx = Math.round(W * 0.075 * win.shift01) * (item.side === 'left' ? -1 : 1);
    drawKineticCallout(s, {
      targetX: sx,
      targetY: sy,
      elbowX,
      marginX,
      labelY: ly,
      side: item.side,
      plaqueWidth: pillW,
      plaqueHeight: pillH,
      slidePx,
      opacity: a,
      segment1Progress: clamp01(drawP * 1.6),
      segment2Progress: clamp01((drawP - 0.35) / 0.65),
      ringRadiusPx: Math.max(4, Math.round(W * 0.0068 * ringPop)),
      ringWidthPx: 1.8,
      ringColor: vermilion,
      lineColor: rule,
      lineWidthPx: 1.4,
      lineOpacity: 0.92,
      plaque: {
        fillRgb: panelBg,
        fillOpacity: dark ? 0.84 : 0.90,
        shadow: dark ? { dx: 3, dy: 4, color: [6, 5, 4], opacity: 0.38 } : false,
        topEdge: { color: dark ? [246, 224, 182] : rule, widthPx: 1.0, opacity: 0.32 },
        accentBar: { side: item.side, widthPx: 3, color: vermilion, opacity: 0.95 },
      },
      label: {
        text: `${item.num} ${item.label}`,
        sizePx: fontSz,
        color: textCol,
        padX: 12,
        maxWidthPx: pillW - 22,
        yOffsetPx: Math.round(pillH * 0.26),
        trackingPx: 0.9 + (1 - win.enter) * 3.5,
        shadow: dark,
        face: 'editorial_mono',
        weight: 'bold',
      },
    });
  }
}
