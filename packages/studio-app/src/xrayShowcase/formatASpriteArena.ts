/**
 * Format A `sprite_arena_8dir`: the 6-state shinobi combo as an X-ray split screen.
 *  Left  (ENGINE X-RAY): the posed 3D skeleton, Verlet scarf polylines and socket katana inside the ring of
 *        8 orthographic camera frusta (active one vermilion), over the exploded 6-plate G-buffer of the cell.
 *  Right (LIVE ARENA): the cell shaded through the live cartridge (B08 -> B10 -> D18 -> C11 hot-swap) on a
 *        lit stone courtyard with a directional ground shadow, WASD/J/K/L input caps, a 1-beat box flash on
 *        hit keys, and the 8-row x 6-state atlas stamping in as directions fire.
 * Boxes and anchors come from the part-id buffer, so they never move when the cartridge changes.
 */
import { cos, sin } from '@sakugra/contracts';
import { p2 } from '@sakugra/asset-vault';
import { applyStyleCartridgeToGbuffer } from '@sakugra/pixel-renderer';
import { blit, crosshair, drawExplodedPlatesStack, drawPane, fill, line, partColor, px, strokeRect, text, textWidth, withClip, type Canvas, type ExplodedPlate } from './chromeAndExploded.ts';
import { XRAY_INK, cartridgeBadge, type Rgb, type XrayOverrides, type XrayRect } from './types.ts';

type Atlas = p2.ActionComboAtlas;
type StateId = p2.ActionComboStateId;

export const ARENA_CARTRIDGES = [
  { id: 'carved_linocut', badge: 'B08 // LINOCUT' },
  { id: 'risograph_2ink', badge: 'B10 // RISO-2INK' },
  { id: 'comic_halftone_12fps', badge: 'D18 // HALFTONE' },
  { id: 'sobel_ascii', badge: 'C11 // SOBEL-ASCII' },
] as const;

const DIR_LABEL = ['S', 'SE', 'E', 'NE', 'N', 'NW', 'W', 'SW'];
/** On-floor facing of each camera row (x right, y toward the viewer). */
const FACE: [number, number][] = [[0, 1], [0.7071, 0.7071], [1, 0], [0.7071, -0.7071], [0, -1], [-0.7071, -0.7071], [-1, 0], [-0.7071, 0.7071]];
/** Playback slow-down so the snappy holds stay readable at 60 fps. */
export const ARENA_SLOWMO = 1.35;
/** In-cell crop the plates and atlas show (the cell's empty margin trimmed). */
const CROP = { x: 24, y: 8, w: 80, h: 104 };
const GROUND = 104;

export interface ArenaSegment {
  state: StateId;
  dir: number;
  t0: number;
  t1: number;
  keys: { key: number; t0: number; t1: number }[];
  /** Arena travel speed, cell texels per second (walk / run only). */
  speed: number;
}

const playlists = new Map<number, ArenaSegment[]>();

/** The deterministic playlist: state `s % 6` facing row `s % 8`, the run looped twice (all 8 rows inside 8 s). */
export function arenaPlaylist(atlas: Atlas, durationSec: number): ArenaSegment[] {
  const hit = playlists.get(durationSec);
  if (hit) return hit;
  const segs: ArenaSegment[] = [];
  let t = 0;
  for (let s = 0; t < durationSec; s++) {
    const st = atlas.states[s % atlas.states.length];
    const reps = st.id === 'run' ? 2 : 1;
    const keys: ArenaSegment['keys'] = [];
    const t0 = t;
    let moved = 0;
    for (let r = 0; r < reps; r++) {
      for (let k = 0; k < st.count; k++) {
        const key = atlas.keys[st.start + k];
        const d = (key.hold_ms * ARENA_SLOWMO) / 1000;
        keys.push({ key: k, t0: t, t1: t + d });
        t += d;
        const next = atlas.keys[st.start + k + 1];
        moved += next && next.state === st.id ? next.travel_texels - key.travel_texels : 0;
      }
    }
    segs.push({ state: st.id, dir: s % 8, t0, t1: t, keys, speed: (moved * 0.5) / Math.max(1e-6, t - t0) });
  }
  playlists.set(durationSec, segs);
  return segs;
}

