/**
 * Reusable Math Reel Kit (`mathReelKit.ts`).
 *
 * Pure deterministic Float64 math helpers using `@sakugra/contracts` `detMath`:
 *  - `eulerMaclaurinZeta(sigma, t, N = 64, M = 10)` avoiding Borwein cancellation
 *  - Linear `Float32Array` HDR hairline trail accumulator + Reinhard tonemapper
 *  - `MathExprNode` AST, `evalMathExpr`, `parseMathExpr`, `formatMathExpr`, `verifyMathStep`
 *  - `MathReelSpec` & 5 deterministic curve trajectory renderers
 *
 * Zero AI pixels, zero `node:*` imports, zero non-deterministic `Math.*` transcendentals.
 */
import {
  PI,
  TAU,
  Xoshiro128,
  clamp,
  clamp01,
  cos,
  exp,
  log,
  pow,
  sin,
  smoothstep,
  tan,
} from '@sakugra/contracts';

// ------------------------------------------------------------ Riemann Zeta (Euler-Maclaurin)

export interface ComplexValue {
  readonly re: number;
  readonly im: number;
}

/** First 15 non-trivial Riemann zeta zeros rho_k = 1/2 + i*t_k (Odlyzko / LMFDB float64 precision). */
export const RIEMANN_ZEROS_T: readonly number[] = [
  14.134725141734693,
  21.022039638771555,
  25.010857580145688,
  30.424876125859513,
  32.935061587739189,
  37.586178158825671,
  40.918719012147495,
  43.327073280914999,
  48.005150881167160,
  49.773832477672302,
  52.970321477714461,
  56.446247697063394,
  59.347044002602353,
  60.831778524609810,
  65.112544048081607,
];

/** Exact float64 coefficients B_{2k} / (2k)! for k = 1..12. */
const BERNOULLI_COEFFS: readonly number[] = [
  (1 / 6) / 2,
  (-1 / 30) / 24,
  (1 / 42) / 720,
  (-1 / 30) / 40320,
  (5 / 66) / 3628800,
  (-691 / 2730) / 479001600,
  (7 / 6) / 87178291200,
  (-3617 / 510) / 20922789888000,
  (43867 / 798) / 6402373705728000,
  (-174611 / 330) / 2432902008176640000,
  (854513 / 138) / 1124000727777607680000,
  (-236364091 / 2730) / 620448401733239439360000,
];

const LN_CACHE_MAX = 256;
const LN_TABLE = new Float64Array(LN_CACHE_MAX + 1);
for (let n = 1; n <= LN_CACHE_MAX; n++) {
  LN_TABLE[n] = log(n);
}

function fastLn(n: number): number {
  return n <= LN_CACHE_MAX ? LN_TABLE[n] : log(n);
}

export function complexAbs(z: ComplexValue): number {
  return Math.sqrt(z.re * z.re + z.im * z.im);
}

/**
 * Evaluate the Riemann zeta function zeta(sigma + i*t) via Euler-Maclaurin summation
 * with N direct terms and M Bernoulli correction terms (avoiding Borwein cancellation).
 * Default N = 64, M = 10 achieves < 1e-12 accuracy across the critical strip for t in [0, 75].
 */
export function eulerMaclaurinZeta(
  sigma: number,
  t: number,
  N = 64,
  M = 10,
): ComplexValue {
  if (!Number.isInteger(N) || N < 1) throw new RangeError(`eulerMaclaurinZeta: N must be integer >= 1, got ${N}`);
  if (!Number.isInteger(M) || M < 0 || M > BERNOULLI_COEFFS.length) {
    throw new RangeError(`eulerMaclaurinZeta: M must be integer in [0, ${BERNOULLI_COEFFS.length}], got ${M}`);
  }
  if (!Number.isFinite(sigma) || !Number.isFinite(t)) return { re: NaN, im: NaN };
  if (sigma === 1 && t === 0) return { re: Infinity, im: 0 };

  let sumRe = N >= 2 ? 1 : 0;
  let sumIm = 0;
  for (let n = 2; n < N; n++) {
    const lnN = fastLn(n);
    const mag = exp(-sigma * lnN);
    const ang = t * lnN;
    sumRe += mag * cos(ang);
    sumIm -= mag * sin(ang);
  }

  const lnUpper = fastLn(N);
  const nMag = N === 1 ? 1 : exp(-sigma * lnUpper);
  const nAng = t * lnUpper;
  const nPowRe = nMag * cos(nAng);
  const nPowIm = -nMag * sin(nAng);

  // Integral remainder: N^(1 - s) / (s - 1)
  const sr1 = sigma - 1;
  const denom = sr1 * sr1 + t * t;
  const numRe = N * nPowRe;
  const numIm = N * nPowIm;
  sumRe += (numRe * sr1 + numIm * t) / denom;
  sumIm += (numIm * sr1 - numRe * t) / denom;

  // Trapezoidal endpoint: +0.5 * N^(-s)
  sumRe += 0.5 * nPowRe;
  sumIm += 0.5 * nPowIm;

  if (M >= 1) {
    const invN = 1 / N;
    const invN2 = invN * invN;
    let prodRe = (sigma * nPowRe - t * nPowIm) * invN;
    let prodIm = (sigma * nPowIm + t * nPowRe) * invN;
    sumRe += BERNOULLI_COEFFS[0] * prodRe;
    sumIm += BERNOULLI_COEFFS[0] * prodIm;

    for (let k = 2; k <= M; k++) {
      const a = sigma + (2 * k - 3);
      const b = sigma + (2 * k - 2);
      const mRe = (a * b - t * t) * invN2;
      const mIm = (a + b) * t * invN2;
      const nextRe = prodRe * mRe - prodIm * mIm;
      const nextIm = prodRe * mIm + prodIm * mRe;
      prodRe = nextRe;
      prodIm = nextIm;
      const coeff = BERNOULLI_COEFFS[k - 1];
      sumRe += coeff * prodRe;
      sumIm += coeff * prodIm;
    }
  }

  return { re: sumRe, im: sumIm };
}

