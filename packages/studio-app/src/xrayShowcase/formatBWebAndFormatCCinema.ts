/**
 * Format B `web_live_drawn` (p6 master strokes, ink-drum separation, scroll spring, byte budget beside the
 * live scrolling site whose framed hero plate renders cleanly per cartridge F30 -> F26 -> B06 with unwarped
 * DOM chrome) and Format C `cinema_portal_audio` (native 60fps ShadowShinobi + Verlet cloth + engraved burin
 * reticle + S2 riser -> 120 ms vacuum -> 4-layer impact envelope). Plus `renderXrayShowcaseFrame`.
 * Browser-clean, detMath only.
 */
import { PI, TAU, cos, exp, sin } from '@sakugra/contracts';
import { p2, p5, p6 } from '@sakugra/asset-vault';
import { applyStyleCartridgeToGbuffer, type CartridgeGbuffer } from '@sakugra/pixel-renderer';
import { blit, crosshair, drawExplodedPlatesStack, drawPane, drawPromptStrip, fill, line, newCanvas, px, strokeRect, text, textWidth, withClip, type Canvas, type ExplodedPlate } from './chromeAndExploded.ts';
import { renderFormatA, shadeComboCell } from './formatASpriteArena.ts';
import { XRAY_FORMAT_DEFAULTS, XRAY_INK, cartridgeBadge, totalFrames, xrayLayout, type Rgb, type XrayFrame, type XrayRect, type XrayShowcaseSpec } from './types.ts';

