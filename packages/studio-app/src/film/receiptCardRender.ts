/**
 * Wave A / S2c: closing Zero-AI Provenance Receipt Card.
 *
 * Copperplate & Risograph plate at any resolution: museum rag ground, cobalt double rule, ink hairline
 * crosshairs, `posterKitGrotesk` headings and `vectorSdf` digest glyphs, and a vermilion
 * `SAKUGRA ZERO-AI RECEIPT` seal. Pure SDF rasterisation, so equal inputs give byte-identical frames.
 */
import {
  drawGroteskTextRgba,
  drawVectorTextRgba,
  hashFilm,
  measureGroteskText,
  measureVectorTextWidth,
  paintSdfRgba,
  resolveStyleCartridge,
  sha256Hex,
  type FilmDoc,
  type Image,
  type PosterRgb,
  type ReceiptCardSpec,
} from '@sakugra/contracts';
import { FILM_COBALT, FILM_INK, FILM_PAPER, FILM_VERMILION } from './filmTimeline.ts';

export const RECEIPT_SEAL_TEXT = 'SAKUGRA ZERO-AI RECEIPT';
/** Frames the seal takes to press in from the card's first frame. */
export const RECEIPT_STAMP_FRAMES = 6;

export interface ReceiptCardRenderOptions {
  readonly spec: ReceiptCardSpec;
  readonly width: number;
  readonly height: number;
  /** Film frame; drives the seal press-in. Omit for the settled card. */
  readonly frame?: number;
  /** Defaults: `proofDigest = hashFilm(film)`, roster = the film's shot cartridges, title = `film.header.title`. */
  readonly film?: FilmDoc;
  /** 64-char lowercase SHA-256 hex. Required without `film`. */
  readonly proofDigest?: string;
  /** Cartridge ids/aliases in the roster (deduplicated by canonical id). */
  readonly cartridgeIds?: readonly string[];
  readonly title?: string;
  /** `social-safe` draws OCR-clear copy without the "AI" token. Default `standard` (byte-identical to before). */
  readonly receiptMode?: ReceiptMode;
  /** Provenance pixel count; must be `0` before any seal is drawn. */
  readonly aiGeneratedPixels?: number;
  /** Alias of `aiGeneratedPixels` matching provenance receipt fields. */
  readonly ai_generated_pixels?: number;
}

export interface ReceiptCardFrame {
  readonly image: Image;
  /** SHA-256 of `image.rgba`. */
  readonly sha256: string;
  readonly proofDigest: string;
  readonly cartridgeCount: number;
  readonly title: string;
  readonly ai_generated_pixels: 0;
  readonly ai_generated_samples: 0;
}

function rosterCount(ids: readonly string[]): number {
  const canonical = new Set<string>();
  for (const id of ids) {
    const spec = resolveStyleCartridge(id);
    if (!spec) throw new Error(`renderReceiptCardFrame: unknown cartridge ${id}`);
    canonical.add(spec.id);
  }
  return canonical.size;
}

function fillRect(rgba: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, rgb: PosterRgb): void {
  paintSdfRgba(rgba, w, h, x0 - 1, y0 - 1, x1 + 1, y1 + 1,
    (px, py) => Math.max(x0 - px, px - x1, y0 - py, py - y1), rgb);
}

/** 1 px hairline rectangle outline. */
function hairlineRect(rgba: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, rgb: PosterRgb): void {
  paintSdfRgba(rgba, w, h, x0 - 2, y0 - 2, x1 + 2, y1 + 2,
    (px, py) => Math.abs(Math.max(x0 - px, px - x1, y0 - py, py - y1)) - 0.5, rgb);
}

function crosshair(rgba: Uint8Array, w: number, h: number, cx: number, cy: number, arm: number, ring: number): void {
  paintSdfRgba(rgba, w, h, cx - arm - 2, cy - arm - 2, cx + arm + 2, cy + arm + 2, (px, py) => {
    const dx = px - cx;
    const dy = py - cy;
    return Math.min(
      Math.abs(Math.sqrt(dx * dx + dy * dy) - ring) - 0.5,
      Math.max(Math.abs(dy) - 0.5, Math.abs(dx) - arm),
      Math.max(Math.abs(dx) - 0.5, Math.abs(dy) - arm),
    );
  }, FILM_INK);
}

/** Grotesk run shrunk (never grown) to fit `maxWidth`. Returns the cap height used. */
function fitGrotesk(text: string, cap: number, maxWidth: number): number {
  const width = measureGroteskText(text, { capHeightPx: cap }).widthPx;
  return width <= maxWidth ? cap : Math.max(6, Math.floor((cap * maxWidth) / width));
}