// ------------------------------------------------------------ Linear HDR Hairline Accumulator

export interface HdrCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

export type HdrColor = readonly [number, number, number];

export function createHdrCanvas(width: number, height: number): HdrCanvas {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`createHdrCanvas: invalid dimensions ${width}x${height}`);
  }
  return { width, height, data: new Float32Array(width * height * 3) };
}

export function clearHdrCanvas(canvas: HdrCanvas): void {
  canvas.data.fill(0);
}

export function splatHdrSubpixel(
  canvas: HdrCanvas,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const { width, height, data } = canvas;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < -1 || x0 >= width || y0 < -1 || y0 >= height) return;
  const fx = x - x0;
  const fy = y - y0;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  if (x0 >= 0 && y0 >= 0) {
    const o = (y0 * width + x0) * 3;
    data[o] += r * w00; data[o + 1] += g * w00; data[o + 2] += b * w00;
  }
  if (x0 + 1 >= 0 && x0 + 1 < width && y0 >= 0) {
    const o = (y0 * width + x0 + 1) * 3;
    data[o] += r * w10; data[o + 1] += g * w10; data[o + 2] += b * w10;
  }
  if (x0 >= 0 && y0 + 1 >= 0 && y0 + 1 < height) {
    const o = ((y0 + 1) * width + x0) * 3;
    data[o] += r * w01; data[o + 1] += g * w01; data[o + 2] += b * w01;
  }
  if (x0 + 1 >= 0 && x0 + 1 < width && y0 + 1 >= 0 && y0 + 1 < height) {
    const o = ((y0 + 1) * width + x0 + 1) * 3;
    data[o] += r * w11; data[o + 1] += g * w11; data[o + 2] += b * w11;
  }
}