interface FormatResult {
  cartridgeId: string;
  focus: { left: XrayRect; right: XrayRect };
  detail: Record<string, unknown>;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const square = (c: Canvas, x: number, y: number): XrayRect => {
  const s = Math.max(16, Math.round(Math.min(c.w, c.h) / 18));
  return { x: Math.round(Math.max(0, Math.min(c.w - s, x - s / 2))), y: Math.round(Math.max(0, Math.min(c.h - s, y - s / 2))), w: s, h: s };
};

function circle(c: Canvas, cx: number, cy: number, r: number, rgb: Rgb, a = 1): void {
  const steps = Math.max(24, Math.ceil(TAU * r));
  let px0 = cx + r, py0 = cy;
  for (let i = 1; i <= steps; i++) {
    const ang = (i / steps) * TAU, nx = cx + cos(ang) * r, ny = cy + sin(ang) * r;
    line(c, px0, py0, nx, ny, rgb, a);
    px0 = nx;
    py0 = ny;
  }
}

// ------------------------------------------------------------------ Format B

export const WEB_CARTRIDGES = [
  { id: 'neoswiss_architectural_grid', badge: 'F30 // NEO-SWISS' },
  { id: 'acidwave_liquid_chrome', badge: 'F26 // CHROME' },
  { id: 'dore_engraving', badge: 'B06 // ENGRAVING' },
] as const;
/** The shipped page weight the meter reads (bytes) against its budget. */
export const WEB_BUDGET = { bytes: 11.8 * 1024, budget: 15 * 1024 } as const;

/** Scroll position 0..1: an eased read-through with two flicks, and its velocity (scroll units / s). */
export function webScrollAt(t: number, D: number): { scroll: number; velocity: number } {
  const at = (u: number): number => {
    const p = clamp01(u / D);
    const flick = 0.035 * sin(TAU * p * 2) * exp(-3 * p);
    return clamp01(0.5 - 0.5 * cos(PI * p) + flick);
  };
  const h = 1 / 120;
  return { scroll: at(t), velocity: (at(t + h) - at(t - h)) / (2 * h) };
}

const HP_W = 320, HP_H = 240;
let baseHeroGb: CartridgeGbuffer | null = null;
const heroPlateMemo = new Map<string, Uint8Array>();

/** Shaded hero plate strictly inside the framed stage box so DOM chrome stays 100% razor-sharp. */
function webHeroPlate(cartridgeId: string): Uint8Array {
  let hit = heroPlateMemo.get(cartridgeId);
  if (hit) return hit;
  if (!baseHeroGb) {
    const g = p5.renderPenroseTotemGbuffer(HP_W, HP_H, { phase: 0.12 });
    baseHeroGb = { width: HP_W, height: HP_H, diffuseRgba: g.diffuseRgba, partIds: g.partIds, crease: g.crease };
  }
  if (heroPlateMemo.size > 16) heroPlateMemo.clear();
  hit = applyStyleCartridgeToGbuffer(cartridgeId, baseHeroGb, { ground: true, grid: false }).rgba;
  heroPlateMemo.set(cartridgeId, hit);
  return hit;
}

function webPlates(page: Uint8Array, pw: number, ph: number, progress: number, t: number, D: number, scroll: number, velocity: number): ExplodedPlate[] {
  const W = 160, H = 120;
  const mk = (): Canvas => {
    const c = newCanvas(W, H);
    fill(c, { x: 0, y: 0, w: W, h: H }, XRAY_INK.ground);
    return c;
  };
  const a = mk();
  p6.masterStrokes().forEach((s, i) => {
    const bx = 6 + (i % 3) * 51, by = 8 + Math.floor(i / 3) * 56, sz = 46;
    const f = clamp01(progress * 1.8 - i * 0.12);
    const n = s.points.length >> 1, upto = Math.floor(n * f);
    for (let j = 1; j < upto; j++) {
      const w = Math.max(0.6, s.widths[j] * sz);
      const x = bx + s.points[j * 2] * sz, y = by + s.points[j * 2 + 1] * sz;
      fill(a, { x: x - w / 2, y: y - w / 2, w: Math.max(1, w), h: Math.max(1, w) }, XRAY_INK.vellum);
    }
    if (upto > 0 && upto < n) fill(a, { x: bx + s.points[upto * 2] * sz - 2, y: by + s.points[upto * 2 + 1] * sz - 2, w: 4, h: 4 }, XRAY_INK.vermilion);
  });
  const b = mk();
  const A = p6.evalScrollTechnique('A', clamp01(scroll * 4), velocity, { exit: true });
  const off = (v: readonly [number, number] | undefined): [number, number] => [Math.round((v?.[0] ?? 0) * 0.5), Math.round((v?.[1] ?? 0) * 0.5)];
  const [vx, vy] = off(A.vermilion), [cx, cy] = off(A.cobalt);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (Math.floor((y * ph) / H) * pw + Math.floor((x * pw) / W)) * 4;
    const r = page[o], g = page[o + 1], bb = page[o + 2];
    if (r > 150 && g < 110 && bb < 100) px(b, x + vx + 3, y + vy + 2, XRAY_INK.vermilion);
    else if (bb > 150 && r < 120) px(b, x + cx - 2, y + cy - 1, XRAY_INK.cobalt);
    else if (r + g + bb < 180) px(b, x, y, XRAY_INK.slate);
  }
  const s3 = mk();
  let prev: [number, number] | null = null;
  for (let x = 0; x < W - 8; x++) {
    const st = webScrollAt(((x + 0.5) / (W - 8)) * D, D);
    const y1 = H - 10 - st.scroll * (H - 24), y2 = H * 0.55 - st.velocity * 18;
    if (prev) {
      line(s3, x + 3, prev[0], x + 4, y1, XRAY_INK.cobalt);
      line(s3, x + 3, prev[1], x + 4, y2, XRAY_INK.vermilion);
    }
    prev = [y1, y2];
  }
  const phx = 4 + (t / D) * (W - 8);
  line(s3, phx, 4, phx, H - 4, XRAY_INK.brass);
  const m = mk();
  const frac = WEB_BUDGET.bytes / WEB_BUDGET.budget, live = frac * clamp01(progress * 1.4);
  strokeRect(m, { x: 10, y: 50, w: W - 20, h: 18 }, XRAY_INK.vellum);
  fill(m, { x: 12, y: 52, w: (W - 24) * live, h: 14 }, XRAY_INK.vermilion);
  line(m, 10 + (W - 20) * frac, 44, 10 + (W - 20) * frac, 74, XRAY_INK.brass);
  text(m, '11.8 KB / 15.0 KB', 10, 20, XRAY_INK.vellum, 9);
  fill(m, { x: 10, y: 84, w: 40, h: 16 }, live >= frac - 1e-9 ? XRAY_INK.cobalt : XRAY_INK.slate);
  text(m, 'PASS', 15, 88, XRAY_INK.vellum, 8);
  const plate = (label: string, c: Canvas): ExplodedPlate => ({ label, w: W, h: H, rgba: c.rgba });
  return [plate('01 SVG/SDF MASTER CURVES', a), plate('02 VERMILION + COBALT INK DRUMS', b), plate('03 SCROLL-VELOCITY CURVE', s3), plate('04 BYTE-BUDGET METER: PASS', m)];
}

