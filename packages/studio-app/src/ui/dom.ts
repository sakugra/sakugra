/**
 * Small DOM helpers. The studio UI is plain TypeScript and DOM, no framework.
 */

export type Child = Node | string | number | null | undefined | false;

/** Create an element. `class`, `text`, `on<event>` handlers, properties (non-strings) and attributes (strings). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const k of Object.keys(attrs)) {
    const v = attrs[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (typeof v !== 'string' && k in el) (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  add(el, ...children);
  return el;
}

export function add(el: Element, ...children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'object' ? c : String(c));
  }
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** A titled panel. `data-panel` names it for the tests. */
export function panel(id: string, title: string, ...children: Child[]): HTMLElement {
  return h('section', { class: 'panel', 'data-panel': id }, h('h2', { text: title }), ...children);
}

/** Put RGBA pixels on a canvas at 1x and show it enlarged by an integer factor (nearest neighbour through CSS). */
export function drawRgba(canvas: HTMLCanvasElement, w: number, hgt: number, rgba: Uint8Array | Uint8ClampedArray, scale = 1): void {
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== hgt) canvas.height = hgt;
  canvas.style.width = `${w * scale}px`;
  canvas.style.height = `${hgt * scale}px`;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, hgt), 0, 0);
}

/** A canvas for true-pixel output: never smoothed. */
export function pixelCanvas(id: string, w = 1, hgt = 1): HTMLCanvasElement {
  return h('canvas', { class: 'px', 'data-canvas': id, width: w, height: hgt });
}

export function hexToCss(hex: string): string {
  return `#${hex}`;
}

/** Base64 of a byte array (chunked, so large sheets do not overflow the argument list). */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fmt(n: number, digits = 2): string {
  return Number.isFinite(n) ? n.toFixed(digits) : '-';
}
