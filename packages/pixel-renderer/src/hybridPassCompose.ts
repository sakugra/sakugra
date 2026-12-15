// Slice C2: deterministic hybrid multi-pass compositor (Blender passes -> Sakugra cutout looks).
// Pure: same inputs -> byte-identical RGBA. No Math.random, no clocks, no AI pixels.
// Kernels are compact re-statements of the C11 ASCII / E24 chalk / B06 burin looks, not ports.

export type CutoutMode = 'ascii_c11' | 'ink_lineart' | 'chalk_e24' | 'engraving_b06';
export const CUTOUT_MODES: readonly CutoutMode[] = ['ascii_c11', 'ink_lineart', 'chalk_e24', 'engraving_b06'];

export interface RgbaPass { width: number; height: number; rgba: Uint8Array | Uint8ClampedArray }

export interface HybridPasses {
  beauty: RgbaPass;
  /** Coverage = max(R,G,B)/255 * A/255, so each of 3 actors can own a colour channel. */
  charMask: RgbaPass;
  /** PNG-remapped normals: value/255 decodes to signed via N*2-1. */
  charNormal: RgbaPass;
  depthMist?: RgbaPass;
  lineart?: RgbaPass;
}

export interface HybridOptions {
  mode: CutoutMode;
  frame?: number;
  /** 1 = every frame, 2 = on twos: cutout noise is frozen across each pair of frames. */
  charHoldFrames?: 1 | 2;
  seed?: number;
  halation?: number; // 0..1 strength, default 0.35
  dispersion?: number; // 0..1, default 0.5
  grain?: number; // 0..1, default 0.03
  scrim?: number; // lower-third darkening 0..1, default 0.45
}

/** Decode a remapped [0..1] normal byte triple to signed [-1..1]. */
export function decodeNormalByte(v: number): number { return (v / 255) * 2 - 1; }

function hash(x: number, y: number, s: number): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const lum = (r: number, g: number, b: number): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

const CELL_W = 8;
const CELL_H = 12;

function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[y * w + Math.min(w - 1, Math.max(0, x + k))]!;
      tmp[y * w + x] = s / n;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, y + k)) * w + x]!;
      out[y * w + x] = s / n;
    }
  }
  return out;
}