/** Triangle-wave fold of an unbounded coordinate into `[lo, hi]`. */
const fold = (v: number, lo: number, hi: number): number => {
  const span = hi - lo;
  if (span <= 0) return lo;
  const m = (((v - lo) % (2 * span)) + 2 * span) % (2 * span);
  return lo + (m <= span ? m : 2 * span - m);
};

export interface ArenaMoment {
  seg: ArenaSegment;
  segIndex: number;
  key: number;
  /** Unbounded arena travel (cell texels). */
  travel: [number, number];
}

export function arenaMoment(atlas: Atlas, durationSec: number, t: number): ArenaMoment {
  const segs = arenaPlaylist(atlas, durationSec);
  let x = 0, y = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const last = i === segs.length - 1;
    if (t < s.t1 || last) {
      const u = Math.max(0, Math.min(t, s.t1) - s.t0);
      const k = s.keys.find((q) => t < q.t1) ?? s.keys[s.keys.length - 1];
      return { seg: s, segIndex: i, key: k.key, travel: [x + FACE[s.dir][0] * s.speed * u, y + FACE[s.dir][1] * s.speed * u * 0.55] };
    }
    x += FACE[s.dir][0] * s.speed * (s.t1 - s.t0);
    y += FACE[s.dir][1] * s.speed * (s.t1 - s.t0) * 0.55;
  }
  throw new Error('unreachable');
}

/**
 * The moment under the interactive overrides: `state` loops that one action (next direction each loop unless
 * `dir` is locked); `dir` alone keeps the playlist's state/key but faces every segment one way.
 */
export function arenaMomentOverride(atlas: Atlas, durationSec: number, t: number, state?: StateId, dir?: number): ArenaMoment {
  if (!state) {
    const m = arenaMoment(atlas, durationSec, t);
    if (dir === undefined) return m;
    let dist = 0;
    for (const s of arenaPlaylist(atlas, durationSec)) dist += s.speed * Math.max(0, Math.min(t, s.t1) - s.t0);
    return { ...m, seg: { ...m.seg, dir }, travel: [FACE[dir][0] * dist, FACE[dir][1] * dist * 0.55] };
  }
  const st = atlas.states.find((s) => s.id === state)!;
  const keys: ArenaSegment['keys'] = [];
  let len = 0, moved = 0;
  for (let k = 0; k < st.count; k++) {
    const key = atlas.keys[st.start + k];
    const d = (key.hold_ms * ARENA_SLOWMO) / 1000;
    keys.push({ key: k, t0: len, t1: len + d });
    len += d;
    const next = atlas.keys[st.start + k + 1];
    moved += next && next.state === st.id ? next.travel_texels - key.travel_texels : 0;
  }
  const loop = Math.floor(t / len), u = t - loop * len;
  const d = dir ?? loop % 8;
  const speed = (moved * 0.5) / Math.max(1e-6, len);
  const k = keys.find((q) => u < q.t1) ?? keys[keys.length - 1];
  return { seg: { state, dir: d, t0: loop * len, t1: (loop + 1) * len, keys, speed }, segIndex: 7, key: k.key, travel: [FACE[d][0] * speed * t, FACE[d][1] * speed * t * 0.55] };
}

const shadeMemo = new Map<string, Uint8Array>();

/** A cell through a cartridge (transparent ground), memoized per (cartridge, cell). */
export function shadeComboCell(atlas: Atlas, cartridgeId: string, state: StateId, key: number, dir: number): Uint8Array {
  const id = `${cartridgeId}|${state}|${key}|${dir}`;
  let img = shadeMemo.get(id);
  if (!img) {
    if (shadeMemo.size > 1024) shadeMemo.clear();
    img = applyStyleCartridgeToGbuffer(cartridgeId, atlas.cell(state, key, dir).gbuffer, { ground: false, grid: false }).rgba;
    shadeMemo.set(id, img);
  }
  return img;
}

