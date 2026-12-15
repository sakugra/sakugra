/** Live 60fps WebGL2 G-Buffer Studio Viewport (`gpuStage.ts`): resolution, 4-tier Style Cartridges, Pass Mode, ComputeMode (`GPU Fast` vs `CPU Bit-Exact`), Torch Relight, SHA-256 receipt & WebCodecs MP4 export. */
import {
  COMPUTE_MODES, PI, PORTAL_PASS_MODES, STYLE_CARTRIDGES, TAU, cos, getCartridgeRosterEntry, resolveEffectiveComputeMode,
  sha256Hex, sin, verifyProvenanceReceipt, type ComputeMode, type EffectiveComputeMode, type GpuFrameStats, type PortalPassMode,
  type RosterTier, type SakugraProvenanceReceipt,
} from '@sakugra/contracts';
import { GpuViewportEngine, type GpuMeshInput } from '@sakugra/pixel-renderer';
import { export60FpsMp4WebCodecs, type WebCodecsMp4ExportResult } from '../encode/browserWebCodecsExport.ts';
import { COMPUTE_MODE_EVENT, COMPUTE_MODE_KEY, parseStoredComputeMode } from './companionChrome.ts';
import { h } from './dom.ts';

export type GpuStageResolution = '640x360' | '1280x720';

const GPU_STAGE_CSS =
  '.gs-wrap{display:flex;flex-direction:column;gap:8px;background:#11100E;border:1px solid #2E2A24;border-radius:2px;padding:10px;color:#F4EFE6}' +
  '.gs-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px}' +
  '.gs-bar select,.gs-bar button{font:600 11.5px/1.25 var(--font-mono,monospace);background:#181613;color:#F4EFE6;border:1px solid #2E2A24;border-radius:2px;padding:5px 8px;cursor:pointer}' +
  '.gs-bar button.on{background:#D6361F;border-color:#D6361F;color:#F4EFE6}' +
  '.gs-pill{font:600 11px/1.2 var(--font-mono,monospace);padding:4px 8px;border-radius:999px;border:1px solid #2E2A24;background:#181613;color:#A9BCF5;font-variant-numeric:tabular-nums;margin-left:auto}' +
  '.gs-fallback{font:600 10.5px/1.2 var(--font-mono,monospace);padding:3px 8px;border-radius:999px;border:1px solid #1E3F73;background:#14223D;color:#F7F3EA}' +
  '.gs-stage{position:relative;display:grid;place-items:center;background:#090807;border:1px solid #2E2A24;padding:6px;overflow:hidden}' +
  '.gs-stage canvas{max-width:100%;height:auto;image-rendering:pixelated;cursor:crosshair;background:#0B0A08}' +
  '.gs-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;font:11.5px/1.35 var(--font-mono,monospace);color:#A69E90}';

function injectGpuStageStyles(): void {
  if (typeof document === 'undefined' || !document.head || typeof document.querySelector !== 'function') return;
  if (document.querySelector('style[data-gpu-stage-styles]')) return;
  document.head.append(h('style', { 'data-gpu-stage-styles': '', text: GPU_STAGE_CSS }));
}