export function composeHybridFrame(p: HybridPasses, o: HybridOptions): Uint8Array {
  const { width: W, height: H } = p.beauty;
  for (const [k, q] of [['charMask', p.charMask], ['charNormal', p.charNormal], ['depthMist', p.depthMist], ['lineart', p.lineart]] as const) {
    if (q && (q.width !== W || q.height !== H)) throw new Error(`hybridPassCompose: ${k} is ${q.width}x${q.height}, beauty is ${W}x${H}`);
  }
  const frame = o.frame ?? 0;
  const hold = o.charHoldFrames ?? 1;
  if (hold !== 1 && hold !== 2) throw new Error('charHoldFrames must be 1 or 2');
  const seed = (o.seed ?? 0) + Math.floor(frame / hold); // cutout noise frozen per hold group
  const N = W * H;
  const B = p.beauty.rgba, M = p.charMask.rgba, NR = p.charNormal.rgba;

  const cov = new Float32Array(N);
  const nx = new Float32Array(N), ny = new Float32Array(N), nz = new Float32Array(N);
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const q = i * 4;
    cov[i] = (Math.max(M[q]!, M[q + 1]!, M[q + 2]!) / 255) * (M[q + 3]! / 255);
    nx[i] = decodeNormalByte(NR[q]!); ny[i] = decodeNormalByte(NR[q + 1]!); nz[i] = decodeNormalByte(NR[q + 2]!);
    L[i] = lum(B[q]!, B[q + 1]!, B[q + 2]!);
  }

  // Plate = beauty, hazed by optional mist depth.
  const out = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) {
    const m = p.depthMist ? (p.depthMist.rgba[i * 4]! / 255) * 0.35 : 0;
    out[i * 3] = B[i * 4]! * (1 - m) + 24 * m;
    out[i * 3 + 1] = B[i * 4 + 1]! * (1 - m) + 26 * m;
    out[i * 3 + 2] = B[i * 4 + 2]! * (1 - m) + 34 * m;
  }

  const cut = new Float32Array(N * 3);
  if (o.mode === 'ascii_c11') cutAscii(cut, cov, nx, ny, nz, L, B, W, H);
  else {
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (cov[i]! <= 0) continue;
        let r = 0, g = 0, b = 0;
        if (o.mode === 'ink_lineart') [r, g, b] = ink(i, x, y, p, cov, nz, L, W, H);
        else if (o.mode === 'chalk_e24') {
          const lit = clamp01(L[i]! * 1.15);
          const on = hash(x, y, seed) < Math.pow(lit, 1.3) * 0.9 + 0.04;
          [r, g, b] = on ? [236, 229, 210] : [22, 20, 25];
        } else {
          // burin hatch bends with the decoded normal; line weight follows darkness.
          const phase = (x + y) / 3.2 + 2.6 * nx[i]! + 2.6 * ny[i]!;
          const inked = phase - Math.floor(phase) < clamp01(1 - L[i]!) * 0.85 + 0.1;
          [r, g, b] = inked ? [18, 15, 14] : [226, 214, 188];
        }
        cut[i * 3] = r; cut[i * 3 + 1] = g; cut[i * 3 + 2] = b;
      }
    }
  }
  for (let i = 0; i < N; i++) {
    const c = cov[i]!;
    if (c <= 0) continue;
    for (let k = 0; k < 3; k++) out[i * 3 + k] = out[i * 3 + k]! * (1 - c) + cut[i * 3 + k]! * c;
  }

  // 35mm halation: blurred beauty highlights (> 0.65) bleed warm red-orange.
  const hal = o.halation ?? 0.35;
  if (hal > 0) {
    const hi = new Float32Array(N);
    for (let i = 0; i < N; i++) hi[i] = L[i]! > 0.65 ? (L[i]! - 0.65) / 0.35 : 0;
    const bl = boxBlur(hi, W, H, Math.max(2, Math.round(W / 160)));
    for (let i = 0; i < N; i++) {
      const a = bl[i]! * hal * 255;
      out[i * 3] += a; out[i * 3 + 1] += a * 0.35; out[i * 3 + 2] += a * 0.12;
    }
  }

  // Chromatic dispersion: R and B planes shift opposite horizontally, blended with the original.
  const disp = o.dispersion ?? 0.5;
  const d = Math.max(1, Math.round(W / 480));
  const res = new Uint8Array(N * 4);
  const grain = o.grain ?? 0.03;
  const scrim = o.scrim ?? 0.45;
  for (let y = 0; y < H; y++) {
    const sy = clamp01((y / H - 0.72) / 0.28);
    const dark = 1 - scrim * sy * sy * (3 - 2 * sy);
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const rx = Math.min(W - 1, x + d), bx = Math.max(0, x - d);
      let r = out[i * 3]! * (1 - disp) + out[(y * W + rx) * 3]! * disp;
      let g = out[i * 3 + 1]!;
      let b = out[i * 3 + 2]! * (1 - disp) + out[(y * W + bx) * 3 + 2]! * disp;
      const n = (hash(x, y, frame + 0x51ed) - 0.5) * 2 * grain * 255; // film grain: real frame, never held
      r = r * dark + n; g = g * dark + n; b = b * dark + n;
      res[i * 4] = r < 0 ? 0 : r > 255 ? 255 : Math.round(r);
      res[i * 4 + 1] = g < 0 ? 0 : g > 255 ? 255 : Math.round(g);
      res[i * 4 + 2] = b < 0 ? 0 : b > 255 ? 255 : Math.round(b);
      res[i * 4 + 3] = 255;
    }
  }
  return res;
}

function ink(i: number, x: number, y: number, p: HybridPasses, cov: Float32Array, nz: Float32Array, L: Float32Array, W: number, H: number): [number, number, number] {
  // Matte silhouette with a rim light where the normal turns away from camera.
  const rim = Math.pow(clamp01(1 - nz[i]!), 2) * clamp01(L[i]! * 1.6);
  let r = 20 + 200 * rim, g = 18 + 170 * rim, b = 24 + 130 * rim;
  let la = 0;
  if (p.lineart) la = (p.lineart.rgba[i * 4 + 3]! / 255) * (1 - lum(p.lineart.rgba[i * 4]!, p.lineart.rgba[i * 4 + 1]!, p.lineart.rgba[i * 4 + 2]!));
  else { // shortcut: no lineart pass -> trace the mask edge; upgrade when Grease Pencil pass is always supplied
    const e = (xx: number, yy: number): number => cov[Math.min(H - 1, Math.max(0, yy)) * W + Math.min(W - 1, Math.max(0, xx))]!;
    la = clamp01(Math.abs(e(x + 1, y) - e(x - 1, y)) + Math.abs(e(x, y + 1) - e(x, y - 1)));
  }
  r *= 1 - la; g *= 1 - la; b *= 1 - la;
  return [r, g, b];
}

