/**
 * P6 deterministic web design kit (`visual.vfx.p6_deterministic_webkit`): the DESIGN_SYSTEM_V4 §3.1
 * tokens + an audit (WCAG 2.1 contrast, vermilion law, no stripes, 1px plate hairlines, no offset
 * shadows, 50 KB budget), seven responsive layout archetypes, the five printmaking scroll techniques
 * A–E of SCROLL_ANIMATION_RESEARCH_AND_PLAYBOOK.md §3 as exact per-frame state. The zero-AI RGBA website
 * renderer (`rasterizeWebShowcaseRgba`) lives beside it in `webRaster.ts`.
 * Browser-clean; transcendentals from `@sakugra/contracts` detMath only, no RNG.
 */
import { DEG2RAD, cos, exp, log, sin } from '@sakugra/contracts';

export const WEB_TOKENS = {
  '--rag': '#F7F3EA', '--vellum': '#EFE9DC', '--plate': '#FBF8F1', '--sheet': '#F2EAD9', '--proof-white': '#FFFDF8',
  '--ink': '#141311', '--ink-2': '#4A4640', '--rule': 'rgba(20, 19, 17, 0.18)', '--reg': 'rgba(20, 19, 17, 0.42)',
  '--verm': '#D6361F', '--verm-press': '#B82C18', '--cobalt': '#1E3F73',
  '--hair': '1px', '--r-plate': '0', '--r-pill': '999px',
  '--s1': '4px', '--s2': '8px', '--s3': '12px', '--s4': '16px', '--s5': '24px', '--s6': '32px', '--s7': '48px', '--s8': '72px', '--s9': '96px', '--s10': '144px',
  '--nav-h': '52px', '--gutter': '20px', '--gutter-art': '15px',
  '--font-serif': "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', 'URW Palladio L', P052, Georgia, serif",
  '--font-sans': "Seravek, 'Gill Sans Nova', Ubuntu, Calibri, 'DejaVu Sans', source-sans-pro, sans-serif",
  '--font-mono': "ui-monospace, 'SF Mono', 'Cascadia Mono', 'Liberation Mono', Menlo, Consolas, monospace",
} as const;
export type WebTokens = Readonly<Record<string, string>>;

/** The `:root` block (+ the §3.1 gutter / nav breakpoints). */
export function toCss(tokens: WebTokens = WEB_TOKENS): string {
  const body = Object.entries(tokens).map(([k, v]) => `  ${k}: ${v};`).join('\n');
  return `:root {\n${body}\n  color-scheme: light;\n}\n@media (min-width: 600px) { :root { --gutter: 40px; --gutter-art: 40px; } }\n@media (min-width: 1024px) { :root { --nav-h: 64px; } }\n@media (min-width: 1440px) { :root { --gutter: 60px; --gutter-art: 60px; } }\n`;
}

export type Rgba = [number, number, number, number];
/** `#RRGGBB` or `rgba(r, g, b, a)` to `[r, g, b, a]` (`a` in `0..1`). */
export function parseColor(c: string): Rgba {
  const m = /^#([0-9a-f]{6})$/i.exec(c.trim());
  if (m) { const v = parseInt(m[1], 16); return [v >> 16, (v >> 8) & 255, v & 255, 1]; }
  const r = /^rgba?\(([^)]+)\)$/i.exec(c.trim());
  if (r) { const p = r[1].split(',').map((s) => Number(s.trim())); return [p[0], p[1], p[2], p[3] ?? 1]; }
  throw new Error(`p6.parseColor: unsupported colour ${c}`);
}

/** WCAG 2.1 relative luminance (sRGB channel linearisation, `x^2.4` as `exp(2.4 log x)`). */
export function relativeLuminance(c: string): number {
  const lin = (v: number): number => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : exp(2.4 * log((s + 0.055) / 1.055)); };
  const [r, g, b] = parseColor(c);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