/** Liang-Barsky clip of segment (x0,y0)-(x1,y1) against [minX,maxX] x [minY,maxY]. */
function clipSegment(
  x0: number, y0: number, x1: number, y1: number,
  minX: number, minY: number, maxX: number, maxY: number,
): [number, number, number, number] | null {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  const checks: readonly [number, number][] = [
    [-dx, x0 - minX],
    [dx, maxX - x0],
    [-dy, y0 - minY],
    [dy, maxY - y0],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
}

/**
 * Accumulate an additive subpixel HDR hairline segment into `canvas` with length-normalized
 * emission and zero origin/channel clipping.
 */
export function splatHdrHairline(
  canvas: HdrCanvas,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: HdrColor,
  energy = 1,
  thicknessPx = 1,
): void {
  if (!Number.isFinite(x0 + y0 + x1 + y1) || energy <= 0) return;
  const clipped = clipSegment(x0, y0, x1, y1, -2, -2, canvas.width + 1, canvas.height + 1);
  if (!clipped) return;
  const [cx0, cy0, cx1, cy1] = clipped;
  const dx = cx1 - cx0;
  const dy = cy1 - cy0;
  const len = Math.sqrt(dx * dx + dy * dy);
  const r = color[0] * energy;
  const g = color[1] * energy;
  const b = color[2] * energy;
  if (len < 1e-4) {
    splatHdrSubpixel(canvas, cx0, cy0, r, g, b);
    return;
  }
  const steps = Math.max(1, Math.ceil(len * 1.25));
  const weight = len / steps;
  const sr = r * weight;
  const sg = g * weight;
  const sb = b * weight;
  const invSteps = 1 / steps;

  if (thicknessPx <= 1.15) {
    for (let s = 0; s < steps; s++) {
      const u = (s + 0.5) * invSteps;
      splatHdrSubpixel(canvas, cx0 + dx * u, cy0 + dy * u, sr, sg, sb);
    }
    return;
  }

  const nx = -dy / len;
  const ny = dx / len;
  const halfSpan = Math.max(0.5, (thicknessPx - 1) * 0.5);
  const taps = Math.max(2, Math.ceil(thicknessPx));
  for (let s = 0; s < steps; s++) {
    const u = (s + 0.5) * invSteps;
    const px = cx0 + dx * u;
    const py = cy0 + dy * u;
    for (let k = 0; k < taps; k++) {
      const off = ((k / (taps - 1)) * 2 - 1) * halfSpan;
      const w = (1 - Math.abs(off) / (halfSpan + 0.5)) / taps;
      splatHdrSubpixel(canvas, px + nx * off, py + ny * off, sr * w, sg * w, sb * w);
    }
  }
}

/** Compact elliptical point-spread glow in linear HDR space. */
export function splatHdrGlow(
  canvas: HdrCanvas,
  cx: number,
  cy: number,
  radiusPx: number,
  color: HdrColor,
  energy = 1,
): void {
  if (energy <= 0 || radiusPx <= 0 || !Number.isFinite(cx + cy + radiusPx)) return;
  const { width, height, data } = canvas;
  const x0 = Math.max(0, Math.floor(cx - radiusPx));
  const x1 = Math.min(width - 1, Math.ceil(cx + radiusPx));
  const y0 = Math.max(0, Math.floor(cy - radiusPx));
  const y1 = Math.min(height - 1, Math.ceil(cy + radiusPx));
  const invR = 1 / radiusPx;
  const red = color[0] * energy;
  const green = color[1] * energy;
  const blue = color[2] * energy;
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5 - cy) * invR;
    const row = 1 - dy * dy;
    if (row <= 0) continue;
    let o = (y * width + x0) * 3;
    for (let x = x0; x <= x1; x++, o += 3) {
      const dx = (x + 0.5 - cx) * invR;
      const edge = row - dx * dx;
      if (edge <= 0) continue;
      const gain = edge * edge * edge;
      data[o] += red * gain;
      data[o + 1] += green * gain;
      data[o + 2] += blue * gain;
    }
  }
}

function srgbByteToLinear(c: number): number {
  const u = clamp01(c / 255);
  return u <= 0.04045 ? u / 12.92 : pow((u + 0.055) / 1.055, 2.4);
}

const SRGB_STEPS = 16384;
const SRGB_LUT = new Uint8Array(SRGB_STEPS + 1);
for (let i = 0; i <= SRGB_STEPS; i++) {
  const u = i / SRGB_STEPS;
  const s = u <= 0.0031308 ? u * 12.92 : 1.055 * pow(u, 1 / 2.4) - 0.055;
  SRGB_LUT[i] = clamp(Math.round(s * 255), 0, 255);
}

function linearToSrgbByte(u: number): number {
  const idx = clamp(Math.round(clamp01(u) * SRGB_STEPS), 0, SRGB_STEPS);
  return SRGB_LUT[idx];
}

export interface ReinhardTonemapOptions {
  readonly bgRgb?: readonly [number, number, number];
  readonly exposure?: number;
  readonly whitePoint?: number;
  readonly outRgba?: Uint8Array;
}

/**
 * Extended Reinhard HDR->sRGB RGBA8 tonemapper.
 * Untouched pixels retain exact `bgRgb` (default `[8, 10, 16]` = `#080A10`).
 */
