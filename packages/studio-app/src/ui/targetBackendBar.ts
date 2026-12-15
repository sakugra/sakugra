/**
 * DESIGN_SYSTEM_V4 Target Integration Toggle Pill Bar (`Target: [Standalone] [Blender 5.3] [Godot 4]`).
 *
 * Copperplate & Risograph styling (1px hairline border, warm rag paper `#F7F3EA`, obsidian ink `#141210`,
 * copper/vermilion accent `#C2412D`, pill radii, zero offset shadow slabs, zero legacy cartoon yellow).
 * Persists selection in `localStorage['sakugra.targetBackend']` (default `'standalone'`) and cleanly
 * hides/reveals `[data-target-only="godot"]`, `[data-target-only="blender"]`, `.tres` links, and
 * `MemoryStage` controls while normalizing legacy `"Sprite & Godot Export"` headings.
 */
import {
  DEFAULT_TARGET_BACKEND,
  normalizeTargetBackend,
  TARGET_BACKEND_IDS,
  TARGET_BACKEND_SPECS,
  TARGET_BACKEND_STORAGE_KEY,
  type SakugraTargetBackend,
  type TargetBackendSpec,
} from '@sakugra/contracts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface TargetBackendBarOptions {
  readonly initialTarget?: SakugraTargetBackend;
  readonly storage?: StorageLike | null;
  readonly doc?: Document | null;
  readonly onChange?: (target: SakugraTargetBackend, spec: TargetBackendSpec) => void;
}

export interface TargetBackendBarHandle {
  readonly element: HTMLElement;
  readonly getTarget: () => SakugraTargetBackend;
  readonly setTarget: (target: SakugraTargetBackend) => void;
  readonly syncDocument: () => void;
  readonly destroy: () => void;
}

const STYLE_ID = 'sakugra-target-backend-bar-v4';
const LEGACY_GODOT_HEADING_RE = /Sprite\s*&\s*Godot\s*Export/gi;
const UNIVERSAL_HEADING = 'Sprites & Universal Export';

const BAR_CSS = `
.sakugra-target-bar{display:inline-flex;align-items:center;gap:6px;padding:2px 6px 2px 9px;border:1px solid #2E2A24;border-radius:999px;background:#181613;color:#F7F3EA;font:500 11px/1.2 system-ui,-apple-system,"Segoe UI",sans-serif;}
.sakugra-target-bar__label{color:#A39B8F;font-size:10px;letter-spacing:.05em;text-transform:uppercase;user-select:none;}
.sakugra-target-bar__group{display:inline-flex;align-items:center;gap:2px;}
.sakugra-target-bar__pill{appearance:none;border:1px solid transparent;border-radius:999px;background:transparent;color:#C8C0B4;padding:4px 9px;font:500 11px/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;transition:background .12s ease,color .12s ease,border-color .12s ease;}
.sakugra-target-bar__pill:hover{background:rgba(247,243,234,.08);color:#F7F3EA;}
.sakugra-target-bar__pill[aria-pressed="true"]{background:#F7F3EA;color:#141210;border-color:#F7F3EA;font-weight:600;}
.sakugra-target-bar__pill[aria-pressed="true"]::before{content:"";display:inline-block;width:5px;height:5px;margin-right:5px;border-radius:999px;background:#C2412D;vertical-align:1px;}
`.trim();

