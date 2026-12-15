/**
 * Studio right-click: the browser's own menu (Back / Reload / Inspect) never shows over panels or
 * canvases, only where copying text makes sense; workspaces open a small dark menu of real actions.
 */
import { h } from './dom.ts';

export interface ContextMenuItem {
  label: string;
  hint?: string;
  disabled?: boolean;
  /** Draw a rule above this item. */
  sep?: boolean;
  /** Destructive action: vermilion hover. */
  danger?: boolean;
  run: () => void;
}

const NATIVE_MENU = 'input, textarea, code, pre, [data-allow-native-menu]';
let dismiss: (() => void) | null = null;

export function closeContextMenu(): void {
  dismiss?.();
}

/** Opens the menu at client (x, y), kept inside the window; closes on a pick, an outside press, Escape or window blur. */
export function showContextMenu(x: number, y: number, items: readonly ContextMenuItem[]): HTMLElement {
  closeContextMenu();
  const menu = h('div', { class: 'ctx-menu', role: 'menu', 'data-context-menu': '' });
  for (const it of items) {
    if (it.sep) menu.append(h('hr'));
    const run = (): void => (closeContextMenu(), it.run());
    menu.append(h('button', { type: 'button', role: 'menuitem', class: it.danger ? 'danger' : undefined, disabled: !!it.disabled, onclick: run }, it.label, it.hint ? h('span', { class: 'ctx-hint', text: it.hint }) : null));
  }
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - r.width))}px`;
  menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - r.height))}px`;
  const onDown = (e: PointerEvent): void => void (menu.contains(e.target as Node) || closeContextMenu());
  const onKey = (e: KeyboardEvent): void => void (e.key === 'Escape' && closeContextMenu());
  // capture phase: a panel that stops propagation still closes the menu
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', closeContextMenu);
  dismiss = (): void => {
    dismiss = null;
    menu.remove();
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', closeContextMenu);
  };
  menu.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
  return menu;
}

/** Once per page: swallow the browser menu except over inputs, code, pre and `[data-allow-native-menu]`. */
export function suppressNativeContextMenu(doc: Document = document): void {
  doc.addEventListener('contextmenu', (e) => {
    if (!(e.target instanceof Element && e.target.closest(NATIVE_MENU))) e.preventDefault();
  });
}

let toast: HTMLElement | null = null;

/** One bottom-right workbench toast at a time, with an optional action button (`Undo`). */
export function showStudioToast(message: string, opts: { actionLabel?: string; onAction?: () => void; durationMs?: number } = {}): HTMLElement {
  toast?.remove();
  const el = h('div', { class: 'studio-toast', role: 'status', 'aria-live': 'polite', 'data-studio-toast': '' }, h('span', { text: message }));
  const close = (): void => {
    clearTimeout(timer);
    el.remove();
    if (toast === el) toast = null;
  };
  if (opts.actionLabel) el.append(h('button', { type: 'button', 'data-toast-undo': '', text: opts.actionLabel, onclick: () => (close(), opts.onAction?.()) }));
  const timer = setTimeout(close, opts.durationMs ?? 6000);
  document.body.append(el);
  toast = el;
  return el;
}

/** Right-click on `el` opens the items `build` returns for that event (none: no menu). */
export function bindContextMenu(el: HTMLElement, build: (e: MouseEvent) => ContextMenuItem[] | null): void {
  el.addEventListener('contextmenu', (e) => {
    const items = build(e);
    if (!items) return;
    e.preventDefault();
    showContextMenu(e.clientX, e.clientY, items);
  });
}