export function contrastRatio(fg: string, bg: string): number {
  const a = relativeLuminance(fg), b = relativeLuminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Text pairs that must pass AA (4.5:1), plus `--verm` on paper, legal for marks only (3:1, WCAG 1.4.11). */
export const AUDIT_PAIRS: readonly (readonly [fg: string, bg: string, use: string, min: number])[] = [
  ['--ink', '--rag', 'body, headings', 4.5], ['--ink', '--vellum', 'body, headings', 4.5], ['--ink', '--plate', 'plate captions', 4.5],
  ['--ink-2', '--rag', 'captions, meta', 4.5], ['--ink-2', '--vellum', 'captions, meta', 4.5],
  ['--cobalt', '--rag', 'technical callouts', 4.5], ['--cobalt', '--vellum', 'technical callouts', 4.5],
  ['--proof-white', '--verm', 'primary CTA label', 4.5], ['--proof-white', '--verm-press', 'primary CTA pressed', 4.5],
  ['--rag', '--ink', 'solid pill, closing band', 4.5],
  ['--verm', '--rag', 'marks only (fails AA as small text)', 3], ['--verm', '--vellum', 'marks only (fails AA as small text)', 3],
];

export interface WebAuditPair { readonly fg: string; readonly bg: string; readonly use: string; readonly ratio: number; readonly min: number; readonly pass: boolean; readonly smallTextSafe: boolean }
export interface WebAudit { readonly ok: boolean; readonly pairs: readonly WebAuditPair[]; readonly violations: readonly string[]; readonly cssBytes: number; readonly vermRoles: readonly string[] }
export const MAX_PAGE_BYTES = 50 * 1024;

/** Split on commas outside parentheses. */
const topLevelSplit = (v: string): string[] => {
  const out: string[] = [];
  let depth = 0, cur = '';
  for (const ch of v) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  return [...out, cur];
};

/**
 * Audits tokens (+ optional stylesheet): AA on every text pair, `--verm` only in its three roles
 * (primary CTA, registration tick, vermilion drum) and never as text, zero background stripes outside
 * the scrub track, `.plate` borders at the 1px hairline, zero offset `box-shadow`s, and `<= 50 KB`.
 */
export function auditWebTokens(tokens: WebTokens = WEB_TOKENS, cssText?: string): WebAudit {
  const violations: string[] = [];
  const pairs = AUDIT_PAIRS.map(([fg, bg, use, min]) => {
    const ratio = contrastRatio(tokens[fg], tokens[bg]);
    if (ratio < min) violations.push(`contrast ${fg} on ${bg} = ${ratio.toFixed(2)}:1 < ${min}:1 (${use})`);
    return { fg, bg, use, ratio, min, pass: ratio >= min, smallTextSafe: ratio >= 4.5 };
  });
  if (tokens['--hair'] !== '1px') violations.push(`--hair must be 1px, got ${tokens['--hair']}`);
  const roles = new Set<string>();
  const cssBytes = cssText ? new TextEncoder().encode(cssText).length : 0;
  if (cssBytes > MAX_PAGE_BYTES) violations.push(`stylesheet ${cssBytes} B exceeds the ${MAX_PAGE_BYTES} B page budget`);
  for (const m of (cssText ?? '').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    for (const decl of m[2].split(';')) {
      const i = decl.indexOf(':');
      if (i < 0) continue;
      const prop = decl.slice(0, i).trim().toLowerCase(), val = decl.slice(i + 1).trim();
      if (/var\(--verm(?:-press)?\)/.test(val) && !prop.startsWith('--')) {
        const role = /btn-primary/.test(sel) ? 'primary_cta' : /drum|ink-vermilion/.test(sel) ? 'vermilion_drum' : /tick|::?before|::?after/.test(sel) ? 'registration_tick' : '';
        if (/^(color|text-decoration|outline|box-shadow|text-shadow|caret-color)/.test(prop)) violations.push(`${sel} { ${prop} } uses --verm as text / line / shadow (vermilion law)`);
        else if (!role || !/^(background|border|fill|stroke)/.test(prop)) violations.push(`${sel} { ${prop} } uses --verm outside its 3 roles`);
        else roles.add(role);
      }
      if (/repeating-(linear|radial|conic)-gradient/.test(val) && !/slider|range-track|scrub/.test(sel)) violations.push(`${sel}: background stripe (repeating gradient)`);
      if (prop === 'box-shadow' && val !== 'none') {
        for (const sh of topLevelSplit(val)) {
          const lens = sh.replace(/\b(?:rgba?|hsla?|var)\([^)]*\)/g, '').trim().split(/\s+/).filter((t) => t !== 'inset' && /^-?[\d.]/.test(t));
          if (lens.length >= 2 && (parseFloat(lens[0]) !== 0 || parseFloat(lens[1]) !== 0)) violations.push(`${sel}: offset box-shadow "${sh.trim()}"`);
        }
      }
      if (sel === '.plate' && prop === 'border' && !/var\(--hair\)|\b1px\b/.test(val)) violations.push(`.plate border must be the 1px hairline, got "${val}"`);
    }
  }
  return { ok: violations.length === 0, pairs, violations, cssBytes, vermRoles: [...roles].sort() };
}