function drawSeal(
  rgba: Uint8Array, w: number, h: number, cx: number, cy: number, r: number, opacity: number,
  lines: readonly string[] = ['SAKUGRA', 'ZERO-AI', 'RECEIPT'], fitText = 'ZERO-AI', minCap = 0,
): void {
  const ringT = Math.max(2, r * 0.045);
  const inner = r * 0.84;
  paintSdfRgba(rgba, w, h, cx - r - 2, cy - r - 2, cx + r + 2, cy + r + 2, (px, py) => {
    const d = Math.sqrt((px - cx) * (px - cx) + (py - cy) * (py - cy));
    return Math.min(Math.abs(d - r) - ringT / 2, Math.abs(d - inner) - 0.5);
  }, FILM_VERMILION, opacity);
  const cap = Math.max(minCap, fitGrotesk(fitText, Math.round(r * 0.26), inner * 1.5));
  const lead = Math.round(cap * 1.45);
  const top = cy - (lead * 2 + cap) / 2;
  lines.forEach((line, i) => {
    const tw = measureGroteskText(line, { capHeightPx: cap }).widthPx;
    drawGroteskTextRgba(rgba, w, h, Math.round(cx - tw / 2), Math.round(top + i * lead), line, FILM_VERMILION, { capHeightPx: cap, opacity });
  });
  // Hairline rules between the seal lines, like a press stamp.
  for (const ry of [top + cap + (lead - cap) / 2, top + lead + cap + (lead - cap) / 2]) {
    const half = inner * 0.62;
    paintSdfRgba(rgba, w, h, cx - half - 1, ry - 2, cx + half + 1, ry + 2,
      (px, py) => Math.max(Math.abs(py - ry) - 0.5, Math.abs(px - cx) - half), FILM_VERMILION, opacity);
  }
}

export type ReceiptMode = 'standard' | 'social-safe';
/** Social-safe copy: never the token "AI". */
export const RECEIPT_SOCIAL_LINES: readonly string[] = ['100% PURE CODE', '0 GENERATIVE', 'WEIGHTS'];
const SOCIAL_SEAL_LINES = ['SAKUGRA', 'CODE', 'RECEIPT'];
const SOCIAL_DIGEST_CHARS = 12;
/** Minimum social-safe text cap height as a fraction of min(w, h), for OCR clarity. */
export const RECEIPT_SOCIAL_MIN_TEXT_FRAC = 0.04;

/** [x0, y0, x1, y1] in px. */
export type ReceiptRect = readonly [number, number, number, number];
export interface ReceiptLayoutText {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly capPx: number;
  readonly rect: ReceiptRect;
}
export interface ReceiptCardLayout {
  readonly mode: ReceiptMode;
  /** Minimum text cap height in px (0 in standard mode). */
  readonly minCapPx: number;
  readonly header: ReceiptLayoutText;
  readonly title: ReceiptLayoutText;
  readonly lines: readonly ReceiptLayoutText[];
  readonly hashLabel?: ReceiptLayoutText;
  /** Social-safe only: the single shortened digest line. */
  readonly digest?: ReceiptLayoutText;
  readonly seal?: { readonly cx: number; readonly cy: number; readonly r: number; readonly rect: ReceiptRect };
}

function checkSize(w: number, h: number): void {
  if (!(Number.isInteger(w) && Number.isInteger(h) && w >= 64 && h >= 64)) {
    throw new Error(`renderReceiptCardFrame: size must be integers >= 64, got ${w}x${h}`);
  }
}

function resolveDigest(opts: ReceiptCardRenderOptions): string {
  const proofDigest = opts.proofDigest ?? (opts.film ? hashFilm(opts.film) : undefined);
  if (!proofDigest || !/^[0-9a-f]{64}$/.test(proofDigest)) {
    throw new Error('renderReceiptCardFrame: proofDigest must be 64 lowercase hex chars (or pass film)');
  }
  return proofDigest;
}

const gText = (text: string, x: number, y: number, capPx: number): ReceiptLayoutText =>
  ({ text, x, y, capPx, rect: [x, y, x + measureGroteskText(text, { capHeightPx: capPx }).widthPx, y + capPx] });

/**
 * Computed text and seal rects of the receipt card for either `standard` or `social-safe` mode.
 * Standard rendering keeps its inline arithmetic so its bytes never move; social-safe enforces >= 4% of
 * min(w, h) on every text element and throws if a line cannot fit its column at that floor.
 */