function crop(src: (k: number) => [Rgb, number] | null): Uint8Array {
  const out = new Uint8Array(CROP.w * CROP.h * 4);
  for (let y = 0; y < CROP.h; y++) {
    for (let x = 0; x < CROP.w; x++) {
      const v = src((y + CROP.y) * 128 + x + CROP.x);
      if (v) out.set([v[0][0], v[0][1], v[0][2], Math.round(v[1] * 255)], (y * CROP.w + x) * 4);
    }
  }
  return out;
}

const rgbAt = (a: Uint8Array, k: number): Rgb => [a[k * 4], a[k * 4 + 1], a[k * 4 + 2]];

function boxOutline(set: (x: number, y: number, rgb: Rgb) => void, b: readonly number[] | null, rgb: Rgb): void {
  if (!b || b[2] <= 0) return;
  for (let x = b[0]; x < b[0] + b[2]; x++) {
    set(x, b[1], rgb);
    set(x, b[1] + b[3] - 1, rgb);
  }
  for (let y = b[1]; y < b[1] + b[3]; y++) {
    set(b[0], y, rgb);
    set(b[0] + b[2] - 1, y, rgb);
  }
}

/** The six exploded G-buffer plates of one cell. */
export function comboPlates(atlas: Atlas, cartridgeId: string, state: StateId, key: number, dir: number): ExplodedPlate[] {
  const c = atlas.cell(state, key, dir);
  const g = c.gbuffer;
  const shaded = shadeComboCell(atlas, cartridgeId, state, key, dir);
  const plate = (label: string, rgba: Uint8Array): ExplodedPlate => ({ label, w: CROP.w, h: CROP.h, rgba });
  const boxes = crop((k) => (c.part[k] ? [rgbAt(g.diffuseRgba, k), 0.4] : null));
  const set = (x: number, y: number, rgb: Rgb): void => {
    const lx = x - CROP.x, ly = y - CROP.y;
    if (lx >= 0 && ly >= 0 && lx < CROP.w && ly < CROP.h) boxes.set([rgb[0], rgb[1], rgb[2], 255], (ly * CROP.w + lx) * 4);
  };
  boxOutline(set, c.hurtbox, XRAY_INK.cobalt);
  boxOutline(set, c.hitbox, XRAY_INK.vermilion);
  for (const a of Object.values(c.anchors)) for (let i = -2; i <= 2; i++) (set(a[0] + i, a[1], XRAY_INK.brass), set(a[0], a[1] + i, XRAY_INK.brass));
  return [
    plate('01 RIG & PART IDS', crop((k) => (c.part[k] ? [partColor(c.part[k]), 1] : null))),
    plate('02 SURFACE NORMALS', crop((k) => (c.part[k] ? [rgbAt(g.normalRgba, k), 1] : null))),
    plate('03 VERLET CLOTH & SMEAR', crop((k) => (c.clothSmearMask[k] ? [rgbAt(g.diffuseRgba, k), 1] : c.part[k] ? [XRAY_INK.slate, 0.5] : null))),
    plate('04 OCCLUSION INK', crop((k) => (c.contourMask[k] ? [XRAY_INK.vellum, 1] : c.part[k] ? [XRAY_INK.ground, 1] : null))),
    plate('05 CARTRIDGE PASS', crop((k) => (shaded[k * 4 + 3] ? [rgbAt(shaded, k), shaded[k * 4 + 3] / 255] : null))),
    plate('06 HURTBOX / HITBOX / ANCHORS', boxes),
  ];
}