// ------------------------------------------------------------------ layout archetypes

export type WebArchetypeId = 'desktop_editorial_split' | 'mobile_above_fold' | 'sunlit_portal_hero' | 'fluted_hyperbloom_hero' | 'neoswiss_grid' | 'spark_reveal_stage' | 'ruled_pricing_ledger';
export const WEB_ARCHETYPES: readonly WebArchetypeId[] = ['desktop_editorial_split', 'mobile_above_fold', 'sunlit_portal_hero', 'fluted_hyperbloom_hero', 'neoswiss_grid', 'spark_reveal_stage', 'ruled_pricing_ledger'];
export type WebBoxRole = 'ground' | 'rule' | 'seal' | 'label' | 'headline' | 'text' | 'pill' | 'plate' | 'stage' | 'disc' | 'scrub' | 'caption' | 'arch' | 'flute' | 'specimen' | 'numeral' | 'tick';

export interface WebBox {
  readonly id: string;
  readonly role: WebBoxRole;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Fill token (`--verm`) or `#hex`. */
  readonly fill?: string;
  /** Text / border token. */
  readonly ink?: string;
  readonly label?: string;
  readonly font?: 'serif' | 'sans' | 'mono';
  readonly italic?: boolean;
}

type B = WebBox;
const box = (id: string, role: WebBoxRole, x: number, y: number, w: number, h: number, more: Partial<B> = {}): B => ({ id, role, x, y, w, h, ...more });
const pill = (id: string, x: number, y: number, label: string, kind: 'primary' | 'solid' | 'line', h = 44): B =>
  box(id, 'pill', x, y, Math.max(44, label.length * 8 + 40), h, { label, font: 'sans', fill: kind === 'primary' ? '--verm' : kind === 'solid' ? '--ink' : '--rag', ink: kind === 'primary' ? '--proof-white' : kind === 'solid' ? '--rag' : '--ink' });
const drums = (x: number, y: number): B[] => (['K', 'V', 'C'] as const).map((l, i) => box(`drum_${l}`, 'disc', x + i * 52, y, 44, 44, { label: l, font: 'mono', fill: l === 'K' ? '--ink' : l === 'V' ? '--verm' : '--cobalt', ink: l === 'V' ? '--proof-white' : '--rag' }));
const HEAD = ['Instead of generating,', 'teach AI to draw.'] as const;