export function renderFormatB(c: Canvas, left: XrayRect, right: XrayRect, t: number, progress: number, D: number, titles: [string, string], cartridgeOverride?: string): FormatResult {
  const { scroll, velocity } = webScrollAt(t, D);
  const rt = drawPane(c, right, titles[1], XRAY_INK.cobalt);
  const pr = { x: right.x + 6, y: right.y + rt, w: right.w - 12, h: right.h - rt - 6 };
  const seg = Math.min(2, Math.floor(progress * 3));
  const cart = cartridgeOverride ? { id: cartridgeOverride, badge: cartridgeBadge(cartridgeOverride) } : WEB_CARTRIDGES[seg];
  const heroPlateRgba = webHeroPlate(cart.id);
  const page = p6.rasterizeWebShowcaseRgba({
    width: pr.w,
    height: pr.h,
    scrollProgress: scroll,
    scrollVelocity: velocity * 900,
    cursorUV: [0.5 + 0.3 * sin(t * 0.9), 0.45 + 0.2 * cos(t * 0.7)],
    heroPlateRgba,
    heroPlateW: HP_W,
    heroPlateH: HP_H,
  });
  blit(c, page, pr.w, pr.h, pr.x, pr.y);
  const bc = Math.max(7, Math.min(11, Math.round(pr.w / 56)));
  const bw = textWidth(cart.badge, bc) + 16;
  fill(c, { x: pr.x + pr.w - bw - 8, y: pr.y + 8, w: bw, h: bc + 10 }, XRAY_INK.vermilion);
  text(c, cart.badge, pr.x + pr.w - bw, pr.y + 13, XRAY_INK.vellum, bc);
  const lt = drawPane(c, left, titles[0], XRAY_INK.vermilion);
  const st = { x: left.x + 4, y: left.y + lt, w: left.w - 8, h: left.h - lt - 4 };
  let L!: ReturnType<typeof drawExplodedPlatesStack>;
  withClip(c, st, () => void (L = drawExplodedPlatesStack(c, st, webPlates(page, pr.w, pr.h, progress, t, D, scroll, velocity))));
  const front = L.plates[L.plates.length - 1];
  return {
    cartridgeId: cart.id,
    focus: { left: square(c, front.x + front.w * 0.4, front.y + front.h * 0.6), right: square(c, pr.x + pr.w * 0.5, pr.y + pr.h * 0.35) },
    detail: { scroll, velocity, badge: cart.badge, budgetBytes: WEB_BUDGET.bytes, budgetLimit: WEB_BUDGET.budget, seg },
  };
}

// ------------------------------------------------------------------ Format C

export const CINEMA_CARTRIDGES = [
  { id: 'dore_engraving', badge: 'B06 // ENGRAVING', bg: [0x14, 0x12, 0x10] as Rgb, grid: [0x26, 0x22, 0x1d] as Rgb, accent: XRAY_INK.brass },
  { id: 'carved_linocut', badge: 'B08 // LINOCUT', bg: [0x18, 0x11, 0x10] as Rgb, grid: [0x2e, 0x1e, 0x1b] as Rgb, accent: XRAY_INK.vermilion },
  { id: 'sobel_ascii', badge: 'C11 // SOBEL-ASCII', bg: [0x07, 0x0b, 0x12] as Rgb, grid: [0x12, 0x24, 0x38] as Rgb, accent: [0x38, 0xf2, 0xff] as Rgb },
] as const;

/** S2 score loudness (dB, short-term) at `t`: riser, 120 ms vacuum before the 72% hit, 4-layer impact and tail. */
export function s2EnvelopeDb(t: number, D: number): number {
  const hit = D * 0.72, vac = hit - 0.12;
  if (t < vac) return -34 + 20 * (t / vac) * (t / vac);
  if (t < hit) return -60;
  const u = t - hit;
  return -6 - 24 * (1 - exp(-u / 0.35)) - 6 * clamp01(u / (D - hit));
}

