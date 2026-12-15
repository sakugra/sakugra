/**
 * X-Ray / Exploded Pass deck for the Sprites tab (`ForgeWorkspace`): a segmented mode toggle in the Forge
 * quickstart banner swaps the 3 bench columns for a full-width deck (Copperplate & Risograph V4):
 *  - left rail: format picker, 16:9 / 9:16, live prompt, Style Cartridge hot-swap lock, and the Format A rig
 *    controls (action state, 8-dir camera ring, locked hurtbox / hitbox / socket overlay);
 *  - main stage: `renderXrayShowcaseFrame` at preview scale (960x540 / 432x768), 60 fps transport + scrubber,
 *    full-res PNG, `.xray.json`, `POST /api/xray/render` MP4, and the live Zero-AI receipt + telemetry.
 * Browser-clean: the engine is deterministic (detMath), so the preview SHA-256 matches a Node render.
 */
import { STYLE_CARTRIDGES, encodePng, sha256Hex } from '@sakugra/contracts';
import { renderXrayShowcaseFrame } from '../xrayShowcase/formatBWebAndFormatCCinema.ts';
import {
  XRAY_ACTION_STATES,
  XRAY_DIR_LABELS,
  XRAY_FORMATS,
  createXrayShowcaseSpec,
  totalFrames,
  xraySpecFromInput,
  type XrayAspect,
  type XrayFormat,
  type XrayFrameTelemetry,
  type XrayShowcaseSpec,
} from '../xrayShowcase/types.ts';
import { showStudioToast } from './contextMenu.ts';
import { h } from './dom.ts';
import type { Studio } from './studio.ts';

export type ForgeMode = 'bench' | 'xray';

const FORMAT_LABEL: Record<XrayFormat, string> = {
  sprite_arena_8dir: 'Format A · 8-Dir Action Sprite Arena',
  web_live_drawn: 'Format B · Live-Drawn Web (<15 KB)',
  cinema_portal_audio: 'Format C · 60fps Portal & S2 Audio',
};

/** Interactive preview size per aspect (export renders at the spec's full size). */
export const XRAY_PREVIEW: Record<XrayAspect, { width: number; height: number }> = { '16:9': { width: 960, height: 540 }, '9:16': { width: 432, height: 768 } };

const XRAY_CSS = `
.ws-forge > .col[hidden], .ws-forge > [data-xray-deck][hidden], .ws-forge [data-forge-quickstart] > [hidden] { display: none; }
.ws-forge [data-xray-deck] { grid-column: 1 / -1; display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 8px; min-height: 0; background: #11100E; }
.xr-modes { display: inline-flex; align-self: flex-start; border: 1px solid #2E2A24; border-radius: 999px; padding: 2px; background: #11100E; }
.xr-modes button { border: 0; border-radius: 999px; padding: 4px 12px; font: 600 11px/1.2 var(--font-sans); letter-spacing: .06em; background: transparent; color: #A69E90; }
.xr-modes button.on { background: #D6361F; color: #F4EFE6; }
.xr-rail { display: flex; flex-direction: column; gap: 8px; min-height: 0; overflow: auto; }
.xr-card { background: #181613; border: 1px solid #2E2A24; border-radius: 2px; padding: 9px 10px; display: flex; flex-direction: column; gap: 6px; }
.xr-card.off { opacity: .45; }
.xr-kicker { font: 600 10px/1.3 var(--font-sans); letter-spacing: .16em; text-transform: uppercase; color: #A69E90; margin: 0; }
.xr-title { font: 600 15px/1.25 var(--font-serif); color: #F4EFE6; margin: 0; }
.xr-pills { display: flex; flex-wrap: wrap; gap: 4px; }
.xr-pills button { font: 600 10.5px/1.2 var(--font-mono); padding: 4px 8px; border: 1px solid #2E2A24; border-radius: 999px; background: #11100E; color: #F4EFE6; }
.xr-pills button.on { border-color: #D6361F; background: #2C1410; box-shadow: inset 0 0 0 1px #D6361F; }
.xr-stack button { display: block; width: 100%; text-align: left; margin: 0 0 4px; outline: none; }
.xr-stack button.on { border-color: #D6361F; background: #2C1410; box-shadow: inset 3px 0 0 #D6361F; }
.xr-card input[type=text], .xr-card select { width: 100%; font: 12px/1.3 var(--font-mono); }
.xr-check { display: flex; gap: 6px; align-items: center; font-size: 12px; color: #F4EFE6; }
.xr-main { display: flex; flex-direction: column; min-height: 0; background: #090807; border: 1px solid #2E2A24; border-radius: 2px; }
.xr-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 7px 10px; border-bottom: 1px solid #2E2A24; background: #11100E; }
.xr-head h2 { margin: 0; font: 600 16px/1.2 var(--font-serif); color: #F4EFE6; }
.xr-stage { flex: 1 1 auto; min-height: 0; display: grid; place-items: center; overflow: auto; padding: 10px; background: repeating-linear-gradient(0deg, transparent 0 23px, #15130F 23px 24px), repeating-linear-gradient(90deg, transparent 0 23px, #15130F 23px 24px), #0B0A08; }
.xr-stage canvas { max-width: 100%; max-height: 100%; image-rendering: pixelated; border: 1px solid #2E2A24; background: #0D0C0A; }
.xr-bar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 6px 10px; border-top: 1px solid #2E2A24; background: #11100E; }
.xr-bar input[type=range] { flex: 1 1 200px; accent-color: #D6361F; }
.xr-bar [data-xray-play].on { background: #D6361F; border-color: #D6361F; color: #F4EFE6; }
.xr-bar [data-xray-mp4] { border-color: #D6361F; background: #2C1410; color: #F4EFE6; }
.xr-mono { font: var(--mono); color: #A9BCF5; font-variant-numeric: tabular-nums; }
.xr-receipt b { color: #F4EFE6; background: #D6361F; padding: 1px 6px; border-radius: 1px; margin-right: 6px; font: 600 10.5px/1.4 var(--font-mono); }
`;