function desktopSplit(W: number): B[] {
  if (W < 1024) return mobileFold(W); // §5.3: the two-column split engages at 1024px
  const g = W >= 1440 ? 60 : 40, col = (W - 2 * g - 11 * 24) / 12, copyW = 5 * col + 4 * 24, sx = g + 5 * (col + 24), sw = 7 * col + 6 * 24, sh = sw * 0.75;
  const st = 64 + (W >= 1440 ? 48 : 40), hl = W >= 1440 ? 52 : 48, ll = W >= 1440 ? 32 : 30, block = 16 + 16 + 2 * hl + 20 + 3 * ll + 28 + 48, by = st + sh / 2 - block / 2, tw = Math.min(440, copyW);
  const hy = by + 32, ly = hy + 2 * hl + 20, cy = ly + 3 * ll + 28, ry = st + sh + 12;
  return [
    box('ground', 'ground', 0, 0, W, Math.max(st + sh + 130, 752), { fill: '--rag' }),
    box('seal', 'seal', g, 14, 36, 36, { fill: '--verm' }), box('wordmark', 'label', g + 48, 21, 110, 22, { label: 'Sakugra', font: 'serif', ink: '--ink' }),
    ...['How it draws', 'Styles', 'Co-Director', 'Pricing'].map((t, i) => box(`nav_${i}`, 'label', W - g - 150 - (4 - i) * 128, 22, 110, 20, { label: t, font: 'sans', ink: '--ink' })),
    { ...pill('get', 0, 10, 'Get Sakugra', 'solid'), x: W - g - 140 },
    box('header_rule', 'rule', 0, 64, W, 1, { fill: '--rule' }),
    box('tick', 'tick', g, by + 7.5, 12, 1, { fill: '--verm' }), box('eyebrow', 'label', g + 20, by, tw - 20, 16, { label: 'Zero AI pixels - $0 cloud GPU', font: 'sans', ink: '--ink-2' }),
    box('h1_a', 'headline', g, hy, tw, hl, { label: HEAD[0], font: 'serif', italic: true, ink: '--ink' }), box('h1_b', 'headline', g, hy + hl, tw, hl, { label: HEAD[1], font: 'serif', ink: '--ink' }),
    box('lead', 'text', g, ly, tw, 3 * ll, { font: 'serif', ink: '--ink-2' }),
    pill('cta', g, cy, 'Watch it draw', 'primary', 48), box('cta_text', 'label', g + 180, cy + 14, 150, 20, { label: 'Free open core', font: 'sans', ink: '--ink' }),
    box('stage', 'stage', sx, st, sw, sh, { fill: '--sheet' }),
    box('switcher', 'pill', sx, ry, 144, 44, { label: 'Plate I', font: 'sans', fill: '--ink', ink: '--rag' }), ...drums(sx + 168, ry),
    box('scrub', 'scrub', sx + 340, ry, sw - 340, 44, { ink: '--ink' }),
    box('caption', 'caption', sx, ry + 52, sw, 18, { font: 'serif', italic: true, ink: '--ink-2' }),
  ];
}

function mobileFold(W: number): B[] {
  const pw = W - 30, ph = Math.round(pw * 0.75), py = 292, cy = py + ph + 8;
  return [
    box('ground', 'ground', 0, 0, W, cy + 172, { fill: '--rag' }),
    box('seal', 'seal', 15, 10, 32, 32, { fill: '--verm' }), box('wordmark', 'label', 55, 16, 100, 20, { label: 'Sakugra', font: 'serif', ink: '--ink' }),
    { ...pill('get', 0, 4, 'Get Sakugra', 'solid'), x: W - 15 - 128, w: 128 },
    box('header_rule', 'rule', 0, 52, W, 1, { fill: '--rule' }),
    box('tick', 'tick', 20, 75.5, 12, 1, { fill: '--verm' }), box('eyebrow', 'label', 40, 68, W - 60, 16, { label: 'Zero AI pixels - $0 cloud GPU', font: 'sans', ink: '--ink-2' }),
    box('h1_a', 'headline', 20, 92, W - 40, 34, { label: HEAD[0], font: 'serif', italic: true, ink: '--ink' }), box('h1_b', 'headline', 20, 126, W - 40, 34, { label: HEAD[1], font: 'serif', ink: '--ink' }),
    box('lead', 'text', 20, 170, W - 40, 44, { font: 'serif', ink: '--ink-2' }),
    { ...pill('cta', 20, 230, 'Watch it draw', 'primary'), w: 148 }, box('cta_text', 'label', 184, 242, W - 204, 20, { label: 'Free open core', font: 'sans', ink: '--ink' }),
    box('stage', 'stage', 15, py, pw, ph, { fill: '--sheet' }),
    box('switcher', 'pill', 15, cy, 144, 44, { label: 'Plate I', font: 'sans', fill: '--ink', ink: '--rag' }), ...drums(W - 15 - 148, cy),
    box('scrub', 'scrub', 15, cy + 48, pw, 44, { ink: '--ink' }),
    box('caption', 'caption', 20, cy + 100, W - 40, 32, { font: 'serif', italic: true, ink: '--ink-2' }),
    box('act_rule', 'rule', 0, cy + 172, W, 1, { fill: '--rule' }), box('act_I', 'numeral', 20, cy + 196, 48, 48, { label: 'I', font: 'serif', italic: true, ink: '--ink' }),
  ];
}

/**
 * Responsive, Refero-locked layout boxes in CSS px for one archetype at `width x height`. The two
 * site archetypes reproduce DESIGN_SYSTEM_V4 §5.1 / §5.2 exactly at 390x844, 1280x800 and 1440x900.
 */
