/**
 * Monitor Outliner + Glass-Box helpers: AI Live Feed, Project Scenes (undoable CRUD + context menus),
 * MonitorWorkerPool, deterministic X-Ray pass-peel pixel filter, Blender 5.3 bridge pill,
 * "AI Working" banner + Take Over button, and callable MCP Recipe Card.
 */
import { COMPANION_ENVIRONMENT_MODES, STYLE_CARTRIDGES, getCartridgeRosterEntry, sin, type CompanionEnvironmentMode, type RosterTier } from '@sakugra/contracts';
import { bindContextMenu, showStudioToast, type ContextMenuItem } from './contextMenu.ts';
import { h } from './dom.ts';
import { ProjectStore, type ProjectSceneItem } from './projectStore.ts';
import type { SceneMonitorWorkspace } from './sceneMonitor.ts';

export const GLASSBOX_PASSES = ['base_tone', 'normals_shadow', 'cloth_keypose', 'cartridge_print'] as const;
export type GlassBoxPassId = (typeof GLASSBOX_PASSES)[number];
export const GLASSBOX_PASS_LABELS: Record<GlassBoxPassId, string> = {
  base_tone: '1 · Base Tone',
  normals_shadow: '2 · 3D Normals & Shadow',
  cloth_keypose: '3 · Cloth & Keypose',
  cartridge_print: '4 · Cartridge Print',
};

export interface McpStepEvent {
  type: 'mcp_step';
  jobId: string;
  tool: string;
  pass: GlassBoxPassId;
  stepIndex: 1 | 2 | 3 | 4;
  label: string;
  cartridgeId?: string;
  title?: string;
  touchedControls?: string[];
  recipeCall?: { tool: string; args: Record<string, unknown> };
  pngBase64?: string;
  width?: number;
  height?: number;
  sha256?: string;
  ai_generated_pixels: 0;
  timestamp: string;
}

export interface BinAsset {
  id: string;
  name: string;
  kind: 'glb' | 'obj' | 'sprite' | 'video' | 'audio' | 'head_part';
  source: 'drop' | 'glb_baker' | 'mocap' | 'head_sculpt' | 'blender_bridge' | 'mcp_ai' | 'starter';
  format: string;
  sha256?: string;
  width?: number;
  height?: number;
  bytes?: number;
  dataUrl?: string;
  pngBase64?: string;
  glbBytes?: Uint8Array;
  objText?: string;
  wavBytes?: Uint8Array;
  meta?: Record<string, unknown>;
  createdAt: string;
  queued?: boolean;
}

export interface BlenderBridgeStatus {
  connected: boolean;
  blenderVersion?: string | null;
  lastAssetName?: string | null;
  pushCount?: number;
}

const GLASSBOX_CSS =
  '.ws-monitor.active{grid-template-columns:minmax(0,1fr) 264px;grid-template-rows:minmax(0,1fr)}' +
  '.mon-inspector{width:264px;gap:8px;padding:8px;overflow:auto}' +
  '.mon-inspector>.card,.mon-inspector>.mon-outliner{flex:0 0 auto}' +
  '.mon-inspector>.mon-outliner{overflow:visible;border-color:var(--line-soft)}' +
  '.mon-inspector .mon-feed{max-height:200px}' +
  '.mon-topbar{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 10px;background:var(--head);border-bottom:1px solid var(--line)}' +
  '.mon-blender-pill{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border:1px solid var(--line);border-radius:var(--pill);background:var(--bg-deep);color:var(--muted);font:var(--mono);font-size:11px}' +
  '.mon-blender-pill.live{color:var(--ok);border-color:#3E5530;background:#131B10}' +
  '.mon-pass-strip{display:inline-flex;flex-wrap:wrap;gap:3px;margin-left:auto}' +
  '.mon-pass-strip button,.mon-env-strip button,.mon-top-pill{padding:3px 8px;border-radius:var(--pill);font:600 11px/1.2 var(--font-sans);background:var(--bg-deep);color:var(--muted);border:1px solid var(--line);cursor:pointer}' +
  '.mon-pass-strip button.on,.mon-env-strip button.on{background:var(--accent-deep);border-color:var(--accent);color:var(--text)}' +
  '.mon-top-pill.on{background:var(--cobalt-deep);border-color:#1E3F73;color:var(--text)}' +
  '.mon-env-strip{display:inline-flex;gap:3px}' +
  '.mon-wildcard-hud{position:absolute;bottom:10px;left:50%;transform:translateX(-50%);display:inline-flex;align-items:center;gap:6px;padding:4px 10px;background:rgba(20,19,17,0.92);border:1px solid var(--accent);border-radius:var(--pill);font:600 11px/1.2 var(--font-mono);color:var(--text);z-index:4;box-shadow:0 2px 10px rgba(0,0,0,0.45)}' +
  '.mon-wildcard-hud[hidden]{display:none}' +
  '.mon-wildcard-hud button{padding:2px 7px;border-radius:var(--pill);font:600 10.5px/1.2 var(--font-sans);background:var(--bg-deep);color:var(--text);border:1px solid var(--line);cursor:pointer}' +
  '.mon-wildcard-hud button:hover{border-color:var(--accent);background:var(--accent-deep)}' +
  '.mon-ai-banner{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;background:var(--cobalt-deep);border-bottom:1px solid var(--cobalt);color:var(--text);font-size:12px}' +
  '.mon-ai-banner[hidden],.mon-locked-banner[hidden]{display:none}' +
  '.mon-ai-step{font:var(--mono);color:var(--cobalt-text);margin-right:6px}' +
  '.mon-locked-banner{display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--accent-deep);border-bottom:1px solid var(--accent);color:var(--text);font-size:12px;font-weight:600}' +
  '.ai-touched{outline:1px solid var(--cobalt);box-shadow:0 0 0 1px var(--cobalt);border-color:var(--cobalt);border-radius:var(--radius)}' +
  '.mon-recipe-code{margin:0;padding:7px 8px;background:var(--bg-deep);border:1px solid var(--line);border-radius:var(--radius);font:var(--mono);font-size:10.5px;line-height:1.35;color:var(--cobalt-text);overflow:auto;max-height:150px;white-space:pre-wrap;word-break:break-word}';