// Crisp 5x7 monospaced ASCII glyph bitmaps (centered inside 8x12 cells).
const ASCII_RAMP = [' ', '.', ':', '-', '=', '+', '*', '#', '%', '@'] as const;
const ASCII_EDGE = ['-', '\\', '|', '/'] as const;
const GLYPH_5X7: Record<string, readonly number[]> = {
  ' ': [0, 0, 0, 0, 0, 0, 0],
  '.': [0, 0, 0, 0, 0, 0b00100, 0b00100],
  ':': [0, 0b00100, 0b00100, 0, 0b00100, 0b00100, 0],
  '-': [0, 0, 0, 0b11111, 0, 0, 0],
  '=': [0, 0, 0b11111, 0, 0b11111, 0, 0],
  '+': [0, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0],
  '*': [0, 0b10101, 0b01110, 0b11111, 0b01110, 0b10101, 0],
  '#': [0b01010, 0b11111, 0b01010, 0b01010, 0b11111, 0b01010, 0],
  '%': [0b11001, 0b11010, 0b00100, 0b01000, 0b10110, 0b00110, 0],
  '@': [0b01110, 0b10001, 0b10111, 0b10101, 0b10111, 0b10000, 0b01110],
  '|': [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  '/': [0b00001, 0b00010, 0b00100, 0b00100, 0b01000, 0b10000, 0],
  '\\': [0b10000, 0b01000, 0b00100, 0b00100, 0b00010, 0b00001, 0],
};

function cutAscii(cut: Float32Array, cov: Float32Array, nx: Float32Array, ny: Float32Array, nz: Float32Array, L: Float32Array, B: Uint8Array | Uint8ClampedArray, W: number, H: number): void {
  for (let cy = 0; cy < H; cy += CELL_H) {
    for (let cx = 0; cx < W; cx += CELL_W) {
      const x1 = Math.min(W, cx + CELL_W), y1 = Math.min(H, cy + CELL_H);
      let n = 0, c = 0, gx = 0, gy = 0, l = 0, r = 0, g = 0, b = 0, rim = 0;
      for (let y = cy; y < y1; y++) {
        for (let x = cx; x < x1; x++) {
          const i = y * W + x;
          n++; c += cov[i]!;
          if (cov[i]! <= 0) continue;
          const s = (xx: number, yy: number): number => nz[Math.min(H - 1, Math.max(0, yy)) * W + Math.min(W - 1, Math.max(0, xx))]!;
          gx += (s(x + 1, y - 1) + 2 * s(x + 1, y) + s(x + 1, y + 1)) - (s(x - 1, y - 1) + 2 * s(x - 1, y) + s(x - 1, y + 1));
          gy += (s(x - 1, y + 1) + 2 * s(x, y + 1) + s(x + 1, y + 1)) - (s(x - 1, y - 1) + 2 * s(x, y - 1) + s(x + 1, y - 1));
          gx += nx[i]! * 0.4; gy += ny[i]! * 0.4;
          rim += 1 - Math.abs(nz[i]!);
          l += L[i]!; r += B[i * 4]!; g += B[i * 4 + 1]!; b += B[i * 4 + 2]!;
        }
      }
      const k = Math.max(1, c);
      const covered = c / n;
      if (covered < 0.25) continue;
      l /= k; r /= k; g /= k; b /= k; rim /= k;
      const mag = Math.hypot(gx, gy) / k;
      const ang = Math.atan2(gx, -gy);
      const q = Math.round(((ang + Math.PI) / Math.PI) * 4) % 4;
      const isEdge = mag > 0.35 || covered < 0.72;
      const tone = clamp01(l * 1.45 + rim * 0.35 + 0.14);
      const ch = isEdge ? ASCII_EDGE[q]! : ASCII_RAMP[Math.min(ASCII_RAMP.length - 1, Math.max(1, Math.floor(tone * ASCII_RAMP.length)))]!;
      const rows = GLYPH_5X7[ch] ?? GLYPH_5X7[':']!;
      const inkR = Math.min(255, r * 1.35 + 115 * tone + 38);
      const inkG = Math.min(255, g * 1.32 + 112 * tone + 36);
      const inkB = Math.min(255, b * 1.28 + 106 * tone + 38);
      const bgR = 11 + r * 0.14, bgG = 13 + g * 0.14, bgB = 18 + b * 0.16;
      for (let y = cy; y < y1; y++) {
        const gyi = y - cy - 2;
        const bits = gyi >= 0 && gyi < 7 ? rows[gyi]! : 0;
        for (let x = cx; x < x1; x++) {
          const i = y * W + x;
          if (cov[i]! <= 0) continue;
          const gxi = x - cx - 1;
          const on = gxi >= 0 && gxi < 5 && ((bits >> (4 - gxi)) & 1) === 1;
          cut[i * 3] = on ? inkR : bgR;
          cut[i * 3 + 1] = on ? inkG : bgG;
          cut[i * 3 + 2] = on ? inkB : bgB;
        }
      }
    }
  }
}

export interface ProvenanceInput { name: string; sha256: string; kind: 'pass_png' | 'audio_wav' }

/** sakugra.film_provenance_receipt.v1 — deterministic (no timestamps), zero-AI attestations. */
export function buildHybridProvenanceReceipt(args: { mode: CutoutMode | 'contact_sheet'; frames: number; charHoldFrames: 1 | 2; inputs: ProvenanceInput[]; outputSha256?: string }) {
  return {
    schema: 'sakugra.film_provenance_receipt.v1' as const,
    tool: 'sakugra_hybrid_compose',
    mode: args.mode,
    frames: args.frames,
    char_hold_frames: args.charHoldFrames,
    inputs: [...args.inputs].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    output_sha256: args.outputSha256 ?? null,
    ai_generated_pixels: 0 as const,
    ai_generated_samples: 0 as const,
  };
}