/** Energy 0..1 of band `b` (0 = sub, n-1 = air) at `t`: riser sweeps up, vacuum is silent, the hit is broadband with a long sub. */
function s2Band(b: number, n: number, t: number, D: number): number {
  const hit = D * 0.72, vac = hit - 0.12, f = b / (n - 1);
  if (t >= vac && t < hit) return 0;
  if (t < vac) {
    const u = t / vac, centre = 0.15 + 0.75 * u;
    return clamp01((0.25 + 0.6 * u) * exp(-((f - centre) * (f - centre)) / 0.03));
  }
  const u = t - hit;
  return clamp01(exp(-u / (0.08 + 0.9 * (1 - f) * (1 - f))) * (0.7 + 0.3 * (1 - f)));
}

const ramp = (v: number): Rgb => {
  const stops: Rgb[] = [XRAY_INK.obsidian, XRAY_INK.cobalt, XRAY_INK.vermilion, XRAY_INK.brass, XRAY_INK.vellum];
  const x = clamp01(v) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), u = x - i;
  return [0, 1, 2].map((k) => Math.round(stops[i][k] + (stops[i + 1][k] - stops[i][k]) * u)) as unknown as Rgb;
};

interface CinemaPose {
  state: p2.ActionComboStateId;
  key: number;
  dir: number;
  inVacuum: boolean;
}

function cinemaPoseAt(t: number, D: number): CinemaPose {
  const hit = D * 0.72, vac = hit - 0.12;
  if (t < D * 0.25) return { state: 'walk', key: Math.floor((t / (D * 0.25)) * 8) % 8, dir: 1, inVacuum: false };
  if (t < vac - 0.16) return { state: 'run', key: Math.floor(((t - D * 0.25) / 0.4) * 8) % 8, dir: 2, inVacuum: false };
  if (t < vac) return { state: 'attack', key: 0, dir: 2, inVacuum: false };
  if (t < hit) return { state: 'attack', key: 1, dir: 2, inVacuum: true };
  const after = t - hit;
  if (after < 0.22) return { state: 'attack', key: 2, dir: 2, inVacuum: false };
  if (after < 0.72) return { state: 'attack', key: Math.min(7, 3 + Math.floor(((after - 0.22) / 0.5) * 5)), dir: 2, inVacuum: false };
  return { state: 'jump_attack', key: Math.min(7, Math.floor(((after - 0.72) / Math.max(0.1, D - hit - 0.72)) * 8)), dir: 3, inVacuum: false };
}

function drawBurinReticle(c: Canvas, cx: number, cy: number, r: number, t: number, accent: Rgb, inVacuum: boolean, isHit: boolean): void {
  const col = isHit ? XRAY_INK.vermilion : inVacuum ? XRAY_INK.vellum : accent;
  const rad = inVacuum ? r * 0.72 : isHit ? r * 1.35 : r;
  circle(c, cx, cy, rad, col, 0.92);
  circle(c, cx, cy, rad * 0.58, XRAY_INK.brass, 0.65);
  for (let i = 0; i < 4; i++) {
    const a = (i * PI) / 2 + t * 1.1;
    line(c, cx + cos(a) * (rad * 0.72), cy + sin(a) * (rad * 0.72), cx + cos(a) * (rad * 1.24), cy + sin(a) * (rad * 1.24), col, 0.95);
  }
  crosshair(c, Math.round(cx), Math.round(cy), Math.max(4, Math.round(rad * 0.25)), XRAY_INK.vermilion);
}