/** Orbiting orthographic view of the posed rig inside the ring of the 8 sprite cameras. */
function draw3d(c: Canvas, r: XrayRect, atlas: Atlas, keyIndex: number, dir: number, t: number): void {
  const yaw = 0.7 + t * 0.32, pitch = 0.36;
  const cy = cos(yaw), sy = sin(yaw), cp = cos(pitch), sp = sin(pitch);
  const s = (Math.min(r.w, r.h * 1.25) * 0.5) / 1.9;
  const ox = r.x + r.w * 0.5, oy = r.y + r.h * 0.6;
  const P = (p: readonly number[]): [number, number] => {
    const x = p[0], y = p[1] - 0.8, z = p[2];
    return [ox + (x * cy - z * sy) * s, oy - (-x * sy * sp + y * cp - z * cy * sp) * s];
  };
  const seg = (a: readonly number[], b: readonly number[], rgb: Rgb, al = 1, w = 1): void => {
    const A = P(a), B = P(b);
    line(c, A[0], A[1], B[0], B[1], rgb, al, w);
  };
  for (let i = -4; i <= 4; i++) {
    seg([i * 0.35, 0, -1.4], [i * 0.35, 0, 1.4], XRAY_INK.slate, 0.8);
    seg([-1.4, 0, i * 0.35], [1.4, 0, i * 0.35], XRAY_INK.slate, 0.8);
  }
  const o = [-1.4, 0, -1.4];
  const axes: [number[], Rgb, string][] = [[[0.45, 0, 0], XRAY_INK.vermilion, 'X'], [[0, 0.45, 0], XRAY_INK.brass, 'Y'], [[0, 0, 0.45], XRAY_INK.cobalt, 'Z']];
  for (const [d, rgb, l] of axes) {
    const e = [o[0] + d[0], o[1] + d[1], o[2] + d[2]];
    seg(o, e, rgb, 1, 2);
    const q = P(e);
    text(c, l, q[0] + 2, q[1] - 4, rgb, 7);
  }
  const C = [0, 0.95, 0];
  atlas.camRays.forEach((ray, d) => {
    const on = d === dir;
    const R = 1.75, apex = [C[0] + ray[0] * R, C[1] + ray[1] * R, C[2] + ray[2] * R];
    const right = [ray[2], 0, -ray[0]], b = [apex[0] - ray[0] * 0.36, apex[1], apex[2] - ray[2] * 0.36];
    const corner = (i: number, j: number): number[] => [b[0] + right[0] * 0.14 * i, b[1] + 0.1 * j, b[2] + right[2] * 0.14 * i];
    const cs = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
    const rgb = on ? XRAY_INK.vermilion : XRAY_INK.dim;
    for (let i = 0; i < 4; i++) {
      seg(apex, cs[i], rgb, on ? 1 : 0.6, on ? 2 : 1);
      seg(cs[i], cs[(i + 1) % 4], rgb, on ? 1 : 0.6);
    }
    if (on) for (let i = 0; i < 4; i++) seg(cs[i], [C[0] + right[0] * 0.3 * (i < 2 ? -1 : 1), C[1] + (i % 3 === 0 ? -0.9 : 0.9), C[2] + right[2] * 0.3 * (i < 2 ? -1 : 1)], XRAY_INK.vermilion, 0.25);
    const q = P(apex);
    text(c, DIR_LABEL[d], q[0] + 4, q[1] - 10, on ? XRAY_INK.vermilion : XRAY_INK.dim, 7);
  });
  const k = atlas.keys[keyIndex];
  atlas.parents.forEach((pi, i) => {
    if (pi > 0) seg(k.joints[pi], k.joints[i], XRAY_INK.vellum, 1, 2);
  });
  for (const j of k.joints) {
    const q = P(j);
    fill(c, { x: q[0] - 1, y: q[1] - 1, w: 3, h: 3 }, XRAY_INK.brass);
  }
  k.cloth.forEach((pts, pi) => {
    const { rows, cols } = atlas.clothPieces[pi];
    for (let col = 0; col < cols; col++) for (let row = 1; row < rows; row++) {
      const a = ((row - 1) * cols + col) * 3, b = (row * cols + col) * 3;
      seg([pts[a], pts[a + 1], pts[a + 2]], [pts[b], pts[b + 1], pts[b + 2]], XRAY_INK.vermilion, 0.95);
    }
  });
  seg(k.katana.grip, k.katana.tip, XRAY_INK.cobalt, 1, 2);
  const g = P(k.katana.grip);
  fill(c, { x: g[0] - 2, y: g[1] - 2, w: 5, h: 5 }, XRAY_INK.brass);
}