export function layoutWebArchetype(archetypeId: WebArchetypeId, width: number, height: number): WebBox[] {
  const W = width, H = height, m = Math.round(Math.min(W, H) * 0.06);
  switch (archetypeId) {
    case 'desktop_editorial_split': return desktopSplit(W);
    case 'mobile_above_fold': return mobileFold(W);
    case 'sunlit_portal_hero': {
      const aw = Math.min(W - 2 * m, H * 0.5), ah = aw * 1.25, ax = (W - aw) / 2, ay = m + 52;
      return [box('ground', 'ground', 0, 0, W, H, { fill: '--rag' }), box('header_rule', 'rule', 0, 52, W, 1, { fill: '--rule' }),
        box('arch', 'arch', ax, ay, aw, ah, { ink: '--ink' }), box('portal', 'stage', ax + aw * 0.12, ay + aw * 0.12, aw * 0.76, ah - aw * 0.12, { fill: '--sheet' }),
        box('h1_a', 'headline', m, ay + ah + 24, W - 2 * m, 40, { label: 'Light through the arch', font: 'serif', italic: true, ink: '--ink' }),
        pill('cta', (W - 160) / 2, ay + ah + 84, 'Watch it draw', 'primary')];
    }
    case 'fluted_hyperbloom_hero': {
      const sw = W - 2 * m, sh = Math.min(H * 0.55, sw * 0.75), n = 9, fw = sw / n;
      return [box('ground', 'ground', 0, 0, W, H, { fill: '#0E0D12' }), box('stage', 'stage', m, m + 52, sw, sh, { fill: '#17151F' }),
        ...Array.from({ length: n }, (_, i) => box(`flute_${i}`, 'flute', m + i * fw, m + 52, fw, sh, { fill: '--cobalt' })),
        box('h1_a', 'headline', m, m + 80 + sh, sw, 40, { label: 'Fluted glass bloom', font: 'serif', ink: '--rag' }), pill('cta', m, m + 140 + sh, 'Watch it draw', 'primary')];
    }
    case 'neoswiss_grid': {
      const col = (W - 2 * m) / 12, at = (c: number): number => m + c * col;
      return [box('ground', 'ground', 0, 0, W, H, { fill: '--vellum' }),
        ...[0, 3, 5, 9, 12].map((c) => box(`vrule_${c}`, 'rule', at(c), m, 1, H - 2 * m, { fill: '--ink' })),
        ...[0.18, 0.56, 0.82].map((f, i) => box(`hrule_${i}`, 'rule', m, m + f * (H - 2 * m), W - 2 * m, 1, { fill: '--ink' })),
        box('numeral', 'numeral', at(0) + 8, m + 12, col * 3 - 16, Math.min(160, H * 0.14), { label: '30', font: 'serif', ink: '--ink' }),
        box('specimen', 'specimen', at(5) + 8, m + 0.2 * (H - 2 * m), col * 7 - 16, 0.34 * (H - 2 * m), { ink: '--ink' }),
        box('h1_a', 'headline', at(3) + 8, m + 0.6 * (H - 2 * m), col * 6, 40, { label: 'Swell line specimen', font: 'sans', ink: '--ink' }),
        box('caption', 'caption', at(9) + 8, m + 0.6 * (H - 2 * m), col * 3 - 16, 60, { font: 'serif', ink: '--ink-2' })];
    }
    case 'spark_reveal_stage': {
      const sw = Math.min(W - 2 * m, (H - 2 * m - 140) * 0.75), sh = sw / 0.75;
      return [box('ground', 'ground', 0, 0, W, H, { fill: '#0B0B0D' }), box('stage', 'stage', (W - sw) / 2, m + 52, sw, sh, { fill: '#121216' }),
        box('caption', 'caption', (W - sw) / 2, m + 64 + sh, sw, 18, { font: 'serif', italic: true, ink: '--rag' }),
        box('scrub', 'scrub', (W - sw) / 2, m + 92 + sh, sw, 44, { ink: '--rag' })];
    }
    case 'ruled_pricing_ledger': {
      const lw = Math.min(W - 2 * m, 960), lx = (W - lw) / 2, cw = lw / 2, top = m + 96, row = 52, rows = 6;
      const out: B[] = [box('ground', 'ground', 0, 0, W, H, { fill: '--rag' }), box('h2', 'headline', lx, m, lw, 40, { label: 'Two plans, one press', font: 'serif', ink: '--ink' })];
      for (let r = 0; r <= rows + 2; r++) out.push(box(`row_rule_${r}`, 'rule', lx, top + r * row, lw, 1, { fill: r === 0 ? '--ink' : '--rule' }));
      out.push(box('col_rule', 'rule', lx + cw, top, 1, (rows + 2) * row, { fill: '--rule' }));
      for (const [i, name, price] of [[0, 'Open core', '$0'], [1, 'Pro', '$19']] as const) {
        const x = lx + i * cw + 16;
        out.push(box(`plan_${i}`, 'label', x, top + 12, cw - 32, 28, { label: name, font: 'serif', ink: '--ink' }), box(`price_${i}`, 'numeral', x, top + row + 4, cw - 32, 44, { label: price, font: 'serif', ink: '--ink' }));
        for (let r = 2; r < rows + 1; r++) out.push(box(`feat_${i}_${r}`, 'text', x, top + r * row + 16, cw * 0.6, 20, { font: 'sans', ink: '--ink-2' }));
        out.push(pill(`buy_${i}`, x, top + (rows + 1) * row + 4, i ? 'Go Pro' : 'Checkout', i ? 'primary' : 'line'));
      }
      return out;
    }
    default: throw new Error(`p6.layoutWebArchetype: unknown archetype ${String(archetypeId)}`);
  }
}