export function renderFormatC(c: Canvas, left: XrayRect, right: XrayRect, t: number, frame: number, fps: number, D: number, titles: [string, string], cartridgeOverride?: string): FormatResult {
  const atlas = p2.bakeActionCombo6Atlas();
  const hit = D * 0.72;
  const pose = cinemaPoseAt(t, D);
  const ki = atlas.keyIndex(pose.state, pose.key);
  const kRec = atlas.keys[ki];
  const cell = atlas.cell(pose.state, pose.key, pose.dir);
  const baseCart = t < D * 0.42 ? CINEMA_CARTRIDGES[0] : t < hit ? CINEMA_CARTRIDGES[1] : CINEMA_CARTRIDGES[2];
  const cartId = cartridgeOverride ?? baseCart.id;
  const badge = cartridgeOverride ? cartridgeBadge(cartridgeOverride) : baseCart.badge;
  const hitFrame = Math.round(hit * fps);
  const since = frame - hitFrame;
  const flashLen = Math.max(2, Math.round(fps * 0.12));
  const isHit = since >= 0 && since < flashLen;

  // ---- right: native full-res 60fps Sakugra cinema cut (ShadowShinobi + Verlet cloth + burin reticle)
  const rt = drawPane(c, right, titles[1], XRAY_INK.cobalt);
  const pr = { x: right.x + 6, y: right.y + rt, w: right.w - 12, h: right.h - rt - 6 };
  const sc = Math.max(2, Math.floor(Math.min(pr.w, pr.h) / 118));
  const dx = Math.round(pr.x + (pr.w - 128 * sc) / 2);
  const dy = Math.round(pr.y + (pr.h - 128 * sc) / 2 + pr.h * 0.04);
  const groundY = dy + 104 * sc;

  withClip(c, pr, () => {
    fill(c, pr, baseCart.bg);
    const step = Math.max(20, Math.round(Math.min(pr.w, pr.h) / 10));
    for (let gx = pr.x + step; gx < pr.x + pr.w; gx += step) line(c, gx, pr.y, gx, pr.y + pr.h, baseCart.grid, 0.55);
    for (let gy = pr.y + step; gy < pr.y + pr.h; gy += step) line(c, pr.x, gy, pr.x + pr.w, gy, baseCart.grid, 0.55);
    line(c, pr.x, groundY, pr.x + pr.w, groundY, baseCart.accent, 0.45);
    circle(c, pr.x + pr.w * 0.5, dy + 60 * sc, Math.min(pr.w, pr.h) * 0.34, baseCart.accent, pose.inVacuum ? 0.25 : 0.65);

    // Directional ground shadow
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
      if (!cell.part[y * 128 + x]) continue;
      const hgt = 104 - y;
      const sx = dx + Math.round((x + hgt * 0.38) * sc), sy = dy + Math.round((104 - hgt * 0.22) * sc);
      fill(c, { x: sx, y: sy, w: sc, h: sc }, XRAY_INK.obsidian, 0.55);
    }

    const shaded = shadeComboCell(atlas, cartId, pose.state, pose.key, pose.dir);
    blit(c, shaded, 128, 128, dx, dy, sc);

    // Verlet cloth ribbon highlight + engraved burin cursor/reticle at CF_Hand_R
    const hand = cell.anchors.CF_Hand_R;
    const hx = dx + hand[0] * sc + (sc >> 1), hy = dy + hand[1] * sc + (sc >> 1);
    if (pose.inVacuum) strokeRect(c, pr, XRAY_INK.cobalt, 0.8, 2);
    if (isHit) {
      fill(c, pr, XRAY_INK.vellum, 0.48 * (1 - since / flashLen));
      circle(c, hx, hy, (since + 1) * sc * 5, XRAY_INK.vermilion, 0.85);
      strokeRect(c, pr, XRAY_INK.vermilion, 1, 3);
    }
    drawBurinReticle(c, hx, hy, Math.max(14, Math.round(Math.min(pr.w, pr.h) * 0.08)), t, baseCart.accent, pose.inVacuum, isHit);
  });
  strokeRect(c, pr, XRAY_INK.slate);
  const bc = Math.max(7, Math.min(10, Math.round(pr.w / 58)));
  const bw = textWidth(badge, bc) + 16;
  fill(c, { x: pr.x + 8, y: pr.y + pr.h - bc - 18, w: bw, h: bc + 10 }, XRAY_INK.vermilion);
  text(c, badge, pr.x + 16, pr.y + pr.h - bc - 13, XRAY_INK.vellum, bc);

  // ---- left: 3D rig + Verlet cloth telemetry, plus the S2 envelope + spectrogram
  const lt = drawPane(c, left, titles[0], XRAY_INK.vermilion);
  const top = { x: left.x + 4, y: left.y + lt, w: left.w - 8, h: Math.round((left.h - lt) * 0.5) };
  const wire = { x: top.x, y: top.y, w: Math.round(top.w * 0.58), h: top.h };
  const yaw = 0.65 + t * 0.42, pitch = 0.34, cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
  const s = (Math.min(wire.w, wire.h * 1.15) * 0.48) / 1.4;
  const ox = wire.x + wire.w * 0.5, oy = wire.y + wire.h * 0.62;
  const P3 = (p: readonly number[]): [number, number] => [ox + (p[0] * cy - p[2] * sy) * s, oy - (-p[0] * sy * sp + (p[1] - 0.85) * cp - p[2] * cy * sp) * s];
  const seg = (a: readonly number[], b: readonly number[], rgb: Rgb, al = 1, w = 1): void => {
    const A = P3(a), B = P3(b);
    line(c, A[0], A[1], B[0], B[1], rgb, al, w);
  };
  withClip(c, wire, () => {
    for (let i = -3; i <= 3; i++) {
      seg([i * 0.38, 0, -1.14], [i * 0.38, 0, 1.14], XRAY_INK.slate, 0.7);
      seg([-1.14, 0, i * 0.38], [1.14, 0, i * 0.38], XRAY_INK.slate, 0.7);
    }
    atlas.parents.forEach((pi, i) => { if (pi > 0) seg(kRec.joints[pi], kRec.joints[i], XRAY_INK.vellum, 1, 2); });
    for (const j of kRec.joints) { const q = P3(j); fill(c, { x: q[0] - 1, y: q[1] - 1, w: 3, h: 3 }, XRAY_INK.brass); }
    kRec.cloth.forEach((pts, pi) => {
      const { rows, cols } = atlas.clothPieces[pi];
      for (let col = 0; col < cols; col++) for (let row = 1; row < rows; row++) {
        const a = ((row - 1) * cols + col) * 3, b = (row * cols + col) * 3;
        seg([pts[a], pts[a + 1], pts[a + 2]], [pts[b], pts[b + 1], pts[b + 2]], XRAY_INK.vermilion, 0.95);
      }
    });
    seg(kRec.katana.grip, kRec.katana.tip, XRAY_INK.cobalt, 1, 2);
  });
  const clothNodes = kRec.cloth.reduce((acc, arr) => acc + arr.length / 3, 0);
  text(c, `SHINOBI ${pose.state.toUpperCase()} / ${clothNodes} CLOTH NODES`, wire.x + 6, wire.y + wire.h - 14, XRAY_INK.brass, 7);

  const map = { x: wire.x + wire.w + 6, y: top.y + 8, w: top.w - wire.w - 10, h: top.h - 16 };
  strokeRect(c, map, XRAY_INK.slate);
  withClip(c, map, () => {
    let prevPt: [number, number] | null = null;
    for (let i = 0; i <= 48; i++) {
      const u = (i / 48) * D, cpPose = cinemaPoseAt(u, D), cCell = atlas.cell(cpPose.state, cpPose.key, cpPose.dir);
      const q: [number, number] = [map.x + (cCell.anchors.CF_Hand_R[0] / 128) * map.w, map.y + (cCell.anchors.CF_Hand_R[1] / 128) * map.h];
      if (prevPt) line(c, prevPt[0], prevPt[1], q[0], q[1], u >= hit ? XRAY_INK.vermilion : XRAY_INK.cobalt, 0.85);
      prevPt = q;
    }
    const curX = map.x + (cell.anchors.CF_Hand_R[0] / 128) * map.w, curY = map.y + (cell.anchors.CF_Hand_R[1] / 128) * map.h;
    circle(c, curX, curY, Math.max(6, Math.min(map.w, map.h) * 0.1), XRAY_INK.brass, 0.95);
    fill(c, { x: curX - 2, y: curY - 2, w: 5, h: 5 }, XRAY_INK.vellum);
  });
  text(c, 'BURIN + VERLET', map.x + 4, map.y + 4, XRAY_INK.dim, 7);

  const env = { x: left.x + 8, y: top.y + top.h + 8, w: left.w - 16, h: left.y + left.h - top.y - top.h - 16 };
  strokeRect(c, env, XRAY_INK.slate);
  const win = Math.min(D, 3), w0 = Math.max(0, Math.min(D - win, t - win * 0.6));
  const bands = 24, spec = { x: env.x + 1, y: env.y + Math.round(env.h * 0.55), w: env.w - 2, h: Math.round(env.h * 0.45) - 1 };
  for (let x = 0; x < spec.w; x++) {
    const tt = w0 + (x / spec.w) * win;
    for (let b = 0; b < bands; b++) {
      const y0 = spec.y + spec.h - Math.round(((b + 1) * spec.h) / bands), y1 = spec.y + spec.h - Math.round((b * spec.h) / bands);
      const col = ramp(s2Band(b, bands, tt, D));
      for (let y = y0; y < y1; y++) px(c, spec.x + x, y, col);
    }
  }
  const curveH = spec.y - env.y - 4;
  let prev = 0;
  for (let x = 0; x < env.w - 2; x++) {
    const db = s2EnvelopeDb(w0 + (x / (env.w - 2)) * win, D);
    const y = env.y + 4 + Math.round(((-db - 4) / 58) * curveH);
    fill(c, { x: env.x + 1 + x, y, w: 1, h: Math.max(1, spec.y - y) }, XRAY_INK.cobalt, 0.25);
    if (x) line(c, env.x + x, prev, env.x + 1 + x, y, XRAY_INK.vellum);
    prev = y;
  }
  const lab = (sec: number, s2: string, rgb: Rgb, before = false): void => {
    if (sec < w0 || sec > w0 + win) return;
    const x = env.x + 1 + ((sec - w0) / win) * (env.w - 2);
    line(c, x, env.y + 2, x, env.y + env.h - 2, rgb, 0.6);
    text(c, s2, before ? x - 4 - textWidth(s2, 7) : x + 3, env.y + 4, rgb, 7);
  };
  lab(0.02, 'S2 RISER', XRAY_INK.dim);
  lab(hit - 0.12, '120MS VACUUM', XRAY_INK.cobalt, true);
  lab(hit, '4-LAYER IMPACT', XRAY_INK.vermilion);
  ['SNAP', 'SUB DROP', 'GLASS', 'AIR TAIL'].forEach((l, i) => {
    const x = env.x + 1 + ((hit - w0) / win) * (env.w - 2) + 6;
    if (hit >= w0 && hit <= w0 + win) text(c, l, x, env.y + 16 + i * 10, i === 0 ? XRAY_INK.brass : XRAY_INK.dim, 6);
  });
  const phx = env.x + 1 + ((t - w0) / win) * (env.w - 2);
  line(c, phx, env.y + 1, phx, env.y + env.h - 2, XRAY_INK.brass, 1, 2);
  text(c, '-14 LUFS / -1 DBTP', env.x + env.w - textWidth('-14 LUFS / -1 DBTP', 7) - 6, env.y + env.h - 12, XRAY_INK.dim, 7);
  const hand = cell.anchors.CF_Hand_R;
  return {
    cartridgeId: cartId,
    focus: { left: square(c, phx, env.y + env.h * 0.4), right: square(c, dx + hand[0] * sc, dy + hand[1] * sc) },
    detail: { hitFrame, isHit, envelopeDb: s2EnvelopeDb(t, D), state: pose.state, key: pose.key, dir: pose.dir, clothNodes },
  };
}