const atlasMemo = new Map<string, Uint8Array>();

function miniCell(atlas: Atlas, state: StateId, dir: number): Uint8Array {
  const id = `${state}|${dir}`;
  let img = atlasMemo.get(id);
  if (!img) {
    const st = atlas.states.find((s) => s.id === state)!;
    const c = atlas.cell(state, st.climax, dir);
    atlasMemo.set(id, (img = crop((k) => (c.part[k] ? [rgbAt(c.gbuffer.diffuseRgba, k), 1] : null))));
  }
  return img;
}

function keycap(c: Canvas, x: number, y: number, s: number, label: string, on: boolean, tone: Rgb): void {
  if (on) fill(c, { x, y, w: s, h: s }, tone);
  else fill(c, { x, y, w: s, h: s }, XRAY_INK.ground);
  strokeRect(c, { x, y, w: s, h: s }, on ? XRAY_INK.vellum : XRAY_INK.slate);
  const cap = Math.max(6, Math.round(s * 0.42));
  text(c, label, x + (s - textWidth(label, cap)) / 2, y + (s - cap) / 2, on ? XRAY_INK.obsidian : XRAY_INK.dim, cap);
}

export interface FormatAResult {
  cartridgeId: string;
  focus: { left: XrayRect; right: XrayRect };
  detail: Record<string, unknown>;
}