export function tonemapReinhardToRgba(
  canvas: HdrCanvas,
  opts: ReinhardTonemapOptions = {},
): Uint8Array {
  const { width, height, data } = canvas;
  const count = width * height;
  const out = opts.outRgba ?? new Uint8Array(count * 4);
  if (out.length !== count * 4) throw new RangeError('tonemapReinhardToRgba: outRgba length mismatch');

  const bgRgb = opts.bgRgb ?? [8, 10, 16];
  const exposure = opts.exposure ?? 1.0;
  const whitePoint = Math.max(1e-3, opts.whitePoint ?? 4.0);
  const invW2 = 1 / (whitePoint * whitePoint);
  const bgLinR = srgbByteToLinear(bgRgb[0]);
  const bgLinG = srgbByteToLinear(bgRgb[1]);
  const bgLinB = srgbByteToLinear(bgRgb[2]);

  for (let i = 0, o = 0, p = 0; i < count; i++, o += 3, p += 4) {
    const r = Math.max(0, data[o]) * exposure;
    const g = Math.max(0, data[o + 1]) * exposure;
    const b = Math.max(0, data[o + 2]) * exposure;
    if (r + g + b <= 1e-6) {
      out[p] = bgRgb[0];
      out[p + 1] = bgRgb[1];
      out[p + 2] = bgRgb[2];
      out[p + 3] = 255;
      continue;
    }
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const ld = lum > 0 ? (lum * (1 + lum * invW2)) / (1 + lum) : 0;
    const scale = lum > 1e-12 ? ld / lum : 0;
    let mr = r * scale;
    let mg = g * scale;
    let mb = b * scale;
    const peak = Math.max(mr, mg, mb);
    if (peak > 0.85) {
      const sat = (peak - 0.85) / (1.8 + peak - 0.85);
      const w = clamp01(peak);
      mr = mr + (w - mr) * sat;
      mg = mg + (w - mg) * sat;
      mb = mb + (w - mb) * sat;
    }
    out[p] = linearToSrgbByte(bgLinR + mr);
    out[p + 1] = linearToSrgbByte(bgLinG + mg);
    out[p + 2] = linearToSrgbByte(bgLinB + mb);
    out[p + 3] = 255;
  }
  return out;
}

// ------------------------------------------------------------ MathExprNode AST & Algebraic Verifier

export type MathBinaryOp = '+' | '-' | '*' | '/' | '^';
export type MathFnName =
  | 'sin'
  | 'cos'
  | 'tan'
  | 'exp'
  | 'log'
  | 'sqrt'
  | 'abs'
  | 'zeta_re'
  | 'zeta_im'
  | 'zeta_abs';

export type MathExprNode =
  | { readonly kind: 'const'; readonly value: number }
  | { readonly kind: 'var'; readonly name: string }
  | { readonly kind: 'neg'; readonly arg: MathExprNode }
  | { readonly kind: 'bin'; readonly op: MathBinaryOp; readonly left: MathExprNode; readonly right: MathExprNode }
  | { readonly kind: 'call'; readonly fn: MathFnName; readonly args: readonly MathExprNode[] };

export const mConst = (value: number): MathExprNode => ({ kind: 'const', value });
export const mVar = (name: string): MathExprNode => ({ kind: 'var', name });
export const mNeg = (arg: MathExprNode): MathExprNode => ({ kind: 'neg', arg });
export const mBin = (op: MathBinaryOp, left: MathExprNode, right: MathExprNode): MathExprNode => ({
  kind: 'bin', op, left, right,
});
export const mCall = (fn: MathFnName, ...args: MathExprNode[]): MathExprNode => ({
  kind: 'call', fn, args,
});

const BUILTIN_CONSTS: Readonly<Record<string, number>> = {
  pi: PI,
  PI,
  tau: TAU,
  TAU,
  e: 2.718281828459045,
};

function powExactInt(base: number, expInt: number): number {
  if (expInt === 0) return 1;
  if (expInt < 0) return 1 / powExactInt(base, -expInt);
  let res = 1;
  let b = base;
  let n = expInt;
  while (n > 0) {
    if ((n & 1) === 1) res *= b;
    n >>>= 1;
    if (n > 0) b *= b;
  }
  return res;
}

/** Pure deterministic AST evaluator backed by `detMath` and `eulerMaclaurinZeta`. */
export function evalMathExpr(node: MathExprNode, env: Readonly<Record<string, number>> = {}): number {
  switch (node.kind) {
    case 'const':
      return node.value;
    case 'var': {
      if (Object.hasOwn(env, node.name)) return env[node.name];
      if (Object.hasOwn(BUILTIN_CONSTS, node.name)) return BUILTIN_CONSTS[node.name];
      throw new Error(`evalMathExpr: unbound variable "${node.name}"`);
    }
    case 'neg':
      return -evalMathExpr(node.arg, env);
    case 'bin': {
      const l = evalMathExpr(node.left, env);
      const r = evalMathExpr(node.right, env);
      switch (node.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        case '/': return l / r;
        case '^':
          if (Number.isInteger(r) && Math.abs(r) <= 64) return powExactInt(l, r);
          return pow(l, r);
      }
    }
    case 'call': {
      const args = node.args.map((a) => evalMathExpr(a, env));
      const requireArity = (n: number) => {
        if (args.length !== n) throw new Error(`evalMathExpr: ${node.fn} expects ${n} args, got ${args.length}`);
      };
      switch (node.fn) {
        case 'sin': requireArity(1); return sin(args[0]);
        case 'cos': requireArity(1); return cos(args[0]);
        case 'tan': requireArity(1); return tan(args[0]);
        case 'exp': requireArity(1); return exp(args[0]);
        case 'log': requireArity(1); return log(args[0]);
        case 'sqrt': requireArity(1); return Math.sqrt(args[0]);
        case 'abs': requireArity(1); return Math.abs(args[0]);
        case 'zeta_re': requireArity(2); return eulerMaclaurinZeta(args[0], args[1]).re;
        case 'zeta_im': requireArity(2); return eulerMaclaurinZeta(args[0], args[1]).im;
        case 'zeta_abs': requireArity(2); return complexAbs(eulerMaclaurinZeta(args[0], args[1]));
      }
    }
  }
}