export function receiptCardLayout(opts: ReceiptCardRenderOptions): ReceiptCardLayout {
  const { spec, width: w, height: h, film } = opts;
  checkSize(w, h);
  const mode = opts.receiptMode ?? 'standard';
  const u = Math.min(w, h);
  const m = Math.round(u * 0.06);
  const rule = Math.max(3, Math.round(u * 0.012));
  const portrait = h >= w;
  const x0 = Math.round(m + rule + u * 0.05);
  const colW = portrait ? w - 2 * x0 : Math.round(w * 0.6) - x0;

  if (mode === 'standard') {
    const cartridgeCount = rosterCount(opts.cartridgeIds ?? film?.lanes.shots.map((s) => s.cartridgeId) ?? []);
    const titleText = spec.title ?? opts.title ?? film?.header.title ?? 'Sakugra Film';
    let y = Math.round(m + rule + u * 0.06);
    const small = Math.max(7, Math.round(u * 0.022));
    const header = gText('SAKUGRA // PROVENANCE RECEIPT', x0, y, fitGrotesk('SAKUGRA // PROVENANCE RECEIPT', small, colW));
    y += small + Math.round(u * 0.035);

    const titleCap = fitGrotesk(titleText, Math.round(u * 0.07), colW);
    const title = gText(titleText, x0, y, titleCap);
    y += titleCap + Math.round(u * 0.03) + Math.round(u * 0.04);

    const lineCap = Math.max(8, Math.round(u * 0.045));
    const lines: ReceiptLayoutText[] = [];
    for (const line of ['AI PIXELS: 0', 'AI SAMPLES: 0', `CARTRIDGES: ${cartridgeCount}`]) {
      lines.push(gText(line, x0, y, fitGrotesk(line, lineCap, colW)));
      y += lineCap + Math.round(u * 0.03);
    }

    let hashLabel: ReceiptLayoutText | undefined;
    let digest: ReceiptLayoutText | undefined;
    if (spec.showHash !== false) {
      const proofDigest = resolveDigest(opts);
      y += Math.round(u * 0.01);
      hashLabel = gText('SHA-256 PROOF', x0, y, small);
      y += small + Math.round(u * 0.022);
      const chunk = proofDigest.match(/.{16}/g)!;
      let cap = Math.max(7, Math.round(u * 0.03));
      while (cap > 7 && measureVectorTextWidth(chunk[0], { capHeightPx: cap }) > colW) cap--;
      const y0 = y;
      let maxW = 0;
      for (const part of chunk) {
        maxW = Math.max(maxW, measureVectorTextWidth(part, { capHeightPx: cap }));
        y += Math.round(cap * 1.6);
      }
      digest = { text: proofDigest, x: x0, y: y0, capPx: cap, rect: [x0, y0, x0 + maxW, y] };
    }

    let seal: ReceiptCardLayout['seal'];
    if (spec.showZeroAiBadge !== false) {
      const r = Math.round(portrait ? u * 0.17 : u * 0.2);
      const cx = portrait ? w / 2 : Math.round(w * 0.8);
      const cy = portrait ? h - m - rule - Math.round(u * 0.06) - r : h / 2;
      seal = { cx, cy, r, rect: [cx - r, cy - r, cx + r, cy + r] };
    }
    return { mode, minCapPx: 0, header, title, lines, hashLabel, digest, seal };
  }

  const floor = Math.ceil(u * RECEIPT_SOCIAL_MIN_TEXT_FRAC);
  const cap = (text: string, want: number): number => {
    const c = Math.max(floor, fitGrotesk(text, Math.max(want, floor), colW));
    if (measureGroteskText(text, { capHeightPx: c }).widthPx > colW) {
      throw new Error(`receiptCardLayout: "${text}" does not fit ${colW}px at the ${floor}px text floor`);
    }
    return c;
  };
  let y = Math.round(m + rule + u * 0.06);
  const header = gText('SAKUGRA RECEIPT', x0, y, cap('SAKUGRA RECEIPT', Math.round(u * 0.022)));
  y += header.capPx + Math.round(u * 0.035);

  let titleText = spec.title ?? opts.title ?? film?.header.title ?? 'Sakugra Film';
  const titleCap = Math.max(floor, fitGrotesk(titleText, Math.round(u * 0.07), colW));
  while (titleText.length > 1 && measureGroteskText(titleText, { capHeightPx: titleCap }).widthPx > colW) {
    titleText = titleText.slice(0, -1).trimEnd();
  }
  const title = gText(titleText, x0, y, titleCap);
  y += titleCap + Math.round(u * 0.03) + Math.max(2, Math.round(u * 0.003)) + Math.round(u * 0.04);

  const lines: ReceiptLayoutText[] = [];
  for (const line of RECEIPT_SOCIAL_LINES) {
    const c = cap(line, Math.round(u * 0.045));
    lines.push(gText(line, x0, y, c));
    y += c + Math.round(u * 0.03);
  }

  let hashLabel: ReceiptLayoutText | undefined;
  let digest: ReceiptLayoutText | undefined;
  if (spec.showHash !== false) {
    y += Math.round(u * 0.01);
    hashLabel = gText('SHA-256 PROOF', x0, y, cap('SHA-256 PROOF', Math.round(u * 0.022)));
    y += hashLabel.capPx + Math.round(u * 0.022);
    const text = resolveDigest(opts).slice(0, SOCIAL_DIGEST_CHARS);
    let c = Math.max(floor, Math.round(u * 0.03));
    while (c > floor && measureVectorTextWidth(text, { capHeightPx: c }) > colW) c--;
    if (measureVectorTextWidth(text, { capHeightPx: c }) > colW) {
      throw new Error(`receiptCardLayout: digest does not fit ${colW}px at the ${floor}px text floor`);
    }
    digest = { text, x: x0, y, capPx: c, rect: [x0, y, x0 + measureVectorTextWidth(text, { capHeightPx: c }), y + c] };
  }

  let seal: ReceiptCardLayout['seal'];
  if (spec.showZeroAiBadge !== false) {
    const r = Math.round(portrait ? u * 0.19 : u * 0.2);
    const cx = portrait ? w / 2 : Math.round(w * 0.8);
    const cy = portrait ? h - m - rule - Math.round(u * 0.06) - r : h / 2;
    seal = { cx, cy, r, rect: [cx - r, cy - r, cx + r, cy + r] };
  }
  return { mode, minCapPx: floor, header, title, lines, hashLabel, digest, seal };
}