export function injectGlassBoxStyles(): void {
  if (typeof document === 'undefined' || document.querySelector('style[data-glassbox-styles]')) return;
  document.head.append(h('style', { 'data-glassbox-styles': '', text: GLASSBOX_CSS }));
}

export interface GlassBoxChrome {
  topbar: HTMLElement;
  blenderPill: HTMLElement;
  envBtns: Map<CompanionEnvironmentMode, HTMLButtonElement>;
  computeBtn: HTMLButtonElement;
  wildcardBtn: HTMLButtonElement;
  passBtns: Map<GlassBoxPassId, HTMLButtonElement>;
  wildcardHud: HTMLElement;
  wildcardTakeABtn: HTMLButtonElement;
  wildcardTakeBBtn: HTMLButtonElement;
  aiBanner: HTMLElement;
  aiLabel: HTMLElement;
  aiStep: HTMLElement;
  takeoverBtn: HTMLButtonElement;
  lockedBanner: HTMLElement;
  recipeCard: HTMLElement;
  recipeCode: HTMLElement;
}

const ENV_TITLES: Readonly<Record<CompanionEnvironmentMode, string>> = {
  dry_rag: 'Dry Rag',
  wet_night: 'Wet Night',
  raking_torch: 'Raking Torch',
};

export function buildGlassBoxChrome(
  onPass: (pass: GlassBoxPassId) => void,
  onTakeover: () => void,
  onCopyRecipe: () => void,
  hooks?: {
    onEnv?: (m: CompanionEnvironmentMode) => void;
    onToggleCompute?: () => void;
    onToggleWildcard?: () => void;
    onPickWildcardTake?: (take: 'A' | 'B') => void;
  },
): GlassBoxChrome {
  injectGlassBoxStyles();
  const blenderPill = h('span', { class: 'mon-blender-pill', 'data-blender-pill': '', text: 'Blender 5.3 · Standby' });
  const envBtns = new Map<CompanionEnvironmentMode, HTMLButtonElement>();
  const envStrip = h('div', { class: 'mon-env-strip', 'data-monitor-env-strip': '', role: 'group', 'aria-label': 'Environment Mode' });
  for (const m of COMPANION_ENVIRONMENT_MODES) {
    const eb = h('button', {
      type: 'button',
      'data-monitor-env': m,
      'aria-pressed': String(m === 'dry_rag'),
      class: m === 'dry_rag' ? 'on' : '',
      text: ENV_TITLES[m],
      onclick: () => hooks?.onEnv?.(m),
    });
    envBtns.set(m, eb);
    envStrip.append(eb);
  }
  const computeBtn = h('button', {
    type: 'button',
    class: 'mon-top-pill',
    'data-monitor-compute': '',
    title: 'Toggle WebGL2 GPU Fast shading vs CPU Bit-Exact SHA-256 rendering',
    text: 'CPU Bit-Exact',
    onclick: () => hooks?.onToggleCompute?.(),
  });
  const wildcardBtn = h('button', {
    type: 'button',
    class: 'mon-top-pill',
    'data-monitor-wildcard': '',
    'aria-pressed': 'false',
    title: 'Split-screen compare Faithful Take A vs Wildcard Counter-Pitch Take B live',
    text: 'Wildcard A/B',
    onclick: () => hooks?.onToggleWildcard?.(),
  });
  const passBtns = new Map<GlassBoxPassId, HTMLButtonElement>();
  const passStrip = h('div', { class: 'mon-pass-strip', 'data-glassbox-passes': '', role: 'group', 'aria-label': 'X-Ray Pass Peel' });
  for (const pass of GLASSBOX_PASSES) {
    const btn = h('button', {
      type: 'button',
      'data-glassbox-pass': pass,
      'aria-pressed': String(pass === 'cartridge_print'),
      class: pass === 'cartridge_print' ? 'on' : '',
      text: GLASSBOX_PASS_LABELS[pass],
      onclick: () => onPass(pass),
    });
    passBtns.set(pass, btn);
    passStrip.append(btn);
  }
  const topbar = h('div', { class: 'mon-topbar' }, blenderPill, envStrip, computeBtn, wildcardBtn, passStrip);
  const wildcardTakeABtn = h('button', { type: 'button', 'data-wildcard-pick-a': '', text: 'Lock Take A', onclick: () => hooks?.onPickWildcardTake?.('A') });
  const wildcardTakeBBtn = h('button', { type: 'button', 'data-wildcard-pick-b': '', text: 'Use Take B', onclick: () => hooks?.onPickWildcardTake?.('B') });
  const wildcardHud = h(
    'div',
    { class: 'mon-wildcard-hud', 'data-wildcard-hud': '', hidden: true },
    wildcardTakeABtn,
    h('span', { text: '◄ Drag Split ►' }),
    wildcardTakeBBtn,
  );
  const aiStep = h('span', { class: 'mon-ai-step', text: '0/4' });
  const aiLabel = h('span', { text: 'AI Working' });
  const takeoverBtn = h('button', { type: 'button', class: 'primary', 'data-ai-takeover': '', text: 'Take Over Controls', onclick: onTakeover });
  const aiBanner = h('div', { class: 'mon-ai-banner', 'data-ai-working-banner': '', hidden: true }, h('span', {}, aiStep, aiLabel), takeoverBtn);
  const lockedBanner = h('div', { class: 'mon-locked-banner', 'data-canvas-locked-banner': '', hidden: true, text: 'Canvas Locked — incoming AI & Blender pushes queue in Asset Bin (0 queued)' });
  const recipeCode = h('pre', { class: 'mon-recipe-code', 'data-mcp-recipe-code': '' });
  const recipeCard = h(
    'div',
    { class: 'card', 'data-mcp-recipe-card': '' },
    h('div', { class: 'card-head' }, h('span', { text: 'Callable MCP Recipe' }), h('span', { class: 'pill ok', text: '0 AI' })),
    recipeCode,
    h('button', { type: 'button', class: 'primary', 'data-copy-mcp-recipe': '', text: 'Copy Callable MCP Recipe', onclick: onCopyRecipe }),
  );
  return {
    topbar,
    blenderPill,
    envBtns,
    computeBtn,
    wildcardBtn,
    passBtns,
    wildcardHud,
    wildcardTakeABtn,
    wildcardTakeBBtn,
    aiBanner,
    aiLabel,
    aiStep,
    takeoverBtn,
    lockedBanner,
    recipeCard,
    recipeCode,
  };
}