const FN_NAMES = new Set<MathFnName>([
  'sin', 'cos', 'tan', 'exp', 'log', 'sqrt', 'abs', 'zeta_re', 'zeta_im', 'zeta_abs',
]);

type Token =
  | { readonly type: 'num'; readonly value: number }
  | { readonly type: 'id'; readonly value: string }
  | { readonly type: 'op'; readonly value: string };

function tokenizeExpr(source: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || (ch === '.' && i + 1 < source.length && source[i + 1] >= '0' && source[i + 1] <= '9')) {
      let j = i;
      while (j < source.length && ((source[j] >= '0' && source[j] <= '9') || source[j] === '.')) j++;
      if (j < source.length && (source[j] === 'e' || source[j] === 'E')) {
        let k = j + 1;
        if (k < source.length && (source[k] === '+' || source[k] === '-')) k++;
        if (k < source.length && source[k] >= '0' && source[k] <= '9') {
          while (k < source.length && source[k] >= '0' && source[k] <= '9') k++;
          j = k;
        }
      }
      const value = Number(source.slice(i, j));
      if (!Number.isFinite(value)) throw new Error(`parseMathExpr: invalid number at ${i}`);
      out.push({ type: 'num', value });
      i = j;
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      let j = i + 1;
      while (
        j < source.length
        && ((source[j] >= 'a' && source[j] <= 'z')
          || (source[j] >= 'A' && source[j] <= 'Z')
          || (source[j] >= '0' && source[j] <= '9')
          || source[j] === '_')
      ) j++;
      out.push({ type: 'id', value: source.slice(i, j) });
      i = j;
      continue;
    }
    if ('+-*/^(),'.includes(ch)) {
      out.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    throw new Error(`parseMathExpr: unexpected character "${ch}" at ${i}`);
  }
  return out;
}

/** Parse a mathematical formula string into a `MathExprNode` AST. */
export function parseMathExpr(source: string): MathExprNode {
  const tokens = tokenizeExpr(source);
  if (tokens.length === 0) throw new Error('parseMathExpr: empty expression');
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const isOp = (v: string): boolean => {
    const t = peek();
    return t?.type === 'op' && t.value === v;
  };
  const consumeOp = (v: string): void => {
    if (!isOp(v)) throw new Error(`parseMathExpr: expected "${v}"`);
    pos++;
  };

  function parsePrimary(): MathExprNode {
    const t = peek();
    if (!t) throw new Error('parseMathExpr: unexpected end of expression');
    if (t.type === 'num') {
      pos++;
      return mConst(t.value);
    }
    if (t.type === 'id') {
      pos++;
      if (isOp('(') && FN_NAMES.has(t.value as MathFnName)) {
        consumeOp('(');
        const args: MathExprNode[] = [];
        if (!isOp(')')) {
          args.push(parseAdd());
          while (isOp(',')) {
            consumeOp(',');
            args.push(parseAdd());
          }
        }
        consumeOp(')');
        return { kind: 'call', fn: t.value as MathFnName, args };
      }
      return mVar(t.value);
    }
    if (t.type === 'op' && t.value === '(') {
      consumeOp('(');
      const inner = parseAdd();
      consumeOp(')');
      return inner;
    }
    throw new Error(`parseMathExpr: unexpected token "${t.value}"`);
  }

  function parsePower(): MathExprNode {
    if (isOp('-')) {
      pos++;
      return mNeg(parsePower());
    }
    if (isOp('+')) {
      pos++;
      return parsePower();
    }
    const base = parsePrimary();
    if (isOp('^')) {
      pos++;
      return mBin('^', base, parsePower());
    }
    return base;
  }

  function startsImplicitMul(t: Token | undefined): boolean {
    if (!t) return false;
    return t.type === 'id' || (t.type === 'op' && t.value === '(');
  }

  function parseMul(): MathExprNode {
    let left = parsePower();
    for (;;) {
      if (isOp('*')) {
        pos++;
        left = mBin('*', left, parsePower());
      } else if (isOp('/')) {
        pos++;
        left = mBin('/', left, parsePower());
      } else if (startsImplicitMul(peek())) {
        left = mBin('*', left, parsePower());
      } else {
        break;
      }
    }
    return left;
  }

  function parseAdd(): MathExprNode {
    let left = parseMul();
    while (isOp('+') || isOp('-')) {
      const op = (peek() as { value: '+' | '-' }).value;
      pos++;
      left = mBin(op, left, parseMul());
    }
    return left;
  }

  const root = parseAdd();
  if (pos !== tokens.length) {
    throw new Error(`parseMathExpr: trailing token "${tokens[pos].value}"`);
  }
  return root;
}

