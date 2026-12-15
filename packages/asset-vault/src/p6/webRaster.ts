/**
 * P6 deterministic website raster (part of `visual.vfx.p6_deterministic_webkit`): a zero-AI RGBA8 frame of
 * the live Sakugra editorial site for Act IV reels, as synchronized desktop (1280x800) + phone (390x844)
 * viewport cards: hairline rules, 5x7 bitmap serif-vs-sans type, the vermilion primary pill, K/V/C drum
 * discs, and a 3-drum hero plate whose registration (Technique A), flick slip (D) and raking burin light
 * (B, plus the loupe at `cursorUV`) come from `evalScrollTechnique`.
 * Browser-clean; transcendentals from `@sakugra/contracts` detMath only, no RNG.
 */
import { PI, cos, exp, log, sin } from '@sakugra/contracts';
import { subjectContours } from './strokes.ts';
import { WEB_TOKENS, c01, evalScrollTechnique, layoutWebArchetype, parseColor, type Rgba, type WebBox, type WebTokens } from './webKit.ts';

/** 5x7 bitmap glyphs, one base-32 digit per row (MSB = left column). */
const GLYPH_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-$/:,';
const GLYPH_ROWS = 'ehhvhhh uhhuhhu ehggghe sihhhis vgguggv vgguggg ehgnhhf hhhvhhh e44444e 72222ic hikokih ggggggv hrllhhh hhpljhh ehhhhhe uhhuggg ehhhlid uhhukih fgge11u v444444 hhhhhhe hhhhha4 hhhllla hha4ahh hha4444 v1248gv ehjlphe 4c4444e eh1248v v2421he 26aiv22 vgu11he 68guhhe v124888 ehhehhe ehhf12c 00000cc 000v000 4fke5u4 01248g0 0cc0cc0 0000448'.split(' ');

interface Ctx { w: number; h: number; d: Uint8Array; cx0: number; cy0: number; cx1: number; cy1: number }

function blend(c: Ctx, x: number, y: number, rgb: Rgba, cov = 1): void {
  if (x < c.cx0 || y < c.cy0 || x >= c.cx1 || y >= c.cy1) return;
  const a = c01(cov) * rgb[3];
  if (a <= 0) return;
  const k = (y * c.w + x) * 4;
  for (let i = 0; i < 3; i++) c.d[k + i] = Math.round(c.d[k + i] + (rgb[i] - c.d[k + i]) * a);
}
function rect(c: Ctx, x: number, y: number, w: number, h: number, rgb: Rgba): void {
  const x0 = Math.max(c.cx0, Math.round(x)), y0 = Math.max(c.cy0, Math.round(y)), x1 = Math.min(c.cx1, Math.round(x + w)), y1 = Math.min(c.cy1, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) blend(c, xx, yy, rgb);
}
/** Anti-aliased capsule / disc / round rect via a signed distance: `r` = corner radius. */
function roundRect(c: Ctx, x: number, y: number, w: number, h: number, r: number, rgb: Rgba, ring = 0): void {
  const hx = w / 2, hy = h / 2, mx = x + hx, my = y + hy, rr = Math.min(r, hx, hy);
  for (let yy = Math.max(c.cy0, Math.floor(y)); yy < Math.min(c.cy1, Math.ceil(y + h)); yy++) {
    for (let xx = Math.max(c.cx0, Math.floor(x)); xx < Math.min(c.cx1, Math.ceil(x + w)); xx++) {
      const qx = Math.abs(xx + 0.5 - mx) - (hx - rr), qy = Math.abs(yy + 0.5 - my) - (hy - rr);
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
      blend(c, xx, yy, rgb, ring > 0 ? c01(0.5 - d) * c01(d + ring + 0.5) : c01(0.5 - d));
    }
  }
}
function text(c: Ctx, s: string, x: number, y: number, dot: number, rgb: Rgba, serif: boolean, italic: boolean): number {
  let px = Math.round(x);
  for (const ch of s.toUpperCase()) {
    const gi = GLYPH_CHARS.indexOf(ch), rows = gi >= 0 ? GLYPH_ROWS[gi] : '0000000';
    for (let r = 0; r < 7; r++) {
      const bits = parseInt(rows[r], 32), sh = italic ? Math.round(((6 - r) * dot) / 4) : 0;
      for (let col = 0; col < 5; col++) {
        if (!((bits >> (4 - col)) & 1)) continue;
        rect(c, px + col * dot + sh, y + r * dot, dot, dot, rgb);
        const stem = r === 6 ? (parseInt(rows[5], 32) >> (4 - col)) & 1 : r === 0 ? (parseInt(rows[1], 32) >> (4 - col)) & 1 : 0;
        if (serif && stem && dot >= 2) rect(c, px + col * dot + sh - dot / 2, y + r * dot + (r ? dot - Math.max(1, dot / 3) : 0), dot * 2, Math.max(1, dot / 3), rgb);
      }
    }
    px += 6 * dot;
  }
  return px;
}