/** Deterministic pixel-space pass-peel preview filter (no generative models). */
export function applyPassPeelRgba(src: Uint8ClampedArray, w: number, hPx: number, pass: GlassBoxPassId): Uint8ClampedArray {
  if (pass === 'cartridge_print' || w <= 0 || hPx <= 0) return src;
  const out = new Uint8ClampedArray(src.length);
  if (pass === 'base_tone') {
    for (let i = 0; i < src.length; i += 4) {
      const r = src[i], g = src[i + 1], b = src[i + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      out[i] = Math.max(0, Math.min(255, Math.round(0.78 * (r * 0.68 + lum * 0.32) + 28)));
      out[i + 1] = Math.max(0, Math.min(255, Math.round(0.78 * (g * 0.68 + lum * 0.32) + 28)));
      out[i + 2] = Math.max(0, Math.min(255, Math.round(0.78 * (b * 0.68 + lum * 0.32) + 28)));
      out[i + 3] = src[i + 3];
    }
    return out;
  }
  const n = w * hPx;
  const lum = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    lum[p] = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
  }
  const at = (arr: Float32Array, x: number, y: number): number => arr[Math.max(0, Math.min(hPx - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
  if (pass === 'normals_shadow') {
    for (let y = 0; y < hPx; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const gx = -at(lum, x - 1, y - 1) + at(lum, x + 1, y - 1) - 2 * at(lum, x - 1, y) + 2 * at(lum, x + 1, y) - at(lum, x - 1, y + 1) + at(lum, x + 1, y + 1);
        const gy = -at(lum, x - 1, y - 1) - 2 * at(lum, x, y - 1) - at(lum, x + 1, y - 1) + at(lum, x - 1, y + 1) + 2 * at(lum, x, y + 1) + at(lum, x + 1, y + 1);
        const dx = -gx / 255, dy = -gy / 255, dz = 0.65;
        const inv = 1 / Math.hypot(dx, dy, dz);
        const sh = 0.3 + 0.7 * (lum[y * w + x] / 255);
        out[i] = Math.max(0, Math.min(255, Math.round((dx * inv * 0.5 + 0.5) * 217 + 38 * sh)));
        out[i + 1] = Math.max(0, Math.min(255, Math.round((dy * inv * 0.5 + 0.5) * 217 + 38 * sh)));
        out[i + 2] = Math.max(0, Math.min(255, Math.round((dz * inv * 0.5 + 0.5) * 217 + 48 * sh)));
        out[i + 3] = src[i + 3];
      }
    }
    return out;
  }
  // cloth_keypose: highlight silhouette contour & internal keypose fold edges
  const alp = new Float32Array(n);
  for (let p = 0; p < n; p++) alp[p] = src[p * 4 + 3];
  for (let y = 0; y < hPx; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      const gx = at(lum, x + 1, y) - at(lum, x - 1, y);
      const gy = at(lum, x, y + 1) - at(lum, x, y - 1);
      const ax = at(alp, x + 1, y) - at(alp, x - 1, y);
      const ay = at(alp, x, y + 1) - at(alp, x, y - 1);
      const sil = Math.hypot(ax, ay) > 48;
      const edge = Math.hypot(gx, gy) > 44;
      if (sil) {
        out[i] = 244; out[i + 1] = 92; out[i + 2] = 66; out[i + 3] = 255;
      } else if (edge) {
        out[i] = 169; out[i + 1] = 188; out[i + 2] = 245; out[i + 3] = src[i + 3];
      } else {
        out[i] = Math.round(src[i] * 0.36); out[i + 1] = Math.round(src[i + 1] * 0.34); out[i + 2] = Math.round(src[i + 2] * 0.32); out[i + 3] = src[i + 3];
      }
    }
  }
  return out;
}

export function drawAssetMetaOnCanvas(canvas: HTMLCanvasElement, asset: BinAsset): void {
  canvas.width = 480;
  canvas.height = 270;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#11100E'; ctx.fillRect(0, 0, 480, 270);
  ctx.strokeStyle = '#D6361F'; ctx.lineWidth = 2; ctx.strokeRect(12, 12, 456, 246);
  ctx.fillStyle = '#F7F3EA'; ctx.font = 'bold 18px Georgia, serif'; ctx.fillText(asset.name, 26, 52);
  ctx.fillStyle = '#A9BCF5'; ctx.font = '13px monospace';
  ctx.fillText(`kind: ${asset.kind} · format: ${asset.format} · source: ${asset.source}`, 26, 86);
  ctx.fillStyle = '#A69E90';
  ctx.fillText(`bytes: ${asset.bytes ?? 0} · created: ${asset.createdAt}`, 26, 114);
  if (asset.sha256) ctx.fillText(`sha256: ${asset.sha256.slice(0, 32)}...`, 26, 142);
  if (asset.meta) ctx.fillText(`meta: ${JSON.stringify(asset.meta).slice(0, 62)}`, 26, 170);
  ctx.fillStyle = '#8FB873'; ctx.fillText('ai_generated_pixels: 0 · deterministic bin asset', 26, 224);
}

/** Deterministic Environment preview filter (`dry_rag` = untouched baseline; `wet_night` = nocturne + water mirror; `raking_torch` = directional copperplate torch). */
export function applyEnvironmentRgba(
  src: Uint8ClampedArray,
  w: number,
  hPx: number,
  mode: CompanionEnvironmentMode,
): Uint8ClampedArray {
  if (mode === 'dry_rag' || w <= 0 || hPx <= 0) return src;
  const out = new Uint8ClampedArray(src.length);
  const clampB = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  if (mode === 'wet_night') {
    const horizon = Math.max(1, Math.floor(hPx * 0.78));
    for (let y = 0; y < hPx; y++) {
      const below = y >= horizon;
      const depth = below ? (y - horizon + 1) / Math.max(1, hPx - horizon) : 0;
      const mirY = below ? Math.max(0, Math.min(horizon - 1, Math.round(horizon - 1 - (y - horizon) * 1.35))) : y;
      const ripple = below ? Math.round(sin(y * 0.55 + depth * 9) * (1.2 + 2.8 * depth)) : 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (!below) {
          const r = src[i], g = src[i + 1], b = src[i + 2];
          out[i] = clampB(r * 0.74 + 6);
          out[i + 1] = clampB(g * 0.8 + 10);
          out[i + 2] = clampB(b * 0.92 + 24);
          out[i + 3] = src[i + 3];
        } else {
          const mx = Math.max(0, Math.min(w - 1, x + ripple));
          const mi = (mirY * w + mx) * 4;
          const sheen = 0.52 - 0.24 * depth + 0.08 * sin(x * 0.14 + y * 0.7);
          const baseR = src[i] * 0.26 + 10, baseG = src[i + 1] * 0.3 + 16, baseB = src[i + 2] * 0.38 + 34;
          out[i] = clampB(baseR + src[mi] * sheen * 0.72);
          out[i + 1] = clampB(baseG + src[mi + 1] * sheen * 0.8);
          out[i + 2] = clampB(baseB + src[mi + 2] * sheen * 0.96);
          out[i + 3] = src[i + 3];
        }
      }
    }
    return out;
  }
  // raking_torch: warm upper-left directional torch cone + crisp tenebrist shadow falloff
  const tx = w * 0.28, ty = hPx * 0.26, rad = Math.max(1, Math.hypot(w, hPx) * 0.72);
  for (let y = 0; y < hPx; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const d = Math.hypot(x - tx, y - ty) / rad;
      const cone = Math.max(0, 1 - d);
      const gain = 0.34 + 0.92 * cone * cone;
      const warm = 18 * cone * cone;
      out[i] = clampB(src[i] * gain + warm);
      out[i + 1] = clampB(src[i + 1] * gain + warm * 0.52);
      out[i + 2] = clampB(src[i + 2] * (gain * 0.9) - warm * 0.25);
      out[i + 3] = src[i + 3];
    }
  }
  return out;
}