/** Canonical human-readable formatting of a `MathExprNode`. */
export function formatMathExpr(node: MathExprNode): string {
  switch (node.kind) {
    case 'const':
      return Number.isInteger(node.value) ? String(node.value) : String(Number(node.value.toPrecision(6)));
    case 'var':
      return node.name;
    case 'neg':
      return node.arg.kind === 'bin' ? `-(${formatMathExpr(node.arg)})` : `-${formatMathExpr(node.arg)}`;
    case 'bin': {
      const l = node.left.kind === 'bin' ? `(${formatMathExpr(node.left)})` : formatMathExpr(node.left);
      const r = node.right.kind === 'bin' ? `(${formatMathExpr(node.right)})` : formatMathExpr(node.right);
      return node.op === '^' ? `${l}^${r}` : `${l} ${node.op} ${r}`;
    }
    case 'call':
      return `${node.fn}(${node.args.map(formatMathExpr).join(', ')})`;
  }
}

export function normalizeMathExpr(expr: MathExprNode | string): MathExprNode {
  return typeof expr === 'string' ? parseMathExpr(expr) : expr;
}

function collectFreeVars(node: MathExprNode, out: Set<string>): void {
  switch (node.kind) {
    case 'const':
      return;
    case 'var':
      if (!Object.hasOwn(BUILTIN_CONSTS, node.name)) out.add(node.name);
      return;
    case 'neg':
      collectFreeVars(node.arg, out);
      return;
    case 'bin':
      collectFreeVars(node.left, out);
      collectFreeVars(node.right, out);
      return;
    case 'call':
      for (const arg of node.args) collectFreeVars(arg, out);
      return;
  }
}

export interface MathStepVerification {
  readonly ok: true;
  readonly samplesTested: number;
  readonly maxAbsError: number;
  readonly maxRelError: number;
}

/**
 * Evaluate `prev` and `next` at deterministic seeded sample points and throw if any algebraic
 * derivation step is mathematically false beyond `tol`.
 */
export function verifyMathStep(
  prev: MathExprNode | string,
  next: MathExprNode | string,
  seed: number,
  tol = 1e-8,
): MathStepVerification {
  const prevAst = normalizeMathExpr(prev);
  const nextAst = normalizeMathExpr(next);
  const vars = new Set<string>();
  collectFreeVars(prevAst, vars);
  collectFreeVars(nextAst, vars);
  const varList = [...vars].sort();

  const rng = new Xoshiro128(seed >>> 0);
  const SAMPLE_COUNT = 24;
  let samplesTested = 0;
  let maxAbsError = 0;
  let maxRelError = 0;

  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const env: Record<string, number> = {};
    for (const name of varList) {
      env[name] = i < 12 ? rng.range(0.35, 2.4) : rng.range(-2.4, -0.35);
    }
    const a = evalMathExpr(prevAst, env);
    const b = evalMathExpr(nextAst, env);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    samplesTested++;
    const absErr = Math.abs(a - b);
    const scale = Math.max(1, Math.abs(a), Math.abs(b));
    const relErr = absErr / scale;
    if (absErr > maxAbsError) maxAbsError = absErr;
    if (relErr > maxRelError) maxRelError = relErr;
    if (relErr > tol) {
      throw new Error(
        `verifyMathStep failed (${formatMathExpr(prevAst)} != ${formatMathExpr(nextAst)}) `
        + `at sample ${i}: prev=${a}, next=${b}, absErr=${absErr}, tol=${tol}`,
      );
    }
  }

  if (samplesTested < 8) {
    throw new Error(
      `verifyMathStep found insufficient valid domain points (${samplesTested}) for `
      + `${formatMathExpr(prevAst)} vs ${formatMathExpr(nextAst)}`,
    );
  }

  return { ok: true, samplesTested, maxAbsError, maxRelError };
}

// ------------------------------------------------------------ MathReelSpec & Deterministic Curve Renderers

export type MathCurveKind =
  | 'riemann_orbit'
  | 'ulam_spiral'
  | 'golden_phyllotaxis'
  | 'fourier_epicycle'
  | 'modular_vortex';