function injectXrayStyles(): void {
  if (document.querySelector('style[data-xray-styles]')) return;
  document.head.append(h('style', { 'data-xray-styles': '', text: XRAY_CSS }));
}

const errMsg = (e: unknown): string => String((e as Error)?.message ?? e);
const overridesOf = (s: XrayShowcaseSpec): Partial<XrayShowcaseSpec> => ({ cartridgeOverride: s.cartridgeOverride, stateOverride: s.stateOverride, dirOverride: s.dirOverride, forceBoxes: s.forceBoxes });

/** The deck behind the Sprites tab's `X-Ray / Exploded Pass` mode (also `cfStudio.xray`). */
export class XrayShowcaseDeck {
  readonly el: HTMLElement;
  mode: ForgeMode = 'bench';
  spec: XrayShowcaseSpec = createXrayShowcaseSpec('sprite_arena_8dir');
  frame = Math.floor(totalFrames(this.spec) * 0.72);
  playing = false;
  /** SHA-256 of the last paused preview frame's RGBA. */
  lastSha = '';
  lastTelemetry: XrayFrameTelemetry | null = null;
  lastError: string | null = null;
  copiedJson = '';
  lastRender: Record<string, unknown> | null = null;
  private readonly host: HTMLElement;
  private readonly studio: Studio;
  private readonly canvas = h('canvas', { 'data-xray-canvas': '', width: 960, height: 540 });
  private readonly modeBtns: Record<ForgeMode, HTMLButtonElement>;
  private readonly playBtn: HTMLButtonElement;
  private readonly mp4Btn: HTMLButtonElement;
  private readonly scrubber = h('input', { type: 'range', 'data-xray-scrubber': '', min: '0', step: '1' });
  private readonly time = h('span', { class: 'xr-mono', 'data-xray-time': '' });
  private readonly receipt = h('div', { class: 'xr-mono xr-receipt', 'data-xray-receipt': '' });
  private readonly telemetry = h('div', { class: 'xr-mono', 'data-xray-telemetry': '' });
  private readonly prompt = h('input', { type: 'text', 'data-xray-prompt': '', maxLength: 400, spellcheck: 'false' });
  private readonly cartPick = h('select', { 'data-xray-cartridge': '' });
  private readonly boxes = h('input', { type: 'checkbox', 'data-xray-boxes': '' });
  private readonly rig: HTMLElement;
  private raf = 0;
  private lastTick = 0;