/** Deterministic nested procedural totem mesh for instant zero-dep WebGL2 & CPU fallback preview. */
export function buildDefaultStageMesh(): GpuMeshInput {
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [], partIds: number[] = [], tones: number[] = [];
  const addShell = (rx: number, ry: number, rz: number, lat: number, lon: number, part: number, flute: number, toneBase: number) => {
    const base = pos.length / 3;
    for (let i = 0; i <= lat; i++) {
      const th = (PI * i) / lat;
      for (let j = 0; j <= lon; j++) {
        const ph = (TAU * j) / lon, ripple = 1 + flute * cos(ph * 6) * sin(th);
        const nx = sin(th) * cos(ph), ny = cos(th), nz = sin(th) * sin(ph);
        pos.push(rx * ripple * nx, ry * ny, rz * ripple * nz);
        const nl = Math.sqrt((nx / rx) ** 2 + (ny / ry) ** 2 + (nz / rz) ** 2) || 1;
        nrm.push((nx / rx) / nl, (ny / ry) / nl, (nz / rz) / nl);
        partIds.push(part);
        tones.push(toneBase + 0.15 * cos(ph * 3));
      }
    }
    for (let i = 0; i < lat; i++) {
      for (let j = 0; j < lon; j++) {
        const a = base + i * (lon + 1) + j, b = a + lon + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  };
  addShell(0.72, 0.88, 0.68, 12, 20, 1, 0.08, 0.82);
  addShell(0.36, 0.44, 0.36, 8, 14, 2, 0.0, 0.65);
  return { positions: new Float32Array(pos), normals: new Float32Array(nrm), indices: new Uint32Array(idx), partIds: new Uint8Array(partIds), tones: new Float32Array(tones) };
}

function tryCreateGl2Context(): { gl: WebGL2RenderingContext | null; softwareRasterizer: boolean } {
  try {
    if (typeof document === 'undefined') return { gl: null, softwareRasterizer: false };
    const glCanvas = document.createElement('canvas');
    if (typeof glCanvas.getContext !== 'function') return { gl: null, softwareRasterizer: false };
    const gl = glCanvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    if (!gl) return { gl: null, softwareRasterizer: false };
    const dbg = typeof gl.getExtension === 'function' ? gl.getExtension('WEBGL_debug_renderer_info') : null;
    const r = String(dbg && typeof gl.getParameter === 'function' ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '');
    return { gl, softwareRasterizer: /swiftshader|llvmpipe|software|softpipe|lavapipe|microsoft basic render/i.test(r) };
  } catch {
    return { gl: null, softwareRasterizer: false };
  }
}

const TIER_ORDER: Readonly<Record<RosterTier, number>> = { tier_a_hero_motion: 0, tier_b_still_web: 1, tier_c_optic_accent: 2, tier_d_merged_retired: 3 };
const TIER_TAG: Readonly<Record<RosterTier, string>> = { tier_a_hero_motion: 'Motion 60fps', tier_b_still_web: 'Print & Web', tier_c_optic_accent: 'Optics & Accents', tier_d_merged_retired: 'Legacy' };

export class GpuStageViewport {
  readonly el: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly engine: GpuViewportEngine;
  width = 640; height = 360;
  cartridgeId: string = STYLE_CARTRIDGES.find((c) => c.id === 'dore_engraving')?.id ?? STYLE_CARTRIDGES[0].id;
  passMode: PortalPassMode = 'cartridge';
  computeMode: ComputeMode = 'gpu_fast';
  effectiveComputeMode: EffectiveComputeMode = 'cpu_exact';
  torchUV: [number, number] | null = null;
  playing = false; timeSec = 0; frameCount = 0;
  lastStats: GpuFrameStats | null = null;
  lastReceipt: SakugraProvenanceReceipt | null = null;
  lastVerified: boolean | null = null;
  lastMp4Export: WebCodecsMp4ExportResult | null = null;
  lastError: string | null = null;
  private mesh: GpuMeshInput = buildDefaultStageMesh();
  private cpuEngine: GpuViewportEngine | null = null;
  private readonly softwareRasterizer: boolean;
  private readonly resSelect: HTMLSelectElement;
  private readonly cartSelect: HTMLSelectElement;
  private readonly passSelect: HTMLSelectElement;
  private readonly computeBtn: HTMLButtonElement;
  private readonly fallbackPill: HTMLElement;
  private readonly playBtn: HTMLButtonElement;
  private readonly verifyBtn: HTMLButtonElement;
  private readonly mp4Btn: HTMLButtonElement;
  private readonly fpsPill: HTMLElement;
  private readonly receiptOut: HTMLElement;
  private readonly mp4Link: HTMLAnchorElement;
  private mp4Url: string | null = null;
  private rafId = 0; private lastTickMs = 0; private fpsEma = 60; private disposed = false;

  constructor(host?: HTMLElement, mesh?: GpuMeshInput) {
    injectGpuStageStyles();
    if (mesh) this.mesh = mesh;
    const probe = tryCreateGl2Context();
    this.softwareRasterizer = probe.softwareRasterizer;
    this.engine = new GpuViewportEngine(probe.gl);
    try { if (typeof localStorage !== 'undefined') this.computeMode = parseStoredComputeMode(localStorage.getItem(COMPUTE_MODE_KEY)); } catch { /* noop */ }
    this.canvas = h('canvas', { 'data-gpu-stage-canvas': '', width: this.width, height: this.height });
    this.resSelect = h('select', { 'data-gpu-resolution': '', 'aria-label': 'Viewport resolution' }, h('option', { value: '640x360', text: '640x360', selected: true }), h('option', { value: '1280x720', text: '1280x720 HD' }));
    this.resSelect.value = '640x360';
    this.resSelect.addEventListener('change', () => (this.resSelect.value === '1280x720' ? this.setResolution(1280, 720) : this.setResolution(640, 360)));
    const tierOf = (id: string): RosterTier => getCartridgeRosterEntry(id)?.rosterTier ?? 'tier_b_still_web';
    const sortedCarts = [...STYLE_CARTRIDGES].sort((a, b) => TIER_ORDER[tierOf(a.id)] - TIER_ORDER[tierOf(b.id)]);
    this.cartSelect = h('select', { 'data-gpu-cartridge': '', 'aria-label': 'Style Cartridge' }, ...sortedCarts.map((c) => h('option', { value: c.id, 'data-roster-tier': tierOf(c.id), text: `[${TIER_TAG[tierOf(c.id)]}] ${c.shortCode} · ${c.title}`, selected: c.id === this.cartridgeId })));
    this.cartSelect.value = this.cartridgeId;
    this.cartSelect.addEventListener('change', () => this.setCartridge(this.cartSelect.value));

    this.passSelect = h('select', { 'data-gpu-pass-mode': '', 'aria-label': 'Pass Mode' }, ...PORTAL_PASS_MODES.map((m) => h('option', { value: m, text: m, selected: m === this.passMode })));
    this.passSelect.value = this.passMode;
    this.passSelect.addEventListener('change', () => this.setPassMode(this.passSelect.value as PortalPassMode));

    this.computeBtn = h('button', { type: 'button', 'data-compute-mode-toggle': '', title: 'Toggle GPU Fast vs CPU Bit-Exact', onclick: () => this.setComputeMode(this.computeMode === 'cpu_exact' ? 'gpu_fast' : 'cpu_exact', true) });
    this.fallbackPill = h('span', { class: 'gs-fallback', 'data-compute-fallback-pill': '', hidden: true });
    this.playBtn = h('button', { type: 'button', 'data-gpu-play': '', text: '▶ Play 60fps Turntable', onclick: () => this.togglePlay() });
    this.verifyBtn = h('button', { type: 'button', 'data-gpu-verify': '', text: 'Verify SHA-256', onclick: () => this.verifySha256() });
    this.mp4Btn = h('button', { type: 'button', 'data-gpu-mp4': '', text: 'Render 60fps MP4 (Browser WebCodecs)', onclick: () => void this.exportMp4(60) });
    this.fpsPill = h('span', { class: 'gs-pill', 'data-gpu-fps': '', text: `${this.engine.backend} · idle · 0.0 ms` });
    this.receiptOut = h('div', { 'data-gpu-receipt': '', text: '0 AI Pixels · Click Verify SHA-256 to pin frame provenance.' });
    this.mp4Link = h('a', { 'data-gpu-mp4-download': '', download: 'sakugra-gpu-60fps.mp4', hidden: true, text: 'Download 60fps MP4', style: 'color:#F4EFE6;text-decoration:underline;' });
    this.bindPointerTorch();
    this.el = h('section', { class: 'gs-wrap', 'data-gpu-stage': '' }, h('div', { class: 'gs-bar' }, this.resSelect, this.cartSelect, this.passSelect, this.computeBtn, this.fallbackPill, this.playBtn, this.verifyBtn, this.mp4Btn, this.fpsPill), h('div', { class: 'gs-stage' }, this.canvas), h('div', { class: 'gs-foot' }, this.receiptOut, this.mp4Link));
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener(COMPUTE_MODE_EVENT, (ev: Event) => {
        const d = (ev as CustomEvent<{ mode?: ComputeMode; source?: string }>).detail;
        if (d && d.source !== 'gpuStage' && d.mode) this.setComputeMode(d.mode, false, false);
      });
    }
    this.syncComputeUi();
    if (host) host.append(this.el);
    this.renderOnce();
  }

  private activeEngine(): GpuViewportEngine {
    if (this.effectiveComputeMode === 'cpu_exact' && this.engine.backend === 'webgl2') {
      this.cpuEngine ??= new GpuViewportEngine(null);
      return this.cpuEngine;
    }
    return this.engine;
  }

  private syncComputeUi(): void {
    const res = resolveEffectiveComputeMode(this.computeMode, { webgl2: this.engine.backend === 'webgl2', webgpu: false, softwareRasterizer: this.softwareRasterizer });
    this.effectiveComputeMode = res.mode;
    const wantsGpu = this.computeMode !== 'cpu_exact', fallback = wantsGpu && res.mode === 'cpu_exact';
    this.computeBtn.textContent = wantsGpu ? 'GPU Fast' : 'CPU Bit-Exact';
    this.computeBtn.setAttribute('aria-pressed', String(res.mode === 'gpu_fast'));
    this.computeBtn.classList?.toggle?.('on', res.mode === 'gpu_fast');
    this.fallbackPill.hidden = !fallback;
    this.fallbackPill.textContent = fallback ? 'GPU fallback -> CPU Bit-Exact' : '';
  }

  setComputeMode(mode: ComputeMode, persist = true, broadcast = true): void {
    if (!(COMPUTE_MODES as readonly string[]).includes(mode)) return;
    this.computeMode = mode;
    this.syncComputeUi();
    if (persist) try { if (typeof localStorage !== 'undefined') localStorage.setItem(COMPUTE_MODE_KEY, mode); } catch { /* noop */ }
    if (broadcast && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(COMPUTE_MODE_EVENT, { detail: { mode, source: 'gpuStage' } }));
    }
    const token = (globalThis as { cfStudio?: { app?: { api?: { session?: { token?: string } } } } }).cfStudio?.app?.api?.session?.token;
    if (broadcast && token && typeof fetch === 'function') {
      void fetch('/api/director-state', { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Sakugra-Token': token }, body: JSON.stringify({ computeMode: mode }) }).catch(() => {});
    }
    this.renderOnce();
  }

  private bindPointerTorch(): void {
    const updateFromEvent = (ev: Event) => {
      const pe = ev as PointerEvent;
      if (typeof pe.clientX !== 'number' || typeof pe.clientY !== 'number') return;
      const rect = typeof this.canvas.getBoundingClientRect === 'function' ? this.canvas.getBoundingClientRect() : { left: 0, top: 0, width: this.width, height: this.height };
      const w = Math.max(1, rect.width || this.width), ht = Math.max(1, rect.height || this.height);
      this.setTorchUV([Math.max(0, Math.min(1, (pe.clientX - rect.left) / w)), Math.max(0, Math.min(1, (pe.clientY - rect.top) / ht))]);
    };
    this.canvas.addEventListener('pointerdown', updateFromEvent);
    this.canvas.addEventListener('pointermove', updateFromEvent);
    this.canvas.addEventListener('pointerleave', () => this.setTorchUV(null));
  }

  setResolution(width: 640 | 1280, height: 360 | 720): void {
    this.width = width; this.height = height; this.canvas.width = width; this.canvas.height = height;
    this.resSelect.value = `${width}x${height}`;
    this.renderOnce();
  }
  setCartridge(cartridgeId: string): void { this.cartridgeId = cartridgeId; this.cartSelect.value = cartridgeId; this.renderOnce(); }
  setPassMode(passMode: PortalPassMode): void { this.passMode = passMode; this.passSelect.value = passMode; this.renderOnce(); }
  setTorchUV(uv: [number, number] | null): void {
    this.torchUV = uv ? [Math.max(0, Math.min(1, uv[0])), Math.max(0, Math.min(1, uv[1]))] : null;
    if (!this.playing) this.renderOnce();
  }
  setMesh(mesh: GpuMeshInput): void { this.mesh = mesh; this.renderOnce(); }
  togglePlay(): boolean { this.setPlaying(!this.playing); return this.playing; }

  setPlaying(on: boolean): void {
    if (this.disposed || this.playing === on) return;
    this.playing = on;
    this.playBtn.textContent = on ? '❚❚ Pause Turntable' : '▶ Play 60fps Turntable';
    this.playBtn.classList?.toggle?.('on', on);
    if (on) {
      this.lastTickMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.scheduleTick();
    } else this.cancelTick();
  }

  private scheduleTick(): void {
    if (!this.playing || this.disposed) return;
    const cb = (now: number) => {
      if (!this.playing || this.disposed) return;
      const dt = Math.max(0.001, Math.min(0.1, (now - this.lastTickMs) / 1000));
      this.lastTickMs = now;
      this.fpsEma = this.fpsEma * 0.85 + (1 / dt) * 0.15;
      this.timeSec += dt;
      this.renderOnce();
      this.scheduleTick();
    };
    this.rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : (setTimeout(() => cb(Date.now()), 16) as unknown as number);
  }

  private cancelTick(): void {
    if (!this.rafId) return;
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.rafId);
    else clearTimeout(this.rafId);
    this.rafId = 0;
  }

  renderOnce(opts: { computeSha256?: boolean } = {}): { rgba: Uint8Array; stats: GpuFrameStats } {
    const res = this.activeEngine().renderFrame(this.mesh, { width: this.width, height: this.height, cartridgeId: this.cartridgeId, passMode: this.passMode, timeSec: this.timeSec, torchUV: this.torchUV, computeSha256: opts.computeSha256 });
    this.lastStats = res.stats;
    this.frameCount++;
    this.blitToCanvas(res.rgba, this.width, this.height);
    this.fpsPill.textContent = `${res.stats.backend} · ${this.playing ? `${this.fpsEma.toFixed(1)} fps` : '60.0 fps'} · ${res.stats.frameTimeMs.toFixed(1)} ms`;
    return res;
  }

  private blitToCanvas(rgba: Uint8Array, w: number, hgt: number): void {
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== hgt) this.canvas.height = hgt;
    const ctx = typeof this.canvas.getContext === 'function' ? this.canvas.getContext('2d') : null;
    if (ctx && typeof ctx.putImageData === 'function' && typeof ImageData === 'function') ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, hgt), 0, 0);
  }

  verifySha256(): { rgba: Uint8Array; stats: GpuFrameStats; receipt: SakugraProvenanceReceipt; verified: boolean } {
    const cap = this.activeEngine().captureReceipt(this.mesh, { width: this.width, height: this.height, cartridgeId: this.cartridgeId, passMode: this.passMode, timeSec: this.timeSec, torchUV: this.torchUV, computeSha256: true });
    this.lastStats = cap.stats;
    this.lastReceipt = cap.receipt;
    this.lastVerified = verifyProvenanceReceipt(cap.receipt).length === 0 && cap.receipt.zero_ai_attestation.ai_generated_pixels === 0;
    this.blitToCanvas(cap.rgba, this.width, this.height);
    const frameHash = cap.stats.sha256 ?? sha256Hex(cap.rgba);
    this.receiptOut.textContent = `0 AI Pixels · ${this.lastVerified ? 'Verified' : 'Error'} · RGBA SHA-256 ${frameHash.slice(0, 16)}… · Tree ${cap.receipt.tree_sha256.slice(0, 16)}…`;
    return { rgba: cap.rgba, stats: cap.stats, receipt: cap.receipt, verified: this.lastVerified };
  }

  async exportMp4(frameCount = 60): Promise<WebCodecsMp4ExportResult> {
    this.lastError = null;
    this.mp4Btn.disabled = true;
    const prevText = this.mp4Btn.textContent;
    this.mp4Btn.textContent = `Encoding ${frameCount}f @ 60fps…`;
    try {
      const startTime = this.timeSec;
      const result = await export60FpsMp4WebCodecs({
        width: this.width, height: this.height, fps: 60, frameCount, cartridgeId: this.cartridgeId,
        title: `Sakugra GPU Stage (${this.cartridgeId})`,
        renderFrameRgba: (i) => this.activeEngine().renderFrame(this.mesh, { width: this.width, height: this.height, cartridgeId: this.cartridgeId, passMode: this.passMode, timeSec: startTime + i / 60, torchUV: this.torchUV }).rgba,
      });
      this.lastMp4Export = result;
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof Blob !== 'undefined') {
        if (this.mp4Url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(this.mp4Url);
        this.mp4Url = URL.createObjectURL(new Blob([new Uint8Array(result.mp4Bytes)], { type: 'video/mp4' }));
        this.mp4Link.href = this.mp4Url;
        this.mp4Link.hidden = false;
      }
      this.receiptOut.textContent = `0 AI Pixels · ${result.encoderUsed} · ${result.mp4Bytes.byteLength} bytes · MP4 SHA-256 ${result.mp4Sha256.slice(0, 16)}…`;
      return result;
    } catch (e) {
      this.lastError = (e as Error)?.message ?? String(e);
      this.receiptOut.textContent = `MP4 export failed: ${this.lastError}`;
      throw e;
    } finally {
      this.mp4Btn.disabled = false;
      this.mp4Btn.textContent = prevText ?? 'Render 60fps MP4 (Browser WebCodecs)';
    }
  }

  dispose(): void {
    this.disposed = true;
    this.setPlaying(false);
    this.engine.dispose();
    this.cpuEngine?.dispose();
    if (this.mp4Url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') { URL.revokeObjectURL(this.mp4Url); this.mp4Url = null; }
  }
}

export function mountGpuStageViewport(host: HTMLElement): GpuStageViewport {
  return new GpuStageViewport(host);
}