/** Paint Format A into `left` / `right` of `c` at time `t` (progress 0..1). */
export function renderFormatA(c: Canvas, left: XrayRect, right: XrayRect, t: number, progress: number, durationSec: number, titles: [string, string], o: XrayOverrides = {}): FormatAResult {
  const atlas = p2.bakeActionCombo6Atlas();
  const m = o.stateOverride || o.dirOverride !== undefined ? arenaMomentOverride(atlas, durationSec, t, o.stateOverride, o.dirOverride) : arenaMoment(atlas, durationSec, t);
  const { state, dir } = m.seg;
  const ki = atlas.keyIndex(state, m.key);
  const key = atlas.keys[ki];
  const cart = o.cartridgeOverride ? { id: o.cartridgeOverride, badge: cartridgeBadge(o.cartridgeOverride) } : ARENA_CARTRIDGES[Math.min(3, Math.floor(progress * 4))];
  const boxesOn = key.flags.hit || o.forceBoxes === true;
  const cell = atlas.cell(state, m.key, dir);
  // ---- left: 3D rig view over the exploded G-buffer
  const lt = drawPane(c, left, titles[0], XRAY_INK.vermilion);
  const vh = Math.round((left.h - lt) * 0.42);
  const view = { x: left.x + 2, y: left.y + lt, w: left.w - 4, h: vh };
  withClip(c, view, () => draw3d(c, view, atlas, ki, dir, t));
  const cap = Math.max(6, Math.min(9, Math.round(left.w / 80)));
  text(c, `${state.replace('_', '-')} K${m.key} ${DIR_LABEL[dir]} / ${key.meta.phase}`, view.x + 8, view.y + view.h - cap - 6, XRAY_INK.brass, cap);
  const plates = { x: left.x + 2, y: left.y + lt + vh, w: left.w - 4, h: left.h - lt - vh - 2 };
  const L = withClipRet(c, plates, () => drawExplodedPlatesStack(c, plates, comboPlates(atlas, cart.id, state, m.key, dir)));
  const front = L.plates[L.plates.length - 1];
  // ---- right: arena + atlas
  const rt = drawPane(c, right, titles[1], XRAY_INK.cobalt);
  const ah = Math.round((right.h - rt) * 0.6);
  const arena = { x: right.x + 6, y: right.y + rt, w: right.w - 12, h: ah };
  const k = arena.h >= 370 ? 3 : 2;
  const T = 12 * k;
  const la = 0.5 + 0.45 * sin(t * 0.7);
  for (let y = arena.y; y < arena.y + arena.h; y++) {
    const ty = Math.floor((y - arena.y) / T), fy = (y - arena.y) % T;
    for (let x = arena.x; x < arena.x + arena.w; x++) {
      const tx = Math.floor((x - arena.x) / T), fx = (x - arena.x) % T;
      const hsh = ((Math.imul(tx * 73856093 ^ ty * 19349663, 83492791) >>> 0) % 9) / 9;
      let v = 0.13 + 0.05 * hsh;
      if (fx === 0 || fy === 0) v = 0.07;
      else if (fx === 1 || fy === 1) v += 0.06 * la;
      else if (fx === T - 1 || fy === T - 1) v -= 0.04 * la;
      const g = Math.round(v * 255);
      px(c, x, y, [g + 6, g + 2, g - 2]);
    }
  }
  strokeRect(c, arena, XRAY_INK.slate);
  const shaded = shadeComboCell(atlas, cart.id, state, m.key, dir);
  const mx = 30 * k, my = 12 * k, topY = Math.min(arena.y + arena.h - my, arena.y + 88 * k);
  const fx = fold(m.travel[0] * k, arena.x + mx + 64, arena.x + arena.w - mx - 64), fy = fold(m.travel[1] * k + arena.h * 0.65, topY, arena.y + arena.h - my);
  const dx = Math.round(fx - 64 * k), dy = Math.round(fy - GROUND * k);
  withClip(c, arena, () => {
    const lx = 0.6 * cos(la * 2.2), mask = new Uint8Array(arena.w * arena.h);
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
      if (!cell.part[y * 128 + x]) continue;
      const hgt = GROUND - y, sx = Math.round(dx + (x + hgt * lx) * k), sy = Math.round(dy + (GROUND - hgt * 0.28) * k);
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
        const ax = sx + i - arena.x, ay = sy + j - arena.y;
        if (ax >= 0 && ay >= 0 && ax < arena.w && ay < arena.h) mask[ay * arena.w + ax] = 1;
      }
    }
    for (let i = 0; i < mask.length; i++) if (mask[i]) px(c, arena.x + (i % arena.w), arena.y + Math.floor(i / arena.w), XRAY_INK.obsidian, 0.55);
    blit(c, shaded, 128, 128, dx, dy, k);
    if (boxesOn) {
      const R = (b: readonly number[], rgb: Rgb): void => strokeRect(c, { x: dx + b[0] * k, y: dy + b[1] * k, w: b[2] * k, h: b[3] * k }, rgb, 1, 2);
      R(cell.hurtbox, XRAY_INK.cobalt);
      if (cell.hitbox) R(cell.hitbox, XRAY_INK.vermilion);
      for (const a of Object.values(cell.anchors)) crosshair(c, dx + a[0] * k + (k >> 1), dy + a[1] * k + (k >> 1), 3 * k, XRAY_INK.brass);
    }
  });
  const bc = Math.max(7, Math.min(11, Math.round(arena.w / 56)));
  const bw = textWidth(cart.badge, bc) + 16;
  fill(c, { x: arena.x + arena.w - bw - 8, y: arena.y + 8, w: bw, h: bc + 10 }, XRAY_INK.vermilion);
  text(c, cart.badge, arena.x + arena.w - bw, arena.y + 13, XRAY_INK.vellum, bc);
  const ks = Math.max(14, Math.round(arena.h / 16)), kx = arena.x + 10, ky = arena.y + arena.h - 2 * ks - 14;
  const moving = state === 'walk' || state === 'run';
  const [fxv, fyv] = FACE[dir];
  keycap(c, kx + ks + 2, ky, ks, 'W', moving && fyv < -0.1, XRAY_INK.brass);
  keycap(c, kx, ky + ks + 2, ks, 'A', moving && fxv < -0.1, XRAY_INK.brass);
  keycap(c, kx + ks + 2, ky + ks + 2, ks, 'S', moving && fyv > 0.1, XRAY_INK.brass);
  keycap(c, kx + 2 * (ks + 2), ky + ks + 2, ks, 'D', moving && fxv > 0.1, XRAY_INK.brass);
  const acts: [string, string, boolean][] = [['J', 'ATK', state === 'attack'], ['K', 'JMP', state === 'jump_attack'], ['L', 'ROLL', state === 'dodge_roll']];
  acts.forEach(([kk, lab, on], i) => {
    const x = kx + 3 * (ks + 2) + 12 + i * (ks + textWidth(lab, 7) + 14);
    keycap(c, x, ky + ks + 2, ks, kk, on, XRAY_INK.vermilion);
    text(c, lab, x + ks + 4, ky + ks + 2 + (ks - 7) / 2, on ? XRAY_INK.vellum : XRAY_INK.dim, 7);
  });
  // atlas strip
  const at = { x: right.x + 6, y: arena.y + arena.h + 6, w: right.w - 12, h: right.y + right.h - arena.y - arena.h - 12 };
  const lab = Math.max(18, Math.round(at.w * 0.05));
  const cw = Math.floor((at.w - lab) / 6), ch = Math.floor(at.h / 8);
  for (let d = 0; d < 8; d++) {
    const fired = m.segIndex >= d;
    const y = at.y + d * ch;
    text(c, DIR_LABEL[d], at.x, y + (ch - 7) / 2, fired ? XRAY_INK.vellum : XRAY_INK.slate, Math.min(7, ch - 2));
    atlas.states.forEach((s, si) => {
      const x = at.x + lab + si * cw;
      strokeRect(c, { x, y, w: cw - 1, h: ch - 1 }, XRAY_INK.ground);
      if (!fired) return;
      const img = miniCell(atlas, s.id, d);
      const sc = Math.min((cw - 2) / CROP.w, (ch - 2) / CROP.h);
      const w = Math.max(1, Math.floor(CROP.w * sc)), h = Math.max(1, Math.floor(CROP.h * sc));
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
        const o = (Math.floor(yy / sc) * CROP.w + Math.floor(xx / sc)) * 4;
        if (img[o + 3]) px(c, x + 1 + ((cw - 2 - w) >> 1) + xx, y + 1 + yy, [img[o], img[o + 1], img[o + 2]]);
      }
      if (s.id === state && d === dir) strokeRect(c, { x, y, w: cw - 1, h: ch - 1 }, XRAY_INK.vermilion);
    });
  }
  const fsz = Math.max(16, Math.round(Math.min(c.w, c.h) / 18));
  const hand = cell.anchors.CF_Hand_R;
  const sq = (x: number, y: number): XrayRect => ({ x: Math.round(Math.max(0, Math.min(c.w - fsz, x - fsz / 2))), y: Math.round(Math.max(0, Math.min(c.h - fsz, y - fsz / 2))), w: fsz, h: fsz });
  return {
    cartridgeId: cart.id,
    focus: { left: sq(front.x + front.w * 0.55 + front.h * 0.14, front.y + front.h * 0.5), right: sq(dx + hand[0] * k, dy + hand[1] * k) },
    detail: { state, key: m.key, dir, dirName: DIR_LABEL[dir], segment: m.segIndex, phase: key.meta.phase, flags: key.flags, hurtbox: cell.hurtbox, hitbox: cell.hitbox, anchors: cell.anchors, arena: { x: Math.round(fx), y: Math.round(fy), scale: k }, badge: cart.badge, boxes: boxesOn },
  };
}

function withClipRet<T>(c: Canvas, r: XrayRect, fn: () => T): T {
  let out!: T;
  withClip(c, r, () => void (out = fn()));
  return out;
}