export type MathStepEmphasis = 'normal' | 'reveal' | 'climax';

export interface MathReelStep {
  readonly id: string;
  readonly label: string;
  readonly expr: MathExprNode | string;
  readonly prevExpr?: MathExprNode | string;
  readonly beats: number;
  readonly emphasis?: MathStepEmphasis;
}

export interface MathReelSpec {
  readonly slug: string;
  readonly title: string;
  readonly seed: number;
  readonly bpm: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly steps: readonly MathReelStep[];
  readonly curve?: MathCurveKind;
  readonly cartridgeId?: string;
}

const COLD: HdrColor = [0.16, 0.45, 0.95];
const ICE: HdrColor = [0.34, 0.78, 1.0];
const VERMILION_HDR: HdrColor = [1.0, 0.32, 0.16];
const STARLIGHT: HdrColor = [0.98, 0.96, 0.92];

function mixColor(a: HdrColor, b: HdrColor, t: number): HdrColor {
  const u = clamp01(t);
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

function curveViewport(width: number, height: number) {
  const minDim = Math.min(width, height);
  return {
    cx: width * 0.5,
    cy: height * 0.41,
    radius: minDim * 0.30,
  };
}

function renderRiemannOrbit(canvas: HdrCanvas, progress01: number, accent01: number): void {
  const { cx, cy, radius } = curveViewport(canvas.width, canvas.height);
  const tMax = 4 + 62 * clamp01(progress01);
  const steps = 360;
  const sigma = 0.5 + 0.16 * (1 - smoothstep(0.15, 0.65, progress01));
  const scale = radius * 0.36;

  // Subtle critical-origin crosshair
  splatHdrHairline(canvas, cx - radius * 0.72, cy, cx + radius * 0.72, cy, COLD, 0.14);
  splatHdrHairline(canvas, cx, cy - radius * 0.72, cx, cy + radius * 0.72, COLD, 0.14);

  let prevX = cx;
  let prevY = cy;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const t = 0.5 + (tMax - 0.5) * u;
    const z = eulerMaclaurinZeta(sigma, t, 64, 10);
    const px = cx + z.re * scale;
    const py = cy - z.im * scale;
    if (i > 0) {
      const fade = 0.12 + 0.88 * pow(u, 1.4);
      const col = mixColor(ICE, VERMILION_HDR, accent01 * smoothstep(0.55, 1, u));
      splatHdrHairline(canvas, prevX, prevY, px, py, col, 0.9 * fade, 1.0);
    }
    prevX = px;
    prevY = py;
  }
  splatHdrGlow(canvas, cx, cy, Math.max(4, radius * 0.08), accent01 > 0.3 ? VERMILION_HDR : ICE, 0.55 + 0.85 * accent01);
  splatHdrGlow(canvas, prevX, prevY, Math.max(5, radius * 0.10), STARLIGHT, 1.6);
}

function buildPrimeFlags(limit: number): Uint8Array {
  const isPrime = new Uint8Array(limit + 1);
  isPrime.fill(1);
  isPrime[0] = 0;
  isPrime[1] = 0;
  for (let p = 2; p * p <= limit; p++) {
    if (!isPrime[p]) continue;
    for (let m = p * p; m <= limit; m += p) isPrime[m] = 0;
  }
  return isPrime;
}

const ULAM_LIMIT = 1024;
const ULAM_PRIMES = buildPrimeFlags(ULAM_LIMIT);

function renderUlamSpiral(canvas: HdrCanvas, progress01: number, accent01: number): void {
  const { cx, cy, radius } = curveViewport(canvas.width, canvas.height);
  const maxN = Math.max(8, Math.floor(ULAM_LIMIT * clamp01(progress01)));
  const cell = (radius * 1.8) / 34;
  let x = 0;
  let y = 0;
  let dx = 1;
  let dy = 0;
  let segLen = 1;
  let segPass = 0;
  let prevPx = cx;
  let prevPy = cy;

  for (let n = 1; n <= maxN; n++) {
    const px = cx + x * cell;
    const py = cy - y * cell;
    if (n > 1) splatHdrHairline(canvas, prevPx, prevPy, px, py, COLD, 0.14);
    if (ULAM_PRIMES[n]) {
      const col = mixColor(ICE, VERMILION_HDR, accent01 * 0.65);
      splatHdrGlow(canvas, px, py, Math.max(1.8, cell * 0.48), col, 0.95);
    }
    prevPx = px;
    prevPy = py;
    x += dx;
    y += dy;
    segPass++;
    if (segPass === segLen) {
      segPass = 0;
      const nextDx = -dy;
      dy = dx;
      dx = nextDx;
      if (dy === 0) segLen++;
    }
  }
}