function paintBase(w: number, h: number): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = FILM_PAPER[0]; rgba[i + 1] = FILM_PAPER[1]; rgba[i + 2] = FILM_PAPER[2]; rgba[i + 3] = 255;
  }
  const u = Math.min(w, h);
  const m = Math.round(u * 0.06);
  const rule = Math.max(3, Math.round(u * 0.012));
  // Cobalt double rule and ink crosshairs at the inner frame corners.
  hairlineRect(rgba, w, h, m, m, w - m, h - m, FILM_COBALT);
  hairlineRect(rgba, w, h, m + rule, m + rule, w - m - rule, h - m - rule, FILM_COBALT);
  const arm = Math.max(6, Math.round(u * 0.03));
  const ring = Math.max(3, Math.round(u * 0.012));
  for (const [cx, cy] of [[m + rule, m + rule], [w - m - rule, m + rule], [m + rule, h - m - rule], [w - m - rule, h - m - rule]]) {
    crosshair(rgba, w, h, cx, cy, arm, ring);
  }
  return rgba;
}

function renderSocialSafe(
  opts: ReceiptCardRenderOptions, proofDigest: string, cartridgeCount: number, title: string, stamp: number,
): ReceiptCardFrame {
  const { width: w, height: h } = opts;
  const L = receiptCardLayout(opts);
  const rgba = paintBase(w, h);
  const u = Math.min(w, h);
  const text = (t: ReceiptLayoutText, rgb: PosterRgb): void => {
    drawGroteskTextRgba(rgba, w, h, t.x, t.y, t.text, rgb, { capHeightPx: t.capPx });
  };
  text(L.header, FILM_COBALT);
  text(L.title, FILM_INK);
  fillRect(rgba, w, h, L.title.x, L.title.y + L.title.capPx + Math.round(u * 0.03),
    L.title.x + Math.max(...[L.title, ...L.lines].map((t) => t.rect[2] - t.x)),
    L.title.y + L.title.capPx + Math.round(u * 0.03) + Math.max(2, Math.round(u * 0.003)), FILM_VERMILION);
  for (const line of L.lines) text(line, FILM_INK);
  if (L.hashLabel && L.digest) {
    text(L.hashLabel, FILM_COBALT);
    drawVectorTextRgba(rgba, w, h, L.digest.x, L.digest.y, L.digest.text, FILM_INK, { capHeightPx: L.digest.capPx, weightFrac: 0.12 });
  }
  const aiPixels = opts.ai_generated_pixels ?? opts.aiGeneratedPixels ?? 0;
  if (L.seal && stamp > 0) {
    if (aiPixels !== 0) throw new Error('renderReceiptCardFrame: refusing to seal a card with ai_generated_pixels !== 0');
    drawSeal(rgba, w, h, L.seal.cx, L.seal.cy, L.seal.r, stamp, SOCIAL_SEAL_LINES, 'RECEIPT', L.minCapPx);
  }
  return {
    image: { width: w, height: h, rgba },
    sha256: sha256Hex(rgba),
    proofDigest,
    cartridgeCount,
    title,
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
  };
}