function safeStorage(opt: StorageLike | null | undefined): StorageLike | null {
  if (opt !== undefined) return opt;
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

export function readStoredTargetBackend(storage?: StorageLike | null): SakugraTargetBackend {
  const s = safeStorage(storage);
  if (!s) return DEFAULT_TARGET_BACKEND;
  try {
    return normalizeTargetBackend(s.getItem(TARGET_BACKEND_STORAGE_KEY));
  } catch {
    return DEFAULT_TARGET_BACKEND;
  }
}

export function writeStoredTargetBackend(target: SakugraTargetBackend, storage?: StorageLike | null): void {
  const s = safeStorage(storage);
  if (!s) return;
  try {
    s.setItem(TARGET_BACKEND_STORAGE_KEY, target);
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

function isHtmlElementLike(el: unknown): el is HTMLElement {
  if (!el || typeof el !== 'object') return false;
  if (typeof HTMLElement !== 'undefined') return el instanceof HTMLElement;
  return 'style' in el && 'dataset' in el;
}

function setVisibility(el: Element, visible: boolean): void {
  if (isHtmlElementLike(el)) {
    el.hidden = !visible;
    el.style.display = visible ? '' : 'none';
  }
  if (visible) el.removeAttribute('aria-hidden');
  else el.setAttribute('aria-hidden', 'true');
}

function isMemoryStageControl(el: Element): boolean {
  const kind = (el.getAttribute('data-export-kind') || '').toLowerCase();
  const action = (el.getAttribute('data-action') || '').toLowerCase();
  const id = (el.getAttribute('id') || '').toLowerCase();
  if (kind.includes('memory-stage') || kind.includes('memorystage')) return true;
  if (action.includes('memory-stage') || action.includes('memorystage')) return true;
  if (id.includes('memory-stage') || id.includes('memorystage')) return true;
  if (el.tagName === 'BUTTON' || el.tagName === 'A') {
    const txt = (el.textContent || '').trim().toLowerCase();
    if (txt.includes('memorystage') || txt.includes('memory stage') || txt.includes('.tres')) return true;
  }
  return false;
}

/**
 * Apply target-specific visibility and label normalization across `doc`:
 * - Hides `[data-target-only="godot"]`, `.tres` download links, and `MemoryStage` controls unless `'godot'`.
 * - Reveals `[data-target-only="blender"]` controls only when `'blender'` is active.
 * - Normalizes legacy `"Sprite & Godot Export"` headings to `"Sprites & Universal Export"` when `target !== 'godot'`.
 */
export function applyTargetBackendToDocument(doc: Document, targetInput: SakugraTargetBackend): void {
  const target = normalizeTargetBackend(targetInput);
  if (doc.documentElement) {
    doc.documentElement.dataset.sakugraTarget = target;
  }

  for (const el of Array.from(doc.querySelectorAll('[data-target-only]'))) {
    const req = normalizeTargetBackend(el.getAttribute('data-target-only'));
    setVisibility(el, req === target);
  }

  for (const link of Array.from(doc.querySelectorAll('a[download], a[href]'))) {
    if (link.hasAttribute('data-target-only')) continue;
    const dl = (link.getAttribute('download') || '').toLowerCase();
    const href = (link.getAttribute('href') || '').toLowerCase();
    if (dl.endsWith('.tres') || href.endsWith('.tres') || dl.endsWith('.gdshader') || href.endsWith('.gdshader')) {
      setVisibility(link, target === 'godot');
    }
  }

  for (const el of Array.from(doc.querySelectorAll('button, a, [data-export-kind], [data-action]'))) {
    if (el.hasAttribute('data-target-only')) continue;
    if (typeof el.closest === 'function' && el.closest('.sakugra-target-bar')) continue;
    if (isMemoryStageControl(el)) {
      setVisibility(el, target === 'godot');
    }
  }

  const labelNodes = doc.querySelectorAll('h1, h2, h3, h4, button, a, label, span, [data-export-title]');
  for (const node of Array.from(labelNodes)) {
    if (typeof node.closest === 'function' && node.closest('.sakugra-target-bar')) continue;
    if (!isHtmlElementLike(node)) continue;
    const saved = node.dataset.sakugraGodotLabel;
    const text = node.textContent || '';
    if (saved) {
      node.textContent = target === 'godot' ? saved : saved.replace(LEGACY_GODOT_HEADING_RE, UNIVERSAL_HEADING);
    } else if (LEGACY_GODOT_HEADING_RE.test(text)) {
      LEGACY_GODOT_HEADING_RE.lastIndex = 0;
      node.dataset.sakugraGodotLabel = text;
      if (target !== 'godot') {
        node.textContent = text.replace(LEGACY_GODOT_HEADING_RE, UNIVERSAL_HEADING);
      }
    }
    LEGACY_GODOT_HEADING_RE.lastIndex = 0;
  }
}

function ensureStyles(doc: Document): void {
  if (!doc.head || doc.getElementById(STYLE_ID)) return;
  const st = doc.createElement('style');
  st.id = STYLE_ID;
  st.textContent = BAR_CSS;
  doc.head.appendChild(st);
}

/**
 * Mount the compact `Target: [Standalone] [Blender 5.3] [Godot 4]` segmented pill bar into `host`.
 */
export function mountTargetBackendBar(host: HTMLElement, opts: TargetBackendBarOptions = {}): TargetBackendBarHandle {
  const doc = opts.doc ?? host.ownerDocument;
  const storage = safeStorage(opts.storage);
  ensureStyles(doc);

  let active: SakugraTargetBackend =
    opts.initialTarget !== undefined ? normalizeTargetBackend(opts.initialTarget) : readStoredTargetBackend(storage);

  const bar = doc.createElement('div');
  bar.className = 'sakugra-target-bar';
  bar.setAttribute('role', 'group');
  bar.setAttribute('aria-label', 'Target export integration');

  const label = doc.createElement('span');
  label.className = 'sakugra-target-bar__label';
  label.textContent = 'Target:';
  bar.appendChild(label);

  const group = doc.createElement('div');
  group.className = 'sakugra-target-bar__group';
  bar.appendChild(group);

  const buttons = new Map<SakugraTargetBackend, HTMLButtonElement>();
  const listeners: Array<{ btn: HTMLButtonElement; fn: () => void }> = [];

  const syncButtons = (): void => {
    for (const [id, btn] of buttons.entries()) {
      const pressed = id === active;
      btn.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      btn.dataset.active = pressed ? 'true' : 'false';
    }
    bar.dataset.target = active;
    bar.title = TARGET_BACKEND_SPECS[active].tagline;
  };

  const syncDocument = (): void => {
    if (doc) applyTargetBackendToDocument(doc, active);
  };

  const setTarget = (next: SakugraTargetBackend): void => {
    const normalized = normalizeTargetBackend(next);
    active = normalized;
    writeStoredTargetBackend(active, storage);
    syncButtons();
    syncDocument();
    opts.onChange?.(active, TARGET_BACKEND_SPECS[active]);
  };

  for (const id of TARGET_BACKEND_IDS) {
    const spec = TARGET_BACKEND_SPECS[id];
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'sakugra-target-bar__pill';
    btn.dataset.targetChoice = id;
    btn.textContent = spec.shortLabel;
    btn.title = spec.tagline;
    const fn = (): void => setTarget(id);
    btn.addEventListener('click', fn);
    listeners.push({ btn, fn });
    buttons.set(id, btn);
    group.appendChild(btn);
  }

  host.appendChild(bar);
  syncButtons();
  syncDocument();

  return {
    element: bar,
    getTarget: () => active,
    setTarget,
    syncDocument,
    destroy: () => {
      for (const { btn, fn } of listeners) btn.removeEventListener('click', fn);
      bar.remove();
    },
  };
}