  constructor(host: HTMLElement, studio: Studio) {
    injectXrayStyles();
    this.host = host;
    this.studio = studio;
    const btn = (label: string, attr: string, value: string, run: () => void, title?: string): HTMLButtonElement => h('button', { type: 'button', [attr]: value, text: label, title, onclick: run });
    // ---- mode toggle in the quickstart banner
    this.modeBtns = {
      bench: btn('Pixel & Rig Bench', 'data-forge-mode', 'bench', () => this.setMode('bench')),
      xray: btn('X-Ray / Exploded Pass', 'data-forge-mode', 'xray', () => this.setMode('xray')),
    };
    const modes = h('div', { class: 'xr-modes', role: 'group', 'aria-label': 'Sprites mode' }, this.modeBtns.bench, this.modeBtns.xray);
    (host.querySelector('[data-forge-quickstart]') ?? host).prepend(modes);
    // ---- left rail
    const formats = h('div', { class: 'xr-stack' }, ...XRAY_FORMATS.map((f) => btn(FORMAT_LABEL[f], 'data-xray-format', f, () => this.set({ format: f }, 'format'))));
    const aspects = h('div', { class: 'xr-pills' }, btn('16:9 · 1280x720', 'data-xray-aspect', '16:9', () => this.set({ aspect: '16:9' }, 'aspect')), btn('9:16 · 720x1280', 'data-xray-aspect', '9:16', () => this.set({ aspect: '9:16' }, 'aspect')));
    this.prompt.addEventListener('input', () => this.set({ prompt: this.prompt.value }));
    this.cartPick.append(h('option', { value: '', text: 'Auto Hot-Swap (Showcase)' }), ...STYLE_CARTRIDGES.map((c) => h('option', { value: c.id, text: `${c.shortCode.split(' //')[0]} // ${c.title}` })));
    this.cartPick.addEventListener('change', () => this.set({ cartridgeOverride: this.cartPick.value || undefined }));
    this.boxes.addEventListener('change', () => this.set({ forceBoxes: this.boxes.checked || undefined }));
    const states = h('div', { class: 'xr-pills' }, ...['auto', ...XRAY_ACTION_STATES].map((s) => btn(s.replace('_', '-'), 'data-xray-state', s, () => this.set({ stateOverride: s === 'auto' ? undefined : (s as XrayShowcaseSpec['stateOverride']) }))));
    const dirs = h('div', { class: 'xr-pills' }, btn('auto', 'data-xray-dir', 'auto', () => this.set({ dirOverride: undefined })), ...XRAY_DIR_LABELS.map((l, i) => btn(l, 'data-xray-dir', String(i), () => this.set({ dirOverride: i }))));
    const card = (kicker: string, ...kids: HTMLElement[]): HTMLElement => h('div', { class: 'xr-card' }, h('p', { class: 'xr-kicker', text: kicker }), ...kids);
    this.rig = card('Format A · Rig & Boxes', h('p', { class: 'xr-kicker', text: 'Action state' }), states, h('p', { class: 'xr-kicker', text: '8-dir camera ring' }), dirs, h('label', { class: 'xr-check' }, this.boxes, 'Lock Hurtbox / Hitbox / Socket Overlay'));
    this.rig.setAttribute('data-xray-rig', '');
    const rail = h(
      'aside',
      { class: 'xr-rail', 'data-xray-rail': '' },
      h('div', { class: 'xr-card' }, h('p', { class: 'xr-kicker', text: 'Outliner & Showcase Controls' }), h('h3', { class: 'xr-title', text: 'X-Ray / Exploded Pass' })),
      card('Showcase format', formats),
      card('Aspect', aspects),
      card('Prompt bar', this.prompt),
      card('Style Cartridge hot-swap', this.cartPick),
      this.rig,
    );
    // ---- main stage
    this.playBtn = btn('▶ Play 60fps', 'data-xray-play', '', () => this.play(!this.playing), 'Play / pause');
    this.mp4Btn = btn('Render 60fps Showcase MP4', 'data-xray-mp4', '', () => void this.renderMp4());
    this.scrubber.addEventListener('input', () => {
      this.play(false);
      this.seek(Number(this.scrubber.value));
    });
    const transport = h(
      'div',
      { class: 'xr-bar', 'data-xray-transport': '' },
      btn('|◄', 'data-xray-first', '', () => this.seek(0), 'First frame'),
      btn('◄', 'data-xray-prev', '', () => (this.play(false), this.seek(this.frame - 1)), 'Previous frame'),
      this.playBtn,
      btn('►', 'data-xray-next', '', () => (this.play(false), this.seek(this.frame + 1)), 'Next frame'),
      btn('►|', 'data-xray-last', '', () => this.seek(totalFrames(this.spec) - 1), 'Last frame'),
      this.scrubber,
      this.time,
    );
    const actions = h(
      'div',
      { class: 'xr-bar', 'data-xray-actions': '' },
      btn('Export Full-Res PNG', 'data-xray-png', '', () => void this.exportPng()),
      btn('Copy .xray.json', 'data-xray-json', '', () => this.copyJson()),
      this.mp4Btn,
    );
    const main = h(
      'div',
      { class: 'xr-main' },
      h('div', { class: 'xr-head' }, h('h2', { text: 'Live X-Ray Split-Screen Viewport' }), h('span', { class: 'xr-mono', text: 'deterministic · 0 AI pixels' })),
      h('div', { class: 'xr-stage' }, this.canvas),
      transport,
      actions,
      h('div', { class: 'xr-bar' }, this.receipt),
      h('div', { class: 'xr-bar' }, this.telemetry),
    );
    this.el = h('section', { class: 'xr-deck', 'data-xray-deck': '', hidden: true }, rail, main);
    host.append(this.el);
    // redraw when the Sprites tab comes back into view
    new MutationObserver(() => this.active() && !this.playing && this.draw()).observe(host, { attributes: true, attributeFilter: ['class'] });
    this.sync();
  }