/** Render the closing receipt card. Throws on a malformed digest or unknown cartridge. */
export function renderReceiptCardFrame(opts: ReceiptCardRenderOptions): ReceiptCardFrame {
  const { spec, width: w, height: h, film } = opts;
  checkSize(w, h);
  const proofDigest = resolveDigest(opts);
  const cartridgeCount = rosterCount(opts.cartridgeIds ?? film?.lanes.shots.map((s) => s.cartridgeId) ?? []);
  const title = spec.title ?? opts.title ?? film?.header.title ?? 'Sakugra Film';
  const stamp = opts.frame === undefined ? 1 : Math.max(0, Math.min(1, (opts.frame - spec.fromFrame + 1) / RECEIPT_STAMP_FRAMES));
  if (opts.receiptMode === 'social-safe') return renderSocialSafe(opts, proofDigest, cartridgeCount, title, stamp);

  const rgba = paintBase(w, h);
  const u = Math.min(w, h);
  const m = Math.round(u * 0.06);
  const rule = Math.max(3, Math.round(u * 0.012));

  const portrait = h >= w;
  const x0 = Math.round(m + rule + u * 0.05);
  const colW = portrait ? w - 2 * x0 : Math.round(w * 0.6) - x0;
  let y = Math.round(m + rule + u * 0.06);
  const small = Math.max(7, Math.round(u * 0.022));

  drawGroteskTextRgba(rgba, w, h, x0, y, 'SAKUGRA // PROVENANCE RECEIPT', FILM_COBALT, { capHeightPx: fitGrotesk('SAKUGRA // PROVENANCE RECEIPT', small, colW) });
  y += small + Math.round(u * 0.035);

  const titleCap = fitGrotesk(title, Math.round(u * 0.07), colW);
  drawGroteskTextRgba(rgba, w, h, x0, y, title, FILM_INK, { capHeightPx: titleCap });
  y += titleCap + Math.round(u * 0.03);
  fillRect(rgba, w, h, x0, y, x0 + colW, y + Math.max(2, Math.round(u * 0.003)), FILM_VERMILION);
  y += Math.round(u * 0.04);

  const lineCap = Math.max(8, Math.round(u * 0.045));
  for (const line of ['AI PIXELS: 0', 'AI SAMPLES: 0', `CARTRIDGES: ${cartridgeCount}`]) {
    drawGroteskTextRgba(rgba, w, h, x0, y, line, FILM_INK, { capHeightPx: fitGrotesk(line, lineCap, colW) });
    y += lineCap + Math.round(u * 0.03);
  }

  if (spec.showHash !== false) {
    y += Math.round(u * 0.01);
    drawGroteskTextRgba(rgba, w, h, x0, y, 'SHA-256 PROOF', FILM_COBALT, { capHeightPx: small });
    y += small + Math.round(u * 0.022);
    const chunk = proofDigest.match(/.{16}/g)!;
    let cap = Math.max(7, Math.round(u * 0.03));
    while (cap > 7 && measureVectorTextWidth(chunk[0], { capHeightPx: cap }) > colW) cap--;
    for (const part of chunk) {
      drawVectorTextRgba(rgba, w, h, x0, y, part, FILM_INK, { capHeightPx: cap, weightFrac: 0.12 });
      y += Math.round(cap * 1.6);
    }
  }

  if (spec.showZeroAiBadge !== false && stamp > 0) {
    const aiPixels = opts.ai_generated_pixels ?? opts.aiGeneratedPixels ?? 0;
    if (aiPixels !== 0) throw new Error('renderReceiptCardFrame: refusing to seal a card with ai_generated_pixels !== 0');
    const r = Math.round(portrait ? u * 0.17 : u * 0.2);
    const cx = portrait ? w / 2 : Math.round(w * 0.8);
    const cy = portrait ? h - m - rule - Math.round(u * 0.06) - r : h / 2;
    drawSeal(rgba, w, h, cx, cy, r, stamp);
  }

  return {
    image: { width: w, height: h, rgba },
    sha256: sha256Hex(rgba),
    proofDigest,
    cartridgeCount,
    title,
    ai_generated_pixels: 0,
    ai_generated_samples: 0,
  };
}