// ------------------------------------------------------------------ entry point

/** One deterministic RGBA frame of any format: same `(spec, frameIndex)` -> same bytes. */
export function renderXrayShowcaseFrame(spec: XrayShowcaseSpec, frameIndex: number): XrayFrame {
  const N = totalFrames(spec);
  if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= N) throw new Error(`frameIndex ${frameIndex} outside 0..${N - 1}`);
  const t = frameIndex / spec.fps, progress = N > 1 ? frameIndex / (N - 1) : 1;
  const layout = xrayLayout(spec);
  const c = newCanvas(spec.width, spec.height);
  fill(c, { x: 0, y: 0, w: c.w, h: c.h }, XRAY_INK.obsidian);
  const strip = drawPromptStrip(c, layout.strip, spec.prompt, spec.stages, t, progress);
  const d = XRAY_FORMAT_DEFAULTS[spec.format];
  const titles: [string, string] = [d.leftTitle, d.rightTitle];
  const r =
    spec.format === 'sprite_arena_8dir'
      ? renderFormatA(c, layout.left, layout.right, t, progress, spec.durationSec, titles, spec)
      : spec.format === 'web_live_drawn'
        ? renderFormatB(c, layout.left, layout.right, t, progress, spec.durationSec, titles, spec.cartridgeOverride)
        : renderFormatC(c, layout.left, layout.right, t, frameIndex, spec.fps, spec.durationSec, titles, spec.cartridgeOverride);
  return {
    width: c.w,
    height: c.h,
    rgba: c.rgba,
    telemetry: { format: spec.format, frame: frameIndex, totalFrames: N, t, progress, promptChars: strip.promptChars, litStages: strip.litStages, layout, focus: r.focus, cartridgeId: r.cartridgeId, ai_generated_pixels: 0, detail: r.detail },
  };
}