// ------------------------------------------------------------------ scroll techniques A-E

export type ScrollTechniqueId = 'A' | 'B' | 'C' | 'D' | 'E';
export interface RakingWeights { readonly xp: number; readonly xn: number; readonly yp: number; readonly yn: number; readonly z: number }
export interface ScrollTechniqueOptions {
  /** A: misregister on the way out (`to` keyframes) instead of converging on entry. */
  readonly exit?: boolean;
  /** C: peg-bar window width in CSS px (default 360). */
  readonly windowW?: number;
  /** D: last hydrated progress / regY (dirty check). */
  readonly lastProgress?: number;
  readonly lastRegY?: number;
  /** E: geometry in CSS px (defaults: 390x844 phone, svh 664, plate 270, nav 52). */
  readonly plateTop?: number;
  readonly plateH?: number;
  readonly navH?: number;
  readonly svh?: number;
  readonly innerHeight?: number;
  readonly reducedMotion?: boolean;
}
export interface ScrollTechniqueState {
  readonly id: ScrollTechniqueId;
  readonly progress: number;
  readonly cobalt?: readonly [number, number];
  readonly vermilion?: readonly [number, number];
  readonly key?: readonly [number, number];
  readonly loupeUV?: readonly [number, number];
  readonly loupeTranslatePct?: readonly [number, number];
  readonly lensTranslatePct?: readonly [number, number];
  readonly lightAngleDeg?: number;
  /** B: what the 16-keyframe WAAPI sweep shows (linear between keyframes). */
  readonly weights?: RakingWeights;
  /** B: exact `cos`/`sin` weights at this angle. */
  readonly analyticWeights?: RakingWeights;
  readonly cel?: number;
  readonly translatePx?: number;
  readonly stripTranslatePct?: number;
  readonly regY?: number;
  readonly dirty?: boolean;
  readonly live?: boolean;
  readonly t?: number;
  readonly stableVh?: number;
  /** One-line CSS equivalent of this frame's state. */
  readonly css: string;
}

export const c01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
/** CSS `steps(n, end)`: `floor(p n) / n` below 1, exactly 1 at 1. */
export const stepsEnd = (p: number, n: number): number => (p >= 1 ? 1 : Math.floor(c01(p) * n) / n);
const z0 = (v: number): number => v + 0; // -0 -> 0
export const RAKING = { A0: 150, A1: 30, ELEV: 22, STEPS: 16 } as const;
export function rakingWeights(angleDeg: number): RakingWeights {
  const a = angleDeg * DEG2RAD, e = RAKING.ELEV * DEG2RAD, lx = cos(a) * cos(e), ly = sin(a) * cos(e);
  return { xp: Math.max(0, lx), xn: Math.max(0, -lx), yp: Math.max(0, ly), yn: Math.max(0, -ly), z: sin(e) * 0.6 };
}