const hash01 = (i: number, s: number): number => {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(s, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2d);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export interface WebShowcaseOptions {
  readonly width: number;
  readonly height: number;
  /** Page scroll `0..1` (both viewport cards scroll in sync). */
  readonly scrollProgress: number;
  /** Scroll velocity (scroll-engine units): flicks slip the vermilion drum (Technique D). */
  readonly scrollVelocity: number;
  /** Loupe centre on the hero plate (Technique B). */
  readonly cursorUV?: readonly [number, number];
  readonly heroPlateRgba?: Uint8Array;
  readonly heroPlateW?: number;
  readonly heroPlateH?: number;
}

interface Plate { rgba: Uint8Array; w: number; h: number }

/** Procedural 3-drum hero plate (multiply): vermilion sun, cobalt swallow-crane contours, key burin rings lit by Technique B. */
function proceduralPlate(w: number, h: number, sp: number, vel: number): Plate {
  const d = new Uint8Array(w * h * 4), paper = parseColor(WEB_TOKENS['--sheet']), verm = parseColor(WEB_TOKENS['--verm']), cob = parseColor(WEB_TOKENS['--cobalt']), ink = parseColor(WEB_TOKENS['--ink']);
  const A = evalScrollTechnique('A', c01(sp * 4), vel, { exit: true }), D = evalScrollTechnique('D', sp, vel), Bt = evalScrollTechnique('B', sp, vel);
  const k = Math.max(1, w / 360), wt = Bt.weights!, lx = wt.xp - wt.xn, ly = wt.yp - wt.yn;
  const sx = 0.575 * w, sy = 0.36 * h, sr = 0.2 * h;
  const vx = Math.round(A.vermilion![0] * k), vy = Math.round((A.vermilion![1] + D.regY!) * k), cx = Math.round(A.cobalt![0] * k), cy = Math.round(A.cobalt![1] * k);
  const crane = subjectContours('swallow_crane', 256), cmask = new Uint8Array(w * h), lw = Math.max(1, Math.round(1.5 * k));
  for (const pl of crane.polylines) for (let i = 0; i + 3 < pl.points.length; i += 2) {
    const steps = Math.ceil(Math.hypot(pl.points[i + 2] - pl.points[i], pl.points[i + 3] - pl.points[i + 1]) * (w / 256)) + 1;
    for (let s = 0; s <= steps; s++) {
      const X = Math.round(((pl.points[i] + ((pl.points[i + 2] - pl.points[i]) * s) / steps) / 256) * w * 0.75 + w * 0.125 + cx);
      const Y = Math.round(((pl.points[i + 1] + ((pl.points[i + 3] - pl.points[i + 1]) * s) / steps) / 256) * h + cy);
      for (let yy = Y; yy < Y + lw; yy++) for (let xx = X; xx < X + lw; xx++) if (xx >= 0 && yy >= 0 && xx < w && yy < h) cmask[yy * w + xx] = 1;
    }
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = paper[0], g = paper[1], b = paper[2];
    const mul = (c: Rgba, a: number): void => { r *= 1 - a + (a * c[0]) / 255; g *= 1 - a + (a * c[1]) / 255; b *= 1 - a + (a * c[2]) / 255; };
    const dv = Math.hypot(x + 0.5 - sx - vx, y + 0.5 - sy - vy);
    mul(verm, c01(sr - dv + 0.5));
    if (cmask[y * w + x]) mul(cob, 1);
    const dk = Math.hypot(x + 0.5 - sx, y + 0.5 - sy), ringPhase = (dk / (4 * k)) % 1;
    if (dk > sr * 1.05 && dk < sr * 1.6 && ringPhase < 0.28) {
      mul(ink, 0.85);
      const nx = (x + 0.5 - sx) / dk, ny = -(y + 0.5 - sy) / dk, lit = Math.max(0, nx * lx + ny * ly) * 0.55 + wt.z * 0.2;
      r += (255 - r) * lit; g += (208 - g) * lit * 0.9; b += (138 - b) * lit * 0.6;
    }
    const o = (y * w + x) * 4;
    d[o] = Math.round(r); d[o + 1] = Math.round(g); d[o + 2] = Math.round(b); d[o + 3] = 255;
  }
  return { rgba: d, w, h };
}

function drawBoxes(c: Ctx, boxes: readonly WebBox[], ox: number, oy: number, k: number, o: WebShowcaseOptions): void {
  const col = (t?: string): Rgba => parseColor(t ? (t.startsWith('--') ? (WEB_TOKENS as WebTokens)[t] : t) : WEB_TOKENS['--ink']);
  for (const b of boxes) {
    const x = ox + b.x * k, y = oy + b.y * k, w = b.w * k, h = b.h * k;
    if (y > c.cy1 || y + h < c.cy0) continue;
    const ink = col(b.ink), fill = col(b.fill), hair = Math.max(1, Math.round(k));
    const label = (s: string, bx: number, by: number, bw: number, bh: number, rgb: Rgba, center = false): void => {
      const dot = Math.max(1, Math.floor(Math.min((bh * 0.7) / 7, bw / Math.max(1, s.length * 6 - 1))));
      const maxChars = Math.max(1, Math.floor((bw + dot) / (6 * dot)));
      const draw = s.length > maxChars ? s.slice(0, maxChars) : s;
      const tw = Math.max(0, draw.length * 6 - 1) * dot;
      const tx = center ? bx + Math.max(0, (bw - tw) / 2) : bx;
      text(c, draw, tx, by + (bh - 7 * dot) / 2, dot, rgb, b.font === 'serif', !!b.italic);
    };
    switch (b.role) {
      case 'ground': rect(c, x, y, w, h, fill); break;
      case 'rule': case 'tick': rect(c, x, y, Math.max(w, 1), Math.max(h, 1), fill); break;
      case 'seal': roundRect(c, x, y, w, h, w / 2, fill); roundRect(c, x + w * 0.2, y + h * 0.2, w * 0.6, h * 0.6, w, col('--proof-white'), hair); break;
      case 'label': case 'headline': case 'numeral': label(b.label ?? '', x, y, w, h, ink); break;
      case 'text': case 'caption': {
        const lh = Math.max(3, (b.role === 'caption' ? 16 : 26) * k);
        for (let i = 0, yy = y; yy + lh * 0.5 <= y + h + 0.5; i++, yy += lh) rect(c, x, yy + lh * 0.3, w * (0.62 + 0.36 * hash01(i, b.x | 0)), Math.max(1, lh * 0.32), [ink[0], ink[1], ink[2], 0.55]);
        break;
      }
      case 'pill': {
        const lbl = b.label ?? '';
        const dot = Math.max(1, Math.floor(Math.min((20 * k * 0.7) / 7, Math.max(1, w - h) / Math.max(1, lbl.length * 6 - 1))));
        const pad = Math.max(h * 0.45, 6);
        const needW = Math.max(0, lbl.length * 6 - 1) * dot + pad * 2;
        let maxW = Math.max(w, c.cx1 - x - Math.max(4, 12 * k));
        for (const sib of boxes) {
          if (sib !== b && sib.x > b.x && Math.abs(sib.y - b.y) < Math.max(b.h, sib.h) * 0.85) {
            maxW = Math.min(maxW, ox + sib.x * k - x - Math.max(4, 8 * k));
          }
        }
        const pw = k >= 0.22 ? Math.max(Math.min(w, maxW), Math.min(maxW, Math.max(w, needW))) : w;
        roundRect(c, x, y, pw, h, h / 2, fill);
        roundRect(c, x, y, pw, h, h / 2, b.fill === '--verm' ? fill : col('--ink'), hair);
        label(lbl, x + pad, y, Math.max(1, pw - pad * 2), h, ink, true);
        break;
      }
      case 'disc': {
        const r = 12 * k, cx = x + w / 2, cy = y + h / 2;
        roundRect(c, cx - r, cy - r, 2 * r, 2 * r, r, fill);
        label(b.label ?? '', cx - r * 0.5, cy - r * 0.6, r, r * 1.2, ink);
        break;
      }
      case 'scrub': {
        rect(c, x, y + h / 2 + 3 * k, w, hair, ink);
        for (let i = 0; i <= 10; i++) rect(c, x + (w - hair) * (i / 10), y + h / 2 - 3 * k, hair, 6 * k, ink);
        const tx = x + w * c01(o.scrollProgress), s = 7 * k;
        for (let yy = Math.floor(y + h / 2 - s); yy <= y + h / 2 + s; yy++) for (let xx = Math.floor(tx - s); xx <= tx + s; xx++) blend(c, xx, yy, ink, c01(s - Math.abs(xx + 0.5 - tx) - Math.abs(yy + 0.5 - (y + h / 2)) + 0.5));
        break;
      }
      case 'stage': {
        const pw = Math.max(1, Math.round(w)), ph = Math.max(1, Math.round(h));
        const px0 = Math.round(x), py0 = Math.round(y);
        const hasPlate = !!(o.heroPlateRgba && o.heroPlateW && o.heroPlateH);
        const src: Plate = hasPlate
          ? { rgba: o.heroPlateRgba!, w: o.heroPlateW!, h: o.heroPlateH! }
          : proceduralPlate(pw, ph, o.scrollProgress, o.scrollVelocity);
        let fx = 0, fy = 0, fw = pw, fh = ph;
        if (hasPlate) {
          rect(c, px0, py0, pw, ph, col('--plate'));
          const s = Math.min(pw / src.w, ph / src.h);
          fw = Math.max(1, src.w * s);
          fh = Math.max(1, src.h * s);
          fx = (pw - fw) / 2;
          fy = (ph - fh) / 2;
        }
        const sampleBox = (u0: number, v0: number, u1: number, v1: number): Rgba => {
          const sx0 = Math.max(0, Math.min(src.w - 1e-4, u0 * src.w)), sx1 = Math.max(sx0 + 1e-4, Math.min(src.w, u1 * src.w));
          const sy0 = Math.max(0, Math.min(src.h - 1e-4, v0 * src.h)), sy1 = Math.max(sy0 + 1e-4, Math.min(src.h, v1 * src.h));
          if (sx1 - sx0 <= 1 && sy1 - sy0 <= 1) {
            const uc = (sx0 + sx1) * 0.5 - 0.5, vc = (sy0 + sy1) * 0.5 - 0.5;
            const ix = Math.max(0, Math.min(src.w - 1, Math.floor(uc))), iy = Math.max(0, Math.min(src.h - 1, Math.floor(vc)));
            const jx = Math.min(src.w - 1, ix + 1), jy = Math.min(src.h - 1, iy + 1);
            const tx = Math.max(0, uc - ix), ty = Math.max(0, vc - iy);
            const q00 = (iy * src.w + ix) * 4, q10 = (iy * src.w + jx) * 4, q01 = (jy * src.w + ix) * 4, q11 = (jy * src.w + jx) * 4;
            const ch = (off: number): number => (src.rgba[q00 + off] * (1 - tx) + src.rgba[q10 + off] * tx) * (1 - ty)
              + (src.rgba[q01 + off] * (1 - tx) + src.rgba[q11 + off] * tx) * ty;
            return [ch(0), ch(1), ch(2), ch(3) / 255];
          }
          const ix0 = Math.floor(sx0), ix1 = Math.min(src.w - 1, Math.floor(sx1 - 1e-6));
          const iy0 = Math.floor(sy0), iy1 = Math.min(src.h - 1, Math.floor(sy1 - 1e-6));
          let sr = 0, sg = 0, sb = 0, sa = 0, wt = 0;
          for (let sy = iy0; sy <= iy1; sy++) {
            const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
            for (let sx = ix0; sx <= ix1; sx++) {
              const wxy = wy * (Math.min(sx + 1, sx1) - Math.max(sx, sx0)), q = (sy * src.w + sx) * 4;
              sr += src.rgba[q] * wxy; sg += src.rgba[q + 1] * wxy; sb += src.rgba[q + 2] * wxy; sa += src.rgba[q + 3] * wxy; wt += wxy;
            }
          }
          const inv = wt > 0 ? 1 / wt : 1;
          return [sr * inv, sg * inv, sb * inv, (sa * inv) / 255];
        };
        const du = 1 / fw, dv = 1 / fh;
        for (let yy = 0; yy < ph; yy++) {
          const v0 = (yy - fy) * dv, v1 = (yy + 1 - fy) * dv;
          if (v1 <= 0 || v0 >= 1) continue;
          for (let xx = 0; xx < pw; xx++) {
            const u0 = (xx - fx) * du, u1 = (xx + 1 - fx) * du;
            if (u1 <= 0 || u0 >= 1) continue;
            blend(c, px0 + xx, py0 + yy, sampleBox(Math.max(0, u0), Math.max(0, v0), Math.min(1, u1), Math.min(1, v1)));
          }
        }
        if (o.cursorUV && b.id === 'stage') {
          const [u, v] = o.cursorUV, R = 0.15 * pw, lcx = px0 + u * pw, lcy = py0 + v * ph;
          const xMin = Math.max(px0, Math.floor(lcx - R - 6 * k)), xMax = Math.min(px0 + pw - 1, Math.ceil(lcx + R + 6 * k));
          const yMin = Math.max(py0, Math.floor(lcy - R - 6 * k)), yMax = Math.min(py0 + ph - 1, Math.ceil(lcy + R + 6 * k));
          for (let yy = yMin; yy <= yMax; yy++) for (let xx = xMin; xx <= xMax; xx++) {
            const dd = Math.hypot(xx + 0.5 - lcx, yy + 0.5 - lcy);
            if (dd <= R) {
              const su = ((px0 + u * pw + (xx + 0.5 - lcx) * 0.5) - (px0 + fx)) / fw;
              const sv = ((py0 + v * ph + (yy + 0.5 - lcy) * 0.5) - (py0 + fy)) / fh;
              if (su >= 0 && su <= 1 && sv >= 0 && sv <= 1) blend(c, xx, yy, sampleBox(su - 0.25 * du, sv - 0.25 * dv, su + 0.25 * du, sv + 0.25 * dv));
              else blend(c, xx, yy, col('--plate'));
            } else if (dd <= R + 1 * k || (dd > R + 4 * k && dd <= R + 5 * k)) blend(c, xx, yy, col('--ink'));
            else if (dd <= R + 4 * k) blend(c, xx, yy, col('--plate'));
          }
        }
        if (hasPlate) roundRect(c, px0, py0, pw, ph, 0, col('--ink'), hair);
        break;
      }
      case 'plate': {
        rect(c, x, y, w, h, col('--plate'));
        const set = subjectContours('gothic_vault', 256), s = (h * 0.86) / 256, gx = x + (w - 256 * s) / 2, gy = y + h * 0.07, cob = col('--cobalt');
        for (const pl of set.polylines) for (let i = 0; i + 3 < pl.points.length; i += 2) {
          const n = Math.ceil(Math.hypot(pl.points[i + 2] - pl.points[i], pl.points[i + 3] - pl.points[i + 1]) * s) + 1;
          for (let j = 0; j <= n; j++) blend(c, Math.round(gx + (pl.points[i] + ((pl.points[i + 2] - pl.points[i]) * j) / n) * s), Math.round(gy + (pl.points[i + 1] + ((pl.points[i + 3] - pl.points[i + 1]) * j) / n) * s), cob);
        }
        roundRect(c, x, y, w, h, 0, col('--ink'), hair);
        break;
      }
      case 'arch': {
        const r = w / 2;
        for (let t = 0; t < 2; t++) {
          const inset = t * 0.12 * w, rr = r - inset;
          rect(c, x + inset, y + r, hair, h - r, ink); rect(c, x + w - inset - hair, y + r, hair, h - r, ink);
          for (let i = 0; i <= 720; i++) { const a = (i / 720) * PI; blend(c, Math.round(x + r - rr * cos(a)), Math.round(y + r - rr * sin(a)), ink); }
        }
        break;
      }
      case 'flute': {
        for (let xx = Math.floor(x); xx < x + w; xx++) {
          const f = (xx + 0.5 - x) / w, shade = 0.35 + 0.65 * sin(PI * c01(f));
          rect(c, xx, y, 1, h, [fill[0] * shade + 60 * (1 - shade), fill[1] * shade + 20 * (1 - shade), fill[2] * shade + 140 * (1 - shade), 0.85]);
        }
        break;
      }
      case 'specimen': {
        for (let xx = Math.floor(x); xx < x + w; xx++) {
          const s = (xx + 0.5 - x) / w, half = Math.max(0.5, (h * 0.18 * exp(0.7 * log(Math.max(1e-6, sin(PI * s))))) / 2), cy = y + h / 2 + h * 0.2 * sin(2 * PI * s);
          rect(c, xx, cy - half, 1, half * 2, ink);
        }
        break;
      }
    }
  }
}

const bx = (id: string, role: WebBox['role'], x: number, y: number, w: number, h: number, more: Partial<WebBox> = {}): WebBox => ({ id, role, x, y, w, h, ...more });

/** Desktop + mobile page: hero archetype, an Act I band with a ruled plate, the pricing ledger, the closing band. */
function pageBoxes(desktop: boolean): { boxes: WebBox[]; vw: number; vh: number; pageH: number } {
  const vw = desktop ? 1280 : 390, vh = desktop ? 800 : 844, hero = layoutWebArchetype(desktop ? 'desktop_editorial_split' : 'mobile_above_fold', vw, vh), heroH = desktop ? 752 : 742;
  const g = desktop ? 40 : 20, actH = desktop ? 640 : 760, pw = desktop ? 560 : vw - 30, ph = pw * 0.75;
  const act: WebBox[] = [bx('act_ground', 'ground', 0, heroH, vw, actH, { fill: '--vellum' }), bx('act_rule', 'rule', 0, heroH, vw, 1, { fill: '--rule' }),
    bx('act_num', 'numeral', g, heroH + 40, 60, 48, { label: 'I', font: 'serif', italic: true, ink: '--ink' }),
    bx('act_h2', 'headline', g, heroH + 104, desktop ? 520 : vw - 2 * g, 36, { label: 'The rig draws first', font: 'serif', ink: '--ink' }),
    bx('act_body', 'text', g, heroH + 160, desktop ? 520 : vw - 2 * g, desktop ? 140 : 130, { ink: '--ink-2' }),
    bx('act_plate', 'plate', desktop ? vw - g - pw : 15, desktop ? heroH + 40 : heroH + 310, pw, ph)];
  const ledgerY = heroH + actH, ledgerH = desktop ? 640 : 720;
  const ledger = layoutWebArchetype('ruled_pricing_ledger', vw, ledgerH).map((b) => ({ ...b, y: b.y + ledgerY }));
  const closeY = ledgerY + ledgerH, close = [bx('close', 'ground', 0, closeY, vw, 280, { fill: '--ink' }), bx('close_h', 'headline', g, closeY + 80, vw - 2 * g, 36, { label: 'Same input, same pixels.', font: 'serif', italic: true, ink: '--rag' })];
  return { boxes: [...hero, ...act, ...ledger, ...close], vw, vh, pageH: closeY + 280 };
}

/**
 * A deterministic RGBA8 frame of the live editorial site: synchronized desktop (1280x800) and phone
 * (390x844) viewport cards, both scrolled to `scrollProgress`, on a sheet ground. Portrait frames
 * stack the cards; landscape frames set them side by side.
 */
export function rasterizeWebShowcaseRgba(opts: WebShowcaseOptions): Uint8Array {
  const W = Math.round(opts.width), H = Math.round(opts.height);
  if (!(W > 0 && H > 0)) throw new Error(`p6.rasterizeWebShowcaseRgba: bad size ${opts.width}x${opts.height}`);
  const c: Ctx = { w: W, h: H, d: new Uint8Array(W * H * 4), cx0: 0, cy0: 0, cx1: W, cy1: H };
  const bg = parseColor(WEB_TOKENS['--sheet']);
  for (let i = 0; i < W * H; i++) { c.d[i * 4] = bg[0]; c.d[i * 4 + 1] = bg[1]; c.d[i * 4 + 2] = bg[2]; c.d[i * 4 + 3] = 255; }
  const m = Math.round(Math.min(W, H) * 0.055), portrait = H >= W, desk = pageBoxes(true), mob = pageBoxes(false);
  let dk: number, mk: number, dx: number, dy: number, mx: number, my: number;
  if (portrait) {
    dk = (W - 2 * m) / desk.vw; dx = m; dy = m;
    mk = Math.min((H - 3 * m - desk.vh * dk) / mob.vh, (W - 2 * m) / mob.vw); mx = (W - mob.vw * mk) / 2; my = 2 * m + desk.vh * dk;
  } else {
    mk = (H - 2 * m) / mob.vh; mx = W - m - mob.vw * mk; my = m;
    dk = Math.min((mx - 2 * m) / desk.vw, (H - 2 * m) / desk.vh); dx = m; dy = (H - desk.vh * dk) / 2;
  }
  const ink = parseColor(WEB_TOKENS['--ink']), sp = c01(opts.scrollProgress);
  for (const [pg, k, x, y] of [[desk, dk, dx, dy], [mob, mk, mx, my]] as const) {
    const cw = Math.round(pg.vw * k), ch = Math.round(pg.vh * k), x0 = Math.round(x), y0 = Math.round(y);
    Object.assign(c, { cx0: Math.max(0, x0), cy0: Math.max(0, y0), cx1: Math.min(W, x0 + cw), cy1: Math.min(H, y0 + ch) });
    drawBoxes(c, pg.boxes, x0, y0 - sp * (pg.pageH - pg.vh) * k, k, opts);
    Object.assign(c, { cx0: 0, cy0: 0, cx1: W, cy1: H });
    roundRect(c, x0 - 1, y0 - 1, cw + 2, ch + 2, 0, ink, 1);
  }
  return c.d;
}