function renderGoldenPhyllotaxis(canvas: HdrCanvas, progress01: number, accent01: number): void {
  const { cx, cy, radius } = curveViewport(canvas.width, canvas.height);
  const phi = (1 + Math.sqrt(5)) * 0.5;
  const goldenAngle = TAU / (phi * phi);
  const count = Math.max(12, Math.floor(260 * clamp01(progress01)));
  let prevX = cx;
  let prevY = cy;
  for (let n = 1; n <= count; n++) {
    const r = radius * 0.92 * Math.sqrt(n / 260);
    const theta = n * goldenAngle;
    const px = cx + r * cos(theta);
    const py = cy + r * sin(theta);
    const u = n / count;
    const col = mixColor(ICE, VERMILION_HDR, accent01 * u);
    if (n > 1) splatHdrHairline(canvas, prevX, prevY, px, py, COLD, 0.22);
    splatHdrGlow(canvas, px, py, Math.max(2, radius * 0.025), col, 0.75 + 0.6 * u);
    prevX = px;
    prevY = py;
  }
}

function renderFourierEpicycle(canvas: HdrCanvas, progress01: number, seed: number, accent01: number): void {
  const { cx, cy, radius } = curveViewport(canvas.width, canvas.height);
  const rng = new Xoshiro128((seed ^ 0x51a7) >>> 0);
  const harmonics = [1, 2, 3, 5, 7];
  const amps = harmonics.map((k) => (radius * 0.42) / k);
  const phases = harmonics.map(() => rng.range(0, TAU));
  const samples = Math.max(24, Math.floor(320 * clamp01(progress01)));

  let prevX = cx;
  let prevY = cy;
  let tipX = cx;
  let tipY = cy;
  for (let i = 0; i <= samples; i++) {
    const theta = (i / 320) * TAU;
    let x = cx;
    let y = cy;
    for (let h = 0; h < harmonics.length; h++) {
      const ang = harmonics[h] * theta + phases[h];
      x += amps[h] * cos(ang);
      y += amps[h] * sin(ang);
    }
    if (i > 0) {
      const col = mixColor(ICE, VERMILION_HDR, accent01 * (i / samples));
      splatHdrHairline(canvas, prevX, prevY, x, y, col, 1.0, 1.0);
    }
    prevX = x;
    prevY = y;
    tipX = x;
    tipY = y;
  }

  // Draw active epicycle linkage arms at tip
  const thetaNow = (samples / 320) * TAU;
  let armX = cx;
  let armY = cy;
  for (let h = 0; h < harmonics.length; h++) {
    const ang = harmonics[h] * thetaNow + phases[h];
    const nx = armX + amps[h] * cos(ang);
    const ny = armY + amps[h] * sin(ang);
    splatHdrHairline(canvas, armX, armY, nx, ny, STARLIGHT, 0.55, 1.0);
    armX = nx;
    armY = ny;
  }
  splatHdrGlow(canvas, tipX, tipY, Math.max(4, radius * 0.08), STARLIGHT, 1.4);
}

function renderModularVortex(canvas: HdrCanvas, progress01: number, accent01: number): void {
  const { cx, cy, radius } = curveViewport(canvas.width, canvas.height);
  const modulus = 120;
  const multiplier = 2 + 7 * clamp01(progress01);
  for (let i = 0; i < modulus; i++) {
    const a0 = (i / modulus) * TAU;
    const a1 = ((i * multiplier) / modulus) * TAU;
    const x0 = cx + radius * cos(a0);
    const y0 = cy + radius * sin(a0);
    const x1 = cx + radius * cos(a1);
    const y1 = cy + radius * sin(a1);
    const col = mixColor(COLD, VERMILION_HDR, accent01 * (i / modulus));
    splatHdrHairline(canvas, x0, y0, x1, y1, col, 0.34, 1.0);
  }
}

/** Render one of the 5 deterministic mathematical curve families into an HDR canvas. */
export function renderMathCurveToHdr(
  canvas: HdrCanvas,
  curve: MathCurveKind,
  progress01: number,
  seed: number,
  accentIntensity01 = 0,
): void {
  switch (curve) {
    case 'riemann_orbit':
      renderRiemannOrbit(canvas, progress01, accentIntensity01);
      return;
    case 'ulam_spiral':
      renderUlamSpiral(canvas, progress01, accentIntensity01);
      return;
    case 'golden_phyllotaxis':
      renderGoldenPhyllotaxis(canvas, progress01, accentIntensity01);
      return;
    case 'fourier_epicycle':
      renderFourierEpicycle(canvas, progress01, seed, accentIntensity01);
      return;
    case 'modular_vortex':
      renderModularVortex(canvas, progress01, accentIntensity01);
      return;
  }
}