/** Exact per-frame state of a §3 scroll technique at range `progress` (0..1) and scroll `velocity`. */
export function evalScrollTechnique(id: ScrollTechniqueId, progress: number, velocity: number, opts: ScrollTechniqueOptions = {}): ScrollTechniqueState {
  const p = c01(Number.isFinite(progress) ? progress : 0);
  switch (id) {
    case 'A': {
      // steps(n, end) with an n-px diagonal slip: one whole px per step, integer arithmetic only
      const kc = Math.round(stepsEnd(p, 5) * 5), kv = Math.round(stepsEnd(p, 6) * 6), fc = opts.exit ? kc : 5 - kc, fv = opts.exit ? kv : 6 - kv;
      const cobalt = [z0(-fc), z0(fc)] as const, vermilion = [z0(fv), z0(-fv)] as const;
      return { id, progress: p, cobalt, vermilion, key: [0, 0], css: `.ink-cobalt{translate:${cobalt[0]}px ${cobalt[1]}px}.ink-vermilion{translate:${vermilion[0]}px ${vermilion[1]}px}` };
    }
    case 'B': {
      const u = 0.2 + 0.6 * p, v = 0.35 + 0.2 * p, angle = RAKING.A0 + (RAKING.A1 - RAKING.A0) * p;
      const seg = Math.min(RAKING.STEPS - 1, Math.floor(p * RAKING.STEPS)), f = p * RAKING.STEPS - seg, step = (RAKING.A1 - RAKING.A0) / RAKING.STEPS;
      const w0 = rakingWeights(RAKING.A0 + step * seg), w1 = rakingWeights(RAKING.A0 + step * (seg + 1));
      const lerp = (k: keyof RakingWeights): number => w0[k] + (w1[k] - w0[k]) * f;
      const weights = { xp: lerp('xp'), xn: lerp('xn'), yp: lerp('yp'), yn: lerp('yn'), z: lerp('z') };
      const loupe = [(u / 0.3 - 0.5) * 100, (2.5 * v - 0.5) * 100] as const, lens = [(0.075 - u) * 100, (0.1 - v) * 100] as const;
      return { id, progress: p, loupeUV: [u, v], loupeTranslatePct: loupe, lensTranslatePct: lens, lightAngleDeg: angle, weights, analyticWeights: rakingWeights(angle), css: `.loupe{translate:${loupe[0].toFixed(2)}% ${loupe[1].toFixed(2)}%}.lens{translate:${lens[0].toFixed(2)}% ${lens[1].toFixed(2)}%}` };
    }
    case 'C': {
      const cel = Math.round(stepsEnd(p, 12) * 12), win = Math.round(opts.windowW ?? 360);
      return { id, progress: p, cel, translatePx: z0(-cel * win), stripTranslatePct: z0((-100 * cel) / 13), css: `.pegbar-strip{translate:${z0(-cel * win)}px 0}` };
    }
    case 'D': {
      const regY = z0(2 * c01((Math.abs(velocity) - 0.004) / 0.06) * Math.sign(velocity || 0));
      const dirty = Math.abs(p - (opts.lastProgress ?? -1)) > 1e-4 || regY !== (opts.lastRegY ?? 0);
      return { id, progress: p, regY, dirty, live: regY !== 0, css: `.ink-vermilion{translate:0 ${regY}px}` };
    }
    case 'E': {
      const svh = opts.svh ?? 664, ih = opts.innerHeight ?? svh, vh = Math.abs(ih - svh) >= 120 ? ih : svh;
      const plateH = opts.plateH ?? 270, from = vh - plateH - 20, to = (opts.navH ?? 52) + 20;
      const top = opts.plateTop ?? from - p * (from - to);
      const t = opts.reducedMotion ? 1 : c01((from - top) / Math.max(vh * 0.3, from - to));
      return { id, progress: p, t, stableVh: vh, css: '.chapter{min-height:calc(75 * var(--svh))}' };
    }
    default: throw new Error(`p6.evalScrollTechnique: unknown technique ${String(id)}`);
  }
}