  private active(): boolean {
    return this.mode === 'xray' && this.host.classList.contains('active');
  }

  setMode(mode: ForgeMode): void {
    this.mode = mode;
    const xray = mode === 'xray';
    for (const col of this.host.querySelectorAll<HTMLElement>(':scope > .col')) col.hidden = xray;
    for (const b of this.host.querySelectorAll<HTMLElement>('[data-forge-quickstart] > .qs-steps, [data-forge-advice]')) b.hidden = xray;
    this.el.hidden = !xray;
    for (const m of ['bench', 'xray'] as const) {
      this.modeBtns[m].classList.toggle('on', m === mode);
      this.modeBtns[m].setAttribute('aria-pressed', String(m === mode));
    }
    if (!xray) this.play(false);
    else requestAnimationFrame(() => this.draw());
  }

  /** Apply a spec from MCP / SSE (`xray_apply`): validated, then the deck opens on it. False when invalid. */
  applySpec(input: unknown): boolean {
    try {
      this.spec = xraySpecFromInput(input);
    } catch (e) {
      showStudioToast(`X-Ray spec rejected: ${errMsg(e)}`);
      return false;
    }
    this.frame = Math.floor(totalFrames(this.spec) * 0.72);
    this.sync();
    this.setMode('xray');
    return true;
  }

  /** Lock the deck's Style Cartridge (undefined: auto hot-swap); unknown ids are ignored. */
  setCartridge(id: string | undefined): void {
    if (id !== this.spec.cartridgeOverride && (id === undefined || STYLE_CARTRIDGES.some((c) => c.id === id))) this.set({ cartridgeOverride: id });
  }

  /** Change controls. `format` / `aspect` resets the size, slug and (for format) the prompt; overrides persist. */
  private set(patch: Partial<XrayShowcaseSpec>, reset?: 'format' | 'aspect'): void {
    const s = this.spec;
    const base: Partial<XrayShowcaseSpec> = reset === 'format' ? { format: s.format, aspect: s.aspect, ...overridesOf(s) } : reset === 'aspect' ? { format: s.format, prompt: s.prompt, stages: s.stages, fps: s.fps, durationSec: s.durationSec, ...overridesOf(s) } : s;
    try {
      this.spec = xraySpecFromInput({ ...base, ...patch });
    } catch (e) {
      return void showStudioToast(`X-Ray: ${errMsg(e)}`);
    }
    if (reset === 'format') this.frame = Math.floor(totalFrames(this.spec) * 0.72);
    this.sync();
    if (!this.playing) this.draw();
  }