const ROSTER_TIERS_UI: readonly { tier: RosterTier; code: string; label: string; collapsed?: boolean }[] = [
  { tier: 'tier_a_hero_motion', code: '60', label: 'Motion 60fps' },
  { tier: 'tier_b_still_web', code: 'PW', label: 'Print & Web' },
  { tier: 'tier_c_optic_accent', code: 'FX', label: 'Optics & Accents' },
  { tier: 'tier_d_merged_retired', code: 'LG', label: 'Consolidated Legacy', collapsed: true },
];

export function buildCartridgePicker(chips: Map<string, HTMLButtonElement>, onPick: (id: string) => void): HTMLElement {
  const chip = (id: string, title: string, code: string, ramp: readonly string[], rosterTier?: RosterTier): HTMLButtonElement => {
    const b = h(
      'button',
      {
        class: 'cart-chip',
        'data-cartridge': id,
        ...(rosterTier ? { 'data-roster-tier': rosterTier } : {}),
        title,
        onclick: () => onPick(id),
      },
      h('span', { class: 'cart-ramp', style: `background:linear-gradient(90deg,${ramp.map((x) => `#${x}`).join(',')})` }),
      h('span', { class: 'cart-code', text: code }),
    );
    chips.set(id, b);
    return b;
  };
  const picker = h('div', { class: 'cart-groups', 'data-cartridge-roster': '4-tier' }, chip('native', 'Native look', 'scene', ['26221c', '6b5f52', 'f2ead9']));
  const grids = new Map<RosterTier, HTMLElement>();
  for (const spec of ROSTER_TIERS_UI) grids.set(spec.tier, h('div', { class: 'cart-grid' }));
  for (const c of STYLE_CARTRIDGES) {
    const entry = getCartridgeRosterEntry(c.id);
    const tier: RosterTier = entry?.rosterTier ?? 'tier_b_still_web';
    const tip = entry ? `${c.title} — ${entry.mediumSummary}` : c.title;
    grids.get(tier)!.append(chip(c.id, tip, c.shortCode.slice(0, 3), c.paletteRamp, tier));
  }
  for (const spec of ROSTER_TIERS_UI) {
    const grid = grids.get(spec.tier)!;
    if (!grid.childElementCount) continue;
    if (spec.collapsed) {
      picker.append(
        h(
          'details',
          { class: 'cart-legacy', 'data-roster-tier': spec.tier },
          h('summary', { class: 'cart-group cart-legacy-sum' }, h('span', { class: 'cart-letter', text: spec.code }), `${spec.label} (${grid.childElementCount})`),
          grid,
        ),
      );
    } else {
      picker.append(
        h('div', { class: 'cart-group', 'data-roster-tier': spec.tier }, h('span', { class: 'cart-letter', text: spec.code }), `${spec.label} (${grid.childElementCount})`),
        grid,
      );
    }
  }
  return picker;
}

export function buildRecipeJson(lastStep: McpStepEvent | null, fallbackArgs: Record<string, unknown>): string {
  if (lastStep?.recipeCall) return JSON.stringify({ tool: lastStep.recipeCall.tool, args: lastStep.recipeCall.args, ai_generated_pixels: 0 }, null, 2);
  return JSON.stringify({ tool: 'sakugra_preview_cartridge', args: fallbackArgs, ai_generated_pixels: 0 }, null, 2);
}

export async function decodePngBytes(bytes: Uint8Array): Promise<ImageBitmap> {
  return createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
}

export function formatCollabPrompt(sceneId: string, sceneLabel: string, cartId: string, lightAz: number, yawDeg: number, contrast: number, warmth: number, frame: number, frames: number, note: string): string {
  const cart = STYLE_CARTRIDGES.find((x) => x.id === cartId);
  const call = cart ? `sakugra_preview_cartridge {"cartridgeId":"${cart.id}","subject":"showcase"}` : 'sakugra_preview_cartridge {"subject":"showcase"}';
  return [
    `Co-direct this Sakugra scene with me: ${note || 'polish this shot'}.`,
    `Scene ${sceneId} (${sceneLabel}) · cartridge ${cart ? `${cart.id} ${cart.title}` : 'native look'} · key light ${lightAz}° · yaw ${yawDeg}° · contrast ${contrast}% · warmth ${warmth} · frame ${frame}/${frames}.`,
    `Run ${call}; it mirrors the frame into my Studio's AI LIVE FEED with its SHA-256 receipt (0 AI pixels). For camera or cut changes follow up with sakugra_stage_apply.`,
  ].join('\n');
}

export function buildTransportBar(
  playBtn: HTMLButtonElement,
  loopBtn: HTMLButtonElement,
  fpsPick: HTMLSelectElement,
  slider: HTMLInputElement,
  frameLabel: HTMLElement,
  zoomBtns: Map<'fit' | 1 | 2 | 4, HTMLButtonElement>,
  onSeekDelta: (delta: number) => void,
  onSeekEdge: (end: boolean) => void,
  onZoom: (z: 'fit' | 1 | 2 | 4) => void,
): HTMLElement {
  const step = (label: string, title: string, attr: string, fn: () => void): HTMLButtonElement => h('button', { 'data-monitor-step': attr, title, text: label, onclick: fn });
  const zoomGroup = h('div', { class: 'seg', role: 'group', 'aria-label': 'Zoom' });
  for (const z of ['fit', 1, 2, 4] as const) {
    const b = h('button', { 'data-monitor-zoom': String(z), text: z === 'fit' ? 'Fit' : `${z}x`, onclick: () => onZoom(z) });
    zoomBtns.set(z, b);
    zoomGroup.append(b);
  }
  return h('div', { class: 'transport' }, step('|◄', 'First frame (Home)', 'start', () => onSeekEdge(false)), step('◄', 'Previous frame (←)', '-1', () => onSeekDelta(-1)), playBtn, step('►', 'Next frame (→)', '+1', () => onSeekDelta(1)), step('►|', 'Last frame (End)', 'end', () => onSeekEdge(true)), loopBtn, fpsPick, slider, frameLabel, zoomGroup);
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildMonitorStaticCards(
  collabNote: HTMLInputElement,
  shaOut: HTMLElement,
  receiptInfo: HTMLElement,
  onCopyCollab: () => void,
  onNav: (id: string) => void,
  onDownload: () => void,
  onDirectCollab?: () => void,
): HTMLElement[] {
  return [
    h(
      'div',
      { class: 'card', 'data-monitor-collab': '' },
      h('div', { class: 'card-head', text: 'Co-Direct with Your AI' }),
      h('div', { class: 'muted', text: 'Press Enter to steer this 3D scene live in-app, or copy a prompt for your AI assistant.' }),
      collabNote,
      ...(onDirectCollab ? [h('button', { type: 'button', class: 'primary', 'data-collab-direct': '', text: '✦ Direct Live Scene (Enter)', onclick: onDirectCollab })] : []),
      h('button', { type: 'button', class: onDirectCollab ? '' : 'primary', 'data-collab-copy': '', text: '✦ Copy Prompt for your AI assistant', onclick: onCopyCollab }),
    ),
    h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('span', { text: 'Zero-AI Receipt' }), h('span', { class: 'pill ok', text: 'ai_generated_pixels: 0' })), h('div', { class: 'muted', text: 'SHA-256 of the frame on screen' }), shaOut, receiptInfo),
    h('div', { class: 'card mon-actions' }, h('button', { 'data-monitor-jump': 'forge', text: '✎ Jump to Sprite Forge', onclick: () => onNav('forge') }), h('button', { 'data-monitor-jump': 'stage', text: '🎬 Jump to Stage Director', onclick: () => onNav('stage') }), h('button', { class: 'primary', 'data-monitor-download': '', text: '⬇ Download PNG', onclick: onDownload })),
  ];
}

export function bindMonitorStageMenu(
  stageBox: HTMLElement,
  onCopyPrompt: () => void,
  onNav: (id: string) => void,
  onDownload: () => void,
  hasSha: () => boolean,
  onCopyReceipt: () => void,
  onReset: () => void,
): void {
  bindContextMenu(stageBox, () => [
    { label: '✦ Copy AI Co-Director Handover Prompt', run: onCopyPrompt },
    { label: '▸ Send Scene to Stage Director', run: () => onNav('stage') },
    { label: '✎ Open in Sprite & Pixel Forge', run: () => onNav('forge') },
    { label: '⬇ Download Frame PNG', sep: true, run: onDownload },
    { label: '⧉ Copy SHA-256 Zero-AI Receipt', disabled: !hasSha(), run: onCopyReceipt },
    { label: '↺ Reset Light, Yaw & Grading', sep: true, run: onReset },
  ]);
}

/** Pool size: one Worker per core up to 6 (4 when the browser does not say). */
export const monitorPoolSize = (cores: number | undefined = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined): number =>
  Math.min(6, cores || 4);

/** The slice of `Worker` the pool uses (a fake in the unit tests). */
export interface PoolWorker {
  postMessage(msg: unknown): void;
  /** Only `data` (message) and `message` (error) are read. */
  addEventListener(type: 'message' | 'error', fn: (e: { data?: unknown; message?: string }) => void): void;
  terminate(): void;
}

/**
 * N Monitor Workers, one frame in flight each. Free workers pull the next frame the monitor wants
 * (a shared queue, so a slow frame never blocks the others); answers land in the frame cache by
 * index, so playback order stays deterministic whatever order they finish in.
 */
export class MonitorWorkerPool<M = unknown> {
  readonly size: number;
  private readonly workers: { w: PoolWorker; busy: boolean }[] = [];
  private readonly make: () => PoolWorker;
  private readonly onMessage: (m: M) => void;
  private readonly onError: (msg: string) => void;
  private disposed = false;

  constructor(make: () => PoolWorker, onMessage: (m: M) => void, onError: (msg: string) => void, size = monitorPoolSize()) {
    this.make = make;
    this.onMessage = onMessage;
    this.onError = onError;
    this.size = Math.max(1, Math.floor(size));
  }

  /** Workers started so far (they start lazily, on the first frames asked for). */
  get started(): number {
    return this.workers.length;
  }

  get busy(): number {
    return this.workers.filter((s) => s.busy).length;
  }

  /** Hand `msg` to a free worker (starting one if the pool is not full); false when all are busy. */
  dispatch(msg: unknown): boolean {
    if (this.disposed) return false;
    let slot = this.workers.find((s) => !s.busy);
    if (!slot && this.workers.length < this.size) {
      const w = this.make();
      const s = { w, busy: false };
      w.addEventListener('message', (e) => {
        s.busy = false;
        if (!this.disposed) this.onMessage(e.data as M);
      });
      w.addEventListener('error', (e) => {
        s.busy = false;
        if (!this.disposed) this.onError(`render worker: ${e.message || 'failed to load'}`);
      });
      this.workers.push(s);
      slot = s;
    }
    if (!slot) return false;
    slot.busy = true;
    slot.w.postMessage(msg);
    return true;
  }

  dispose(): void {
    this.disposed = true;
    for (const s of this.workers) s.w.terminate();
    this.workers.length = 0;
  }
}

export class MonitorOutliner {
  readonly store = new ProjectStore();
  readonly el: HTMLElement;
  private readonly m: SceneMonitorWorkspace;
  private readonly feedList = h('div', { class: 'mon-feed', 'data-monitor-feed': '' });
  private readonly feedCount = h('span', { class: 'pill', text: '0' });
  private readonly sceneList = h('div', { class: 'mon-scenes', 'data-project-scenes': '' });

  constructor(m: SceneMonitorWorkspace) {
    this.m = m;
    this.store.onChange = () => this.renderScenes();
    const tool = (attr: string, text: string, title: string, fn: () => void): HTMLButtonElement => h('button', { class: 'pane-btn', [attr]: '', title, 'aria-label': title, text, onclick: fn });
    this.el = h(
      'aside',
      { class: 'mon-pane mon-outliner' },
      h('div', { class: 'pane-head' }, h('span', { text: 'AI Live Feed' }), this.feedCount),
      this.feedList,
      h(
        'div',
        { class: 'pane-head' },
        h('span', { text: 'Project Scenes' }),
        h('span', { class: 'pane-tools' }, tool('data-scene-new', '+ New Scene', 'New scene from the look on screen', () => this.newScene()), tool('data-scene-restore', '↺', 'Restore Starter Scenes', () => this.restore())),
      ),
      this.sceneList,
    );
    bindContextMenu(this.sceneList, (e) => {
      const card = (e.target as Element).closest<HTMLElement>('.mon-scene');
      return card ? this.sceneMenu(card.dataset.sceneId ?? '') : null;
    });
    // only over an item: a right-click on the bare feed keeps no menu at all
    bindContextMenu(this.feedList, (e) => {
      const ev = (e.target as Element).closest<HTMLElement>('.mon-ev');
      return ev ? this.feedMenu(Number(ev.dataset.feedIndex)) : null;
    });
    document.addEventListener('keydown', (e) => this.onKey(e));
    this.renderFeed();
    this.renderScenes();
  }

  undo(): boolean {
    return this.store.undo();
  }

  redo(): boolean {
    return this.store.redo();
  }

  newScene(): ProjectSceneItem | null {
    const s = this.store.addScene(this.m.look(), this.m.sceneId);
    if (s) this.m.loadScene(s.id, true);
    return s;
  }

  restore(): void {
    this.store.restoreStarterScenes();
    showStudioToast('Restored the starter scenes', { actionLabel: 'Undo', onAction: () => this.undo() });
  }

  /** Delete a scene; the selection moves to its neighbour and the toast offers Undo. */
  deleteScene(id: string): void {
    const i = this.store.scenes.findIndex((s) => s.id === id);
    const gone = this.store.deleteScene(id);
    if (!gone) return;
    const next = this.store.scenes[Math.min(i, this.store.scenes.length - 1)];
    if (id === this.m.sceneId && next) this.m.loadScene(next.id, this.m.playing);
    showStudioToast(`Deleted "${gone.label}"`, { actionLabel: 'Undo', onAction: () => this.undo() });
  }

  /** Inline rename on the card: Enter or blur saves, Escape cancels. */
  rename(id: string): void {
    const b = this.sceneList.querySelector<HTMLElement>(`[data-scene-id="${CSS.escape(id)}"] b`);
    const s = this.store.find(id);
    if (!b || !s) return;
    const input = h('input', { type: 'text', value: s.label, maxlength: '80', 'aria-label': 'Scene name', 'data-scene-rename-input': '' });
    let done = false;
    const finish = (save: boolean): void => {
      if (done) return;
      done = true;
      if (!(save && this.store.renameScene(id, input.value))) this.renderScenes();
    };
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (e) => e.stopPropagation());
    b.replaceWith(input);
    input.focus();
    input.select();
  }

  /** The selected card gets `.on`. */
  mark(): void {
    for (const c of this.sceneList.querySelectorAll<HTMLElement>('[data-scene-id]')) c.classList.toggle('on', c.dataset.sceneId === this.m.sceneId);
  }

  renderScenes(): void {
    const list = this.store.scenes;
    this.sceneList.replaceChildren(...(list.length ? list.map((s, i) => this.card(s, i)) : [h('div', { class: 'mon-empty', 'data-scene-empty': '' }, h('b', { text: 'No scenes' }), h('span', { text: 'Click + New Scene or Restore Starter Scenes.' }))]));
    this.mark();
  }

  renderFeed(): void {
    const feed = this.m.feed;
    this.feedCount.textContent = String(feed.length);
    if (feed.length === 0) {
      this.feedList.replaceChildren(
        h('div', { class: 'mon-empty' }, h('b', { text: 'Waiting for your AI…' }), h('span', { text: 'Ask your AI assistant to call cf_stage_apply or send a studio_command: each scene, cut and finished sheet lands here live.' })),
      );
      return;
    }
    this.feedList.replaceChildren(
      ...feed.map((ev, i) =>
        h(
          'button',
          { class: `mon-ev ev-${ev.kind}`, 'data-feed-kind': ev.kind, 'data-feed-index': String(i), 'aria-disabled': ev.go ? undefined : 'true', title: ev.go ? `Open ${ev.go}` : 'Right-click for actions', onclick: () => ev.go && this.m.nav(ev.go) },
          h('span', { class: 'ev-kind', text: ev.kind.replace('_', ' ') }),
          h('span', { class: 'ev-text', text: ev.text }),
          h('span', { class: 'ev-at', text: ev.at }),
        ),
      ),
    );
  }

  private card(s: ProjectSceneItem, i: number): HTMLElement {
    const title = h('b', { text: s.label, title: 'Double-click to rename' });
    title.addEventListener('dblclick', (e) => (e.stopPropagation(), this.rename(s.id)));
    // a div, not a button: the rename input may not sit inside a button
    return h(
      'div',
      {
        class: 'mon-scene',
        role: 'button',
        tabindex: '0',
        title: s.blurb,
        'data-starter': s.id,
        'data-scene-id': s.id,
        onclick: (e: MouseEvent) => e.detail < 2 && !(e.target as Element).closest('input') && this.m.loadScene(s.id, true),
        onkeydown: (e: KeyboardEvent) => e.key === 'Enter' && e.target === e.currentTarget && this.m.loadScene(s.id, true),
      },
      h('span', { class: 'mon-num', text: String(i + 1) }),
      h('span', { class: 'mon-scene-body' }, title, h('small', { text: s.blurb })),
      h('span', { class: 'chip', text: s.code }),
    );
  }

  private sceneMenu(id: string): ContextMenuItem[] | null {
    const i = this.store.scenes.findIndex((s) => s.id === id);
    if (i < 0) return null;
    return [
      { label: 'Open Scene', run: () => this.m.loadScene(id, true) },
      { label: 'Duplicate Scene', run: () => this.store.duplicateScene(id) },
      { label: 'Rename Scene...', run: () => this.rename(id) },
      { label: 'Move Scene Up', sep: true, disabled: i === 0, run: () => this.store.reorderScene(id, -1) },
      { label: 'Move Scene Down', disabled: i === this.store.scenes.length - 1, run: () => this.store.reorderScene(id, 1) },
      { label: 'Send to Stage Director', sep: true, run: () => this.m.nav('stage') },
      { label: 'Restore Starter Scenes', run: () => this.restore() },
      { label: 'Delete Scene', hint: 'Del', sep: true, danger: true, run: () => this.deleteScene(id) },
    ];
  }

  private feedMenu(i: number): ContextMenuItem[] | null {
    const ev = this.m.feed[i];
    if (!ev) return null;
    const drop = (all: boolean): void => {
      this.m.feed.splice(all ? 0 : i, all ? this.m.feed.length : 1);
      this.renderFeed();
    };
    return [
      {
        label: 'Save as Project Scene',
        run: () => {
          const s = this.store.saveFeedItemAsScene(ev.text, this.m.scene.id, ev.cartridge);
          if (s) showStudioToast(`Saved "${s.label}" to Project Scenes`, { actionLabel: 'Undo', onAction: () => this.undo() });
        },
      },
      { label: 'Copy SHA-256 Receipt', disabled: !ev.sha, run: () => this.m.copy(JSON.stringify({ sha256: ev.sha, event: ev.kind, text: ev.text, at: ev.at, ai_generated_pixels: 0 })) },
      { label: 'Remove from Feed', sep: true, run: () => drop(false) },
      { label: 'Clear Entire Feed', danger: true, run: () => drop(true) },
    ];
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.m.el?.classList.contains('active') || e.altKey) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z' && !e.shiftKey) this.undo();
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) this.redo();
    else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && this.store.find(this.m.sceneId)) this.deleteScene(this.m.sceneId);
    else return;
    e.preventDefault();
  }
}