  /** Mirror the spec into every control. */
  private sync(): void {
    const s = this.spec;
    const N = totalFrames(s);
    this.frame = Math.max(0, Math.min(N - 1, this.frame));
    const on = (attr: string, v: string): void => {
      for (const b of this.el.querySelectorAll<HTMLButtonElement>(`[${attr}]`)) b.classList.toggle('on', b.getAttribute(attr) === v);
    };
    on('data-xray-format', s.format);
    on('data-xray-aspect', s.aspect);
    on('data-xray-state', s.stateOverride ?? 'auto');
    on('data-xray-dir', s.dirOverride === undefined ? 'auto' : String(s.dirOverride));
    if (this.prompt.value !== s.prompt) this.prompt.value = s.prompt;
    this.cartPick.value = s.cartridgeOverride ?? '';
    this.boxes.checked = s.forceBoxes === true;
    const rigOn = s.format === 'sprite_arena_8dir';
    this.rig.classList.toggle('off', !rigOn);
    for (const c of this.rig.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input')) c.disabled = !rigOn;
    this.scrubber.max = String(N - 1);
  }

  /** The preview spec: the live spec at interactive scale. */
  previewSpec(): XrayShowcaseSpec {
    return { ...this.spec, ...XRAY_PREVIEW[this.spec.aspect] };
  }

  /** Render the current frame at preview scale; paused frames also get their SHA-256 receipt. */
  draw(): void {
    if (!this.active()) return;
    try {
      const f = renderXrayShowcaseFrame(this.previewSpec(), this.frame);
      if (this.canvas.width !== f.width) this.canvas.width = f.width;
      if (this.canvas.height !== f.height) this.canvas.height = f.height;
      this.canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(f.rgba), f.width, f.height), 0, 0);
      this.lastError = null;
      this.lastTelemetry = f.telemetry;
      if (!this.playing) this.lastSha = sha256Hex(f.rgba);
      this.receipt.replaceChildren(h('b', { text: '0 AI Pixels' }), `SHA-256 ${this.playing ? '(paused frames only)' : this.lastSha} · ${f.width}x${f.height} preview of ${this.spec.width}x${this.spec.height}`);
      this.telemetry.textContent = telemetryLine(f.telemetry);
    } catch (e) {
      this.lastError = errMsg(e);
      this.receipt.textContent = `Render error: ${this.lastError}`;
    }
    const N = totalFrames(this.spec);
    this.time.textContent = `Frame ${this.frame} / ${N} · ${(this.frame / this.spec.fps).toFixed(2)} s`;
    this.scrubber.value = String(this.frame);
  }

  seek(f: number): void {
    const N = totalFrames(this.spec);
    this.frame = ((Math.round(f) % N) + N) % N;
    this.draw();
  }

  play(on: boolean): void {
    this.playing = on;
    this.playBtn.textContent = on ? '⏸ Pause' : '▶ Play 60fps';
    this.playBtn.classList.toggle('on', on);
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    if (!on) return void this.draw();
    const tick = (now: number): void => {
      if (!this.playing) return;
      if (now - this.lastTick >= 1000 / this.spec.fps - 1) {
        this.lastTick = now;
        this.frame = (this.frame + 1) % totalFrames(this.spec);
        this.draw();
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Stop playback (the Forge's `hide()`). */
  pause(): void {
    if (this.playing) this.play(false);
  }

  // ---------------------------------------------------------------- outputs

  /** Full-resolution PNG of the current frame; returns its SHA-256. */
  exportPng(): string | null {
    try {
      const f = renderXrayShowcaseFrame(this.spec, this.frame);
      const png = encodePng(f.width, f.height, f.rgba);
      const name = `${this.spec.slug}_f${String(this.frame).padStart(4, '0')}.png`;
      const url = URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
      h('a', { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      const sha = sha256Hex(png);
      const st = this.studio as Studio & { bin?: unknown; registerBinAsset?: (asset: Record<string, unknown>) => unknown };
      if (st.bin && typeof st.registerBinAsset === 'function') {
        let bin = '';
        for (let i = 0; i < png.length; i += 8192) bin += String.fromCharCode(...png.subarray(i, i + 8192));
        st.registerBinAsset({
          name,
          kind: 'sprite',
          source: 'starter',
          format: 'png',
          sha256: sha,
          width: f.width,
          height: f.height,
          bytes: png.byteLength,
          pngBase64: btoa(bin),
          meta: { format: this.spec.format, aspect: this.spec.aspect, frame: this.frame, ai_generated_pixels: 0 },
        });
      }
      showStudioToast(`Exported ${f.width}x${f.height} frame ${this.frame} · 0 AI pixels · SHA-256 ${sha.slice(0, 16)}...`);
      return sha;
    } catch (e) {
      showStudioToast(`Export failed: ${errMsg(e)}`);
      return null;
    }
  }

  copyJson(): void {
    this.copiedJson = JSON.stringify({ spec: this.spec, frame: this.frame, ai_generated_pixels: 0 }, null, 2);
    void navigator.clipboard?.writeText(this.copiedJson).catch(() => {});
    showStudioToast(`Copied ${this.spec.slug}.xray.json`);
  }

  async renderMp4(): Promise<Record<string, unknown> | null> {
    const session = this.studio.api.connected ? this.studio.api.session : null;
    if (!session) {
      showStudioToast('Rendering MP4 needs the Sakugra desktop server (disk export is off on this page)');
      return null;
    }
    this.mp4Btn.disabled = true;
    this.mp4Btn.textContent = 'Rendering...';
    try {
      const r = await fetch('/api/xray/render', { method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json', 'X-Sakugra-Token': session.token }, body: JSON.stringify({ spec: this.spec, heroFrame: this.frame }) });
      const reply = (await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }))) as Record<string, unknown> & { ok?: boolean; error?: string; files?: { mp4: string }; sha256?: { mp4: string } };
      if (!reply.ok) throw new Error(reply.error ?? `HTTP ${r.status}`);
      this.lastRender = reply;
      showStudioToast(`Rendered ${reply.files?.mp4} · SHA-256 ${reply.sha256?.mp4.slice(0, 16)}... · 0 AI pixels, 0 AI samples`);
      return reply;
    } catch (e) {
      showStudioToast(`Render failed: ${errMsg(e)}`);
      return null;
    } finally {
      this.mp4Btn.disabled = false;
      this.mp4Btn.textContent = 'Render 60fps Showcase MP4';
    }
  }
}

const box = (b: unknown): string => (Array.isArray(b) ? `[${b.join(', ')}]` : 'none');

/** One line of live telemetry: cartridge, then the format's numbers (Format A: state/key/dir, boxes, CF_Hand_R). */
export function telemetryLine(t: XrayFrameTelemetry): string {
  const d = t.detail;
  const head = `${d.badge ? `${d.badge} · ` : ''}${t.cartridgeId}`;
  if (t.format === 'sprite_arena_8dir') {
    const hand = (d.anchors as Record<string, number[]> | undefined)?.CF_Hand_R;
    return `${head} · ${d.state} K${d.key} · dir ${d.dirName} · hurtbox ${box(d.hurtbox)} · hitbox ${box(d.hitbox)} · CF_Hand_R ${box(hand)}${d.boxes ? ' · boxes on' : ''}`;
  }
  if (t.format === 'web_live_drawn') return `${head} · scroll ${(d.scroll as number).toFixed(3)} · ${((d.budgetBytes as number) / 1024).toFixed(1)} KB / ${((d.budgetLimit as number) / 1024).toFixed(1)} KB`;
  return `${head} · envelope ${(d.envelopeDb as number).toFixed(1)} dB · ${d.state ?? 'cinema'} K${d.key ?? 0} · ${d.clothNodes ?? 0} cloth nodes${d.isHit ? ' · HIT' : ''}`;
}

/** Mount the deck into the Forge workspace (call after `forge.el` exists). */
export function mountXrayShowcaseDeck(forge: { el: HTMLElement }, studio: Studio): XrayShowcaseDeck {
  return new XrayShowcaseDeck(forge.el, studio);
}
